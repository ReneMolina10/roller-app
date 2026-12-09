package com.autoroller.account;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;

/**
 * Cliente IMAP sobre TLS nativo para Gmail (puerto 993), con decodificador MIME
 * y extractor de códigos OTP de verificación.
 */
public final class ImapClient {

    private static final Map<Long, String> CODE_CACHE = new ConcurrentHashMap<>();
    private static final String NO_CODE_SENTINEL = "__NO_CODE__";

    private static final String KEYWORDS =
        "(?:c[oó]digo|code|c[oó]d\\.?|verificaci[oó]n|verification|verify|confirmaci[oó]n|confirmation|confirm|otp|pin|token|clave|passcode|contrase[nñ]a temporal|security|access)";
    private static final Pattern AFTER_CODE_RE = Pattern.compile(
        KEYWORDS + "[^0-9]{0,60}?(?<![\\d#])(\\d{3}[ -]\\d{3}|\\d{4,8})(?!\\d)",
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
    );
    private static final Pattern BEFORE_CODE_RE = Pattern.compile(
        "(?<![\\d#])(\\d{4,8})(?!\\d)[^0-9]{0,30}?" + KEYWORDS,
        Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE
    );
    private static final Pattern LONE_6_RE = Pattern.compile("(?<![\\d#.,:/-])(\\d{6})(?![\\d.,:/-]|px)");
    private static final Pattern YEAR_RE = Pattern.compile("^(19|20)\\d{2}$");
    private static final Pattern EMAIL_RE = Pattern.compile("([a-zA-Z0-9._+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,})");
    private static final Pattern RFC2047_RE = Pattern.compile("=\\?([^?]+)\\?([bBqQ])\\?([^?]+)\\?=");

    public static class MailSummary {
        public int seq;
        public long uid;
        public String from;
        public String to;
        public String subject;
        public String date;
        public String code;
    }

    public static class InboxResult {
        public int totalMessages;
        public List<MailSummary> messages = new ArrayList<>();
    }

    public static class MailFull extends MailSummary {
        public String text;
        public String html;
    }

    private static class ImapLiteral {
        int seq;
        long uid;
        String content;
    }

    private static class Session implements AutoCloseable {
        final SSLSocket socket;
        final InputStream in;
        final OutputStream out;
        final String tagPrefix;
        int tagCounter = 1;

        Session(String host, int port) throws Exception {
            SSLSocketFactory factory = (SSLSocketFactory) SSLSocketFactory.getDefault();
            this.socket = (SSLSocket) factory.createSocket(host, port);
            this.socket.setSoTimeout(15000);
            this.socket.startHandshake();
            this.in = socket.getInputStream();
            this.out = socket.getOutputStream();
            this.tagPrefix = "AR" + ((int) (Math.random() * 9000) + 1000) + "_";
            readUntilGreeting();
        }

        private void readUntilGreeting() throws Exception {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            while (true) {
                int read = in.read(chunk);
                if (read == -1) throw new IllegalStateException("Conexión IMAP cerrada inesperadamente.");
                buf.write(chunk, 0, read);
                String str = new String(buf.toByteArray(), StandardCharsets.ISO_8859_1);
                if (str.contains("\r\n")) return;
            }
        }

        byte[] sendCommand(String command) throws Exception {
            String tag = tagPrefix + (tagCounter++);
            String line = tag + " " + command + "\r\n";
            out.write(line.getBytes(StandardCharsets.UTF_8));
            out.flush();

            Pattern doneRe = Pattern.compile("(?:^|\\r\\n)" + Pattern.quote(tag) + " (OK|NO|BAD) ([^\\r\\n]*)\\r\\n");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];

            while (true) {
                int read = in.read(chunk);
                if (read == -1) throw new IllegalStateException("Conexión IMAP interrumpida.");
                buf.write(chunk, 0, read);
                byte[] bytes = buf.toByteArray();
                String latin = new String(bytes, StandardCharsets.ISO_8859_1);
                Matcher m = doneRe.matcher(latin);
                if (m.find()) {
                    String status = m.group(1);
                    String info = m.group(2);
                    if (!"OK".equals(status)) {
                        throw new IllegalStateException("Respuesta IMAP (" + status + "): " + info);
                    }
                    return bytes;
                }
            }
        }

        @Override
        public void close() {
            try {
                socket.close();
            } catch (Exception ignored) {
            }
        }
    }

    private static Session openAuthenticated(String host, int port, String email, String appPassword) throws Exception {
        String cleanUser = email != null ? email.trim() : "";
        String cleanPass = appPassword != null ? appPassword.replaceAll("\\s+", "") : "";
        if (cleanUser.isEmpty() || cleanPass.isEmpty()) {
            throw new IllegalArgumentException("Configura tu correo Gmail y contraseña de aplicación en Ajustes.");
        }

        Session session = new Session(host, port);
        try {
            String escapedUser = cleanUser.replace("\\", "\\\\").replace("\"", "\\\"");
            String escapedPass = cleanPass.replace("\\", "\\\\").replace("\"", "\\\"");
            session.sendCommand("LOGIN \"" + escapedUser + "\" \"" + escapedPass + "\"");
            return session;
        } catch (Exception ex) {
            session.close();
            throw new IllegalStateException(
                "Credenciales rechazadas por Gmail. Verifica tu correo y contraseña de aplicación de 16 letras."
            );
        }
    }

    public static InboxResult fetchInboxList(String host, int port, String email, String appPassword, int limit)
        throws Exception {
        try (Session session = openAuthenticated(host, port, email, appPassword)) {
            byte[] selBytes = session.sendCommand("SELECT INBOX");
            String selStr = new String(selBytes, StandardCharsets.UTF_8);
            Matcher existsMatcher = Pattern.compile("\\* (\\d+) EXISTS").matcher(selStr);
            int totalMessages = existsMatcher.find() ? Integer.parseInt(existsMatcher.group(1)) : 0;

            InboxResult result = new InboxResult();
            result.totalMessages = totalMessages;
            if (totalMessages == 0) {
                tryLogout(session);
                return result;
            }

            int safeLimit = Math.max(1, Math.min(limit, 120));
            int startSeq = Math.max(1, totalMessages - safeLimit + 1);
            byte[] fetchBytes = session.sendCommand(
                "FETCH " + startSeq + ":" + totalMessages +
                " (UID BODY.PEEK[HEADER.FIELDS (FROM TO DELIVERED-TO X-ORIGINAL-TO SUBJECT DATE)])"
            );

            List<ImapLiteral> rawItems = extractLiterals(fetchBytes);
            List<MailSummary> messages = new ArrayList<>();
            for (ImapLiteral item : rawItems) {
                Map<String, String> h = parseHeaders(item.content);
                MailSummary msg = new MailSummary();
                msg.seq = item.seq;
                msg.uid = item.uid;
                msg.from = nonEmpty(h.get("from"), "Desconocido");
                msg.to = extractEmailAddress(firstNonEmpty(h.get("delivered-to"), h.get("x-original-to"), h.get("to")));
                msg.subject = nonEmpty(h.get("subject"), "(Sin asunto)");
                msg.date = nonEmpty(h.get("date"), "");
                messages.add(msg);
            }

            Collections.sort(messages, (a, b) -> Integer.compare(b.seq, a.seq));

            // Descargar cuerpo parcial solo para UIDs aún no cacheados
            List<String> missingUids = new ArrayList<>();
            Map<Long, MailSummary> byUid = new HashMap<>();
            for (MailSummary m : messages) {
                byUid.put(m.uid, m);
                if (!CODE_CACHE.containsKey(m.uid)) {
                    missingUids.add(String.valueOf(m.uid));
                }
            }

            if (!missingUids.isEmpty()) {
                try {
                    String uidCsv = join(missingUids, ",");
                    byte[] bodyBytes = session.sendCommand("UID FETCH " + uidCsv + " (UID BODY.PEEK[]<0.60000>)");
                    for (ImapLiteral lit : extractLiterals(bodyBytes)) {
                        MailSummary msg = byUid.get(lit.uid);
                        ParsedBody parsed = parseMimeEntity(lit.content);
                        String code = extractVerificationCode(msg != null ? msg.subject : "", parsed.text, parsed.html);
                        CODE_CACHE.put(lit.uid, code != null ? code : NO_CODE_SENTINEL);
                    }
                } catch (Exception ignored) {
                    // Respaldo: intentar extraer del asunto
                }
            }

            for (MailSummary m : messages) {
                if (CODE_CACHE.containsKey(m.uid)) {
                    String cached = CODE_CACHE.get(m.uid);
                    m.code = NO_CODE_SENTINEL.equals(cached) ? null : cached;
                } else {
                    m.code = extractVerificationCode(m.subject, "", "");
                }
            }

            tryLogout(session);
            result.messages = messages;
            return result;
        }
    }

    public static MailFull fetchSingleMessageByUid(
        String host,
        int port,
        String email,
        String appPassword,
        long uid
    ) throws Exception {
        try (Session session = openAuthenticated(host, port, email, appPassword)) {
            session.sendCommand("SELECT INBOX");
            byte[] fetchBytes = session.sendCommand("UID FETCH " + uid + " (UID BODY.PEEK[])");
            tryLogout(session);

            List<ImapLiteral> items = extractLiterals(fetchBytes);
            if (items.isEmpty()) {
                throw new IllegalStateException("No se encontró el contenido del mensaje.");
            }

            String rawFull = items.get(0).content;
            int sepIdx = indexOfHeaderSeparator(rawFull);
            String headerText = sepIdx != -1 ? rawFull.substring(0, sepIdx) : "";
            Map<String, String> h = parseHeaders(headerText);
            ParsedBody body = parseMimeEntity(rawFull);

            MailFull full = new MailFull();
            full.uid = uid;
            full.from = nonEmpty(h.get("from"), "Desconocido");
            full.to = extractEmailAddress(firstNonEmpty(h.get("delivered-to"), h.get("x-original-to"), h.get("to")));
            full.subject = nonEmpty(h.get("subject"), "(Sin asunto)");
            full.date = nonEmpty(h.get("date"), "");
            full.text = body.text != null ? body.text : "";
            full.html = body.html != null ? body.html : "";
            full.code = extractVerificationCode(full.subject, full.text, full.html);
            CODE_CACHE.put(uid, full.code != null ? full.code : NO_CODE_SENTINEL);
            return full;
        }
    }

    public static void deleteMessageByUid(String host, int port, String email, String appPassword, long uid)
        throws Exception {
        try (Session session = openAuthenticated(host, port, email, appPassword)) {
            session.sendCommand("SELECT INBOX");
            try {
                session.sendCommand("UID STORE " + uid + " +X-GM-LABELS (\\Trash)");
            } catch (Exception ignored) {
            }
            session.sendCommand("UID STORE " + uid + " +FLAGS (\\Deleted)");
            session.sendCommand("EXPUNGE");
            tryLogout(session);
            CODE_CACHE.remove(uid);
        }
    }

    private static void tryLogout(Session session) {
        try {
            session.sendCommand("LOGOUT");
        } catch (Exception ignored) {
        }
    }

    private static List<ImapLiteral> extractLiterals(byte[] buf) {
        String raw = new String(buf, StandardCharsets.ISO_8859_1);
        List<ImapLiteral> items = new ArrayList<>();
        Pattern fetchStartRe = Pattern.compile("\\* (\\d+) FETCH \\(");
        Pattern uidRe = Pattern.compile("UID (\\d+)");
        Pattern litRe = Pattern.compile("\\{(\\d+)\\}\\r\\n");

        int pos = 0;
        while (pos < raw.length()) {
            Matcher sm = fetchStartRe.matcher(raw);
            if (!sm.find(pos)) break;
            int seqNum = Integer.parseInt(sm.group(1));
            int afterStart = sm.end();

            int uidScanEnd = Math.min(raw.length(), afterStart + 300);
            Matcher um = uidRe.matcher(raw.substring(afterStart, uidScanEnd));
            long uid = um.find() ? Long.parseLong(um.group(1)) : seqNum;

            Matcher lm = litRe.matcher(raw);
            if (!lm.find(afterStart)) {
                pos = afterStart;
                continue;
            }
            int litLen = Integer.parseInt(lm.group(1));
            int litByteStart = lm.end();
            int litByteEnd = Math.min(buf.length, litByteStart + litLen);

            ImapLiteral lit = new ImapLiteral();
            lit.seq = seqNum;
            lit.uid = uid;
            lit.content = new String(buf, litByteStart, Math.max(0, litByteEnd - litByteStart), StandardCharsets.UTF_8);
            items.add(lit);
            pos = litByteEnd;
        }
        return items;
    }

    private static Map<String, String> parseHeaders(String headerText) {
        Map<String, String> map = new HashMap<>();
        if (headerText == null || headerText.isEmpty()) return map;
        String unfolded = headerText.replaceAll("\\r?\\n[ \\t]+", " ");
        String[] lines = unfolded.split("\\r?\\n");
        for (String line : lines) {
            int idx = line.indexOf(':');
            if (idx <= 0) continue;
            String key = line.substring(0, idx).trim().toLowerCase(Locale.US);
            String val = decodeRfc2047(line.substring(idx + 1).trim());
            if (!map.containsKey(key) || map.get(key).isEmpty()) {
                map.put(key, val);
            }
        }
        return map;
    }

    private static String decodeRfc2047(String value) {
        if (value == null || !value.contains("=?")) return value;
        Matcher m = RFC2047_RE.matcher(value);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String charsetName = m.group(1);
            String encoding = m.group(2).toUpperCase(Locale.US);
            String encodedText = m.group(3);
            String decoded = encodedText;
            try {
                Charset cs = Charset.isSupported(charsetName) ? Charset.forName(charsetName) : StandardCharsets.UTF_8;
                if ("B".equals(encoding)) {
                    byte[] bytes = Base64.decode(encodedText, Base64.DEFAULT);
                    decoded = new String(bytes, cs);
                } else if ("Q".equals(encoding)) {
                    decoded = decodeQuotedPrintable(encodedText.replace('_', ' '), cs);
                }
            } catch (Exception ignored) {
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(decoded));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    private static String decodeQuotedPrintable(String input, Charset cs) {
        if (input == null) return "";
        String cleaned = input.replaceAll("=\\r?\\n", "");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (int i = 0; i < cleaned.length(); i++) {
            char c = cleaned.charAt(i);
            if (c == '=' && i + 2 < cleaned.length()) {
                String hex = cleaned.substring(i + 1, i + 3);
                try {
                    out.write(Integer.parseInt(hex, 16));
                    i += 2;
                    continue;
                } catch (NumberFormatException ignored) {
                }
            }
            out.write((byte) c);
        }
        return new String(out.toByteArray(), cs);
    }

    private static class ParsedBody {
        String text = "";
        String html = "";
    }

    private static ParsedBody parseMimeEntity(String raw) {
        ParsedBody result = new ParsedBody();
        if (raw == null || raw.isEmpty()) return result;

        int sep = indexOfHeaderSeparator(raw);
        if (sep == -1) {
            result.text = raw;
            return result;
        }
        String headerPart = raw.substring(0, sep);
        int bodyStart = raw.startsWith("\r\n\r\n", sep) ? sep + 4 : sep + 2;
        String bodyPart = bodyStart < raw.length() ? raw.substring(bodyStart) : "";

        Map<String, String> headers = parseHeaders(headerPart);
        String contentType = nonEmpty(headers.get("content-type"), "text/plain").toLowerCase(Locale.US);
        String transferEncoding = nonEmpty(headers.get("content-transfer-encoding"), "").toLowerCase(Locale.US);

        if (contentType.contains("multipart/")) {
            Matcher bm = Pattern.compile("boundary=\"?([^\";\\r\\n]+)\"?", Pattern.CASE_INSENSITIVE)
                .matcher(nonEmpty(headers.get("content-type"), ""));
            if (bm.find()) {
                String boundary = "--" + bm.group(1).trim();
                String[] parts = bodyPart.split(Pattern.quote(boundary));
                for (String part : parts) {
                    String trimmed = part.trim();
                    if (trimmed.isEmpty() || "--".equals(trimmed) || trimmed.startsWith("--")) continue;
                    ParsedBody sub = parseMimeEntity(trimmed);
                    if (result.text.isEmpty() && !sub.text.isEmpty()) result.text = sub.text;
                    if (result.html.isEmpty() && !sub.html.isEmpty()) result.html = sub.html;
                }
                return result;
            }
        }

        String decoded = decodeTransferBody(bodyPart, transferEncoding);
        if (contentType.contains("text/html")) {
            result.html = decoded;
        } else if (contentType.contains("text/plain") || !contentType.contains("application/")) {
            result.text = decoded;
        }
        return result;
    }

    private static String decodeTransferBody(String body, String encoding) {
        if (body == null) return "";
        try {
            if (encoding.contains("base64")) {
                String compact = body.replaceAll("\\s+", "");
                byte[] bytes = Base64.decode(compact, Base64.DEFAULT);
                return new String(bytes, StandardCharsets.UTF_8);
            }
            if (encoding.contains("quoted-printable")) {
                return decodeQuotedPrintable(body, StandardCharsets.UTF_8);
            }
        } catch (Exception ignored) {
        }
        return body;
    }

    public static String extractVerificationCode(String subject, String text, String html) {
        String c = findCodeInText(subject);
        if (c != null) return c;
        c = findCodeInText(text);
        if (c != null) return c;
        return findCodeInText(htmlToText(html));
    }

    private static String htmlToText(String html) {
        if (html == null || html.isEmpty()) return "";
        return html
            .replaceAll("(?is)<style.*?</style>", " ")
            .replaceAll("(?is)<script.*?</script>", " ")
            .replaceAll("(?is)<head.*?</head>", " ")
            .replaceAll("(?i)<br\\s*/?>", "\n")
            .replaceAll("(?i)</(p|div|tr|td|h\\d|li|span|strong|b)>", " \n")
            .replaceAll("<[^>]+>", " ")
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replaceAll("&[a-z]+;", " ");
    }

    private static String findCodeInText(String text) {
        if (text == null || text.isEmpty()) return null;
        String clean = text.replaceAll("\\s+", " ");

        Matcher m1 = AFTER_CODE_RE.matcher(clean);
        while (m1.find()) {
            String code = m1.group(1).replaceAll("[ -]", "");
            if (isValidCode(code)) return code;
        }

        Matcher m2 = BEFORE_CODE_RE.matcher(clean);
        while (m2.find()) {
            String code = m2.group(1);
            if (isValidCode(code)) return code;
        }

        Matcher m3 = LONE_6_RE.matcher(clean);
        while (m3.find()) {
            String code = m3.group(1);
            if (isValidCode(code)) return code;
        }
        return null;
    }

    private static boolean isValidCode(String code) {
        if (code == null || code.isEmpty()) return false;
        return !YEAR_RE.matcher(code).matches();
    }

    private static int indexOfHeaderSeparator(String raw) {
        int idx1 = raw.indexOf("\r\n\r\n");
        int idx2 = raw.indexOf("\n\n");
        if (idx1 == -1) return idx2;
        if (idx2 == -1) return idx1;
        return Math.min(idx1, idx2);
    }

    private static String extractEmailAddress(String raw) {
        if (raw == null || raw.isEmpty()) return "";
        Matcher m = EMAIL_RE.matcher(raw);
        return m.find() ? m.group(1) : raw;
    }

    private static String firstNonEmpty(String... vals) {
        for (String v : vals) {
            if (v != null && !v.trim().isEmpty()) return v.trim();
        }
        return "";
    }

    private static String nonEmpty(String val, String fallback) {
        return (val != null && !val.trim().isEmpty()) ? val.trim() : fallback;
    }

    private static String join(List<String> list, String sep) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(sep);
            sb.append(list.get(i));
        }
        return sb.toString();
    }
}
