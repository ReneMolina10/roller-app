/**
 * Empaqueta src/ en www/ para Capacitor Android y genera LocalDefaults.java
 * (ignorado por Git) a partir del .env local para que tu APK personal ya
 * venga ligado a tu correo Gmail sin exponer credenciales en GitLab/GitHub.
 */

const fs = require("fs");
const path = require("path");

const rootDir = path.resolve(__dirname, "..");
const srcDir = path.join(rootDir, "src");
const outDir = path.join(rootDir, "www");
const envPath = path.join(rootDir, ".env");
const dbPath = path.join(rootDir, "data", "database.json");
const isOtaBuild = process.argv.includes("--ota");

function copyRecursive(src, dest) {
  const stats = fs.statSync(src);
  if (stats.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.copyFileSync(src, dest);
  }
}

function parseEnvFile(filePath) {
  const result = {};
  if (!fs.existsSync(filePath)) return result;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    result[key] = val;
  }
  return result;
}

function escapeJava(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "")
    .replace(/\n/g, "");
}

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
copyRecursive(srcDir, outDir);

// Incluir semilla inicial de correos ya usados solo en compilación local (no en OTA público)
if (!isOtaBuild && fs.existsSync(dbPath)) {
  fs.copyFileSync(dbPath, path.join(outDir, "seed-database.json"));
}

// Generar LocalDefaults.java (ignorado por .gitignore) con credenciales locales del .env
const androidJavaDir = path.join(rootDir, "android", "app", "src", "main", "java", "com", "autoroller", "account");
if (!isOtaBuild && fs.existsSync(androidJavaDir)) {
  const env = parseEnvFile(envPath);
  const javaCode = `package com.autoroller.account;

/**
 * Archivo generado automáticamente desde .env local (ignorado por Git).
 */
public final class LocalDefaults {
    public static final String GMAIL_USER = "${escapeJava(env.GMAIL_USER || "")}";
    public static final String GMAIL_APP_PASSWORD = "${escapeJava(env.GMAIL_APP_PASSWORD || "")}";
    public static final String IMAP_HOST = "${escapeJava(env.IMAP_HOST || "imap.gmail.com")}";
    public static final int IMAP_PORT = ${Number(env.IMAP_PORT) || 993};
    public static final int AUTO_REFRESH_SECONDS = ${Number(env.AUTO_REFRESH_SECONDS) || 15};
    public static final int INBOX_LIMIT = ${Number(env.INBOX_LIMIT) || 25};
    public static final String ROLLERCOIN_DEFAULT_PROFILE = "${escapeJava(env.ROLLERCOIN_DEFAULT_PROFILE || "https://rollercoin.com/p/wazabe")}";
    private LocalDefaults() {}
}
`;
  fs.writeFileSync(path.join(androidJavaDir, "LocalDefaults.java"), javaCode, "utf8");
}

console.log(`Compilación web lista en ./www (${isOtaBuild ? "modo OTA sin secretos" : "modo APK local"}).`);
