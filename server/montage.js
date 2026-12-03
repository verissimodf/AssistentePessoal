// server/montage.js
// OpenMontage Orchestrator for JARVIS
// Remotion-compatible scene orchestration, synthetic UI generation,
// timeline composition, and deterministic rendering.
// Reference: https://github.com/OpenMontageInc/OpenMontage

import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { DATA_DIR, db, now, uid, audit } from "./db.js";
import { assignNew, owns } from "./ownership.js";

import {
  PLATFORM_SAFE_AREAS,
  AUDIO_SPECS,
  verifyCraftFloor,
  sanitizeTimelineToFloor,
} from "./media/craft-floor.js";
import {
  alignTimelineToSpeech,
  detectSpeechPauses,
  generateWordCues,
} from "./media/speech-sync.js";
import { generateCapCutDraft, exportCapCutDraftToDisk } from "./media/capcut-export.js";

export {
  PLATFORM_SAFE_AREAS,
  AUDIO_SPECS,
  verifyCraftFloor,
  sanitizeTimelineToFloor,
  alignTimelineToSpeech,
  detectSpeechPauses,
  generateWordCues,
  generateCapCutDraft,
  exportCapCutDraftToDisk,
};

const execFileAsync = promisify(execFile);

export const MONTAGE_ROOT = join(DATA_DIR, "video", "montage");
mkdirSync(MONTAGE_ROOT, { recursive: true });

// ---------------------------------------------------------------------------
// CURATED PIPELINE DEFINITIONS (Derivados do OpenMontage / pipeline_defs)
// ---------------------------------------------------------------------------

export const MONTAGE_PIPELINES = {
  "screen-demo": {
    id: "screen-demo",
    name: "Screen Demo & Terminal Walkthrough",
    description:
      "Demonstração guiada de software e ferramentas CLI com terminal sintético interativo, caixas de callout e destaques operacionais.",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    fps: 30,
    defaultDuration: 25,
    theme: "dark-terminal",
    palette: {
      bg: "#090d16",
      cardBg: "#0f172a",
      text: "#f8fafc",
      accent: "#00f0ff",
      highlight: "#38bdf8",
      border: "#1e293b",
    },
    allowedCuts: ["hero_title", "terminal_scene", "callout", "screenshot_scene", "progress_bar"],
    sampleCuts: [
      {
        id: "intro-title",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 4,
        text: "JARVIS Autonomous Core",
        subtitle: "Sistema Operacional de Agentes Locais",
        backgroundColor: "#090d16",
        accentColor: "#00f0ff",
      },
      {
        id: "cli-execution",
        type: "terminal_scene",
        in_seconds: 4,
        out_seconds: 14,
        terminalTitle: "jarvis@node22-core ~ zsh",
        prompt: "jarvis$",
        steps: [
          { type: "cmd", cmd: "jarvis status --health" },
          {
            type: "out",
            text: "[OK] SQLite v38 WAL active\n[OK] FreeLLM-Local endpoint responding (port 8000)\n[OK] AES-256-GCM cipher mounted\n[OK] All 47 diagnostic gates passing",
          },
          { type: "pause", duration: 1.5 },
        ],
        backgroundColor: "#05070f",
        accentColor: "#38bdf8",
      },
      {
        id: "security-callout",
        type: "callout",
        in_seconds: 14,
        out_seconds: 20,
        title: "Princípio Zero-Trust",
        text: "Nenhum dado ou segredo sai da infraestrutura local sem aprovação de chave criptográfica do administrador.",
        callout_type: "tip",
        accentColor: "#00f0ff",
        backgroundColor: "#0f172a",
        color: "#f8fafc",
      },
      {
        id: "conclusion",
        type: "hero_title",
        in_seconds: 20,
        out_seconds: 25,
        text: "Pronto para Produção",
        subtitle: "https://jarvis.laytech.com.br",
        backgroundColor: "#090d16",
        accentColor: "#22c55e",
      },
    ],
  },
  "animated-explainer": {
    id: "animated-explainer",
    name: "Animated Explainer & Motion Dataviz",
    description:
      "Explicação de alta retenção visual com cartões de títulos, comparativos antes/depois, métricas de progresso e grid de KPIs.",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    fps: 30,
    defaultDuration: 24,
    theme: "flat-motion-graphics",
    palette: {
      bg: "#0a0e1a",
      cardBg: "#111827",
      text: "#f9fafb",
      accent: "#6366f1",
      highlight: "#a855f7",
      border: "#1f2937",
    },
    allowedCuts: ["hero_title", "callout", "comparison", "progress_bar", "kpi_grid", "bar_chart"],
    sampleCuts: [
      {
        id: "hook",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 4,
        text: "Da Ideia à Entrega",
        subtitle: "Como pipelines automatizados aceleram o ciclo de software",
        backgroundColor: "#0a0e1a",
        accentColor: "#6366f1",
      },
      {
        id: "comparison",
        type: "comparison",
        in_seconds: 4,
        out_seconds: 10,
        title: "Sistemas Reutilizáveis vs Processos Manuais",
        leftLabel: "Deploy Manual",
        leftValue: "45 minutos",
        rightLabel: "Pipeline JARVIS",
        rightValue: "30 segundos",
        accentColor: "#a855f7",
        backgroundColor: "#111827",
        color: "#f9fafb",
      },
      {
        id: "progress",
        type: "progress_bar",
        in_seconds: 10,
        out_seconds: 16,
        title: "Cobertura de Testes de Integração",
        progress: 0.94,
        progressLabel: "94% de validação automatizada",
        progressColor: "#22c55e",
        backgroundColor: "#111827",
      },
      {
        id: "kpis",
        type: "kpi_grid",
        in_seconds: 16,
        out_seconds: 24,
        title: "Métricas Operacionais",
        columns: 3,
        chartData: [
          { label: "Tempo de Resposta", value: 42, suffix: "ms", change: -65 },
          { label: "Uptime do Serviço", value: 99.9, suffix: "%", change: 0.5 },
          { label: "Bugs em Produção", value: 0, suffix: "", change: -100 },
        ],
        backgroundColor: "#0a0e1a",
      },
    ],
  },
  cinematic: {
    id: "cinematic",
    name: "Cinematic Reel",
    description:
      "Direção de arte solene e imersiva com tipografia em grande escala, paleta escura cinematográfica e ritmo lento.",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    fps: 24,
    defaultDuration: 30,
    theme: "cinematic-noir",
    palette: {
      bg: "#050505",
      cardBg: "#121212",
      text: "#ffffff",
      accent: "#f59e0b",
      highlight: "#d97706",
      border: "#262626",
    },
    allowedCuts: ["hero_title", "text_card", "stat_card", "callout"],
    sampleCuts: [
      {
        id: "cine-intro",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 6,
        text: "SOBERANIA LOCAL",
        subtitle: "Privacidade absoluta sem concessões de desempenho",
        backgroundColor: "#050505",
        accentColor: "#f59e0b",
      },
      {
        id: "cine-statement",
        type: "text_card",
        in_seconds: 6,
        out_seconds: 14,
        text: "Seus dados mais confidenciais nunca devem cruzar servidores de terceiros.",
        fontSize: 48,
        color: "#ffffff",
        backgroundColor: "#121212",
      },
      {
        id: "cine-stat",
        type: "stat_card",
        in_seconds: 14,
        out_seconds: 22,
        stat: "100%",
        subtitle: "Execução offline e zero vazamento de telemetria",
        accentColor: "#f59e0b",
        backgroundColor: "#050505",
      },
      {
        id: "cine-close",
        type: "hero_title",
        in_seconds: 22,
        out_seconds: 30,
        text: "J.A.R.V.I.S.",
        subtitle: "A inteligência sob o seu comando",
        backgroundColor: "#050505",
        accentColor: "#ffffff",
      },
    ],
  },
  "documentary-montage": {
    id: "documentary-montage",
    name: "Documentary Montage & Research",
    description:
      "Estrutura investigativa para síntese de artigos, relatórios de auditoria e teses com citações e dados estruturados.",
    aspectRatio: "16:9",
    width: 1920,
    height: 1080,
    fps: 24,
    defaultDuration: 28,
    theme: "documentary",
    palette: {
      bg: "#0b0f14",
      cardBg: "#141c24",
      text: "#e2e8f0",
      accent: "#38bdf8",
      highlight: "#0284c7",
      border: "#1e293b",
    },
    allowedCuts: ["hero_title", "text_card", "stat_card", "callout", "comparison"],
    sampleCuts: [
      {
        id: "doc-title",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 5,
        text: "Relatório de Auditoria",
        subtitle: "Verificação Formal de Segurança e Resiliência",
        backgroundColor: "#0b0f14",
        accentColor: "#38bdf8",
      },
      {
        id: "doc-quote",
        type: "callout",
        in_seconds: 5,
        out_seconds: 12,
        title: "Constatação de Arquitetura",
        text: "A arquitetura local-first com SQLite v38 e FreeLLM-Local atinge paridade operacional completa sem dependências de nuvens proprietárias.",
        callout_type: "quote",
        accentColor: "#38bdf8",
        backgroundColor: "#141c24",
        color: "#e2e8f0",
      },
      {
        id: "doc-stat",
        type: "stat_card",
        in_seconds: 12,
        out_seconds: 20,
        stat: "127 Testes",
        subtitle: "Bateria de integração aprovada com zero falhas",
        accentColor: "#38bdf8",
        backgroundColor: "#0b0f14",
      },
      {
        id: "doc-close",
        type: "hero_title",
        in_seconds: 20,
        out_seconds: 28,
        text: "Certificação Emitida",
        subtitle: "Auditado conforme os padrões Laytech & Zero-Trust",
        backgroundColor: "#0b0f14",
        accentColor: "#22c55e",
      },
    ],
  },
  "clip-factory": {
    id: "clip-factory",
    name: "Clip Factory (Shorts / Reels / 9:16)",
    description:
      "Cortes verticais dinâmicos de alta velocidade para YouTube Shorts, Instagram Reels e TikTok, com barra de progresso e hook imediato.",
    aspectRatio: "9:16",
    width: 1080,
    height: 1920,
    fps: 30,
    defaultDuration: 15,
    theme: "vertical-kinetic",
    palette: {
      bg: "#000000",
      cardBg: "#111827",
      text: "#ffffff",
      accent: "#f43f5e",
      highlight: "#fb7185",
      border: "#1f2937",
    },
    allowedCuts: ["hero_title", "callout", "stat_card", "progress_bar"],
    sampleCuts: [
      {
        id: "clip-hook",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 3,
        text: "IA LOCAL SEM CUSTO",
        subtitle: "Você não precisa de assinaturas caras",
        backgroundColor: "#000000",
        accentColor: "#f43f5e",
      },
      {
        id: "clip-stat",
        type: "stat_card",
        in_seconds: 3,
        out_seconds: 8,
        stat: "R$ 0,00",
        subtitle: "Custo mensal rodando modelos abertos",
        accentColor: "#f43f5e",
        backgroundColor: "#111827",
      },
      {
        id: "clip-progress",
        type: "progress_bar",
        in_seconds: 8,
        out_seconds: 12,
        title: "Economia Anual",
        progress: 1.0,
        progressLabel: "100% de economia garantida",
        progressColor: "#22c55e",
        backgroundColor: "#000000",
      },
      {
        id: "clip-cta",
        type: "hero_title",
        in_seconds: 12,
        out_seconds: 15,
        text: "Assista o Tutorial",
        subtitle: "jarvis.laytech.com.br",
        backgroundColor: "#000000",
        accentColor: "#f43f5e",
      },
    ],
  },
};

// ---------------------------------------------------------------------------
// TEST INJECTION HOOK
// ---------------------------------------------------------------------------
let injectedRenderer = null;
export function setMontageRenderer(fn) {
  injectedRenderer = fn;
}

// ---------------------------------------------------------------------------
// TIMELINE VALIDATION & PARSING
// ---------------------------------------------------------------------------

/**
 * Valida a timeline de cortes e cenas do OpenMontage
 */
export function validateMontageTimeline(rawTimeline) {
  if (!rawTimeline || typeof rawTimeline !== "object") {
    throw new Error("A timeline deve ser um objeto válido");
  }

  const cuts = Array.isArray(rawTimeline.cuts) ? rawTimeline.cuts : [];
  if (cuts.length === 0) {
    throw new Error("A timeline deve conter pelo menos 1 corte (cut)");
  }

  let maxTime = 0;
  const validatedCuts = cuts.map((cut, idx) => {
    if (!cut || typeof cut !== "object") {
      throw new Error(`Corte #${idx + 1} inválido`);
    }

    const type = String(cut.type || "hero_title").trim();
    const in_seconds = Math.max(0, Number(cut.in_seconds) || 0);
    const out_seconds = Math.max(in_seconds + 0.5, Number(cut.out_seconds) || in_seconds + 3);

    if (out_seconds > maxTime) maxTime = out_seconds;

    const base = {
      id: String(cut.id || `cut_${idx + 1}`),
      type,
      in_seconds,
      out_seconds,
      backgroundColor: String(cut.backgroundColor || "#090d16"),
      accentColor: String(cut.accentColor || "#00f0ff"),
      color: String(cut.color || "#ffffff"),
    };

    switch (type) {
      case "hero_title":
        return {
          ...base,
          text: String(cut.text || "Sem título").slice(0, 160),
          subtitle: cut.subtitle ? String(cut.subtitle).slice(0, 240) : "",
        };
      case "text_card":
        return {
          ...base,
          text: String(cut.text || "").slice(0, 500),
          fontSize: Number(cut.fontSize) || 42,
        };
      case "stat_card":
        return {
          ...base,
          stat: String(cut.stat || "0").slice(0, 40),
          subtitle: String(cut.subtitle || "").slice(0, 160),
        };
      case "callout":
        return {
          ...base,
          title: String(cut.title || "Destaque").slice(0, 100),
          text: String(cut.text || "").slice(0, 400),
          callout_type: ["info", "tip", "warning", "quote"].includes(cut.callout_type)
            ? cut.callout_type
            : "tip",
        };
      case "comparison":
        return {
          ...base,
          title: String(cut.title || "Comparativo").slice(0, 120),
          leftLabel: String(cut.leftLabel || "Opção A").slice(0, 60),
          leftValue: String(cut.leftValue || "Valor A").slice(0, 80),
          rightLabel: String(cut.rightLabel || "Opção B").slice(0, 60),
          rightValue: String(cut.rightValue || "Valor B").slice(0, 80),
        };
      case "progress_bar":
        return {
          ...base,
          title: String(cut.title || "Progresso").slice(0, 120),
          progress: Math.min(Math.max(Number(cut.progress) || 0, 0), 1),
          progressLabel: String(cut.progressLabel || "").slice(0, 120),
          progressColor: String(cut.progressColor || "#22c55e"),
        };
      case "kpi_grid":
        return {
          ...base,
          title: String(cut.title || "Indicadores").slice(0, 120),
          columns: Math.min(Math.max(Number(cut.columns) || 3, 1), 4),
          chartData: Array.isArray(cut.chartData)
            ? cut.chartData.map((d) => ({
                label: String(d.label || "").slice(0, 50),
                value: Number(d.value) || 0,
                suffix: String(d.suffix || "").slice(0, 15),
                change: Number(d.change) || 0,
              }))
            : [],
        };
      case "terminal_scene":
        return {
          ...base,
          terminalTitle: String(cut.terminalTitle || "terminal ~ bash").slice(0, 80),
          prompt: String(cut.prompt || "$").slice(0, 20),
          steps: Array.isArray(cut.steps)
            ? cut.steps.map((s) => ({
                type: String(s.type || "cmd"),
                cmd: s.cmd ? String(s.cmd).slice(0, 160) : undefined,
                text: s.text ? String(s.text).slice(0, 800) : undefined,
                duration: Number(s.duration) || 1,
              }))
            : [],
        };
      default:
        return {
          ...base,
          text: String(cut.text || "").slice(0, 300),
        };
    }
  });

  return {
    pipelineId: String(rawTimeline.pipelineId || "animated-explainer"),
    title: String(rawTimeline.title || "OpenMontage Composition").slice(0, 140),
    duration: Math.max(Math.round(maxTime), 1),
    theme: String(rawTimeline.theme || "flat-motion-graphics"),
    cuts: validatedCuts,
    overlays: Array.isArray(rawTimeline.overlays) ? rawTimeline.overlays : [],
  };
}

/**
 * Gera automaticamente uma timeline sugerida a partir de um tópico e pipeline
 */
export function generateMontageTimeline({
  topic = "Visão Geral do Projeto",
  pipelineId = "animated-explainer",
  durationSeconds,
}) {
  const pipeline = MONTAGE_PIPELINES[pipelineId] || MONTAGE_PIPELINES["animated-explainer"];
  const targetDuration = Number(durationSeconds) || pipeline.defaultDuration;

  // Clona os sample cuts da pipeline e adapta ao tópico
  const rawCuts = JSON.parse(JSON.stringify(pipeline.sampleCuts));
  const scale = targetDuration / pipeline.defaultDuration;

  const scaledCuts = rawCuts.map((cut, idx) => {
    cut.in_seconds = Math.round(cut.in_seconds * scale * 10) / 10;
    cut.out_seconds = Math.round(cut.out_seconds * scale * 10) / 10;
    if (idx === 0) {
      cut.text = topic.length > 50 ? topic.slice(0, 50) + "..." : topic;
      cut.subtitle = `Apresentação produzida pelo OpenMontage (${pipeline.name})`;
    }
    return cut;
  });

  return validateMontageTimeline({
    pipelineId: pipeline.id,
    title: `Vídeo: ${topic}`,
    duration: targetDuration,
    theme: pipeline.theme,
    cuts: scaledCuts,
  });
}

// ---------------------------------------------------------------------------
// GESTÃO DE JOBS E RENDERIZAÇÃO EM SEGUNDO PLANO
// ---------------------------------------------------------------------------

const activeJobs = new Map();

function hasMontageJobsTable() {
  return !!db
    .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='montage_jobs'")
    .get();
}

function persistMontageJob(adminId, job) {
  if (!adminId || !job?.id || !hasMontageJobsTable()) return;
  const ts = now();
  const payload = JSON.stringify({
    pipelineName: job.pipelineName,
    aspectRatio: job.aspectRatio,
    duration: job.duration,
    floorReport: job.floorReport || null,
  });
  db.prepare(
    `INSERT INTO montage_jobs (id, owner_admin_id, pipeline_id, title, status, progress, payload_json, output_path, asset_id, error, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       status = excluded.status,
       progress = excluded.progress,
       output_path = excluded.output_path,
       asset_id = excluded.asset_id,
       error = excluded.error,
       updated_at = excluded.updated_at`,
  ).run(
    job.id,
    adminId,
    job.pipelineId || "animated-explainer",
    job.title || "",
    job.status || "queued",
    Number(job.progress || 0),
    payload,
    job.output_path || null,
    job.asset_id || null,
    job.error || null,
    job.created_at || ts,
    ts,
  );
}

function rowToMontageJob(r) {
  let meta = {};
  try {
    meta = r.payload_json ? JSON.parse(r.payload_json) : {};
  } catch {
    meta = {};
  }
  return {
    id: r.id,
    title: r.title,
    pipelineId: r.pipeline_id,
    pipelineName: meta.pipelineName || r.pipeline_id,
    aspectRatio: meta.aspectRatio || "16:9",
    duration: meta.duration || 0,
    status: r.status,
    progress: r.progress,
    created_at: r.created_at,
    output_path: r.output_path,
    asset_id: r.asset_id,
    error: r.error,
    floorReport: meta.floorReport || null,
  };
}

export function listMontagePipelines() {
  return Object.values(MONTAGE_PIPELINES);
}

export function getMontagePipeline(id) {
  return MONTAGE_PIPELINES[id] || null;
}

export function getMontageJob(adminId, jobId) {
  if (!owns(adminId, "studio_video_job", jobId)) return null;
  if (activeJobs.has(jobId)) return activeJobs.get(jobId);
  if (!hasMontageJobsTable()) return null;
  const row = db
    .prepare("SELECT * FROM montage_jobs WHERE id = ? AND owner_admin_id = ?")
    .get(jobId, adminId);
  return row ? rowToMontageJob(row) : null;
}

export function listMontageJobs(adminId) {
  const byId = new Map();
  if (hasMontageJobsTable()) {
    const rows = db
      .prepare(
        "SELECT * FROM montage_jobs WHERE owner_admin_id = ? ORDER BY created_at DESC LIMIT 100",
      )
      .all(adminId);
    for (const r of rows) {
      if (owns(adminId, "studio_video_job", r.id)) byId.set(r.id, rowToMontageJob(r));
    }
  }
  for (const j of activeJobs.values()) {
    if (owns(adminId, "studio_video_job", j.id)) byId.set(j.id, j);
  }
  return Array.from(byId.values());
}

/**
 * Cria e enfileira um job de renderização do OpenMontage
 */
export async function createMontageRenderJob({ timeline, pipelineId, title, adminId }) {
  if (!adminId) throw new Error("admin_required");

  const validatedTimeline = validateMontageTimeline(timeline);
  const selectedPipeline =
    getMontagePipeline(pipelineId || validatedTimeline.pipelineId) ||
    MONTAGE_PIPELINES["animated-explainer"];

  const jobId = uid();
  const jobDir = join(MONTAGE_ROOT, jobId);
  mkdirSync(jobDir, { recursive: true });

  const jobTitle = title ? String(title).slice(0, 140) : validatedTimeline.title;

  // Prepara o props JSON estruturado no padrão exato do Remotion Composer do OpenMontage
  const remotionProps = {
    theme: validatedTimeline.theme,
    title: jobTitle,
    fps: selectedPipeline.fps,
    width: selectedPipeline.width,
    height: selectedPipeline.height,
    durationInFrames: Math.round(validatedTimeline.duration * selectedPipeline.fps),
    cuts: validatedTimeline.cuts,
    overlays: validatedTimeline.overlays,
  };

  writeFileSync(join(jobDir, "props.json"), JSON.stringify(remotionProps, null, 2), "utf8");
  writeFileSync(join(jobDir, "timeline.json"), JSON.stringify(validatedTimeline, null, 2), "utf8");

  const floorReport = verifyCraftFloor(validatedTimeline, {
    platform: selectedPipeline.aspectRatio === "9:16" ? "shorts" : "landscape-16-9",
  });

  assignNew("studio_video_job", jobId, adminId);

  const job = {
    id: jobId,
    title: jobTitle,
    pipelineId: selectedPipeline.id,
    pipelineName: selectedPipeline.name,
    aspectRatio: selectedPipeline.aspectRatio,
    duration: validatedTimeline.duration,
    status: "queued",
    progress: 0,
    created_at: now(),
    output_path: null,
    asset_id: null,
    error: null,
    floorReport,
  };

  activeJobs.set(jobId, job);
  persistMontageJob(adminId, job);
  audit(adminId, "montage_job_created", "studio_video_job", jobId, {
    title: job.title,
    pipeline: selectedPipeline.id,
    duration: job.duration,
    floorScore: floorReport.score,
    floorPassed: floorReport.passed,
  });

  // Dispara processamento assíncrono em background
  executeMontageRender(job, remotionProps, jobDir, adminId).catch((err) => {
    job.status = "failed";
    job.error = err.message;
    persistMontageJob(adminId, job);
  });

  return job;
}

async function executeMontageRender(job, props, jobDir, adminId) {
  try {
    job.status = "rendering";
    job.progress = 15;
    persistMontageJob(adminId, job);

    const outputPath = join(jobDir, `montage-${job.id}.mp4`);

    if (injectedRenderer) {
      // Test injection mock
      await injectedRenderer({ job, props, jobDir, outputPath });
      job.status = "ready";
      job.progress = 100;
      job.output_path = outputPath;
      persistMontageJob(adminId, job);
      audit(adminId, "montage_job_rendered", "studio_video_job", job.id, { outputPath });
      return;
    }

    const montageWorkerUrl = process.env.MONTAGE_WORKER_URL;
    if (montageWorkerUrl) {
      job.progress = 30;
      persistMontageJob(adminId, job);
      const res = await fetch(`${montageWorkerUrl}/render`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ props, jobDir, outputPath }),
        signal: AbortSignal.timeout(180_000),
      });
      if (!res.ok) {
        throw new Error(`Worker OpenMontage falhou com status ${res.status}`);
      }
      job.status = "ready";
      job.progress = 100;
      job.output_path = outputPath;
      persistMontageJob(adminId, job);

      try {
        const stat = statSync(outputPath);
        const assetId = uid();
        const hash = createHash("sha256").update(readFileSync(outputPath)).digest("hex");
        const hasAssetsTable = db
          .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='studio_assets'")
          .get();

        if (hasAssetsTable) {
          db.prepare(
            `INSERT INTO studio_assets (id, job_id, kind, name, mime, bytes, width, height, sha256, created_at)
             VALUES (?, ?, 'video', ?, 'video/mp4', ?, ?, ?, ?, ?)`,
          ).run(
            assetId,
            job.id,
            `${job.title}.mp4`,
            stat.size,
            props.width || 1920,
            props.height || 1080,
            hash,
            now(),
          );
          assignNew("studio_asset", assetId, adminId);
          job.asset_id = assetId;
        }
      } catch {}

      audit(adminId, "montage_job_rendered", "studio_video_job", job.id, { outputPath });
      return;
    }

    // Fail-closed: sem motor Remotion/OpenMontage real configurado, nunca gera falso sucesso
    throw new Error(
      "openmontage_renderer_unconfigured: motor Remotion/OpenMontage não configurado no host. Configure MONTAGE_WORKER_URL para renderizar em produção.",
    );
  } catch (err) {
    job.status = "failed";
    job.error = err.message;
  }
}

/**
 * Exporta uma timeline do OpenMontage diretamente para pasta de rascunho CapCut (Desktop / Mobile)
 */
export async function exportMontageToCapCut({ timeline, pipelineId, title, outputDir, adminId }) {
  if (!adminId) throw new Error("admin_required");

  const validatedTimeline = validateMontageTimeline(timeline);
  const selectedPipeline =
    getMontagePipeline(pipelineId || validatedTimeline.pipelineId) ||
    MONTAGE_PIPELINES["animated-explainer"];

  const draftTitle = title ? String(title).slice(0, 140) : validatedTimeline.title;
  const targetDir = outputDir || join(MONTAGE_ROOT, "capcut_exports");
  mkdirSync(targetDir, { recursive: true });

  const result = exportCapCutDraftToDisk({
    timeline: validatedTimeline,
    pipeline: selectedPipeline,
    title: draftTitle,
    outputDir: targetDir,
  });

  assignNew("studio_asset", result.draftId, adminId);
  audit(adminId, "montage_capcut_exported", "studio_asset", result.draftId, {
    title: draftTitle,
    folderPath: result.folderPath,
  });

  return result;
}
