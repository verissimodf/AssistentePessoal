import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Clapperboard,
  Download,
  Film,
  Play,
  Pause,
  Plus,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  Tv,
  Video,
  CheckCircle2,
  AlertCircle,
  Clock,
  Layers,
  BarChart3,
  Sliders,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { api, useBridgeStatus } from "@/lib/bridge";

export const Route = createFileRoute("/montage")({
  head: () => ({
    meta: [
      { title: "OpenMontage Studio — Jarvis" },
      {
        name: "description",
        content:
          "Direção de vídeo programática orientada a componentes Remotion, cenas sintéticas e timelines de alta retenção.",
      },
    ],
  }),
  component: MontagePage,
});

type Cut = {
  id: string;
  type: string;
  in_seconds: number;
  out_seconds: number;
  text?: string;
  subtitle?: string;
  title?: string;
  stat?: string;
  leftLabel?: string;
  leftValue?: string;
  rightLabel?: string;
  rightValue?: string;
  progress?: number;
  progressLabel?: string;
  progressColor?: string;
  columns?: number;
  terminalTitle?: string;
  prompt?: string;
  steps?: Array<{ type: string; cmd?: string; text?: string; duration?: number }>;
  chartData?: Array<{ label: string; value: number; suffix?: string; change?: number }>;
  backgroundColor?: string;
  accentColor?: string;
  color?: string;
  fontSize?: number;
  callout_type?: "info" | "tip" | "warning" | "quote";
};

type Pipeline = {
  id: string;
  name: string;
  description: string;
  aspectRatio: string;
  width: number;
  height: number;
  fps: number;
  defaultDuration: number;
  theme: string;
  palette: {
    bg: string;
    cardBg: string;
    text: string;
    accent: string;
    highlight: string;
    border: string;
  };
  allowedCuts: string[];
  sampleCuts: Cut[];
};

type Timeline = {
  pipelineId: string;
  title: string;
  duration: number;
  theme: string;
  cuts: Cut[];
  overlays?: Array<Record<string, unknown>>;
};

type MontageJob = {
  id: string;
  title: string;
  pipelineId: string;
  pipelineName: string;
  aspectRatio: string;
  duration: number;
  status: "queued" | "rendering" | "ready" | "failed";
  progress: number;
  created_at: string;
  output_path?: string | null;
  asset_id?: string | null;
  error?: string | null;
};

const DEFAULT_PIPELINES: Pipeline[] = [
  {
    id: "screen-demo",
    name: "Screen Demo & Terminal",
    description:
      "Walkthrough técnico com terminal sintético interativo, caixas de callout e destaques operacionais.",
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
        id: "c1",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 4,
        text: "JARVIS Core Engine",
        subtitle: "Arquitetura Local-First & Zero-Trust",
        backgroundColor: "#090d16",
        accentColor: "#00f0ff",
      },
      {
        id: "c2",
        type: "terminal_scene",
        in_seconds: 4,
        out_seconds: 14,
        terminalTitle: "jarvis@node22 ~ zsh",
        prompt: "jarvis$",
        steps: [
          { type: "cmd", cmd: "npm run doctor" },
          {
            type: "out",
            text: "[OK] SQLite v38 ready\n[OK] FreeLLM-Local connected\n[OK] AES-256 cipher active",
          },
        ],
        backgroundColor: "#05070f",
        accentColor: "#38bdf8",
      },
      {
        id: "c3",
        type: "callout",
        in_seconds: 14,
        out_seconds: 20,
        title: "Soberania Local",
        text: "Zero vazamento de telemetria ou dados proprietários.",
        callout_type: "tip",
        accentColor: "#00f0ff",
        backgroundColor: "#0f172a",
      },
      {
        id: "c4",
        type: "hero_title",
        in_seconds: 20,
        out_seconds: 25,
        text: "Pronto para Produção",
        subtitle: "jarvis.laytech.com.br",
        backgroundColor: "#090d16",
        accentColor: "#22c55e",
      },
    ],
  },
  {
    id: "animated-explainer",
    name: "Animated Explainer & Dataviz",
    description:
      "Explicações visuais de alta retenção com métricas comparativas, progressão de software e KPIs.",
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
    allowedCuts: ["hero_title", "callout", "comparison", "progress_bar", "kpi_grid"],
    sampleCuts: [
      {
        id: "e1",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 4,
        text: "Da Ideia à Produção",
        subtitle: "Automatizando entregas de alta fidelidade",
        backgroundColor: "#0a0e1a",
        accentColor: "#6366f1",
      },
      {
        id: "e2",
        type: "comparison",
        in_seconds: 4,
        out_seconds: 11,
        title: "Reutilização vs Processos Manuais",
        leftLabel: "Edição Manual",
        leftValue: "45 min",
        rightLabel: "OpenMontage",
        rightValue: "10 seg",
        accentColor: "#a855f7",
        backgroundColor: "#111827",
      },
      {
        id: "e3",
        type: "progress_bar",
        in_seconds: 11,
        out_seconds: 17,
        title: "Automação de Pipelines",
        progress: 0.94,
        progressLabel: "94% de tarefas automatizadas",
        progressColor: "#22c55e",
        backgroundColor: "#111827",
      },
      {
        id: "e4",
        type: "kpi_grid",
        in_seconds: 17,
        out_seconds: 24,
        title: "Ganhos em Escala",
        columns: 3,
        chartData: [
          { label: "Latência", value: 38, suffix: "ms", change: -70 },
          { label: "Uptime", value: 99.9, suffix: "%", change: 0.9 },
          { label: "Custo", value: 0, suffix: "R$", change: -100 },
        ],
        backgroundColor: "#0a0e1a",
      },
    ],
  },
  {
    id: "cinematic",
    name: "Cinematic Reel",
    description:
      "Estética widescreen, tipografia monumental, ritmo contemplativo e paleta escura cinematográfica.",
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
        id: "ci1",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 6,
        text: "SOBERANIA COMPUTACIONAL",
        subtitle: "O controle de volta às suas mãos",
        backgroundColor: "#050505",
        accentColor: "#f59e0b",
      },
      {
        id: "ci2",
        type: "text_card",
        in_seconds: 6,
        out_seconds: 15,
        text: "Modelos abertos de última geração executando 100% no seu hardware local.",
        fontSize: 44,
        color: "#ffffff",
        backgroundColor: "#121212",
      },
      {
        id: "ci3",
        type: "stat_card",
        in_seconds: 15,
        out_seconds: 22,
        stat: "100%",
        subtitle: "Privacidade absoluta garantida",
        accentColor: "#f59e0b",
        backgroundColor: "#050505",
      },
      {
        id: "ci4",
        type: "hero_title",
        in_seconds: 22,
        out_seconds: 30,
        text: "J.A.R.V.I.S.",
        subtitle: "A inteligência definitiva sob o seu comando",
        backgroundColor: "#050505",
        accentColor: "#ffffff",
      },
    ],
  },
  {
    id: "clip-factory",
    name: "Clip Factory (Shorts / Reels)",
    description:
      "Vídeos verticais 9:16 de alta densidade para redes sociais com barra de progresso e hooks imediatos.",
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
        id: "cf1",
        type: "hero_title",
        in_seconds: 0,
        out_seconds: 3,
        text: "IA LOCAL SEM CUSTO",
        subtitle: "Como rodar agentes de graça no PC",
        backgroundColor: "#000000",
        accentColor: "#f43f5e",
      },
      {
        id: "cf2",
        type: "stat_card",
        in_seconds: 3,
        out_seconds: 8,
        stat: "R$ 0,00",
        subtitle: "Custo por token em hardware local",
        accentColor: "#f43f5e",
        backgroundColor: "#111827",
      },
      {
        id: "cf3",
        type: "progress_bar",
        in_seconds: 8,
        out_seconds: 12,
        title: "Economia Anual",
        progress: 1.0,
        progressLabel: "100% de economia direta",
        progressColor: "#22c55e",
        backgroundColor: "#000000",
      },
      {
        id: "cf4",
        type: "hero_title",
        in_seconds: 12,
        out_seconds: 15,
        text: "Veja o Tutorial",
        subtitle: "Link na bio",
        backgroundColor: "#000000",
        accentColor: "#f43f5e",
      },
    ],
  },
];

export function MontagePage() {
  const online = useBridgeStatus();
  const [pipelines, setPipelines] = useState<Pipeline[]>(DEFAULT_PIPELINES);
  const [selectedPipelineId, setSelectedPipelineId] = useState<string>("screen-demo");
  const [topicPrompt, setTopicPrompt] = useState<string>(
    "Apresentação do JARVIS Core & OpenMontage",
  );
  const [durationInput, setDurationInput] = useState<number>(25);
  const [timeline, setTimeline] = useState<Timeline>({
    pipelineId: "screen-demo",
    title: "Apresentação do JARVIS Core & OpenMontage",
    duration: 25,
    theme: "dark-terminal",
    cuts: DEFAULT_PIPELINES[0]?.sampleCuts ?? [],
  });

  const [activeCutIndex, setActiveCutIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [jobs, setJobs] = useState<MontageJob[]>([]);
  const [feedback, setFeedback] = useState<string>("");

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const animFrameRef = useRef<number | null>(null);

  const selectedPipeline: Pipeline = useMemo(() => {
    return (
      pipelines.find((p) => p.id === selectedPipelineId) ||
      pipelines[0] ||
      (DEFAULT_PIPELINES[0] as Pipeline)
    );
  }, [pipelines, selectedPipelineId]);

  // Carrega pipelines do backend
  const loadPipelines = useCallback(async () => {
    try {
      const data = await api<{ pipelines: Pipeline[] }>("/api/montage/pipelines");
      if (data?.pipelines?.length) {
        setPipelines(data.pipelines);
      }
    } catch {
      // Usa DEFAULT_PIPELINES no modo demo
    }
  }, []);

  // Carrega jobs recentes
  const loadJobs = useCallback(async () => {
    try {
      const data = await api<{ jobs: MontageJob[] }>("/api/montage/jobs");
      if (data?.jobs) {
        setJobs(data.jobs);
      }
    } catch {
      // Ignora erro offline
    }
  }, []);

  useEffect(() => {
    loadPipelines();
    loadJobs();
  }, [loadPipelines, loadJobs]);

  // Polling de jobs ativos
  useEffect(() => {
    const hasActiveJobs = jobs.some((j) => j.status === "queued" || j.status === "rendering");
    if (!hasActiveJobs) return;

    const interval = setInterval(() => {
      loadJobs();
    }, 2500);

    return () => clearInterval(interval);
  }, [jobs, loadJobs]);

  // Quando troca a pipeline selecionada, recalcula valores padrão
  const handleSelectPipeline = (pipelineId: string) => {
    setSelectedPipelineId(pipelineId);
    const p = pipelines.find((item) => item.id === pipelineId);
    if (p) {
      setDurationInput(p.defaultDuration);
      setTimeline({
        pipelineId: p.id,
        title: topicPrompt || `Apresentação (${p.name})`,
        duration: p.defaultDuration,
        theme: p.theme,
        cuts: p.sampleCuts,
      });
      setCurrentTime(0);
      setActiveCutIndex(0);
    }
  };

  // Gera nova timeline a partir do tópico e pipeline
  const handleGenerateTimeline = async () => {
    setIsGenerating(true);
    setFeedback("");
    try {
      if (online) {
        const res = await api<{ timeline: Timeline }>("/api/montage/timeline", {
          method: "POST",
          body: JSON.stringify({
            topic: topicPrompt,
            pipelineId: selectedPipelineId,
            durationSeconds: durationInput,
          }),
        });
        if (res?.timeline) {
          setTimeline(res.timeline);
          setCurrentTime(0);
          setActiveCutIndex(0);
          setFeedback("Timeline gerada com sucesso!");
        }
      } else {
        // Modo demo local
        const scale = durationInput / selectedPipeline.defaultDuration;
        const newCuts = selectedPipeline.sampleCuts.map((cut, idx) => {
          const c = { ...cut };
          c.in_seconds = Math.round(c.in_seconds * scale * 10) / 10;
          c.out_seconds = Math.round(c.out_seconds * scale * 10) / 10;
          if (idx === 0) {
            c.text = topicPrompt;
            c.subtitle = `Criado pelo OpenMontage (${selectedPipeline.name})`;
          }
          return c;
        });
        setTimeline({
          pipelineId: selectedPipeline.id,
          title: topicPrompt,
          duration: durationInput,
          theme: selectedPipeline.theme,
          cuts: newCuts,
        });
        setCurrentTime(0);
        setActiveCutIndex(0);
        setFeedback("Timeline gerada localmente (Modo Demo)!");
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setFeedback(`Erro ao gerar timeline: ${err.message}`);
    } finally {
      setIsGenerating(false);
    }
  };

  // Renderizar o vídeo
  const handleRender = async () => {
    setIsRendering(true);
    setFeedback("");
    try {
      if (online) {
        const res = await api<{ job: MontageJob }>("/api/montage/render", {
          method: "POST",
          body: JSON.stringify({
            timeline,
            pipelineId: selectedPipelineId,
            title: timeline.title,
          }),
        });
        if (res?.job) {
          setJobs((prev) => [res.job, ...prev]);
          setFeedback(`Renderização iniciada! Job ID: ${res.job.id}`);
        }
      } else {
        // Mock offline
        const mockJob: MontageJob = {
          id: `demo-${Date.now()}`,
          title: timeline.title,
          pipelineId: selectedPipeline.id,
          pipelineName: selectedPipeline.name,
          aspectRatio: selectedPipeline.aspectRatio,
          duration: timeline.duration,
          status: "ready",
          progress: 100,
          created_at: new Date().toISOString(),
          output_path: "data/video/montage/demo.mp4",
        };
        setJobs((prev) => [mockJob, ...prev]);
        setFeedback("Vídeo renderizado com sucesso (Modo Demo)!");
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setFeedback(`Erro na renderização: ${err.message}`);
    } finally {
      setIsRendering(false);
    }
  };

  // Determina a cena ativa com base no currentTime
  useEffect(() => {
    const idx = timeline.cuts.findIndex(
      (cut) => currentTime >= cut.in_seconds && currentTime < cut.out_seconds,
    );
    if (idx !== -1) {
      setActiveCutIndex(idx);
    } else if (currentTime >= timeline.duration && timeline.cuts.length > 0) {
      setActiveCutIndex(timeline.cuts.length - 1);
    }
  }, [currentTime, timeline]);

  // Reprodução da prévia interativa
  useEffect(() => {
    if (!isPlaying) {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      return;
    }

    let lastTimestamp = performance.now();
    const tick = (now: number) => {
      const delta = (now - lastTimestamp) / 1000;
      lastTimestamp = now;

      setCurrentTime((prev) => {
        const next = prev + delta;
        if (next >= timeline.duration) {
          setIsPlaying(false);
          return 0;
        }
        return next;
      });

      animFrameRef.current = requestAnimationFrame(tick);
    };

    animFrameRef.current = requestAnimationFrame(tick);
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [isPlaying, timeline.duration]);

  // Desenho em Canvas da cena atual simulando o Remotion Composer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    const currentCut = timeline.cuts[activeCutIndex] || timeline.cuts[0];

    if (!currentCut) return;

    // Fundo
    ctx.fillStyle = currentCut.backgroundColor || selectedPipeline.palette.bg || "#090d16";
    ctx.fillRect(0, 0, width, height);

    // Grid e linhas decorativas HUD
    ctx.strokeStyle = "rgba(255, 255, 255, 0.05)";
    ctx.lineWidth = 1;
    for (let x = 0; x < width; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += 40) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Marca de tempo no canto superior
    ctx.fillStyle = "rgba(255, 255, 255, 0.4)";
    ctx.font = "14px monospace";
    ctx.textAlign = "left";
    ctx.fillText(
      `T: ${currentTime.toFixed(1)}s / ${timeline.duration}s  [CENA: ${currentCut.type.toUpperCase()}]`,
      24,
      32,
    );

    // Barra de progresso do vídeo na base
    const progress = Math.min(currentTime / (timeline.duration || 1), 1);
    ctx.fillStyle = currentCut.accentColor || selectedPipeline.palette.accent;
    ctx.fillRect(0, height - 6, width * progress, 6);

    // Renderização específica de cada componente
    switch (currentCut.type) {
      case "hero_title": {
        ctx.fillStyle = currentCut.accentColor || "#00f0ff";
        ctx.font = "bold 32px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(currentCut.text || "JARVIS OpenMontage", width / 2, height / 2 - 20);

        if (currentCut.subtitle) {
          ctx.fillStyle = "#94a3b8";
          ctx.font = "16px sans-serif";
          ctx.fillText(currentCut.subtitle, width / 2, height / 2 + 25);
        }
        break;
      }
      case "terminal_scene": {
        // Moldura do terminal
        const termW = width * 0.85;
        const termH = height * 0.7;
        const termX = (width - termW) / 2;
        const termY = (height - termH) / 2;

        ctx.fillStyle = "#05070f";
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 2;
        ctx.fillRect(termX, termY, termW, termH);
        ctx.strokeRect(termX, termY, termW, termH);

        // Barra de título do terminal
        ctx.fillStyle = "#0f172a";
        ctx.fillRect(termX, termY, termW, 30);
        ctx.fillStyle = "#64748b";
        ctx.font = "12px monospace";
        ctx.textAlign = "left";
        ctx.fillText(currentCut.terminalTitle || "terminal", termX + 16, termY + 20);

        // Passos do terminal
        let lineY = termY + 60;
        const steps = currentCut.steps || [];
        for (const step of steps) {
          if (step.type === "cmd") {
            ctx.fillStyle = currentCut.accentColor || "#38bdf8";
            ctx.font = "bold 14px monospace";
            ctx.fillText(`${currentCut.prompt || "$"} ${step.cmd}`, termX + 20, lineY);
            lineY += 24;
          } else if (step.type === "out" && step.text) {
            ctx.fillStyle = "#a1a1aa";
            ctx.font = "13px monospace";
            const lines = step.text.split("\n");
            for (const l of lines) {
              ctx.fillText(l, termX + 20, lineY);
              lineY += 20;
            }
          }
        }
        break;
      }
      case "callout": {
        const boxW = width * 0.8;
        const boxH = height * 0.55;
        const boxX = (width - boxW) / 2;
        const boxY = (height - boxH) / 2;

        ctx.fillStyle = "#0f172a";
        ctx.strokeStyle = currentCut.accentColor || "#00f0ff";
        ctx.lineWidth = 2;
        ctx.fillRect(boxX, boxY, boxW, boxH);
        ctx.strokeRect(boxX, boxY, boxW, boxH);

        ctx.fillStyle = currentCut.accentColor || "#00f0ff";
        ctx.font = "bold 20px sans-serif";
        ctx.textAlign = "left";
        ctx.fillText(`★ ${currentCut.title || "Destaque"}`, boxX + 30, boxY + 50);

        ctx.fillStyle = "#f8fafc";
        ctx.font = "16px sans-serif";
        ctx.fillText(currentCut.text || "", boxX + 30, boxY + 100);
        break;
      }
      case "comparison": {
        const halfW = (width - 80) / 2;
        const cardH = height * 0.6;
        const topY = height * 0.25;

        // Título geral
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 24px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(currentCut.title || "Comparativo", width / 2, 70);

        // Card Esquerdo
        ctx.fillStyle = "#1e1e24";
        ctx.fillRect(30, topY, halfW, cardH);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "16px sans-serif";
        ctx.fillText(currentCut.leftLabel || "Antes", 30 + halfW / 2, topY + 40);
        ctx.fillStyle = "#ef4444";
        ctx.font = "bold 28px sans-serif";
        ctx.fillText(currentCut.leftValue || "Manual", 30 + halfW / 2, topY + 100);

        // Card Direito
        ctx.fillStyle = "#182234";
        ctx.fillRect(50 + halfW, topY, halfW, cardH);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "16px sans-serif";
        ctx.fillText(currentCut.rightLabel || "Depois", 50 + halfW + halfW / 2, topY + 40);
        ctx.fillStyle = currentCut.accentColor || "#22c55e";
        ctx.font = "bold 28px sans-serif";
        ctx.fillText(currentCut.rightValue || "Automático", 50 + halfW + halfW / 2, topY + 100);
        break;
      }
      case "progress_bar": {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 24px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(currentCut.title || "Progresso", width / 2, height / 2 - 40);

        const barW = width * 0.7;
        const barH = 24;
        const barX = (width - barW) / 2;
        const barY = height / 2;

        ctx.fillStyle = "#1e293b";
        ctx.fillRect(barX, barY, barW, barH);

        const pVal = currentCut.progress !== undefined ? currentCut.progress : 0.85;
        ctx.fillStyle = currentCut.progressColor || "#22c55e";
        ctx.fillRect(barX, barY, barW * pVal, barH);

        ctx.fillStyle = "#94a3b8";
        ctx.font = "16px sans-serif";
        ctx.fillText(
          currentCut.progressLabel || `${Math.round(pVal * 100)}%`,
          width / 2,
          barY + 55,
        );
        break;
      }
      case "kpi_grid": {
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 24px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(currentCut.title || "Indicadores", width / 2, 70);

        const items = currentCut.chartData || [];
        const cols = items.length || 3;
        const colW = (width - 40 * (cols + 1)) / cols;
        const topY = height * 0.3;
        const cardH = height * 0.5;

        items.forEach((item, idx) => {
          const cardX = 40 + idx * (colW + 40);
          ctx.fillStyle = "#111827";
          ctx.fillRect(cardX, topY, colW, cardH);

          ctx.fillStyle = "#94a3b8";
          ctx.font = "14px sans-serif";
          ctx.fillText(item.label, cardX + colW / 2, topY + 40);

          ctx.fillStyle = "#38bdf8";
          ctx.font = "bold 32px sans-serif";
          ctx.fillText(`${item.value}${item.suffix || ""}`, cardX + colW / 2, topY + 100);

          if (item.change !== undefined) {
            ctx.fillStyle = item.change >= 0 ? "#22c55e" : "#f59e0b";
            ctx.font = "14px sans-serif";
            ctx.fillText(
              `${item.change > 0 ? "+" : ""}${item.change}%`,
              cardX + colW / 2,
              topY + 140,
            );
          }
        });
        break;
      }
      case "stat_card": {
        ctx.fillStyle = currentCut.accentColor || "#f59e0b";
        ctx.font = "bold 64px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(currentCut.stat || "100%", width / 2, height / 2);

        if (currentCut.subtitle) {
          ctx.fillStyle = "#cbd5e1";
          ctx.font = "20px sans-serif";
          ctx.fillText(currentCut.subtitle, width / 2, height / 2 + 50);
        }
        break;
      }
      case "text_card": {
        ctx.fillStyle = currentCut.color || "#ffffff";
        ctx.font = `${currentCut.fontSize || 36}px sans-serif`;
        ctx.textAlign = "center";
        ctx.fillText(currentCut.text || "", width / 2, height / 2);
        break;
      }
      default: {
        ctx.fillStyle = "#ffffff";
        ctx.font = "24px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(currentCut.text || currentCut.title || "Cena", width / 2, height / 2);
      }
    }
  }, [activeCutIndex, currentTime, selectedPipeline, timeline]);

  // Edição de cortes
  const handleRemoveCut = (id: string) => {
    if (timeline.cuts.length <= 1) return;
    setTimeline((prev) => ({
      ...prev,
      cuts: prev.cuts.filter((c) => c.id !== id),
    }));
  };

  const handleAddCut = () => {
    const lastCut = timeline.cuts[timeline.cuts.length - 1];
    const inSec = lastCut ? lastCut.out_seconds : 0;
    const outSec = inSec + 4;
    const newCut: Cut = {
      id: `cut_${Date.now()}`,
      type: "hero_title",
      in_seconds: inSec,
      out_seconds: outSec,
      text: "Nova Cena",
      subtitle: "Subtítulo descritivo",
      backgroundColor: selectedPipeline.palette.bg,
      accentColor: selectedPipeline.palette.accent,
    };
    setTimeline((prev) => ({
      ...prev,
      duration: Math.max(prev.duration, outSec),
      cuts: [...prev.cuts, newCut],
    }));
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 md:p-8 space-y-6">
      <PageHeader
        title="OpenMontage Studio"
        sub="Direção de vídeo programática orientada a componentes Remotion, cenas sintéticas e timelines de alta retenção."
      >
        <div className="flex items-center gap-2">
          <Badge variant={online ? "default" : "outline"} className="gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${online ? "bg-emerald-400" : "bg-amber-400"} animate-pulse`}
            />
            {online ? "Engine Remotion Conectado" : "Modo Demo Local"}
          </Badge>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              loadPipelines();
              loadJobs();
            }}
            title="Atualizar pipelines e jobs"
          >
            <RefreshCw className="h-4 w-4" />
          </Button>
        </div>
      </PageHeader>

      {/* FEEDBACK ALERT */}
      {feedback && (
        <div className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-3 text-sm text-foreground flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-primary" />
            <span>{feedback}</span>
          </div>
          <button
            onClick={() => setFeedback("")}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            ✕
          </button>
        </div>
      )}

      {/* 1. SELETOR DE PIPELINES (Templates) */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight text-foreground flex items-center gap-2">
            <Layers className="h-5 w-5 text-primary" />
            1. Selecione o Pipeline de Cena
          </h2>
          <span className="text-xs text-muted-foreground">
            {pipelines.length} templates pré-configurados
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {pipelines.map((p) => {
            const isSelected = p.id === selectedPipelineId;
            return (
              <div
                key={p.id}
                onClick={() => handleSelectPipeline(p.id)}
                className={`cursor-pointer rounded-xl border p-4 transition-all duration-200 ${
                  isSelected
                    ? "border-primary bg-primary/10 shadow-lg shadow-primary/10 ring-1 ring-primary"
                    : "border-border bg-card/60 hover:bg-card hover:border-primary/50"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <Badge variant={isSelected ? "default" : "secondary"} className="text-[10px]">
                    {p.aspectRatio}
                  </Badge>
                  <span className="text-[11px] font-mono text-muted-foreground">
                    {p.defaultDuration}s
                  </span>
                </div>
                <h3 className="font-medium text-sm text-foreground leading-snug">{p.name}</h3>
                <p className="text-xs text-muted-foreground line-clamp-2 mt-1.5">{p.description}</p>
              </div>
            );
          })}
        </div>
      </div>

      {/* 2. GERADOR DE ROTEIRO & DIRETOR DE TIMELINE */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Painel Esquerdo: Entrada de Tópico e Roteiro */}
        <div className="lg:col-span-5 space-y-4">
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-primary" />
                2. Roteiro & Argumento Narrativo
              </h3>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                Tópico do Vídeo ou Tese Central
              </label>
              <Input
                value={topicPrompt}
                onChange={(e) => setTopicPrompt(e.target.value)}
                placeholder="Ex: Por que agentes locais com Zero-Trust superam APIs de nuvem"
                className="bg-background text-sm"
              />
            </div>

            <div className="flex items-center gap-4">
              <div className="flex-1">
                <label className="text-xs text-muted-foreground mb-1 block">
                  Duração Alvo ({durationInput} segundos)
                </label>
                <input
                  type="range"
                  min={10}
                  max={60}
                  step={1}
                  value={durationInput}
                  onChange={(e) => setDurationInput(Number(e.target.value))}
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
              <Button
                onClick={handleGenerateTimeline}
                disabled={isGenerating}
                className="mt-4 gap-2"
              >
                {isGenerating ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                Gerar Timeline
              </Button>
            </div>

            {/* Presets Rápidos */}
            <div className="space-y-1.5 pt-2 border-t border-border">
              <span className="text-[11px] text-muted-foreground block">
                Presets de Demonstração:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {[
                  "JARVIS Autonomous Core",
                  "SQLite v38 & Zero-Trust",
                  "FreeLLM-Local vs OpenAI",
                  "Lançamento v1.12.0",
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setTopicPrompt(preset);
                    }}
                    className="text-[11px] bg-secondary/60 hover:bg-secondary px-2.5 py-1 rounded border border-border text-foreground transition-colors"
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </Card>

          {/* Lista de Cortes da Timeline */}
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-sm text-foreground">
                  Cortes da Cena ({timeline.cuts.length})
                </h3>
              </div>
              <Button size="sm" variant="outline" onClick={handleAddCut} className="gap-1 text-xs">
                <Plus className="h-3 w-3" /> Adicionar Cena
              </Button>
            </div>

            <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
              {timeline.cuts.map((cut, idx) => {
                const isActive = idx === activeCutIndex;
                return (
                  <div
                    key={cut.id || idx}
                    onClick={() => {
                      setActiveCutIndex(idx);
                      setCurrentTime(cut.in_seconds);
                    }}
                    className={`cursor-pointer rounded-lg border p-3 transition-colors ${
                      isActive
                        ? "border-primary bg-primary/10 ring-1 ring-primary/50"
                        : "border-border bg-background hover:bg-secondary/40"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[10px] font-mono">
                          #{idx + 1}
                        </Badge>
                        <Badge variant="secondary" className="text-[10px] uppercase font-mono">
                          {cut.type}
                        </Badge>
                        <span className="text-xs font-mono text-muted-foreground">
                          {cut.in_seconds}s → {cut.out_seconds}s
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveCut(cut.id);
                        }}
                        className="text-muted-foreground hover:text-destructive p-1"
                        title="Remover cena"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <p className="text-xs text-foreground font-medium mt-1.5 truncate">
                      {cut.text || cut.title || cut.terminalTitle || cut.stat || "Cena sem título"}
                    </p>
                  </div>
                );
              })}
            </div>
          </Card>
        </div>

        {/* Painel Direito: Prévia Visual do Player & Ações de Renderização */}
        <div className="lg:col-span-7 space-y-4">
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                <Tv className="h-4 w-4 text-primary" />
                Player Remotion em Tempo Real
              </h3>
              <div className="flex items-center gap-2 text-xs font-mono text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                <span>
                  {currentTime.toFixed(1)}s / {timeline.duration}s
                </span>
              </div>
            </div>

            {/* Stage Canvas */}
            <div className="relative flex items-center justify-center bg-black/90 rounded-xl overflow-hidden border border-border aspect-video">
              <canvas
                ref={canvasRef}
                width={selectedPipeline.aspectRatio === "9:16" ? 360 : 640}
                height={selectedPipeline.aspectRatio === "9:16" ? 640 : 360}
                className="max-h-full max-w-full object-contain rounded"
              />
            </div>

            {/* Controles do Player */}
            <div className="flex items-center gap-3">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setIsPlaying(!isPlaying)}
                className="gap-1.5"
              >
                {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                {isPlaying ? "Pausar" : "Reproduzir"}
              </Button>

              <input
                type="range"
                min={0}
                max={timeline.duration}
                step={0.1}
                value={currentTime}
                onChange={(e) => {
                  setCurrentTime(Number(e.target.value));
                  if (isPlaying) setIsPlaying(false);
                }}
                className="flex-1 accent-primary cursor-pointer"
              />

              <Button
                onClick={handleRender}
                disabled={isRendering}
                className="gap-2 bg-primary text-primary-foreground hover:bg-primary/90"
              >
                {isRendering ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Clapperboard className="h-4 w-4" />
                )}
                Renderizar MP4
              </Button>
            </div>
          </Card>

          {/* Histórico e Fila de Renderizações */}
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-sm text-foreground">Fila de Renderizações</h3>
              </div>
              <span className="text-xs text-muted-foreground">{jobs.length} vídeos produzidos</span>
            </div>

            {jobs.length === 0 ? (
              <div className="text-center py-6 border border-dashed border-border rounded-lg text-xs text-muted-foreground">
                Nenhum vídeo renderizado ainda. Clique em "Renderizar MP4" para compilar a timeline.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[220px] overflow-y-auto pr-1">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="flex items-center justify-between rounded-lg border border-border bg-background p-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">{job.title}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {job.aspectRatio}
                        </Badge>
                        <Badge
                          variant={
                            job.status === "ready"
                              ? "default"
                              : job.status === "failed"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[10px]"
                        >
                          {job.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground font-mono">
                        ID: {job.id.slice(0, 8)} • Duração: {job.duration}s
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {job.status === "ready" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (job.output_path) {
                              window.open(job.output_path, "_blank");
                            } else {
                              alert(`Vídeo pronto no servidor: ${job.id}`);
                            }
                          }}
                          className="gap-1 h-7 text-xs"
                        >
                          <Download className="h-3.5 w-3.5" /> Baixar
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
