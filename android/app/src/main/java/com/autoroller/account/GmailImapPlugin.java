package com.autoroller.account;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Plugin nativo Android para leer Gmail IMAP, controlar el monitor en segundo plano
 * y disparar notificaciones con botón "Copiar" en la bandeja del teléfono.
 */
@CapacitorPlugin(
    name = "GmailImap",
    permissions = {
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class GmailImapPlugin extends Plugin {

    private static final String PREFS_NAME = "autoroller_imap_prefs";
    private static final String KEY_EMAIL = "gmail_user";
    private static final String KEY_PASS = "gmail_app_password";
    private static final String KEY_REFRESH_SEC = "auto_refresh_seconds";
    private static final String KEY_MONITOR_ENABLED = "monitor_enabled";
    private static final String KEY_ARRIVED_QUEUE = "bg_arrived_emails_json";

    private final ExecutorService executor = Executors.newCachedThreadPool();

    public static String getEffectiveEmail(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String saved = prefs.getString(KEY_EMAIL, "").trim();
        return !saved.isEmpty() ? saved : LocalDefaults.GMAIL_USER;
    }

    public static String getEffectivePassword(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String saved = prefs.getString(KEY_PASS, "").trim();
        return !saved.isEmpty() ? saved : LocalDefaults.GMAIL_APP_PASSWORD;
    }

    public static int getRefreshSeconds(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getInt(KEY_REFRESH_SEC, LocalDefaults.AUTO_REFRESH_SECONDS);
    }

    public static boolean isMonitorEnabled(Context ctx) {
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        return prefs.getBoolean(KEY_MONITOR_ENABLED, true);
    }

    public static boolean hasNotificationPermission(Context ctx) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true;
        return ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
            == PackageManager.PERMISSION_GRANTED;
    }

    public static void startMonitorService(Context ctx) {
        if (getEffectiveEmail(ctx).isEmpty() || getEffectivePassword(ctx).isEmpty()) return;
        Intent serviceIntent = new Intent(ctx, EmailMonitorService.class);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            ctx.startForegroundService(serviceIntent);
        } else {
            ctx.startService(serviceIntent);
        }
    }

    public static void stopMonitorService(Context ctx) {
        Intent serviceIntent = new Intent(ctx, EmailMonitorService.class);
        ctx.stopService(serviceIntent);
    }

    @PluginMethod
    public void getConfig(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("gmailUser", getEffectiveEmail(ctx));
        ret.put("hasEnvPassword", !getEffectivePassword(ctx).isEmpty());
        ret.put("pageSize", 100);
        ret.put("inboxLimit", LocalDefaults.INBOX_LIMIT);
        ret.put("autoRefreshSeconds", getRefreshSeconds(ctx));
        ret.put("defaultTheme", "dark");
        ret.put("rollercoinDefaultProfile", LocalDefaults.ROLLERCOIN_DEFAULT_PROFILE);
        ret.put("monitorEnabled", isMonitorEnabled(ctx));
        ret.put("hasNotificationPermission", hasNotificationPermission(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void saveCredentials(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();

        String email = call.getString("email");
        String pass = call.getString("appPassword");
        Integer refreshSec = call.getInt("autoRefreshSeconds");

        if (email != null && !email.trim().isEmpty()) {
            editor.putString(KEY_EMAIL, email.trim());
        }
        if (pass != null && !pass.trim().isEmpty()) {
            editor.putString(KEY_PASS, pass.trim());
        }
        if (refreshSec != null && refreshSec >= 10) {
            editor.putInt(KEY_REFRESH_SEC, refreshSec);
        }
        editor.apply();

        if (isMonitorEnabled(ctx) && hasNotificationPermission(ctx)) {
            startMonitorService(ctx);
        }

        JSObject ret = new JSObject();
        ret.put("ok", true);
        ret.put("gmailUser", getEffectiveEmail(ctx));
        ret.put("autoRefreshSeconds", getRefreshSeconds(ctx));
        call.resolve(ret);
    }

    @PluginMethod
    public void setMonitorEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", true));
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(KEY_MONITOR_ENABLED, enabled).apply();

        if (enabled) {
            if (!hasNotificationPermission(ctx)) {
                requestPermissionForAlias("notifications", call, "onNotificationPermForMonitor");
                return;
            }
            startMonitorService(ctx);
        } else {
            stopMonitorService(ctx);
        }

        JSObject ret = new JSObject();
        ret.put("monitorEnabled", enabled);
        ret.put("hasNotificationPermission", hasNotificationPermission(ctx));
        call.resolve(ret);
    }

    @PermissionCallback
    private void onNotificationPermForMonitor(PluginCall call) {
        boolean granted = getPermissionState("notifications") == PermissionState.GRANTED || hasNotificationPermission(getContext());
        if (granted) {
            startMonitorService(getContext());
        }
        JSObject ret = new JSObject();
        ret.put("monitorEnabled", isMonitorEnabled(getContext()) && granted);
        ret.put("hasNotificationPermission", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        if (hasNotificationPermission(getContext())) {
            if (isMonitorEnabled(getContext())) {
                startMonitorService(getContext());
            }
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        requestPermissionForAlias("notifications", call, "onNotificationPermResult");
    }

    @PermissionCallback
    private void onNotificationPermResult(PluginCall call) {
        boolean granted = getPermissionState("notifications") == PermissionState.GRANTED || hasNotificationPermission(getContext());
        if (granted && isMonitorEnabled(getContext())) {
            startMonitorService(getContext());
        }
        JSObject ret = new JSObject();
        ret.put("granted", granted);
        call.resolve(ret);
    }

    @PluginMethod
    public void testNotification(PluginCall call) {
        if (!hasNotificationPermission(getContext())) {
            call.reject("Concede primero el permiso de notificaciones en Android.");
            return;
        }
        String code = call.getString("code", "744720");
        String to = call.getString("to", getEffectiveEmail(getContext()));
        String subject = call.getString("subject", "Your RollerCoin Access Code Inside");
        EmailMonitorService.showIncomingEmailNotification(
            getContext(),
            System.currentTimeMillis(),
            code,
            to,
            "RollerCoin <no-reply@rollercoin.com>",
            subject
        );
        JSObject ret = new JSObject();
        ret.put("sent", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void consumeBackgroundArrivedEmails(PluginCall call) {
        SharedPreferences prefs = getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_ARRIVED_QUEUE, "[]");
        prefs.edit().putString(KEY_ARRIVED_QUEUE, "[]").apply();
        JSObject ret = new JSObject();
        try {
            ret.put("messages", new JSArray(raw));
        } catch (Exception ex) {
            ret.put("messages", new JSArray());
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void fetchInbox(PluginCall call) {
        final int limit = call.getInt("limit", LocalDefaults.INBOX_LIMIT);
        final String email = call.getString("email", "").trim();
        final String pass = call.getString("appPassword", "").trim();
        final Context ctx = getContext();

        final String targetEmail = !email.isEmpty() ? email : getEffectiveEmail(ctx);
        final String targetPass = !pass.isEmpty() ? pass : getEffectivePassword(ctx);

        executor.execute(() -> {
            try {
                ImapClient.InboxResult inbox = ImapClient.fetchInboxList(
                    LocalDefaults.IMAP_HOST,
                    LocalDefaults.IMAP_PORT,
                    targetEmail,
                    targetPass,
                    limit
                );

                JSArray arr = new JSArray();
                for (ImapClient.MailSummary m : inbox.messages) {
                    JSONObject obj = new JSONObject();
                    obj.put("seq", m.seq);
                    obj.put("uid", m.uid);
                    obj.put("from", m.from);
                    obj.put("to", m.to);
                    obj.put("subject", m.subject);
                    obj.put("date", m.date);
                    obj.put("code", m.code != null ? m.code : JSONObject.NULL);
                    arr.put(obj);
                }

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("email", targetEmail);
                ret.put("totalMessages", inbox.totalMessages);
                ret.put("messages", arr);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "Error conectando con Gmail IMAP.");
            }
        });
    }

    @PluginMethod
    public void fetchMessage(PluginCall call) {
        Integer uidInt = call.getInt("uid");
        if (uidInt == null) {
            call.reject("Falta el UID del mensaje.");
            return;
        }
        final long uid = uidInt.longValue();
        final Context ctx = getContext();
        final String targetEmail = getEffectiveEmail(ctx);
        final String targetPass = getEffectivePassword(ctx);

        executor.execute(() -> {
            try {
                ImapClient.MailFull msg = ImapClient.fetchSingleMessageByUid(
                    LocalDefaults.IMAP_HOST,
                    LocalDefaults.IMAP_PORT,
                    targetEmail,
                    targetPass,
                    uid
                );
                JSObject mObj = new JSObject();
                mObj.put("uid", msg.uid);
                mObj.put("from", msg.from);
                mObj.put("to", msg.to);
                mObj.put("subject", msg.subject);
                mObj.put("date", msg.date);
                mObj.put("code", msg.code);
                mObj.put("text", msg.text);
                mObj.put("html", msg.html);

                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("message", mObj);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "No se pudo abrir el mensaje.");
            }
        });
    }

    @PluginMethod
    public void deleteMessage(PluginCall call) {
        Integer uidInt = call.getInt("uid");
        if (uidInt == null) {
            call.reject("Falta el UID del mensaje.");
            return;
        }
        final long uid = uidInt.longValue();
        final Context ctx = getContext();
        final String targetEmail = getEffectiveEmail(ctx);
        final String targetPass = getEffectivePassword(ctx);

        executor.execute(() -> {
            try {
                ImapClient.deleteMessageByUid(
                    LocalDefaults.IMAP_HOST,
                    LocalDefaults.IMAP_PORT,
                    targetEmail,
                    targetPass,
                    uid
                );
                JSObject ret = new JSObject();
                ret.put("ok", true);
                ret.put("deletedUid", uid);
                call.resolve(ret);
            } catch (Exception ex) {
                call.reject(ex.getMessage() != null ? ex.getMessage() : "No se pudo eliminar el correo.");
            }
        });
    }
}
