import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, ping } from "@/lib/bridge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

// PR-M1 (e-mail): arquivo local completo do Gmail, somente leitura.
// Conectar com senha de app, testar conexão (sem enviar), iniciar/pausar a
// sincronização, ver progresso/estado e buscar no acervo local. A senha de app
// é enviada uma única vez ao serviço local, fica cifrada e nunca volta ao painel.
type ArchiveAccount = {
  id: string;
  address: string;
  enabled: boolean;
  connectionState: "connected" | "reconnect" | "disabled" | "error";
  hasCredential: boolean;
  dailyBudgetBytes: number;
  budgetBytesUsedToday: number;
  paused: boolean;
  syncing: boolean;
  lastSyncAt: string | null;
  lastErrorCode: string | null;
  totals: { messages: number; attachments: number; archiveBytes: number };
  lastJob: {
    state: string;
    messagesProcessed: number;
    bytesDownloaded: number;
    errorCode: string | null;
  } | null;
};

type SearchHit = {
  id: string;
  subject: string;
  from: { name: string; address: string }[];
  receivedAt: string | null;
  snippet: string;
  hasAttachments: boolean;
};

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

const STATE_LABEL: Record<ArchiveAccount["connectionState"], string> = {
  connected: "conectada",
  reconnect: "precisa reconectar (senha de app inválida ou revogada)",
  disabled: "desconectada",
  error: "erro de conexão",
};

export function MailArchivePanel() {
  const [accounts, setAccounts] = useState<ArchiveAccount[]>([]);
  const [address, setAddress] = useState("");
  const [appPassword, setAppPassword] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const pollRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    if (await ping()) setAccounts(await api<ArchiveAccount[]>("/api/mail-archive/accounts"));
  }, []);

  useEffect(() => {
    refresh().catch(() => undefined);
    // Enquanto houver sincronização em andamento, atualiza o progresso a cada 3 s.
    pollRef.current = window.setInterval(() => {
      setAccounts((current) => {
        if (current.some((a) => a.syncing)) refresh().catch(() => undefined);
        return current;
      });
    }, 3000);
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, [refresh]);

  const act = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
      await refresh();
    } catch (e) {
      toast.error(String((e as Error)?.message || "Falha na operação"));
    } finally {
      setBusy(null);
    }
  };

  const connect = () =>
    act("connect", async () => {
      await api("/api/mail-archive/accounts/gmail", {
        method: "POST",
        body: JSON.stringify({ address: address.trim(), appPassword }),
      });
      setAppPassword("");
      toast.success(
        "Conta Gmail conectada ao arquivo local. Use “Testar conexão” e depois “Sincronizar”.",
      );
    });

  const testConnection = (id: string) =>
    act(`test-${id}`, async () => {
      const r = await api<{ imap: { ok: boolean }; smtp: { ok: boolean } }>(
        `/api/mail-archive/accounts/${id}/test-connection`,
        { method: "POST" },
      );
      if (r.imap.ok && r.smtp.ok) toast.success("IMAP e SMTP autenticaram (nada foi enviado).");
      else toast.error("Falha de autenticação/conexão. Verifique a senha de app e tente de novo.");
    });

  const sync = (id: string) =>
    act(`sync-${id}`, async () => {
      const r = await api<{ job?: { state: string; messagesProcessed: number } }>(
        `/api/mail-archive/accounts/${id}/sync`,
        { method: "POST" },
      );
      if (r.job?.state === "paused_budget")
        toast.info("Sincronização pausada pelo orçamento diário de download; retoma depois.");
      else if (r.job?.state === "error")
        toast.error("Sincronização falhou; veja o estado da conta (pode ser senha de app).");
      else toast.success(`Sincronização concluída (${r.job?.messagesProcessed ?? 0} mensagens).`);
    });

  const togglePause = (account: ArchiveAccount) =>
    act(`pause-${account.id}`, async () => {
      await api(`/api/mail-archive/accounts/${account.id}/pause`, {
        method: "POST",
        body: JSON.stringify({ paused: !account.paused }),
      });
      toast.success(account.paused ? "Sincronização retomada." : "Sincronização pausada.");
    });

  const disconnect = (account: ArchiveAccount) => {
    if (
      !window.confirm(
        `Desconectar ${account.address}? A credencial local é apagada e o acervo já arquivado é preservado. Revogue também a senha de app na conta Google.`,
      )
    )
      return;
    return act(`disconnect-${account.id}`, async () => {
      await api(`/api/mail-archive/accounts/${account.id}`, { method: "DELETE" });
      toast.success("Conta desconectada; acervo local preservado.");
    });
  };

  const search = (id: string) =>
    act(`search-${id}`, async () => {
      const r = await api<{ messages: SearchHit[] }>(
        `/api/mail-archive/accounts/${id}/search?q=${encodeURIComponent(query)}&limit=20`,
      );
      setHits(r.messages);
    });

  return (
    <div className="hud-panel space-y-3 p-4 md:col-span-2">
      <div className="flex items-center justify-between">
        <span className="font-display">Arquivo local de e-mail (Gmail)</span>
        <span className="text-xs text-muted-foreground">somente leitura</span>
      </div>
      <p className="text-xs text-muted-foreground">
        Sincroniza uma cópia completa e pesquisável da caixa para este host (mensagens, labels e
        anexos, cifrados em repouso). Nada é enviado nem alterado no Gmail. Para conectar: ative a
        verificação em duas etapas na conta Google, gere uma <strong>senha de app</strong> (Conta
        Google → Segurança → Senhas de app) e cole abaixo — ela fica cifrada aqui e nunca é exibida
        de novo. Trocar a senha principal do Google revoga as senhas de app; nesse caso, gere outra
        e conecte novamente.
      </p>

      <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
        <Input
          type="email"
          placeholder="seu-email@gmail.com"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          autoComplete="off"
        />
        <Input
          type="password"
          placeholder="senha de app (16 dígitos)"
          value={appPassword}
          onChange={(e) => setAppPassword(e.target.value)}
          autoComplete="off"
        />
        <Button
          type="button"
          size="sm"
          disabled={busy === "connect" || !address.trim() || !appPassword.trim()}
          onClick={connect}
        >
          Conectar Gmail
        </Button>
      </div>

      {accounts.map((account) => (
        <div key={account.id} className="space-y-2 rounded border border-border/60 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm font-medium">{account.address}</span>
            <span className="text-xs text-muted-foreground">
              {STATE_LABEL[account.connectionState]}
              {account.syncing ? " · sincronizando…" : ""}
              {account.paused ? " · pausada" : ""}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">
            {account.totals.messages} mensagens · {account.totals.attachments} anexos ·{" "}
            {mb(account.totals.archiveBytes)} no acervo · orçamento de hoje{" "}
            {mb(account.budgetBytesUsedToday)} de {mb(account.dailyBudgetBytes)}
            {account.lastSyncAt
              ? ` · última sincronização ${new Date(account.lastSyncAt).toLocaleString()}`
              : " · ainda não sincronizou"}
            {account.lastJob
              ? ` · último job: ${account.lastJob.state} (${account.lastJob.messagesProcessed} mensagens, ${mb(account.lastJob.bytesDownloaded)})`
              : ""}
          </p>
          {account.connectionState === "reconnect" && (
            <p className="text-xs text-destructive">
              A senha de app foi recusada ou revogada. Gere uma nova senha de app na conta Google e
              conecte novamente acima com o mesmo endereço — o acervo já baixado é mantido.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || !account.hasCredential}
              onClick={() => testConnection(account.id)}
            >
              Testar conexão
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || !account.hasCredential || account.syncing}
              onClick={() => sync(account.id)}
            >
              Sincronizar agora
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy !== null}
              onClick={() => togglePause(account)}
            >
              {account.paused ? "Retomar" : "Pausar"}
            </Button>
            {account.hasCredential && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                disabled={busy !== null}
                onClick={() => disconnect(account)}
              >
                Desconectar
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Input
              placeholder="Buscar no arquivo local (assunto, remetente, corpo, anexo)"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") search(account.id);
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy !== null || !query.trim()}
              onClick={() => search(account.id)}
            >
              Buscar
            </Button>
          </div>
        </div>
      ))}

      {hits !== null && (
        <div className="space-y-1">
          {hits.length === 0 && (
            <p className="text-xs text-muted-foreground">Nenhuma mensagem encontrada no arquivo.</p>
          )}
          {hits.map((hit) => (
            <div key={hit.id} className="rounded border border-border/40 p-2 text-xs">
              <div className="font-medium">
                {hit.subject || "(sem assunto)"}
                {hit.hasAttachments ? " · com anexo" : ""}
              </div>
              <div className="text-muted-foreground">
                {hit.from?.[0]?.address || "?"} ·{" "}
                {hit.receivedAt ? new Date(hit.receivedAt).toLocaleString() : "?"}
              </div>
              <div className="text-muted-foreground">{hit.snippet}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
