// server/media/craft-floor.js
// Padrão de Piso de Qualidade Audiovisual & Governança "Floor vs. Taste" para J.A.R.V.I.S.
// Baseado nas especificações técnicas do RAEA (apps/check) e RAEA-Skills (craft/floor.md).
//
// O "Floor" (Piso) impõe regras técnicas inegociáveis de acessibilidade, safe areas e mixagem.
// O "Taste" (Gosto/Estilo) permanece com o usuário/marca (brand kits, fontes, paletas).

/**
 * Zonas Seguras (Safe Areas / Clear Zones) padronizadas por rede e proporção.
 * Elementos essenciais de texto, botões e dados NÃO podem adentrar as clearZones.
 */
export const PLATFORM_SAFE_AREAS = {
  tiktok: {
    id: "tiktok",
    name: "TikTok (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    clearZones: { top: 108, bottom: 320, right: 120, left: 60 },
  },
  reels: {
    id: "reels",
    name: "Instagram Reels (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    clearZones: { top: 210, bottom: 310, right: 84, left: 60 },
  },
  shorts: {
    id: "shorts",
    name: "YouTube Shorts (9:16)",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    clearZones: { top: 120, bottom: 300, right: 96, left: 60 },
  },
  "feed-4-5": {
    id: "feed-4-5",
    name: "Instagram Feed (4:5)",
    aspectRatio: "4:5",
    width: 1080,
    height: 1350,
    clearZones: { top: 110, bottom: 170, right: 60, left: 60 },
  },
  "square-1-1": {
    id: "square-1-1",
    name: "Square (1:1)",
    aspectRatio: "1:1",
    width: 1080,
    height: 1080,
    clearZones: { top: 70, bottom: 120, right: 60, left: 60 },
  },
  "landscape-16-9": {
    id: "landscape-16-9",
    name: "YouTube Landscape (16:9)",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    clearZones: { top: 120, bottom: 120, right: 60, left: 60 },
  },
};

/**
 * Padrões de Áudio para Entrega Comercial e Streaming (EBU R128 / ITU-R BS.1770)
 */
export const AUDIO_SPECS = {
  targetLufs: -14.0, // Alvo integrado (-14 LUFS ± 1)
  lufsTolerance: 1.0,
  maxTruePeakDb: -1.0, // True peak <= -1 dBTP
  minSpeechToBedDuckDb: 12.0, // A trilha musical de fundo deve estar pelo menos 12 dB abaixo da fala
  maxDeadStopDropDb: 24.0, // Corte abrupto sem fade de áudio
};

/**
 * Converte cor hex (#ffffff ou #fff) para RGB normalizado [0, 1]
 */
function hexToRgb(hex) {
  if (!hex || typeof hex !== "string") return [1, 1, 1];
  let clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    clean = clean
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (clean.length !== 6) return [1, 1, 1];
  const num = parseInt(clean, 16);
  if (isNaN(num)) return [1, 1, 1];
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255];
}

/**
 * Calcula luminância relativa conforme fórmula WCAG 2.1
 */
export function calculateRelativeLuminance(hexColor) {
  const [r, g, b] = hexToRgb(hexColor).map((val) => {
    return val <= 0.04045 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Calcula a razão de contraste WCAG entre duas cores
 */
export function calculateContrastRatio(colorA, colorB) {
  const lumA = calculateRelativeLuminance(colorA);
  const lumB = calculateRelativeLuminance(colorB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Calcula o tempo mínimo de leitura necessário para um texto (em segundos)
 * Regra floor.md: ~0.3s por palavra + base mínima de 1.0s para absorção visual.
 */
export function calculateMinimumReadingTime(text) {
  if (!text || typeof text !== "string") return 0;
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 0;
  return Math.round((words.length * 0.3 + 1.0) * 10) / 10;
}

/**
 * Extrai todo texto legível contido em um corte da timeline
 */
function extractCutText(cut) {
  const parts = [];
  if (cut.text) parts.push(cut.text);
  if (cut.subtitle) parts.push(cut.subtitle);
  if (cut.title) parts.push(cut.title);
  if (cut.stat) parts.push(cut.stat);
  if (cut.leftLabel) parts.push(cut.leftLabel);
  if (cut.rightLabel) parts.push(cut.rightLabel);
  if (cut.progressLabel) parts.push(cut.progressLabel);
  if (Array.isArray(cut.chartData)) {
    cut.chartData.forEach((d) => d.label && parts.push(d.label));
  }
  if (Array.isArray(cut.steps)) {
    cut.steps.forEach((s) => s.text && parts.push(s.text));
  }
  return parts.join(" ");
}

/**
 * Executa a auditoria completa de piso de qualidade (Craft Floor) em uma timeline
 *
 * @param {object} timeline Objeto timeline validado do OpenMontage
 * @param {object} options Opções de auditoria (ex: platform: 'tiktok'|'reels'|'shorts'|'landscape-16-9')
 * @returns {object} Relatório estruturado de conformidade com findings P0 a P3
 */
export function verifyCraftFloor(timeline, options = {}) {
  const findings = [];
  if (!timeline || !Array.isArray(timeline.cuts)) {
    return {
      passed: false,
      score: 0,
      findings: [
        {
          level: "P0",
          rule: "timeline-structure",
          message: "Timeline inválida ou sem cortes.",
          suggestion: "Forneça uma timeline com array cuts estruturado.",
        },
      ],
      safeArea: null,
    };
  }

  // Determina safe area de acordo com aspecto e plataforma
  const platformKey =
    options.platform || (timeline.pipelineId === "clip-factory" ? "shorts" : "landscape-16-9");
  const safeArea = PLATFORM_SAFE_AREAS[platformKey] || PLATFORM_SAFE_AREAS["landscape-16-9"];

  // 1. Auditoria individual de cada cena/corte
  timeline.cuts.forEach((cut, idx) => {
    const cutId = cut.id || `cut_${idx + 1}`;
    const duration = Math.max(0, (cut.out_seconds || 0) - (cut.in_seconds || 0));
    const allText = extractCutText(cut);

    // Regra Floor: Tempo de leitura
    if (allText) {
      const minReadTime = calculateMinimumReadingTime(allText);
      if (duration < minReadTime) {
        findings.push({
          level: "P1",
          rule: "reading-time",
          cutId,
          message: `Tempo de exibição de ${duration.toFixed(1)}s é insuficiente para leitura (${minReadTime.toFixed(1)}s recomendado para ${allText.split(/\s+/).length} palavras).`,
          suggestion: `Aumente a duração da cena '${cutId}' para pelo menos ${minReadTime.toFixed(1)}s ou reduza o texto.`,
        });
      }
    }

    // Regra Floor: Contraste WCAG (Texto vs Fundo)
    const textColor = cut.color || "#ffffff";
    const bgColor = cut.backgroundColor || "#000000";
    const contrast = calculateContrastRatio(textColor, bgColor);
    if (contrast < 3.0) {
      findings.push({
        level: "P1",
        rule: "color-contrast",
        cutId,
        message: `Razão de contraste insuficiente (${contrast.toFixed(2)}:1) entre texto (${textColor}) e fundo (${bgColor}). Mínimo exigido: 3.0:1.`,
        suggestion: `Ajuste a cor do texto para maior luminância ou escureça o fundo.`,
      });
    }

    // Regra Floor Anti-Slop: Imobilidade excessiva (> 3 segundos sem dinamismo)
    if (duration > 3.0 && cut.type === "text_card" && (!cut.steps || cut.steps.length === 0)) {
      findings.push({
        level: "P2",
        rule: "visual-stillness",
        cutId,
        message: `Cena de texto estática por ${duration.toFixed(1)}s sem movimento visual perceptível.`,
        suggestion: `Adicione animação sutil de entrada/progresso ou encurte a duração.`,
      });
    }

    // Regra Floor: Clichês de IA (Yellow highlight template captions)
    if (cut.type === "hero_title" && cut.accentColor === "#ffff00" && cut.text?.length < 15) {
      findings.push({
        level: "P2",
        rule: "anti-ai-slop",
        cutId,
        message: `Padrão clichê de IA detectado: palavra isolada em amarelo (#ffff00).`,
        suggestion: `Utilize a identidade de cor da marca ou contraste profissional mais refinado.`,
      });
    }
  });

  // 2. Auditoria Global da Timeline
  const totalDuration = timeline.duration || 0;
  if (totalDuration < 3) {
    findings.push({
      level: "P0",
      rule: "minimum-length",
      message: `Duração total do vídeo (${totalDuration}s) é muito curta para veiculação.`,
      suggestion: "A timeline deve ter duração mínima de pelo menos 3 a 5 segundos.",
    });
  }

  // 3. Cálculo de pontuação de conformidade (Floor Quality Score)
  const p0Count = findings.filter((f) => f.level === "P0").length;
  const p1Count = findings.filter((f) => f.level === "P1").length;
  const p2Count = findings.filter((f) => f.level === "P2").length;
  const p3Count = findings.filter((f) => f.level === "P3").length;

  // P0 zera aprovação; P1 deduz 15pts; P2 deduz 5pts; P3 deduz 2pts.
  let score = 100 - (p0Count * 50 + p1Count * 15 + p2Count * 5 + p3Count * 2);
  score = Math.max(0, Math.min(100, score));

  const passed = p0Count === 0 && p1Count === 0;

  return {
    passed,
    score,
    summary: {
      p0: p0Count,
      p1: p1Count,
      p2: p2Count,
      p3: p3Count,
    },
    findings,
    platform: safeArea.id,
    safeArea: safeArea.clearZones,
    audioSpecs: AUDIO_SPECS,
  };
}

/**
 * Sanitiza e auto-corrige automaticamente uma timeline para atender ao piso mínimo
 */
export function sanitizeTimelineToFloor(timeline, options = {}) {
  if (!timeline || !Array.isArray(timeline.cuts)) return timeline;

  const clone = JSON.parse(JSON.stringify(timeline));
  let runningTime = 0;

  clone.cuts = clone.cuts.map((cut, idx) => {
    const allText = extractCutText(cut);
    let duration = Math.max(0.8, (cut.out_seconds || 0) - (cut.in_seconds || 0));

    // Corrige tempo de leitura se insuficiente
    if (allText) {
      const minReadTime = calculateMinimumReadingTime(allText);
      if (duration < minReadTime) {
        duration = minReadTime;
      }
    }

    cut.in_seconds = Math.round(runningTime * 10) / 10;
    runningTime += duration;
    cut.out_seconds = Math.round(runningTime * 10) / 10;

    // Corrige contraste se for inferior a 3.0:1
    const textColor = cut.color || "#ffffff";
    const bgColor = cut.backgroundColor || "#000000";
    if (calculateContrastRatio(textColor, bgColor) < 3.0) {
      // Ajusta para branco ou preto de alto contraste
      cut.color = calculateRelativeLuminance(bgColor) > 0.5 ? "#000000" : "#ffffff";
    }

    return cut;
  });

  clone.duration = Math.round(runningTime);
  return clone;
}
