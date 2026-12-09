const http = require('http');
const fs = require('fs');
const path = require('path');
const ENV = require('./backend/env.config');
const { DB_FILE, readDbFromDisk, writeDbToDisk, syncUsedFromMessages } = require('./backend/db.service');
const { fetchInboxList, fetchSingleMessageByUid, deleteMessageByUid } = require('./backend/imap.service');
const {
  getRollerCoinRoomData,
  proxyMinerImage,
  proxyAvatarImage,
  readUserInventory,
  saveUserInventory,
  saveHistoryStore,
  getProfileHistory,
  formatPower
} = require('./backend/rollercoin.service');

const PORT = ENV.PORT;
const HOST = ENV.HOST;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk.toString();
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(body || '{}'));
      } catch (e) {
        reject(e);
      }
    });
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(payload));
}

const server = http.createServer(async (req, res) => {
  const safeUrl = req.url.split('?')[0];

  // Preflight CORS para peticiones desde rollercoin.com
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Max-Age': '86400'
    });
    return res.end();
  }

  // API: Base de datos local en disco
  if (safeUrl === '/api/db' && req.method === 'GET') {
    return sendJson(res, 200, readDbFromDisk());
  }

  if (safeUrl === '/api/db' && req.method === 'POST') {
    try {
      const parsed = await readJsonBody(req);
      if (parsed && typeof parsed.records === 'object') {
        writeDbToDisk(parsed);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 400, { ok: false, error: 'Formato inválido' });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message });
    }
  }

  // API: Variables Globales desde .env para el Frontend
  if (safeUrl === '/api/config' && req.method === 'GET') {
    return sendJson(res, 200, {
      gmailUser: ENV.GMAIL_USER,
      hasEnvPassword: Boolean(ENV.GMAIL_APP_PASSWORD),
      pageSize: ENV.PAGE_SIZE,
      inboxLimit: ENV.INBOX_LIMIT,
      autoRefreshSeconds: ENV.AUTO_REFRESH_SECONDS,
      defaultTheme: ENV.DEFAULT_THEME,
      rollercoinDefaultProfile: ENV.ROLLERCOIN_DEFAULT_PROFILE
    });
  }

  // API: Bandeja de entrada Gmail IMAP (usa credenciales globales de .env)
  if (safeUrl === '/api/inbox' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const email = body.email || ENV.GMAIL_USER;
      const appPassword = body.appPassword || ENV.GMAIL_APP_PASSWORD;
      if (!email || !appPassword) {
        return sendJson(res, 400, { ok: false, error: 'Configura GMAIL_USER y GMAIL_APP_PASSWORD en el archivo .env' });
      }
      const data = await fetchInboxList(email, appPassword, body.limit || ENV.INBOX_LIMIT);
      const syncResult = syncUsedFromMessages(data.messages, email);
      return sendJson(res, 200, {
        ok: true,
        email,
        ...data,
        syncedUsed: {
          count: syncResult.addedCount,
          newEmails: syncResult.newEmails,
          db: syncResult.db
        }
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (safeUrl === '/api/inbox/message' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const email = body.email || ENV.GMAIL_USER;
      const appPassword = body.appPassword || ENV.GMAIL_APP_PASSWORD;
      const uid = body.uid;
      if (!email || !appPassword || !uid) {
        return sendJson(res, 400, { ok: false, error: 'Faltan parámetros para abrir el mensaje.' });
      }
      const message = await fetchSingleMessageByUid(email, appPassword, uid);
      return sendJson(res, 200, { ok: true, message });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  if (safeUrl === '/api/inbox/delete' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const email = body.email || ENV.GMAIL_USER;
      const appPassword = body.appPassword || ENV.GMAIL_APP_PASSWORD;
      const uid = body.uid;
      if (!email || !appPassword || !uid) {
        return sendJson(res, 400, { ok: false, error: 'Faltan parámetros para eliminar el correo.' });
      }
      const result = await deleteMessageByUid(email, appPassword, uid);
      return sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // API: Escanear y sincronizar todos los correos usados directamente desde Gmail (GET y POST)
  if (safeUrl === '/api/inbox/sync-used' && (req.method === 'GET' || req.method === 'POST')) {
    try {
      let body = {};
      if (req.method === 'POST') {
        body = await readJsonBody(req).catch(() => ({}));
      }
      const email = body.email || ENV.GMAIL_USER;
      const appPassword = body.appPassword || ENV.GMAIL_APP_PASSWORD;
      const limit = Number(body.limit) || 100;
      if (!email || !appPassword) {
        return sendJson(res, 400, { ok: false, error: 'Configura GMAIL_USER y GMAIL_APP_PASSWORD en el archivo .env' });
      }
      const data = await fetchInboxList(email, appPassword, limit);
      const syncResult = syncUsedFromMessages(data.messages, email);
      return sendJson(res, 200, {
        ok: true,
        email,
        totalInboxMessages: data.totalMessages,
        scannedMessages: data.messages.length,
        syncedCount: syncResult.addedCount,
        newEmails: syncResult.newEmails,
        db: syncResult.db
      });
    } catch (err) {
      return sendJson(res, 400, { ok: false, error: err.message });
    }
  }

  // API: RollerCoin Room Optimizer & Data
  if (safeUrl === '/api/rollercoin/room-optimize') {
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const profile = body.profile || ENV.ROLLERCOIN_DEFAULT_PROFILE || 'wazabe';
        const includeHistory = body.includeHistory !== false;
        const data = await getRollerCoinRoomData(profile, { includeHistory });
        return sendJson(res, 200, { ok: true, data });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }
    if (req.method === 'GET') {
      try {
        const queryIdx = req.url.indexOf('?');
        let profile = ENV.ROLLERCOIN_DEFAULT_PROFILE || 'wazabe';
        let includeHistory = true;
        if (queryIdx !== -1) {
          const params = new URLSearchParams(req.url.slice(queryIdx));
          profile = params.get('profile') || ENV.ROLLERCOIN_DEFAULT_PROFILE || 'wazabe';
          if (params.get('includeHistory') === 'false') includeHistory = false;
        }
        const data = await getRollerCoinRoomData(profile, { includeHistory });
        return sendJson(res, 200, { ok: true, data });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }
  }

  // API: Historial de Mineros y Racks de RollerCoin por perfil
  if (safeUrl === '/api/rollercoin/history') {
    if (req.method === 'GET') {
      const queryIdx = req.url.indexOf('?');
      let profile = ENV.ROLLERCOIN_DEFAULT_PROFILE || 'wazabe';
      if (queryIdx !== -1) {
        const params = new URLSearchParams(req.url.slice(queryIdx));
        profile = params.get('profile') || profile;
      }
      const { slug, profileHist } = getProfileHistory(profile);
      return sendJson(res, 200, { ok: true, profile: slug, history: profileHist });
    }
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        const profile = body.profile || ENV.ROLLERCOIN_DEFAULT_PROFILE || 'wazabe';
        const { store, profileHist } = getProfileHistory(profile);
        const nowIso = new Date().toISOString();

        if (body.action === 'toggleItem') {
          const bucket = body.kind === 'rack' ? profileHist.racks : profileHist.miners;
          if (bucket[body.id]) {
            bucket[body.id].enabled = Boolean(body.enabled);
          }
        } else if (body.action === 'removeItem') {
          const bucket = body.kind === 'rack' ? profileHist.racks : profileHist.miners;
          delete bucket[body.id];
        } else if (body.action === 'clearHistoryOnly') {
          Object.keys(profileHist.miners).forEach(id => {
            if (profileHist.miners[id].source === 'history') delete profileHist.miners[id];
          });
          Object.keys(profileHist.racks).forEach(id => {
            if (profileHist.racks[id].source === 'history') delete profileHist.racks[id];
          });
        } else if (body.action === 'addMiner' && body.miner) {
          const id = `manual_miner_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const power = Number(body.miner.power) || 0;
          const width = Number(body.miner.width) === 1 ? 1 : 2;
          const bonusPercent = Number(body.miner.bonusPercent) || 0;
          const name = (body.miner.name || 'Minero Manual').trim();
          const minerId = body.miner.minerId ? String(body.miner.minerId) : id;
          profileHist.miners[id] = {
            id,
            minerId,
            name,
            width,
            level: 0,
            type: 'manual',
            power,
            powerFormatted: formatPower(power),
            bonusPercent,
            filename: name.toLowerCase().replace(/[^a-z0-9]+/g, '_'),
            source: 'history',
            lastRackName: 'Agregado manual',
            lastRackBonus: 0,
            firstSeen: nowIso,
            lastSeen: nowIso,
            enabled: true
          };
        } else if (body.action === 'addRack' && body.rack) {
          const id = `manual_rack_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
          const width = 2;
          const height = Math.max(1, Math.min(8, Number(body.rack.height) || 4));
          const bonusPercent = Number(body.rack.bonusPercent) || 0;
          const name = (body.rack.name || `Rack ${width * height}c (+${bonusPercent}%)`).trim();
          profileHist.racks[id] = {
            id,
            rackId: id,
            name,
            bonusRaw: Math.round(bonusPercent * 100),
            bonusPercent,
            width,
            height,
            capacityUnits: width * height,
            source: 'history',
            lastRoomLevel: -1,
            firstSeen: nowIso,
            lastSeen: nowIso,
            enabled: true
          };
        }

        profileHist.updatedAt = nowIso;
        saveHistoryStore(store);
        return sendJson(res, 200, { ok: true, history: profileHist });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }
  }

  // API: RollerCoin Image Proxy (Miner and Avatar)
  if (safeUrl === '/api/rollercoin/image') {
    const queryIdx = req.url.indexOf('?');
    let miner = '';
    if (queryIdx !== -1) {
      const params = new URLSearchParams(req.url.slice(queryIdx));
      miner = params.get('miner') || '';
    }
    return proxyMinerImage(miner, res);
  }

  if (safeUrl === '/api/rollercoin/avatar') {
    const queryIdx = req.url.indexOf('?');
    let id = '';
    if (queryIdx !== -1) {
      const params = new URLSearchParams(req.url.slice(queryIdx));
      id = params.get('id') || '';
    }
    return proxyAvatarImage(id, res);
  }

  if (safeUrl === '/api/rollercoin/inventory') {
    if (req.method === 'GET') {
      return sendJson(res, 200, { ok: true, inventory: readUserInventory() });
    }
    if (req.method === 'POST') {
      try {
        const body = await readJsonBody(req);
        let currentInv = readUserInventory();
        if (body.action === 'clear') {
          currentInv = { miners: [], racks: [] };
        } else if (body.action === 'add' && body.miner) {
          currentInv.miners = currentInv.miners || [];
          currentInv.miners.push(body.miner);
        } else if (body.miners || body.racks) {
          currentInv = {
            miners: Array.isArray(body.miners) ? body.miners : (currentInv.miners || []),
            racks: Array.isArray(body.racks) ? body.racks : (currentInv.racks || [])
          };
        }
        saveUserInventory(currentInv);
        return sendJson(res, 200, { ok: true, count: (currentInv.miners || []).length, inventory: currentInv });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: err.message });
      }
    }
  }

  // Archivos estáticos servidos desde la carpeta src/
  const SRC_DIR = path.join(__dirname, 'src');
  const relativePath = safeUrl === '/' ? 'index.html' : safeUrl.replace(/^\/+/, '');
  const filePath = path.join(SRC_DIR, relativePath);
  const ext = path.extname(filePath).toLowerCase();

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(err.code === 'ENOENT' ? '404 No encontrado' : 'Error del servidor');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    res.end(content);
  });
});

const LISTEN_HOST = HOST === '0.0.0.0' ? '0.0.0.0' : (HOST || '127.0.0.1');

server.listen(PORT, LISTEN_HOST, () => {
  console.log(`Servidor modular corriendo en http://${LISTEN_HOST === '0.0.0.0' ? 'localhost' : LISTEN_HOST}:${PORT} (BD: ${DB_FILE})`);
  if (LISTEN_HOST === '0.0.0.0') {
    console.log(`Compartible en red local: abre http://<TU_IP_LOCAL>:${PORT} desde cualquier dispositivo.`);
  }
});

// ============================================================================
// SERVICIO DE SINCRONIZACIÓN AUTOMÁTICA EN SEGUNDO PLANO (GMAIL IMAP -> USADOS)
// ============================================================================
// Corre automáticamente en el servidor cada X segundos sin requerir clics del usuario.
let isBackgroundSyncing = false;
let lastAutoSyncTime = null;

async function runAutoGmailSync() {
  if (isBackgroundSyncing) return;
  if (!ENV.GMAIL_USER || !ENV.GMAIL_APP_PASSWORD) return;

  isBackgroundSyncing = true;
  try {
    const data = await fetchInboxList(ENV.GMAIL_USER, ENV.GMAIL_APP_PASSWORD, 50);
    const syncRes = syncUsedFromMessages(data.messages, ENV.GMAIL_USER);
    lastAutoSyncTime = new Date().toISOString();
    if (syncRes.addedCount > 0) {
      console.log(`[AutoSync Gmail] 🔄 Se detectaron y marcaron automáticamente ${syncRes.addedCount} nuevos correos usados:`, syncRes.newEmails);
    }
  } catch (err) {
    // Si falla temporalmente la conexión, se reintenta en el siguiente ciclo sin tumbar el servidor
  } finally {
    isBackgroundSyncing = false;
  }
}

// Ejecutar primera sincronización 2 segundos después de arrancar el servidor
setTimeout(runAutoGmailSync, 2000);

// Y mantenerlo corriendo en segundo plano automáticamente
const AUTO_SYNC_INTERVAL_MS = Math.max(10, (ENV.AUTO_REFRESH_SECONDS || 15)) * 1000;
setInterval(runAutoGmailSync, AUTO_SYNC_INTERVAL_MS);
