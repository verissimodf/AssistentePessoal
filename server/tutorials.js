// Pipeline local de tutorial: MP4 → transcrição com tempos → capítulos → título,
// thumbnail, Short/Reel e legenda. O arquivo bruto fica em data/tutorials/<id>/ e
// NUNCA é exposto; as rotas autenticadas servem prévia/JSON com ownership.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { DATA_DIR, db, now, uid, audit } from "./db.js";
import { assignNew, owns, ownerOf, tx } from "./ownership.js";
import { transcribeAudio } from "./stt.js";
import { GLOBAL_SKILLS_DIR } from "./skills.js";

const run = promisify(execFile);
const ROOT = join(DATA_DIR, "tutorials");
const INBOX = join(ROOT, "inbox");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";
const MAX_SECONDS = (() => {
  const n = Number(process.env.TUTORIAL_MAX_SECONDS || 600);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3600) : 600;
})();
export const TUTORIAL_MAX_UPLOAD_BYTES = (() => {
  const n = Number(process.env.JARVIS_MAX_UPLOAD || 25_000_000);
  return Number.isFinite(n) && n > 0 ? n : 25_000_000;
})();
const TUTORIAL_LANGUAGE = ["pt", "en", "es", "auto"].includes(process.env.TUTORIAL_LANGUAGE)
  ? process.env.TUTORIAL_LANGUAGE
  : "pt";
const TUTORIAL_STT_TIMEOUT = (() => {
  const n = Number(process.env.TUTORIAL_STT_TIMEOUT || 300_000);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 600_000) : 300_000;
})();
const MEDIA_WORKER_URL = (() => {
  const raw = String(process.env.MEDIA_WORKER_URL || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" || u.username || u.password) return "";
    return u.origin;
  } catch {
    return "";
  }
})();
const MEDIA_WORKER_TOKEN = String(process.env.MEDIA_WORKER_TOKEN || "");
const FIXTURE = process.env.TUTORIAL_FIXTURE !== "0";
const MAX_CONCURRENT = (() => {
  const n = Number(process.env.TUTORIAL_CONCURRENCY || 1);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), 4) : 1;
})();
const running = new Set();
const queue = [];

export const TUTORIAL_SKILLS = [
  "yt-script",
  "yt-package",
  "yt-chapters",
  "yt-shorts",
  "ig-reel",
  "ig-caption",
];

export class TutorialError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

export const tutorialRoot = () => ROOT;
export const tutorialInbox = () => INBOX;

function ensureDirs() {
  mkdirSync(ROOT, { recursive: true });
  mkdirSync(INBOX, { recursive: true });
}
ensureDirs();

const parseJson = (raw, fallback) => {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const rowToJob = (row, { includePackage = true } = {}) =>
  row
    ? {
        id: row.id,
        status: row.status,
        source: {
          name: row.source_name,
          bytes: row.source_bytes,
          sha256: row.source_sha256,
          durationSeconds: row.duration_seconds,
          width: row.width,
          height: row.height,
        },
        ...(includePackage
          ? {
              transcript: parseJson(row.transcript_json, []),
              package: parseJson(row.package_json, {}),
              engine: parseJson(row.engine_json, {}),
            }
          : {}),
        error: row.error || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at || null,
      }
    : null;

export function getTutorialJob(adminId, id, opts = {}) {
  const row = db.prepare("SELECT * FROM tutorial_jobs WHERE id = ?").get(String(id));
  if (!row) return null;
  if (ownerOf("tutorial_job", row.id) !== adminId) return null;
  return rowToJob(row, opts);
}

export function listTutorialJobs(adminId) {
  if (!adminId) return [];
  return db
    .prepare(
      `SELECT t.* FROM tutorial_jobs t
       JOIN ownership o ON o.resource_type = 'tutorial_job' AND o.resource_id = t.id
       WHERE o.owner_admin_id = ?
       ORDER BY t.updated_at DESC`,
    )
    .all(adminId)
    .map((row) => rowToJob(row, { includePackage: false }));
}

export function tutorialOwnedBy(adminId, id) {
  if (!adminId || !id) return false;
  if (owns(adminId, "tutorial_job", id)) return true;
  const owner = ownerOf("tutorial_job", id);
  return owner === adminId;
}

export function createTutorialJob({
  id = uid(),
  adminId,
  sourcePath,
  sourceName = "source.mp4",
  sourceBytes = 0,
  sourceSha256 = null,
} = {}) {
  if (!adminId) throw new TutorialError(403, "admin_session_required");
  if (!sourcePath) throw new TutorialError(400, "source_required");
  const at = now();
  return tx(() => {
    db.prepare(
      `INSERT INTO tutorial_jobs
        (id, owner_admin_id, status, source_path, source_name, source_sha256, source_bytes, created_at, updated_at)
       VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      adminId,
      String(sourcePath),
      String(sourceName),
      sourceSha256,
      Number(sourceBytes) || 0,
      at,
      at,
    );
    assignNew("tutorial_job", id, adminId);
    audit("tutorial.created", { id, adminId, bytes: Number(sourceBytes) || 0 });
    return getTutorialJob(adminId, id);
  });
}

export function updateTutorialJob(id, adminId, patch = {}) {
  const row = db.prepare("SELECT * FROM tutorial_jobs WHERE id = ?").get(String(id));
  if (!row) throw new TutorialError(404, "not_found");
  if (ownerOf("tutorial_job", row.id) !== adminId) throw new TutorialError(404, "not_found");
  const status = patch.status || row.status;
  if (!["queued", "processing", "ready", "failed", "cancelled"].includes(status)) {
    throw new TutorialError(400, "invalid_status");
  }
  const at = now();
  db.prepare(
    `UPDATE tutorial_jobs SET
       status = ?, duration_seconds = ?, width = ?, height = ?,
       transcript_json = ?, package_json = ?, engine_json = ?, error = ?,
       updated_at = ?, completed_at = ?
     WHERE id = ?`,
  ).run(
    status,
    patch.durationSeconds ?? row.duration_seconds,
    patch.width ?? row.width,
    patch.height ?? row.height,
    JSON.stringify(patch.transcript ?? parseJson(row.transcript_json, [])),
    JSON.stringify(patch.package ?? parseJson(row.package_json, {})),
    JSON.stringify(patch.engine ?? parseJson(row.engine_json, {})),
    patch.error === undefined
      ? row.error
      : patch.error === null
        ? null
        : String(patch.error).slice(0, 2000),
    at,
    status === "ready" || status === "failed" || status === "cancelled" ? at : null,
    row.id,
  );
  if (status !== row.status)
    audit("tutorial.state", { id: row.id, from: row.status, to: status, adminId });
  return getTutorialJob(adminId, row.id);
}

/** Fonte interna para as rotas autenticadas (nunca sai no JSON público). */
export function tutorialSourceFile(adminId, id) {
  const row = db.prepare("SELECT * FROM tutorial_jobs WHERE id = ?").get(String(id));
  if (!row || ownerOf("tutorial_job", row.id) !== adminId) return null;
  const path = resolve(row.source_path);
  const root = resolve(ROOT) + sep;
  if (!path.startsWith(root) || !existsSync(path)) return null;
  return { path, size: statSync(path).size, name: row.source_name };
}

/** Thumbnail gerada pelo sandbox (quando disponível). */
export function tutorialThumbnailFile(adminId, id) {
  const job = getTutorialJob(adminId, id, { includePackage: false });
  if (!job) return null;
  const path = resolve(join(ROOT, String(id), "thumbnail.jpg"));
  const root = resolve(ROOT) + sep;
  if (!path.startsWith(root) || !existsSync(path)) return null;
  return { path, size: statSync(path).size };
}

function safeSourceName(name) {
  const base = String(name || "source.mp4")
    .replace(/[\\/]/g, "_")
    .replace(/[^\w.\- ]/g, "_")
    .trim()
    .slice(0, 120);
  return base.toLowerCase().endsWith(".mp4") ? base : `${base || "source"}.mp4`;
}

/** Salva o upload já validado e cria o job. O id do diretório é o id do job. */
export function saveTutorialUpload(adminId, { buffer, name, type }) {
  if (!adminId) throw new TutorialError(403, "admin_session_required");
  if (!Buffer.isBuffer(buffer) || buffer.length < 1024) {
    throw new TutorialError(400, "video_invalid");
  }
  if (buffer.length > TUTORIAL_MAX_UPLOAD_BYTES) {
    throw new TutorialError(413, "video_too_large");
  }
  if (type && type !== "video/mp4" && type !== "application/octet-stream") {
    throw new TutorialError(400, "video_type_unsupported");
  }
  if (buffer.subarray(4, 8).toString("ascii") !== "ftyp") {
    throw new TutorialError(400, "video_signature_invalid");
  }
  const id = uid();
  const dir = join(ROOT, id);
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "source.mp4");
  writeFileSync(path, buffer, { mode: 0o600 });
  const sha256 = createHash("sha256").update(buffer).digest("hex");
  try {
    return createTutorialJob({
      id,
      adminId,
      sourcePath: path,
      sourceName: safeSourceName(name),
      sourceBytes: buffer.length,
      sourceSha256: sha256,
    });
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

async function mediaWorker(path, payload) {
  if (!MEDIA_WORKER_URL || !MEDIA_WORKER_TOKEN)
    throw new TutorialError(503, "media_worker_missing");
  let response;
  try {
    response = await fetch(`${MEDIA_WORKER_URL}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-media-token": MEDIA_WORKER_TOKEN,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(180_000),
    });
  } catch {
    throw new TutorialError(503, "media_worker_unavailable");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new TutorialError(422, body?.error || "media_worker_failed");
  return body;
}

async function probeVideo(jobId, path) {
  if (MEDIA_WORKER_URL) {
    const meta = await mediaWorker("/probe", { jobId });
    const duration = Number(meta?.duration);
    if (!Number.isFinite(duration) || duration <= 0)
      throw new TutorialError(422, "video_duration_invalid");
    if (duration > MAX_SECONDS) throw new TutorialError(422, "video_too_long");
    return {
      duration,
      width: Number(meta.width) || 0,
      height: Number(meta.height) || 0,
      codec: meta.codec || null,
    };
  }
  let out;
  try {
    const result = await run(
      FFPROBE,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
      { timeout: 30_000, maxBuffer: 2 * 1024 * 1024 },
    );
    out = JSON.parse(result.stdout);
  } catch {
    throw new TutorialError(422, "ffprobe_failed");
  }
  const video = (out.streams || []).find((s) => s.codec_type === "video");
  if (!video) throw new TutorialError(422, "video_stream_missing");
  const duration = Number(out.format?.duration || video.duration || 0);
  if (!Number.isFinite(duration) || duration <= 0)
    throw new TutorialError(422, "video_duration_invalid");
  if (duration > MAX_SECONDS) throw new TutorialError(422, "video_too_long");
  return {
    duration,
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    codec: video.codec_name || null,
  };
}

async function extractAudio(jobId, source, target) {
  if (MEDIA_WORKER_URL) {
    await mediaWorker("/audio", { jobId });
    const size = statSync(target).size;
    if (size < 1024 || size > 15 * 1024 * 1024) throw new TutorialError(422, "audio_size_invalid");
    return size;
  }
  try {
    await run(
      FFMPEG,
      ["-y", "-i", source, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", target],
      { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 },
    );
  } catch {
    throw new TutorialError(503, "ffmpeg_unavailable");
  }
  const size = statSync(target).size;
  if (size < 1024 || size > 15 * 1024 * 1024) throw new TutorialError(422, "audio_size_invalid");
  return size;
}

function fixtureSegments(duration) {
  const lines = [
    "Neste tutorial, vou mostrar o fluxo completo do AssistentePessoal.",
    "Primeiro, grave ou importe um vídeo MP4 na área de tutoriais.",
    "Depois, o sistema transcreve, cria capítulos e gera os rascunhos editoriais.",
    "Por fim, revise a prévia autenticada e publique somente após aprovação.",
  ];
  const step = Math.max(1, duration / lines.length);
  return lines.map((text, i) => ({
    start: Number((i * step).toFixed(2)),
    end: Number(Math.min(duration, (i + 1) * step).toFixed(2)),
    text,
  }));
}

async function transcribe(path, adminId, duration) {
  const buffer = readFileSync(path);
  try {
    const result = await transcribeAudio(adminId, new Blob([buffer], { type: "audio/mpeg" }), {
      language: TUTORIAL_LANGUAGE,
      verbose: true,
      timeoutMs: TUTORIAL_STT_TIMEOUT,
    });
    const segments =
      Array.isArray(result.segments) && result.segments.length
        ? result.segments
        : [{ start: 0, end: duration, text: result.text }];
    return { segments, text: result.text, engine: result.engine, fixture: false };
  } catch (error) {
    if (!FIXTURE) throw new TutorialError(503, "stt_unavailable", { cause: error });
    const segments = fixtureSegments(duration);
    return {
      segments,
      text: segments.map((s) => s.text).join(" "),
      engine: "fixture",
      fixture: true,
      reason: error?.code || "stt_unavailable",
    };
  }
}

const cleanSentence = (text) =>
  String(text || "")
    .replace(/\s+/g, " ")
    .replace(/^[-–—\s]+/, "")
    .trim();

function clip(text, max) {
  const value = cleanSentence(text);
  return value.length <= max ? value : `${value.slice(0, max - 1).trim()}…`;
}

function availableEditorialSkills() {
  return TUTORIAL_SKILLS.filter((id) =>
    existsSync(join(GLOBAL_SKILLS_DIR, "skills", id, "SKILL.md")),
  );
}

function chaptersFrom(segments) {
  const groups = [];
  let current = [];
  let start = 0;
  for (const seg of segments) {
    if (!current.length) start = seg.start;
    current.push(seg);
    const span = seg.end - start;
    if (span >= 45 || current.length >= 4) {
      groups.push({ start, end: seg.end, text: current.map((s) => s.text).join(" ") });
      current = [];
    }
  }
  if (current.length)
    groups.push({
      start,
      end: current[current.length - 1].end,
      text: current.map((s) => s.text).join(" "),
    });
  return groups.map((g, i) => ({
    index: i + 1,
    start: Number(g.start.toFixed(2)),
    end: Number(g.end.toFixed(2)),
    title: clip(g.text, 80) || `Capítulo ${i + 1}`,
  }));
}

function srtTime(seconds) {
  const ms = Math.max(0, Math.round(seconds * 1000));
  const h = String(Math.floor(ms / 3_600_000)).padStart(2, "0");
  const m = String(Math.floor((ms % 3_600_000) / 60_000)).padStart(2, "0");
  const s = String(Math.floor((ms % 60_000) / 1000)).padStart(2, "0");
  return `${h}:${m}:${s},${String(ms % 1000).padStart(3, "0")}`;
}
function vttTime(seconds) {
  return srtTime(seconds).replace(",", ".");
}
function toSrt(segments) {
  return segments
    .map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text}\n`)
    .join("\n");
}
function toVtt(segments) {
  return `WEBVTT\n\n${segments
    .map((s) => `${vttTime(s.start)} --> ${vttTime(s.end)}\n${s.text}\n`)
    .join("\n")}`;
}

export function buildTutorialPackage({ segments, duration, source, engine }) {
  const text = cleanSentence(segments.map((s) => s.text).join(" "));
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const title = clip(sentences[0] || source.name.replace(/\.mp4$/i, ""), 70);
  const summary = clip(sentences.slice(1, 3).join(" ") || text, 220);
  const chapters = chaptersFrom(segments);
  const shortBody = clip(sentences.slice(0, 2).join(" ") || text, 240);
  const cta = "Siga para mais conteúdos como este.";
  const thumbnailText = title.split(/\s+/).slice(0, 5).join(" ");
  const hashtags = ["#tutorial", "#assistentepessoal", "#produtividade"];
  const chaptersReady =
    duration >= 30 &&
    chapters.length >= 3 &&
    chapters[0]?.start === 0 &&
    chapters.every((c) => c.end - c.start >= 10);
  return {
    version: 1,
    title,
    summary,
    durationSeconds: Number(duration.toFixed(2)),
    source,
    chapters,
    thumbnail: {
      atSeconds: Number(Math.min(2.5, Math.max(0.5, duration / 3)).toFixed(2)),
      text: thumbnailText,
      rationale: "Frame inicial com o título curto para leitura em miniatura.",
    },
    short: {
      targetSeconds: 30,
      hook: clip(title, 90),
      script: shortBody,
      cta,
      caption: `${title}\n\n${shortBody}\n\n${cta}`,
    },
    caption: {
      text: `${title}\n\n${summary}\n\n${hashtags.join(" ")}`,
      hashtags,
    },
    transcript: { language: TUTORIAL_LANGUAGE, engine: engine.engine, fixture: !!engine.fixture },
    skills: {
      referenced: TUTORIAL_SKILLS,
      available: availableEditorialSkills(),
      execution: "heuristic-local",
    },
    // Regras determinísticas inspiradas nos playbooks (sem executar scripts do upstream).
    validation: {
      title: { length: title.length, ok: title.length <= 70 },
      thumbnail: {
        words: thumbnailText.split(/\s+/).filter(Boolean).length,
        ok: thumbnailText.split(/\s+/).filter(Boolean).length <= 5,
      },
      chapters: {
        count: chapters.length,
        youtube_ready: chaptersReady,
        note: chaptersReady
          ? "atende aos requisitos mínimos de capítulos do YouTube"
          : "vídeo curto ou menos de 3 capítulos ≥10s; não renderiza capítulos no YouTube",
      },
      caption: { hashtags: hashtags.length, ok: hashtags.length === 3 },
    },
    generatedAt: now(),
  };
}

function jobDir(id) {
  const dir = join(ROOT, String(id));
  if (!resolve(dir).startsWith(resolve(ROOT) + sep)) throw new TutorialError(400, "invalid_id");
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Executa o pipeline e persiste o pacote. Erros viram status failed com código estável. */
export async function runTutorialPipeline(adminId, id) {
  const job = getTutorialJob(adminId, id);
  if (!job) throw new TutorialError(404, "not_found");
  const row = db.prepare("SELECT * FROM tutorial_jobs WHERE id = ?").get(String(id));
  if (!row) throw new TutorialError(404, "not_found");
  try {
    updateTutorialJob(id, adminId, { status: "processing", error: null });
    const source = tutorialSourceFile(adminId, id);
    if (!source) throw new TutorialError(404, "source_missing");
    const meta = await probeVideo(id, source.path);
    const dir = jobDir(id);
    const audioPath = join(dir, "audio.mp3");
    await extractAudio(id, source.path, audioPath);
    const tr = await transcribe(audioPath, adminId, meta.duration);
    const engine = {
      probe: "ffprobe",
      audio: "ffmpeg",
      transcript: tr.engine,
      editorial: "heuristic-local",
      fixture: !!tr.fixture,
      ...(tr.reason ? { fallbackReason: tr.reason } : {}),
    };
    const pkg = buildTutorialPackage({
      segments: tr.segments,
      duration: meta.duration,
      source: {
        name: source.name,
        bytes: source.size,
        width: meta.width,
        height: meta.height,
        durationSeconds: Number(meta.duration.toFixed(2)),
        sha256: job.source.sha256,
      },
      engine,
    });
    if (MEDIA_WORKER_URL) {
      try {
        await mediaWorker("/thumbnail", {
          jobId: id,
          atSeconds: pkg.thumbnail.atSeconds,
        });
        pkg.thumbnail.file = "thumbnail.jpg";
      } catch {
        pkg.thumbnail.file = null;
        pkg.thumbnail.warning = "thumbnail_failed";
      }
    }
    writeFileSync(join(dir, "transcript.json"), JSON.stringify(tr.segments, null, 2), {
      mode: 0o600,
    });
    writeFileSync(join(dir, "transcript.srt"), toSrt(tr.segments), { mode: 0o600 });
    writeFileSync(join(dir, "transcript.vtt"), toVtt(tr.segments), { mode: 0o600 });
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2), { mode: 0o600 });
    return updateTutorialJob(id, adminId, {
      status: "ready",
      durationSeconds: meta.duration,
      width: meta.width,
      height: meta.height,
      transcript: tr.segments,
      package: pkg,
      engine,
      error: null,
    });
  } catch (error) {
    const code =
      error instanceof TutorialError ? error.code : String(error?.message || "pipeline_failed");
    updateTutorialJob(id, adminId, {
      status: "failed",
      error: code,
      engine: { ...(job.engine || {}), failedAt: now() },
    });
    throw error instanceof TutorialError ? error : new TutorialError(500, code);
  }
}

/** Agenda o pipeline sem bloquear o request; concorrência limitada e fila em memória. */
export function startTutorialPipeline(adminId, id) {
  if (!adminId || !id) return false;
  if (running.has(id) || queue.some((item) => item.id === id)) return false;
  queue.push({ adminId, id });
  drainTutorialQueue();
  return true;
}

function drainTutorialQueue() {
  while (running.size < MAX_CONCURRENT) {
    const next = queue.shift();
    if (!next) return;
    if (running.has(next.id)) continue;
    running.add(next.id);
    setImmediate(async () => {
      try {
        await runTutorialPipeline(next.adminId, next.id);
      } catch {
        /* status failed já persistido */
      } finally {
        running.delete(next.id);
        drainTutorialQueue();
      }
    });
  }
}

/** No arranque, execuções interrompidas não ficam "processing" para sempre e a fila é retomada. */
export function recoverTutorialJobs() {
  const changed = db
    .prepare(
      "UPDATE tutorial_jobs SET status = 'failed', error = 'interrupted', updated_at = ? WHERE status = 'processing'",
    )
    .run(now()).changes;
  db.prepare(
    "UPDATE tutorial_jobs SET status = 'failed', error = 'owner_inactive', updated_at = ? WHERE status = 'queued' AND owner_admin_id NOT IN (SELECT id FROM admins WHERE active = 1)",
  ).run(now());
  for (const row of db
    .prepare(
      "SELECT t.id, t.owner_admin_id AS adminId FROM tutorial_jobs t JOIN admins a ON a.id = t.owner_admin_id WHERE t.status = 'queued' AND a.active = 1",
    )
    .all()) {
    startTutorialPipeline(row.adminId, row.id);
  }
  return changed;
}

export function tutorialSlashCommand(text) {
  const m = /^\/tutorial(?:\s+([\s\S]*))?$/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const raw = (m[1] || "").trim();
  if (!raw) return { action: "help" };
  const status = /^status\s+(\S+)\s*$/i.exec(raw);
  if (status) return { action: "status", id: status[1] };
  if (/[\\/]/.test(raw) || raw.includes("..")) return { action: "invalid" };
  return { action: "create", name: raw };
}
