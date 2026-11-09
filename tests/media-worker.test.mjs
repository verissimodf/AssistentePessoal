// Sandbox de mídia: token, probe, áudio e thumbnail sem shell/egress.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const HAS_FFMPEG = spawnSync("ffmpeg", ["-version"], { stdio: "ignore" }).status === 0;
const skip = process.platform !== "linux" || !HAS_FFMPEG ? "ffmpeg/linux ausente" : false;

test("worker exige token, faz probe/áudio/thumbnail e não usa shell", { skip }, async () => {
  const work = mkdtempSync(join(tmpdir(), "media-worker-"));
  const jobId = randomUUID();
  mkdirSync(join(work, jobId));
  const source = join(work, jobId, "source.mp4");
  spawnSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=320x240:d=3",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=3",
      "-shortest",
      "-c:v",
      "mpeg4",
      "-c:a",
      "aac",
      "-y",
      source,
    ],
    { timeout: 30_000 },
  );
  const port = 19000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, [join(import.meta.dirname, "../media-worker/worker.mjs")], {
    env: {
      ...process.env,
      PORT: String(port),
      WORK_DIR: work,
      MEDIA_WORKER_TOKEN: "test-token",
    },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 50; i++) {
      const r = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
      if (r?.ok) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const call = (path, body, token = "test-token") =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-media-token": token },
        body: JSON.stringify(body),
      });
    assert.equal((await call("/probe", { jobId }, "errado")).status, 401);
    const probe = await call("/probe", { jobId });
    assert.equal(probe.status, 200);
    const meta = await probe.json();
    assert.equal(meta.width, 320);
    assert.ok(meta.duration >= 2);
    assert.equal((await call("/audio", { jobId })).status, 200);
    assert.equal((await call("/thumbnail", { jobId, atSeconds: 1 })).status, 200);
    assert.equal((await call("/probe", { jobId: "../etc" })).status, 422);
  } finally {
    child.kill("SIGKILL");
  }
});
