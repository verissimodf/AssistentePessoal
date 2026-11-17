// server/media/capcut-export.js
// Exportador de Linha do Tempo e Composições para Rascunho Oficial do CapCut (Desktop e Mobile)
// Inspirado nas especificações técnicas do RAEA (docs/capcut.feature CC1-CC4).
//
// Permite que qualquer corte ou vídeo gerado no J.A.R.V.I.S. seja exportado com faixas
// editáveis separadas (vídeo, texto/legendas e áudio) para finalização pelo usuário.

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { now, uid } from "../db.js";

/**
 * Converte segundos para microssegundos (unidade nativa do CapCut Draft)
 */
function toMicroseconds(seconds) {
  return Math.round(Number(seconds || 0) * 1_000_000);
}

/**
 * Converte cor hex para objeto de cor RGBA normalizado do CapCut [0, 1]
 */
function hexToCapCutColor(hex) {
  if (!hex || typeof hex !== "string") return [1, 1, 1, 1];
  let clean = hex.replace("#", "").trim();
  if (clean.length === 3) {
    clean = clean
      .split("")
      .map((c) => c + c)
      .join("");
  }
  if (clean.length !== 6) return [1, 1, 1, 1];
  const num = parseInt(clean, 16);
  return [
    ((num >> 16) & 255) / 255,
    ((num >> 8) & 255) / 255,
    (num & 255) / 255,
    1.0,
  ];
}

/**
 * Gera os dados estruturados de rascunho compatíveis com CapCut 8.x/9.x (draft_content.json)
 *
 * @param {object} params
 * @param {object} params.timeline Timeline do OpenMontage ({ cuts, duration, ... })
 * @param {object} params.pipeline Pipeline de estilo ({ width, height, fps, aspectRatio, ... })
 * @param {string} params.title Título do projeto
 * @returns {object} { draftContent, metaInfo }
 */
export function generateCapCutDraft({ timeline, pipeline = {}, title = "JARVIS Project" }) {
  if (!timeline || !Array.isArray(timeline.cuts)) {
    throw new Error("Timeline inválida para exportação CapCut");
  }

  const width = pipeline.width || (timeline.pipelineId === "clip-factory" ? 1080 : 1920);
  const height = pipeline.height || (timeline.pipelineId === "clip-factory" ? 1920 : 1080);
  const fps = pipeline.fps || 30;
  const ratio = width > height ? "16:9" : width === height ? "1:1" : "9:16";

  const totalDurationUs = toMicroseconds(timeline.duration || 10);
  const draftId = randomUUID();

  // Estruturas de materiais CapCut
  const materials = {
    videos: [],
    audios: [],
    texts: [],
    canvases: [],
    material_animations: [],
    transitions: [],
  };

  // Faixas (Tracks) da timeline
  const videoTrackSegments = [];
  const textTrackSegments = [];
  const audioTrackSegments = [];

  // Mapeia cada corte da timeline para faixas do CapCut
  timeline.cuts.forEach((cut, idx) => {
    const cutId = cut.id || `cut_${idx + 1}`;
    const startUs = toMicroseconds(cut.in_seconds || 0);
    const endUs = toMicroseconds(cut.out_seconds || cut.in_seconds + 3);
    const durationUs = Math.max(endUs - startUs, toMicroseconds(0.5));

    // 1. Material de Fundo / Vídeo (Canvas / Cor sólida)
    const canvasMaterialId = `canvas_${cutId}`;
    materials.canvases.push({
      id: canvasMaterialId,
      type: "canvas_color",
      color: cut.backgroundColor || "#090d16",
    });

    videoTrackSegments.push({
      id: `seg_v_${cutId}`,
      material_id: canvasMaterialId,
      target_timerange: {
        start: startUs,
        duration: durationUs,
      },
      source_timerange: {
        start: 0,
        duration: durationUs,
      },
      speed: 1.0,
      volume: 1.0,
    });

    // 2. Material de Texto / Legenda / Título
    const mainText = cut.text || cut.title || cut.stat;
    if (mainText) {
      const textMaterialId = `text_${cutId}`;
      const [r, g, b, a] = hexToCapCutColor(cut.color || "#ffffff");

      materials.texts.push({
        id: textMaterialId,
        content: JSON.stringify({
          text: mainText,
          styles: [
            {
              fill: {
                alpha: a,
                content: {
                  render_type: "solid",
                  solid: { color: [r, g, b] },
                },
              },
              size: cut.fontSize ? cut.fontSize / 100 : 0.06, // escala relativa
              bold: true,
            },
          ],
        }),
        font_size: cut.fontSize || (ratio === "9:16" ? 48 : 56),
        alignment: 1, // Centralizado
        typesetting: 0,
      });

      textTrackSegments.push({
        id: `seg_t_${cutId}`,
        material_id: textMaterialId,
        target_timerange: {
          start: startUs,
          duration: durationUs,
        },
        clip: {
          transform_y: ratio === "9:16" ? 0.1 : 0.0, // Posicionamento dentro da safe area
          transform_x: 0.0,
          scale_x: 1.0,
          scale_y: 1.0,
        },
      });
    }

    // Subtítulo adicional (se houver)
    if (cut.subtitle) {
      const subMaterialId = `text_sub_${cutId}`;
      materials.texts.push({
        id: subMaterialId,
        content: JSON.stringify({
          text: cut.subtitle,
          styles: [
            {
              fill: {
                alpha: 0.85,
                content: {
                  render_type: "solid",
                  solid: { color: [0.8, 0.85, 0.9] },
                },
              },
              size: 0.04,
            },
          ],
        }),
        font_size: ratio === "9:16" ? 32 : 36,
        alignment: 1,
      });

      textTrackSegments.push({
        id: `seg_tsub_${cutId}`,
        material_id: subMaterialId,
        target_timerange: {
          start: startUs + toMicroseconds(0.2), // Entrada levemente atrasada
          duration: Math.max(durationUs - toMicroseconds(0.2), toMicroseconds(0.3)),
        },
        clip: {
          transform_y: ratio === "9:16" ? -0.1 : -0.15, // Posiciona logo abaixo do título
          transform_x: 0.0,
          scale_x: 1.0,
          scale_y: 1.0,
        },
      });
    }
  });

  const tracks = [
    {
      id: "track_video_main",
      type: "video",
      segments: videoTrackSegments,
    },
    {
      id: "track_text_overlay",
      type: "text",
      segments: textTrackSegments,
    },
  ];

  if (audioTrackSegments.length > 0) {
    tracks.push({
      id: "track_audio_main",
      type: "audio",
      segments: audioTrackSegments,
    });
  }

  const draftContent = {
    version: 3000,
    new_version: "8.5.0",
    id: draftId,
    duration: totalDurationUs,
    fps,
    canvas_config: {
      width,
      height,
      ratio,
    },
    materials,
    tracks,
  };

  const metaInfo = {
    draft_id: draftId,
    draft_name: title,
    draft_fold_path: "",
    draft_timeline_materials_size: 0,
    tm_draft_create: Date.now(),
    tm_draft_modified: Date.now(),
    tm_duration: totalDurationUs,
    draft_cover: "",
    draft_root_path: "",
  };

  return {
    draftId,
    draftContent,
    metaInfo,
  };
}

/**
 * Grava o rascunho completo do CapCut em um diretório alvo
 *
 * @param {object} params
 * @param {object} params.timeline Timeline do OpenMontage
 * @param {object} params.pipeline Pipeline de vídeo
 * @param {string} params.title Título do rascunho
 * @param {string} params.outputDir Diretório onde o rascunho será salvo
 * @returns {object} { draftId, folderPath, draftContentPath, metaInfoPath }
 */
export function exportCapCutDraftToDisk({ timeline, pipeline, title, outputDir }) {
  if (!outputDir) throw new Error("outputDir é obrigatório para exportação");

  const { draftId, draftContent, metaInfo } = generateCapCutDraft({ timeline, pipeline, title });

  const targetDir = join(outputDir, `capcut_${draftId.slice(0, 8)}`);
  mkdirSync(targetDir, { recursive: true });
  mkdirSync(join(targetDir, "assets"), { recursive: true });

  const draftContentPath = join(targetDir, "draft_content.json");
  const metaInfoPath = join(targetDir, "draft_meta_info.json");

  writeFileSync(draftContentPath, JSON.stringify(draftContent, null, 2), "utf8");
  writeFileSync(metaInfoPath, JSON.stringify(metaInfo, null, 2), "utf8");

  return {
    draftId,
    folderPath: targetDir,
    draftContentPath,
    metaInfoPath,
  };
}
