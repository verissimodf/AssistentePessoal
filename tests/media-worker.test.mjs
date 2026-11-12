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

test("worker corta um trecho do Estúdio em executor confinado", { skip }, async () => {
  const work = mkdtempSync(join(tmpdir(), "media-worker-work-"));
  const studio = mkdtempSync(join(tmpdir(), "media-worker-studio-"));
  const editId = randomUUID();
  const dir = join(studio, "edits", editId);
  mkdirSync(dir, { recursive: true });
  const source = join(dir, "input.mp4");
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
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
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
      STUDIO_DIR: studio,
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
    const call = (body) =>
      fetch(`http://127.0.0.1:${port}/trim`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-media-token": "test-token" },
        body: JSON.stringify(body),
      });
    const ok = await call({ editId, startSeconds: 0.5, endSeconds: 2 });
    assert.equal(ok.status, 200);
    assert.ok((await ok.json()).bytes > 1024);
    const output = join(dir, "output.mp4");
    const probe = spawnSync(
      "ffprobe",
      ["-v", "error", "-print_format", "json", "-show_format", output],
      { encoding: "utf8" },
    );
    const duration = Number(JSON.parse(probe.stdout).format.duration);
    assert.ok(Math.abs(duration - 1.5) < 0.35, `duração ${duration}`);
    // Caminho derivado só do id: id inválido é recusado.
    assert.equal((await call({ editId: "../etc", startSeconds: 0, endSeconds: 1 })).status, 422);
    assert.equal((await call({ editId, startSeconds: 2, endSeconds: 1 })).status, 422);
    assert.equal(
      (await call({ editId, startSeconds: 0, endSeconds: 120 })).status,
      422,
      "limite de duração",
    );
  } finally {
    child.kill("SIGKILL");
  }
});
