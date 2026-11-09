// Adaptador HTTP do Estúdio (sd-server persistente): valida payload e grava o PNG recebido.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-studio-http-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";

const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
let received = null;
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    received = { url: req.url, body: JSON.parse(body || "{}") };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ images: [png.toString("base64")] }));
  });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
server.unref();
const { port } = server.address();
process.env.STUDIO_SD_URL = `http://127.0.0.1:${port}`;

const { auth } = await import("../server/db.js");
const studio = await import("../server/studio.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "http-admin",
  password: "senha-muito-forte-3",
});
const admin = (await import("../server/db.js")).db
  .prepare("SELECT id FROM admins WHERE username='http-admin'")
  .get().id;

test("sd-server HTTP mantém o modelo carregado e devolve PNG", async () => {
  assert.equal(studio.studioStatus().transport, "http");
  assert.equal(studio.studioStatus().configured, true);
  const job = studio.createStudioJob(admin, {
    prompt: "núcleo holográfico",
    negativePrompt: "texto",
    model: "sd-turbo",
    width: 512,
    height: 512,
    steps: 4,
    seed: 42,
  });
  assert.equal(studio.startStudioJob(admin, job.id), true);
  const started = Date.now();
  let done;
  while (Date.now() - started < 8000) {
    done = studio.getStudioJob(admin, job.id);
    if (done && ["ready", "failed"].includes(done.status)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(done.status, "ready", done.error || "");
  assert.ok(received);
  assert.equal(received.url, "/sdapi/v1/txt2img");
  assert.equal(received.body.cfg_scale, 1);
  assert.equal(received.body.seed, 42);
  assert.equal(received.body.negative_prompt, "texto");
  const file = studio.studioAssetFile(admin, done.assetId);
  assert.ok(file);
  assert.ok(file.size > 0);
  server.close();
});
