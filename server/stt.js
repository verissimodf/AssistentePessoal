// Local-only speech-to-text adapter. Audio is bounded in memory and forwarded to the private
// whisper.cpp service; this module never writes recordings to disk or logs their contents.
// Fase 9 (consolidação): classe de erro PRÓPRIA (antes usava MailError de mail.js —
// contrato mentiroso que acoplava STT a e-mail). Mesmos códigos estáveis; o choke point
// de erros do index.js aceita {status, code} via duck-typing.
import { measureVoiceStage, noteVoiceStage } from "./voice-latency.js";

export class SttError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "SttError";
    this.status = status;
    this.code = code;
  }
}

const MAX_AUDIO_BYTES = 15 * 1024 * 1024;
const LIMIT_PER_MINUTE = 12;
const requests = new Map();
let active = false;

async function validAudio(file) {
  if (
    !file ||
    typeof file.arrayBuffer !== "function" ||
    file.size < 16 ||
    file.size > MAX_AUDIO_BYTES
  )
    throw new SttError(
      file?.size > MAX_AUDIO_BYTES ? 413 : 400,
      file?.size > MAX_AUDIO_BYTES ? "audio_too_large" : "audio_invalid",
    );
  const type = String(file.type || "")
    .toLowerCase()
    .split(";")[0];
  if (
    !["audio/webm", "audio/ogg", "audio/wav", "audio/x-wav", "audio/mp4", "audio/mpeg"].includes(
      type,
    )
  )
    throw new SttError(400, "audio_type_unsupported");
  const bytes = Buffer.from(await file.arrayBuffer());
  const signatureOk =
    type === "audio/webm"
      ? bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
      : type === "audio/ogg"
        ? bytes.subarray(0, 4).toString() === "OggS"
        : type === "audio/wav" || type === "audio/x-wav"
          ? bytes.subarray(0, 4).toString() === "RIFF" &&
            bytes.subarray(8, 12).toString() === "WAVE"
          : type === "audio/mp4"
            ? bytes.subarray(4, 8).toString() === "ftyp"
            : bytes.subarray(0, 3).toString() === "ID3" ||
              (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
  if (!signatureOk) throw new SttError(400, "audio_signature_invalid");
  return { type, bytes };
}

function checkRate(adminId, at = Date.now()) {
  const recent = (requests.get(adminId) || []).filter((t) => at - t < 60_000);
  if (recent.length >= LIMIT_PER_MINUTE) throw new SttError(429, "stt_rate_limited");
  recent.push(at);
  requests.set(adminId, recent);
}

export async function transcribeAudio(adminId, file, opts = {}) {
  const started = performance.now();
  try {
    const out = await transcribeInner(adminId, file, opts);
    out.latency_ms = Math.round(performance.now() - started);
    noteVoiceStage(null, "stt_total", performance.now() - started);
    return out;
  } catch (error) {
    noteVoiceStage(null, "stt_total", performance.now() - started, { error: true });
    throw error;
  }
}

async function transcribeInner(
  adminId,
  file,
  {
    env = process.env,
    fetchFn = (...args) => fetch(...args),
    language = "pt",
    verbose = false,
    timeoutMs = 45_000,
  } = {},
) {
  if (!adminId) throw new SttError(403, "admin_session_required");
  const { type, bytes } = await measureVoiceStage("stt_validate", () => validAudio(file));
  checkRate(adminId);
  if (active) throw new SttError(429, "stt_busy");
  active = true;
  try {
    const serviceUrl = String(env.JARVIS_STT_URL || "http://stt:8080").replace(/\/$/, "");
    const body = new FormData();
    body.append(
      "file",
      new Blob([bytes], { type }),
      `speech.${type === "audio/wav" || type === "audio/x-wav" ? "wav" : type === "audio/ogg" ? "ogg" : type === "audio/mp4" ? "m4a" : type === "audio/mpeg" ? "mp3" : "webm"}`,
    );
    body.append("response_format", verbose ? "verbose_json" : "json");
    const lang = ["pt", "en", "es", "auto"].includes(language) ? language : "pt";
    body.append("language", lang);
    body.append("duration", "20000");
    const result = await measureVoiceStage("stt_service", async () => {
      const response = await fetchFn(`${serviceUrl}/inference`, {
        method: "POST",
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new SttError(503, "stt_unavailable");
      return response.json().catch(() => null);
    });
    const text = String(result?.text || "")
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
      .trim()
      .slice(0, 12_000);
    if (!text) throw new SttError(422, "stt_no_speech");
    const segments = verbose
      ? (Array.isArray(result?.segments) ? result.segments : [])
          .map((s) => ({
            start: Math.max(0, Number(s?.start) || 0),
            end: Math.max(0, Number(s?.end) || 0),
            text: String(s?.text || "")
              .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
              .trim(),
          }))
          .filter((s) => s.text)
          .slice(0, 1000)
      : undefined;
    return { text, engine: "whisper.cpp-local", language: lang, ...(segments ? { segments } : {}) };
  } catch (error) {
    if (error instanceof SttError) throw error;
    throw new SttError(503, "stt_unavailable");
  } finally {
    active = false;
  }
}
