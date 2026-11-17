import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import {
  Coins,
  Download,
  Film,
  Play,
  RefreshCw,
  Sparkles,
  Video,
  Clock,
  CheckCircle2,
  AlertCircle,
  FileVideo,
  Music,
  Mic,
  Sliders,
  ExternalLink,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card } from "@/components/ui/card";
import { api, useBridgeStatus } from "@/lib/bridge";

export const Route = createFileRoute("/money")({
  head: () => ({
    meta: [
      { title: "MoneyPrinter & Vídeo IA — Kayla" },
      {
        name: "description",
        content:
          "Automação de vídeos curtos, roteirização, voz neural Kokoro e geração de receita passiva via MoneyPrinterTurbo (:8081).",
      },
      { property: "og:title", content: "MoneyPrinter & Vídeo IA — Kayla" },
    ],
  }),
  component: MoneyPrinterPage,
});

type MoneyTask = {
  id: string;
  projectId?: string;
  title: string;
  aspectRatio: string;
  status: "queued" | "rendering" | "ready" | "failed" | "cancelled";
  progress: number;
  output_path?: string | null;
  created_at: string;
  error?: string | null;
};

type PipelinePlan = {
  projectId: string;
  videoSubject: string;
  videoScript: string;
  terms: string[];
  durationEstimated: number;
  updated_at: string;
};

const SAMPLE_PRESETS = [
  {
    topic: "3 Fatos Curiosos sobre Inteligência Artificial que Ninguém Conta",
    aspectRatio: "9:16",
    voice: "pt-BR-FranciscaNeural",
    bgm: "upbeat",
  },
  {
    topic: "Como Construir uma Renda Passiva Automatizada em 2026",
    aspectRatio: "9:16",
    voice: "pt-BR-AntonioNeural",
    bgm: "lofi",
  },
  {
    topic: "A Revolução dos Agentes Autônomos Locais",
    aspectRatio: "16:9",
    voice: "pt-BR-FranciscaNeural",
    bgm: "ambient",
  },
];

export function MoneyPrinterPage() {
  const online = useBridgeStatus();
  const [topic, setTopic] = useState<string>("3 Fatos Curiosos sobre Inteligência Artificial");
  const [aspectRatio, setAspectRatio] = useState<"9:16" | "16:9">("9:16");
  const [voice, setVoice] = useState<string>("pt-BR-FranciscaNeural");
  const [bgm, setBgm] = useState<string>("upbeat");
  const [customScript, setCustomScript] = useState<string>("");
  const [currentPlan, setCurrentPlan] = useState<PipelinePlan | null>(null);

  const [isPlanning, setIsPlanning] = useState<boolean>(false);
  const [isRendering, setIsRendering] = useState<boolean>(false);
  const [tasks, setTasks] = useState<MoneyTask[]>([]);
  const [activeTask, setActiveTask] = useState<MoneyTask | null>(null);
  const [feedback, setFeedback] = useState<string>("");
  const [workerHealth, setWorkerHealth] = useState<{ workerOnline: boolean }>({
    workerOnline: false,
  });

  // Consulta saúde do worker MoneyPrinterTurbo
  const checkHealth = useCallback(async () => {
    try {
      const res = await api<{ ok: boolean; workerOnline: boolean }>("/api/money/health");
      if (res) {
        setWorkerHealth({ workerOnline: res.workerOnline });
      }
    } catch {
      setWorkerHealth({ workerOnline: false });
    }
  }, []);

  // Lista artefatos de vídeo
  const loadArtifacts = useCallback(async () => {
    try {
      const res = await api<{ artifacts: MoneyTask[] }>("/api/money/artifacts");
      if (res?.artifacts) {
        setTasks(res.artifacts);
      }
    } catch {
      // Ignora erro offline
    }
  }, []);

  useEffect(() => {
    checkHealth();
    loadArtifacts();
  }, [checkHealth, loadArtifacts]);

  // Polling de tarefas em renderização
  useEffect(() => {
    const active = tasks.find((t) => t.status === "queued" || t.status === "rendering");
    if (!active) return;

    const interval = setInterval(async () => {
      try {
        const res = await api<{ task: MoneyTask }>(`/api/money/status/${active.id}`);
        if (res?.task) {
          setTasks((prev) => prev.map((item) => (item.id === res.task.id ? res.task : item)));
          if (activeTask?.id === res.task.id) {
            setActiveTask(res.task);
          }
        }
      } catch {
        // Ignora falha temporária
      }
    }, 2000);

    return () => clearInterval(interval);
  }, [tasks, activeTask]);

  // 1. Planejar Pipeline Roteirizado (plan_pipeline)
  const handlePlanPipeline = async () => {
    setIsPlanning(true);
    setFeedback("");
    try {
      if (online) {
        // Cria projeto inicial estruturado
        const projRes = await api<{ ok: boolean; project: { id: string } }>("/api/money/command", {
          method: "POST",
          body: JSON.stringify({
            command: "create_project",
            params: {
              name: topic,
              topic,
              aspectRatio,
              voice,
            },
          }),
        });

        if (projRes?.project?.id) {
          const planRes = await api<{ ok: boolean; plan: PipelinePlan }>("/api/money/command", {
            method: "POST",
            body: JSON.stringify({
              command: "plan_pipeline",
              params: {
                projectId: projRes.project.id,
                videoSubject: topic,
                videoScript: customScript || undefined,
                duration: 30,
              },
            }),
          });

          if (planRes?.plan) {
            setCurrentPlan(planRes.plan);
            setFeedback("Roteiro e pipeline estruturado planejados com sucesso!");
          }
        }
      } else {
        // Modo demo local
        const mockPlan: PipelinePlan = {
          projectId: `demo-${Date.now()}`,
          videoSubject: topic,
          videoScript:
            customScript ||
            `1. Você sabia que a IA pode criar vídeos inteiros sem intervenção humana?\n2. Com o MoneyPrinterTurbo e o JARVIS, o pipeline roda 100% no seu hardware.\n3. Zero custo por token e privacidade total garantida!`,
          terms: [topic, "tecnologia", "inteligência artificial"],
          durationEstimated: 25,
          updated_at: new Date().toISOString(),
        };
        setCurrentPlan(mockPlan);
        setFeedback("Roteiro planejado em Modo Demo local!");
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setFeedback(`Erro ao planejar pipeline: ${err.message}`);
    } finally {
      setIsPlanning(false);
    }
  };

  // 2. Renderizar Vídeo Final (render_final)
  const handleRenderFinal = async () => {
    setIsRendering(true);
    setFeedback("");
    try {
      if (online) {
        const renderRes = await api<{ ok: boolean; task: MoneyTask }>("/api/money/command", {
          method: "POST",
          body: JSON.stringify({
            command: "render_final",
            params: {
              projectId: currentPlan?.projectId,
              videoSubject: currentPlan?.videoSubject || topic,
              aspectRatio,
              voice,
              bgmType: bgm,
            },
          }),
        });

        if (renderRes?.task) {
          setTasks((prev) => [renderRes.task, ...prev]);
          setActiveTask(renderRes.task);
          setFeedback(`Renderização iniciada! Task ID: ${renderRes.task.id}`);
        }
      } else {
        // Mock offline
        const mockTask: MoneyTask = {
          id: `task-${Date.now()}`,
          projectId: currentPlan?.projectId || "demo-proj",
          title: currentPlan?.videoSubject || topic,
          aspectRatio,
          status: "ready",
          progress: 100,
          output_path: "storage/moneyprinter/demo/video.mp4",
          created_at: new Date().toISOString(),
        };
        setTasks((prev) => [mockTask, ...prev]);
        setActiveTask(mockTask);
        setFeedback("Vídeo compilado com sucesso (Modo Demo)!");
      }
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      setFeedback(`Erro na renderização: ${err.message}`);
    } finally {
      setIsRendering(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 md:p-8 space-y-6">
      <PageHeader
        title="MoneyPrinter Studio"
        sub="Automação estruturada de vídeos curtos, roteirização, voz sintética e geração de receita passiva via MoneyPrinterTurbo."
      >
        <div className="flex items-center gap-2">
          <Badge variant={workerHealth.workerOnline ? "default" : "outline"} className="gap-1.5">
            <span
              className={`h-2 w-2 rounded-full ${
                workerHealth.workerOnline ? "bg-emerald-400" : "bg-amber-400"
              } animate-pulse`}
            />
            {workerHealth.workerOnline
              ? "Worker MPT Conectado (Porta 8081)"
              : "Fallback Determinístico Local"}
          </Badge>
          <a
            href="http://100.87.104.126:8081"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center rounded-md border border-primary/30 bg-primary/10 px-2.5 text-xs font-medium text-primary hover:bg-primary/20"
          >
            <ExternalLink className="mr-1 h-3.5 w-3.5" />
            Abrir MoneyPrinter (:8081)
          </a>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              checkHealth();
              loadArtifacts();
            }}
            title="Atualizar status"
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

      {/* PAINEL PRINCIPAL: CONFIGURAÇÃO DO VÍDEO & ROTEIRIZAÇÃO */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Lado Esquerdo: Formulário Estruturado */}
        <div className="lg:col-span-6 space-y-4">
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                <Coins className="h-4 w-4 text-primary" />
                1. Configuração do Vídeo & Assunto
              </h3>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                Tema / Assunto do Vídeo
              </label>
              <Input
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Ex: 5 Dicas para Alavancar Produtividade com Agentes"
                className="bg-background text-sm"
              />
            </div>

            {/* Presets Rápidos */}
            <div className="space-y-1.5">
              <span className="text-[11px] text-muted-foreground block">
                Exemplos de Roteiro Viral:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SAMPLE_PRESETS.map((p, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setTopic(p.topic);
                      setAspectRatio(p.aspectRatio as "9:16" | "16:9");
                      setVoice(p.voice);
                      setBgm(p.bgm);
                    }}
                    className="text-[11px] bg-secondary/60 hover:bg-secondary px-2.5 py-1 rounded border border-border text-foreground transition-colors"
                  >
                    {p.topic.slice(0, 36)}...
                  </button>
                ))}
              </div>
            </div>

            {/* Configurações de Mídia */}
            <div className="grid grid-cols-2 gap-3 pt-2 border-t border-border">
              <div>
                <label className="text-xs text-muted-foreground mb-1 block flex items-center gap-1">
                  <Film className="h-3.5 w-3.5 text-primary" /> Proporção
                </label>
                <select
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value as "9:16" | "16:9")}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                >
                  <option value="9:16">Vertical 9:16 (Shorts / Reels / TikTok)</option>
                  <option value="16:9">Horizontal 16:9 (YouTube Padrão)</option>
                </select>
              </div>

              <div>
                <label className="text-xs text-muted-foreground mb-1 block flex items-center gap-1">
                  <Mic className="h-3.5 w-3.5 text-primary" /> Voz Sintética (TTS)
                </label>
                <select
                  value={voice}
                  onChange={(e) => setVoice(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
                >
                  <option value="pt-BR-FranciscaNeural">Francisca (pt-BR Natural Feminina)</option>
                  <option value="pt-BR-AntonioNeural">Antonio (pt-BR Natural Masculino)</option>
                  <option value="pt-BR-YaraNeural">Yara (pt-BR Dinâmica)</option>
                  <option value="en-US-JennyNeural">Jenny (en-US English)</option>
                </select>
              </div>
            </div>

            <div className="pt-2">
              <label className="text-xs text-muted-foreground mb-1 block flex items-center gap-1">
                <Music className="h-3.5 w-3.5 text-primary" /> Música de Fundo (BGM)
              </label>
              <select
                value={bgm}
                onChange={(e) => setBgm(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-xs"
              >
                <option value="upbeat">Upbeat / Dinâmico (Alta Retenção)</option>
                <option value="lofi">Lo-Fi / Relaxante</option>
                <option value="ambient">Ambient / Tecnológico</option>
                <option value="minimal">Minimal / Silencioso</option>
              </select>
            </div>

            <div>
              <label className="text-xs text-muted-foreground mb-1 block">
                Roteiro Personalizado (Opcional - se vazio, a IA gera automaticamente)
              </label>
              <Textarea
                value={customScript}
                onChange={(e) => setCustomScript(e.target.value)}
                placeholder="Insira as linhas do roteiro ou deixe em branco para síntese automática pelo pipeline..."
                rows={3}
                className="bg-background text-xs"
              />
            </div>

            <Button
              onClick={handlePlanPipeline}
              disabled={isPlanning}
              className="w-full gap-2 mt-2"
            >
              {isPlanning ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Sliders className="h-4 w-4" />
              )}
              1. Planejar Pipeline Estruturado
            </Button>
          </Card>
        </div>

        {/* Lado Direito: Visualização do Pipeline Planejado & Disparo */}
        <div className="lg:col-span-6 space-y-4">
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-sm text-foreground flex items-center gap-2">
                <FileVideo className="h-4 w-4 text-primary" />
                2. Execução da Renderização
              </h3>
              {currentPlan && (
                <Badge variant="secondary" className="text-[10px] font-mono">
                  ~{currentPlan.durationEstimated}s
                </Badge>
              )}
            </div>

            {currentPlan ? (
              <div className="space-y-3 rounded-lg border border-border bg-background/80 p-4">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-xs text-foreground">
                    {currentPlan.videoSubject}
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {aspectRatio}
                  </Badge>
                </div>

                <div className="bg-secondary/40 rounded p-2.5 text-xs text-muted-foreground font-mono max-h-36 overflow-y-auto whitespace-pre-wrap">
                  {currentPlan.videoScript}
                </div>

                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Sparkles className="h-3.5 w-3.5 text-primary" />
                  <span>Termos-chave: {currentPlan.terms.join(", ")}</span>
                </div>

                <Button
                  onClick={handleRenderFinal}
                  disabled={isRendering}
                  className="w-full gap-2 bg-primary text-primary-foreground hover:bg-primary/90 mt-2"
                >
                  {isRendering ? (
                    <RefreshCw className="h-4 w-4 animate-spin" />
                  ) : (
                    <Play className="h-4 w-4" />
                  )}
                  2. Compilar & Renderizar Vídeo Final
                </Button>
              </div>
            ) : (
              <div className="text-center py-10 border border-dashed border-border rounded-lg text-xs text-muted-foreground space-y-2">
                <Clock className="h-6 w-6 text-muted-foreground mx-auto" />
                <p>Nenhum pipeline planejado no momento.</p>
                <p className="text-[11px]">
                  Clique em "Planejar Pipeline Estruturado" para gerar o roteiro e as cenas.
                </p>
              </div>
            )}
          </Card>

          {/* Histórico e Fila de Vídeos */}
          <Card className="p-5 border-border bg-card/80 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Film className="h-4 w-4 text-primary" />
                <h3 className="font-semibold text-sm text-foreground">
                  Artefatos & Histórico ({tasks.length})
                </h3>
              </div>
              <span className="text-xs text-muted-foreground">Salvos no storage padrão</span>
            </div>

            {tasks.length === 0 ? (
              <div className="text-center py-6 border border-dashed border-border rounded-lg text-xs text-muted-foreground">
                Nenhum vídeo produzido ainda. Os vídeos concluídos serão exibidos aqui.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[240px] overflow-y-auto pr-1">
                {tasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between rounded-lg border border-border bg-background p-3 text-xs"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground truncate max-w-[200px]">
                          {task.title}
                        </span>
                        <Badge variant="outline" className="text-[10px]">
                          {task.aspectRatio}
                        </Badge>
                        <Badge
                          variant={
                            task.status === "ready"
                              ? "default"
                              : task.status === "failed"
                                ? "destructive"
                                : "secondary"
                          }
                          className="text-[10px]"
                        >
                          {task.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-muted-foreground font-mono">
                        ID: {task.id.slice(0, 8)} • Progresso: {task.progress}%
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      {task.status === "ready" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            if (task.output_path) {
                              window.open(task.output_path, "_blank");
                            } else {
                              alert(`Vídeo pronto: ${task.id}`);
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
