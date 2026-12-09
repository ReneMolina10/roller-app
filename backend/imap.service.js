const tls = require('tls');
const ENV = require('./env.config');
const { parseHeaders, parseMimeEntity } = require('./mime.parser');
const { extractVerificationCode } = require('./code.extractor');

// Caché en memoria de códigos detectados por UID (evita descargar el cuerpo en cada actualización)
const CODE_CACHE = new Map();

function createImapSession(email = ENV.GMAIL_USER, appPassword = ENV.GMAIL_APP_PASSWORD) {
  const cleanPass = (appPassword || ENV.GMAIL_APP_PASSWORD).replace(/\s+/g, '');
  const cleanUser = (email || ENV.GMAIL_USER).trim();
  let tagCounter = 1;
  const tagPrefix = 'AGY' + Math.floor(Math.random() * 9000 + 1000) + '_';

  return new Promise((resolve, reject) => {
    const socket = tls.connect(
      {
        host: ENV.IMAP_HOST,
        port: ENV.IMAP_PORT,
        servername: ENV.IMAP_HOST,
        timeout: 15000
      },
      () => {}
    );

    let buffer = Buffer.alloc(0);
    let currentWaiter = null;
    let greeted = false;

    socket.on('timeout', () => {
      socket.destroy();
      const err = new Error('Tiempo de espera agotado al conectar con Gmail IMAP.');
      if (currentWaiter) currentWaiter.reject(err);
      else reject(err);
    });

    socket.on('error', (err) => {
      if (currentWaiter) currentWaiter.reject(err);
      else reject(err);
    });

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);

      if (!greeted) {
        const str = buffer.toString('latin1');
        if (str.includes('\r\n')) {
          greeted = true;
          buffer = Buffer.alloc(0);
          resolve({ sendCommand, close: () => socket.end() });
        }
        return;
      }

      if (currentWaiter) {
        const str = buffer.toString('latin1');
        const regex = new RegExp(`(?:^|\\r\\n)${currentWaiter.tag} (OK|NO|BAD) ([^\\r\\n]*)\\r\\n`);
        const match = str.match(regex);
        if (match) {
          const status = match[1];
          const info = match[2];
          const fullBuffer = buffer;
          buffer = Buffer.alloc(0);
          const waiter = currentWaiter;
          currentWaiter = null;
          if (status === 'OK') {
            waiter.resolve({ buffer: fullBuffer, status, info });
          } else {
            waiter.reject(new Error(`Respuesta IMAP (${status}): ${info}`));
          }
        }
      }
    });

    function sendCommand(cmdText) {
      return new Promise((resCmd, rejCmd) => {
        const tag = `${tagPrefix}${tagCounter++}`;
        currentWaiter = { tag, resolve: resCmd, reject: rejCmd };
        socket.write(`${tag} ${cmdText}\r\n`);
      });
    }
  }).then(async (session) => {
    try {
      const escapedUser = cleanUser.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const escapedPass = cleanPass.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      await session.sendCommand(`LOGIN "${escapedUser}" "${escapedPass}"`);
      return session;
    } catch {
      session.close();
      throw new Error('Credenciales rechazadas por Gmail. Verifica tu correo y tu Contraseña de Aplicación de 16 letras.');
    }
  });
}

function extractLiteralsFromImapFetch(buf) {
  const raw = buf.toString('latin1');
  const items = [];
  let pos = 0;

  while (true) {
    const startMatch = raw.slice(pos).match(/\* (\d+) FETCH \(/);
    if (!startMatch) break;
    const seqNum = Number(startMatch[1]);
    const blockStart = pos + startMatch.index;
    const afterStart = blockStart + startMatch[0].length;

    const uidMatch = raw.slice(afterStart, afterStart + 300).match(/UID (\d+)/);
    const uid = uidMatch ? Number(uidMatch[1]) : seqNum;

    const litMatch = raw.slice(afterStart).match(/\{(\d+)\}\r\n/);
    if (!litMatch) {
      pos = afterStart;
      continue;
    }
    const litLen = parseInt(litMatch[1], 10);
    const litByteStart = afterStart + litMatch.index + litMatch[0].length;
    const litByteEnd = litByteStart + litLen;
    const literalUtf8 = buf.subarray(litByteStart, litByteEnd).toString('utf-8');

    items.push({ seq: seqNum, uid, content: literalUtf8 });
    pos = litByteEnd;
  }
  return items;
}

async function fetchInboxList(email, appPassword, limit = 25) {
  const session = await createImapSession(email, appPassword);
  try {
    const sel = await session.sendCommand('SELECT INBOX');
    const selStr = sel.buffer.toString('utf-8');
    const existsMatch = selStr.match(/\* (\d+) EXISTS/);
    const totalMessages = existsMatch ? parseInt(existsMatch[1], 10) : 0;

    if (totalMessages === 0) {
      await session.sendCommand('LOGOUT').catch(() => {});
      session.close();
      return { totalMessages: 0, messages: [] };
    }

    const startSeq = Math.max(1, totalMessages - limit + 1);
    const fetchRes = await session.sendCommand(
      `FETCH ${startSeq}:${totalMessages} (UID BODY.PEEK[HEADER.FIELDS (FROM TO DELIVERED-TO X-ORIGINAL-TO SUBJECT DATE)])`
    );

    const rawItems = extractLiteralsFromImapFetch(fetchRes.buffer);
    const messages = rawItems
      .map(item => {
        const h = parseHeaders(item.content);
        const toRaw = h['delivered-to'] || h['x-original-to'] || h['to'] || '';
        const emailMatch = toRaw.match(/([a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
        return {
          seq: item.seq,
          uid: item.uid,
          from: h['from'] || 'Desconocido',
          to: emailMatch ? emailMatch[1] : toRaw,
          subject: h['subject'] || '(Sin asunto)',
          date: h['date'] || ''
        };
      })
      .sort((a, b) => b.seq - a.seq);

    // Descargar (parcialmente) el cuerpo solo de los correos nuevos para detectar el código
    const missing = messages.filter(m => !CODE_CACHE.has(m.uid)).map(m => m.uid);
    if (missing.length) {
      try {
        const bodyRes = await session.sendCommand(`UID FETCH ${missing.join(',')} (UID BODY.PEEK[]<0.60000>)`);
        extractLiteralsFromImapFetch(bodyRes.buffer).forEach(item => {
          const msg = messages.find(m => m.uid === item.uid);
          const parsed = parseMimeEntity(item.content);
          CODE_CACHE.set(item.uid, extractVerificationCode(msg ? msg.subject : '', parsed.text, parsed.html));
        });
      } catch {
        // Si falla la descarga del cuerpo, se intenta al menos con el asunto
      }
    }
    messages.forEach(m => {
      m.code = CODE_CACHE.has(m.uid) ? CODE_CACHE.get(m.uid) : extractVerificationCode(m.subject, '', '');
    });

    await session.sendCommand('LOGOUT').catch(() => {});
    session.close();
    return { totalMessages, messages };
  } catch (err) {
    session.close();
    throw err;
  }
}

async function fetchSingleMessageByUid(email, appPassword, uid) {
  const session = await createImapSession(email, appPassword);
  try {
    await session.sendCommand('SELECT INBOX');
    const fetchRes = await session.sendCommand(`UID FETCH ${Number(uid)} (UID BODY.PEEK[])`);
    const items = extractLiteralsFromImapFetch(fetchRes.buffer);
    await session.sendCommand('LOGOUT').catch(() => {});
    session.close();

    if (!items.length) {
      throw new Error('No se encontró el contenido del mensaje.');
    }

    const rawFull = items[0].content;
    const sepMatch = rawFull.match(/\r?\n\r?\n/);
    const headerText = sepMatch ? rawFull.slice(0, sepMatch.index) : '';
    const h = parseHeaders(headerText);
    const parsedBody = parseMimeEntity(rawFull);
    const toRaw = h['delivered-to'] || h['x-original-to'] || h['to'] || '';
    const emailMatch = toRaw.match(/([a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
    const code = extractVerificationCode(h['subject'] || '', parsedBody.text, parsedBody.html);
    CODE_CACHE.set(Number(uid), code);

    return {
      uid: Number(uid),
      from: h['from'] || 'Desconocido',
      to: emailMatch ? emailMatch[1] : toRaw,
      subject: h['subject'] || '(Sin asunto)',
      date: h['date'] || '',
      code,
      text: parsedBody.text || '',
      html: parsedBody.html || ''
    };
  } catch (err) {
    session.close();
    throw err;
  }
}

async function deleteMessageByUid(email, appPassword, uid) {
  const session = await createImapSession(email, appPassword);
  try {
    await session.sendCommand('SELECT INBOX');
    await session.sendCommand(`UID STORE ${Number(uid)} +X-GM-LABELS (\\Trash)`).catch(() => {});
    await session.sendCommand(`UID STORE ${Number(uid)} +FLAGS (\\Deleted)`);
    await session.sendCommand('EXPUNGE');
    await session.sendCommand('LOGOUT').catch(() => {});
    session.close();
    return { deletedUid: Number(uid) };
  } catch (err) {
    session.close();
    throw err;
  }
}

module.exports = {
  fetchInboxList,
  fetchSingleMessageByUid,
  deleteMessageByUid
};
