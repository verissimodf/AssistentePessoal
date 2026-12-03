/**
 * WebVTT (SPEC §Words: arquivo .vtt ao lado do áudio — vo/1.wav → vo/1.vtt).
 *
 * Regras da revisão (fail-closed):
 *  - Timestamps SEMPRE com horas (HH:MM:SS.mmm).
 *  - Tags de timestamp por palavra SÓ com alinhamento real medido (wordStarts
 *    fornecidos); validadas como ESTRITAMENTE crescentes após arredondamento —
 *    se não forem, o cue cai para formato simples (sem tags).
 *  - SEM timestamps por palavra estimadas: quando não há alinhamento medido,
 *    emite cue simples + NOTE de proveniência (timing estimado; tags não usadas).
 *  - Texto não confiável é escapado (&, <, >) e quebras de linha são removidas.
 */

export interface Cue {
  startSec: number;
  endSec: number;
  text: string;
  /** SÓ com alinhamento real medido (não estimado): início de cada palavra em segundos. */
  wordStarts?: number[];
}

const NOTE_ESTIMATED =
  "NOTE proveniencia: tempos estimados (sem alinhamento real medido); tags por palavra intencionalmente nao usadas";

export function vttTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) throw new Error(`vttTime invalido: ${sec}`);
  const ms = Math.round(sec * 1000);
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  const rest = ms % 1000;
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(h)}:${p(m)}:${p(s)}.${p(rest, 3)}`;
}

/** Escapa texto não confiável para dentro de um cue VTT (uma linha, sem markup). */
export function escapeVttText(s: string): string {
  return String(s)
    .replace(/\r\n?|\n/g, " ") // quebra de linha encerraria o cue
    .replace(/[^\P{C}\n\t]/gu, " ") // remove caracteres de controle restantes
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .trim();
}

/**
 * Corpo do cue: com wordStarts MEDIDOS, emite tag <HH:MM:SS.mmm> por palavra,
 * exigindo estrita crescente após arredondamento (senão cai para simples).
 */
export function cueBody(cue: Cue): { text: string; usedWordTags: boolean } {
  const text = escapeVttText(cue.text);
  const words = text.split(/\s+/).filter(Boolean);
  if (!cue.wordStarts?.length || words.length !== cue.wordStarts.length) {
    return { text, usedWordTags: false };
  }
  const rounded = cue.wordStarts.map((s) => Math.round(s * 1000));
  for (let i = 0; i < rounded.length; i++) {
    if (!Number.isFinite(rounded[i])) return { text, usedWordTags: false };
    if (i > 0 && rounded[i] <= rounded[i - 1]) return { text, usedWordTags: false };
  }
  const parts = words.map((w, j) => `<${vttTime(rounded[j] / 1000)}>${w}`);
  return { text: parts.join(" "), usedWordTags: true };
}

/** Serializa cues em WebVTT válido. `hasMeasuredAlignment=false` => nunca há tags por palavra. */
export function toWebVTT(cues: Cue[], opts: { hasMeasuredAlignment?: boolean } = {}): string {
  const lines = ["WEBVTT", ""];
  if (!opts.hasMeasuredAlignment && cues.length) lines.push(NOTE_ESTIMATED, "");
  cues.forEach((cue, i) => {
    const start = vttTime(cue.startSec);
    const end = vttTime(cue.endSec);
    if (cue.endSec <= cue.startSec) throw new Error(`cue ${i + 1}: end <= start`);
    lines.push(String(i + 1));
    lines.push(`${start} --> ${end}`);
    const body = opts.hasMeasuredAlignment ? cueBody(cue).text : escapeVttText(cue.text);
    lines.push(body);
    lines.push("");
  });
  return lines.join("\n");
}

/** Parser VTT mínimo e honesto: header, tempos com horas, start<end, ordem crescente. */
export interface ParsedCue {
  startSec: number;
  endSec: number;
  text: string;
}

export function parseVtt(vtt: string): { cues: ParsedCue[]; notes: string[]; errors: string[] } {
  const errors: string[] = [];
  const notes: string[] = [];
  const cues: ParsedCue[] = [];
  const lines = vtt.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0]?.trim() !== "WEBVTT") {
    errors.push("cabecalho WEBVTT ausente");
    return { cues, notes, errors };
  }
  const timeRe = /^(\d{2,}):(\d{2}):(\d{2})\.(\d{3})\s*-->\s*(\d{2,}):(\d{2}):(\d{2})\.(\d{3})\s*$/;
  const toSec = (h: string, m: string, s: string, ms: string) =>
    Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
  let i = 1;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (line.startsWith("NOTE")) {
      let j = i + 1;
      const noteLines: string[] = [];
      while (j < lines.length && lines[j].trim() !== "") {
        noteLines.push(lines[j]);
        j++;
      }
      notes.push(noteLines.join(" ").trim());
      i = j + 1;
      continue;
    }
    if (line === "" || /^\d+$/.test(line)) {
      i++;
      continue;
    }
    const m = timeRe.exec(line);
    if (!m) {
      errors.push(`linha de tempo invalida: "${line}"`);
      i++;
      continue;
    }
    const startSec = toSec(m[1]!, m[2]!, m[3]!, m[4]!);
    const endSec = toSec(m[5]!, m[6]!, m[7]!, m[8]!);
    if (endSec <= startSec) errors.push(`cue ${cues.length + 1}: end <= start`);
    const body: string[] = [];
    i++;
    while (i < lines.length && lines[i].trim() !== "") {
      body.push(lines[i]!);
      i++;
    }
    cues.push({ startSec, endSec, text: body.join(" ") });
    i++;
  }
  for (let k = 1; k < cues.length; k++) {
    if (cues[k]!.startSec < cues[k - 1]!.startSec) {
      errors.push(`cues fora de ordem no indice ${k + 1}`);
    }
  }
  return { cues, notes, errors };
}
