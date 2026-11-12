// Provedor de vídeo desligado: sem WANGP_WORKER_URL/TOKEN o Estúdio falha fechado.
// Arquivo separado porque o módulo lê o ambiente no import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-video-off-"));
process.env.JARVIS_DATA_DIR = dir;
process.env.JARVIS_NO_LISTEN = "1";
delete process.env.WANGP_WORKER_URL;
delete process.env.WANGP_WORKER_TOKEN;

const { db, auth } = await import("../server/db.js");
const video = await import("../server/studio-video.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "ana-off",
  password: "senha-muito-forte-7",
});
const admin = db.prepare("SELECT id FROM admins WHERE username='ana-off'").get().id;

test("sem worker o status é desabilitado e a criação retorna 503", async () => {
  const status = await video.videoStatus();
  assert.equal(status.configured, false);
  assert.equal(status.readiness.ready, false);
  assert.equal(status.readiness.reasons[0], "provider_off");
  assert.equal(status.presets.length, 1);
  assert.equal(status.presets[0].available, false);
  await assert.rejects(
    () =>
      video.createVideoJob(admin, {
        presetId: "k6-lite-i2v-480p-5s",
        prompt: "x",
        sourceAssetId: "qualquer",
        idempotencyKey: "chave-valida-123",
      }),
    (e) => e.status === 503 && e.code === "video_provider_unavailable",
  );
});
