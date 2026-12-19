// Latência de voz por etapa (Fase 1, item 1.7; decisão F4: medir antes de otimizar).
//
// - Relógio monotônico (performance.now): imune a ajuste de relógio de parede.
// - Correlação por turno multimodal em memória, com teto e TTL: o turno atravessa
//   três requisições (áudio→STT, envio→geração, fala→TTS) e o total até o primeiro
//   áudio é a SOMA do processamento do servidor (stt+generation+tts). O tempo de
//   confirmação humana da transcrição entre requisições NÃO entra — é espera do
//   operador, não latência do sistema (ver docs/VOZ-LATENCIA.md).
// - Só durações e nomes de etapa (allowlist em observability.js): nunca
//   transcrição, áudio, texto, ID de turno ou de usuário em métrica/log.
// - Fail-open total: qualquer falha de medição é engolida; a voz nunca quebra
//   porque a instrumentação quebrou.
import { recordVoiceMetric } from "./observability.js";

const ACCUMULATED = ["stt_total", "generation", "tts_total"];

/**
 * Rastreador de turnos de voz. Relógio e coletor injetáveis para teste.
 * @param {{ now?: () => number, record?: Function, maxTurns?: number, ttlMs?: number }} [opts]
 */
export function createVoiceLatencyTracker({
  now = () => performance.now(),
  record = recordVoiceMetric,
  maxTurns = 256,
  ttlMs = 30 * 60_000,
} = {}) {
  /** @type {Map<string, { at: number, stages: Record<string, number> }>} */
  const turns = new Map();

  function prune() {
    const t = now();
    for (const [id, entry] of turns) if (t - entry.at > ttlMs) turns.delete(id);
    while (turns.size > maxTurns) turns.delete(turns.keys().next().value);
  }

  /**
   * Registra uma etapa: amostra na métrica agregada e, com turnId, acumula no
   * turno para o total até o primeiro áudio. `record: false` só acumula (quando
   * a amostra já foi registrada na origem, ex.: stt_total dentro de stt.js).
   */
  function note(turnId, stage, durationMs, { error = false, record: shouldRecord = true } = {}) {
    try {
      if (!Number.isFinite(durationMs) || durationMs < 0) return;
      if (shouldRecord) {
        try {
          record(stage, { durationMs, error });
        } catch {
          // Coletor quebrado não impede acumular o turno nem quebra a voz.
        }
      }
      if (turnId && ACCUMULATED.includes(stage) && !error) {
        prune();
        const id = String(turnId);
        const entry = turns.get(id) || { at: now(), stages: {} };
        entry.at = now();
        entry.stages[stage] = durationMs;
        turns.delete(id);
        turns.set(id, entry);
        prune();
      }
    } catch {
      // Fail-open.
    }
  }

  /** Mede uma função (sync ou async) numa etapa, registrando erro sem engoli-lo. */
  async function measure(stage, fn, { turnId = null } = {}) {
    const started = now();
    try {
      const out = await fn();
      note(turnId, stage, now() - started);
      return out;
    } catch (error) {
      note(turnId, stage, now() - started, { error: true });
      throw error;
    }
  }

  /**
   * Fecha o turno na entrega do áudio: registra `turn_first_audio` (soma do
   * processamento) e devolve os marcos para persistir em latency_json.
   * Turno de texto falado (sem STT) soma geração+TTS, com stt_ms null.
   * Sem geração ou sem TTS não há primeiro áudio: devolve null.
   */
  function complete(turnId) {
    try {
      prune();
      const entry = turns.get(String(turnId));
      turns.delete(String(turnId));
      const stages = entry?.stages || {};
      if (!Number.isFinite(stages.generation) || !Number.isFinite(stages.tts_total)) return null;
      const stt = Number.isFinite(stages.stt_total) ? stages.stt_total : null;
      const firstAudio = (stt || 0) + stages.generation + stages.tts_total;
      try {
        record("turn_first_audio", { durationMs: firstAudio, error: false });
      } catch {
        // Fail-open.
      }
      return {
        stt_ms: stt === null ? null : Math.round(stt),
        generation_ms: Math.round(stages.generation),
        tts_ms: Math.round(stages.tts_total),
        first_audio_server_ms: Math.round(firstAudio),
      };
    } catch {
      return null;
    }
  }

  function drop(turnId) {
    try {
      turns.delete(String(turnId));
    } catch {
      // Fail-open.
    }
  }

  return { note, measure, complete, drop, size: () => turns.size };
}

/** Rastreador singleton do processo (nada persistido além de latency_json do turno). */
const tracker = createVoiceLatencyTracker();
export const noteVoiceStage = tracker.note;
export const measureVoiceStage = tracker.measure;
export const completeVoiceTurn = tracker.complete;
export const dropVoiceTurn = tracker.drop;
