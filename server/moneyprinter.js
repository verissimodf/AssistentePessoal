import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { DATA_DIR, db, now, uid, audit } from "./db.js";
import { assignNew, owns } from "./ownership.js";

export const MONEY_STORAGE_DIR = join(DATA_DIR, "storage", "moneyprinter");
try {
  mkdirSync(MONEY_STORAGE_DIR, { recursive: true });
} catch {}

// MoneyPrinterTurbo API Client for JARVIS
// Integração nativa com MoneyPrinterTurbo API oficial (v1.3.10)
// API Spec: https://github.com/harry0703/MoneyPrinterTurbo/blob/main/app/controllers/v1/video.py
// Schema: https://github.com/harry0703/MoneyPrinterTurbo/blob/main/app/models/schema.py
// Prefixo real: /api/v1 · Health: GET /ping

const MPT_BASE_URL = process.env.MPT_API_URL || "http://moneyprinter-turbo:8080";
const MPT_API_TIMEOUT = parseInt(process.env.MPT_API_TIMEOUT || "300000", 10); // 5 min default

/**
 * Store de ownership em memória (task_id -> adminId)
 * Para persistência, poderia usar db.prepare("INSERT INTO moneyprinter_tasks ...")
 * Por simplicidade usa in-memory com fallback para persistência futura
 */
const taskOwnership = new Map(); // task_id -> { adminId, createdAt, taskId }

/**
 * Registrar ownership de uma task
 */
export function registerTaskOwnership(taskId, adminId) {
  if (taskId && adminId) {
    taskOwnership.set(taskId, {
      adminId,
      createdAt: Date.now(),
      taskId,
    });
    // Persistir no banco se necessário (opcional)
    // db.prepare("INSERT OR REPLACE INTO moneyprinter_tasks (task_id, admin_id, created_at) VALUES (?, ?, ?)")
    //   .run(taskId, adminId, Date.now());
  }
}

/**
 * Verificar ownership de uma task
 */
export function verifyTaskOwnership(taskId, adminId) {
  const record = taskOwnership.get(taskId);
  if (!record || !adminId) return false;
  return record.adminId === adminId;
}

/**
 * Obter ownership info
 */
export function getTaskOwnership(taskId) {
  return taskOwnership.get(taskId);
}

/**
 * Cliente HTTP para MoneyPrinterTurbo API v1
 */
// Prefixo real da API do MoneyPrinterTurbo (app/controllers/v1/base.py).
const MPT_API_PREFIX = "/api/v1";
const positiveNumber = (value, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : fallback;
};
export const MPT_FILE_TIMEOUT = positiveNumber(process.env.MPT_FILE_TIMEOUT, 120_000);
export const MPT_MAX_BYTES = positiveNumber(process.env.MPT_MAX_BYTES, 200 * 1024 * 1024);
const MPT_TASK_ID = /^[A-Za-z0-9._-]{1,128}$/;
const MPT_FILE_PART = "([A-Za-z0-9._-]{1,128})";
const MPT_ALLOWED_HOSTS = new Set(
  String(process.env.MPT_ALLOWED_HOSTS || "moneyprinter-turbo,mpt")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean),
);

// Campos escalares/lista seguros do TaskVideoRequest. Campos de arquivo/URL
// (video_materials, custom_audio_file, bgm_file) são deliberadamente excluídos:
// o MPT os baixaria, virando SSRF a partir do container do renderizador.
const ALLOWED_CUSTOM_PARAMS = new Set([
  "video_terms",
  "video_aspect",
  "video_source",
  "video_concat_mode",
  "video_transition_mode",
  "video_clip_duration",
  "video_clip_speed",
  "match_materials_to_script",
  "voice_volume",
  "voice_rate",
  "bgm_type",
  "bgm_volume",
  "video_music_prompt",
  "subtitle_enabled",
  "subtitle_position",
  "subtitle_display_mode",
  "subtitle_animation",
  "custom_position",
  "font_name",
  "text_fore_color",
  "text_background_color",
  "rounded_subtitle_background",
  "font_size",
  "stroke_color",
  "stroke_width",
  "n_threads",
  "paragraph_number",
  "video_script_prompt",
  "custom_system_prompt",
]);

export function sanitizeVideoCustomParams(params) {
  if (!params || typeof params !== "object" || Array.isArray(params)) return {};
  const out = {};
  for (const [key, value] of Object.entries(params)) {
    if (!ALLOWED_CUSTOM_PARAMS.has(key)) continue;
    if (value === null) continue;
    if (["string", "number", "boolean"].includes(typeof value)) {
      out[key] = typeof value === "string" ? value.slice(0, 2000) : value;
    } else if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
      out[key] = value.slice(0, 20).map((v) => v.slice(0, 200));
    }
  }
  return out;
}

/**
 * Resolve o caminho de um arquivo do MPT para uma URL na origem configurada.
 * Fecha o proxy contra SSRF: nunca aceita URL absoluta, path de outra task,
 * traversal/codificação, origem diferente ou base com caminho.
 */
export function resolveMoneyPrinterFileUrl(
  filePath,
  { taskId, baseUrl = "", kind = "download" } = {},
) {
  const id = String(taskId || "");
  if (!MPT_TASK_ID.test(id)) throw new Error("invalid task id");
  if (kind !== "download" && kind !== "stream") throw new Error("invalid kind");

  const raw = String(filePath || "");
  if (!raw || raw.length > 2048 || /[\0-\x1f\\]/.test(raw) || raw.includes("..")) {
    throw new Error("invalid file path");
  }
  if (/%2e|%2f|%5c|%25/i.test(raw)) throw new Error("encoded path not allowed");

  const clean = raw.replace(/^\/+/, "");
  const asTaskFile = new RegExp(`^tasks/${id}/${MPT_FILE_PART}$`).exec(clean);
  const asDirectFile = new RegExp(`^${id}/${MPT_FILE_PART}$`).exec(clean);
  if (!asTaskFile && !asDirectFile) throw new Error("file does not belong to task");

  const base = (() => {
    try {
      return new URL(String(baseUrl || MPT_BASE_URL));
    } catch {
      throw new Error("invalid base url");
    }
  })();
  if (!/^https?:$/.test(base.protocol) || base.username || base.password) {
    throw new Error("invalid base url");
  }
  if (base.pathname !== "/" && base.pathname !== "") throw new Error("base url must be an origin");
  if (!MPT_ALLOWED_HOSTS.has(base.hostname.toLowerCase())) {
    throw new Error("base host not allowed");
  }

  const path = asTaskFile ? `/${clean}` : `${MPT_API_PREFIX}/${kind}/${clean}`;
  return `${base.origin}${path}`;
}

/**
 * Busca o arquivo final no MPT (para o proxy autenticado do JARVIS).
 * Só encaminha Range e x-api-key para a origem interna aprovada; redirecionamentos
 * são recusados e o tipo/tamanho são limitados.
 */
export async function fetchMoneyPrinterFile(
  filePath,
  { range = "", baseUrl = "", taskId = "", kind = "download", signal } = {},
) {
  const url = resolveMoneyPrinterFileUrl(filePath, { taskId, baseUrl, kind });
  const headers = {};
  if (range) headers.Range = String(range);
  if (process.env.MPT_API_KEY) headers["x-api-key"] = process.env.MPT_API_KEY;

  // O timeout cobre também a leitura do corpo; o sinal do caller (res.close) aborta o stream.
  const timeout = AbortSignal.timeout(MPT_FILE_TIMEOUT);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const response = await fetch(url, {
    headers,
    redirect: "manual",
    signal: combined,
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("redirect not allowed");
  }
  const length = Number(response.headers?.get?.("content-length"));
  if (Number.isFinite(length) && length > MPT_MAX_BYTES) {
    throw new Error("file too large");
  }
  const type = String(response.headers?.get?.("content-type") || "");
  if (type && !/^(video\/|audio\/|application\/octet-stream)/i.test(type)) {
    throw new Error("unsupported media type");
  }
  return response;
}

export class MoneyPrinterClient {
  constructor(baseUrl = MPT_BASE_URL) {
    // root sem barra final: usado para /ping e para os links de download/stream
    this.root = baseUrl.replace(/\/+$/, "");
    this.baseUrl = this.root + MPT_API_PREFIX;
  }

  async request(endpoint, options = {}) {
    const url = endpoint.startsWith("http") ? endpoint : `${this.baseUrl}${endpoint}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), MPT_API_TIMEOUT);

    try {
      const response = await fetch(url, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          // Opcional: o MPT só exige o header quando app.api_key está definido no config.toml.
          // Sem MPT_API_KEY o comportamento local (sem autenticação) permanece idêntico.
          ...(process.env.MPT_API_KEY ? { "x-api-key": process.env.MPT_API_KEY } : {}),
          ...options.headers,
        },
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`MPT API ${response.status}: ${errorText}`);
      }

      return await response.json();
    } catch (error) {
      clearTimeout(timeoutId);
      if (error.name === "AbortError") {
        throw new Error(`MPT API timeout after ${MPT_API_TIMEOUT}ms`);
      }
      throw error;
    }
  }

  /**
   * Verificar saúde do serviço.
   * O MPT 1.3.10 expõe GET /ping na raiz (responde "pong"), não /health.
   */
  async health() {
    return this.request(`${this.root}/ping`);
  }

  /**
   * Respostas da API vêm em {status, message, data}; os consumidores do
   * JARVIS esperam o objeto interno (task.state, task.progress, task.videos).
   */
  static unwrap(response) {
    return response?.data ?? response;
  }

  /**
   * Gerar vídeo (POST /api/v1/videos)
   * Retorna task_id imediatamente - usar getTaskStatus para acompanhar
   */
  async generateVideo(params) {
    return MoneyPrinterClient.unwrap(
      await this.request("/videos", {
        method: "POST",
        body: JSON.stringify(params),
      }),
    );
  }

  /**
   * Verificar status de uma task (GET /api/v1/tasks/{task_id})
   * Retorna: task_id, state, progress, videos[], failed_stage, error
   * state: -1=failed, 1=completed, 4=processing (app/models/const.py)
   */
  async getTaskStatus(taskId) {
    return MoneyPrinterClient.unwrap(await this.request(`/tasks/${taskId}`));
  }

  /**
   * Listar tasks (GET /api/v1/tasks)
   */
  async listTasks(page = 1, pageSize = 20) {
    return MoneyPrinterClient.unwrap(
      await this.request(`/tasks?page=${page}&page_size=${pageSize}`),
    );
  }

  /**
   * Deletar task (DELETE /api/v1/tasks/{task_id})
   */
  async deleteTask(taskId) {
    return this.request(`/tasks/${taskId}`, { method: "DELETE" });
  }

  /**
   * Converte o valor devolvido em task.videos[] para uma URL utilizável.
   * A API devolve caminhos como "/tasks/<task_id>/final-1.mp4" (servidos
   * pelo mount estático /tasks) ou URLs absolutas quando há endpoint público.
   */
  _toPublicUrl(filePath, kind, endpoint) {
    if (/^https?:\/\//i.test(filePath)) return filePath;
    const base = (endpoint || this.root).replace(/\/+$/, "");
    const clean = String(filePath).replace(/^\/+/, "");
    // caminho já publicado pelo mount estático (/tasks/...)
    if (clean.startsWith("tasks/")) return `${base}/${clean}`;
    // caminho relativo ao diretório da task (formato dos endpoints da API)
    const rel = clean.replace(/^tasks\//, "");
    return `${base}${MPT_API_PREFIX}/${kind}/${rel}`;
  }

  /**
   * Obter URL de download do vídeo (GET /api/v1/download/{file_path})
   * Requer autenticação - JARVIS proxy valida ownership antes
   */
  async getDownloadUrl(filePath, endpoint = "") {
    return this._toPublicUrl(filePath, "download", endpoint);
  }

  /**
   * Obter URL de stream/preview (GET /api/v1/stream/{file_path})
   * Suporta Range requests para seek no vídeo
   */
  async getStreamUrl(filePath, endpoint = "") {
    return this._toPublicUrl(filePath, "stream", endpoint);
  }

  /**
   * Aguardar conclusão do vídeo com polling
   */
  async waitForVideoCompletion(taskId, options = {}) {
    const { pollInterval = 10000, maxAttempts = 180, onProgress } = options;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const task = await this.getTaskStatus(taskId);

      if (onProgress) {
        onProgress(task, attempt + 1);
      }

      // state: 1 = completed, -1 = failed (app/models/const.py)
      if (task.state === 1) {
        return {
          success: true,
          task,
          videos: task.videos || [],
        };
      }

      if (task.state === -1) {
        return {
          success: false,
          task,
          error: task.error || task.failed_stage,
        };
      }

      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    return {
      success: false,
      error: "Timeout aguardando conclusão do vídeo",
    };
  }

  /**
   * Gerar múltiplos vídeos em lote
   */
  async generateVideoBatch({ principal, topics, commonParams = {}, concurrency = 2 }) {
    const results = [];
    const list = Array.isArray(topics) ? topics.filter((topic) => String(topic || "").trim()) : [];
    const limit = Math.max(1, Number(concurrency) || 1);

    for (let i = 0; i < list.length; i += limit) {
      const batch = list.slice(i, i + limit);
      const batchPromises = batch.map(async (topic) => {
        try {
          // A API só aceita o contrato TaskVideoRequest — nunca enviar campos internos
          // (principal/topic) no corpo: o Pydantic os ignora ou rejeita o pedido.
          const params = this.buildVideoPayload({ topic, ...commonParams });
          const result = await this.generateVideo(params);
          if (principal?.adminId && result?.task_id) {
            registerTaskOwnership(result.task_id, principal.adminId);
          }
          return { success: true, topic, ...result };
        } catch (error) {
          return { success: false, topic, error: error.message };
        }
      });

      const batchResults = await Promise.all(batchPromises);
      results.push(...batchResults);
    }

    return results;
  }

  /**
   * Construir payload oficial TaskVideoRequest a partir de parâmetros JARVIS
   */
  buildVideoPayload({
    topic,
    script,
    aspectRatio = "portrait",
    language = "pt-BR",
    voiceProvider = "edge_tts",
    voiceName = "",
    // Sem fonte explícita, o campo é OMITIDO e a API aplica o próprio padrão. Não
    // fixar "pexels" aqui: numa instalação só com chave Pixabay isso falha em 40%.
    footageSource = "",
    customParams = {},
    videoCount = 1,
  }) {
    // Mapear aspect ratio para o enum oficial VideoAspect ("9:16"/"16:9"/"1:1")
    const aspectMap = {
      "9:16": "9:16",
      "16:9": "16:9",
      "1:1": "1:1",
      portrait: "9:16",
      landscape: "16:9",
      square: "1:1",
    };

    // Mapear voice provider para voice_name padrão
    const defaultVoices = {
      edge_tts: "pt-BR-AntonioNeural-Male",
      azure: "pt-BR-AntonioNeural-Male",
      elevenlabs: "Rachel",
      gemini: "pt-BR-Standard-A",
      minimax: "Portuguese_ReliableMan",
      kokoro: "pf_dora",
    };

    const videoAspect = aspectMap[aspectRatio] || "9:16";
    const finalVoiceName = voiceName || defaultVoices[voiceProvider] || "pt-BR-AntonioNeural-Male";

    const payload = {
      video_subject: String(topic || "").trim(),
      video_script: script || "", // Se vazio, MPT gera via LLM
      video_language: language,
      video_aspect: videoAspect,
      voice_name: finalVoiceName,
      video_count: Math.min(Math.max(Number(videoCount) || 1, 1), 5), // API limita 1-5
    };
    if (String(footageSource || "").trim()) {
      payload.video_source = String(footageSource).trim();
    }
    // Parâmetros customizados têm a palavra final, mas somente em campos seguros.
    return { ...payload, ...sanitizeVideoCustomParams(customParams) };
  }
}

/**
 * Instância singleton do cliente
 */
let mptClient = null;

export function getMoneyPrinterClient(baseUrl = "") {
  // Uma URL explícita (global_settings.integrations.moneyprinter.command) vence o padrão;
  // ainda assim é validada pelo painel/settings (DNS de serviço, sem IP privado no container).
  if (baseUrl && /^https?:\/\//i.test(String(baseUrl))) {
    return new MoneyPrinterClient(String(baseUrl));
  }
  if (!mptClient) {
    mptClient = new MoneyPrinterClient();
  }
  return mptClient;
}

/**
 * Gerar vídeo via MoneyPrinterTurbo com herança de configurações do JARVIS
 * Retorna task_id para acompanhamento
 * Registra ownership automaticamente
 */
export async function generateVideoWithMPT({
  principal,
  topic,
  script = "",
  aspectRatio = "portrait",
  language = "pt-BR",
  voiceProvider = "edge_tts",
  voiceName = "",
  footageSource = "",
  baseUrl = "",
  publishTargets = [], // Publicação separada via D9 approval
  customParams = {},
  videoCount = 1,
}) {
  const client = getMoneyPrinterClient(baseUrl);
  const subject = String(topic || "").trim();
  if (!subject) {
    throw new Error("video_subject é obrigatório: informe o tema do vídeo.");
  }

  const videoParams = client.buildVideoPayload({
    topic: subject,
    script,
    aspectRatio,
    language,
    voiceProvider,
    voiceName,
    footageSource,
    // LLM é configurado em config.toml do MPT — a API ignora llm_provider/llm_model
    customParams,
    videoCount,
  });

  const result = await client.generateVideo(videoParams);

  if (!result?.task_id) {
    throw new Error(`MPT API error: ${result?.message || "No task_id returned"}`);
  }

  const taskId = result.task_id;
  const adminId = principal?.adminId || null;

  // Registrar ownership
  if (adminId) {
    registerTaskOwnership(taskId, adminId);
  }

  return {
    success: true,
    task_id: taskId,
    status: "submitted",
    adminId,
    params: {
      ...videoParams,
      topic,
      language,
    },
  };
}

/**
 * Verificar status e obter vídeos quando prontos
 */
export async function waitForVideoCompletion(taskId, options = {}) {
  const client = getMoneyPrinterClient();
  return client.waitForVideoCompletion(taskId, options);
}

/**
 * Verificar status simples
 */
export async function getTaskStatus(taskId) {
  const client = getMoneyPrinterClient();
  return client.getTaskStatus(taskId);
}

/**
 * Obter URL de download com verificação de ownership
 * O JARVIS valida ownership antes de proxy o download
 */
export async function getDownloadUrl(taskId, filePath, principal) {
  if (!verifyVideoOwnership(taskId, principal)) {
    throw new Error("forbidden: task não pertence a este administrador");
  }
  const client = getMoneyPrinterClient();
  const endpoint = process.env.MPT_PUBLIC_URL || "http://moneyprinter-turbo:8080";
  return client.getDownloadUrl(filePath, endpoint);
}

/**
 * Obter URL de stream/preview com verificação de ownership
 */
export async function getStreamUrl(taskId, filePath, principal) {
  if (!verifyVideoOwnership(taskId, principal)) {
    throw new Error("forbidden: task não pertence a este administrador");
  }
  const client = getMoneyPrinterClient();
  const endpoint = process.env.MPT_PUBLIC_URL || "http://moneyprinter-turbo:8080";
  return client.getStreamUrl(filePath, endpoint);
}

/**
 * Verificar ownership do vídeo usando o store interno.
 * Aceita o task_id (string) ou um registro com { taskId | task_id }.
 * O formato antigo { owner_admin_id } era incompatível e negava todo download.
 */
export function verifyVideoOwnership(taskRecord, principal) {
  if (!taskRecord || !principal?.adminId) return false;
  const taskId =
    typeof taskRecord === "string" ? taskRecord : taskRecord.taskId || taskRecord.task_id || null;
  if (!taskId) return false;
  return verifyTaskOwnership(taskId, principal.adminId);
}

/**
 * Comando determinístico no chat: "/video <tema>" gerencia a geração sem passar pelo LLM
 * (modelos locais pequenos não são confiáveis em tool-calling).
 * Formatos:
 *   /video Tema do vídeo
 *   /video Tema do vídeo :: roteiro livre
 *   /video status <task_id>
 *   /video baixar <task_id> [índice]
 */
export function videoSlashCommand(text) {
  const m = /^\/video(?:\s+([\s\S]*))?$/i.exec(String(text ?? "").trim());
  if (!m) return null;
  const raw = (m[1] || "").trim();
  if (!raw) return { action: "help" };

  const status = /^status\s+(\S+)\s*$/i.exec(raw);
  if (status) return { action: "status", taskId: status[1] };

  const download = /^(?:baixar|download)\s+(\S+)(?:\s+(\d+))?\s*$/i.exec(raw);
  if (download)
    return {
      action: "download",
      taskId: download[1],
      fileIndex: Number(download[2] || 0),
    };

  const [topic, ...rest] = raw.split("::");
  return {
    action: "generate",
    topic: topic.trim(),
    script: rest.join("::").trim(),
  };
}

/**
 * Busca o arquivo final no MPT (para o proxy autenticado do JARVIS).
 * Repassa Range e o x-api-key opcional; NÃO interpreta o corpo.
 */

// ---------------------------------------------------------------------------
// ORQUESTRADOR ESTRUTURADO PARA ABA /money (MoneyPrinterTurbo)
// ---------------------------------------------------------------------------

let injectedWorker = null;
export function setMoneyPrinterWorker(fn) {
  injectedWorker = fn;
}

export const ALLOWED_COMMANDS = new Set([
  "create_project",
  "plan_pipeline",
  "render_scene",
  "render_final",
  "get_status",
  "cancel",
  "list_artifacts",
  "montage_video",
]);

const activeTasks = new Map();

function hasMoneyPrinterJobsTable() {
  return !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='moneyprinter_jobs'")
    .get();
}

function persistMoneyPrinterJob(adminId, command, task) {
  if (!adminId || !task?.id || !hasMoneyPrinterJobsTable()) return;
  const ts = now();
  const payload = JSON.stringify({
    title: task.title,
    aspectRatio: task.aspectRatio,
  });
  const output = JSON.stringify({
    output_path: task.output_path || null,
  });
  db.prepare(
    `INSERT INTO moneyprinter_jobs (id, owner_admin_id, project_id, command, status, progress, payload_json, output_json, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       progress = excluded.progress,
       output_json = excluded.output_json,
       error = excluded.error,
       updated_at = excluded.updated_at`,
  ).run(
    task.id,
    adminId,
    task.projectId || task.id,
    command || "render_final",
    task.status || "queued",
    Number(task.progress || 0),
    payload,
    output,
    task.error || null,
    task.created_at || ts,
    ts,
  );
}

function readMoneyPrinterJob(adminId, taskId) {
  if (!adminId || !taskId || !hasMoneyPrinterJobsTable()) return null;
  const row = db
    .prepare("SELECT * FROM moneyprinter_jobs WHERE id = ? AND owner_admin_id = ?")
    .get(taskId, adminId);
  if (!row) return null;
  let meta = {};
  let out = {};
  try {
    meta = row.payload_json ? JSON.parse(row.payload_json) : {};
    out = row.output_json ? JSON.parse(row.output_json) : {};
  } catch {
    /* ignore */
  }
  return {
    id: row.id,
    projectId: row.project_id,
    title: meta.title || "Vídeo MoneyPrinter",
    aspectRatio: meta.aspectRatio || "9:16",
    status: row.status,
    progress: row.progress,
    output_path: out.output_path || null,
    created_at: row.created_at,
    error: row.error,
  };
}

/**
 * Valida se um comando e seus parâmetros são estruturados e seguros.
 * Impede injeção de comandos arbitrários ou caminhos fora do diretório padrão.
 */
export function validateStructuredCommand(command, params = {}) {
  if (!ALLOWED_COMMANDS.has(command)) {
    throw new Error(
      `Comando não autorizado: '${command}'. Comandos permitidos: ${Array.from(ALLOWED_COMMANDS).join(", ")}`,
    );
  }

  if (params && typeof params !== "object") {
    throw new Error("Parâmetros do comando devem ser um objeto estruturado");
  }

  if (params.projectId !== undefined) {
    const rawPid = String(params.projectId).trim();
    if (
      !rawPid ||
      rawPid.includes("..") ||
      rawPid.includes("/") ||
      rawPid.includes("\\") ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(rawPid)
    ) {
      throw new Error("Identificador de projeto inválido ou malformado");
    }
  }

  if (params.filePath || params.path || params.customPath) {
    const rawPath = String(params.filePath || params.path || params.customPath);
    if (rawPath.includes("..") || rawPath.startsWith("/") || /^[a-zA-Z]:\\/.test(rawPath)) {
      throw new Error("Seleção de caminhos arbitrários do host é estritamente proibida");
    }
  }

  return true;
}

/**
 * Despacha um comando estruturado para o worker MoneyPrinterTurbo
 */
export async function dispatchMoneyPrinterCommand({ command, params = {}, adminId }) {
  if (!adminId) throw new Error("admin_required");
  validateStructuredCommand(command, params);

  const commandId = uid();
  let projectDir;

  if (command === "create_project") {
    projectDir = join(MONEY_STORAGE_DIR, commandId);
    mkdirSync(projectDir, { recursive: true });
  } else if (params.projectId) {
    const pid = String(params.projectId).trim();
    if (!owns(adminId, "studio_video_job", pid)) {
      throw new Error("Projeto inválido ou não pertencente ao administrador");
    }
    projectDir = join(MONEY_STORAGE_DIR, pid);
    mkdirSync(projectDir, { recursive: true });
  } else {
    projectDir = join(MONEY_STORAGE_DIR, commandId);
  }

  switch (command) {
    case "create_project": {
      const projectId = commandId;
      const projectMeta = {
        id: projectId,
        name: String(params.name || "Novo Projeto MoneyPrinter").slice(0, 100),
        topic: String(params.topic || "").slice(0, 200),
        language: String(params.language || "pt-BR").slice(0, 10),
        aspectRatio: params.aspectRatio === "16:9" ? "16:9" : "9:16",
        voice: String(params.voice || "pt-BR-FranciscaNeural").slice(0, 50),
        created_at: now(),
      };

      writeFileSync(join(projectDir, "project.json"), JSON.stringify(projectMeta, null, 2), "utf8");

      assignNew("studio_video_job", projectId, adminId);
      audit(adminId, "mpt_project_created", "studio_video_job", projectId, {
        name: projectMeta.name,
      });

      return { ok: true, project: projectMeta };
    }

    case "plan_pipeline": {
      const projectId = params.projectId;
      if (!projectId || !owns(adminId, "studio_video_job", projectId)) {
        throw new Error("Projeto inválido ou não pertencente ao administrador");
      }

      const script = String(params.videoScript || params.topic || "Roteiro automatizado");
      const terms = Array.isArray(params.terms)
        ? params.terms.map((t) => String(t).slice(0, 50))
        : [params.videoSubject || "tecnologia"];

      const plan = {
        projectId,
        videoSubject: String(params.videoSubject || "Assunto").slice(0, 120),
        videoScript: script.slice(0, 5000),
        terms,
        durationEstimated: Math.min(Math.max(Number(params.duration) || 30, 10), 180),
        updated_at: now(),
      };

      writeFileSync(join(projectDir, "pipeline.json"), JSON.stringify(plan, null, 2), "utf8");
      audit(adminId, "mpt_pipeline_planned", "studio_video_job", projectId, { plan });

      return { ok: true, plan };
    }

    case "render_scene": {
      const projectId = params.projectId;
      if (!projectId || !owns(adminId, "studio_video_job", projectId)) {
        throw new Error("Projeto inválido ou não pertencente ao administrador");
      }

      const sceneIndex = Number(params.sceneIndex) || 0;
      const segment = String(params.scriptSegment || "").slice(0, 1000);

      return {
        ok: true,
        scene: {
          projectId,
          sceneIndex,
          segment,
          status: "prepared",
        },
      };
    }

    case "render_final":
    case "montage_video": {
      const taskId = commandId;
      const projectId = params.projectId || commandId;
      if (params.projectId && !owns(adminId, "studio_video_job", params.projectId)) {
        throw new Error("Projeto inválido ou não pertencente ao administrador");
      }

      assignNew("studio_video_job", taskId, adminId);
      registerTaskOwnership(taskId, adminId);
      const abortController = new AbortController();

      const task = {
        id: taskId,
        projectId,
        title: String(params.videoSubject || params.title || "Vídeo MoneyPrinter").slice(0, 140),
        aspectRatio: params.aspectRatio === "16:9" ? "16:9" : "9:16",
        status: "queued",
        progress: 0,
        output_path: null,
        created_at: now(),
        error: null,
        abortController,
      };

      activeTasks.set(taskId, task);
      persistMoneyPrinterJob(adminId, command, task);
      audit(adminId, "mpt_render_queued", "studio_video_job", taskId, { title: task.title });

      executeTaskRender(task, params, projectDir, adminId)
        .then(() => persistMoneyPrinterJob(adminId, command, task))
        .catch((err) => {
          task.status = "failed";
          task.error = err.message;
          persistMoneyPrinterJob(adminId, command, task);
        });

      return { ok: true, task };
    }

    case "get_status": {
      const taskId = params.taskId;
      if (
        !taskId ||
        (!owns(adminId, "studio_video_job", taskId) && !verifyTaskOwnership(taskId, adminId))
      ) {
        return { ok: false, error: "task_not_found" };
      }
      const t = activeTasks.get(taskId) || readMoneyPrinterJob(adminId, taskId);
      return { ok: true, task: t || null };
    }

    case "cancel": {
      const taskId = params.taskId;
      if (
        !taskId ||
        (!owns(adminId, "studio_video_job", taskId) && !verifyTaskOwnership(taskId, adminId))
      ) {
        return { ok: false, error: "task_not_found" };
      }
      const t = activeTasks.get(taskId) || readMoneyPrinterJob(adminId, taskId);
      if (t) {
        t.status = "cancelled";
        if (t.abortController) {
          try {
            t.abortController.abort();
          } catch {}
        }
        persistMoneyPrinterJob(adminId, "cancel", t);
        audit(adminId, "mpt_render_cancelled", "studio_video_job", taskId, {});
      }
      return { ok: true, taskId, status: "cancelled" };
    }

    case "list_artifacts": {
      const artifacts = [];
      for (const [id, t] of activeTasks.entries()) {
        if (owns(adminId, "studio_video_job", id) || verifyTaskOwnership(id, adminId)) {
          artifacts.push(t);
        }
      }
      return { ok: true, artifacts };
    }

    default:
      throw new Error(`Comando não implementado: ${command}`);
  }
}

async function executeTaskRender(task, params, projectDir, adminId) {
  try {
    task.status = "rendering";
    task.progress = 10;

    const outputPath = join(projectDir, `video-${task.id}.mp4`);

    if (injectedWorker) {
      await injectedWorker({ task, params, projectDir, outputPath });
      if (task.status === "cancelled") return;
      task.status = "ready";
      task.progress = 100;
      task.output_path = outputPath;
      audit(adminId, "mpt_render_finished", "studio_video_job", task.id, { outputPath });
      return;
    }

    const serviceUrl =
      process.env.MONEYPRINTER_SERVICE_URL || MPT_BASE_URL || "http://moneyprinter-turbo:8080";
    const client = getMoneyPrinterClient(serviceUrl);

    // 1. Healthcheck / Ping
    try {
      await client.health();
    } catch (e) {
      throw new Error(`Serviço MoneyPrinterTurbo offline em ${serviceUrl}: ${e.message}`);
    }

    if (task.status === "cancelled") return;
    task.progress = 20;

    // 2. Monta payload canônico para TaskVideoRequest do MPT
    const requestPayload = {
      video_subject: String(task.title || "Vídeo Kayla"),
      video_script: String(params.videoScript || params.script || ""),
      video_terms: Array.isArray(params.terms) ? params.terms : [task.title],
      video_aspect: task.aspectRatio === "16:9" ? "16:9" : "9:16",
      video_concat_mode: params.videoConcatMode || "random",
      video_clip_duration: Number(params.videoClipDuration) || 5,
      video_count: 1,
      video_source: params.videoSource || "pexels",
      voice_name: params.voice || "pt-BR-FranciscaNeural",
      voice_volume: Number(params.voiceVolume) || 1.0,
      voice_rate: Number(params.voiceRate) || 1.0,
      bgm_type: params.bgmType || "random",
      bgm_volume: Number(params.bgmVolume) || 0.2,
      subtitle_enabled: params.subtitleEnabled !== false,
      subtitle_position: params.subtitlePosition || "bottom",
      font_name: params.fontName || "STHeitiMedium.ttc",
      text_fore_color: params.textForeColor || "#FFFFFF",
      text_background_color: params.textBackgroundColor || "#000000",
      font_size: Number(params.fontSize) || 60,
      stroke_color: params.strokeColor || "#000000",
      stroke_width: Number(params.strokeWidth) || 1.5,
      n_threads: 2,
      paragraph_number: Number(params.paragraphNumber) || 1,
    };

    // 3. Submete a tarefa assíncrona
    const res = await client.generateVideo(requestPayload);
    const mptTaskId = res?.task_id || res?.id;
    if (!mptTaskId) {
      throw new Error(`Falha ao obter task_id do MoneyPrinterTurbo: ${JSON.stringify(res)}`);
    }

    task.external_id = mptTaskId;
    task.progress = 30;

    // 4. Polling até conclusão ou cancelamento
    const maxAttempts = 120; // até 10 minutos (120 x 5s)
    let completed = false;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      if (task.status === "cancelled") return;
      await new Promise((resolve) => setTimeout(resolve, 5000));
      if (task.status === "cancelled") return;

      try {
        const mptStatus = await client.getTaskStatus(mptTaskId);
        // state: 1 = completed, -1 = failed, 4 = processing (app/models/const.py)
        if (mptStatus?.state === 1 || mptStatus?.state === "completed") {
          task.status = "ready";
          task.progress = 100;
          const videoFile = Array.isArray(mptStatus.videos)
            ? mptStatus.videos[0]
            : mptStatus.video_url;
          task.output_path = videoFile
            ? client._toPublicUrl(videoFile, "download", serviceUrl)
            : outputPath;
          completed = true;
          audit(adminId, "mpt_render_finished", "studio_video_job", task.id, {
            mptTaskId,
            videoFile,
          });
          break;
        } else if (mptStatus?.state === -1 || mptStatus?.state === "failed") {
          throw new Error(
            mptStatus.error || mptStatus.failed_stage || "Renderização falhou no MoneyPrinterTurbo",
          );
        } else {
          // Atualiza progresso proporcional
          const remoteProgress = Number(mptStatus?.progress);
          task.progress =
            Number.isFinite(remoteProgress) && remoteProgress > 0
              ? Math.min(Math.max(30, remoteProgress), 95)
              : Math.min(30 + Math.floor(attempt * 0.5), 90);
        }
      } catch (pollErr) {
        // Erros transitórios de rede no polling não abortam imediatamente
        if (pollErr.message.includes("falhou no MoneyPrinterTurbo")) {
          throw pollErr;
        }
      }
    }

    if (!completed && task.status !== "cancelled") {
      throw new Error("Tempo limite excedido aguardando conclusão do vídeo no MoneyPrinterTurbo");
    }
  } catch (err) {
    if (task.status === "cancelled") return;
    task.status = "failed";
    task.error = err.message;
    audit(adminId, "mpt_render_failed", "studio_video_job", task.id, { error: err.message });
  }
}

export function getMoneyPrinterTask(adminId, taskId) {
  if (!owns(adminId, "studio_video_job", taskId) && !verifyTaskOwnership(taskId, adminId))
    return null;
  return activeTasks.get(taskId) || null;
}

export function listMoneyPrinterTasks(adminId) {
  return Array.from(activeTasks.values()).filter(
    (t) => owns(adminId, "studio_video_job", t.id) || verifyTaskOwnership(t.id, adminId),
  );
}

export default {
  MoneyPrinterClient,
  getMoneyPrinterClient,
  generateVideoWithMPT,
  waitForVideoCompletion,
  getTaskStatus,
  getDownloadUrl,
  getStreamUrl,
  fetchMoneyPrinterFile,
  videoSlashCommand,
  verifyVideoOwnership,
  registerTaskOwnership,
  verifyTaskOwnership,
  getTaskOwnership,
  taskOwnership,
  ALLOWED_COMMANDS,
  validateStructuredCommand,
  dispatchMoneyPrinterCommand,
  getMoneyPrinterTask,
  listMoneyPrinterTasks,
  setMoneyPrinterWorker,
  MONEY_STORAGE_DIR,
};
