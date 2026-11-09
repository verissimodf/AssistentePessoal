// Proxy autenticado de mídia do MoneyPrinterTurbo: ownership + Range, sem expor o MPT.
// Boota o serviço real em porta efêmera e intercepta somente o upstream do MPT.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-mpt-proxy-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const { createApp } = await import("../server/index.js");
const { auth, db } = await import("../server/db.js");
const { updateSettings } = await import("../server/settings.js");
const { rememberMptTask, callTool } = await import("../server/tools.js");

const PW = "senha-muito-forte-1";
const ORIGIN = "http://localhost:8080";
let server, base, session, adminId;
const upstreamCalls = [];
const realFetch = globalThis.fetch;

before(async () => {
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;

  const { token } = auth.ensureBootstrap();
  const setup = await fetch(`${base}/api/auth/setup`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ token, username: "proxyadm", password: PW }),
  });
  assert.equal(setup.status, 200);

  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ username: "proxyadm", password: PW }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get("set-cookie").split(";")[0];
  const { csrf } = await login.json();
  session = { cookie, csrf };
  adminId = auth.listAdmins()[0].id;

  updateSettings(
    {
      integrations: {
        moneyprinter: {
          enabled: true,
          command: "http://mpt:8080",
          video_source: "pixabay",
        },
      },
    },
    { adminId, allowGlobal: true },
  );

  globalThis.fetch = async (url, options = {}) => {
    const target = String(url);
    if (target.startsWith("http://mpt:8080/api/v1/tasks/")) {
      upstreamCalls.push({ url: target, headers: options.headers || {} });
      return new Response(
        JSON.stringify({
          status: 200,
          message: "success",
          data: {
            task_id: "t-video",
            state: 1,
            progress: 100,
            videos: ["/tasks/t-video/final-1.mp4"],
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (target.startsWith("http://mpt:8080/api/v1/videos")) {
      const body = JSON.parse(options.body || "{}");
      upstreamCalls.push({ url: target, headers: options.headers || {}, body });
      return new Response(
        JSON.stringify({ status: 200, message: "success", data: { task_id: "t-new" } }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (target.startsWith("http://mpt:8080/")) {
      upstreamCalls.push({ url: target, headers: options.headers || {} });
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 206,
        headers: {
          "content-type": "video/mp4",
          "content-range": "bytes 0-2/3",
          "accept-ranges": "bytes",
        },
      });
    }
    return realFetch(url, options);
  };
});

after(() => {
  globalThis.fetch = realFetch;
  server.close();
});

const req = (path, { method = "GET", body, cookie, csrf, headers = {} } = {}) =>
  realFetch(base + path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { "x-jarvis-csrf": csrf } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

test("proxy exige sessão", async () => {
  assert.equal((await req("/api/moneyprinter/t1/0")).status, 401);
});

test("proxy serve o vídeo com Range e não expõe a URL do MPT", async () => {
  rememberMptTask("t1", adminId, { videos: ["/tasks/t1/final-1.mp4"] });
  const r = await req("/api/moneyprinter/t1/0", {
    cookie: session.cookie,
    headers: { range: "bytes=0-2" },
  });
  assert.equal(r.status, 206);
  assert.deepEqual([...new Uint8Array(await r.arrayBuffer())], [1, 2, 3]);
  assert.equal(r.headers.get("content-range"), "bytes 0-2/3");
  assert.equal(r.headers.get("accept-ranges"), "bytes");
  assert.equal(r.headers.get("content-type"), "video/mp4");
  const last = upstreamCalls.at(-1);
  assert.equal(last.url, "http://mpt:8080/tasks/t1/final-1.mp4");
  assert.equal(last.headers.Range, "bytes=0-2");
});

test("proxy não revela task de outro dono (404)", async () => {
  rememberMptTask("t-alheia", "outro-admin", { videos: ["/tasks/t-alheia/final-1.mp4"] });
  const r = await req("/api/moneyprinter/t-alheia/0", { cookie: session.cookie });
  assert.equal(r.status, 404);
});

test("proxy recusa URL absoluta vinda de task.videos (SSRF)", async () => {
  rememberMptTask("t-evil", adminId, { videos: ["https://evil.example/x.mp4"] });
  const before = upstreamCalls.length;
  const r = await req("/api/moneyprinter/t-evil/0", { cookie: session.cookie });
  assert.equal(r.status, 502);
  assert.equal(upstreamCalls.length, before, "nada foi buscado no destino externo");
});

test("proxy valida task_id e índice", async () => {
  assert.equal((await req("/api/moneyprinter/..%2Fetc/0", { cookie: session.cookie })).status, 400);
  rememberMptTask("t2", adminId, { videos: ["/tasks/t2/final-1.mp4"] });
  assert.equal((await req("/api/moneyprinter/t2/9", { cookie: session.cookie })).status, 404);
});

test("/video status e /video baixar passam pelo chat sem LLM", async () => {
  rememberMptTask("t-video", adminId, {
    state: "completed",
    progress: 100,
    videos: ["/tasks/t-video/final-1.mp4"],
  });

  const status = await req("/api/chat", {
    method: "POST",
    body: { message: "/video status t-video", clientMsgId: randomUUID() },
    cookie: session.cookie,
    csrf: session.csrf,
  });
  assert.equal(status.status, 200);
  const statusBody = await status.json();
  assert.match(statusBody.reply, /completed/);
  assert.equal(statusBody.tools[0]?.name, "moneyprinter_status");

  const download = await req("/api/chat", {
    method: "POST",
    body: { message: "/video baixar t-video", clientMsgId: randomUUID() },
    cookie: session.cookie,
    csrf: session.csrf,
  });
  assert.equal(download.status, 200);
  const downloadBody = await download.json();
  assert.match(downloadBody.reply, /\/api\/moneyprinter\/t-video\/0/);
  assert.equal(downloadBody.tools[0]?.name, "moneyprinter_download");
});

test("/video <tema> :: <roteiro> gera pelo chat sem LLM", async () => {
  const r = await req("/api/chat", {
    method: "POST",
    body: {
      message: "/video Pausa ativa :: Inspire por quatro segundos e expire por seis.",
      clientMsgId: randomUUID(),
    },
    cookie: session.cookie,
    csrf: session.csrf,
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.match(body.reply, /Task ID: t-new/);
  assert.equal(body.tools[0]?.name, "moneyprinter_generate");
  const sent = upstreamCalls.filter((c) => c.url.endsWith("/api/v1/videos")).at(-1);
  assert.equal(sent.body.video_subject, "Pausa ativa");
  assert.equal(sent.body.video_script, "Inspire por quatro segundos e expire por seis.");
});

test("publicação permanece não suportada e não enfileira aprovação", async () => {
  const before = db.prepare("SELECT COUNT(*) AS n FROM approvals").get().n;
  const ctx = {
    autonomy: "full",
    pending: [],
    principal: {
      type: "service",
      tokenId: "publish-test",
      adminId,
      scopes: ["media:publish"],
    },
  };
  const out = await callTool("moneyprinter_publish", { task_id: "t-video" }, ctx);
  assert.match(out, /não suportada/i);
  assert.equal(ctx.pending.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM approvals").get().n, before);
});
