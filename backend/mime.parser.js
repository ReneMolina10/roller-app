/**
 * Decodificadores MIME, RFC 2047, Quoted-Printable y Base64
 */
function decodeQuotedPrintableBytes(str) {
  const cleaned = str.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < cleaned.length; i++) {
    if (cleaned[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(cleaned.charCodeAt(i));
    }
  }
  return Buffer.from(bytes);
}

function decodeMimeWords(str) {
  if (!str) return '';
  return str
    .replace(/\?=(\s+)=\?/g, '?==?')
    .replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, charset, encoding, text) => {
      try {
        const enc = encoding.toUpperCase();
        const buf = enc === 'B'
          ? Buffer.from(text, 'base64')
          : decodeQuotedPrintableBytes(text.replace(/_/g, ' '));
        return buf.toString('utf-8');
      } catch {
        return text;
      }
    });
}

function parseHeaders(headerText) {
  const unfolded = headerText.replace(/\r?\n[ \t]+/g, ' ');
  const lines = unfolded.split(/\r?\n/);
  const headers = {};
  for (const line of lines) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      const key = line.slice(0, idx).trim().toLowerCase();
      const val = line.slice(idx + 1).trim();
      headers[key] = decodeMimeWords(val);
    }
  }
  return headers;
}

function decodeBodyContent(rawBody, transferEncoding) {
  const enc = (transferEncoding || '').toLowerCase().trim();
  if (enc === 'base64') {
    return Buffer.from(rawBody.replace(/\s+/g, ''), 'base64').toString('utf-8');
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintableBytes(rawBody).toString('utf-8');
  }
  return rawBody;
}

function parseMimeEntity(rawEntity) {
  const sepMatch = rawEntity.match(/\r?\n\r?\n/);
  if (!sepMatch) {
    return { text: rawEntity, html: '' };
  }
  const headerPart = rawEntity.slice(0, sepMatch.index);
  const bodyPart = rawEntity.slice(sepMatch.index + sepMatch[0].length);
  const headers = parseHeaders(headerPart);
  const contentType = headers['content-type'] || 'text/plain';
  const transferEncoding = headers['content-transfer-encoding'] || '';

  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (contentType.toLowerCase().includes('multipart/') && boundaryMatch) {
    const boundary = boundaryMatch[1] || boundaryMatch[2];
    const parts = bodyPart.split(`--${boundary}`);
    let html = '';
    let text = '';

    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      if (part.startsWith('--')) break;
      const trimmedPart = part.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      const parsedSub = parseMimeEntity(trimmedPart);
      if (parsedSub.html && !html) html = parsedSub.html;
      if (parsedSub.text && !text) text = parsedSub.text;
    }
    return { text, html };
  }

  const decoded = decodeBodyContent(bodyPart, transferEncoding);
  if (contentType.toLowerCase().includes('text/html')) {
    return { text: '', html: decoded };
  }
  if (contentType.toLowerCase().includes('text/plain')) {
    return { text: decoded, html: '' };
  }
  return { text: '', html: '' };
}

module.exports = {
  parseHeaders,
  parseMimeEntity
};
