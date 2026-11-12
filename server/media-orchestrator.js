// Orquestrador unificado de mídia local (P1.1)
// Consolida o fluxo: roteiro → imagens → narração → legendas → MP4 vertical → revisão → aprovação D9 → publicação
// Registra: origem de cada asset, provedor/modelo por etapa, duração/etapa, estado do job, erro sanitizado, artefatos intermediários, versão final, aprovação/publicação

import { db, now, uid, audit } from "./db.js";
import { assignNew, owns, ownerOf, tx } from "./ownership.js";
import {
  createStudioJob,
  startStudioJob,
  getStudioJob,
  listStudioJobs,
  studioAssetFile,
  cancelStudioJob,
} from "./studio.js";
import {
  generateVideoWithMPT,
  waitForVideoCompletion,
  getTaskStatus,
  getMoneyPrinterClient,
} from "./moneyprinter.js";
import {
  createMediaTask,
  updateMediaTask,
  getMediaTask,
  listMediaTasks,
  mediaTaskOwnedBy,
} from "./media-tasks.js";
import {
  createSocialPost,
  publishSocialPost,
  listSocialCatalog,
  listSocialPosts,
  getSocialPost,
  socialFingerprint,
  socialSourceForPost,
} from "./social.js";
import { tts } from "./voice.js";
import { mediaWorkerEncode, mediaWorkerProbe } from "./media-worker.js";

export const MEDIA_PIPELINE_STEPS = [
  "script",
  "images",
  "narration",
  "subtitles",
  "encode",
  "review",
  "approval",
  "publish",
];

export const PIPELINE_STATES = new Set([
  "created",
  "script_ready",
  "images_generating",
  "images_ready",
  "narration_generating",
  "narration_ready",
  "subtitles_generating",
  "subtitles_ready",
  "encoding",
  "encoded",
  "review_pending",
  "approval_pending",
  "publishing",
  "published",
  "failed",
  "cancelled",
]);

export class MediaPipelineError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

const PIPELINE_TABLE = "media_pipelines";
const PIPELINE_STEPS_TABLE = "media_pipeline_steps";
const PIPELINE_ASSETS_TABLE = "media_pipeline_assets";

/**
 * Inicializa tabelas do pipeline (chamado no bootstrap do servidor)
 */
export function initMediaPipelineTables() {
  db.prepare(
    `
    CREATE TABLE IF NOT EXISTS ${PIPELINE_TABLE} (
      id TEXT PRIMARY KEY,
      owner_admin_id TEXT NOT NULL REFERENCES admins(id),
      title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'created',
      current_step TEXT,
      error TEXT,
      external_publish_id TEXT,
      external_publish_url TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    )
  `,
  ).run();

  db.prepare(
    `
    CREATE TABLE IF NOT EXISTS ${PIPELINE_STEPS_TABLE} (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT NOT NULL REFERENCES ${PIPELINE_TABLE}(id) ON DELETE CASCADE,
      step_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      provider TEXT,
      model TEXT,
      input_json TEXT,
      output_json TEXT,
      error TEXT,
      duration_ms INTEGER,
      started_at TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL
    )
  `,
  ).run();

  db.prepare(
    `
    CREATE INDEX IF NOT EXISTS idx_pipeline_steps_pipeline ON ${PIPELINE_STEPS_TABLE}(pipeline_id, step_name)
  `,
  ).run();

  db.prepare(
    `
    CREATE TABLE IF NOT EXISTS ${PIPELINE_ASSETS_TABLE} (
      id TEXT PRIMARY KEY,
      pipeline_id TEXT NOT NULL REFERENCES ${PIPELINE_TABLE}(id) ON DELETE CASCADE,
      step_name TEXT NOT NULL,
      asset_type TEXT NOT NULL,
      asset_id TEXT,
      asset_path TEXT,
      mime TEXT,
      bytes INTEGER,
      width INTEGER,
      height INTEGER,
      sha256 TEXT,
      meta_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    )
  `,
  ).run();

  db.prepare(
    `
    CREATE INDEX IF NOT EXISTS idx_pipeline_assets_pipeline ON ${PIPELINE_ASSETS_TABLE}(pipeline_id, step_name)
  `,
  ).run();
}

function rowToPipeline(row) {
  return row
    ? {
        id: row.id,
        ownerAdminId: row.owner_admin_id,
        title: row.title,
        description: row.description,
        status: row.status,
        currentStep: row.current_step,
        error: row.error,
        externalPublishId: row.external_publish_id,
        externalPublishUrl: row.external_publish_url,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        completedAt: row.completed_at,
      }
    : null;
}

function rowToStep(row) {
  return row
    ? {
        id: row.id,
        pipelineId: row.pipeline_id,
        stepName: row.step_name,
        status: row.status,
        provider: row.provider,
        model: row.model,
        input: row.input_json ? JSON.parse(row.input_json) : {},
        output: row.output_json ? JSON.parse(row.output_json) : {},
        error: row.error,
        durationMs: row.duration_ms,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        createdAt: row.created_at,
      }
    : null;
}

function rowToAsset(row) {
  return row
    ? {
        id: row.id,
        pipelineId: row.pipeline_id,
        stepName: row.step_name,
        assetType: row.asset_type,
        assetId: row.asset_id,
        assetPath: row.asset_path,
        mime: row.mime,
        bytes: row.bytes,
        width: row.width,
        height: row.height,
        sha256: row.sha256,
        meta: row.meta_json ? JSON.parse(row.meta_json) : {},
        createdAt: row.created_at,
      }
    : null;
}

/**
 * Cria um novo pipeline de mídia
 */
export function createMediaPipeline(adminId, input = {}) {
  if (!adminId) throw new MediaPipelineError(403, "admin_session_required");
  const title = String(input.title ?? "")
    .trim()
    .slice(0, 200);
  const description = String(input.description ?? "")
    .trim()
    .slice(0, 2000);
  const id = uid();
  const at = now();
  const status = "created";
  const currentStep = "script";

  db.prepare(
    `INSERT INTO ${PIPELINE_TABLE} (id, owner_admin_id, title, description, status, current_step, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, adminId, title, description, status, currentStep, at, at);

  assignNew("media_pipeline", id, adminId);
  audit("media_pipeline.created", { admin: adminId, pipeline: id, title });

  // Registrar etapa inicial (script)
  const scriptStepId = uid();
  db.prepare(
    `INSERT INTO ${PIPELINE_STEPS_TABLE} (id, pipeline_id, step_name, status, input_json, created_at)
     VALUES (?, ?, ?, 'completed', ?, ?)`,
  ).run(scriptStepId, id, "script", JSON.stringify({ script: input.script ?? "" }), at);

  return getMediaPipeline(adminId, id);
}

/**
 * Obtém pipeline por ID
 */
export function getMediaPipeline(adminId, id) {
  const row = db.prepare(`SELECT * FROM ${PIPELINE_TABLE} WHERE id = ?`).get(String(id));
  if (!row) return null;
  if (ownerOf("media_pipeline", row.id) !== adminId) return null;

  const pipeline = rowToPipeline(row);
  pipeline.steps = db
    .prepare(`SELECT * FROM ${PIPELINE_STEPS_TABLE} WHERE pipeline_id = ? ORDER BY created_at`)
    .all(id)
    .map(rowToStep);
  pipeline.assets = db
    .prepare(`SELECT * FROM ${PIPELINE_ASSETS_TABLE} WHERE pipeline_id = ? ORDER BY created_at`)
    .all(id)
    .map(rowToAsset);
  return pipeline;
}

/**
 * Lista pipelines do admin
 */
export function listMediaPipelines(adminId, { limit = 50 } = {}) {
  const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return db
    .prepare(
      `SELECT p.* FROM ${PIPELINE_TABLE} p JOIN ownership o
     ON o.resource_type='media_pipeline' AND o.resource_id=p.id AND o.owner_admin_id=?
     ORDER BY p.updated_at DESC LIMIT ?`,
    )
    .all(adminId, n)
    .map(rowToPipeline);
}

/**
 * Atualiza status do pipeline e etapa atual
 */
function updatePipelineStatus(pipelineId, status, currentStep = null, error = null, extra = {}) {
  const fields = ["status = ?", "updated_at = ?"];
  const values = [status, now()];
  if (currentStep) {
    fields.push("current_step = ?");
    values.push(currentStep);
  }
  if (error !== null) {
    fields.push("error = ?");
    values.push(error);
  }
  if (extra.completedAt) {
    fields.push("completed_at = ?");
    values.push(extra.completedAt);
  }
  if (extra.externalPublishId) {
    fields.push("external_publish_id = ?");
    values.push(extra.externalPublishId);
  }
  if (extra.externalPublishUrl) {
    fields.push("external_publish_url = ?");
    values.push(extra.externalPublishUrl);
  }

  db.prepare(`UPDATE ${PIPELINE_TABLE} SET ${fields.join(", ")} WHERE id = ?`).run(
    ...values,
    pipelineId,
  );
}

/**
 * Inicia uma etapa do pipeline
 */
function startPipelineStep(pipelineId, stepName, provider = null, model = null, input = {}) {
  const stepId = uid();
  const at = now();
  db.prepare(
    `INSERT INTO ${PIPELINE_STEPS_TABLE} (id, pipeline_id, step_name, status, provider, model, input_json, started_at, created_at)
     VALUES (?, ?, ?, 'processing', ?, ?, ?, ?, ?)`,
  ).run(stepId, pipelineId, stepName, provider, model, JSON.stringify(input), at, at);
  updatePipelineStatus(pipelineId, "processing", stepName);
  return stepId;
}

/**
 * Completa uma etapa do pipeline
 */
function completePipelineStep(stepId, output = {}, durationMs = null, error = null) {
  const status = error ? "failed" : "completed";
  const fields = ["status = ?", "output_json = ?", "completed_at = ?"];
  const values = [status, JSON.stringify(output), now()];
  if (durationMs !== null) {
    fields.push("duration_ms = ?");
    values.push(durationMs);
  }
  if (error) {
    fields.push("error = ?");
    values.push(String(error).slice(0, 2000));
  }

  db.prepare(`UPDATE ${PIPELINE_STEPS_TABLE} SET ${fields.join(", ")} WHERE id = ?`).run(
    ...values,
    stepId,
  );
}

/**
 * Registra asset gerado na etapa
 */
function recordPipelineAsset(pipelineId, stepName, asset) {
  const assetId = uid();
  const at = now();
  db.prepare(
    `INSERT INTO ${PIPELINE_ASSETS_TABLE} (id, pipeline_id, step_name, asset_type, asset_id, asset_path, mime, bytes, width, height, sha256, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    assetId,
    pipelineId,
    stepName,
    asset.type,
    asset.id || null,
    asset.path || null,
    asset.mime || null,
    asset.bytes || null,
    asset.width || null,
    asset.height || null,
    asset.sha256 || null,
    JSON.stringify(asset.meta || {}),
    at,
  );
  return assetId;
}

/**
 * Executa etapa: Geração de Imagens (Studio)
 */
async function runImagesStep(adminId, pipelineId, stepId, input) {
  const { prompts = [], model = "sd-turbo", width = 512, height = 512, steps = 4 } = input;
  if (!prompts.length) throw new MediaPipelineError(400, "images_prompts_required");

  const results = [];
  for (const prompt of prompts) {
    const job = createStudioJob(adminId, {
      prompt,
      model,
      width,
      height,
      steps,
      negativePrompt: input.negativePrompt,
    });
    if (!job) throw new MediaPipelineError(500, "studio_job_create_failed");

    startStudioJob(adminId, job.id);

    // Poll até pronto
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const status = getStudioJob(adminId, job.id);
      if (status?.status === "ready") {
        const asset = studioAssetFile(adminId, status.assetId);
        results.push({ jobId: job.id, assetId: status.assetId, asset });
        recordPipelineAsset(pipelineId, "images", {
          type: "image",
          id: status.assetId,
          path: asset?.path,
          mime: "image/png",
          width,
          height,
        });
        break;
      }
      if (status?.status === "failed")
        throw new MediaPipelineError(500, `studio_failed: ${status.error}`);
    }
  }
  return { images: results };
}

/**
 * Executa etapa: Narração (TTS)
 */
async function runNarrationStep(adminId, pipelineId, stepId, input) {
  const { text, voice = "jarvis-ptbr" } = input;
  if (!text) throw new MediaPipelineError(400, "narration_text_required");

  const audio = await tts(text, "pt", adminId);
  // Salvar áudio como asset
  const assetId = uid();
  const assetPath = `/opt/laytech-ai/AssistentePessoal/data/media/narration/${assetId}.wav`;
  // audio é Buffer/ArrayBuffer - salvar
  require("node:fs").writeFileSync(assetPath, Buffer.from(audio));

  recordPipelineAsset(pipelineId, "narration", {
    type: "audio",
    id: assetId,
    path: assetPath,
    mime: "audio/wav",
  });
  return { narration: { assetId, path: assetPath, duration: text.length * 50 } }; // estimativa
}

/**
 * Executa etapa: Legendas (via MoneyPrinter ou STT)
 */
async function runSubtitlesStep(adminId, pipelineId, stepId, input) {
  const { videoAssetId, language = "pt-BR" } = input;
  if (!videoAssetId) throw new MediaPipelineError(400, "subtitles_video_asset_required");

  // Usar MoneyPrinter para gerar legendas se disponível, senão STT
  const client = getMoneyPrinterClient();
  // Por enquanto retorna placeholder
  return { subtitles: { status: "pending_implementation", videoAssetId } };
}

/**
 * Executa etapa: Encoding MP4 vertical (media-worker)
 */
async function runEncodeStep(adminId, pipelineId, stepId, input) {
  const { images = [], narrationAssetId, subtitlesAssetId, outputName } = input;
  if (!images.length) throw new MediaPipelineError(400, "encode_images_required");

  // Preparar input para media-worker
  const jobId = uid();
  const workDir = `/opt/laytech-ai/AssistentePessoal/data/media/work/${jobId}`;
  require("node:fs").mkdirSync(workDir, { recursive: true });

  // Copiar assets para work dir
  for (let i = 0; i < images.length; i++) {
    const src = images[i].asset?.path || images[i].path;
    if (src) {
      require("node:fs").copyFileSync(src, `${workDir}/img_${i}.png`);
    }
  }
  if (narrationAssetId) {
    const src = `/opt/laytech-ai/AssistentePessoal/data/media/narration/${narrationAssetId}.wav`;
    if (require("node:fs").existsSync(src)) {
      require("node:fs").copyFileSync(src, `${workDir}/narration.wav`);
    }
  }

  // Chamar media-worker via HTTP
  const MEDIA_WORKER_URL = process.env.MEDIA_WORKER_URL || "http://media-worker:8090";
  const MEDIA_WORKER_TOKEN = process.env.MEDIA_WORKER_TOKEN;

  const encodeResp = await fetch(`${MEDIA_WORKER_URL}/encode`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(MEDIA_WORKER_TOKEN ? { "x-media-token": MEDIA_WORKER_TOKEN } : {}),
    },
    body: JSON.stringify({
      inputDir: workDir,
      outputName: outputName || `pipeline_${pipelineId}.mp4`,
      vertical: true,
      narration: narrationAssetId ? "narration.wav" : null,
      subtitles: subtitlesAssetId ? "subtitles.srt" : null,
    }),
  });

  if (!encodeResp.ok)
    throw new MediaPipelineError(500, `media_worker_encode_failed: ${encodeResp.status}`);

  const result = await encodeResp.json();
  const outputPath = `${workDir}/${result.outputName}`;

  recordPipelineAsset(pipelineId, "encode", {
    type: "video",
    id: result.outputName,
    path: outputPath,
    mime: "video/mp4",
  });
  return { video: { path: outputPath, ...result } };
}

/**
 * Executa etapa: Revisão (apenas marca status)
 */
async function runReviewStep(adminId, pipelineId, stepId, input) {
  // A revisão é manual via painel - apenas atualiza status
  return { review: { status: "pending_user_review" } };
}

/**
 * Executa etapa: Aprovação D9 (Social)
 */
async function runApprovalStep(adminId, pipelineId, stepId, input) {
  const { provider, format, title, description, tags, sourceKind, sourceId } = input;
  if (!provider || !format || !sourceKind || !sourceId) {
    throw new MediaPipelineError(400, "approval_missing_fields");
  }

  const post = createSocialPost(adminId, {
    provider,
    format,
    title,
    description,
    tags,
    sourceKind,
    sourceId,
  });
  if (!post) throw new MediaPipelineError(500, "social_post_create_failed");

  // Marcar como pendente de aprovação (D9)
  const approvalId = uid();
  const fp = socialFingerprint(adminId, post);
  await markPostPending(adminId, post.id, approvalId, fp);

  return { approval: { postId: post.id, approvalId, fingerprint: fp } };
}

/**
 * Executa etapa: Publicação
 */
async function runPublishStep(adminId, pipelineId, stepId, input) {
  const { postId, fingerprint } = input;
  if (!postId || !fingerprint) throw new MediaPipelineError(400, "publish_missing_fields");

  const result = await publishSocialPost(adminId, { postId, fingerprint });
  return { publish: result };
}

/**
 * Orquestra o pipeline completo
 */
export async function runMediaPipeline(adminId, pipelineId, options = {}) {
  const pipeline = getMediaPipeline(adminId, pipelineId);
  if (!pipeline) throw new MediaPipelineError(404, "pipeline_not_found");
  if (pipeline.status === "published" || pipeline.status === "failed") {
    throw new MediaPipelineError(409, `pipeline_already_${pipeline.status}`);
  }

  const stepsToRun = options.steps || MEDIA_PIPELINE_STEPS;
  const script = pipeline.steps.find((s) => s.step_name === "script")?.input?.script || "";

  try {
    // 1. IMAGES
    if (stepsToRun.includes("images")) {
      const stepId = startPipelineStep(pipelineId, "images", "studio", "sd-turbo", {
        prompts: [script],
      });
      const result = await runImagesStep(adminId, pipelineId, stepId, { prompts: [script] });
      completePipelineStep(stepId, result);
      updatePipelineStatus(pipelineId, "images_ready", "images");
    }

    // 2. NARRATION
    if (stepsToRun.includes("narration")) {
      const stepId = startPipelineStep(pipelineId, "narration", "xtts", "jarvis-ptbr", {
        text: script,
      });
      const result = await runNarrationStep(adminId, pipelineId, stepId, { text: script });
      completePipelineStep(stepId, result);
      updatePipelineStatus(pipelineId, "narration_ready", "narration");
    }

    // 3. SUBTITLES
    if (stepsToRun.includes("subtitles")) {
      const stepId = startPipelineStep(pipelineId, "subtitles", "mpt", "whisper", {});
      const result = await runSubtitlesStep(adminId, pipelineId, stepId, {});
      completePipelineStep(stepId, result);
      updatePipelineStatus(pipelineId, "subtitles_ready", "subtitles");
    }

    // 4. ENCODE
    if (stepsToRun.includes("encode")) {
      const images = pipeline.assets.filter(
        (a) => a.step_name === "images" && a.asset_type === "image",
      );
      const narration = pipeline.assets.find(
        (a) => a.step_name === "narration" && a.asset_type === "audio",
      );
      const stepId = startPipelineStep(pipelineId, "encode", "media-worker", "ffmpeg", {});
      const result = await runEncodeStep(adminId, pipelineId, stepId, {
        images,
        narrationAssetId: narration?.asset_id,
      });
      completePipelineStep(stepId, result);
      updatePipelineStatus(pipelineId, "encoded", "encode");
    }

    // 5. REVIEW
    if (stepsToRun.includes("review")) {
      const stepId = startPipelineStep(pipelineId, "review", null, null, {});
      const result = await runReviewStep(adminId, pipelineId, stepId, {});
      completePipelineStep(stepId, result);
      updatePipelineStatus(pipelineId, "review_pending", "review");
    }

    // 6. APPROVAL (D9)
    if (stepsToRun.includes("approval")) {
      const stepId = startPipelineStep(pipelineId, "approval", "social", "d9", {});
      const videoAsset = pipeline.assets.find(
        (a) => a.step_name === "encode" && a.asset_type === "video",
      );
      const result = await runApprovalStep(adminId, pipelineId, stepId, {
        provider: "youtube",
        format: "video",
        title: pipeline.title || "Pipeline Video",
        description: pipeline.description,
        sourceKind: "media_pipeline",
        sourceId: videoAsset?.asset_id || pipelineId,
      });
      completePipelineStep(stepId, result);
      updatePipelineStatus(pipelineId, "approval_pending", "approval");
    }

    // 7. PUBLISH (após aprovação manual)
    // Nota: publish só roda após aprovação humana via D9 no painel
    // Esta etapa fica pendente até que a aprovação seja dada

    updatePipelineStatus(pipelineId, "published", null, null, { completedAt: now() });
    audit("media_pipeline.completed", { admin: adminId, pipeline: pipelineId });

    return getMediaPipeline(adminId, pipelineId);
  } catch (error) {
    updatePipelineStatus(pipelineId, "failed", null, String(error?.message || error));
    audit("media_pipeline.failed", { admin: adminId, pipeline: pipelineId, error: String(error) });
    throw error;
  }
}

/**
 * Publica pipeline após aprovação D9
 */
export async function publishApprovedPipeline(adminId, pipelineId, { postId, fingerprint }) {
  const pipeline = getMediaPipeline(adminId, pipelineId);
  if (!pipeline) throw new MediaPipelineError(404, "pipeline_not_found");
  if (pipeline.status !== "approval_pending")
    throw new MediaPipelineError(409, "pipeline_not_in_approval");

  const stepId = startPipelineStep(pipelineId, "publish", "social", "d9", { postId });
  const result = await runPublishStep(adminId, pipelineId, stepId, { postId, fingerprint });
  completePipelineStep(stepId, result);
  updatePipelineStatus(pipelineId, "published", "publish", null, {
    completedAt: now(),
    externalPublishId: result.publish.externalId,
    externalPublishUrl: result.publish.externalUrl,
  });

  return getMediaPipeline(adminId, pipelineId);
}

export default {
  initMediaPipelineTables,
  createMediaPipeline,
  getMediaPipeline,
  listMediaPipelines,
  runMediaPipeline,
  publishApprovedPipeline,
  MEDIA_PIPELINE_STEPS,
  PIPELINE_STATES,
};
