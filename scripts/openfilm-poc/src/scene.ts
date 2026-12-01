/**
 * Cena OpenFilm: página com window.film.frame(t) DETERMINÍSTICO (SPEC §2/§3).
 *
 * Regras da revisão:
 *  - frame(t) PURO: a imagem depende só de t — sem acumulação, sem mutação de
 *    estado entre frames (nada de dataset.rendered; splitle de palavras removido).
 *  - A cena NÃO desenha transcrição: legendas ficam no WebVTT (regra SPEC §Words).
 *  - Paleta entra em <style> apenas após validação hex6 (sem injeção de </style>).
 *  - Textos (title) escapados; sem som na página.
 */

import { assertHexColor } from "./safe.ts";

export interface SceneSpec {
  id: string;
  title: string;
  durationSec: number;
  accent: string;
  background: string;
  foreground: string;
}

export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderScene(spec: SceneSpec): string {
  if (!Number.isFinite(spec.durationSec) || spec.durationSec <= 0) {
    throw new Error(`cena ${spec.id}: duração inválida`);
  }
  // Paleta SÓ entra aqui depois de hex6 — garante nada além de [0-9a-f#] no <style>.
  const accent = assertHexColor(spec.accent, `${spec.id}.accent`);
  const bg = assertHexColor(spec.background, `${spec.id}.background`);
  const fg = assertHexColor(spec.foreground, `${spec.id}.foreground`);
  const dur = spec.durationSec.toFixed(3);
  const titleEsc = escapeHtml(spec.title);

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  :root { --accent: ${accent}; --bg: ${bg}; --fg: ${fg}; }
  html, body { margin: 0; width: 100%; height: 100%; background: var(--bg); overflow: hidden; }
  #wrap { display: flex; flex-direction: column; justify-content: center; height: 100%;
          padding: 0 8vw; box-sizing: border-box; }
  #title { font: 700 clamp(28px, 5vw, 64px)/1.15 system-ui, sans-serif; color: var(--fg); margin: 0; }
  #bar { position: fixed; left: 0; bottom: 0; height: 6px; background: var(--accent); width: 0%; }
</style>
</head>
<body>
<div id="wrap">
  <h1 id="title">${titleEsc}</h1>
</div>
<div id="bar"></div>
<script type="module">
window.film = {
  duration: ${dur},
  frame(t) {
    // Determinismo puro: tudo derivado de t, sem acumulação nem mutação de estado.
    const d = ${dur};
    const p = Math.min(1, Math.max(0, t / d));
    const slideIn = Math.min(1, Math.max(0, t / 0.6));
    const title = document.getElementById("title");
    title.style.transform = "translateY(" + (40 * (1 - slideIn)).toFixed(3) + "px)";
    title.style.opacity = slideIn.toFixed(3);
    document.getElementById("bar").style.width = (p * 100).toFixed(2) + "%";
  },
};
if (!window.filmHost) {
  // SPEC §4: sem host, a página se reproduz sozinha (é também uma página comum).
  const t0 = performance.now();
  const loop = () => {
    window.film.frame(Math.min(window.film.duration, (performance.now() - t0) / 1000));
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
</${"script"}>
</body>
</html>
`;
}
