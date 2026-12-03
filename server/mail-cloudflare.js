// Phase 4 — Cloudflare/Mailflare transport adapter for Kayla.
//
// Implements the standard mail transport contract (list/read/search/send/verify)
// backed by a Cloudflare Worker deployment of Mailflare (https://github.com/hieunc229/mailflare)
// and Cloudflare Email Routing / Email Sending.
//
// Safety properties:
//  - Provider HTTP client (`fetchClient`) is injectable so contract tests run 100% offline;
//  - Credentials (Bearer token / CF_TOKEN / API key) are never logged, echoed or leaked in error messages;
//  - Fail-closed: invalid or missing endpoints throw clean classified errors (EAUTH, ENOTFOUND, etc.);
//  - Portable defaults: configured via MAILFLARE_URL / JARVIS_MAILFLARE_URL and MAIL_FROM / JARVIS_MAIL_FROM.

export const DEFAULT_MAILFLARE_URL =
  process.env.MAILFLARE_URL || process.env.JARVIS_MAILFLARE_URL || "";
export const DEFAULT_MAIL_FROM =
  process.env.MAIL_FROM || process.env.JARVIS_MAIL_FROM || "noreply@kayla.local";

const sanitizeUrl = (url) =>
  String(url || "")
    .trim()
    .replace(/\/+$/, "");

/** Normalise message from Mailflare API schema to Jarvis core envelope metadata. */
export function mailflareRowToMeta(row = {}) {
  const sender =
    row.from ||
    row.fromAddr ||
    row.sender ||
    (row.fromName
      ? `${row.fromName} <${row.fromAddress || row.fromAddr || ""}>`
      : row.fromAddress) ||
    "";
  const date = row.createdAt || row.date || row.receivedAt;
  return {
    id: String(row.id ?? ""),
    date: date ? new Date(date).toISOString() : new Date().toISOString(),
    from: String(sender).trim(),
    subject: String(row.subject ?? ""),
    unseen: !(row.read || row.isRead || row.readAt || row.seen),
  };
}

export function createCloudflareMailTransport({
  fetchClient = globalThis.fetch,
  defaultUrl = DEFAULT_MAILFLARE_URL,
  defaultToken = null,
  defaultFrom = DEFAULT_MAIL_FROM,
  defaultMailboxId = null,
} = {}) {
  let cachedMailboxId = null;

  const getEndpoint = (account) => {
    const url = sanitizeUrl(
      account?.workerUrl ||
        account?.url ||
        process.env.MAILFLARE_URL ||
        process.env.JARVIS_MAILFLARE_URL ||
        defaultUrl,
    );
    if (!url || !url.startsWith("http")) {
      throw Object.assign(new Error("unconfigured or invalid Cloudflare/Mailflare URL"), {
        code: "ENOTFOUND",
      });
    }
    const token =
      account?.apiKey ||
      account?.token ||
      account?.appPassword ||
      process.env.MAILFLARE_API_KEY ||
      process.env.JARVIS_MAILFLARE_API_KEY ||
      process.env.CF_TOKEN ||
      defaultToken;
    const from =
      account?.user || process.env.MAIL_FROM || process.env.JARVIS_MAIL_FROM || defaultFrom;
    const mailboxId =
      account?.mailboxId ||
      process.env.MAILFLARE_MAILBOX_ID ||
      process.env.JARVIS_MAILFLARE_MAILBOX_ID ||
      defaultMailboxId ||
      cachedMailboxId ||
      null;
    return { url, token, from, mailboxId };
  };

  const callApi = async (account, path, options = {}) => {
    const { url, token } = getEndpoint(account);
    const headers = {
      Accept: "application/json",
      ...(options.headers || {}),
    };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    const fullUrl = `${url}${path.startsWith("/") ? "" : "/"}${path}`;
    let res;
    try {
      res = await fetchClient(fullUrl, {
        ...options,
        headers,
      });
    } catch (err) {
      const msg = String(err?.message || err);
      if (/timeout|timed out|abort/i.test(msg)) {
        throw Object.assign(new Error("Cloudflare mail request timed out"), { code: "ETIMEDOUT" });
      }
      if (/getaddrinfo|enotfound|dns/i.test(msg)) {
        throw Object.assign(new Error("Cloudflare mail host not found"), { code: "ENOTFOUND" });
      }
      throw Object.assign(new Error("Cloudflare mail connection failed"), { code: "ECONNREFUSED" });
    }

    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw Object.assign(new Error("Cloudflare mail authorization failed"), { code: "EAUTH" });
      }
      if (res.status === 404) {
        throw Object.assign(new Error("Message or resource not found"), { code: "ENOENT" });
      }
      throw Object.assign(new Error(`Cloudflare mail API error: ${res.status}`), {
        code: "EUNKNOWN",
        status: res.status,
      });
    }
    return res.json();
  };

  return {
    kind: "cloudflare",

    /**
     * Proves connectivity and authentication against Mailflare / Cloudflare endpoints
     * WITHOUT sending any email. Maps to standard imap (read) + smtp (send) channel status.
     */
    async verify(account) {
      const out = {};
      try {
        await callApi(account, "/api/v1/messages?limit=1");
        out.imap = { ok: true };
        out.smtp = { ok: true };
      } catch (error) {
        out.imap = { ok: false, error };
        out.smtp = { ok: false, error };
      }
      return out;
    },

    async list(account, { limit = 20, offset = 0 } = {}) {
      const safeLimit = Math.min(Math.max(1, limit), 100);
      const safeOffset = Math.max(0, offset);
      const data = await callApi(
        account,
        `/api/v1/messages?limit=${encodeURIComponent(safeLimit)}&offset=${encodeURIComponent(safeOffset)}`,
      );
      const rawList = Array.isArray(data?.messages)
        ? data.messages
        : Array.isArray(data)
          ? data
          : [];
      const discoveredMbx = rawList.find((r) => r?.mailboxId)?.mailboxId;
      if (discoveredMbx && !cachedMailboxId) cachedMailboxId = String(discoveredMbx);
      const messages = rawList.map(mailflareRowToMeta);
      const total = Number.isFinite(data?.total) ? data.total : messages.length;
      return { messages, total };
    },

    async read(account, id) {
      if (!id || typeof id !== "string") {
        throw Object.assign(new Error("invalid id"), { code: "ENOENT" });
      }
      let data;
      try {
        data = await callApi(account, `/api/v1/messages/${encodeURIComponent(id)}`);
      } catch (err) {
        if (err.code === "ENOENT" || err.status === 404) {
          // Fallback to searching messages list
          const listRes = await this.list(account, { limit: 100, offset: 0 });
          const found = listRes.messages.find((m) => m.id === id);
          if (!found) throw err;
          return { ...found, body: "" };
        }
        throw err;
      }
      const message = data?.message || data || {};
      if (message.mailboxId && !cachedMailboxId) cachedMailboxId = String(message.mailboxId);
      const meta = mailflareRowToMeta(message);
      const body =
        message.textBody || message.text || message.body || message.htmlBody || message.html || "";
      return { ...meta, body };
    },

    async search(account, criteria = {}, { limit = 20, offset = 0 } = {}) {
      const safeLimit = Math.min(Math.max(1, limit), 100);
      const safeOffset = Math.max(0, offset);
      const qTerms = [];
      if (criteria.from) qTerms.push(`from:${criteria.from}`);
      if (criteria.subject) qTerms.push(`subject:${criteria.subject}`);
      if (criteria.unseen !== undefined) qTerms.push(criteria.unseen ? "is:unread" : "is:read");
      if (criteria.q) qTerms.push(criteria.q);
      const q = encodeURIComponent(qTerms.join(" "));

      const path = `/api/v1/messages?q=${q}&limit=${encodeURIComponent(safeLimit)}&offset=${encodeURIComponent(safeOffset)}`;
      const data = await callApi(account, path);
      const rawList = Array.isArray(data?.messages)
        ? data.messages
        : Array.isArray(data)
          ? data
          : [];
      const discoveredMbx = rawList.find((r) => r?.mailboxId)?.mailboxId;
      if (discoveredMbx && !cachedMailboxId) cachedMailboxId = String(discoveredMbx);
      const messages = rawList.map(mailflareRowToMeta);
      const total = Number.isFinite(data?.total) ? data.total : messages.length;
      return { messages, total };
    },

    async send(account, { to, subject, text, html } = {}) {
      const endpoint = getEndpoint(account);
      const buildPayload = (mbxId) => ({
        ...(mbxId ? { mailboxId: mbxId } : {}),
        from: endpoint.from || DEFAULT_MAIL_FROM,
        to,
        subject: subject || "",
        text: text || "",
        ...(html ? { html } : {}),
      });
      const postSend = (mbxId) =>
        callApi(account, "/api/v1/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPayload(mbxId)),
        });

      let res;
      try {
        res = await postSend(endpoint.mailboxId);
      } catch (err) {
        if (!endpoint.mailboxId && (err?.status === 400 || err?.status === 422)) {
          const probe = await callApi(account, "/api/v1/messages?limit=1");
          const rows = Array.isArray(probe?.messages)
            ? probe.messages
            : Array.isArray(probe)
              ? probe
              : [];
          const found = rows.find((r) => r?.mailboxId)?.mailboxId;
          if (!found) throw err;
          cachedMailboxId = String(found);
          res = await postSend(cachedMailboxId);
        } else {
          throw err;
        }
      }
      return { messageId: res?.id || res?.messageId || `cf-${Date.now()}` };
    },
  };
}

export function cloudflareTransportFromEnv(env = process.env) {
  if (env.JARVIS_MAIL_TRANSPORT === "cloudflare" || env.MAILFLARE_URL || env.JARVIS_MAILFLARE_URL) {
    return createCloudflareMailTransport();
  }
  return null;
}
