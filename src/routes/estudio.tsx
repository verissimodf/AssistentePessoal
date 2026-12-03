import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  Clapperboard,
  Download,
  Film,
  ImageIcon,
  Loader2,
  RefreshCw,
  Scissors,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Avatar3D } from "@/components/Avatar3D";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, bridgeUrl, ping } from "@/lib/bridge";
import { toast } from "sonner";

export const Route = createFileRoute("/estudio")({
  head: () => ({
    meta: [
      { title: "Estúdio — Jarvis" },
      {
        name: "description",
        content:
          "Geração local de imagens e clipes, com galeria autenticada, corte e publicação D9.",
      },
    ],
  }),
  component: StudioPage,
});

type Model = { id: string; configured: boolean; available: boolean };
type StudioStatus = {
  configured: boolean;
  engine: string;
  bin: string | null;
  binOk: boolean;
  models: Model[];
  defaultModel: string | null;
  limits: { minSide: number; maxSide: number; maxPrompt: number; timeoutMs: number };
};
type Job = {
  id: string;
  model: string;
  prompt: string;
  negativePrompt: string;
  width: number;
  height: number;
  steps: number;
  seed: number | null;
  status: "queued" | "processing" | "ready" | "failed" | "cancelled";
  assetId: string | null;
  error: string | null;
  createdAt: string;
};
type AssetMeta = {
  duration?: number;
  presetId?: string;
  model?: string;
  edit?: { sourceAssetId: string; startSeconds: number; endSeconds: number };
};
type Asset = {
  id: string;
  jobId: string | null;
  videoJobId?: string | null;
  kind: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  meta?: AssetMeta;
  createdAt: string;
};
type VideoPreset = {
  id: string;
  label: string;
  modelType: string;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  steps: number;
  minVramGb: number;
  available: boolean;
  reason: string | null;
};
type VideoStatus = {
  configured: boolean;
  engine: string;
  transport: string;
  readiness: {
    ready: boolean;
    mode: string | null;
    gpu: { name: string; totalMb: number; freeMb: number; driver: string } | null;
    reasons: string[];
  };
  presets: VideoPreset[];
  limits: { maxPrompt: number; minClipSeconds: number; maxEditSeconds: number; timeoutMs: number };
};
type VideoJob = {
  id: string;
  presetId: string;
  model: string | null;
  prompt: string;
  seed: number | null;
  sourceAssetId: string;
  status:
    | "queued"
    | "running"
    | "validating"
    | "cancelling"
    | "ready"
    | "failed"
    | "cancelled"
    | "interrupted";
  phase: string | null;
  step: number | null;
  totalSteps: number | null;
  percent: number | null;
  attempts: number;
  assetId: string | null;
  error: string | null;
  createdAt: string;
};

const SIDES = [512, 768, 1024];
const ACTIVE_VIDEO = ["queued", "running", "validating", "cancelling"];
const RETRYABLE = ["failed", "cancelled", "interrupted"];

const newKey = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.round(Math.random() * 1e9)}`;

function StudioPage() {
  const [mode, setMode] = useState<"image" | "video">("image");
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [videoStatus, setVideoStatus] = useState<VideoStatus | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [videoJobs, setVideoJobs] = useState<VideoJob[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [prompt, setPrompt] = useState("");
  const [negative, setNegative] = useState("");
  const [model, setModel] = useState("");
  const [width, setWidth] = useState(1024);
  const [height, setHeight] = useState(1024);
  const [steps, setSteps] = useState(4);
  const [seed, setSeed] = useState("");
  const [videoPrompt, setVideoPrompt] = useState("");
  const [videoPreset, setVideoPreset] = useState("");
  const [videoSource, setVideoSource] = useState("");
  const [videoSeed, setVideoSeed] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editStart, setEditStart] = useState("0");
  const [editEnd, setEditEnd] = useState("2");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [selectedAssets, setSelectedAssets] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!(await ping())) {
      setOnline(false);
      return;
    }
    setOnline(true);
    try {
      const [s, j, a, v, vj] = await Promise.all([
        api<{ studio: StudioStatus }>("/api/studio/status"),
        api<{ jobs: Job[] }>("/api/studio/jobs"),
        api<{ assets: Asset[] }>("/api/studio/assets"),
        api<{ video: VideoStatus }>("/api/studio/video/status"),
        api<{ jobs: VideoJob[] }>("/api/studio/video/jobs"),
      ]);
      setStatus(s.studio);
      setJobs(j.jobs || []);
      setAssets(a.assets || []);
      setVideoStatus(v.video);
      setVideoJobs(vj.jobs || []);
      setModel((prev) => prev || s.studio.defaultModel || "");
      setVideoPreset((prev) => prev || v.video.presets.find((p) => p.available)?.id || "");
      setError("");
    } catch (e) {
      setError(String(e));
    }
  }, []);

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 4000);
    return () => clearInterval(id);
  }, [load]);

  const createdUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    const loadMedia = async () => {
      for (const asset of assets) {
        if (urls[asset.id]) continue;
        try {
          const r = await fetch(`${bridgeUrl()}/api/studio/assets/${asset.id}`, {
            credentials: "include",
          });
          if (!r.ok) continue;
          const url = URL.createObjectURL(await r.blob());
          createdUrlsRef.current.push(url);
          if (!cancelled) setUrls((prev) => ({ ...prev, [asset.id]: url }));
        } catch {
          /* asset indisponível */
        }
      }
    };
    void loadMedia();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets]);

  // Revoga URLs acumuladas apenas na desmontagem do componente
  useEffect(() => {
    const urlsSet = createdUrlsRef.current;
    return () => {
      for (const url of urlsSet) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore already-revoked object URLs
        }
      }
    };
  }, []);

  const handleDownloadAsset = async (asset: Asset) => {
    try {
      let downloadUrl = urls[asset.id];
      let needsRevoke = false;
      if (!downloadUrl) {
        const r = await fetch(`${bridgeUrl()}/api/studio/assets/${asset.id}`, {
          credentials: "include",
        });
        if (!r.ok) throw new Error(`Falha no download (${r.status})`);
        const blob = await r.blob();
        downloadUrl = URL.createObjectURL(blob);
        needsRevoke = true;
      }
      const a = document.createElement("a");
      a.href = downloadUrl;
      a.download = asset.name || `asset-${asset.id}.${asset.kind === "video" ? "mp4" : "png"}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (needsRevoke) {
        setTimeout(() => {
          try {
            URL.revokeObjectURL(downloadUrl);
          } catch {
            // ignore already-revoked object URLs
          }
        }, 15_000);
      }
      toast.success("Download iniciado com sucesso!");
    } catch (err: unknown) {
      toast.error(`Erro ao baixar arquivo: ${String((err as Error)?.message || err)}`);
    }
  };

  const toggleSelectAsset = (id: string) => {
    setSelectedAssets((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllAssets = () => {
    setSelectedAssets(new Set(assets.map((a) => a.id)));
  };

  const deselectAllAssets = () => {
    setSelectedAssets(new Set());
  };

  const deleteAsset = async (id: string) => {
    try {
      await api(`/api/studio/assets/${id}`, { method: "DELETE" });
      setSelectedAssets((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
      await load();
      toast.success("Ativo excluído com sucesso.");
    } catch (e) {
      toast.error(`Erro ao excluir ativo: ${String((e as Error)?.message || e)}`);
    }
  };

  const deleteSelectedAssets = async () => {
    if (selectedAssets.size === 0) return;
    try {
      for (const id of Array.from(selectedAssets)) {
        await api(`/api/studio/assets/${id}`, { method: "DELETE" }).catch(() => null);
      }
      setSelectedAssets(new Set());
      await load();
      toast.success("Ativos selecionados foram excluídos.");
    } catch (e) {
      toast.error(`Erro ao excluir ativos: ${String((e as Error)?.message || e)}`);
    }
  };

  const deleteJob = async (id: string) => {
    try {
      await api(`/api/studio/jobs/${id}`, { method: "DELETE" });
      await load();
      toast.success("Job excluído com sucesso.");
    } catch (e) {
      toast.error(`Erro ao excluir job: ${String((e as Error)?.message || e)}`);
    }
  };

  const clearFailedJobs = async () => {
    try {
      const res = await api<{ cleared: number }>("/api/studio/jobs/clear-failed", {
        method: "POST",
      });
      await load();
      toast.success(`${res.cleared} job(s) com falha foram limpos.`);
    } catch (e) {
      toast.error(`Erro ao limpar jobs com falha: ${String((e as Error)?.message || e)}`);
    }
  };

  const deleteVidJob = async (id: string) => {
    try {
      await api(`/api/studio/video/jobs/${id}`, { method: "DELETE" });
      await load();
      toast.success("Job de vídeo excluído.");
    } catch (e) {
      toast.error(`Erro ao excluir job de vídeo: ${String((e as Error)?.message || e)}`);
    }
  };

  const clearFailedVidJobs = async () => {
    try {
      const res = await api<{ cleared: number }>("/api/studio/video/jobs/clear-failed", {
        method: "POST",
      });
      await load();
      toast.success(`${res.cleared} job(s) de vídeo com falha foram limpos.`);
    } catch (e) {
      toast.error(`Erro ao limpar jobs de vídeo: ${String((e as Error)?.message || e)}`);
    }
  };

  const generate = async () => {
    setBusy(true);
    setError("");
    try {
      await api("/api/studio/jobs", {
        method: "POST",
        body: JSON.stringify({
          prompt,
          negativePrompt: negative,
          model,
          width,
          height,
          steps,
          seed: seed === "" ? null : Number(seed),
        }),
      });
      setPrompt("");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const generateVideo = async () => {
    setBusy(true);
    setError("");
    try {
      await api("/api/studio/video/jobs", {
        method: "POST",
        body: JSON.stringify({
          sourceAssetId: videoSource,
          presetId: videoPreset,
          prompt: videoPrompt,
          seed: videoSeed === "" ? null : Number(videoSeed),
          idempotencyKey: newKey(),
        }),
      });
      setVideoPrompt("");
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const uploadPhoto = async (file: File | null | undefined) => {
    if (!file) return;
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file, file.name || "foto");
      const res = await api<{ asset: { id: string } }>("/api/studio/assets", {
        method: "POST",
        body: form,
      });
      setVideoSource(res.asset.id);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setUploading(false);
    }
  };

  const cancel = async (id: string) => {
    try {
      await api(`/api/studio/jobs/${id}/cancel`, { method: "POST", body: JSON.stringify({}) });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const cancelVideo = async (id: string) => {
    try {
      await api(`/api/studio/video/jobs/${id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const retryVideo = async (id: string) => {
    try {
      await api(`/api/studio/video/jobs/${id}/retry`, { method: "POST", body: JSON.stringify({}) });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const trim = async (asset: Asset) => {
    setBusy(true);
    setError("");
    try {
      await api(`/api/studio/assets/${asset.id}/trim`, {
        method: "POST",
        body: JSON.stringify({
          startSeconds: Number(editStart),
          endSeconds: Number(editEnd),
        }),
      });
      setEditing(null);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const active = useMemo(
    () => jobs.filter((j) => j.status === "queued" || j.status === "processing").length,
    [jobs],
  );
  const activeVideo = useMemo(
    () => videoJobs.filter((j) => ACTIVE_VIDEO.includes(j.status)).length,
    [videoJobs],
  );
  const images = useMemo(() => assets.filter((a) => a.kind === "image"), [assets]);
  const videoPresetInfo = videoStatus?.presets.find((p) => p.id === videoPreset) || null;
  const canGenerateVideo =
    !!videoStatus?.configured &&
    !!videoStatus.readiness.ready &&
    !!videoPresetInfo?.available &&
    !!videoSource &&
    !!videoPrompt.trim();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Estúdio"
        sub="Imagens e clipes gerados na própria máquina, com galeria autenticada, corte e publicação D9."
      />

      <div className="flex flex-wrap gap-2">
        <Button
          variant={mode === "image" ? "default" : "outline"}
          size="sm"
          onClick={() => setMode("image")}
        >
          <ImageIcon className="h-4 w-4" /> Imagem
        </Button>
        <Button
          variant={mode === "video" ? "default" : "outline"}
          size="sm"
          onClick={() => setMode("video")}
        >
          <Clapperboard className="h-4 w-4" /> Imagem para vídeo
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr),20rem]">
        <div className="hud-panel space-y-3 p-4">
          {mode === "image" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-display flex items-center gap-2">
                  <Wand2 className="h-4 w-4 text-primary" /> Gerar imagem
                </div>
                <Badge variant={status?.configured ? "default" : "secondary"}>
                  {status?.configured ? "motor local pronto" : "motor indisponível"}
                </Badge>
              </div>
              {!status?.configured && (
                <p className="text-xs text-destructive">
                  O motor não está configurado (STUDIO_SD_BIN + modelo). A geração falha fechada —
                  nada é simulado.
                </p>
              )}
              <Textarea
                placeholder="Descreva a imagem (até 2000 caracteres)…"
                value={prompt}
                maxLength={status?.limits.maxPrompt ?? 2000}
                onChange={(e) => setPrompt(e.target.value)}
                rows={3}
              />
              <Input
                placeholder="Prompt negativo (opcional)"
                value={negative}
                onChange={(e) => setNegative(e.target.value)}
              />
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-muted-foreground">
                  Modelo
                  <select
                    className="mt-1 block rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {(status?.models || []).map((m) => (
                      <option key={m.id} value={m.id} disabled={!m.available}>
                        {m.id}
                        {m.available ? "" : " (indisponível)"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-muted-foreground">
                  Largura
                  <select
                    className="mt-1 block rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                    value={width}
                    onChange={(e) => setWidth(Number(e.target.value))}
                  >
                    {SIDES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-muted-foreground">
                  Altura
                  <select
                    className="mt-1 block rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                    value={height}
                    onChange={(e) => setHeight(Number(e.target.value))}
                  >
                    {SIDES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-muted-foreground">
                  Passos
                  <Input
                    className="mt-1 w-20"
                    type="number"
                    min={1}
                    max={50}
                    value={steps}
                    onChange={(e) => setSteps(Number(e.target.value))}
                  />
                </label>
                <label className="text-xs text-muted-foreground">
                  Seed
                  <Input
                    className="mt-1 w-28"
                    placeholder="aleatória"
                    value={seed}
                    onChange={(e) => setSeed(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                </label>
                <Button onClick={generate} disabled={busy || !status?.configured || !prompt.trim()}>
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Sparkles className="h-4 w-4" />
                  )}
                  Gerar
                </Button>
                <Button variant="outline" onClick={() => void load()}>
                  <RefreshCw className="h-4 w-4" /> Atualizar
                </Button>
              </div>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-display flex items-center gap-2">
                  <Film className="h-4 w-4 text-primary" /> Imagem para vídeo
                </div>
                <Badge variant={videoStatus?.readiness.ready ? "default" : "secondary"}>
                  {videoStatus?.configured
                    ? videoStatus.readiness.ready
                      ? "WanGP pronto"
                      : "WanGP indisponível"
                    : "provedor desligado"}
                </Badge>
              </div>
              {!videoStatus?.configured && (
                <p className="text-xs text-destructive">
                  O provedor de vídeo está desligado. Configure WANGP_WORKER_URL e
                  WANGP_WORKER_TOKEN no serviço local — nada é simulado.
                </p>
              )}
              {videoStatus?.configured && !videoStatus.readiness.ready && (
                <p className="text-xs text-destructive">
                  Worker sem prontidão:{" "}
                  {videoStatus.readiness.reasons.join(", ") || "motivo desconhecido"}.
                </p>
              )}
              <div className="space-y-1">
                <label className="block text-xs text-muted-foreground">
                  Imagem de referência
                  <select
                    className="mt-1 block w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                    value={videoSource}
                    onChange={(e) => setVideoSource(e.target.value)}
                  >
                    <option value="">Selecione uma imagem da sua galeria…</option>
                    {images.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} · {a.width}×{a.height}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border px-2 py-1 text-xs hover:bg-accent">
                  {uploading ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {uploading ? "Enviando foto…" : "Enviar foto do dispositivo"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={uploading}
                    onChange={(e) => {
                      void uploadPhoto(e.target.files?.[0]);
                      e.currentTarget.value = "";
                    }}
                  />
                </label>
                <p className="text-[11px] text-muted-foreground">
                  PNG, JPEG ou WebP até 25 MB. A foto é convertida para PNG, tem os metadados
                  removidos e fica só na sua galeria.
                </p>
              </div>
              {images.length === 0 && (
                <p className="text-xs text-muted-foreground">
                  Gere uma imagem ou envie uma foto do dispositivo: o clipe usa uma imagem que
                  pertence a você.
                </p>
              )}
              <Textarea
                placeholder="Descreva a cena, o movimento e o som (até 2000 caracteres)…"
                value={videoPrompt}
                maxLength={videoStatus?.limits.maxPrompt ?? 2000}
                onChange={(e) => setVideoPrompt(e.target.value)}
                rows={3}
              />
              <div className="flex flex-wrap items-end gap-3">
                <label className="text-xs text-muted-foreground">
                  Preset
                  <select
                    className="mt-1 block rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                    value={videoPreset}
                    onChange={(e) => setVideoPreset(e.target.value)}
                  >
                    {(videoStatus?.presets || []).map((p) => (
                      <option key={p.id} value={p.id} disabled={!p.available}>
                        {p.label}
                        {p.available ? "" : " (indisponível)"}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs text-muted-foreground">
                  Seed
                  <Input
                    className="mt-1 w-28"
                    placeholder="aleatória"
                    value={videoSeed}
                    onChange={(e) => setVideoSeed(e.target.value.replace(/[^0-9]/g, ""))}
                  />
                </label>
                <Button onClick={generateVideo} disabled={busy || !canGenerateVideo}>
                  {busy ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Clapperboard className="h-4 w-4" />
                  )}
                  Gerar clipe
                </Button>
                <Button variant="outline" onClick={() => void load()}>
                  <RefreshCw className="h-4 w-4" /> Atualizar
                </Button>
              </div>
              {videoPresetInfo && (
                <p className="text-xs text-muted-foreground">
                  {videoPresetInfo.width}×{videoPresetInfo.height} · {videoPresetInfo.fps}fps ·{" "}
                  {videoPresetInfo.durationSeconds}s · {videoPresetInfo.steps} passos ·{" "}
                  {videoPresetInfo.modelType} · VRAM mín. {videoPresetInfo.minVramGb} GB
                </p>
              )}
              <p className="text-xs text-muted-foreground">
                Clipes gerados localmente com{" "}
                <a
                  className="text-primary hover:underline"
                  href="https://github.com/deepbeepmeep/WanGP"
                  target="_blank"
                  rel="noreferrer"
                >
                  WanGP
                </a>{" "}
                (WanGP Community License 2.0). Uso próprio/interno.
              </p>
            </>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!online && <p className="text-xs text-muted-foreground">Serviço local offline.</p>}
        </div>

        <div className="hud-panel holo-frame relative overflow-hidden p-4">
          <div className="h-40 w-full">
            <Avatar3D state={active + activeVideo > 0 ? "thinking" : "idle"} />
          </div>
          <div className="relative z-10 mt-2 text-center">
            <div className="hud-label">Reactor</div>
            <p className="text-xs text-muted-foreground">
              {active + activeVideo > 0
                ? `${active} imagem(ns) e ${activeVideo} clipe(s) em execução`
                : "núcleo em repouso"}
            </p>
          </div>
        </div>
      </div>

      {videoJobs.length > 0 && (
        <div className="hud-panel divide-y divide-border/60">
          <div className="flex items-center justify-between p-4">
            <div className="font-display flex items-center gap-2">
              <Clapperboard className="h-4 w-4 text-primary" /> Clipes
            </div>
            <div className="flex items-center gap-2">
              {videoJobs.some((j) => j.status === "failed") && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void clearFailedVidJobs()}
                  className="h-7 text-xs border-destructive/40 text-destructive hover:bg-destructive/10"
                >
                  <Trash2 className="mr-1 h-3 w-3" /> Limpar Falhas
                </Button>
              )}
              <span className="text-xs text-muted-foreground">{videoJobs.length} registro(s)</span>
            </div>
          </div>
          {videoJobs.slice(0, 20).map((job) => (
            <div key={job.id} className="space-y-2 p-3">
              <div className="flex flex-wrap items-center gap-3">
                <Badge variant={job.status === "ready" ? "default" : "secondary"}>
                  {job.status}
                </Badge>
                <span className="min-w-0 flex-1 truncate text-sm">{job.prompt}</span>
                <span className="text-xs text-muted-foreground">
                  {job.presetId} · tentativa {job.attempts}
                  {job.seed !== null ? ` · seed ${job.seed}` : ""}
                </span>
                {ACTIVE_VIDEO.includes(job.status) && (
                  <Button size="sm" variant="outline" onClick={() => void cancelVideo(job.id)}>
                    <Square className="h-3 w-3" /> Cancelar
                  </Button>
                )}
                {RETRYABLE.includes(job.status) && (
                  <Button size="sm" variant="outline" onClick={() => void retryVideo(job.id)}>
                    <RefreshCw className="h-3 w-3" /> Tentar de novo
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void deleteVidJob(job.id)}
                  className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer"
                  title="Excluir job de clipe"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
              {ACTIVE_VIDEO.includes(job.status) && (
                <div className="flex items-center gap-2">
                  <div className="h-1.5 flex-1 overflow-hidden rounded bg-muted">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${job.percent ?? 0}%` }}
                    />
                  </div>
                  <span className="w-40 text-right text-xs text-muted-foreground">
                    {job.phase || "na fila"}
                    {job.step !== null && job.totalSteps !== null
                      ? ` · ${job.step}/${job.totalSteps}`
                      : ""}
                    {job.percent !== null ? ` · ${job.percent}%` : ""}
                  </span>
                </div>
              )}
              {job.error && <span className="text-xs text-destructive">{job.error}</span>}
            </div>
          ))}
        </div>
      )}

      <div className="hud-panel divide-y divide-border/60">
        <div className="flex items-center justify-between p-4">
          <div className="font-display">Jobs de imagem</div>
          <div className="flex items-center gap-2">
            {jobs.some((j) => j.status === "failed") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => void clearFailedJobs()}
                className="h-7 text-xs border-destructive/40 text-destructive hover:bg-destructive/10"
              >
                <Trash2 className="mr-1 h-3 w-3" /> Limpar Falhas
              </Button>
            )}
            <span className="text-xs text-muted-foreground">{jobs.length} registro(s)</span>
          </div>
        </div>
        {jobs.length === 0 && (
          <p className="p-4 text-sm text-muted-foreground">Nenhum job ainda.</p>
        )}
        {jobs.slice(0, 20).map((job) => (
          <div key={job.id} className="flex flex-wrap items-center gap-3 p-3">
            <Badge variant={job.status === "ready" ? "default" : "secondary"}>{job.status}</Badge>
            <span className="min-w-0 flex-1 truncate text-sm">{job.prompt}</span>
            <span className="text-xs text-muted-foreground">
              {job.width}×{job.height} · {job.model} · {job.steps} passos
              {job.seed !== null ? ` · seed ${job.seed}` : ""}
            </span>
            {job.error && <span className="text-xs text-destructive">{job.error}</span>}
            {(job.status === "queued" || job.status === "processing") && (
              <Button size="sm" variant="outline" onClick={() => void cancel(job.id)}>
                <Square className="h-3 w-3" /> Cancelar
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => void deleteJob(job.id)}
              className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer"
              title="Excluir job de imagem"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        ))}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="font-display flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-primary" /> Galeria ({assets.length})
          </div>
          {assets.length > 0 && (
            <div className="flex items-center gap-2">
              {selectedAssets.size > 0 ? (
                <>
                  <span className="text-xs text-muted-foreground">
                    {selectedAssets.size} selecionado(s)
                  </span>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={() => void deleteSelectedAssets()}
                    className="h-7 text-xs"
                  >
                    <Trash2 className="mr-1 h-3 w-3" /> Excluir selecionados
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={deselectAllAssets}
                    className="h-7 text-xs"
                  >
                    Desmarcar
                  </Button>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={selectAllAssets}
                  className="h-7 text-xs"
                >
                  <CheckSquare className="mr-1 h-3 w-3" /> Selecionar todos
                </Button>
              )}
            </div>
          )}
        </div>
        {assets.length === 0 ? (
          <p className="hud-panel p-4 text-sm text-muted-foreground">Nenhum ativo gerado.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {assets.map((asset) => {
              const isSelected = selectedAssets.has(asset.id);
              return (
                <div
                  key={asset.id}
                  className={`hud-panel relative overflow-hidden transition-all ${
                    isSelected ? "ring-2 ring-primary border-primary" : ""
                  }`}
                >
                  {/* Checkbox de seleção */}
                  <div className="absolute top-2 left-2 z-10">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelectAsset(asset.id);
                      }}
                      className={`h-6 w-6 rounded border flex items-center justify-center transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-primary border-primary text-primary-foreground"
                          : "bg-background/80 border-border/80 hover:bg-background"
                      }`}
                      title={isSelected ? "Desmarcar" : "Selecionar"}
                    >
                      {isSelected ? (
                        <CheckSquare className="h-4 w-4" />
                      ) : (
                        <Square className="h-4 w-4 text-muted-foreground/60" />
                      )}
                    </button>
                  </div>

                  {asset.kind === "video" ? (
                    urls[asset.id] ? (
                      <video
                        src={urls[asset.id]}
                        controls
                        preload="metadata"
                        className="aspect-video w-full bg-black object-contain"
                      />
                    ) : (
                      <div className="flex aspect-video items-center justify-center text-xs text-muted-foreground">
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" /> carregando
                      </div>
                    )
                  ) : urls[asset.id] ? (
                    <img
                      src={urls[asset.id]}
                      alt={asset.name}
                      className="aspect-square w-full object-cover"
                    />
                  ) : (
                    <div className="flex aspect-square items-center justify-center text-xs text-muted-foreground">
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" /> carregando
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 p-2 text-xs">
                    <span className="truncate">{asset.name}</span>
                    <span className="text-muted-foreground">
                      {asset.width}×{asset.height}
                      {asset.meta?.duration ? ` · ${asset.meta.duration.toFixed(1)}s` : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 p-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleDownloadAsset(asset)}
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline cursor-pointer bg-transparent border-0 p-0 font-medium"
                      >
                        <Download className="h-3 w-3" /> Baixar
                      </button>
                      {asset.kind === "video" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditing(asset.id);
                            setEditStart("0");
                            setEditEnd(String(Math.min(2, asset.meta?.duration ?? 2)));
                          }}
                        >
                          <Scissors className="h-3 w-3" /> Usar na edição
                        </Button>
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => void deleteAsset(asset.id)}
                      className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer"
                      title="Excluir ativo"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  {editing === asset.id && (
                    <div className="space-y-2 border-t border-border/60 p-2">
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="text-xs text-muted-foreground">
                          Início (s)
                          <Input
                            className="mt-1 w-20"
                            type="number"
                            min={0}
                            step={0.1}
                            value={editStart}
                            onChange={(e) => setEditStart(e.target.value)}
                          />
                        </label>
                        <label className="text-xs text-muted-foreground">
                          Fim (s)
                          <Input
                            className="mt-1 w-20"
                            type="number"
                            min={0}
                            step={0.1}
                            value={editEnd}
                            onChange={(e) => setEditEnd(e.target.value)}
                          />
                        </label>
                        <Button size="sm" onClick={() => void trim(asset)} disabled={busy}>
                          {busy ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : (
                            <Scissors className="h-3 w-3" />
                          )}
                          Cortar
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => setEditing(null)}>
                          Fechar
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        O corte vira um novo ativo; o clipe original continua disponível.
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
