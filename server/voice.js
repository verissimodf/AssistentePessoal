// Text-to-speech and voice cloning. Engines:
//  - elevenlabs: cloud TTS + Instant Voice Clone (uses your ElevenLabs key)
//  - xtts / kokoro: local voice adapter on 127.0.0.1:7778, no cloud
//
// P2-A: o motor LOCAL tem cold-start (o modelo XTTS leva ~40 s para carregar na primeira chamada).
// Por isso o timeout é explícito e diferenciado: frio (generoso, com teto) x morno (curto), com
// estado `warming_up` recuperável, concorrência limitada e cancelamento propagado — nunca um 500
// genérico apenas porque o modelo precisava carregar.
import { writeFileSync } from "node:fs";
import { join, extname } from "node:path";
import { DATA_DIR, uid } from "./db.js";
import { getSettings } from "./settings.js";
import { noteVoiceStage } from "./voice-latency.js";

const ALLOWED = [".wav", ".mp3", ".ogg", ".flac", ".m4a", ".webm"];

/** Erro estruturado do subsistema de voz: código estável + estado recuperável (sem stack vazando). */
export class VoiceError extends Error {
  constructor(code, message, { state = "error", retryAfter = null } = {}) {
    super(message ?? code);
    this.name = "VoiceError";
    this.code = code;
    this.state = state;
    if (retryAfter != null) this.retryAfter = retryAfter;
  }
}

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const positive = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null);

/** Resolve os timeouts de TTS (morno/cold-start) a partir do ambiente, com piso, teto e defaults. */
export function resolveTtsTimeouts(env = {}) {
  const warm = clamp(positive(env.JARVIS_TTS_TIMEOUT_MS) ?? 20_000, 50, 60_000);
  const cold = clamp(positive(env.JARVIS_TTS_COLD_START_MS) ?? 120_000, warm, 300_000);
  return { timeoutMs: warm, coldTimeoutMs: cold };
}

// Estado do processo: `warm` só vira true após UMA síntese local bem-sucedida; a fila limita a
// concorrência (o XTTS é um serviço único e pesado) e nunca cresce sem limite.
const MAX_WAITING = 4;
let warm = false;
let inflight = 0;
let waiting = 0;
let chain = Promise.resolve();
let fetchImpl = (...args) => globalThis.fetch(...args);

/** Injeção para testes (nenhuma rede real). */
export const setVoiceFetch = (fn) => {
  fetchImpl = fn ?? ((...args) => globalThis.fetch(...args));
};
export const getVoiceState = () => ({
  warm,
  inflight,
  waiting,
  ...resolveTtsTimeouts(process.env),
});
export const resetVoiceState = () => {
  warm = false;
  inflight = 0;
  waiting = 0;
  chain = Promise.resolve();
  fetchImpl = (...args) => globalThis.fetch(...args);
};

/** Serializa a síntese com fila limitada: excedente recebe `voice_busy` (recuperável). */
async function withSlot(fn) {
  if (waiting >= MAX_WAITING) {
    throw new VoiceError("voice_busy", "Síntese de voz ocupada; tente novamente em instantes.", {
      state: "busy",
      retryAfter: 5,
    });
  }
  waiting += 1;
  const prev = chain;
  let release;
  chain = new Promise((r) => (release = r));
  const queuedAt = performance.now();
  try {
    await prev;
  } finally {
    waiting -= 1;
    noteVoiceStage(null, "tts_queue", performance.now() - queuedAt);
  }
  inflight += 1;
  try {
    return await fn();
  } finally {
    inflight -= 1;
    release();
  }
}

export const MAX_SPEECH_CHARS = 12_000;

const AI_PREAMBLE_RE =
  /^(?:(?:com certeza|claro|certamente|com prazer|entendido|perfeito|ótimo|certo|sure|of course|certainly)[!.,:]*\s+)(?:(?:aqui\s+est[aá](?:\s+(?:a|o|um|uma)?\s*(?:solução|resposta|resumo|lista|código)(?:\s+solicitad[oa])?)?|vou\s+explicar|here(?:'s| is)(?:\s+(?:the|your|a)?\s*(?:solution|answer|summary|code))?)[!.,:]*\s*)?/i;

function truncateForSpeech(text, maxChars) {
  if (!text || maxChars <= 0) return "";
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const sentenceStop = Math.max(
    slice.lastIndexOf(". "),
    slice.lastIndexOf("! "),
    slice.lastIndexOf("? "),
    slice.lastIndexOf(".\n"),
    slice.lastIndexOf("\n"),
  );
  if (sentenceStop >= Math.floor(maxChars * 0.7)) {
    return slice.slice(0, sentenceStop + 1).trim();
  }
  const wordStop = slice.lastIndexOf(" ");
  if (wordStop >= Math.floor(maxChars * 0.8)) {
    return slice.slice(0, wordStop).trim();
  }
  return slice.trim();
}

/**
 * Converte Markdown de resposta escrita em texto limpo para síntese de voz (TTS),
 * sem alterar a resposta original exibida no chat.
 */
export function formatForSpeech(markdown, { maxChars = MAX_SPEECH_CHARS } = {}) {
  const raw = String(markdown ?? "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!raw) return "";

  let out = raw;

  // 1. Resume blocos de código cercados para evitar soletração de sintaxe em TTS.
  out = out.replace(/(```|~~~)([a-z0-9_+-]*)[ \t]*\n?[\s\S]*?\1/gi, (_m, _fence, lang) => {
    const cleanLang = String(lang || "").trim();
    return cleanLang
      ? `Há um trecho de código em ${cleanLang} exibido na tela.`
      : "Há um trecho de código exibido na tela.";
  });

  // 2. Desembrulha código inline mantendo termos legíveis no contexto.
  out = out.replace(/`([^`\n]+)`/g, "$1");

  // 3. Remove destinos Markdown com uma única varredura monotônica. Cada posição
  // da entrada é consumida no máximo uma vez: não há indexOf de "]" reiniciando do
  // mesmo ponto para cada "[" malformado. O limite por destino evita que URLs
  // extensas cheguem ao TTS; ao exceder o limite, o destino é descartado.
  const MAX_MARKDOWN_LINK_DESTINATION = 8192;
  const stripMarkdownLinks = (input) => {
    const chunks = [];
    const n = input.length;
    let i = 0;
    while (i < n) {
      const image = input[i] === "!" && input[i + 1] === "[";
      const labelStart = image ? i + 2 : input[i] === "[" ? i + 1 : -1;
      if (labelStart < 0) {
        chunks.push(input[i]);
        i += 1;
        continue;
      }

      // Rótulo: avança até o primeiro "]" ou até o fim. Se não houver "]", nenhum
      // link posterior pode ser válido; descarta o marcador e encerra a varredura.
      let labelEnd = labelStart;
      while (labelEnd < n && input[labelEnd] !== "]") labelEnd += 1;
      if (labelEnd >= n) {
        chunks.push(input.slice(labelStart).replace(/\[/g, ""));
        break;
      }

      // Sem "(" depois do rótulo não é link/imagem: preserva o texto literal e
      // salta o rótulo inteiro para não reexaminar "[" aninhados.
      if (input[labelEnd + 1] !== "(") {
        chunks.push(input.slice(i, labelEnd + 1));
        i = labelEnd + 1;
        continue;
      }

      // Destino: percorre parênteses aninhados até o fechamento ou até o limite
      // explícito do segmento.
      let depth = 1;
      let pos = labelEnd + 2;
      const limit = Math.min(n, pos + MAX_MARKDOWN_LINK_DESTINATION);
      while (pos < limit && depth > 0) {
        if (input[pos] === "(") depth += 1;
        else if (input[pos] === ")") depth -= 1;
        pos += 1;
      }

      if (depth !== 0) {
        // Destino incompleto ou acima do limite: preserva só o rótulo. O restante
        // do destino é pulado em uma varredura monotônica, sem emitir a URL.
        chunks.push(input.slice(labelStart, labelEnd));
        let skip = pos;
        while (skip < n && input[skip] !== ")") skip += 1;
        i = skip < n ? skip + 1 : n;
        continue;
      }

      chunks.push(input.slice(labelStart, labelEnd));
      i = pos;
    }
    return chunks.join("");
  };
  out = stripMarkdownLinks(out);

  // 4. Simplifica URLs nuas extensas para hostname legível, preservando pontuação final.
  out = out.replace(/https?:\/\/([^\s/<>()?#]+)(?:[^\s<>()]*)/gi, (full, host) => {
    const trail = /[.,;:!?]$/.test(full) ? full.slice(-1) : "";
    const cleanHost = String(host || "").replace(/^www\./i, "");
    return cleanHost ? `${cleanHost}${trail}` : "";
  });

  // 5. Achata tabelas Markdown (descarta separadores e converte colunas em pausas).
  out = out.replace(/^\s*\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?\s*$/gm, "");
  out = out.replace(/^\s*\|(.+)\|\s*$/gm, (_m, row) =>
    row
      .split("|")
      .map((cell) => cell.trim())
      .filter(Boolean)
      .join(", "),
  );

  // 6. Remove marcação estrutural (cabeçalhos, citações, listas, ênfases).
  out = out
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s{0,3}(?:[-*_][ \t]*){3,}$/gm, "")
    .replace(/^\s{0,3}[-*+]\s+(?:\[[ xX]\]\s*)?/gm, "")
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/~~([^~\n]+)~~/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/(^|[\s(])_([^_\n]+?)_(?=$|[\s.,;:!?)])/g, "$1$2");

  // 7. Normaliza espaços antes de aparar eventual preâmbulo repetitivo.
  out = out
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{2,}/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  // Só remove saudação/preâmbulo inicial quando houver conteúdo útil após ele.
  const withoutPreamble = out.replace(AI_PREAMBLE_RE, "").trim();
  if (withoutPreamble && withoutPreamble !== out && withoutPreamble.length >= 10) {
    out = withoutPreamble;
  }

  return truncateForSpeech(out, maxChars);
}

export async function tts(text, lang, adminId, opts = {}) {
  const started = performance.now();
  try {
    const out = await ttsInner(text, lang, adminId, opts);
    out.latency_ms = Math.round(performance.now() - started);
    noteVoiceStage(null, "tts_total", performance.now() - started);
    return out;
  } catch (error) {
    noteVoiceStage(null, "tts_total", performance.now() - started, { error: true });
    throw error;
  }
}

async function ttsInner(text, lang, adminId, { signal: clientSignal } = {}) {
  const spokenText =
    formatForSpeech(text) ||
    String(text ?? "")
      .trim()
      .slice(0, MAX_SPEECH_CHARS);
  const s = getSettings(adminId);
  const v = s.voice || {};
  if (v.tts === "elevenlabs") {
    const key = s.providers?.elevenlabs?.apiKey;
    if (!key) throw new Error("Configure a chave da ElevenLabs.");
    const voiceId =
      v.clonedEngine === "elevenlabs" && v.clonedVoiceId
        ? v.clonedVoiceId
        : v.elevenVoiceId || "JBFqnCBsd6RMkjVDRZzb";
    const synthAt = performance.now();
    try {
      const r = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { "xi-api-key": key, "content-type": "application/json" },
          body: JSON.stringify({ text: spokenText, model_id: "eleven_multilingual_v2" }),
        },
      );
      if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${await r.text()}`);
      const data = Buffer.from(await r.arrayBuffer());
      noteVoiceStage(null, "tts_synth", performance.now() - synthAt);
      return { type: "audio/mpeg", data };
    } catch (error) {
      noteVoiceStage(null, "tts_synth", performance.now() - synthAt, { error: true });
      throw error;
    }
  }
  // local engines
  const url = v.localVoiceUrl || "http://127.0.0.1:7778";
  return withSlot(async () => {
    const { timeoutMs, coldTimeoutMs } = resolveTtsTimeouts(process.env);
    const budget = warm ? timeoutMs : coldTimeoutMs; // frio: cobre o carregamento do modelo
    const timeoutCtl = new AbortController();
    const timer = setTimeout(() => timeoutCtl.abort(), budget);
    const signal = clientSignal
      ? AbortSignal.any([clientSignal, timeoutCtl.signal])
      : timeoutCtl.signal;
    const synthAt = performance.now();
    try {
      const r = await fetchImpl(`${url}/tts`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          text: spokenText,
          lang: (lang || "pt-BR").slice(0, 2),
          engine: v.tts,
          speaker_wav: v.clonedEngine === "xtts" ? v.clonedVoiceId : null,
        }),
        signal,
      });
      if (!r.ok) {
        // Nunca repassa o corpo do serviço (pode conter detalhes internos).
        throw new VoiceError("voice_error", `Serviço de voz local respondeu ${r.status}.`, {
          state: "error",
        });
      }
      const data = Buffer.from(await r.arrayBuffer());
      warm = true; // só depois de UMA síntese bem-sucedida o serviço é considerado morno
      noteVoiceStage(null, "tts_synth", performance.now() - synthAt);
      return { type: "audio/wav", data };
    } catch (err) {
      noteVoiceStage(null, "tts_synth", performance.now() - synthAt, { error: true });
      if (err instanceof VoiceError) throw err;
      if (clientSignal?.aborted) {
        throw new VoiceError("voice_cancelled", "Síntese cancelada pelo cliente.", {
          state: "cancelled",
        });
      }
      const aborted = err?.name === "AbortError" || err?.name === "TimeoutError";
      if (aborted) {
        // Timeout do NOSSO orçamento: se o serviço ainda não estava morno, é aquecimento (recuperável).
        if (!warm) {
          throw new VoiceError(
            "voice_warming_up",
            "O serviço de voz local está carregando o modelo. Tente novamente em instantes.",
            { state: "warming_up", retryAfter: 15 },
          );
        }
        throw new VoiceError("voice_timeout", "A síntese de voz excedeu o tempo limite.", {
          state: "timeout",
          retryAfter: 5,
        });
      }
      const code = err?.cause?.code || err?.code;
      if (code === "ECONNREFUSED" || err?.message?.includes("fetch failed")) {
        throw new VoiceError(
          "voice_unavailable",
          "Serviço de voz local indisponível. Verifique a URL configurada e se o serviço está ativo.",
          { state: "unavailable", retryAfter: 10 },
        );
      }
      throw new VoiceError("voice_error", "Falha ao sintetizar voz.", { state: "error" });
    } finally {
      clearTimeout(timer);
    }
  });
}

/** Verifica se o serviço de voz local está online e respondendo na URL informada. */
export async function checkVoiceService(url = "http://127.0.0.1:7778") {
  try {
    const r = await fetch(`${url}/health`, { signal: AbortSignal.timeout(3000) });
    return { ok: r.ok, status: r.status };
  } catch (err) {
    return { ok: false, error: err.cause?.code || err.message };
  }
}

/** Saves the sample locally; with ElevenLabs it also creates a cloned voice there. */
export async function cloneVoice(file, engine, adminId) {
  const ext = extname(file.name || "").toLowerCase();
  if (!ALLOWED.includes(ext))
    throw new Error(`Formato não suportado: ${ext}. Use ${ALLOWED.join(", ")}`);
  const buf = Buffer.from(await file.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) throw new Error("Arquivo maior que 25 MB.");
  const path = join(DATA_DIR, "voices", `${uid()}${ext}`);
  writeFileSync(path, buf);
  if (engine === "elevenlabs") {
    const key = getSettings(adminId).providers?.elevenlabs?.apiKey;
    if (!key) throw new Error("Configure a chave da ElevenLabs.");
    const fd = new FormData();
    fd.append("name", `Jarvis-${Date.now()}`);
    fd.append("files", new Blob([buf]), file.name);
    const r = await fetch("https://api.elevenlabs.io/v1/voices/add", {
      method: "POST",
      headers: { "xi-api-key": key },
      body: fd,
    });
    if (!r.ok) throw new Error(`ElevenLabs ${r.status}: ${await r.text()}`);
    return { voiceId: (await r.json()).voice_id, engine };
  }
  return { voiceId: path, engine: "xtts" };
}
