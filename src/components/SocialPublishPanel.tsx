import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, Send, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api, ping } from "@/lib/bridge";

type Provider = {
  provider: "youtube" | "instagram";
  configured: boolean;
  connected: boolean;
  reconnectRequired: boolean;
  label: string | null;
  publishRequiresPublicMedia: boolean;
  publicMediaConfigured: boolean;
  privacy: string | null;
  formats: string[];
  sources: string[];
};
type Post = {
  id: string;
  provider: "youtube" | "instagram";
  format: string;
  title: string;
  description: string;
  status: string;
  approvalId: string | null;
  externalUrl: string | null;
  error: string | null;
  sourceKind?: string;
  sourceId?: string;
  metrics: Record<string, unknown>;
};

const STATUS_LABEL: Record<string, string> = {
  draft: "rascunho",
  pending_approval: "aguardando aprovação",
  approved: "aprovado",
  publishing: "publicando",
  published: "publicado",
  failed: "falhou",
  cancelled: "cancelado",
};

export function SocialPublishPanel({
  sourceKind,
  sourceId,
  defaultTitle = "",
  defaultDescription = "",
}: {
  sourceKind: "tutorial" | "studio_asset";
  sourceId: string;
  defaultTitle?: string;
  defaultDescription?: string;
}) {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [provider, setProvider] = useState<"youtube" | "instagram">("youtube");
  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState(defaultDescription);
  const [tags, setTags] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!(await ping())) return;
    try {
      const [c, p] = await Promise.all([
        api<{ providers: Provider[] }>("/api/social/catalog"),
        api<{ posts: Post[] }>("/api/social/posts"),
      ]);
      setProviders(c.providers || []);
      setPosts(
        (p.posts || []).filter(
          (x) => x.status !== "published" && x.sourceKind === sourceKind && x.sourceId === sourceId,
        ),
      );
    } catch (e) {
      setError(String(e));
    }
  }, [sourceKind, sourceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const eligible = useMemo(
    () =>
      providers.filter(
        (p) =>
          p.sources.includes(sourceKind) &&
          (sourceKind !== "studio_asset" || p.formats.includes("image")),
      ),
    [providers, sourceKind],
  );

  useEffect(() => {
    const first = eligible[0]?.provider;
    if (first && !eligible.some((p) => p.provider === provider)) setProvider(first);
  }, [eligible, provider]);

  const current = providers.find((p) => p.provider === provider);
  const format =
    provider === "youtube" ? "video" : sourceKind === "studio_asset" ? "image" : "reel";

  const create = async () => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api("/api/social/posts", {
        method: "POST",
        body: JSON.stringify({
          provider,
          format,
          title,
          description,
          tags: tags
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
          sourceKind,
          sourceId,
        }),
      });
      await load();
      setMessage("Rascunho criado. Nada foi publicado.");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const requestPublish = async (id: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const out = await api<{ message: string }>(`/api/social/posts/${id}/publish`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setMessage(out.message);
      await load();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3 rounded-md border border-border p-3">
      <div className="flex items-center gap-2">
        <Send className="h-4 w-4 text-primary" />
        <span className="font-medium">Publicação social (D9)</span>
      </div>
      <p className="text-xs text-muted-foreground">
        O envio externo só acontece depois da aprovação humana no painel de aprovações. O conteúdo é
        revalidado no momento da aprovação.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-muted-foreground">
          Rede
          <select
            className="mt-1 block rounded-md border border-border bg-background px-2 py-1.5 text-sm"
            value={provider}
            onChange={(e) => setProvider(e.target.value as "youtube" | "instagram")}
          >
            {eligible.map((p) => (
              <option key={p.provider} value={p.provider}>
                {p.provider === "youtube" ? "YouTube" : "Instagram"}
                {p.connected ? "" : " (não conectado)"}
              </option>
            ))}
          </select>
        </label>
        {provider === "youtube" && (
          <Input
            className="max-w-sm"
            placeholder="Título (até 100)"
            value={title}
            maxLength={100}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
        <Input
          className="max-w-xs"
          placeholder="Tags separadas por vírgula"
          value={tags}
          onChange={(e) => setTags(e.target.value)}
        />
      </div>
      <Textarea
        placeholder={provider === "instagram" ? "Legenda (até 2200)" : "Descrição"}
        value={description}
        maxLength={provider === "instagram" ? 2200 : 5000}
        onChange={(e) => setDescription(e.target.value)}
        rows={3}
      />
      {current && !current.connected && (
        <p className="text-xs text-destructive">
          Conexão {provider === "youtube" ? "YouTube" : "Instagram"} ausente
          {current.reconnectRequired ? " (reconecte em Configurações)" : ""}. A publicação falha
          fechada.
        </p>
      )}
      {provider === "instagram" && !current?.publicMediaConfigured && (
        <p className="text-xs text-destructive">
          SOCIAL_PUBLIC_MEDIA_BASE_URL não configurada: o Instagram não consegue baixar a mídia.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          onClick={create}
          disabled={busy || !eligible.length || (provider === "youtube" && !title.trim())}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          Criar rascunho
        </Button>
        {message && <span className="text-xs text-muted-foreground">{message}</span>}
        {error && <span className="text-xs text-destructive">{error}</span>}
      </div>
      {posts.length > 0 && (
        <div className="space-y-2">
          {posts.map((post) => (
            <div key={post.id} className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="secondary">{STATUS_LABEL[post.status] || post.status}</Badge>
              <span className="text-muted-foreground">
                {post.provider === "youtube" ? "YouTube" : "Instagram"} · {post.format}
              </span>
              {post.title && <span className="truncate">{post.title}</span>}
              {post.error && <span className="text-destructive">{post.error}</span>}
              {post.externalUrl && (
                <a className="underline" href={post.externalUrl} target="_blank" rel="noreferrer">
                  abrir
                </a>
              )}
              {(post.status === "draft" || post.status === "failed") && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void requestPublish(post.id)}
                  disabled={busy}
                >
                  <ShieldCheck className="h-3 w-3" /> Solicitar aprovação
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
