// Run inside the deployed media-worker image with --network none and a scratch /work.
import { spawn, execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { setTimeout as delay } from "node:timers/promises";

const run = promisify(execFile);
const jobId = randomUUID();
const dir = "/work/" + jobId;
const base = "http://127.0.0.1:8090";
const token = randomBytes(32).toString("hex");
const timings = {};
async function measure(name, action) {
  const start = performance.now();
  const value = await action();
  timings[name] = Math.round(performance.now() - start);
  return value;
}

await mkdir(dir, { mode: 0o700 });
const start = performance.now();
const worker = spawn(process.execPath, ["/opt/media-worker/worker.mjs"], {
  env: { ...process.env, PORT: "8090", WORK_DIR: "/work", MEDIA_WORKER_TOKEN: token },
  stdio: ["ignore", "ignore", "inherit"],
});
try {
  let ready = false;
  for (let i = 0; i < 40; i++) {
    if (worker.exitCode !== null) break;
    ready = await fetch(base + "/health", { signal: AbortSignal.timeout(500) })
      .then(async (response) => {
        await response.body?.cancel();
        return response.ok;
      })
      .catch(() => false);
    if (ready) break;
    await delay(100);
  }
  if (!ready) throw new Error("media worker not ready");

  await measure("encode", () =>
    run(
      "/usr/bin/ffmpeg",
      [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=360x640:rate=24",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:sample_rate=44100",
        "-t",
        "3",
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-movflags",
        "+faststart",
        dir + "/source.mp4",
      ],
      { timeout: 30000 },
    ),
  );

  const post = async (route) => {
    const response = await fetch(base + "/" + route, {
      method: "POST",
      signal: AbortSignal.timeout(30000),
      headers: { "content-type": "application/json", "x-media-token": token },
      body: JSON.stringify({ jobId }),
    });
    if (!response.ok) throw new Error(route + " HTTP " + response.status);
    return response.json();
  };
  const video = await measure("probe", () => post("probe"));
  const audio = await measure("audio", () => post("audio"));
  const thumbnail = await measure("thumbnail", () => post("thumbnail"));
  await measure("decode", () =>
    run(
      "/usr/bin/ffmpeg",
      [
        "-nostdin",
        "-v",
        "error",
        "-xerror",
        "-threads",
        "2",
        "-i",
        dir + "/source.mp4",
        "-f",
        "null",
        "-",
      ],
      { timeout: 30000 },
    ),
  );
  if (
    video.width !== 360 ||
    video.height !== 640 ||
    video.codec !== "h264" ||
    Math.abs(video.duration - 3) > 0.1 ||
    !audio.bytes ||
    !thumbnail.bytes
  ) {
    throw new Error("unexpected media contract");
  }
  console.log(
    JSON.stringify({
      status: "PASS",
      timingsMs: timings,
      totalMs: Math.round(performance.now() - start),
      video,
      bytes: {
        mp4: (await stat(dir + "/source.mp4")).size,
        audio: audio.bytes,
        thumbnail: thumbnail.bytes,
      },
    }),
  );
} finally {
  worker.kill();
}
