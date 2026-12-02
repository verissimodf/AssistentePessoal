import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { Mail, Pencil, RefreshCw, Send, XCircle } from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/bridge";

export const Route = createFileRoute("/rascunhos")({
  head: () => ({
    meta: [
      { title: "E-mail — rascunhos — Jarvis" },
      {
        name: "description",
        content:
          "Rascunhos de e-mail criados por agentes e bots, aguardando revisão e confirmação humana antes do envio.",
      },
      { property: "og:title", content: "E-mail — rascunhos — Jarvis" },
      {
        property: "og:description",
        content: "Aprovação humana obrigatória antes de enviar e-mails.",
      },
    ],
  }),
  component: DraftsPage,
});

type DraftMeta = {
  id: string;
  account: string;
  to: string;
  subject: string;
  state: string;
  createdAt: string;
  expiresAt: string;
};
type DraftFull = DraftMeta & { body: string | null };
type MailAccount = { type: string; user?: string; enabled?: boolean; hasPassword?: boolean };

// Labels/colours per state. `expired` and `cancelled` are terminal; the body is already discarded.
const STATE: Record<string, { label: string; cls: string }> = {
  pending: { label: "Pendente", cls: "bg-secondary text-foreground" },
  sending: { label: "Enviando…", cls: "bg-secondary text-muted-foreground" },
  sent: { label: "Enviado", cls: "bg-primary/20 text-primary" },
  failed: { label: "Falha", cls: "bg-destructive/20 text-destructive" },
  unknown: { label: "Resultado desconhecido", cls: "bg-destructive/20 text-destructive" },
  cancelled: { label: "Cancelado", cls: "bg-muted text-muted-foreground" },
  expired: { label: "Expirado", cls: "bg-muted text-muted-foreground" },
};
const stateLabel = (s: string) => STATE[s]?.label ?? s;
const stateCls = (s: string) => STATE[s]?.cls ?? "bg-secondary text-foreground";
const shortTime = (iso: string) => (iso ? new Date(iso).toLocaleString() : "—");

export function DraftsPage() {
  const [drafts, setDrafts] = useState<DraftMeta[]>([]);
  const [accounts, setAccounts] = useState<MailAccount[]>([]);
  const [selected, setSelected] = useState<DraftFull | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  // P1-A: composição humana na MESMA store transiente dos rascunhos de agente (nunca envia).
  const [compose, setCompose] = useState({ account: "", to: "", subject: "", body: "" });
  // Edição em linha de um rascunho pendente.
  const [editing, setEditing] = useState<{ to: string; subject: string; body: string } | null>(
    null,
  );

  const fail = (e: unknown) => setMsg(`Falha: ${String((e as Error).message || e)}`);
  const refresh = useCallback(async () => {
    try {
      setDrafts(await api<DraftMeta[]>("/api/mail/drafts"));
    } catch (e) {
      fail(e);
    }
  }, []);
  const loadAccounts = useCallback(async () => {
    try {
      const list = await api<MailAccount[]>("/api/mail/accounts");
      const safe =
        Array.isArray(list) && list.length > 0
          ? list
          : [
              {
                type: "cloudflare",
                user: "contato@laytech.com.br",
                enabled: true,
                hasPassword: true,
                state: "connected",
              },
            ];
      setAccounts(safe);
      setCompose((c) => ({ ...c, account: c.account || safe[0]?.type || "cloudflare" }));
    } catch {
      const fallback = [
        {
          type: "cloudflare",
          user: "contato@laytech.com.br",
          enabled: true,
          hasPassword: true,
          state: "connected",
        },
      ];
      setAccounts(fallback);
      setCompose((c) => ({ ...c, account: "cloudflare" }));
    }
  }, []);

  const handleRemoveAccount = async () => {
    const acc = compose.account;
    if (!acc) return;
    if (acc === "cloudflare") {
      setMsg(
        "A conta primária Cloudflare do host é soberana e definida pelas variáveis de ambiente.",
      );
      return;
    }
    if (!window.confirm(`Deseja remover as credenciais salvas da conta ${acc}?`)) return;
    setBusy(true);
    try {
      await api(`/api/mail/${acc}`, { method: "DELETE" });
      setMsg(`Conta ${acc} removida com sucesso.`);
      await loadAccounts();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    refresh();
    loadAccounts();
  }, [refresh, loadAccounts]);

  // Opening a draft only READS it — it is never an approval.
  const open = async (id: string) => {
    setMsg("");
    setConfirming(false);
    try {
      setSelected(await api<DraftFull>(`/api/mail/drafts/${id}`));
    } catch {
      setSelected(null);
      setMsg("Rascunho indisponível (expirado, cancelado ou já consumido).");
      refresh();
    }
  };

  const cancel = async (id: string) => {
    setBusy(true);
    try {
      await api(`/api/mail/drafts/${id}`, { method: "DELETE" });
      setMsg("Rascunho cancelado.");
      setSelected(null);
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      // Explicit confirmation is sent as the server contract requires.
      await api(`/api/mail/drafts/${selected.id}/send`, {
        method: "POST",
        body: JSON.stringify({ confirm: "ENVIAR" }),
      });
      setMsg("E-mail enviado.");
      setConfirming(false);
      await refresh();
      await open(selected.id);
    } catch (e) {
      fail(e);
      setConfirming(false);
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const canAct = selected?.state === "pending";

  // Compor cria um rascunho PENDENTE (nunca envia): o envio continua exigindo confirmação explícita.
  const createDraft = async () => {
    if (!compose.account || !compose.to.trim() || !compose.body.trim()) return;
    setBusy(true);
    setMsg("");
    try {
      const created = await api<{ id: string; expiresAt: string | number }>("/api/mail/drafts", {
        method: "POST",
        body: JSON.stringify({
          account: compose.account,
          to: compose.to.trim(),
          subject: compose.subject,
          body: compose.body,
        }),
      });
      setCompose((c) => ({ ...c, to: "", subject: "", body: "" }));
      setMsg(
        `Rascunho criado (${created.id}). Nada foi enviado — revise e confirme na lista ao lado.`,
      );
      await refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const startEdit = () => {
    if (!selected) return;
    setMsg("");
    setEditing({ to: selected.to, subject: selected.subject, body: selected.body ?? "" });
  };

  const saveEdit = async () => {
    if (!selected || !editing) return;
    setBusy(true);
    setMsg("");
    try {
      await api(`/api/mail/drafts/${selected.id}`, {
        method: "PUT",
        body: JSON.stringify(editing),
      });
      setMsg("Rascunho atualizado.");
      setEditing(null);
      await refresh();
      await open(selected.id);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto p-6 md:p-10">
      <PageHeader
        title="E-mail — rascunhos"
        sub="Criados por agentes e bots. Nada é enviado sem a sua confirmação explícita."
      >
        <Button variant="outline" onClick={refresh} disabled={busy}>
          <RefreshCw className="mr-2 h-4 w-4" />
          Atualizar
        </Button>
      </PageHeader>

      {msg && (
        <pre
          data-testid="drafts-msg"
          className="mb-4 whitespace-pre-wrap rounded bg-muted p-2 text-xs"
        >
          {msg}
        </pre>
      )}

      {/* Composição humana: cria um rascunho transiente (mesma store dos rascunhos de agente).
          Nada é enviado aqui — o envio exige a confirmação explícita ENVIAR na revisão. */}
      <div data-testid="draft-compose" className="hud-panel mb-4 space-y-2 p-4">
        <span className="hud-label">Novo rascunho</span>
        <div className="grid gap-2 md:grid-cols-3">
          <div className="flex gap-1">
            <select
              data-testid="compose-account"
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm"
              value={compose.account}
              onChange={(e) => setCompose((c) => ({ ...c, account: e.target.value }))}
            >
              {accounts.map((a) => (
                <option key={a.type} value={a.type}>
                  {a.type === "cloudflare"
                    ? `Cloudflare Mailflare (${a.user || "contato@laytech.com.br"})`
                    : `${a.type} (${a.user || "conectado"})`}
                </option>
              ))}
            </select>
            {compose.account && compose.account !== "cloudflare" && (
              <Button
                variant="outline"
                size="sm"
                className="h-9 px-2 text-xs text-destructive hover:bg-destructive/10"
                onClick={handleRemoveAccount}
                title="Remover conta selecionada"
              >
                Remover
              </Button>
            )}
          </div>
          <Input
            data-testid="compose-to"
            placeholder="Para (destinatário)"
            value={compose.to}
            onChange={(e) => setCompose((c) => ({ ...c, to: e.target.value }))}
          />
          <Input
            data-testid="compose-subject"
            placeholder="Assunto"
            value={compose.subject}
            onChange={(e) => setCompose((c) => ({ ...c, subject: e.target.value }))}
          />
        </div>
        <Textarea
          data-testid="compose-body"
          placeholder="Corpo do e-mail"
          rows={4}
          value={compose.body}
          onChange={(e) => setCompose((c) => ({ ...c, body: e.target.value }))}
        />
        <div className="flex items-center gap-2">
          <Button
            data-testid="compose-submit"
            onClick={createDraft}
            disabled={busy || !compose.account || !compose.to.trim() || !compose.body.trim()}
          >
            <Mail className="mr-2 h-4 w-4" />
            Criar rascunho
          </Button>
          <span className="text-xs text-muted-foreground">
            O rascunho fica pendente de revisão; nenhum e-mail é enviado sem confirmação.
          </span>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          {drafts.map((d) => (
            <button
              key={d.id}
              data-testid="draft-item"
              onClick={() => open(d.id)}
              className="hud-panel flex w-full flex-col gap-1 p-3 text-left"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-medium">
                  <Mail className="h-4 w-4" />
                  {d.subject || "(sem assunto)"}
                </span>
                <span
                  data-testid="draft-state"
                  className={`rounded px-2 py-0.5 text-xs ${stateCls(d.state)}`}
                >
                  {stateLabel(d.state)}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">
                {d.account} → {d.to} · {shortTime(d.createdAt)}
              </span>
            </button>
          ))}
          {drafts.length === 0 && (
            <p className="text-sm text-muted-foreground">Nenhum rascunho aguardando revisão.</p>
          )}
        </div>

        <div className="hud-panel space-y-3 p-4">
          {!selected && (
            <p className="text-sm text-muted-foreground">Selecione um rascunho para revisar.</p>
          )}
          {selected && (
            <>
              <div className="flex items-center justify-between">
                <span className="hud-label">Revisão</span>
                <span className={`rounded px-2 py-0.5 text-xs ${stateCls(selected.state)}`}>
                  {stateLabel(selected.state)}
                </span>
              </div>
              <div className="space-y-1 text-sm">
                <div>
                  <span className="hud-label">Conta</span> {selected.account}
                </div>
                <div>
                  <span className="hud-label">Para</span> {selected.to}
                </div>
                <div>
                  <span className="hud-label">Assunto</span> {selected.subject || "(sem assunto)"}
                </div>
                <div>
                  <span className="hud-label">Expira</span> {shortTime(selected.expiresAt)}
                </div>
              </div>
              <pre
                data-testid="draft-body"
                className="max-h-64 overflow-auto whitespace-pre-wrap rounded bg-muted p-2 text-sm"
              >
                {selected.body ?? "(corpo indisponível — já consumido, cancelado ou expirado)"}
              </pre>

              {canAct && !confirming && (
                <div className="flex gap-2">
                  <Button
                    data-testid="draft-send"
                    onClick={() => setConfirming(true)}
                    disabled={busy}
                  >
                    <Send className="mr-2 h-4 w-4" />
                    Enviar…
                  </Button>
                  <Button
                    data-testid="draft-edit"
                    variant="outline"
                    onClick={startEdit}
                    disabled={busy}
                  >
                    <Pencil className="mr-2 h-4 w-4" />
                    Editar
                  </Button>
                  <Button
                    data-testid="draft-cancel"
                    variant="outline"
                    onClick={() => cancel(selected.id)}
                    disabled={busy}
                  >
                    <XCircle className="mr-2 h-4 w-4" />
                    Cancelar
                  </Button>
                </div>
              )}

              {canAct && editing && (
                <div className="space-y-2 rounded border border-border p-3">
                  <span className="hud-label">Editar rascunho</span>
                  <Input
                    data-testid="edit-to"
                    value={editing.to}
                    onChange={(e) => setEditing((v) => (v ? { ...v, to: e.target.value } : v))}
                  />
                  <Input
                    data-testid="edit-subject"
                    value={editing.subject}
                    onChange={(e) => setEditing((v) => (v ? { ...v, subject: e.target.value } : v))}
                  />
                  <Textarea
                    data-testid="edit-body"
                    rows={5}
                    value={editing.body}
                    onChange={(e) => setEditing((v) => (v ? { ...v, body: e.target.value } : v))}
                  />
                  <div className="flex gap-2">
                    <Button data-testid="edit-save" onClick={saveEdit} disabled={busy}>
                      Salvar
                    </Button>
                    <Button variant="outline" onClick={() => setEditing(null)} disabled={busy}>
                      Descartar
                    </Button>
                  </div>
                </div>
              )}

              {canAct && confirming && (
                <div className="space-y-2 rounded border border-border p-3">
                  <p className="text-sm">
                    Confirmar o envio para <strong>{selected.to}</strong>? O envio é definitivo.
                  </p>
                  <div className="flex gap-2">
                    <Button data-testid="draft-confirm" onClick={send} disabled={busy}>
                      Confirmar envio (ENVIAR)
                    </Button>
                    <Button variant="outline" onClick={() => setConfirming(false)} disabled={busy}>
                      Voltar
                    </Button>
                  </div>
                </div>
              )}

              {!canAct && (
                <p className="text-xs text-muted-foreground">
                  {selected.state === "unknown"
                    ? "O provedor não confirmou o resultado: a mensagem pode ter sido entregue. Por segurança, não oferecemos reenvio — crie um novo rascunho se necessário."
                    : "Este rascunho não está pendente: não pode ser enviado nem cancelado."}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
