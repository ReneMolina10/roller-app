package com.autoroller.account;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONObject;

/**
 * Plugin nativo OTA para actualizar la app Auto Roller sin reinstalar el APK
 * desde GitLab o GitHub (HTTPS + verificación SHA-256).
 */
@CapacitorPlugin(name = "OtaUpdater")
public class OtaUpdaterPlugin extends Plugin {

    private static final String PREFS_NAME = "autoroller_ota_prefs";
    private static final String KEY_OTA_PATH = "active_ota_path";
    private static final String KEY_OTA_VERSION = "active_ota_version";
    private static final String KEY_UPDATE_URL = "update_manifest_url";
    private static final String DEFAULT_UPDATE_URL =
        "https://raw.githubusercontent.com/ReneMolina10/roller-app/main/release/update.json";
    private static final String BUNDLES_DIR = "ota_bundles";
    private static final int CONNECT_TIMEOUT_MS = 12000;
    private static final int READ_TIMEOUT_MS = 25000;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();

    public static String getSavedBundlePath(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String savedPath = prefs.getString(KEY_OTA_PATH, null);
        if (savedPath == null || savedPath.isEmpty()) return null;
        File dir = new File(savedPath);
        File rootIndex = new File(dir, "index.html");
        File mainJs = new File(dir, "js/main.js");
        if (dir.isDirectory() && rootIndex.isFile() && mainJs.isFile()) {
            return savedPath;
        }
        return null;
    }

    @PluginMethod
    public void getCurrentInfo(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String appVersion = getInstalledApkVersion();
        String otaVersion = prefs.getString(KEY_OTA_VERSION, "");
        String savedPath = getSavedBundlePath(getContext());
        boolean usingOta = savedPath != null && !otaVersion.isEmpty();

        JSObject ret = new JSObject();
        ret.put("appVersion", appVersion);
        ret.put("otaVersion", usingOta ? otaVersion : "");
        ret.put("activeVersion", usingOta ? otaVersion : appVersion);
        ret.put("isUsingOta", usingOta);
        String savedUrl = prefs.getString(KEY_UPDATE_URL, "").trim();
        ret.put("updateUrl", savedUrl.isEmpty() ? DEFAULT_UPDATE_URL : savedUrl);
        call.resolve(ret);
    }

    @PluginMethod
    public void setUpdateUrl(PluginCall call) {
        String url = call.getString("url", "").trim();
        if (!url.isEmpty() && !url.startsWith("https://")) {
            call.reject("Por seguridad, la URL de actualización debe usar HTTPS (GitLab / GitHub).");
            return;
        }
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(KEY_UPDATE_URL, url).apply();

        JSObject ret = new JSObject();
        ret.put("updateUrl", url);
        call.resolve(ret);
    }

    @PluginMethod
    public void checkUpdate(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String requestedUrl = call.getString("url", "").trim();
        String savedUrl = prefs.getString(KEY_UPDATE_URL, "").trim();
        String manifestUrl = !requestedUrl.isEmpty()
            ? requestedUrl
            : (!savedUrl.isEmpty() ? savedUrl : DEFAULT_UPDATE_URL);

        if (manifestUrl.isEmpty()) {
            call.reject("Configura primero la URL HTTPS de update.json (GitLab o GitHub) en Ajustes.");
            return;
        }
        if (!manifestUrl.startsWith("https://")) {
            call.reject("La URL de actualización debe comenzar con https://");
            return;
        }

        executor.execute(() -> {
            try {
                String bustUrl = manifestUrl + (manifestUrl.contains("?") ? "&" : "?") + "t=" + System.currentTimeMillis();
                String jsonText = downloadText(bustUrl);
                JSONObject manifest = new JSONObject(jsonText);

                String remoteVersion = manifest.optString("version", "").trim();
                String bundleUrl = manifest.optString("bundleUrl", "").trim();
                String notes = manifest.optString("notes", "").trim();
                String sha256 = manifest.optString("sha256", "").trim();

                if (remoteVersion.isEmpty() || bundleUrl.isEmpty()) {
                    call.reject("El archivo update.json no contiene 'version' o 'bundleUrl'.");
                    return;
                }
                if (!bundleUrl.startsWith("https://")) {
                    call.reject("El enlace bundleUrl debe usar HTTPS.");
                    return;
                }

                String activeVersion = getActiveVersion();
                boolean hasUpdate = compareSemver(remoteVersion, activeVersion) > 0;

                JSObject ret = new JSObject();
                ret.put("hasUpdate", hasUpdate);
                ret.put("currentVersion", activeVersion);
                ret.put("version", remoteVersion);
                ret.put("remoteVersion", remoteVersion);
                ret.put("notes", notes);
                ret.put("bundleUrl", bundleUrl);
                ret.put("sha256", sha256);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject("No se pudo consultar actualizaciones: " + ex.getMessage());
            }
        });
    }

    @PluginMethod
    public void downloadAndApply(PluginCall call) {
        String rawVersion = call.getString("version", "").trim();
        final String version = !rawVersion.isEmpty()
            ? rawVersion
            : call.getString("remoteVersion", "").trim();
        final String bundleUrl = call.getString("bundleUrl", "").trim();
        final String expectedSha256 = call.getString("sha256", "").trim().toLowerCase();

        if (version.isEmpty() || bundleUrl.isEmpty()) {
            call.reject("Faltan datos de la actualización (version o bundleUrl).");
            return;
        }
        if (!bundleUrl.startsWith("https://")) {
            call.reject("Solo se permiten paquetes descargados por HTTPS.");
            return;
        }

        executor.execute(() -> {
            File tempZip = null;
            try {
                File bundlesRoot = new File(getContext().getFilesDir(), BUNDLES_DIR);
                if (!bundlesRoot.exists() && !bundlesRoot.mkdirs()) {
                    throw new IllegalStateException("No se pudo crear la carpeta de actualizaciones.");
                }

                tempZip = new File(getContext().getCacheDir(), "ota_" + System.currentTimeMillis() + ".zip");
                downloadFile(bundleUrl, tempZip);

                if (!expectedSha256.isEmpty()) {
                    String actualSha256 = computeSha256(tempZip);
                    if (!actualSha256.equalsIgnoreCase(expectedSha256)) {
                        throw new SecurityException("La verificación SHA-256 falló. Actualización cancelada.");
                    }
                }

                String safeFolder = version.replaceAll("[^a-zA-Z0-9._-]", "_") + "_" + System.currentTimeMillis();
                File targetDir = new File(bundlesRoot, safeFolder);
                unzipSecure(tempZip, targetDir);

                File rootIndex = new File(targetDir, "index.html");
                File mainJs = new File(targetDir, "js/main.js");
                if (!rootIndex.isFile() || !mainJs.isFile()) {
                    deleteRecursive(targetDir);
                    throw new IllegalStateException("El paquete descargado no contiene index.html y js/main.js.");
                }

                SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                String previousPath = prefs.getString(KEY_OTA_PATH, null);

                prefs
                    .edit()
                    .putString(KEY_OTA_PATH, targetDir.getAbsolutePath())
                    .putString(KEY_OTA_VERSION, version)
                    .apply();

                if (previousPath != null && !previousPath.equals(targetDir.getAbsolutePath())) {
                    deleteRecursive(new File(previousPath));
                }

                JSObject ret = new JSObject();
                ret.put("applied", true);
                ret.put("version", version);
                call.resolve(ret);

                getActivity().runOnUiThread(() -> {
                    getBridge().getWebView().clearCache(true);
                    getBridge().setServerBasePath(targetDir.getAbsolutePath());
                });
            } catch (Exception ex) {
                call.reject("Error al aplicar la actualización: " + ex.getMessage());
            } finally {
                if (tempZip != null && tempZip.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempZip.delete();
                }
            }
        });
    }

    @PluginMethod
    public void resetToBundled(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String previousPath = prefs.getString(KEY_OTA_PATH, null);
        prefs.edit().remove(KEY_OTA_PATH).remove(KEY_OTA_VERSION).apply();
        if (previousPath != null) {
            deleteRecursive(new File(previousPath));
        }

        JSObject ret = new JSObject();
        ret.put("reset", true);
        ret.put("version", getInstalledApkVersion());
        call.resolve(ret);

        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().clearCache(true);
            getBridge().setServerAssetPath("public");
        });
    }

    private String getInstalledApkVersion() {
        try {
            PackageInfo info = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            return info.versionName != null ? info.versionName : "1.0.0";
        } catch (Exception ex) {
            return "1.0.0";
        }
    }

    private String getActiveVersion() {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String otaVersion = prefs.getString(KEY_OTA_VERSION, "");
        if (getSavedBundlePath(getContext()) != null && !otaVersion.isEmpty()) {
            return otaVersion;
        }
        return getInstalledApkVersion();
    }

    private String downloadText(String urlString) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlString).openConnection();
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setInstanceFollowRedirects(true);
        conn.setRequestProperty("Cache-Control", "no-cache");
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) throw new IllegalStateException("HTTP " + status);

        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int len;
            while ((len = in.read(buffer)) != -1) out.write(buffer, 0, len);
            return out.toString(StandardCharsets.UTF_8.name());
        } finally {
            conn.disconnect();
        }
    }

    private void downloadFile(String urlString, File outputFile) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(urlString).openConnection();
        conn.setConnectTimeout(CONNECT_TIMEOUT_MS);
        conn.setReadTimeout(READ_TIMEOUT_MS);
        conn.setInstanceFollowRedirects(true);
        int status = conn.getResponseCode();
        if (status < 200 || status >= 300) throw new IllegalStateException("HTTP " + status);

        try (InputStream in = new BufferedInputStream(conn.getInputStream());
             FileOutputStream out = new FileOutputStream(outputFile)) {
            byte[] buffer = new byte[8192];
            int len;
            while ((len = in.read(buffer)) != -1) out.write(buffer, 0, len);
        } finally {
            conn.disconnect();
        }
    }

    private String computeSha256(File file) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new BufferedInputStream(new FileInputStream(file))) {
            byte[] buffer = new byte[8192];
            int len;
            while ((len = in.read(buffer)) != -1) digest.update(buffer, 0, len);
        }
        byte[] hash = digest.digest();
        StringBuilder sb = new StringBuilder(hash.length * 2);
        for (byte b : hash) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    private void unzipSecure(File zipFile, File targetDir) throws Exception {
        if (!targetDir.exists() && !targetDir.mkdirs()) {
            throw new IllegalStateException("No se pudo crear carpeta destino.");
        }
        String canonicalDest = targetDir.getCanonicalPath() + File.separator;
        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            ZipEntry entry;
            byte[] buffer = new byte[8192];
            while ((entry = zis.getNextEntry()) != null) {
                File outFile = new File(targetDir, entry.getName());
                if (!outFile.getCanonicalPath().startsWith(canonicalDest)) {
                    throw new SecurityException("Entrada ZIP inválida (Zip-Slip).");
                }
                if (entry.isDirectory()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.mkdirs();
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists()) {
                        //noinspection ResultOfMethodCallIgnored
                        parent.mkdirs();
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int len;
                        while ((len = zis.read(buffer)) != -1) fos.write(buffer, 0, len);
                    }
                }
                zis.closeEntry();
            }
        }
    }

    private int compareSemver(String a, String b) {
        String[] partsA = a.replaceFirst("^v", "").split("\\.");
        String[] partsB = b.replaceFirst("^v", "").split("\\.");
        int max = Math.max(partsA.length, partsB.length);
        for (int i = 0; i < max; i++) {
            int numA = i < partsA.length ? parseIntSafe(partsA[i]) : 0;
            int numB = i < partsB.length ? parseIntSafe(partsB[i]) : 0;
            if (numA != numB) return Integer.compare(numA, numB);
        }
        return 0;
    }

    private int parseIntSafe(String value) {
        try {
            return Integer.parseInt(value.replaceAll("[^0-9]", ""));
        } catch (Exception ex) {
            return 0;
        }
    }

    private void deleteRecursive(File file) {
        if (file == null || !file.exists()) return;
        if (file.isDirectory()) {
            File[] children = file.listFiles();
            if (children != null) {
                for (File child : children) deleteRecursive(child);
            }
        }
        //noinspection ResultOfMethodCallIgnored
        file.delete();
    }
}
