// server/media/speech-sync.js
// Sincronização e Corte Audiovisual Orientado por Fala (Speech-to-Cues) para J.A.R.V.I.S.
// Baseado no modelo de transcrição e cortes do RAEA (`raea cut` / `words.json`).
//
// Regra Fundamental: "Cues land on their words."
// Cortes de câmera, transições de tela e entrada de legendas devem coincidir
// exatamente com os timestamps reais das palavras faladas, nunca por metrônomo rígido.

/**
 * Normaliza e valida itens de transcrição
 */
export function normalizeTranscript(transcript) {
  if (!transcript) return [];
  if (Array.isArray(transcript)) {
    return transcript.map((item, idx) => ({
      id: item.id || `seg_${idx + 1}`,
      text: String(item.text || item.word || "").trim(),
      start: Math.max(0, Number(item.start) || 0),
      end: Math.max(Number(item.start) || 0, Number(item.end) || 0),
      words: Array.isArray(item.words)
        ? item.words.map((w) => ({
            word: String(w.word || "").trim(),
            start: Math.max(0, Number(w.start) || 0),
            end: Math.max(Number(w.start) || 0, Number(w.end) || 0),
          }))
        : [],
    }));
  }

  // Objeto estilo Whisper { text, segments: [...] }
  if (transcript.segments && Array.isArray(transcript.segments)) {
    return normalizeTranscript(transcript.segments);
  }

  return [];
}

/**
 * Detecta pausas naturais de respiração ou silêncio na transcrição
 * Útil para encontrar pontos de corte perfeitos sem cortar fonemas.
 */
export function detectSpeechPauses(segments, minPauseSeconds = 0.4) {
  const norm = normalizeTranscript(segments);
  const pauses = [];

  for (let i = 0; i < norm.length - 1; i++) {
    const currentEnd = norm[i].end;
    const nextStart = norm[i + 1].start;
    const gap = nextStart - currentEnd;

    if (gap >= minPauseSeconds) {
      pauses.push({
        afterSegmentId: norm[i].id,
        beforeSegmentId: norm[i + 1].id,
        start: currentEnd,
        end: nextStart,
        duration: Math.round(gap * 100) / 100,
        splitTime: Math.round((currentEnd + gap / 2) * 100) / 100,
      });
    }
  }

  return pauses;
}

/**
 * Alinha os cortes de uma timeline existente com os timestamps reais da fala
 *
 * @param {object} timeline Timeline do OpenMontage ({ cuts, ... })
 * @param {Array|object} transcript Segmentos ou resultado do Whisper/STT
 * @param {object} options Opções de alinhamento
 * @returns {object} Timeline com in_seconds e out_seconds ajustados
 */
export function alignTimelineToSpeech(timeline, transcript, options = {}) {
  if (!timeline || !Array.isArray(timeline.cuts) || timeline.cuts.length === 0) {
    return timeline;
  }

  const segments = normalizeTranscript(transcript);
  if (segments.length === 0) return timeline;

  const clone = JSON.parse(JSON.stringify(timeline));
  const leadIn = options.leadInSeconds ?? 0.08; // Folga pré-ataque vocal
  const tailMargin = options.tailMarginSeconds ?? 0.12; // Folga pós-fonema final

  const totalSegments = segments.length;
  const cutsCount = clone.cuts.length;

  // Distribui os segmentos de fala proporcionalmente entre os cortes da timeline
  const segmentsPerCut = Math.max(1, Math.floor(totalSegments / cutsCount));

  let cursorIndex = 0;
  let maxTime = 0;

  clone.cuts = clone.cuts.map((cut, idx) => {
    const isLast = idx === cutsCount - 1;
    const startSeg = segments[cursorIndex] || segments[0];

    const endIndex = isLast
      ? totalSegments - 1
      : Math.min(cursorIndex + segmentsPerCut - 1, totalSegments - 1);
    const endSeg = segments[endIndex] || startSeg;

    cursorIndex = endIndex + 1;

    const in_seconds = Math.max(0, Math.round((startSeg.start - leadIn) * 100) / 100);
    const out_seconds = Math.round((endSeg.end + tailMargin) * 100) / 100;

    if (out_seconds > maxTime) maxTime = out_seconds;

    return {
      ...cut,
      in_seconds,
      out_seconds: Math.max(in_seconds + 0.5, out_seconds),
      speechReference: {
        text: segments
          .slice(
            segments.indexOf(startSeg),
            segments.indexOf(endSeg) + 1,
          )
          .map((s) => s.text)
          .join(" "),
        startSegment: startSeg.id,
        endSegment: endSeg.id,
      },
    };
  });

  clone.duration = Math.max(Math.round(maxTime), 1);
  return clone;
}

/**
 * Extrai faixas de legendas palavra por palavra (Word Cues) no formato Remotion/CapCut
 */
export function generateWordCues(transcript) {
  const segments = normalizeTranscript(transcript);
  const cues = [];

  for (const seg of segments) {
    if (seg.words && seg.words.length > 0) {
      for (const w of seg.words) {
        cues.push({
          word: w.word,
          start: w.start,
          end: w.end,
          duration: Math.max(0.1, Math.round((w.end - w.start) * 100) / 100),
        });
      }
    } else {
      // Se não houver word timestamps, divide o segmento uniformemente pelas palavras
      const words = seg.text.split(/\s+/).filter(Boolean);
      if (words.length > 0) {
        const segDuration = Math.max(0.2, seg.end - seg.start);
        const perWord = segDuration / words.length;
        words.forEach((w, wIdx) => {
          const wStart = Math.round((seg.start + wIdx * perWord) * 100) / 100;
          const wEnd = Math.round((wStart + perWord) * 100) / 100;
          cues.push({
            word: w,
            start: wStart,
            end: wEnd,
            duration: Math.round(perWord * 100) / 100,
          });
        });
      }
    }
  }

  return cues;
}
