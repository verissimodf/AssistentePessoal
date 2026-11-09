import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, ping } from "@/lib/bridge";
import { Button } from "@/components/ui/button";

type Provider = "google" | "microsoft" | "youtube" | "instagram";
type Connection = {
  id: string;
  provider: Provider;
  email: string;
  label?: string;
  scopes: string[];
  status: string;
  updatedAt: string;
};
const MAIL_PROVIDERS = [
  {
    id: "google",
    label: "Google / Gmail",
    sendScope: "https://www.googleapis.com/auth/gmail.send",
  },
  { id: "microsoft", label: "Microsoft / Outlook", sendScope: "Mail.Send" },
] as const;
const SOCIAL_PROVIDERS = [
  {
    id: "youtube",
    label: "YouTube",
    sendScope: "https://www.googleapis.com/auth/youtube.upload",
    hint: "Upload de vídeos; privacidade padrão `private`.",
  },
  {
    id: "instagram",
    label: "Instagram",
    sendScope: "instagram_business_content_publish",
    hint: "Reels e imagens; exige SOCIAL_PUBLIC_MEDIA_BASE_URL para o provedor baixar a mídia.",
  },
] as const;

export function OAuthConnectionsPanel() {
  const [connections, setConnections] = useState<Connection[]>([]);
  const [includeSend, setIncludeSend] = useState<Record<string, boolean>>({});
  const refresh = useCallback(async () => {
    if (await ping()) setConnections(await api<Connection[]>("/api/oauth/connections"));
  }, []);
  useEffect(() => {
    refresh().catch(() => undefined);
  }, [refresh]);

  const reauthenticate = async () => {
    const password = window.prompt("Confirme sua senha para alterar uma conexão externa:");
    if (!password) return false;
    await api("/api/auth/reauth", { method: "POST", body: JSON.stringify({ password }) });
    return true;
  };

  const connect = async (provider: string) => {
    if (!(await ping()) || !(await reauthenticate())) return;
    const result = await api<{ authorizationUrl: string }>(`/api/oauth/${provider}/start`, {
      method: "POST",
      body: JSON.stringify({ includeSend: !!includeSend[provider] }),
    });
    window.location.assign(result.authorizationUrl);
  };

  const disconnect = async (provider: string) => {
    if (!window.confirm("Desconectar esta conta e remover o token local?")) return;
    if (!(await reauthenticate())) return;
    await api(`/api/oauth/${provider}/disconnect`, {
      method: "POST",
      body: JSON.stringify({ confirm: "DESCONECTAR" }),
    });
    await refresh();
    toast.success("Conta desconectada e token local removido.");
  };

  const card = (
    id: Provider,
    label: string,
    sendScope: string,
    sendLabel: string,
    hint?: string,
  ) => {
    const connection = connections.find((c) => c.provider === id);
    const hasSend = connection?.scopes.includes(sendScope);
    return (
      <div key={id} className="rounded-md border border-border p-3">
        <div className="font-medium">{label}</div>
        {connection ? (
          <>
            <p className="mt-1 text-sm">
              {connection.label || connection.email} · {connection.status}
            </p>
            <p className="text-xs text-muted-foreground">
              {hasSend ? sendLabel : "somente leitura"}
            </p>
            <Button
              size="sm"
              variant="outline"
              className="mt-3"
              onClick={() => disconnect(id).catch((e) => toast.error(String(e)))}
            >
              Desconectar
            </Button>
          </>
        ) : (
          <>
            {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
            <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={!!includeSend[id]}
                onChange={(e) => setIncludeSend({ ...includeSend, [id]: e.target.checked })}
              />
              {sendLabel} (aprovação humana D9 continua ativa)
            </label>
            <Button
              size="sm"
              className="mt-3"
              onClick={() => connect(id).catch((e) => toast.error(String(e)))}
            >
              Conectar conta
            </Button>
          </>
        )}
      </div>
    );
  };

  return (
    <div className="hud-panel space-y-5 p-4 md:col-span-2">
      <div>
        <div className="font-display">Contas OAuth</div>
        <p className="text-sm text-muted-foreground">
          Tokens ficam cifrados no banco local. Leitura é autorizada ao conectar; envio/publicação
          requer consentimento separado e continua sujeito à confirmação D9.
        </p>
      </div>
      <div className="space-y-2">
        <div className="hud-label">E-mail</div>
        <div className="grid gap-3 md:grid-cols-2">
          {MAIL_PROVIDERS.map(({ id, label, sendScope }) =>
            card(id, label, sendScope, "Solicitar também permissão para enviar"),
          )}
        </div>
      </div>
      <div className="space-y-2">
        <div className="hud-label">Publicação social</div>
        <div className="grid gap-3 md:grid-cols-2">
          {SOCIAL_PROVIDERS.map(({ id, label, sendScope, hint }) =>
            card(id, label, sendScope, "Publicar conteúdo", hint),
          )}
        </div>
      </div>
    </div>
  );
}
