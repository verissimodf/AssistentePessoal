// Estúdio de imagem local (stable-diffusion.cpp). Nada é simulado: sem binário/modelo o
// job falha fechado com erro explícito. Os arquivos ficam em data/studio/<job>/ e só são
// servidos por rota autenticada com ownership.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve } from "node:path";
import { DATA_DIR, db, now, uid, audit } from "./db.js";
import { assignNew, ownerOf } from "./ownership.js";

const ROOT = join(DATA_DIR, "studio");
const BIN = String(process.env.STUDIO_SD_BIN || "").trim();
const MODEL = String(process.env.STUDIO_SD_MODEL || "").trim();
const DEFAULT_MODEL = String(process.env.STUDIO_DEFAULT_MODEL || "").trim();
/** Servidor persistente (sd-server) — mantém o modelo carregado e usa a GPU do host. */
const SD_URL = (() => {
  const raw = String(process.env.STUDIO_SD_URL || "").trim();
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" || u.username || u.password || u.pathname !== "/") return "";
    return u.origin;
  } catch {
    return "";
  }
})();
const TIMEOUT_MS = (() => {
  const n = Number(process.env.STUDIO_TIMEOUT_MS || 300_000);
  return Number.isFinite(n) && n >= 10_000 ? Math.min(n, 900_000) : 300_000;
})();
const ENGINE_COOLDOWN_MS = (() => {
  const n = Number(process.env.STUDIO_ENGINE_COOLDOWN_MS || 60_000);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 900_000) : 60_000;
})();
const MAX_SIDE = 1024;
const MIN_SIDE = 256;
const MAX_PROMPT = 2000;
const MAX_NEGATIVE = 1000;

export class StudioError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const studioRoot = () => ROOT;
const ensureRoot = () => mkdirSync(ROOT, { recursive: true });
ensureRoot();

const safeName = (value) =>
  String(value || "")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .slice(0, 120);

/** Modelos disponíveis: o configurado + arquivos irmãos reconhecidos. */
export function listStudioModels() {
  const found = new Map();
  const add = (path) => {
    if (!path) return;
    const abs = resolve(path);
    const name = basename(abs, extname(abs));
    if (!name) return;
    found.set(name, {
      id: name,
      file: basename(abs),
      configured: abs === resolve(MODEL),
      available: existsSync(abs),
    });
  };
  add(MODEL);
  try {
    const dir = MODEL ? resolve(MODEL, "..") : "";
    if (dir && existsSync(dir)) {
      for (const file of readdirSync(dir)) {
        if (/\.(gguf|safetensors|ckpt|bin)$/i.test(file)) add(join(dir, file));
      }
    }
  } catch {
    /* diretório ilegível não inventa modelos */
  }
  const models = [...found.values()].sort((a, b) => a.id.localeCompare(b.id));
  return models;
}

export function studioStatus() {
  const binOk = !!BIN && existsSync(BIN);
  const remote = !!SD_URL;
  let models = listStudioModels();
  // No modo HTTP o modelo vive no sd-server; sem arquivos locais, expomos o modelo padrão
  // configurado para a UI não ficar sem opção (o servidor ignora `model` e usa o carregado).
  if (remote && !models.length)
    models = [{ id: DEFAULT_MODEL || "sd-turbo", file: null, configured: true, available: true }];
  const usable = models.filter((m) => m.available);
  return {
    configured: remote ? true : binOk && usable.length > 0,
    engine: remote ? "stable-diffusion.cpp (http)" : "stable-diffusion.cpp",
    transport: remote ? "http" : "spawn",
    bin: BIN ? basename(BIN) : null,
    binOk,
    modelDir: MODEL ? basename(resolve(MODEL, "..")) : null,
    models,
    defaultModel:
      (DEFAULT_MODEL && (usable.find((m) => m.id === DEFAULT_MODEL)?.id || DEFAULT_MODEL)) ||
      usable[0]?.id ||
      (remote ? "sd-turbo" : null),
    limits: {
      minSide: MIN_SIDE,
      maxSide: MAX_SIDE,
      maxPrompt: MAX_PROMPT,
      timeoutMs: TIMEOUT_MS,
    },
  };
}

const modelPath = (id) => {
  const models = listStudioModels();
  const exact = models.find((m) => m.id === id);
  if (exact) return MODEL ? resolve(MODEL, "..", exact.file) : resolve(id);
  return null;
};

const intIn = (value, min, max, code) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new StudioError(400, code);
  return n;
};

const rowToJob = (row) =>
  row
    ? {
        id: row.id,
        provider: row.provider,
        model: row.model,
        prompt: row.prompt,
        negativePrompt: row.negative_prompt,
        width: row.width,
        height: row.height,
        steps: row.steps,
        seed: row.seed,
        status: row.status,
        assetId: row.asset_id || null,
        engine: (() => {
          try {
            return JSON.parse(row.engine_json || "{}");
          } catch {
            return {};
          }
        })(),
        error: row.error || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at || null,
      }
    : null;

export function listStudioJobs(adminId, { limit = 50 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return db
    .prepare(
      `SELECT j.* FROM studio_jobs j JOIN ownership o
       ON o.resource_type='studio_job' AND o.resource_id=j.id AND o.owner_admin_id=?
       ORDER BY j.created_at DESC LIMIT ?`,
    )
    .all(adminId, n)
    .map(rowToJob);
}

export function getStudioJob(adminId, id) {
  const row = db.prepare("SELECT * FROM studio_jobs WHERE id = ?").get(String(id));
  if (!row || ownerOf("studio_job", row.id) !== adminId) return null;
  return rowToJob(row);
}

export function createStudioJob(adminId, input = {}) {
  if (!adminId) throw new StudioError(403, "admin_session_required");
  const status = studioStatus();
  if (!status.configured) throw new StudioError(503, "studio_not_configured");
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt || prompt.length > MAX_PROMPT) throw new StudioError(400, "prompt_invalid");
  const negative = String(input.negativePrompt ?? input.negative_prompt ?? "").trim();
  if (negative.length > MAX_NEGATIVE) throw new StudioError(400, "negative_prompt_invalid");
  const model = String(input.model ?? status.defaultModel ?? "").trim();
  if (!model) throw new StudioError(400, "model_invalid");
  if (SD_URL) {
    if (!/^[A-Za-z0-9._-]{1,80}$/.test(model)) throw new StudioError(400, "model_invalid");
  } else if (!modelPath(model)) {
    throw new StudioError(400, "model_invalid");
  }
  const width = intIn(input.width ?? 512, MIN_SIDE, MAX_SIDE, "width_invalid");
  const height = intIn(input.height ?? 512, MIN_SIDE, MAX_SIDE, "height_invalid");
  if (width % 64 || height % 64) throw new StudioError(400, "dimensions_must_be_multiple_of_64");
  const steps = intIn(input.steps ?? 4, 1, 50, "steps_invalid");
  const seed =
    input.seed === null || input.seed === undefined || input.seed === ""
      ? null
      : intIn(input.seed, 0, 4_294_967_295, "seed_invalid");
  const id = uid();
  const at = now();
  const engine = { bin: basename(BIN), requestedAt: at };
  db.prepare(
    `INSERT INTO studio_jobs(id,owner_admin_id,provider,model,prompt,negative_prompt,width,height,steps,seed,status,engine_json,created_at,updated_at)
     VALUES(?,?,'sd_cpp',?,?,?,?,?,?,?, 'queued', ?,?,?)`,
  ).run(
    id,
    adminId,
    model,
    prompt,
    negative,
    width,
    height,
    steps,
    seed,
    JSON.stringify(engine),
    at,
    at,
  );
  assignNew("studio_job", id, adminId);
  audit("studio.job_created", { admin: adminId, job: id, model, width, height });
  return getStudioJob(adminId, id);
}

const timers = new Map();
const running = new Set();
const queue = [];
let engineCooldownUntil = 0;

export function startStudioJob(adminId, id) {
  if (!adminId || !id || running.has(id) || queue.some((item) => item.id === id)) return false;
  queue.push({ adminId, id });
  drain();
  return true;
}

function drain() {
  if (running.size > 0 || Date.now() < engineCooldownUntil) return; // uma geração por vez: a GPU é compartilhada
  const next = queue.shift();
  if (!next) return;
  running.add(next.id);
  setImmediate(async () => {
    try {
      await runJob(next.adminId, next.id);
    } catch {
      /* status failed já persistido */
    } finally {
      running.delete(next.id);
      drain();
    }
  });
}

const setStatus = (id, status, extra = {}) => {
  const fields = ["status = ?", "updated_at = ?"];
  const values = [status, now()];
  for (const [column, value] of Object.entries(extra)) {
    fields.push(`${column} = ?`);
    values.push(value);
  }
  db.prepare(`UPDATE studio_jobs SET ${fields.join(", ")} WHERE id = ?`).run(...values, id);
};

async function runJob(adminId, id) {
  const row = db.prepare("SELECT * FROM studio_jobs WHERE id = ?").get(id);
  if (!row || row.status !== "queued") return;
  const path = SD_URL ? null : modelPath(row.model);
  if (!SD_URL && (!BIN || !existsSync(BIN) || !path || !existsSync(path))) {
    setStatus(id, "failed", {
      error: "studio_engine_unavailable",
      completed_at: now(),
    });
    return;
  }
  const dir = join(ROOT, id);
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `${id}.png`);
  setStatus(id, "processing");
  const started = Date.now();

  /** Grava o asset e fecha o job — caminho comum a spawn e HTTP. */
  const finishReady = (engine) => {
    if (db.prepare("SELECT status FROM studio_jobs WHERE id = ?").get(id)?.status === "cancelled") {
      setStatus(id, "cancelled", {
        engine_json: JSON.stringify(engine),
        completed_at: now(),
      });
      return;
    }
    if (!existsSync(out) || statSync(out).size === 0) {
      setStatus(id, "failed", {
        error: "engine_failed",
        engine_json: JSON.stringify(engine),
        completed_at: now(),
      });
      audit("studio.job_failed", { admin: adminId, job: id });
      return;
    }
    const bytes = statSync(out).size;
    const sha256 = createHash("sha256").update(readFileSync(out)).digest("hex");
    const assetId = uid();
    const at = now();
    db.prepare(
      `INSERT INTO studio_assets(id,owner_admin_id,job_id,kind,name,path,mime,bytes,width,height,sha256,meta_json,created_at)
       VALUES(?,?,?, 'image', ?,?, 'image/png', ?,?,?,?,?,?)`,
    ).run(
      assetId,
      adminId,
      id,
      `${safeName(row.model) || "image"}-${id}.png`,
      out,
      bytes,
      row.width,
      row.height,
      sha256,
      JSON.stringify({ model: row.model, steps: row.steps, seed: row.seed }),
      at,
    );
    assignNew("studio_asset", assetId, adminId);
    db.prepare(
      "UPDATE studio_jobs SET status='ready', asset_id=?, engine_json=?, completed_at=?, updated_at=? WHERE id=?",
    ).run(assetId, JSON.stringify(engine), at, at, id);
    audit("studio.job_ready", { admin: adminId, job: id, asset: assetId, bytes });
  };

  try {
    if (SD_URL) {
      const r = await fetch(`${SD_URL}/sdapi/v1/txt2img`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          prompt: row.prompt,
          negative_prompt: row.negative_prompt || "",
          width: row.width,
          height: row.height,
          steps: row.steps,
          seed: row.seed === null || row.seed === undefined ? -1 : row.seed,
          cfg_scale: /turbo/i.test(row.model) ? 1.0 : 7.0,
          sampler_name: "Euler a",
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok || !Array.isArray(body.images) || !body.images[0]) {
        setStatus(id, "failed", {
          error: "engine_failed",
          engine_json: JSON.stringify({
            transport: "http",
            status: r.status,
            message: String(body.error || "").slice(0, 300),
          }),
          completed_at: now(),
        });
        audit("studio.job_failed", { admin: adminId, job: id, transport: "http" });
        return;
      }
      writeFileSync(out, Buffer.from(String(body.images[0]), "base64"), { mode: 0o600 });
      finishReady({
        transport: "http",
        model: row.model,
        durationMs: Date.now() - started,
      });
      return;
    }
    const args = [
      "-M",
      "img_gen",
      "-m",
      path,
      "-p",
      row.prompt,
      "-o",
      out,
      "--width",
      String(row.width),
      "--height",
      String(row.height),
      "--steps",
      String(row.steps),
    ];
    if (row.negative_prompt) args.push("-n", row.negative_prompt);
    if (row.seed !== null && row.seed !== undefined) args.push("--seed", String(row.seed));
    const result = await new Promise((resolvePromise) => {
      const child = execFile(
        BIN,
        args,
        { timeout: TIMEOUT_MS, maxBuffer: 2_000_000, cwd: dir },
        (error, stdout, stderr) => {
          timers.delete(id);
          resolvePromise({ error, stdout: String(stdout || ""), stderr: String(stderr || "") });
        },
      );
      timers.set(id, child);
    });
    const engine = {
      transport: "spawn",
      bin: basename(BIN),
      model: row.model,
      durationMs: Date.now() - started,
      exitCode: result.error?.code ?? 0,
      stdout: result.stdout.slice(-4000),
      stderr: result.stderr.slice(-4000),
    };
    if (result.error) {
      setStatus(id, "failed", {
        error: result.error?.killed ? "timeout" : "engine_failed",
        engine_json: JSON.stringify(engine),
        completed_at: now(),
      });
      audit("studio.job_failed", { admin: adminId, job: id, transport: "spawn" });
      return;
    }
    finishReady(engine);
  } catch (e) {
    const portalTimeout = e?.name === "TimeoutError" || e?.name === "AbortError";
    setStatus(id, "failed", {
      error: portalTimeout ? "portal_timeout" : "engine_error",
      engine_json: JSON.stringify({
        message: String(e?.message || "").slice(0, 500),
        portal_timeout: portalTimeout,
        engine_active: portalTimeout,
      }),
      completed_at: now(),
    });
    if (portalTimeout) {
      engineCooldownUntil = Date.now() + ENGINE_COOLDOWN_MS;
      setTimeout(() => {
        engineCooldownUntil = 0;
        drain();
      }, ENGINE_COOLDOWN_MS).unref?.();
    }
  }
}

export function cancelStudioJob(adminId, id) {
  const job = getStudioJob(adminId, id);
  if (!job) return null;
  if (!["queued", "processing"].includes(job.status)) return job;
  const child = timers.get(id);
  if (child) {
    try {
      child.kill("SIGTERM");
    } catch {
      /* processo já saiu */
    }
  }
  setStatus(id, "cancelled", { completed_at: now() });
  audit("studio.job_cancelled", { admin: adminId, job: id });
  return getStudioJob(adminId, id);
}

export function studioAssetFile(adminId, id) {
  const row = db.prepare("SELECT * FROM studio_assets WHERE id = ?").get(String(id));
  if (!row || ownerOf("studio_asset", row.id) !== adminId) return null;
  const path = resolve(row.path);
  const rel = relative(resolve(ROOT), path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || !existsSync(path)) return null;
  return {
    path,
    size: statSync(path).size,
    mime: row.mime || "image/png",
    name: row.name,
  };
}

export function listStudioAssets(adminId, { limit = 60 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 60, 1), 200);
  return db
    .prepare(
      `SELECT a.id,a.job_id AS jobId,a.kind,a.name,a.mime,a.bytes,a.width,a.height,a.sha256,a.meta_json AS metaJson,a.created_at AS createdAt
       FROM studio_assets a JOIN ownership o
       ON o.resource_type='studio_asset' AND o.resource_id=a.id AND o.owner_admin_id=?
       ORDER BY a.created_at DESC LIMIT ?`,
    )
    .all(adminId, n)
    .map((a) => ({
      ...a,
      meta: (() => {
        try {
          return JSON.parse(a.metaJson || "{}");
        } catch {
          return {};
        }
      })(),
      metaJson: undefined,
    }));
}

/** No arranque: nenhum job fica "processing" eternamente; a fila é retomada. */
export function recoverStudioJobs() {
  const changed = db
    .prepare(
      "UPDATE studio_jobs SET status='failed', error='interrupted', completed_at=?, updated_at=? WHERE status='processing'",
    )
    .run(now(), now()).changes;
  for (const row of db
    .prepare(
      `SELECT j.id, j.owner_admin_id AS adminId FROM studio_jobs j
       JOIN admins a ON a.id = j.owner_admin_id
       WHERE j.status='queued' AND a.active = 1`,
    )
    .all()) {
    startStudioJob(row.adminId, row.id);
  }
  return changed;
}
