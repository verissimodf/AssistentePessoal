import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, RefreshCw, Upload, Video } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { api, bridgeUrl } from "@/lib/bridge";
import { SocialPublishPanel } from "@/components/SocialPublishPanel";

export const Route = createFileRoute("/tutoriais")({
  head: () => ({
    meta: [
      { title: "Tutoriais — Jarvis" },
      { name: "description", content: "Ledger visual de tutoriais locais com prévia autenticada." },
    ],
  }),
  component: TutorialsPage,
});

type Tutorial = {
  id: string;
  status: "queued" | "processing" | "ready" | "failed" | "cancelled";
  source: {
    name: string;
    durationSeconds: number | null;
    width: number | null;
    height: number | null;
  };
  package?: {
    title?: string;
    summary?: string;
    chapters?: Array<{ start: number; end: number; title: string }>;
    short?: { hook: string; script: string; cta: string };
    caption?: { text: string };
    thumbnail?: { atSeconds: number; text: string; file?: string | null };
  };
  engine?: { transcript?: string; fixture?: boolean };
  error?: string | null;
  createdAt: string;
  updatedAt: string;
};

const fmt = (s?: number | null) => {
  if (!s && s !== 0) return "—";
  const n = Math.max(0, Math.round(Number(s)));
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
};

export function TutorialsPage() {
  const [items, setItems] = useState<Tutorial[]>([]);
  const [selected, setSelected] = useState<Tutorial | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [thumbUrl, setThumbUrl] = useState("");
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = async () => {
    try {
      const data = await api<{ tutorials: Tutorial[] }>("/api/tutorials");
      setItems(data.tutorials || []);
      setSelected((prev) =>
        prev ? (data.tutorials || []).find((t) => t.id === prev.id) || prev : prev,
      );
      setError("");
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 4000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let revokedVideo = "";
    let revokedThumb = "";
    if (!selected) {
      setVideoUrl("");
      setThumbUrl("");
      return;
    }
    const loadMedia = async () => {
      if (selected.status !== "ready") return;
      try {
        const r = await fetch(`${bridgeUrl()}/api/tutorials/${selected.id}/video`, {
          credentials: "include",
        });
        if (r.ok) {
          revokedVideo = URL.createObjectURL(await r.blob());
          setVideoUrl(revokedVideo);
        }
      } catch {
        /* prévia indisponível */
      }
      try {
        const t = await fetch(`${bridgeUrl()}/api/tutorials/${selected.id}/thumbnail`, {
          credentials: "include",
        });
        if (t.ok) {
          revokedThumb = URL.createObjectURL(await t.blob());
          setThumbUrl(revokedThumb);
        }
      } catch {
        /* thumbnail opcional */
      }
    };
    void loadMedia();
    return () => {
      if (revokedVideo) URL.revokeObjectURL(revokedVideo);
      if (revokedThumb) URL.revokeObjectURL(revokedThumb);
    };
  }, [selected]);

  const upload = async () => {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setError("Selecione um MP4.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file, file.name);
      const out = await api<{ tutorial: Tutorial }>("/api/tutorials", {
        method: "POST",
        body: form,
      });
      setSelected(out.tutorial);
      if (fileRef.current) fileRef.current.value = "";
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const ordered = useMemo(
    () => [...items].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
    [items],
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tutoriais"
        sub="MP4 → transcrição com tempos → capítulos → Short/Reel → legenda, com prévia autenticada."
      />
      <div className="hud-panel space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <input ref={fileRef} type="file" accept="video/mp4" className="text-sm" />
          <Button onClick={upload} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Enviar e processar
          </Button>
          <Button variant="outline" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4" /> Atualizar
          </Button>
          {error && <span className="text-sm text-destructive">{error}</span>}
        </div>
        <p className="text-xs text-muted-foreground">
          O arquivo é processado localmente. Sem o Whisper disponível, a transcrição é marcada como
          fixture e nunca é apresentada como execução real.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[22rem,1fr]">
        <div className="hud-panel divide-y divide-border/60">
          {ordered.length === 0 && (
            <p className="p-4 text-sm text-muted-foreground">Nenhum tutorial ainda.</p>
          )}
          {ordered.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSelected(t)}
              className={`w-full space-y-1 p-3 text-left hover:bg-secondary/60 ${
                selected?.id === t.id ? "bg-secondary/80" : ""
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-medium">
                  {t.package?.title || t.source.name}
                </span>
                <Badge variant={t.status === "ready" ? "default" : "secondary"}>{t.status}</Badge>
              </div>
              <div className="text-xs text-muted-foreground">
                {fmt(t.source.durationSeconds)} · {t.engine?.transcript || "—"}
                {t.engine?.fixture ? " (fixture)" : ""}
              </div>
            </button>
          ))}
        </div>

        <div className="hud-panel space-y-4 p-4">
          {!selected && <p className="text-sm text-muted-foreground">Selecione um tutorial.</p>}
          {selected && (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="font-display text-lg">
                    {selected.package?.title || selected.source.name}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    {selected.id} · {selected.status}
                    {selected.error ? ` · ${selected.error}` : ""}
                  </p>
                </div>
                <Badge variant="outline">
                  {selected.source.width || "?"}×{selected.source.height || "?"}
                </Badge>
              </div>
              {selected.status === "ready" && (
                <div className="grid gap-4 md:grid-cols-[minmax(0,18rem),1fr]">
                  <div className="space-y-2">
                    {videoUrl ? (
                      <video
                        src={videoUrl}
                        controls
                        className="w-full rounded-md border border-border"
                      />
                    ) : (
                      <div className="flex aspect-video items-center justify-center rounded-md border border-border text-xs text-muted-foreground">
                        <Video className="mr-2 h-4 w-4" /> prévia indisponível
                      </div>
                    )}
                    {thumbUrl && (
                      <img
                        src={thumbUrl}
                        alt="Thumbnail proposta"
                        className="w-full rounded-md border border-border"
                      />
                    )}
                  </div>
                  <div className="space-y-3 text-sm">
                    {selected.package?.summary && <p>{selected.package.summary}</p>}
                    {selected.package?.chapters?.length ? (
                      <div>
                        <div className="hud-label mb-1">Capítulos</div>
                        <ul className="space-y-1">
                          {selected.package.chapters.map((c, i) => (
                            <li key={`${c.start}-${i}`} className="text-xs">
                              <span className="font-mono text-muted-foreground">
                                {fmt(c.start)}
                              </span>{" "}
                              {c.title}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {selected.package?.short && (
                      <div>
                        <div className="hud-label mb-1">Short/Reel</div>
                        <p className="text-xs">{selected.package.short.hook}</p>
                        <p className="text-xs text-muted-foreground">
                          {selected.package.short.script}
                        </p>
                        <p className="text-xs">{selected.package.short.cta}</p>
                      </div>
                    )}
                    {selected.package?.caption?.text && (
                      <div>
                        <div className="hud-label mb-1">Legenda</div>
                        <pre className="whitespace-pre-wrap text-xs text-muted-foreground">
                          {selected.package.caption.text}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {selected.status === "ready" && (
                <SocialPublishPanel
                  sourceKind="tutorial"
                  sourceId={selected.id}
                  defaultTitle={selected.package?.title || selected.source.name}
                  defaultDescription={
                    selected.package?.caption?.text || selected.package?.summary || ""
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
