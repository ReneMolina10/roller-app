/**
 * Genera un paquete OTA listo para subir a GitLab o GitHub (sin incluir credenciales .env)
 * para que la app Android se actualice sin reinstalar el APK.
 *
 * Ejemplo GitLab:
 *   node scripts/release-ota.js --base-url https://gitlab.com/TU-USUARIO/auto-roller-account/-/raw/main/release --notes "Mejora v1.1.0"
 *
 * Ejemplo GitHub:
 *   node scripts/release-ota.js --base-url https://raw.githubusercontent.com/TU-USUARIO/auto-roller-account/main/release --notes "Mejora v1.1.0"
 */

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { execFileSync } = require("child_process");

const rootDir = path.resolve(__dirname, "..");
const wwwDir = path.join(rootDir, "www");
const releaseDir = path.join(rootDir, "release");
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));

function parseArg(flag, fallback = "") {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return process.argv[idx + 1].trim();
  }
  return fallback;
}

const version = parseArg("--version", pkg.version || "1.0.0");
const baseUrl = parseArg(
  "--base-url",
  "https://raw.githubusercontent.com/ReneMolina10/roller-app/main/release"
).replace(/\/+$/, "");
const notes = parseArg("--notes", `Actualización v${version}`);

// Construir ./www en modo OTA (sin .env ni seed-database.json privado)
execFileSync(process.execPath, [path.join(__dirname, "build-android.js"), "--ota"], { stdio: "inherit" });

function collectFiles(dir, prefix = "") {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, rel));
    } else if (entry.isFile()) {
      results.push({ full, rel });
    }
  }
  return results;
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZipBuffer(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const raw = fs.readFileSync(file.full);
    const compressed = zlib.deflateRawSync(raw, { level: 9 });
    const nameBuf = Buffer.from(file.rel.replace(/\\/g, "/"), "utf8");
    const crc = crc32(raw);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    localParts.push(localHeader, nameBuf, compressed);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const endRecord = Buffer.alloc(22);
  endRecord.writeUInt32LE(0x06054b50, 0);
  endRecord.writeUInt16LE(files.length, 8);
  endRecord.writeUInt16LE(files.length, 10);
  endRecord.writeUInt32LE(centralDir.length, 12);
  endRecord.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, endRecord]);
}

fs.mkdirSync(releaseDir, { recursive: true });
const bundleName = `bundle-${version}.zip`;
const bundlePath = path.join(releaseDir, bundleName);

const files = collectFiles(wwwDir);
const zipBuffer = createZipBuffer(files);
fs.writeFileSync(bundlePath, zipBuffer);

const sha256 = crypto.createHash("sha256").update(zipBuffer).digest("hex");
const manifest = {
  version,
  notes,
  bundleUrl: `${baseUrl}/${bundleName}`,
  sha256,
  publishedAt: new Date().toISOString(),
};

fs.writeFileSync(path.join(releaseDir, "update.json"), JSON.stringify(manifest, null, 2));
console.log(`Paquete OTA creado en ./release/${bundleName} (${files.length} archivos)`);
console.log(`Manifiesto creado en ./release/update.json`);
console.log(`SHA-256: ${sha256}`);
