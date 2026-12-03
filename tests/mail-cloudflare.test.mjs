// Unit & contract tests for Cloudflare / Mailflare transport adapter.
// Uses fake injectable HTTP client: NO real network, NO socket, NO credentials sent.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createCloudflareMailTransport,
  mailflareRowToMeta,
  cloudflareTransportFromEnv,
  DEFAULT_MAIL_FROM,
} from "../server/mail-cloudflare.js";
import { createMailService, MailError } from "../server/mail.js";

const TOKEN = "CF_SECRET_TOKEN_XYZ_123";
const ACCOUNT = {
  type: "cloudflare",
  enabled: true,
  user: "contato@laytech.com.br",
  apiKey: TOKEN,
  workerUrl: "https://mailflare.laytech-ia.workers.dev",
};

/** Create a mock fetch that records requests and returns scripted responses. */
function createFakeFetch(routes = {}) {
  const calls = [];
  const fakeFetch = async (url, opts = {}) => {
    calls.push({ url, ...opts });
    const urlObj = new URL(url);
    const pathname = urlObj.pathname;
    const method = opts.method || "GET";
    const key = `${method} ${pathname}`;

    if (routes[key]) {
      const handler = routes[key];
      if (typeof handler === "function") return handler(urlObj, opts);
      return {
        ok: handler.ok ?? true,
        status: handler.status ?? 200,
        async json() {
          return handler.data ?? {};
        },
      };
    }

    // Default route matchers
    if (pathname.endsWith("/api/v1/messages")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            messages: [
              {
                id: "msg-101",
                createdAt: "2026-11-16T12:00:00Z",
                from: "cliente@empresa.com",
                subject: "Contato comercial",
                isRead: false,
                text: "Ola, gostaria de uma proposta comercial.",
              },
            ],
            total: 1,
          };
        },
      };
    }

    if (pathname.startsWith("/api/v1/messages/")) {
      const id = pathname.split("/").pop();
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            id,
            createdAt: "2026-11-16T12:00:00Z",
            from: "cliente@empresa.com",
            subject: "Contato comercial",
            isRead: true,
            text: "Corpo do e-mail da mensagem detalhada.\n<script>alert(1)</script>",
          };
        },
      };
    }

    if (pathname.endsWith("/api/v1/send")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return { id: "cf-send-999" };
        },
      };
    }

    return {
      ok: false,
      status: 404,
      async json() {
        return { error: "not found" };
      },
    };
  };
  return { calls, fakeFetch };
}

test("mailflareRowToMeta: normalises fields to standard metadata shape", () => {
  const meta = mailflareRowToMeta({
    id: "cf-42",
    createdAt: "2026-10-15T10:00:00.000Z",
    from: "Laytech Support <contato@laytech.com.br>",
    subject: "Bem-vindo",
    isRead: false,
  });
  assert.equal(meta.id, "cf-42");
  assert.equal(meta.from, "Laytech Support <contato@laytech.com.br>");
  assert.equal(meta.subject, "Bem-vindo");
  assert.equal(meta.unseen, true);
  assert.equal(meta.date, "2026-10-15T10:00:00.000Z");
});

test("verify: connectivity probe succeeds and reports ok for imap and smtp", async () => {
  const { calls, fakeFetch } = createFakeFetch();
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const result = await transport.verify(ACCOUNT);
  assert.equal(result.imap.ok, true);
  assert.equal(result.smtp.ok, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/api\/v1\/messages\?limit=1/);
  assert.equal(calls[0].headers["Authorization"], `Bearer ${TOKEN}`);
});

test("verify: 401/403 classified as auth error without leaking token", async () => {
  const { fakeFetch } = createFakeFetch({
    "GET /api/v1/messages": { ok: false, status: 401, data: { error: "Unauthorized" } },
  });
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const result = await transport.verify(ACCOUNT);
  assert.equal(result.imap.ok, false);
  assert.equal(result.imap.error.code, "EAUTH");
  assert.equal(String(result.imap.error).includes(TOKEN), false, "no token in error");
});

test("verify: network timeout is classified as ETIMEDOUT", async () => {
  const fakeFetch = async () => {
    throw new Error("fetch failed: The operation was aborted due to timeout");
  };
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const result = await transport.verify(ACCOUNT);
  assert.equal(result.imap.ok, false);
  assert.equal(result.imap.error.code, "ETIMEDOUT");
});

test("list: fetches messages with limit, offset and maps rows", async () => {
  const { calls, fakeFetch } = createFakeFetch();
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const res = await transport.list(ACCOUNT, { limit: 10, offset: 0 });
  assert.equal(res.messages.length, 1);
  assert.equal(res.messages[0].id, "msg-101");
  assert.equal(res.messages[0].from, "cliente@empresa.com");
  assert.equal(res.messages[0].unseen, true);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /limit=10&offset=0/);
});

test("read: loads message body by ID", async () => {
  const { fakeFetch } = createFakeFetch();
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const msg = await transport.read(ACCOUNT, "msg-101");
  assert.equal(msg.id, "msg-101");
  assert.match(msg.body, /Corpo do e-mail/);
});

test("search: builds query terms and delegates to /api/v1/messages", async () => {
  const { calls, fakeFetch } = createFakeFetch();
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const res = await transport.search(
    ACCOUNT,
    { from: "cliente@empresa.com", subject: "proposta", unseen: true },
    { limit: 20, offset: 0 },
  );
  assert.equal(res.messages.length, 1);
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /from%3Acliente%40empresa\.com/);
  assert.match(calls[0].url, /subject%3Aproposta/);
  assert.match(calls[0].url, /is%3Aunread/);
});

test("send: delivers email using configured sender (default contato@laytech.com.br)", async () => {
  const { calls, fakeFetch } = createFakeFetch();
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const res = await transport.send(ACCOUNT, {
    to: "destinatario@parceiro.com.br",
    subject: "Proposta Laytech",
    text: "Segue em anexo a proposta.",
  });
  assert.equal(res.messageId, "cf-send-999");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "POST");
  const body = JSON.parse(calls[0].body);
  assert.equal(body.from, "contato@laytech.com.br");
  assert.equal(body.to, "destinatario@parceiro.com.br");
  assert.equal(body.subject, "Proposta Laytech");
  assert.equal(body.text, "Segue em anexo a proposta.");
});

test("cloudflareTransportFromEnv: activates when JARVIS_MAIL_TRANSPORT=cloudflare", () => {
  assert.equal(cloudflareTransportFromEnv({}), null);
  const t = cloudflareTransportFromEnv({ JARVIS_MAIL_TRANSPORT: "cloudflare" });
  assert.notEqual(t, null);
  assert.equal(t.kind, "cloudflare");
});

test("service integration: sanitizes untrusted body through core", async () => {
  const { fakeFetch } = createFakeFetch();
  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const service = createMailService({
    transport,
    resolveAccount: () => ACCOUNT,
    audit: () => {},
  });

  const message = await service.read("admin-1", "cloudflare", "msg-101");
  assert.equal(message.untrusted, true);
  assert.equal(message.body.includes("<script>"), false, "sanitised through core");
  assert.match(message.body, /Corpo do e-mail/);
});

test("send: auto-discovers mailboxId when Mailflare requires it (400) and normalises fromAddr/textBody", async () => {
  const sentPayloads = [];
  const fakeFetch = async (url, init = {}) => {
    const method = init.method || "GET";
    if (method === "POST" && url.includes("/api/v1/send")) {
      const payload = JSON.parse(init.body);
      sentPayloads.push(payload);
      if (!payload.mailboxId) {
        return {
          ok: false,
          status: 400,
          async json() {
            return { error: { fieldErrors: { mailboxId: ["required"] } } };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { id: "cf-mbx-send-1" };
        },
      };
    }
    if (method === "GET" && url.includes("/api/v1/messages")) {
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            messages: [
              {
                id: "m1",
                mailboxId: "mbx_auto_123",
                fromAddr: "cliente@empresa.com",
                subject: "Oi",
                textBody: "Texto limpo",
                read: false,
                createdAt: "2026-11-17T12:00:00.000Z",
              },
            ],
          };
        },
      };
    }
    return {
      ok: false,
      status: 404,
      async json() {
        return {};
      },
    };
  };

  const transport = createCloudflareMailTransport({ fetchClient: fakeFetch });
  const res = await transport.send(ACCOUNT, {
    to: "dest@exemplo.com",
    subject: "Teste",
    text: "Corpo",
  });
  assert.equal(res.messageId, "cf-mbx-send-1");
  assert.equal(sentPayloads.length, 2);
  assert.equal(sentPayloads[1].mailboxId, "mbx_auto_123");

  const meta = mailflareRowToMeta({
    id: "m1",
    fromAddr: "cliente@empresa.com",
    subject: "Oi",
    read: true,
    createdAt: "2026-11-17T12:00:00.000Z",
  });
  assert.equal(meta.from, "cliente@empresa.com");
  assert.equal(meta.unseen, false);
});
