// Ledger durável de tarefas/artefatos de mídia. O dono canônico vive em `ownership`
// (resource_type='media_task'); `media_tasks` guarda apenas metadados e caminhos.
import { db, now, uid, audit } from "./db.js";
import { assignNew, owns, ownerOf, tx } from "./ownership.js";

export const MEDIA_PROVIDERS = ["moneyprinter"];
const EXTERNAL_ID = /^[A-Za-z0-9._-]{1,128}$/;
const MEDIA_STATES = new Set([
  "submitted",
  "pending",
  "processing",
  "completed",
  "failed",
  "cancelled",
  "unknown",
]);

export class MediaTaskError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    Object.assign(this, extra);
  }
}

const parseJson = (raw, fallback) => {
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};
const cleanVideos = (videos) =>
  Array.isArray(videos)
    ? videos.filter((v) => typeof v === "string" && v.length > 0 && v.length <= 2048).slice(0, 20)
    : [];
const cleanParams = (params) => {
  if (!params || typeof params !== "object" || Array.isArray(params)) return {};
  if (JSON.stringify(params).length > 65_536) {
    throw new MediaTaskError(413, "params_too_large");
  }
  return params;
};

const rowToTask = (row) =>
  row
    ? {
        id: row.id,
        provider: row.provider,
        externalId: row.external_id,
        ownerAdminId: row.owner_admin_id,
        state: row.state,
        progress: Number(row.progress) || 0,
        videos: parseJson(row.videos_json, []),
        params: parseJson(row.params_json, {}),
        error: row.error || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    : null;

const validate = ({ adminId, externalId, provider = "moneyprinter" }) => {
  if (!adminId) throw new MediaTaskError(403, "admin_session_required");
  if (!EXTERNAL_ID.test(String(externalId || ""))) throw new MediaTaskError(400, "invalid_task_id");
  if (!MEDIA_PROVIDERS.includes(provider)) throw new MediaTaskError(400, "invalid_provider");
};

export const getMediaTaskByExternalId = (externalId, provider = "moneyprinter") =>
  rowToTask(
    db
      .prepare("SELECT * FROM media_tasks WHERE provider = ? AND external_id = ?")
      .get(provider, String(externalId)),
  );

export function getMediaTask(adminId, id) {
  const row = db.prepare("SELECT * FROM media_tasks WHERE id = ?").get(String(id));
  if (!row) return null;
  if (ownerOf("media_task", row.id) !== adminId) return null;
  return rowToTask(row);
}

export function listMediaTasks(adminId) {
  if (!adminId) return [];
  return db
    .prepare(
      `SELECT m.* FROM media_tasks m
       JOIN ownership o ON o.resource_type = 'media_task' AND o.resource_id = m.id
       WHERE o.owner_admin_id = ?
       ORDER BY m.updated_at DESC`,
    )
    .all(adminId)
    .map(rowToTask);
}

function writeRow(row, patch, adminId, provider) {
  if (!owns(adminId, "media_task", row.id)) {
    // Compatibilidade: registro criado antes da consolidação ainda tem dono explícito na linha.
    if (row.owner_admin_id !== adminId) throw new MediaTaskError(409, "task_id_conflict");
    try {
      assignNew("media_task", row.id, adminId);
    } catch {
      /* outra execução pode ter criado a linha de ownership */
    }
  }
  const state = String(patch.state || row.state || "unknown").toLowerCase();
  const next = {
    state: MEDIA_STATES.has(state) ? state : "unknown",
    progress: Math.max(0, Math.min(100, Number(patch.progress ?? row.progress) || 0)),
    videos: cleanVideos(patch.videos ?? parseJson(row.videos_json, [])),
    params: cleanParams(patch.params ?? parseJson(row.params_json, {})),
    error:
      patch.error === undefined
        ? row.error
        : patch.error === null
          ? null
          : String(patch.error).slice(0, 2000),
    updatedAt: now(),
  };
  db.prepare(
    `UPDATE media_tasks
       SET state = ?, progress = ?, videos_json = ?, params_json = ?, error = ?, updated_at = ?
     WHERE provider = ? AND external_id = ?`,
  ).run(
    next.state,
    next.progress,
    JSON.stringify(next.videos),
    JSON.stringify(next.params),
    next.error,
    next.updatedAt,
    provider,
    row.external_id,
  );
  if (next.state !== row.state)
    audit("media_task.state", {
      id: row.id,
      provider,
      externalId: row.external_id,
      from: row.state,
      to: next.state,
      adminId,
    });
  return getMediaTaskByExternalId(row.external_id, provider);
}

export function createMediaTask({
  adminId,
  externalId,
  provider = "moneyprinter",
  state = "submitted",
  progress = 0,
  videos = [],
  params = {},
  error = null,
} = {}) {
  validate({ adminId, externalId, provider });
  return tx(() => {
    const existing = getMediaTaskByExternalId(externalId, provider);
    if (existing) {
      if (existing.ownerAdminId !== adminId) throw new MediaTaskError(409, "task_id_conflict");
      const row = db
        .prepare("SELECT * FROM media_tasks WHERE provider = ? AND external_id = ?")
        .get(provider, String(externalId));
      return writeRow(row, { state, progress, videos, params, error }, adminId, provider);
    }
    const id = uid();
    const at = now();
    db.prepare(
      `INSERT INTO media_tasks
        (id, provider, external_id, owner_admin_id, state, progress, videos_json, params_json, error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      provider,
      String(externalId),
      adminId,
      MEDIA_STATES.has(String(state).toLowerCase()) ? String(state).toLowerCase() : "unknown",
      Math.max(0, Math.min(100, Number(progress) || 0)),
      JSON.stringify(cleanVideos(videos)),
      JSON.stringify(cleanParams(params)),
      error ? String(error).slice(0, 2000) : null,
      at,
      at,
    );
    assignNew("media_task", id, adminId);
    audit("media_task.created", { id, provider, externalId, adminId });
    return getMediaTaskByExternalId(externalId, provider);
  });
}

export function updateMediaTask(externalId, adminId, patch = {}, provider = "moneyprinter") {
  validate({ adminId, externalId, provider });
  const row = db
    .prepare("SELECT * FROM media_tasks WHERE provider = ? AND external_id = ?")
    .get(provider, String(externalId));
  if (!row) throw new MediaTaskError(404, "not_found");
  if (row.owner_admin_id !== adminId) throw new MediaTaskError(409, "task_id_conflict");
  return writeRow(row, patch, adminId, provider);
}

/** Cria ou atualiza sem permitir que um ID externo migre de dono. */
export function upsertMediaTask({ adminId, externalId, provider = "moneyprinter", patch = {} }) {
  const existing = getMediaTaskByExternalId(externalId, provider);
  if (!existing) {
    return createMediaTask({
      adminId,
      externalId,
      provider,
      state: patch.state || "submitted",
      progress: patch.progress || 0,
      videos: patch.videos || [],
      params: patch.params || {},
      error: patch.error ?? null,
    });
  }
  if (existing.ownerAdminId !== adminId) throw new MediaTaskError(409, "task_id_conflict");
  return updateMediaTask(externalId, adminId, patch, provider);
}

export function mediaTaskOwnedBy(adminId, externalId, provider = "moneyprinter") {
  if (!adminId) return false;
  const task = getMediaTaskByExternalId(externalId, provider);
  if (!task) return false;
  if (owns(adminId, "media_task", task.id)) return true;
  if (task.ownerAdminId !== adminId) return false;
  // Reidrata ownership para registros legados com dono explícito na linha.
  try {
    assignNew("media_task", task.id, adminId);
  } catch {
    /* concorrência: a checagem seguinte decide */
  }
  return owns(adminId, "media_task", task.id);
}
