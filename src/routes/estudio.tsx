import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ImageIcon, Loader2, RefreshCw, Sparkles, Square, Wand2 } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Avatar3D } from "@/components/Avatar3D";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, bridgeUrl, ping } from "@/lib/bridge";

export const Route = createFileRoute("/estudio")({
  head: () => ({
    meta: [
      { title: "Estúdio — Jarvis" },
      {
        name: "description",
        content: "Geração de imagens local com stable-diffusion.cpp e galeria autenticada.",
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
type Asset = {
  id: string;
  jobId: string | null;
  kind: string;
  name: string;
  mime: string;
  bytes: number;
  width: number | null;
  height: number | null;
  createdAt: string;
};

const SIDES = [512, 768, 1024];

function StudioPage() {
  const [status, setStatus] = useState<StudioStatus | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [prompt, setPrompt] = useState("");
  const [negative, setNegative] = useState("");
  const [model, setModel] = useState("");
  const [width, setWidth] = useState(512);
  const [height, setHeight] = useState(512);
  const [steps, setSteps] = useState(4);
  const [seed, setSeed] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [online, setOnline] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    if (!(await ping())) {
      setOnline(false);
      return;
    }
    setOnline(true);
    try {
      const [s, j, a] = await Promise.all([
        api<{ studio: StudioStatus }>("/api/studio/status"),
        api<{ jobs: Job[] }>("/api/studio/jobs"),
        api<{ assets: Asset[] }>("/api/studio/assets"),
      ]);
      setStatus(s.studio);
      setJobs(j.jobs || []);
      setAssets(a.assets || []);
      setModel((prev) => prev || s.studio.defaultModel || "");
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

  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    const loadImages = async () => {
      for (const asset of assets) {
        if (urls[asset.id]) continue;
        try {
          const r = await fetch(`${bridgeUrl()}/api/studio/assets/${asset.id}`, {
            credentials: "include",
          });
          if (!r.ok) continue;
          const url = URL.createObjectURL(await r.blob());
          created.push(url);
          if (!cancelled) setUrls((prev) => ({ ...prev, [asset.id]: url }));
        } catch {
          /* asset indisponível */
        }
      }
    };
    void loadImages();
    return () => {
      cancelled = true;
      for (const url of created) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assets]);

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

  const cancel = async (id: string) => {
    try {
      await api(`/api/studio/jobs/${id}/cancel`, { method: "POST", body: JSON.stringify({}) });
      await load();
    } catch (e) {
      setError(String(e));
    }
  };

  const active = useMemo(
    () => jobs.filter((j) => j.status === "queued" || j.status === "processing").length,
    [jobs],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Estúdio"
        sub="Imagens geradas na própria máquina (stable-diffusion.cpp), com galeria autenticada e publicação D9."
      />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr),20rem]">
        <div className="hud-panel space-y-3 p-4">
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
              O motor não está configurado (STUDIO_SD_BIN + modelo). A geração falha fechada — nada
              é simulado.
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
          {error && <p className="text-sm text-destructive">{error}</p>}
          {!online && <p className="text-xs text-muted-foreground">Serviço local offline.</p>}
        </div>

        <div className="hud-panel holo-frame relative overflow-hidden p-4">
          <div className="h-40 w-full">
            <Avatar3D state={active ? "thinking" : "idle"} />
          </div>
          <div className="relative z-10 mt-2 text-center">
            <div className="hud-label">Reactor</div>
            <p className="text-xs text-muted-foreground">
              {active ? `${active} job(s) em execução` : "núcleo em repouso"}
            </p>
          </div>
        </div>
      </div>

      <div className="hud-panel divide-y divide-border/60">
        <div className="flex items-center justify-between p-4">
          <div className="font-display">Jobs</div>
          <span className="text-xs text-muted-foreground">{jobs.length} registro(s)</span>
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
            {job.error && (
              <span className="text-xs text-destructive">
                {job.error === "portal_timeout"
                  ? "Tempo limite do portal; o motor pode ainda estar ocupado"
                  : job.error}
              </span>
            )}
            {(job.status === "queued" || job.status === "processing") && (
              <Button size="sm" variant="outline" onClick={() => void cancel(job.id)}>
                <Square className="h-3 w-3" /> Cancelar
              </Button>
            )}
          </div>
        ))}
      </div>

      <div className="space-y-3">
        <div className="font-display flex items-center gap-2">
          <ImageIcon className="h-4 w-4 text-primary" /> Galeria
        </div>
        {assets.length === 0 ? (
          <p className="hud-panel p-4 text-sm text-muted-foreground">Nenhuma imagem gerada.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {assets.map((asset) => (
              <div key={asset.id} className="hud-panel overflow-hidden">
                {urls[asset.id] ? (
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
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
