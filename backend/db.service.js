const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'database.json');
const LEGACY_DB_FILE = path.join(__dirname, '..', 'database.json');

function initDbFile() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    if (fs.existsSync(LEGACY_DB_FILE)) {
      fs.copyFileSync(LEGACY_DB_FILE, DB_FILE);
    } else {
      fs.writeFileSync(DB_FILE, JSON.stringify({ records: {} }, null, 2), 'utf-8');
    }
  }
}

function readDbFromDisk() {
  initDbFile();
  try {
    const raw = fs.readFileSync(DB_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.records === 'object' ? parsed : { records: {} };
  } catch {
    return { records: {} };
  }
}

function writeDbToDisk(data) {
  initDbFile();
  const json = JSON.stringify(data, null, 2);
  fs.writeFileSync(DB_FILE, json, 'utf-8');
}

/**
 * Sincroniza correos usados directamente a partir de mensajes recibidos en la bandeja de Gmail.
 * Si un mensaje llegó a un alias con puntos que pertenece a baseEmail, lo marca automáticamente
 * como usado en database.json si aún no lo estaba.
 */
function syncUsedFromMessages(messages, targetBaseEmail = null) {
  initDbFile();
  const db = readDbFromDisk();
  let addedCount = 0;
  const newEmails = [];

  if (!Array.isArray(messages) || messages.length === 0) {
    return { addedCount: 0, newEmails: [], db };
  }

  messages.forEach(msg => {
    const rawTo = (msg.to || '').trim().toLowerCase();
    if (!rawTo || !rawTo.includes('@')) return;

    const [local, domain] = rawTo.split('@');
    const cleanUser = local.replace(/\./g, '');
    const baseEmail = `${cleanUser}@${domain}`;

    if (targetBaseEmail && baseEmail !== targetBaseEmail.toLowerCase()) return;

    if (!db.records[baseEmail]) {
      db.records[baseEmail] = {
        baseEmail,
        cleanUser,
        domain,
        total: Math.pow(2, cleanUser.length - 1),
        used: {},
        updatedAt: new Date().toISOString()
      };
    }

    const rec = db.records[baseEmail];
    if (!rec.used) rec.used = {};

    if (!rec.used[rawTo]) {
      const dots = (local.match(/\./g) || []).length;
      rec.used[rawTo] = {
        usedAt: msg.date ? new Date(msg.date).toISOString() : new Date().toISOString(),
        count: 1,
        index: null,
        dots,
        source: 'gmail_sync',
        lastSubject: msg.subject || '',
        lastCode: msg.code || null
      };
      rec.updatedAt = new Date().toISOString();
      addedCount++;
      newEmails.push(rawTo);
    }
  });

  if (addedCount > 0) {
    writeDbToDisk(db);
  }

  return { addedCount, newEmails, db };
}

module.exports = {
  DB_FILE,
  readDbFromDisk,
  writeDbToDisk,
  syncUsedFromMessages
};
