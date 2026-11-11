// Media sandbox worker: executa ffprobe/ffmpeg confinado, sem shell e sem egress.
// Só recebe jobId; os caminhos são derivados de /work/<jobId> e validados.
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { timingSafeEqual } from "node:crypto";

const run = promisify(execFile);
const PORT = Number(process.env.PORT || 8090);
const WORK = process.env.WORK_DIR || "/work";
/** Raiz do Estúdio (vídeos gerados e edições). Vazia/ausente = /trim recusa. */
const STUDIO = process.env.STUDIO_DIR || "/studio";
const TOKEN = process.env.MEDIA_WORKER_TOKEN || "";
const JOB = /^[a-f0-9-]{36}$/i;
const EDIT = /^[a-f0-9-]{36}$/i;
const FFMPEG = "/usr/bin/ffmpeg";
const FFPROBE = "/usr/bin/ffprobe";

if (!TOKEN) {
  console.error("MEDIA_WORKER_TOKEN ausente");
  process.exit(1);
}

const authorized = (req) => {
  const value = String(req.headers["x-media-token"] || "");
  if (value.length !== TOKEN.length) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(TOKEN));
};

const sourceFor = (jobId) => {
  if (!JOB.test(String(jobId || ""))) throw new Error("invalid_job");
  const dir = join(WORK, jobId);
  const source = join(dir, "source.mp4");
  if (!existsSync(source)) throw new Error("source_missing");
  return { dir, source };
};

const json = (res, status, body) => {
  res.writeHead(status, {
    "content-type": "application/json",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => {
      raw += c;
      if (raw.length > 4096) reject(new Error("body_too_large"));
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });

async function probe(jobId) {
  const { source } = sourceFor(jobId);
  const { stdout } = await run(
    FFPROBE,
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", source],
    { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 },
  );
  const data = JSON.parse(stdout);
  const video = (data.streams || []).find((s) => s.codec_type === "video");
  if (!video) throw new Error("video_stream_missing");
  const duration = Number(data.format?.duration || video.duration || 0);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error("duration_invalid");
  return {
    duration,
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    codec: video.codec_name || null,
  };
}

async function audio(jobId) {
  const { dir, source } = sourceFor(jobId);
  const target = join(dir, "audio.mp3");
  await run(
    FFMPEG,
    ["-y", "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", target],
    { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
  );
  const bytes = statSync(target).size;
  if (bytes < 1024 || bytes > 15 * 1024 * 1024) throw new Error("audio_size_invalid");
  return { bytes };
}

async function thumbnail(jobId, at = 1) {
  const { dir, source } = sourceFor(jobId);
  const seconds = Math.max(0, Math.min(600, Number(at) || 0));
  const target = join(dir, "thumbnail.jpg");
  await run(
    FFMPEG,
    ["-y", "-ss", String(seconds), "-i", source, "-frames:v", "1", "-q:v", "3", target],
    { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 },
  );
  return { bytes: statSync(target).size };
}

/** Corta um trecho de um vídeo do Estúdio (edição fixa, sem shell e sem egress). */
async function trim(editId, startSeconds, endSeconds) {
  if (!EDIT.test(String(editId || ""))) throw new Error("invalid_edit");
  const dir = join(STUDIO, "edits", editId);
  const source = join(dir, "input.mp4");
  const target = join(dir, "output.mp4");
  if (!existsSync(source)) throw new Error("source_missing");
  const start = Number(startSeconds);
  const end = Number(endSeconds);
  if (!Number.isFinite(start) || start < 0) throw new Error("start_invalid");
  if (!Number.isFinite(end) || end <= start) throw new Error("end_invalid");
  if (end - start > 60) throw new Error("duration_invalid");
  await run(
    FFMPEG,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-ss",
      String(start),
      "-i",
      source,
      "-t",
      String(end - start),
      "-map",
      "0:v:0",
      "-map",
      "0:a?",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "20",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-sn",
      "-map_metadata",
      "-1",
      target,
    ],
    { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 },
  );
  const bytes = statSync(target).size;
  if (bytes < 1024) throw new Error("output_invalid");
  return { bytes };
}

const server = createServer(async (req, res) => {
  if (req.url === "/health" && req.method === "GET") return json(res, 200, { ok: true });
  if (!authorized(req)) return json(res, 401, { error: "unauthorized" });
  if (req.method !== "POST") return json(res, 404, { error: "not_found" });
  try {
    const body = await readBody(req);
    if (req.url === "/probe") return json(res, 200, await probe(body.jobId));
    if (req.url === "/audio") return json(res, 200, await audio(body.jobId));
    if (req.url === "/thumbnail")
      return json(res, 200, await thumbnail(body.jobId, body.atSeconds));
    if (req.url === "/trim")
      return json(res, 200, await trim(body.editId, body.startSeconds, body.endSeconds));
    return json(res, 404, { error: "not_found" });
  } catch (error) {
    const code = String(error?.message || "media_failed").slice(0, 80);
    return json(res, 422, { error: code });
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`media-worker em :${PORT}`));
