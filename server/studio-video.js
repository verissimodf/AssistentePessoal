// Clipes generativos locais (WanGP) para o Estúdio. O worker Python é opcional: sem
// WANGP_WORKER_URL + WANGP_WORKER_TOKEN o provedor fica desligado e a criação falha
// fechada (503). Nada é simulado: sem worker saudável não há inferência.
//
// Contrato interno Node → worker (token X-Wangp-Token):
//   GET  /health                     -> { ok, engine, mode }
//   GET  /readiness                  -> { ready, mode, gpu, models, reasons }
//   POST /jobs                       -> { job }  (idempotente por jobId)
//   GET  /jobs/:id                   -> { job }
//   POST /jobs/:id/cancel            -> { job }
//   GET  /jobs/:id/result            -> video/mp4 (somente state=ready)
// O worker emite o MP4 já no formato de entrega (H.264, yuv420p, faststart, AAC opcional);
// este módulo valida e falha fechado quando o arquivo não conforma.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { db, now, uid, audit } from "./db.js";
import { assignNew, ownerOf, tx } from "./ownership.js";
import { acquireGpu } from "./gpu-slot.js";
import { studioAssetFile, studioRoot } from "./studio.js";

const ROOT = studioRoot();
const VIDEO_ROOT = join(ROOT, "video");
const EDIT_ROOT = join(ROOT, "edits");
const FFMPEG = process.env.FFMPEG_PATH || "ffmpeg";
const FFPROBE = process.env.FFPROBE_PATH || "ffprobe";

const WORKER_URL = (() => {
  const raw = String(process.env.WANGP_WORKER_URL || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" || u.username || u.password || u.pathname !== "/") return "";
    return u.origin;
  } catch {
    return "";
  }
})();
const WORKER_TOKEN = String(process.env.WANGP_WORKER_TOKEN || "");
const TIMEOUT_MS = (() => {
  const n = Number(process.env.WANGP_TIMEOUT_MS || 2_400_000);
  return Number.isFinite(n) && n >= 30_000 ? Math.min(n, 3_600_000) : 2_400_000;
})();
const POLL_MS = (() => {
  const n = Number(process.env.WANGP_POLL_MS || 1000);
  return Number.isFinite(n) && n >= 100 ? Math.min(n, 10_000) : 1000;
})();
const READY_TIMEOUT_MS = 4000;
const MAX_PROMPT = 2000;
const MAX_REFERENCE_BYTES = 8_000_000;
const MAX_VIDEO_BYTES = (() => {
  const n = Number(process.env.WANGP_MAX_VIDEO_BYTES || 200_000_000);
  return Number.isFinite(n) && n > 1_000_000 ? n : 200_000_000;
})();
const MIN_CLIP_SECONDS = (() => {
  const n = Number(process.env.WANGP_MIN_CLIP_SECONDS || 1);
  return Number.isFinite(n) && n > 0 && n < 30 ? n : 1;
})();
const MAX_EDIT_SECONDS = 60;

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

/** Catálogo fechado: o usuário envia só o id; resolução, fps, quadros e passos vêm daqui. */
export const VIDEO_PRESETS = [
  {
    id: "k6-lite-i2v-480p-5s",
    label: "Kandinsky 6 Lite — 832×480, 5s, 24fps",
    modelType: "k6_lite_distill",
    width: 832,
    height: 480,
    fps: 24,
    durationSeconds: 5,
    steps: 10,
    minVramGb: 6,
    settings: {
      model_type: "k6_lite_distill",
      resolution: "832x480",
      video_length: "5s",
      force_fps: "24",
      num_inference_steps: 10,
      image_prompt_type: "S",
    },
  },
];

export class VideoError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const videoRoot = () => VIDEO_ROOT;

const presetById = (id) => VIDEO_PRESETS.find((p) => p.id === id) || null;

const ensureRoots = () => {
  mkdirSync(VIDEO_ROOT, { recursive: true, mode: 0o700 });
  mkdirSync(EDIT_ROOT, { recursive: true, mode: 0o700 });
};
ensureRoots();

const intIn = (value, min, max, code) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new VideoError(400, code);
  return n;
};

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

// ---------------------------------------------------------------------------
// Worker HTTP
// ---------------------------------------------------------------------------
async function workerFetch(path, { method = "GET", body, timeout = 15_000, raw = false } = {}) {
  if (!WORKER_URL || !WORKER_TOKEN) throw new VideoError(503, "video_provider_unavailable");
  let response;
  try {
    response = await fetch(`${WORKER_URL}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-wangp-token": WORKER_TOKEN,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new VideoError(503, "video_worker_unavailable");
  }
  if (raw) {
    if (!response.ok) throw new VideoError(503, "video_worker_unavailable");
    return response;
  }
  const payload = await response.json().catch(() => null);
  if (response.status === 404) throw new VideoError(404, "video_worker_job_unknown");
  if (!response.ok) {
    const code = String(payload?.error || "video_worker_failed").slice(0, 80);
    throw new VideoError(502, code);
  }
  return payload;
}

let readinessCache = { at: 0, value: null };
export async function videoReadiness({ force = false } = {}) {
  if (!WORKER_URL || !WORKER_TOKEN) {
    return { ready: false, mode: null, gpu: null, models: {}, reasons: ["provider_off"] };
  }
  const fresh = Date.now() - readinessCache.at < 5000;
  if (!force && fresh && readinessCache.value) return readinessCache.value;
  try {
    const data = await workerFetch("/readiness", { timeout: READY_TIMEOUT_MS });
    const value = {
      ready: !!data?.ready,
      mode: data?.mode || null,
      gpu: data?.gpu || null,
      models: data?.models || {},
      reasons: Array.isArray(data?.reasons) ? data.reasons.slice(0, 20) : [],
    };
    readinessCache = { at: Date.now(), value };
    return value;
  } catch (e) {
    const value = {
      ready: false,
      mode: null,
      gpu: null,
      models: {},
      reasons: [e instanceof VideoError ? e.code : "worker_unreachable"],
    };
    readinessCache = { at: Date.now(), value };
    return value;
  }
}

export async function videoStatus() {
  const readiness = await videoReadiness();
  const models = readiness.models || {};
  return {
    configured: !!WORKER_URL && !!WORKER_TOKEN,
    engine: "WanGP (worker local)",
    transport: "http",
    readiness,
    presets: VIDEO_PRESETS.map((p) => ({
      id: p.id,
      label: p.label,
      modelType: p.modelType,
      width: p.width,
      height: p.height,
      fps: p.fps,
      durationSeconds: p.durationSeconds,
      steps: p.steps,
      minVramGb: p.minVramGb,
      available: readiness.ready && models[p.modelType]?.available !== false,
      reason: models[p.modelType]?.reason || null,
    })),
    limits: {
      maxPrompt: MAX_PROMPT,
      minClipSeconds: MIN_CLIP_SECONDS,
      maxEditSeconds: MAX_EDIT_SECONDS,
      timeoutMs: TIMEOUT_MS,
    },
  };
}

// ---------------------------------------------------------------------------
// Jobs
// ---------------------------------------------------------------------------
const rowToJob = (row) =>
  row
    ? {
        id: row.id,
        provider: row.provider,
        presetId: row.preset_id,
        model: VIDEO_PRESETS.find((p) => p.id === row.preset_id)?.modelType || null,
        prompt: row.prompt,
        seed: row.seed,
        sourceAssetId: row.source_asset_id,
        status: row.status,
        phase: row.phase || null,
        step: row.step ?? null,
        totalSteps: row.total_steps ?? null,
        percent: row.percent ?? null,
        attempts: row.attempts,
        assetId: row.asset_id || null,
        error: row.error || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        startedAt: row.started_at || null,
        completedAt: row.completed_at || null,
      }
    : null;

const getRow = (id) => db.prepare("SELECT * FROM studio_video_jobs WHERE id = ?").get(String(id));

export function getVideoJob(adminId, id) {
  const row = getRow(id);
  if (!row || ownerOf("studio_video_job", row.id) !== adminId) return null;
  return rowToJob(row);
}

export function listVideoJobs(adminId, { limit = 50 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return db
    .prepare(
      `SELECT j.* FROM studio_video_jobs j JOIN ownership o
       ON o.resource_type='studio_video_job' AND o.resource_id=j.id AND o.owner_admin_id=?
       ORDER BY j.created_at DESC LIMIT ?`,
    )
    .all(adminId, n)
    .map(rowToJob);
}

const setJob = (id, fields = {}) => {
  const columns = ["updated_at = ?"];
  const values = [now()];
  for (const [column, value] of Object.entries(fields)) {
    columns.push(`${column} = ?`);
    values.push(value);
  }
  db.prepare(`UPDATE studio_video_jobs SET ${columns.join(", ")} WHERE id = ?`).run(...values, id);
};

const receiptOf = (row) => {
  try {
    return JSON.parse(row?.worker_receipt_json || "{}");
  } catch {
    return {};
  }
};

/** Identidade do pedido para idempotência: reenvio idêntico devolve o mesmo job. */
const requestHash = ({ presetId, prompt, seed, sourceAssetId }) =>
  sha256(JSON.stringify({ presetId, prompt, seed: seed ?? null, sourceAssetId }));

export async function createVideoJob(adminId, input = {}) {
  if (!adminId) throw new VideoError(403, "admin_session_required");
  if (!WORKER_URL || !WORKER_TOKEN) throw new VideoError(503, "video_provider_unavailable");

  const preset = presetById(String(input.presetId ?? "").trim());
  if (!preset) throw new VideoError(400, "preset_invalid");

  const prompt = String(input.prompt ?? "").trim();
  if (!prompt || prompt.length > MAX_PROMPT) throw new VideoError(400, "prompt_invalid");

  const seed =
    input.seed === null || input.seed === undefined || input.seed === ""
      ? null
      : intIn(input.seed, 0, 4_294_967_295, "seed_invalid");

  const key = String(input.idempotencyKey ?? "").trim();
  if (!/^[A-Za-z0-9._:-]{8,128}$/.test(key)) throw new VideoError(400, "idempotency_key_invalid");

  const sourceAssetId = String(input.sourceAssetId ?? "").trim();
  if (!sourceAssetId) throw new VideoError(400, "source_asset_required");

  const hash = requestHash({ presetId: preset.id, prompt, seed, sourceAssetId });

  // Reenvio idêntico devolve o job mesmo que a referência tenha saído da galeria depois.
  const existing = db
    .prepare(
      "SELECT * FROM studio_video_jobs WHERE owner_admin_id = ? AND idempotency_key = ? LIMIT 1",
    )
    .get(adminId, key);
  if (existing) {
    if (existing.request_hash !== hash) throw new VideoError(409, "idempotency_conflict");
    return rowToJob(existing);
  }

  const sourceRow = db.prepare("SELECT * FROM studio_assets WHERE id = ?").get(sourceAssetId);
  if (!sourceRow || ownerOf("studio_asset", sourceRow.id) !== adminId)
    throw new VideoError(404, "source_asset_not_found");
  if (sourceRow.kind !== "image") throw new VideoError(400, "source_asset_not_image");
  const source = studioAssetFile(adminId, sourceAssetId);
  if (!source) throw new VideoError(404, "source_asset_not_found");
  if (source.size > MAX_REFERENCE_BYTES) throw new VideoError(413, "source_asset_too_large");

  const readiness = await videoReadiness();
  if (!readiness.ready || readiness.models?.[preset.modelType]?.available === false)
    throw new VideoError(503, "video_not_ready");

  const id = uid();
  const dir = join(VIDEO_ROOT, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });

  // Copia a referência validada para o diretório do job: o worker nunca recebe caminho.
  const extension = /jpe?g/.test(source.mime)
    ? ".jpg"
    : /webp/.test(source.mime)
      ? ".webp"
      : ".png";
  const referenceFile = `reference${extension}`;
  const referencePath = join(dir, referenceFile);
  try {
    copyFileSync(source.path, referencePath);
  } catch {
    rmSync(dir, { recursive: true, force: true });
    throw new VideoError(404, "source_asset_not_found");
  }
  const referenceSha = sha256(readFileSync(referencePath));
  const receipt = {
    reference: { file: referenceFile, mime: source.mime, bytes: source.size, sha256: referenceSha },
  };
  const at = now();
  try {
    tx(() => {
      db.prepare(
        `INSERT INTO studio_video_jobs
          (id,owner_admin_id,provider,preset_id,prompt,seed,source_asset_id,reference_sha256,
           status,attempts,idempotency_key,request_hash,worker_receipt_json,created_at,updated_at)
         VALUES(?,?,'wangp',?,?,?,?,?, 'queued',1,?,?,?,?,?)`,
      ).run(
        id,
        adminId,
        preset.id,
        prompt,
        seed,
        sourceAssetId,
        referenceSha,
        key,
        hash,
        JSON.stringify(receipt),
        at,
        at,
      );
      assignNew("studio_video_job", id, adminId);
    });
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    // Corrida entre duas requisições idênticas: devolve a vencedora.
    const raced = db
      .prepare(
        "SELECT * FROM studio_video_jobs WHERE owner_admin_id = ? AND idempotency_key = ? LIMIT 1",
      )
      .get(adminId, key);
    if (raced && raced.request_hash === hash) return rowToJob(raced);
    throw e;
  }
  audit("studio.video_job_created", { admin: adminId, job: id, preset: preset.id });
  return getVideoJob(adminId, id);
}

export function retryVideoJob(adminId, id) {
  const row = getRow(id);
  if (!row || ownerOf("studio_video_job", row.id) !== adminId) return null;
  if (!["interrupted", "failed", "cancelled"].includes(row.status))
    throw new VideoError(409, "job_not_retryable");
  const attempts = Number(row.attempts) + 1;
  const workerJobId = `${row.id}-a${attempts}`;
  tx(() => {
    const receipt = receiptOf(row);
    receipt.submittedAt = null;
    receipt.workerJobId = workerJobId;
    db.prepare(
      `UPDATE studio_video_jobs SET status='queued', attempts=?, worker_job_id=?, phase=NULL,
        step=NULL, total_steps=NULL, percent=NULL, error=NULL, worker_receipt_json=?,
        started_at=NULL, completed_at=NULL, updated_at=? WHERE id=?`,
    ).run(attempts, workerJobId, JSON.stringify(receipt), now(), id);
  });
  audit("studio.video_job_retried", { admin: adminId, job: id, attempt: attempts });
  startVideoJob(adminId, id);
  return getVideoJob(adminId, id);
}

// ---------------------------------------------------------------------------
// Dispatch: um job por vez na GPU, progresso persistido, cancelamento confirmado
// ---------------------------------------------------------------------------
const running = new Set();
const queue = [];
const timers = new Map();

export function startVideoJob(adminId, id) {
  if (!adminId || !id || running.has(id) || queue.some((item) => item.id === id)) return false;
  queue.push({ adminId, id });
  drain();
  return true;
}

function drain() {
  if (running.size > 0) return;
  const next = queue.shift();
  if (!next) return;
  running.add(next.id);
  setImmediate(async () => {
    let release = () => {};
    try {
      release = await acquireGpu(`studio_video:${next.id}`);
      await runVideoJob(next.adminId, next.id);
    } catch {
      /* estado de falha já persistido */
    } finally {
      release();
      running.delete(next.id);
      drain();
    }
  });
}

const cancelQueued = (id) => {
  const index = queue.findIndex((item) => item.id === id);
  if (index < 0) return false;
  queue.splice(index, 1);
  return true;
};

async function submitToWorker(row, workerJobId) {
  const preset = presetById(row.preset_id);
  const receipt = receiptOf(row);
  const reference = receipt.reference || {};
  const referencePath = join(VIDEO_ROOT, row.id, String(reference.file || "reference.png"));
  if (!existsSync(referencePath)) throw new VideoError(422, "reference_missing");
  const bytes = readFileSync(referencePath);
  if (bytes.length > MAX_REFERENCE_BYTES) throw new VideoError(413, "reference_too_large");
  const settings = {
    ...(preset?.settings || {}),
    prompt: row.prompt,
    seed: row.seed === null || row.seed === undefined ? -1 : row.seed,
  };
  const payload = await workerFetch("/jobs", {
    method: "POST",
    timeout: 30_000,
    body: {
      jobId: workerJobId,
      settings,
      reference: {
        mime: reference.mime || "image/png",
        dataBase64: bytes.toString("base64"),
      },
      limits: {
        minSeconds: MIN_CLIP_SECONDS,
        maxBytes: MAX_VIDEO_BYTES,
        durationSeconds: preset?.durationSeconds || 5,
      },
    },
  });
  db.prepare("UPDATE studio_video_jobs SET worker_receipt_json=?, updated_at=? WHERE id=?").run(
    JSON.stringify({
      ...receipt,
      submittedAt: now(),
      workerJobId,
      workerAck: payload?.job?.state || null,
    }),
    now(),
    row.id,
  );
  return payload?.job || null;
}

const mapWorkerError = (job) => {
  const code = String(job?.error || "engine_error");
  if (/out.?of.?memory|oom|cuda out of memory/i.test(code)) return "out_of_memory";
  if (/model.*(missing|not found)|weights/i.test(code)) return "model_missing";
  if (/gpu.*busy|busy/i.test(code)) return "gpu_busy";
  if (/timeout/i.test(code)) return "timeout";
  if (code.length > 80) return "engine_error";
  return code;
};

async function runVideoJob(adminId, id) {
  let row = getRow(id);
  if (!row) return;
  // Cancelado enquanto esperava o slot: nada foi submetido ao worker.
  if (row.status === "cancelling") return finishCancelled(id, adminId);
  if (!["queued", "running", "validating"].includes(row.status)) return;
  const workerJobId = row.worker_job_id || `${id}-a${row.attempts}`;
  if (!row.worker_job_id) setJob(id, { worker_job_id: workerJobId });

  const receipt = receiptOf(row);
  try {
    if (!receipt.submittedAt) {
      setJob(id, { status: "running", phase: "gpu_wait", started_at: now() });
      await submitToWorker(row, workerJobId);
    }
  } catch (e) {
    if (e instanceof VideoError && e.code === "video_provider_unavailable") {
      setJob(id, { status: "queued", phase: null });
      return;
    }
    fail(id, e instanceof VideoError ? e.code : "submit_failed");
    return;
  }

  const started = Date.now();
  let pollFailures = 0;
  for (;;) {
    row = getRow(id);
    if (!row) return;
    if (row.status === "cancelled") return;

    if (Date.now() - started > TIMEOUT_MS) {
      await cancelWorker(workerJobId);
      fail(id, "timeout");
      return;
    }

    let payload;
    try {
      payload = await workerFetch(`/jobs/${encodeURIComponent(workerJobId)}`, { timeout: 10_000 });
      pollFailures = 0;
    } catch (e) {
      if (e instanceof VideoError && e.status === 404) {
        // Worker reiniciou e perdeu o job: inferência indeterminada, retry explícito.
        setJob(id, {
          status: "interrupted",
          error: "worker_job_unknown",
          phase: null,
          completed_at: now(),
        });
        audit("studio.video_job_interrupted", { admin: adminId, job: id, reason: "unknown" });
        return;
      }
      // Um poll perdido (CPU/GC/rede local) não pode matar uma inferência de minutos.
      // Só desiste depois de várias falhas consecutivas; 404 acima continua definitivo.
      pollFailures += 1;
      if (pollFailures >= 6) {
        fail(id, e instanceof VideoError ? e.code : "worker_unreachable");
        return;
      }
      audit("studio.video_poll_retry", { admin: adminId, job: id, failures: pollFailures });
      await sleep(Math.min(POLL_MS * pollFailures, 10_000));
      continue;
    }
    const job = payload?.job || {};

    if (row.status === "cancelling") {
      await cancelWorker(workerJobId);
      if (["cancelled", "failed"].includes(job.state)) return finishCancelled(id, adminId);
      await sleep(POLL_MS);
      continue;
    }

    if (job.state === "cancelled") return finishCancelled(id, adminId);
    if (job.state === "failed") {
      fail(id, mapWorkerError(job), job);
      return;
    }
    if (job.state === "interrupted") {
      setJob(id, {
        status: "interrupted",
        error: "worker_interrupted",
        phase: null,
        completed_at: now(),
      });
      audit("studio.video_job_interrupted", { admin: adminId, job: id });
      return;
    }
    if (job.state === "ready") {
      await importResult(adminId, id, workerJobId, job);
      return;
    }

    setJob(id, {
      phase: String(job.phase || "running").slice(0, 40),
      step: Number.isFinite(job.step) ? job.step : null,
      total_steps: Number.isFinite(job.totalSteps) ? job.totalSteps : null,
      percent: Number.isFinite(job.percent) ? Math.max(0, Math.min(100, job.percent)) : null,
    });
    await sleep(POLL_MS);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cancelWorker(workerJobId) {
  try {
    await workerFetch(`/jobs/${encodeURIComponent(workerJobId)}/cancel`, {
      method: "POST",
      body: {},
      timeout: 5000,
    });
  } catch {
    /* worker pode já ter parado: o estado final vem da reconciliação */
  }
}

function fail(id, code, detail) {
  const row = getRow(id);
  const receipt = receiptOf(row);
  const fields = {
    status: "failed",
    error: String(code || "engine_failed").slice(0, 80),
    phase: null,
    completed_at: now(),
  };
  if (detail) fields.worker_receipt_json = JSON.stringify({ ...receipt, lastError: detail });
  setJob(id, fields);
  audit("studio.video_job_failed", { job: id, error: String(code || "").slice(0, 80) });
}

function finishCancelled(id, adminId) {
  setJob(id, { status: "cancelled", phase: null, completed_at: now() });
  audit("studio.video_job_cancelled", { admin: adminId, job: id });
}

/** Cancelamento cooperativo: só conclui quando o worker confirma que parou. */
export function cancelVideoJob(adminId, id) {
  const row = getRow(id);
  if (!row || ownerOf("studio_video_job", row.id) !== adminId) return null;
  if (!["queued", "running", "validating", "cancelling"].includes(row.status)) return rowToJob(row);
  if (row.status === "queued") {
    // Ainda não houve submit (o despacho marca `running` antes de chamar o worker).
    cancelQueued(id);
    setJob(id, { status: "cancelled", phase: null, completed_at: now() });
    audit("studio.video_job_cancelled", { admin: adminId, job: id, queued: true });
    return getVideoJob(adminId, id);
  }
  setJob(id, { status: "cancelling", phase: "cancelling" });
  const workerJobId = row.worker_job_id;
  if (workerJobId) void cancelWorker(workerJobId);
  audit("studio.video_job_cancel_requested", { admin: adminId, job: id });
  return getVideoJob(adminId, id);
}

// ---------------------------------------------------------------------------
// Validação e importação do MP4
// ---------------------------------------------------------------------------
const run = (cmd, args, timeout = 60_000) =>
  new Promise((resolvePromise) => {
    execFile(cmd, args, { timeout, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolvePromise({ error, stdout: String(stdout || ""), stderr: String(stderr || "") }),
    );
  });

export async function probeVideo(path) {
  const { error, stdout } = await run(
    FFPROBE,
    ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
    30_000,
  );
  if (error) throw new VideoError(422, "ffprobe_failed");
  let data;
  try {
    data = JSON.parse(stdout);
  } catch {
    throw new VideoError(422, "ffprobe_failed");
  }
  const video = (data.streams || []).find((s) => s.codec_type === "video");
  if (!video) throw new VideoError(422, "video_stream_missing");
  const audio = (data.streams || []).find((s) => s.codec_type === "audio");
  const duration = Number(data.format?.duration || video.duration || 0);
  return {
    duration,
    width: Number(video.width) || 0,
    height: Number(video.height) || 0,
    codec: video.codec_name || null,
    pixFmt: video.pix_fmt || null,
    audioCodec: audio?.codec_name || null,
  };
}

/** MP4 com `moov` antes de `mdat` — necessário para tocar sem baixar o arquivo inteiro. */
function hasFaststart(path) {
  let buffer;
  try {
    buffer = readFileSync(path);
  } catch {
    return false;
  }
  // Percorre as caixas de nível superior: tamanho(4) + tipo(4).
  let offset = 0;
  let moov = -1;
  let mdat = -1;
  let guard = 0;
  while (offset + 8 <= buffer.length && guard++ < 64) {
    const size = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    if (type === "moov" && moov < 0) moov = offset;
    if (type === "mdat" && mdat < 0) mdat = offset;
    if (size < 8) break; // caixa inválida ou tamanho 64-bit: não afirmamos faststart
    offset += size;
  }
  return moov >= 0 && mdat >= 0 && moov < mdat;
}

export async function validateDelivery(path, { maxBytes = MAX_VIDEO_BYTES, maxDuration } = {}) {
  let size;
  try {
    size = statSync(path).size;
  } catch {
    throw new VideoError(422, "video_missing");
  }
  if (size <= 0 || size > maxBytes) throw new VideoError(422, "video_size_invalid");
  const meta = await probeVideo(path);
  if (!Number.isFinite(meta.duration) || meta.duration < 0.5)
    throw new VideoError(422, "video_duration_invalid");
  if (maxDuration && meta.duration > maxDuration + 0.5)
    throw new VideoError(422, "video_duration_invalid");
  if (meta.codec !== "h264") throw new VideoError(422, "video_codec_invalid");
  if (meta.pixFmt !== "yuv420p") throw new VideoError(422, "video_pixfmt_invalid");
  if (!hasFaststart(path)) throw new VideoError(422, "video_faststart_missing");
  if (meta.audioCodec && meta.audioCodec !== "aac")
    throw new VideoError(422, "video_audio_codec_invalid");
  return { ...meta, bytes: size, sha256: sha256(readFileSync(path)) };
}

async function importResult(adminId, id, workerJobId, workerJob) {
  setJob(id, { status: "validating", phase: "validating", percent: 100 });
  const dir = join(VIDEO_ROOT, id);
  const raw = join(dir, "raw.mp4");
  const out = join(dir, "output.mp4");
  try {
    const preset = presetById(getRow(id)?.preset_id);
    const response = await workerFetch(`/jobs/${encodeURIComponent(workerJobId)}/result`, {
      raw: true,
      timeout: 120_000,
    });
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_VIDEO_BYTES)
      throw new VideoError(422, "video_size_invalid");
    writeFileSync(raw, buffer, { mode: 0o600 });
    const meta = await validateDelivery(raw, {
      maxDuration: (preset?.durationSeconds || 5) * 2,
    });
    renameSync(raw, out);

    const assetId = uid();
    const at = now();
    tx(() => {
      const current = getRow(id);
      // Saída tardia de job cancelado nunca entra na galeria.
      if (!current || ["cancelled", "cancelling"].includes(current.status))
        throw new VideoError(409, "job_cancelled");
      const existing = db.prepare("SELECT id FROM studio_assets WHERE video_job_id = ?").get(id);
      if (existing) {
        db.prepare(
          "UPDATE studio_video_jobs SET status='ready', asset_id=?, phase='ready', percent=100, completed_at=?, updated_at=? WHERE id=?",
        ).run(existing.id, at, at, id);
        return;
      }
      const reference = receiptOf(current).reference || {};
      db.prepare(
        `INSERT INTO studio_assets
          (id,owner_admin_id,job_id,video_job_id,kind,name,path,mime,bytes,width,height,sha256,meta_json,created_at)
         VALUES(?,?,NULL,?, 'video', ?,?, 'video/mp4', ?,?,?,?,?,?)`,
      ).run(
        assetId,
        adminId,
        id,
        `${String(current.preset_id).slice(0, 60)}-${id}.mp4`,
        out,
        meta.bytes,
        meta.width,
        meta.height,
        meta.sha256,
        JSON.stringify({
          provider: "wangp",
          presetId: current.preset_id,
          model: preset?.modelType || null,
          seed: current.seed,
          width: meta.width,
          height: meta.height,
          duration: meta.duration,
          fps: preset?.fps || null,
          codec: meta.codec,
          pixFmt: meta.pixFmt,
          audioCodec: meta.audioCodec,
          sourceAssetId: current.source_asset_id,
          referenceSha256: reference.sha256 || current.reference_sha256,
          workerJobId,
          attempts: current.attempts,
        }),
        at,
      );
      assignNew("studio_asset", assetId, adminId);
      db.prepare(
        "UPDATE studio_video_jobs SET status='ready', asset_id=?, phase='ready', percent=100, completed_at=?, updated_at=? WHERE id=?",
      ).run(assetId, at, at, id);
    });
    audit("studio.video_job_ready", { admin: adminId, job: id, asset: assetId, bytes: meta.bytes });
  } catch (e) {
    rmSync(raw, { force: true });
    if (e instanceof VideoError && e.code === "job_cancelled") {
      finishCancelled(id, adminId);
      return;
    }
    fail(id, e instanceof VideoError ? e.code : "import_failed", {
      message: String(e?.message || "").slice(0, 300),
    });
  }
}

// ---------------------------------------------------------------------------
// Corte ("usar na edição") — executor confinado com fallback local sem shell
// ---------------------------------------------------------------------------
async function mediaWorker(path, payload, timeout = 180_000) {
  if (!MEDIA_WORKER_URL || !MEDIA_WORKER_TOKEN) throw new VideoError(503, "media_worker_missing");
  let response;
  try {
    response = await fetch(`${MEDIA_WORKER_URL}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-media-token": MEDIA_WORKER_TOKEN },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new VideoError(503, "media_worker_unavailable");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new VideoError(422, body?.error || "media_worker_failed");
  return body;
}

async function ffmpegTrim(source, target, startSeconds, durationSeconds) {
  const { error } = await run(
    FFMPEG,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-ss",
      String(startSeconds),
      "-i",
      source,
      "-t",
      String(durationSeconds),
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
    180_000,
  );
  if (error) throw new VideoError(422, "trim_failed");
}

export async function trimStudioAsset(adminId, assetId, input = {}) {
  if (!adminId) throw new VideoError(403, "admin_session_required");
  const row = db.prepare("SELECT * FROM studio_assets WHERE id = ?").get(String(assetId));
  if (!row || ownerOf("studio_asset", row.id) !== adminId)
    throw new VideoError(404, "asset_not_found");
  if (row.kind !== "video") throw new VideoError(400, "asset_not_video");
  const file = studioAssetFile(adminId, assetId);
  if (!file) throw new VideoError(404, "asset_not_found");

  const source = await probeVideo(file.path);
  const start = Number(input.startSeconds ?? 0);
  const end = Number(input.endSeconds ?? 0);
  if (!Number.isFinite(start) || start < 0) throw new VideoError(400, "start_invalid");
  if (!Number.isFinite(end) || end <= start) throw new VideoError(400, "end_invalid");
  const duration = Math.round((end - start) * 1000) / 1000;
  if (duration < MIN_CLIP_SECONDS || duration > MAX_EDIT_SECONDS)
    throw new VideoError(400, "duration_invalid");
  if (start >= source.duration) throw new VideoError(400, "start_invalid");
  const effective = Math.min(duration, Math.max(0, source.duration - start));
  if (effective < MIN_CLIP_SECONDS) throw new VideoError(400, "duration_invalid");

  const editId = uid();
  const dir = join(EDIT_ROOT, editId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const staged = join(dir, "input.mp4");
  const target = join(dir, "output.mp4");
  try {
    if (MEDIA_WORKER_URL && MEDIA_WORKER_TOKEN) {
      copyFileSync(file.path, staged);
      await mediaWorker("/trim", { editId, startSeconds: start, endSeconds: start + effective });
      if (!existsSync(target)) throw new VideoError(422, "trim_output_missing");
    } else {
      await ffmpegTrim(file.path, target, start, effective);
    }
    const meta = await validateDelivery(target, { maxDuration: MAX_EDIT_SECONDS });
    const id = uid();
    const at = now();
    const name = `${basename(row.name).replace(/\.mp4$/i, "")}-corte-${Math.round(start * 10) / 10}s.mp4`;
    tx(() => {
      db.prepare(
        `INSERT INTO studio_assets
          (id,owner_admin_id,job_id,video_job_id,kind,name,path,mime,bytes,width,height,sha256,meta_json,created_at)
         VALUES(?,?,NULL,NULL,'video', ?,?, 'video/mp4', ?,?,?,?,?,?)`,
      ).run(
        id,
        adminId,
        name,
        target,
        meta.bytes,
        meta.width,
        meta.height,
        meta.sha256,
        JSON.stringify({
          edit: {
            sourceAssetId: assetId,
            startSeconds: start,
            endSeconds: start + effective,
            editId,
          },
          provider: "ffmpeg",
          duration: meta.duration,
          codec: meta.codec,
          pixFmt: meta.pixFmt,
          audioCodec: meta.audioCodec,
        }),
        at,
      );
      assignNew("studio_asset", id, adminId);
    });
    rmSync(staged, { force: true });
    audit("studio.asset_trimmed", { admin: adminId, source: assetId, asset: id });
    return { asset: { id, name, kind: "video", bytes: meta.bytes, createdAt: at }, file: null };
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    throw e instanceof VideoError ? e : new VideoError(422, "trim_failed");
  }
}

// ---------------------------------------------------------------------------
// Recuperação após reinício: reconcilia com o worker, nunca reenvia sozinho
// ---------------------------------------------------------------------------
export async function recoverVideoJobs() {
  const rows = db
    .prepare(
      `SELECT j.* FROM studio_video_jobs j JOIN admins a ON a.id = j.owner_admin_id
       WHERE j.status IN ('queued','running','validating','cancelling') AND a.active = 1`,
    )
    .all();
  let changed = 0;
  for (const row of rows) {
    const workerJobId = row.worker_job_id;
    if (!workerJobId) {
      // Nunca chegou a ser despachado: segue na fila local.
      startVideoJob(row.owner_admin_id, row.id);
      continue;
    }
    let workerJob = null;
    try {
      const payload = await workerFetch(`/jobs/${encodeURIComponent(workerJobId)}`, {
        timeout: READY_TIMEOUT_MS,
      });
      workerJob = payload?.job || null;
    } catch (e) {
      if (!(e instanceof VideoError) || e.status !== 404) {
        // Worker fora do ar: indeterminado, não reenviar.
        setJob(row.id, {
          status: "interrupted",
          error: "worker_unreachable",
          phase: null,
          completed_at: now(),
        });
        changed++;
        audit("studio.video_job_interrupted", { job: row.id, reason: "worker_unreachable" });
        continue;
      }
    }
    if (workerJob?.state === "ready") {
      await importResult(row.owner_admin_id, row.id, workerJobId, workerJob);
      changed++;
      continue;
    }
    if (workerJob?.state === "running" || workerJob?.state === "queued") {
      startVideoJob(row.owner_admin_id, row.id);
      changed++;
      continue;
    }
    if (workerJob?.state === "cancelled") {
      finishCancelled(row.id, row.owner_admin_id);
      changed++;
      continue;
    }
    // 404, interrupted ou failed sem resultado confiável: interrupção explícita.
    setJob(row.id, {
      status: "interrupted",
      error: workerJob?.state === "failed" ? mapWorkerError(workerJob) : "worker_interrupted",
      phase: null,
      completed_at: now(),
    });
    changed++;
    audit("studio.video_job_interrupted", { job: row.id, reason: workerJob?.state || "unknown" });
  }
  return changed;
}

/** Utilizado pelos testes e pela UI para listar arquivos de um job (sem expor caminho). */
export const videoJobDirFiles = (id) => {
  try {
    return readdirSync(join(VIDEO_ROOT, String(id)));
  } catch {
    return [];
  }
};

/** Exclui um job de vídeo e limpa o diretório local de frames/saída se existir. */
export function deleteVideoJob(adminId, id) {
  if (!adminId || !id) return false;
  const row = getRow(id);
  if (!row || ownerOf("studio_video_job", row.id) !== adminId) return false;
  try {
    const dir = join(VIDEO_ROOT, String(id));
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    console.error("[studio-video] falha ao remover diretório do job:", err);
  }
  db.prepare("DELETE FROM studio_video_jobs WHERE id = ?").run(String(id));
  audit("studio.video_job_deleted", { admin: adminId, job: id });
  return true;
}

/** Limpa todos os jobs de vídeo que falharam para o administrador. */
export function clearFailedVideoJobs(adminId) {
  if (!adminId) return { cleared: 0 };
  const rows = db
    .prepare(
      `SELECT j.id FROM studio_video_jobs j JOIN ownership o
       ON o.resource_type='studio_video_job' AND o.resource_id=j.id AND o.owner_admin_id=?
       WHERE j.status='failed'`,
    )
    .all(adminId);
  const ids = rows.map((r) => r.id);
  if (ids.length > 0) {
    for (const id of ids) {
      try {
        const dir = join(VIDEO_ROOT, String(id));
        if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
      } catch {}
      db.prepare("DELETE FROM studio_video_jobs WHERE id = ?").run(String(id));
    }
    audit("studio.video_jobs_cleared", { admin: adminId, count: ids.length });
  }
  return { cleared: ids.length, ids };
}
