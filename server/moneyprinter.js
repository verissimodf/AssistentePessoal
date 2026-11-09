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
};
