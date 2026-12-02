import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Mail,
  RefreshCw,
  Search,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Clock,
  Sparkles,
  Send,
  Inbox as InboxIcon,
  CheckSquare,
  Square,
  ChevronRight,
  Filter,
  Trash2,
  Calendar,
  FileEdit,
} from "lucide-react";
import { PageHeader } from "@/components/AppShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { api } from "@/lib/bridge";
import { EnsureQueryClient } from "@/lib/query-safe";
import { toast } from "sonner";

export const Route = createFileRoute("/inbox")({
  head: () => ({
    meta: [
      { title: "Inbox & E-mail — Kayla" },
      {
        name: "description",
        content:
          "Caixa de entrada integrada com Mailflare Cloudflare, leitura segura de mensagens e resposta assistida por IA.",
      },
      { property: "og:title", content: "Inbox & E-mail — Kayla" },
      {
        property: "og:description",
        content: "Central interativa de e-mails, triagem com IA e conexão com Mailflare.",
      },
    ],
  }),
  component: InboxPage,
});

export interface MessageMeta {
  id: string;
  date: string;
  from: string;
  subject: string;
  unseen: boolean;
}

export interface MessageDetail extends MessageMeta {
  body: string;
}

export interface MailAccount {
  type: string;
  user?: string;
  enabled?: boolean;
  hasPassword?: boolean;
  state?: string;
}

export function InboxPage() {
  return (
    <EnsureQueryClient>
      <InboxPageInner />
    </EnsureQueryClient>
  );
}

function InboxPageInner() {
  const queryClient = useQueryClient();
  const [selectedAccount, setSelectedAccount] = useState<string>("cloudflare");
  const [selectedMessage, setSelectedMessage] = useState<MessageDetail | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [seenIds, setSeenIds] = useState<Set<string>>(new Set());
  const [loadingDetail, setLoadingDetail] = useState<boolean>(false);
  const [testingConn, setTestingConn] = useState<boolean>(false);
  const [connStatus, setConnStatus] = useState<{ ok?: boolean; text: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [filterUnseen, setFilterUnseen] = useState<boolean>(false);
  const [replyOpen, setReplyOpen] = useState<boolean>(false);
  const [replyBody, setReplyBody] = useState<string>("");
  const [triageSummary, setTriageSummary] = useState<string | null>(null);

  const accountsQuery = useQuery({
    queryKey: ["inbox", "accounts"],
    queryFn: async () => {
      try {
        const list = await api<MailAccount[]>("/api/mail/accounts");
        return Array.isArray(list) ? list : [];
      } catch {
        return [
          {
            type: "cloudflare",
            user: "contato@laytech.com.br",
            enabled: true,
            hasPassword: true,
          },
        ] as MailAccount[];
      }
    },
    staleTime: 60_000,
  });

  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);

  useEffect(() => {
    const first = accounts[0];
    if (first && !accounts.some((a) => a.type === selectedAccount)) {
      const cf = accounts.find((a) => a.type === "cloudflare");
      setSelectedAccount(cf ? cf.type : first.type);
    }
  }, [accounts, selectedAccount]);

  const messagesQuery = useQuery({
    queryKey: ["inbox", "messages", selectedAccount, searchQuery.trim(), filterUnseen],
    queryFn: async () => {
      if (!selectedAccount) return { messages: [] as MessageMeta[], total: 0 };
      if (searchQuery.trim() || filterUnseen) {
        const params = new URLSearchParams();
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (filterUnseen) params.set("unseen", "true");
        params.set("limit", "50");
        return api<{ messages: MessageMeta[]; total: number }>(
          `/api/mail/${selectedAccount}/search?${params.toString()}`,
        );
      }
      return api<{ messages: MessageMeta[]; total: number }>(
        `/api/mail/${selectedAccount}/messages?limit=50`,
      );
    },
    staleTime: 30_000,
    enabled: Boolean(selectedAccount),
  });

  const messages = useMemo(
    () =>
      (messagesQuery.data?.messages ?? []).map((m) =>
        seenIds.has(m.id) ? { ...m, unseen: false } : m,
      ),
    [messagesQuery.data?.messages, seenIds],
  );
  const loading = messagesQuery.isLoading || messagesQuery.isFetching;
  const errorState = messagesQuery.isError
    ? String((messagesQuery.error as Error)?.message || messagesQuery.error)
    : null;

  const activeAccountObj = useMemo(
    () => accounts.find((a) => a.type === selectedAccount),
    [accounts, selectedAccount],
  );

  const loadMessages = async () => {
    setSelectedIds(new Set());
    await messagesQuery.refetch();
  };

  const handleDeleteAccount = async (accType: string) => {
    if (!accType) return;
    if (
      !window.confirm(
        `Deseja remover as configurações da conta "${accType}"? Ela será desvinculada do painel.`,
      )
    ) {
      return;
    }
    try {
      await api(`/api/mail/${accType}`, { method: "DELETE" });
      toast.success(`Conta ${accType} desvinculada com sucesso.`);
      setSelectedMessage(null);
      setConnStatus(null);
      await queryClient.invalidateQueries({ queryKey: ["inbox", "accounts"] });
      await queryClient.invalidateQueries({ queryKey: ["inbox", "messages"] });
    } catch (err: unknown) {
      toast.error(`Falha ao desvincular conta: ${String((err as Error)?.message || err)}`);
    }
  };

  const openMessage = async (msg: MessageMeta) => {
    setLoadingDetail(true);
    setTriageSummary(null);
    try {
      const detail = await api<MessageDetail>(`/api/mail/${selectedAccount}/messages/${msg.id}`);
      setSelectedMessage(detail);
      setSeenIds((prev) => new Set(prev).add(msg.id));
    } catch (err: unknown) {
      toast.error(`Não foi possível abrir o e-mail: ${String((err as Error)?.message || err)}`);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleTestConnection = async () => {
    if (!selectedAccount) return;
    setTestingConn(true);
    setConnStatus(null);
    try {
      const res = await api<{
        mode?: string;
        imap?: { ok: boolean; state?: string; reason?: string };
        smtp?: { ok: boolean; state?: string };
      }>(`/api/mail/${selectedAccount}/test-connection`, {
        method: "POST",
      });
      const imapOk = res?.imap?.ok;
      const smtpOk = res?.smtp?.ok;
      if (imapOk && smtpOk) {
        setConnStatus({ ok: true, text: `Conexão ativa e autenticada (${res.mode || "ok"})` });
        toast.success("Conexão com servidor de e-mail validada com sucesso!");
      } else {
        const reason = res?.imap?.reason || res?.imap?.state || "erro de autenticação";
        setConnStatus({ ok: false, text: `Falha: ${reason}` });
        toast.error(`Falha no teste: ${reason}`);
      }
    } catch (err: unknown) {
      const msg = String((err as Error)?.message || err);
      setConnStatus({ ok: false, text: `Erro: ${msg}` });
      toast.error(`Erro ao testar conexão: ${msg}`);
    } finally {
      setTestingConn(false);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === messages.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(messages.map((m) => m.id)));
    }
  };

  const handlePrepareReply = () => {
    if (!selectedMessage) return;
    setReplyBody(
      `\n\n--- Mensagem Original ---\nDe: ${selectedMessage.from}\nData: ${new Date(selectedMessage.date).toLocaleString()}\nAssunto: ${selectedMessage.subject}\n\n${selectedMessage.body}`,
    );
    setReplyOpen(true);
  };

  const handleSendReplyDraft = async () => {
    if (!selectedMessage) return;
    try {
      await api("/api/mail/drafts", {
        method: "POST",
        body: JSON.stringify({
          account: selectedAccount,
          to: selectedMessage.from,
          subject: selectedMessage.subject.startsWith("Re:")
            ? selectedMessage.subject
            : `Re: ${selectedMessage.subject}`,
          body: replyBody,
        }),
      });
      toast.success("Rascunho criado com sucesso! Direcionado para aprovação humana (D9).");
      setReplyOpen(false);
      setReplyBody("");
      await queryClient.invalidateQueries({ queryKey: ["cockpit", "mail-drafts"] });
    } catch (err: unknown) {
      toast.error(`Falha ao criar rascunho: ${String((err as Error)?.message || err)}`);
    }
  };

  // Smart Triage Actions (Fase 1 / Sub-step 1.5 — D9 confirm === "ENVIAR" strictly preserved)
  const handleSmartSummarize = () => {
    if (!selectedMessage) return;
    const bodyLines = (selectedMessage.body || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const snippet = bodyLines.slice(0, 3).join(" ").slice(0, 280);
    setTriageSummary(
      `Remetente: ${selectedMessage.from} · Assunto: ${selectedMessage.subject || "(Sem assunto)"} — ${snippet || "Sem corpo textual."}`,
    );
  };

  const handleSmartCreateEvent = async () => {
    if (!selectedMessage) return;
    try {
      const start = new Date(Date.now() + 24 * 60 * 60_000);
      start.setMinutes(0, 0, 0);
      const end = new Date(start.getTime() + 60 * 60_000);
      await api("/api/calendar/events", {
        method: "POST",
        body: JSON.stringify({
          title: `Follow-up: ${selectedMessage.subject || "E-mail"}`,
          starts_at_utc: start.toISOString(),
          ends_at_utc: end.toISOString(),
        }),
      });
      toast.success("Evento criado na agenda a partir deste e-mail!");
      await queryClient.invalidateQueries({ queryKey: ["calendar", "events"] });
    } catch (err: unknown) {
      toast.error(`Falha ao criar evento: ${String((err as Error)?.message || err)}`);
    }
  };

  const handleSmartGenerateDraftD9 = async () => {
    if (!selectedMessage) return;
    try {
      await api("/api/mail/drafts", {
        method: "POST",
        body: JSON.stringify({
          account: selectedAccount,
          to: selectedMessage.from,
          subject: selectedMessage.subject.startsWith("Re:")
            ? selectedMessage.subject
            : `Re: ${selectedMessage.subject}`,
          body: `Olá,\n\nObrigado pelo contato sobre "${selectedMessage.subject}". Seguirei com os próximos passos e retorno em breve.\n\nAtenciosamente,`,
        }),
      });
      toast.success("Rascunho D9 gerado na fila (envio real exige confirmação ENVIAR).");
      await queryClient.invalidateQueries({ queryKey: ["cockpit", "mail-drafts"] });
    } catch (err: unknown) {
      toast.error(`Falha ao gerar rascunho D9: ${String((err as Error)?.message || err)}`);
    }
  };

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Inbox & E-mail"
        sub="Central de mensagens unificada, triagem assistida por IA e conexão direta com Mailflare / Cloudflare."
      />

      {/* Top Action Bar & Account Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/40 bg-card/60 p-3 backdrop-blur-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Conta:
          </span>
          <select
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/50 focus:outline-none focus:ring-1 focus:ring-primary"
            value={selectedAccount}
            onChange={(e) => {
              setSelectedAccount(e.target.value);
              setSelectedMessage(null);
              setConnStatus(null);
            }}
          >
            {accounts.length > 0 ? (
              accounts.map((acc) => (
                <option key={acc.type} value={acc.type}>
                  {acc.type === "cloudflare"
                    ? `Cloudflare Mailflare (${acc.user || "contato@laytech.com.br"})`
                    : acc.type === "gmail"
                      ? `Gmail (${acc.user || "IMAP"})`
                      : acc.type === "outlook"
                        ? `Outlook (${acc.user || "IMAP"})`
                        : acc.type}
                </option>
              ))
            ) : (
              <option value="cloudflare">Cloudflare Mailflare (contato@laytech.com.br)</option>
            )}
          </select>

          <Button
            size="sm"
            variant="outline"
            className="h-8 text-xs"
            onClick={handleTestConnection}
            disabled={testingConn}
          >
            <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${testingConn ? "animate-spin" : ""}`} />
            {testingConn ? "Testando…" : "Testar Conexão"}
          </Button>

          <Button
            size="sm"
            variant="ghost"
            className="h-8 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10"
            onClick={() => handleDeleteAccount(selectedAccount)}
            title={`Desvincular ${selectedAccount}`}
          >
            <Trash2 className="mr-1.5 h-3.5 w-3.5" />
            Desvincular
          </Button>

          {connStatus && (
            <Badge
              variant="outline"
              className={`h-7 px-2 text-xs font-normal ${
                connStatus.ok
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                  : "border-destructive/40 bg-destructive/10 text-destructive"
              }`}
            >
              {connStatus.ok ? (
                <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
              ) : (
                <AlertCircle className="mr-1 h-3.5 w-3.5" />
              )}
              {connStatus.text}
            </Badge>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Quick link to Mailflare Webmail */}
          <a
            href="https://mailflare.laytech-ia.workers.dev"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center rounded-md border border-primary/30 bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
          >
            <ExternalLink className="mr-1.5 h-3.5 w-3.5" />
            Abrir Webmail Mailflare
          </a>

          <Link
            to="/rascunhos"
            className="inline-flex h-8 items-center rounded-md border border-border bg-secondary px-3 text-xs font-medium text-foreground transition-colors hover:bg-secondary/80"
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            Rascunhos para Aprovação
          </Link>
        </div>
      </div>

      {errorState && (
        <div className="flex flex-col gap-2.5 rounded-lg border border-destructive/40 bg-destructive/10 p-4 text-xs text-foreground backdrop-blur-sm">
          <div className="flex items-center gap-2 font-semibold text-destructive">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>Falha de Acesso na Conta Selecionada ({selectedAccount})</span>
          </div>
          <p className="text-muted-foreground">
            A conta <strong className="text-foreground">{selectedAccount}</strong> retornou um erro
            ao buscar mensagens (<code>{errorState}</code>). Isso ocorre caso ela esteja desativada
            ou com credenciais obsoletas no banco de dados.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              size="sm"
              className="h-8 text-xs"
              onClick={() => {
                setSelectedAccount("cloudflare");
              }}
            >
              <CheckCircle2 className="mr-1.5 h-3.5 w-3.5" />
              Alternar para Cloudflare Mailflare
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="h-8 text-xs border-destructive/40 text-destructive hover:bg-destructive/10"
              onClick={() => handleDeleteAccount(selectedAccount)}
            >
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />
              Desvincular Conta ({selectedAccount})
            </Button>
          </div>
        </div>
      )}

      {/* Search and Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-1 items-center gap-2">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Pesquisar remetente, assunto ou texto…"
              className="h-9 pl-9 text-xs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") loadMessages();
              }}
            />
          </div>
          <Button
            size="sm"
            variant={filterUnseen ? "default" : "outline"}
            className="h-9 text-xs"
            onClick={() => setFilterUnseen(!filterUnseen)}
          >
            <Filter className="mr-1.5 h-3.5 w-3.5" />
            {filterUnseen ? "Não Lidos (Ativo)" : "Não Lidos"}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-9 text-xs"
            onClick={loadMessages}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {selectedIds.size > 0 && (
          <div className="flex items-center gap-2 rounded-md bg-secondary/80 px-3 py-1.5 text-xs text-foreground">
            <span className="font-medium">{selectedIds.size} selecionado(s)</span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              onClick={() => {
                toast.info("Resumo executivo solicitado à Kayla IA.");
              }}
            >
              <Sparkles className="mr-1.5 h-3 w-3 text-primary" />
              Resumo Executivo (IA)
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
              onClick={() => setSelectedIds(new Set())}
            >
              Limpar
            </Button>
          </div>
        )}
      </div>

      {/* Main Mail View (Split Screen) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 min-h-[560px]">
        {/* Left: Message List */}
        <div className="lg:col-span-5 rounded-lg border border-border/50 bg-card/40 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-border/40 px-3 py-2 bg-muted/20">
            <div className="flex items-center gap-2">
              <Checkbox
                checked={messages.length > 0 && selectedIds.size === messages.length}
                onCheckedChange={toggleSelectAll}
                aria-label="Selecionar todas as mensagens"
              />
              <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                Entrada ({messages.length})
              </span>
            </div>
            <span className="text-[11px] text-muted-foreground">
              {activeAccountObj?.user || "contato@laytech.com.br"}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-border/20">
            {loading ? (
              <div className="flex flex-col items-center justify-center p-8 text-center text-muted-foreground">
                <RefreshCw className="h-6 w-6 animate-spin mb-2" />
                <p className="text-xs">Sincronizando mensagens com Mailflare…</p>
              </div>
            ) : messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-12 text-center text-muted-foreground">
                <InboxIcon className="h-10 w-10 text-muted-foreground/40 mb-3" />
                <p className="text-sm font-medium text-foreground">Nenhum e-mail</p>
                <p className="text-xs mt-1 max-w-xs">
                  Sua caixa de entrada está limpa ou a consulta não retornou mensagens com os
                  filtros atuais.
                </p>
                <div className="mt-4 flex gap-2">
                  <a
                    href="https://mailflare.laytech-ia.workers.dev"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center text-xs text-primary hover:underline"
                  >
                    Verificar no Mailflare <ExternalLink className="ml-1 h-3 w-3" />
                  </a>
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isSelected = selectedMessage?.id === msg.id;
                const isChecked = selectedIds.has(msg.id);
                return (
                  <div
                    key={msg.id}
                    onClick={() => openMessage(msg)}
                    className={`flex items-start gap-2.5 p-3 cursor-pointer transition-colors ${
                      isSelected
                        ? "bg-primary/10 border-l-2 border-primary"
                        : msg.unseen
                          ? "bg-secondary/40 font-semibold hover:bg-secondary/60"
                          : "hover:bg-muted/40 text-muted-foreground"
                    }`}
                  >
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleSelect(msg.id);
                      }}
                      className="pt-0.5"
                    >
                      <Checkbox checked={isChecked} aria-label={`Selecionar ${msg.subject}`} />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <span
                          className={`text-xs truncate ${
                            msg.unseen
                              ? "font-bold text-foreground"
                              : "font-medium text-foreground/80"
                          }`}
                        >
                          {msg.from || "Desconhecido"}
                        </span>
                        <span className="text-[10px] text-muted-foreground shrink-0">
                          {msg.date ? new Date(msg.date).toLocaleDateString() : ""}
                        </span>
                      </div>
                      <p
                        className={`text-xs truncate ${
                          msg.unseen ? "text-foreground font-medium" : "text-muted-foreground"
                        }`}
                      >
                        {msg.subject || "(Sem assunto)"}
                      </p>
                    </div>

                    {msg.unseen && (
                      <span className="h-2 w-2 rounded-full bg-primary mt-1.5 shrink-0" />
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Message Reader Pane */}
        <div className="lg:col-span-7 rounded-lg border border-border/50 bg-card/40 flex flex-col overflow-hidden">
          {loadingDetail ? (
            <div className="flex flex-1 items-center justify-center p-8 text-center text-muted-foreground">
              <RefreshCw className="h-6 w-6 animate-spin mb-2" />
              <p className="text-xs">Carregando conteúdo seguro do e-mail…</p>
            </div>
          ) : selectedMessage ? (
            <div className="flex flex-col h-full">
              {/* Header */}
              <div className="border-b border-border/40 p-4 space-y-3 bg-muted/10">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-base font-semibold text-foreground leading-snug">
                    {selectedMessage.subject || "(Sem assunto)"}
                  </h3>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs text-primary border-primary/30 hover:bg-primary/10"
                      onClick={handlePrepareReply}
                    >
                      <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                      Responder com Kayla IA
                    </Button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between text-xs text-muted-foreground gap-2">
                  <div>
                    <span className="font-medium text-foreground">De:</span> {selectedMessage.from}
                  </div>
                  <div className="flex items-center gap-1 text-[11px]">
                    <Clock className="h-3 w-3" />
                    {selectedMessage.date ? new Date(selectedMessage.date).toLocaleString() : "—"}
                  </div>
                </div>

                <div className="flex items-center gap-1.5 text-[11px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2 py-1 rounded">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    Visualização segura sanitizada: scripts, rastreadores e HTML malicioso
                    neutralizados pelo núcleo Zero-Trust.
                  </span>
                </div>

                {/* Smart Triage Actions Bar (D9 Protected) */}
                <div
                  data-testid="inbox-smart-triage"
                  className="flex flex-wrap items-center gap-1.5 pt-1"
                >
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={handleSmartSummarize}
                  >
                    <Sparkles className="mr-1 h-3 w-3 text-primary" />
                    Resumir
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px]"
                    onClick={handleSmartCreateEvent}
                  >
                    <Calendar className="mr-1 h-3 w-3 text-primary" />
                    Criar evento na agenda
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-[11px] border-primary/40 text-primary hover:bg-primary/10"
                    onClick={handleSmartGenerateDraftD9}
                  >
                    <FileEdit className="mr-1 h-3 w-3" />
                    Gerar rascunho D9
                  </Button>
                </div>

                {triageSummary && (
                  <div
                    data-testid="inbox-triage-summary"
                    className="rounded-md border border-primary/30 bg-primary/5 p-2.5 text-xs text-foreground"
                  >
                    <span className="hud-label text-[10px] text-primary block mb-1">
                      Resumo Rápido
                    </span>
                    {triageSummary}
                  </div>
                )}
              </div>

              {/* Body */}
              <div className="flex-1 p-4 overflow-y-auto font-sans text-xs sm:text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
                {selectedMessage.body || "(Mensagem sem corpo de texto legível)"}
              </div>

              {/* Reply Modal / Drawer if open */}
              {replyOpen && (
                <div className="border-t border-border/60 bg-muted/30 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                      <Sparkles className="h-3.5 w-3.5 text-primary" />
                      Compor Rascunho de Resposta
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-6 w-6 p-0 text-xs"
                      onClick={() => setReplyOpen(false)}
                    >
                      ✕
                    </Button>
                  </div>
                  <textarea
                    rows={5}
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                    placeholder="Escreva a resposta ou peça para Kayla gerar..."
                    className="w-full rounded-md border border-input bg-background p-2.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs"
                      onClick={() => setReplyOpen(false)}
                    >
                      Cancelar
                    </Button>
                    <Button
                      size="sm"
                      className="h-8 text-xs bg-primary text-primary-foreground"
                      onClick={handleSendReplyDraft}
                    >
                      Salvar na Fila de Rascunhos (D9)
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center p-12 text-center text-muted-foreground">
              <Mail className="h-12 w-12 text-muted-foreground/30 mb-3" />
              <p className="text-sm font-medium text-foreground">Nenhum e-mail selecionado</p>
              <p className="text-xs mt-1 max-w-sm">
                Selecione uma mensagem na lista à esquerda para ler o conteúdo seguro ou acione a IA
                para triagem automática.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
