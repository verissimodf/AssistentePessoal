// HTTP end-to-end do tutorial: upload MP4, pipeline, prévia com Range e isolamento.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-tutorial-http-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
process.env.TUTORIAL_FIXTURE = "1";

const { createApp } = await import("../server/index.js");
const { auth } = await import("../server/db.js");

const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const maybe = (title, fn) =>
  HAS_FFMPEG ? test(title, fn) : test(title, { skip: "ffmpeg ausente" }, fn);

const PW = "senha-muito-forte-1";
const ORIGIN = "http://localhost:8080";
const video = join(dir, "synthetic.mp4");
let server, base, session;

before(async () => {
  if (!HAS_FFMPEG) return;
  execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=green:s=320x240:d=5",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=550:duration=5",
      "-shortest",
      "-c:v",
      "mpeg4",
      "-c:a",
      "aac",
      "-y",
      video,
    ],
    { timeout: 30_000 },
  );
  server = createApp();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  const { token } = auth.ensureBootstrap();
  const setup = await fetch(`${base}/api/auth/setup`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ token, username: "tutadm", password: PW }),
  });
  assert.equal(setup.status, 200);
  const login = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { origin: ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ username: "tutadm", password: PW }),
  });
  assert.equal(login.status, 200);
  session = {
    cookie: login.headers.get("set-cookie").split(";")[0],
    csrf: (await login.json()).csrf,
  };
});

after(() => {
  if (server) server.close();
});

const get = (path, headers = {}) =>
  fetch(base + path, {
    headers: { origin: ORIGIN, cookie: session.cookie, ...headers },
  });

maybe("upload multipart cria tutorial e pipeline fica ready", async () => {
  const form = new FormData();
  form.append("file", new Blob([readFileSync(video)], { type: "video/mp4" }), "aula.mp4");
  const created = await fetch(`${base}/api/tutorials`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      cookie: session.cookie,
      "x-jarvis-csrf": session.csrf,
    },
    body: form,
  });
  assert.equal(created.status, 200);
  const body = await created.json();
  assert.equal(body.tutorial.status, "queued");
  assert.ok(body.tutorial.id);

  let job;
  for (let i = 0; i < 80; i++) {
    const r = await get(`/api/tutorials/${body.tutorial.id}`);
    assert.equal(r.status, 200);
    job = (await r.json()).tutorial;
    if (job.status === "ready" || job.status === "failed") break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(job.status, "ready", job.error || "pipeline não concluiu");
  assert.ok(job.package.title);
  assert.ok(job.package.chapters.length >= 1);
  assert.ok(job.transcript.length >= 1);
  assert.equal(JSON.stringify(job).includes(dir), false, "caminho interno não exposto");
});

maybe("prévia autenticada responde Range e 416 explícito", async () => {
  const list = await get("/api/tutorials");
  assert.equal(list.status, 200);
  const id = (await list.json()).tutorials[0].id;
  const part = await get(`/api/tutorials/${id}/video`, { range: "bytes=0-99" });
  assert.equal(part.status, 206);
  assert.match(part.headers.get("content-range"), /^bytes 0-99\//);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  const bad = await get(`/api/tutorials/${id}/video`, { range: "bytes=999999-" });
  assert.equal(bad.status, 416);
});

maybe("tutorial exige sessão e não vaza para anônimo", async () => {
  const list = await fetch(`${base}/api/tutorials`, { headers: { origin: ORIGIN } });
  assert.equal(list.status, 401);
  assert.equal((await get("/api/tutorials/nao-existe")).status, 404);
});

maybe("/tutorial no chat respeita media:generate (token só com chat é negado)", async () => {
  const reauth = await fetch(`${base}/api/auth/reauth`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      cookie: session.cookie,
      "x-jarvis-csrf": session.csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify({ password: PW }),
  });
  assert.equal(reauth.status, 200);
  const created = await fetch(`${base}/api/auth/tokens`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      cookie: session.cookie,
      "x-jarvis-csrf": session.csrf,
      "content-type": "application/json",
    },
    body: JSON.stringify({ name: "chat-only", scopes: ["chat"] }),
  });
  assert.equal(created.status, 200);
  const { token } = await created.json();
  const chat = await fetch(`${base}/api/chat`, {
    method: "POST",
    headers: {
      origin: ORIGIN,
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ message: "/tutorial aula.mp4", clientMsgId: randomUUID() }),
  });
  assert.equal(chat.status, 200);
  const body = await chat.json();
  assert.match(body.reply, /Permissão negada/);
  assert.match(body.reply, /media:generate/);
});
