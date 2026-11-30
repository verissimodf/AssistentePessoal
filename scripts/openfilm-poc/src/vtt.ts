/**
 * WebVTT: converte cues (linhas com início/fim/texto) para o formato OpenFilm
 * (SPEC §Words: arquivo .vtt ao lado do áudio — vo/1.wav → vo/1.vtt; tempos no
 * tempo PRÓPRIO do arquivo; timestamp tag por palavra quando disponível).
 *
 * Fonte dos cues no repo: server/media/speech-sync.js generateWordCues (distribuição
 * de palavras pela duração). Aqui recebemos cues já prontos e só serializamos.
 */

export interface Cue {
  startSec: number;
  endSec: number;
  text: string;
  /** Opcional: tempos por palavra (segundos de início de cada palavra, mesmo comprimento de words). */
  wordStarts?: number[];
}

function vttTime(sec: number): string {
  const ms = Math.max(0, Math.round(sec * 1000));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}.${p(rest, 3)}`;
}

/** Serializa cues em WebVTT; com wordStarts, emite <00:00.000> por palavra (SPEC: timestamp tags). */
export function toWebVTT(cues: Cue[], voice?: string): string {
  const lines = ["WEBVTT", ""];
  if (voice) lines.push(`NOTE voice ${voice}`, "");
  cues.forEach((cue, i) => {
    lines.push(String(i + 1));
    lines.push(`${vttTime(cue.startSec)} --> ${vttTime(cue.endSec)}`);
    if (cue.wordStarts?.length) {
      const words = cue.text.split(/\s+/).filter(Boolean);
      const parts = words.map((w, j) =>
        j < (cue.wordStarts?.length ?? 0)
          ? `<${vttTime(cue.wordStarts![j]).slice(3)}>${w}`
          : w,
      );
      lines.push(parts.join(" "));
    } else {
      lines.push(cue.text);
    }
    lines.push("");
  });
  return lines.join("\n");
}
