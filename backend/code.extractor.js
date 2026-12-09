/**
 * Detecta códigos de verificación / confirmación (ej. 744720) dentro de un correo.
 */
const KEYWORDS =
  '(?:c[oó]digo|code|c[oó]d\\.?|verificaci[oó]n|verification|verify|confirmaci[oó]n|confirmation|confirm|otp|pin|token|clave|passcode|contrase[nñ]a temporal|security)';

function htmlToText(html) {
  if (!html) return '';
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<head[\s\S]*?<\/head>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|td|h\d|li|span|strong|b)>/gi, ' \n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, '&')
    .replace(/&[a-z]+;/gi, ' ');
}

function isValidCode(code) {
  if (!code) return false;
  // Evitar años (2024, 1999...) como falso positivo
  if (/^(19|20)\d{2}$/.test(code)) return false;
  return true;
}

function findCodeInText(text) {
  if (!text) return null;
  const clean = text.replace(/\s+/g, ' ');

  // 1. Palabra clave seguida del código: "Tu código es 744720" / "code: 744 720"
  const afterRe = new RegExp(KEYWORDS + '[^0-9]{0,60}?(?<![\\d#])(\\d{3}[ -]\\d{3}|\\d{4,8})(?!\\d)', 'gi');
  for (const m of clean.matchAll(afterRe)) {
    const code = m[1].replace(/[ -]/g, '');
    if (isValidCode(code)) return code;
  }

  // 2. Código antes de la palabra clave: "744720 es tu código"
  const beforeRe = new RegExp('(?<![\\d#])(\\d{4,8})(?!\\d)[^0-9]{0,30}?' + KEYWORDS, 'gi');
  for (const m of clean.matchAll(beforeRe)) {
    if (isValidCode(m[1])) return m[1];
  }

  // 3. Respaldo: número aislado de 6 dígitos
  const loneRe = /(?<![\d#.,:\/-])(\d{6})(?![\d.,:\/-]|px)/g;
  for (const m of clean.matchAll(loneRe)) {
    if (isValidCode(m[1])) return m[1];
  }

  return null;
}

function extractVerificationCode(subject, text, html) {
  return (
    findCodeInText(subject) ||
    findCodeInText(text) ||
    findCodeInText(htmlToText(html)) ||
    null
  );
}

module.exports = { extractVerificationCode };
