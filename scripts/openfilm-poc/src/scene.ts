/**
 * Cena OpenFilm: página com window.film.frame(t) DETERMINÍSTICO (SPEC §2/§3).
 *
 * Regras aplicadas (após revisão do advisor):
 *  - A imagem depende só de t: sem acumulação, sem history; tween com from/to explícitos
 *    (nada de to() que memorize estado); sem transition (é erro na SPEC).
 *  - Sem som na página (todo áudio é clipe em film.html).
 *  - Layout para o viewport do palco (meta viewport do film.html).
 *  - window.filmHost presente => página não avança sozinha; ausente => loop próprio (SPEC §4).
 */

export interface SceneSpec {
  id: string;
  title: string;
  /** Texto da narração/caption desta cena (desenhado como elemento DOM editável no Studio). */
  caption: string;
  durationSec: number;
  /** Paleta simples do filme; compartilhada entre cenas via arquivo próprio em versão completa. */
  accent: string;
  background: string;
  foreground: string;
}

/** Calcula posições do texto por cena com from/to EXPLÍCITOS (regra de determinismo). */
export function renderScene(spec: SceneSpec): string {
  const dur = spec.durationSec.toFixed(3);
  const captionEsc = escapeHtml(spec.caption);
  const titleEsc = escapeHtml(spec.title);
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  :root { --accent: ${spec.accent}; --bg: ${spec.background}; --fg: ${spec.foreground}; }
  html, body { margin: 0; width: 100%; height: 100%; background: var(--bg); overflow: hidden; }
  #wrap { display: flex; flex-direction: column; justify-content: center; height: 100%;
          padding: 0 8vw; box-sizing: border-box; }
  #title { font: 700 clamp(28px, 5vw, 64px)/1.15 system-ui, sans-serif; color: var(--fg); margin: 0 0 2vh; }
  #caption { font: 400 clamp(16px, 2.4vw, 30px)/1.5 system-ui, sans-serif; color: var(--fg); opacity: 0.85; }
  #bar { position: fixed; left: 0; bottom: 0; height: 6px; background: var(--accent); width: 0%; }
</style>
</head>
<body>
<div id="wrap">
  <h1 id="title">${titleEsc}</h1>
  <p id="caption">${captionEsc}</p>
</div>
<div id="bar"></div>
<script type="module">
window.film = {
  duration: ${dur},
  frame(t) {
    // Determinismo: tudo derivado de t; progress com clamp (sem acumulação).
    const d = ${dur};
    const p = Math.min(1, Math.max(0, t / d));
    // from/to explícitos: title desliza de -40px para 0 nos primeiros 0.6 s (entrada) e
    // permanece; sem biblioteca de tween com estado.
    const slideIn = Math.min(1, Math.max(0, t / 0.6));
    document.getElementById("title").style.transform =
      "translateY(" + (40 * (1 - slideIn)) + "px)";
    document.getElementById("title").style.opacity = String(slideIn);
    // Barra de progresso da cena: width derivada de t (sem transition).
    document.getElementById("bar").style.width = (p * 100).toFixed(2) + "%";
    // Palavras da legenda aparecem conforme t (determinístico, sem stagger aleatório).
    const caption = document.getElementById("caption");
    if (!caption.dataset.rendered) {
      caption.dataset.rendered = "1";
      const words = caption.textContent.split(/\\s+/).filter(Boolean);
      caption.textContent = "";
      for (const w of words) {
        const span = document.createElement("span");
        span.textContent = w + " ";
        caption.appendChild(span);
      }
    }
    const spans = caption.children;
    const per = spans.length ? d / spans.length : d;
    for (let i = 0; i < spans.length; i++) {
      const on = t >= i * per;
      spans[i].style.opacity = on ? "0.95" : "0.15";
    }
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

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
