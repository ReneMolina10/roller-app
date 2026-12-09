const fs = require('fs');
const path = require('path');

function loadEnv() {
  const envPath = path.join(__dirname, '..', '.env');
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, 'utf-8');
  const lines = content.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

loadEnv();

module.exports = {
  PORT: Number(process.env.PORT) || 8080,
  HOST: process.env.HOST || '127.0.0.1',
  GMAIL_USER: process.env.GMAIL_USER || '',
  GMAIL_APP_PASSWORD: process.env.GMAIL_APP_PASSWORD || '',
  IMAP_HOST: process.env.IMAP_HOST || 'imap.gmail.com',
  IMAP_PORT: Number(process.env.IMAP_PORT) || 993,
  PAGE_SIZE: Number(process.env.PAGE_SIZE) || 100,
  INBOX_LIMIT: Number(process.env.INBOX_LIMIT) || 25,
  AUTO_REFRESH_SECONDS: Number(process.env.AUTO_REFRESH_SECONDS) || 15,
  DEFAULT_THEME: process.env.DEFAULT_THEME || 'dark',
  DB_PATH: process.env.DB_PATH || 'data/database.json',
  ROLLERCOIN_DEFAULT_PROFILE: process.env.ROLLERCOIN_DEFAULT_PROFILE || 'https://rollercoin.com/p/wazabe'
};
