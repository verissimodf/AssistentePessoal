// Media sandbox worker: executa ffprobe/ffmpeg confinado, sem shell e sem egress.
// Só recebe jobId; os caminhos são derivados de /work/<jobId> e validados.
import http from "node:http";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, stat } from "node:fs/promises";
import { join, isAbsolute, relative } from "node:path";
import { promisify } from "node:util";
import { randomUUID, timingSafeEqual } from "node:crypto";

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

/** OpenFilm: raiz dos projetos de filme (rw) e o caminho equivalente no host para binds Docker. */
const FILMS = process.env.FILMS_DIR || "";
const FILMS_HOST = process.env.FILMS_HOST_PATH || "";
const DOCKER_HOST = process.env.DOCKER_HOST || "";
const OPENFILM_IMAGE =
  process.env.OPENFILM_SANDBOX_IMAGE || "assistente-pessoal-openfilm-sandbox:1.0.0";
const RENDER_TIMEOUT =
  Number(process.env.RENDER_TIMEOUT_MS) > 0 ? Number(process.env.RENDER_TIMEOUT_MS) : 1_800_000;
const MAX_OUTPUT_BYTES =
  Number(process.env.MAX_OUTPUT_BYTES) > 0
    ? Number(process.env.MAX_OUTPUT_BYTES)
    : 2 * 1024 * 1024 * 1024;
const FILM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOCKER_API_PREFIX = () => `/v${process.env.DOCKER_API_VERSION || dockerApiVersion || "1.43"}`;
/** Negociado na 1ª resposta "too old" (mesma regra do SDK oficial: 1.43 por padrão). */
let dockerApiVersion = null;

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

/** Erro de /render com código de contrato (e detalhe sanitizado, quando há). */
class RenderError extends Error {
  constructor(code, detail) {
    super(code);
    this.detail = detail;
  }
}

/** Remove segredos (token) e caracteres de controle de textos vindos do sandbox. */
const sanitize = (text) =>
  String(text || "")
    .replaceAll(TOKEN, "[removido]")

    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, "")
    .slice(0, 500);

const dockerTarget = () => {
  if (DOCKER_HOST.startsWith("unix://")) {
    return { socketPath: DOCKER_HOST.slice("unix://".length) || "/var/run/docker.sock" };
  }
  if (DOCKER_HOST.startsWith("tcp://")) {
    const url = new URL(DOCKER_HOST.replace("tcp://", "http://"));
    return { host: url.hostname, port: Number(url.port) || 2375 };
  }
  return null;
};

const dockerRaw = (method, path, { body, signal } = {}) =>
  new Promise((resolve, reject) => {
    const target = dockerTarget();
    if (!target) return reject(new RenderError("render_disabled", "DOCKER_HOST inválido"));
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const req = http.request(
      {
        ...target,
        method,
        path: `${DOCKER_API_PREFIX()}${path}`,
        headers: payload
          ? { "content-type": "application/json", "content-length": payload.length }
          : { "content-length": 0 },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const buffer = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            json: () => JSON.parse(buffer.toString("utf8") || "{}"),
            buffer,
          });
        });
      },
    );
    req.on("error", reject);
    if (signal)
      signal.addEventListener("abort", () => req.destroy(new Error("docker_request_aborted")), {
        once: true,
      });
    if (payload) req.write(payload);
    req.end();
  });

/** Chamada com negociação de versão: 400 "client version too old/new" → reavalia com a versão aceita. */
const dockerRequest = async (method, path, options = {}) => {
  const res = await dockerRaw(method, path, options);
  if (res.status === 400 && !process.env.DOCKER_API_VERSION) {
    const message = String(res.json()?.message || "");
    const tooOld = /Minimum supported API version is ([\d.]+)/.exec(message);
    const tooNew = /Maximum supported API version is ([\d.]+)/.exec(message);
    const negotiated = tooOld?.[1] || tooNew?.[1];
    if (negotiated && negotiated !== dockerApiVersion) {
      dockerApiVersion = negotiated;
      return dockerRaw(method, path, options);
    }
  }
  return res;
};

/** Docker multiplexa stdout/stderr com cabeçalho de 8 bytes quando TTY=false. */
const dockerLogText = (buffer) => {
  let text = "";
  let off = 0;
  while (off + 8 <= buffer.length) {
    const size = buffer.readUInt32BE(off + 4);
    off += 8;
    text += buffer.subarray(off, Math.min(off + size, buffer.length)).toString("utf8");
    off += size;
  }
  return text;
};

/**
 * Cópia do projeto para o snapshot de render (política de validar.ts: realpath +
 * relative). Segue symlinks APENAS se o alvo resolvido ficar dentro da raiz do
 * projeto; symlink que escapa (ou quebrado/para a própria raiz) recusa o render.
 */
async function copyProject(srcRoot, destRoot) {
  const rootReal = await realpath(srcRoot);
  await mkdir(destRoot, { recursive: true });
  const walk = async (rel) => {
    const entries = await readdir(join(rootReal, rel), { withFileTypes: true });
    for (const entry of entries) {
      if (rel === "" && entry.name === "exports") continue; // renders anteriores não entram no snapshot
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      const abs = join(rootReal, childRel);
      if ((await lstat(abs)).isSymbolicLink()) {
        const target = await realpath(abs).catch(() => null);
        const back = target ? relative(rootReal, target) : "..";
        if (!target || back === "" || back.startsWith("..") || isAbsolute(back)) {
          throw new RenderError("render_failed", `symlink fora do projeto: ${childRel}`);
        }
      }
      const st = await stat(abs); // segue symlinks já validados como internos
      if (st.isDirectory()) {
        await mkdir(join(destRoot, childRel), { recursive: true });
        await walk(childRel);
      } else if (st.isFile()) {
        await copyFile(abs, join(destRoot, childRel));
      } else {
        throw new RenderError("render_failed", `tipo de arquivo não suportado: ${childRel}`);
      }
    }
  };
  await walk("");
}

/**
 * Render OpenFilm: snapshot do projeto → container sandbox (NetworkMode none,
 * rootfs read-only, sem caps, usuário 1000:1000, sem token no container) →
 * validação do MP4 → export em FILMS/<filmId>/exports/.
 */
async function render(filmId) {
  if (!FILMS || !DOCKER_HOST || !FILMS_HOST) throw new RenderError("render_disabled");
  if (!FILM_ID.test(String(filmId || ""))) throw new RenderError("invalid_job");
  const filmDir = join(FILMS, filmId);
  if (!existsSync(join(filmDir, "film.html"))) throw new RenderError("film_missing");

  const renderId = randomUUID();
  const snapshot = join(FILMS, `.render-${renderId}`);
  const outDir = `${snapshot}-out`;
  let containerId = null;
  try {
    await copyProject(filmDir, snapshot);
    mkdirSync(outDir, { recursive: true });

    const created = await dockerRequest("POST", `/containers/create?name=openfilm-${renderId}`, {
      body: {
        Image: OPENFILM_IMAGE,
        Cmd: ["openfilm", "render", "--out", "/out/film.mp4", "/film/film.html"],
        User: "1000:1000",
        HostConfig: {
          Binds: [
            `${FILMS_HOST}/.render-${renderId}:/film:ro`,
            `${FILMS_HOST}/.render-${renderId}-out:/out:rw`,
          ],
          Memory: 4294967296,
          PidsLimit: 256,
          CapDrop: ["ALL"],
          SecurityOpt: ["no-new-privileges:true"],
          ReadonlyRootfs: true,
          Tmpfs: { "/tmp": "size=512m,noexec,nosuid,nodev" },
          NetworkMode: "none",
          AutoRemove: false,
        },
      },
    });
    if (created.status !== 201) {
      throw new RenderError("render_failed", `create: HTTP ${created.status}`);
    }
    containerId = created.json().Id;

    const started = await dockerRequest("POST", `/containers/${containerId}/start`);
    if (started.status !== 204)
      throw new RenderError("render_failed", `start: HTTP ${started.status}`);

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), RENDER_TIMEOUT);
    let wait;
    try {
      wait = await dockerRequest("POST", `/containers/${containerId}/wait`, { signal: ac.signal });
    } catch (error) {
      if (ac.signal.aborted) throw new RenderError("render_timeout");
      throw error;
    } finally {
      clearTimeout(timer);
    }
    if (wait.status !== 200) throw new RenderError("render_failed", `wait: HTTP ${wait.status}`);
    const exitCode = Number(wait.json().StatusCode || 0);
    if (exitCode !== 0) {
      const logs = await dockerRequest(
        "GET",
        `/containers/${containerId}/logs?stdout=1&stderr=1`,
      ).catch(() => null);
      throw new RenderError(
        "render_failed",
        logs ? sanitize(dockerLogText(logs.buffer)) : `exit ${exitCode}`,
      );
    }

    const produced = join(outDir, "film.mp4");
    const producedSt = existsSync(produced) ? statSync(produced) : null;
    if (
      !producedSt ||
      !producedSt.isFile() ||
      producedSt.size === 0 ||
      producedSt.size > MAX_OUTPUT_BYTES
    ) {
      throw new RenderError("output_invalid");
    }
    const { stdout } = await run(
      FFPROBE,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", produced],
      { timeout: 60_000, maxBuffer: 2 * 1024 * 1024 },
    );
    const data = JSON.parse(stdout);
    const video = (data.streams || []).find((s) => s.codec_type === "video");
    const duration = Number(data.format?.duration || video?.duration || 0);
    if (!video || !Number.isFinite(duration) || duration <= 0)
      throw new RenderError("output_invalid");

    const exportsDir = join(filmDir, "exports");
    mkdirSync(exportsDir, { recursive: true });
    const name = `render-${Date.now()}.mp4`;
    renameSync(produced, join(exportsDir, name)); // mesmo filesystem (outDir sob FILMS)
    console.log(
      `openfilm render ok: ${Math.round(duration * 1000) / 1000}s, ${producedSt.size} bytes`,
    );
    return { ok: true, output: `exports/${name}`, durationSec: duration };
  } finally {
    if (containerId)
      await dockerRequest("DELETE", `/containers/${containerId}?force=true&v=1`).catch(() => {});
    rmSync(outDir, { recursive: true, force: true });
    rmSync(snapshot, { recursive: true, force: true });
  }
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
    if (req.url === "/render") {
      try {
        return json(res, 200, await render(body.filmId));
      } catch (error) {
        if (error instanceof RenderError) {
          return json(
            res,
            422,
            error.detail
              ? { error: error.message, detail: error.detail }
              : { error: error.message },
          );
        }
        return json(res, 422, { error: "render_failed", detail: sanitize(error?.message) });
      }
    }
    return json(res, 404, { error: "not_found" });
  } catch (error) {
    const code = String(error?.message || "media_failed").slice(0, 80);
    return json(res, 422, { error: code });
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`media-worker em :${PORT}`));
