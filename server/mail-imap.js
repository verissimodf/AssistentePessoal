// Phase 4 — D7: real IMAP/SMTP transport (app password). OAuth is out of scope for this phase.
//
// This module implements the SAME interface the core expects from a transport
// (list/read/search/send) on top of imapflow + nodemailer. It is NOT wired in by default: the default
// transport in `mail-service.js` is still the mock. Activating it requires an explicit decision (D7)
// and operator-configured credentials — this code never authenticates on its own.
//
// Safety properties:
//  - the provider clients are INJECTABLE, so contract tests exercise the mapping without any socket;
//  - timeouts, bounded retries and error classification live in the core (`mail.js`), which wraps every
//    call — this adapter only throws the raw provider error and never logs it;
//  - credentials (user/app password) are only ever placed in the provider client options; they are
//    never returned, logged or embedded in error messages.

/** Provider endpoints (D7 direction: IMAPS 993 / SMTP 587 + STARTTLS). */
export const DEFAULT_HOSTS = {
  gmail: { imap: "imap.gmail.com", smtp: "smtp.gmail.com" },
  outlook: { imap: "outlook.office365.com", smtp: "outlook.office365.com" },
};

const loadImapFlow = async () => (await import("imapflow")).ImapFlow;
const loadNodemailer = async () => (await import("nodemailer")).default;

const address = (a) => (a?.address ? (a.name ? `${a.name} <${a.address}>` : a.address) : "");

/** Map an IMAP envelope to the core's metadata shape. Never returns the body. */
export function envelopeToMeta(uid, envelope = {}, flags) {
  const seen =
    typeof flags?.has === "function"
      ? flags.has("\\Seen")
      : Array.isArray(flags)
        ? flags.includes("\\Seen")
        : false;
  return {
    id: String(uid),
    date: envelope.date ? new Date(envelope.date).toISOString() : null,
    from: address(envelope.from?.[0]),
    subject: envelope.subject ?? "",
    unseen: !seen,
  };
}

const MAX_MIME_DEPTH = 10;

function normalizeCharset(cs) {
  const c = String(cs || "utf-8")
    .trim()
    .toLowerCase()
    .replace(/^["']|["']$/g, "");
  if (!c || c === "utf8" || c === "utf-8" || c === "us-ascii" || c === "ascii") return "utf-8";
  if (c === "latin1" || c === "latin-1" || c === "iso-8859-1" || c === "iso8859-1")
    return "iso-8859-1";
  if (c === "cp1252" || c === "windows-1252" || c === "win-1252") return "windows-1252";
  return c;
}

function decodeCharset(bytes, charset = "utf-8") {
  const norm = normalizeCharset(charset);
  try {
    return new TextDecoder(norm, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function decodeQuotedPrintable(input) {
  const unfolded = String(input || "").replace(/=\r?\n/g, "");
  const out = [];
  for (let i = 0; i < unfolded.length; i++) {
    if (
      unfolded[i] === "=" &&
      i + 2 < unfolded.length &&
      /^[0-9A-Fa-f]{2}$/.test(unfolded.slice(i + 1, i + 3))
    ) {
      out.push(parseInt(unfolded.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out.push(unfolded.charCodeAt(i) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

function decodeTransferEncoding(body, encoding = "7bit", isLatin1Binary = false) {
  const enc = String(encoding || "7bit")
    .trim()
    .toLowerCase();
  if (enc === "base64") {
    const cleaned = String(body || "").replace(/\s+/g, "");
    return Buffer.from(cleaned, "base64");
  }
  if (enc === "quoted-printable") {
    return decodeQuotedPrintable(body);
  }
  return Buffer.from(String(body || ""), isLatin1Binary ? "latin1" : "utf8");
}

/** Decode RFC 2047 encoded-word header values (=?charset?Q|B?...?=). */
export function decodeRfc2047(value) {
  if (!value || !String(value).includes("=?")) return String(value ?? "");
  // Collapse whitespace strictly between adjacent encoded words per RFC 2047 §6.2
  const joined = String(value).replace(/\?=\s+=\?/g, "?==?");
  return joined.replace(/=\?([^?]+)\?([QqBb])\?([^?]*)\?=/g, (_m, charset, enc, text) => {
    try {
      const bytes =
        enc.toUpperCase() === "B"
          ? Buffer.from(text, "base64")
          : decodeQuotedPrintable(text.replace(/_/g, " "));
      return decodeCharset(bytes, charset);
    } catch {
      return text;
    }
  });
}

/**
 * Parse an address header (From/To/Cc/...) into [{name, address}]. Deliberately small:
 * splits on commas outside quotes, accepts `Nome <a@b>` and bare `a@b`. Header values are
 * untrusted data — callers store/display them, never act on them.
 */
export function parseAddressList(value) {
  if (!value) return [];
  const parts = [];
  let current = "";
  let inQuotes = false;
  for (const ch of String(value)) {
    if (ch === '"') inQuotes = !inQuotes;
    if (ch === "," && !inQuotes) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts
    .map((part) => {
      const m = part.match(/^\s*(?:"([^"]*)"|([^<]*?))?\s*<([^>]+)>\s*$/);
      if (m) return { name: decodeRfc2047((m[1] ?? m[2] ?? "").trim()), address: m[3].trim() };
      const bare = part.trim();
      return bare ? { name: "", address: bare } : null;
    })
    .filter(Boolean);
}

function parseHeaders(headerBlock) {
  const unfolded = String(headerBlock || "").replace(/\r?\n[ \t]+/g, " ");
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim().toLowerCase();
    const val = decodeRfc2047(line.slice(colon + 1).trim());
    headers[key] = headers[key] ? `${headers[key]}, ${val}` : val;
  }
  return headers;
}

function parseContentType(headerValue) {
  if (!headerValue) return { mime: "text/plain", params: {} };
  const parts = String(headerValue).split(";");
  const mime = (parts[0] || "text/plain").trim().toLowerCase();
  const params = {};
  for (let i = 1; i < parts.length; i++) {
    const eq = parts[i].indexOf("=");
    if (eq <= 0) continue;
    const k = parts[i].slice(0, eq).trim().toLowerCase();
    let v = parts[i].slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    params[k] = v;
  }
  return { mime, params };
}

function stripHtmlForText(html) {
  return String(html || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitMultipart(body, boundary) {
  const delim = `--${boundary}`;
  const rawParts = [];
  const lines = String(body || "").split(/\r?\n/);
  let current = null;
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === `${delim}--`) {
      if (current !== null) rawParts.push(current.join("\r\n"));
      break;
    }
    if (trimmed === delim) {
      if (current !== null) rawParts.push(current.join("\r\n"));
      current = [];
      continue;
    }
    if (current !== null) current.push(line);
  }
  return rawParts;
}

function parseMimeEntity(rawStr, isLatin1Binary, depth = 0) {
  if (depth > MAX_MIME_DEPTH)
    return { headers: {}, text: "", html: "", parts: [], attachments: [] };
  const split = rawStr.search(/\r?\n\r?\n/);
  if (split === -1) {
    return { headers: {}, text: rawStr, html: "", parts: [], attachments: [] };
  }
  const headerBlock = rawStr.slice(0, split);
  const body = rawStr.slice(split).replace(/^\r?\n\r?\n/, "");
  const headers = parseHeaders(headerBlock);
  const { mime, params } = parseContentType(headers["content-type"]);
  const cte = headers["content-transfer-encoding"] || "7bit";
  const disp = String(headers["content-disposition"] || "").toLowerCase();

  if (mime.startsWith("multipart/") && params.boundary) {
    const rawParts = splitMultipart(body, params.boundary);
    const parsedParts = rawParts.map((p) => parseMimeEntity(p, isLatin1Binary, depth + 1));
    const texts = parsedParts.map((p) => p.text).filter(Boolean);
    const htmls = parsedParts.map((p) => p.html).filter(Boolean);
    const attachments = parsedParts.flatMap((p) => p.attachments || []);
    if (mime === "multipart/alternative") {
      return {
        headers,
        text: texts[0] || "",
        html: htmls[0] || "",
        parts: parsedParts,
        attachments,
      };
    }
    return {
      headers,
      text: texts.join("\n\n"),
      html: htmls.join("\n"),
      parts: parsedParts,
      attachments,
    };
  }

  // PR-M1 (arquivo local): anexo/inline e parte binária viram attachment com os bytes
  // DECODIFICADOS (base64/QP), para o arquivo guardar por hash sem reparsear o MIME bruto.
  // O nome vem de Content-Disposition filename= ou Content-Type name=, já decodificado
  // (RFC 2047) pelos headers; nunca é usado como caminho em disco pelo chamador.
  const dispParams = parseContentType(headers["content-disposition"] || "").params;
  const filename = dispParams.filename || params.name || "";
  const contentId = String(headers["content-id"] || "").replace(/^<|>$/g, "") || null;
  if (
    disp.startsWith("attachment") ||
    disp.startsWith("inline") ||
    filename ||
    !mime.startsWith("text/")
  ) {
    if (mime.startsWith("text/") && !disp.startsWith("attachment") && !filename && !contentId) {
      // text/* comum cai no ramo de texto abaixo
    } else {
      const bytes = decodeTransferEncoding(body, cte, isLatin1Binary);
      return {
        headers,
        text: "",
        html: "",
        parts: [],
        attachments: [
          {
            filename,
            mimeType: mime,
            contentId,
            disposition: disp.startsWith("inline") || contentId ? "inline" : "attachment",
            content: Buffer.from(bytes),
          },
        ],
      };
    }
  }

  if (mime === "text/html") {
    const bytes = decodeTransferEncoding(body, cte, isLatin1Binary);
    const html = decodeCharset(bytes, params.charset || "utf-8");
    return { headers, text: "", html, parts: [], attachments: [] };
  }

  if (mime.startsWith("text/")) {
    const bytes = decodeTransferEncoding(body, cte, isLatin1Binary);
    const text = decodeCharset(bytes, params.charset || "utf-8");
    return { headers, text, html: "", parts: [], attachments: [] };
  }

  return { headers, text: "", html: "", parts: [], attachments: [] };
}

/**
 * Genuine RFC 2045/2046 MIME parser: handles multipart/alternative, multipart/mixed,
 * multipart/related, nested multiparts, base64, quoted-printable, and charset decoding.
 */
export function parseMimeMessage(source) {
  if (!source) return { headers: {}, text: "", html: "", body: "", parts: [], attachments: [] };
  const isBuf = Buffer.isBuffer(source);
  const raw = isBuf ? source.toString("latin1") : String(source);
  const parsed = parseMimeEntity(raw, isBuf, 0);
  const body = parsed.text || (parsed.html ? stripHtmlForText(parsed.html) : "");
  return { ...parsed, body };
}

/**
 * Extract clean decoded text body from a raw RFC822/MIME message.
 * Prefers text/plain in multipart/alternative, falling back to stripped text/html.
 */
export function rawToBody(source) {
  if (!source) return "";
  const isBuf = Buffer.isBuffer(source);
  const raw = isBuf ? source.toString("latin1") : String(source);
  if (raw.search(/\r?\n\r?\n/) === -1) {
    return isBuf ? source.toString("utf8") : raw;
  }
  return parseMimeMessage(source).body;
}

/** TLS hardening shared by IMAP and SMTP: verify the certificate chain, never silently downgrade. */
const TLS_OPTIONS = { rejectUnauthorized: true, minVersion: "TLSv1.2" };

/**
 * Create the IMAP/SMTP transport. `createImapClient` and `createSmtpTransport` are async factories
 * (injectable for contract tests); by default they load imapflow/nodemailer lazily, so importing this
 * module never opens a socket.
 */
export function createImapSmtpTransport({
  hosts = DEFAULT_HOSTS,
  createImapClient,
  createSmtpTransport,
  imapPort = 993,
  smtpPort = 587,
  logger = false,
} = {}) {
  const imapFactory = createImapClient ?? (async (opts) => new (await loadImapFlow())(opts));
  const smtpFactory =
    createSmtpTransport ?? (async (opts) => (await loadNodemailer()).createTransport(opts));

  const endpoint = (account) => {
    const h = hosts[account?.type];
    if (!h) throw Object.assign(new Error("unsupported provider"), { code: "EUNKNOWN" });
    return h;
  };

  const withMailbox = async (account, fn) => {
    const h = endpoint(account);
    const client = await imapFactory({
      host: h.imap,
      port: imapPort,
      secure: true,
      tls: TLS_OPTIONS,
      auth: { user: account.user, pass: account.appPassword },
      logger,
    });
    // connect() is INSIDE the try: a failed connect still tears the client down (no leaked socket).
    try {
      await client.connect();
      const lock = await client.getMailboxLock("INBOX");
      try {
        return await fn(client);
      } finally {
        lock.release();
      }
    } finally {
      try {
        await client.logout();
      } catch {
        try {
          client.close?.();
        } catch {
          /* best effort */
        }
      }
    }
  };

  const fetchMetas = async (client, sequence) => {
    const out = [];
    for await (const m of client.fetch(sequence, { envelope: true, flags: true, uid: true })) {
      out.push(envelopeToMeta(m.uid, m.envelope, m.flags));
    }
    return out;
  };

  return {
    kind: "imap",

    /**
     * P1-B: prove IMAP connectivity/auth (connect + INBOX lock, then logout) and SMTP auth
     * (`transport.verify()`, which authenticates WITHOUT sending). Returns raw per-channel
     * outcomes; classification and redaction live in the core (`mail.js`).
     */
    async verify(account) {
      const out = {};
      try {
        await withMailbox(account, async () => {});
        out.imap = { ok: true };
      } catch (error) {
        out.imap = { ok: false, error };
      }
      try {
        const h = endpoint(account);
        const transport = await smtpFactory({
          host: h.smtp,
          port: smtpPort,
          secure: false,
          requireTLS: true,
          tls: TLS_OPTIONS,
          auth: { user: account.user, pass: account.appPassword },
        });
        try {
          await transport.verify();
          out.smtp = { ok: true };
        } finally {
          try {
            transport.close?.();
          } catch {
            /* best effort */
          }
        }
      } catch (error) {
        out.smtp = { ok: false, error };
      }
      return out;
    },

    async list(account, { limit, offset }) {
      return withMailbox(account, async (client) => {
        const total = client.mailbox?.exists ?? 0;
        if (total === 0) return { messages: [], total: 0 };
        const end = Math.max(1, total - offset);
        const start = Math.max(1, end - limit + 1);
        const messages = await fetchMetas(client, `${start}:${end}`);
        return { messages: messages.reverse(), total };
      });
    },

    async read(account, id) {
      return withMailbox(account, async (client) => {
        for await (const m of client.fetch(
          String(id),
          { envelope: true, flags: true, uid: true, source: true },
          { uid: true },
        )) {
          return { ...envelopeToMeta(m.uid, m.envelope, m.flags), body: rawToBody(m.source) };
        }
        throw Object.assign(new Error("message not found"), { code: "ENOENT" });
      });
    },

    async search(account, criteria, { limit, offset }) {
      return withMailbox(account, async (client) => {
        const query = {};
        if (criteria.from) query.from = criteria.from;
        if (criteria.subject) query.subject = criteria.subject;
        if (criteria.since) query.since = new Date(criteria.since);
        if (criteria.before) query.before = new Date(criteria.before);
        if (criteria.unseen !== undefined) query.seen = !criteria.unseen;
        const uids = await client.search(query, { uid: true });
        const total = uids.length;
        const slice = uids.slice(offset, offset + limit);
        const messages = slice.length ? await fetchMetas(client, slice.join(",")) : [];
        return { messages, total };
      });
    },

    async send(account, { to, subject, text }) {
      const h = endpoint(account);
      const transport = await smtpFactory({
        host: h.smtp,
        port: smtpPort,
        secure: false,
        requireTLS: true,
        tls: TLS_OPTIONS,
        auth: { user: account.user, pass: account.appPassword },
      });
      try {
        const info = await transport.sendMail({ from: account.user, to, subject, text });
        return { messageId: info?.messageId ?? null };
      } finally {
        try {
          transport.close?.();
        } catch {
          /* best effort */
        }
      }
    },
  };
}

/** Env var that opts into the real transport. */
export const TRANSPORT_ENV = "JARVIS_MAIL_TRANSPORT";

/**
 * Server-side opt-in for the real IMAP/SMTP transport. ONLY the exact value `imap` enables it —
 * absent, empty, misspelled or differently-cased values fall back to the mock (never a silent
 * activation). It reads the process environment only: no request, header or client value can reach it.
 */
export function transportFromEnv(env = {}) {
  return env[TRANSPORT_ENV] === "imap" ? createImapSmtpTransport() : null;
}
