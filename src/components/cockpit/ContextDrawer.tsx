import { useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Cable,
  Calendar,
  Check,
  FileEdit,
  History,
  Mail,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  api,
  type ApprovalRow,
  type CalendarAvailability,
  type ConversationSummary,
  type SessionFocus,
} from "@/lib/bridge";
import { formatConversationDate } from "@/lib/conversations";
import { useI18n } from "@/lib/i18n";

export type DrawerTab = "ops" | "agenda" | "inbox" | "integrations" | "history";

type CalendarEventItem = {
  id: string;
  title: string;
  starts_at_utc: string;
  ends_at_utc?: string | null;
};

type ConflictLite = {
  id: string;
  kind?: string;
};

type MailMsgLite = {
  id: string;
  from: string;
  subject: string;
  date: string;
  unseen?: boolean;
};

type MailDraftItem = {
  id: string;
  to?: string;
  subject?: string;
  status?: string;
};

type IntegrationLite = {
  id: string;
  name: string;
  kind?: string;
  status?: string;
};

type ProactiveRuleLite = {
  id: string;
  name?: string;
  title?: string;
  enabled?: boolean;
  status?: string;
};

export interface ContextDrawerProps {
  activeTab: DrawerTab;
  onTabChange: (tab: DrawerTab) => void;
  conversations: ConversationSummary[];
  activeConversationId: string | null;
  listError: boolean;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onDeleteConversation: (conv: ConversationSummary) => void;
  onRetryList: () => void;
  onQuickPrompt: (prompt: string) => void;
}

export function ContextDrawer({
  activeTab,
  onTabChange,
  conversations,
  activeConversationId,
  listError,
  onSelectConversation,
  onNewChat,
  onDeleteConversation,
  onRetryList,
  onQuickPrompt,
}: ContextDrawerProps) {
  const { t, lang } = useI18n();
  const queryClient = useQueryClient();

  // Inline quick event form state
  const [evTitle, setEvTitle] = useState("");
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [evTime, setEvTime] = useState("10:00");
  const [creatingEv, setCreatingEv] = useState(false);

  // Ops & Focus queries
  const approvalsQuery = useQuery({
    queryKey: ["cockpit", "approvals"],
    queryFn: async () => {
      try {
        const res = await api<{ approvals?: ApprovalRow[] }>("/api/approvals");
        return Array.isArray(res?.approvals) ? res.approvals : [];
      } catch {
        return [] as ApprovalRow[];
      }
    },
    staleTime: 15_000,
    enabled: activeTab === "ops",
  });

  const focusQuery = useQuery({
    queryKey: ["cockpit", "session-focus"],
    queryFn: () => api<SessionFocus>("/api/session-focus").catch(() => null),
    staleTime: 30_000,
    enabled: activeTab === "ops",
  });

  // Agenda queries
  const eventsQuery = useQuery({
    queryKey: ["calendar", "events"],
    queryFn: async () => {
      try {
        const res = await api<CalendarEventItem[]>("/api/calendar/events");
        return Array.isArray(res) ? res : [];
      } catch {
        return [] as CalendarEventItem[];
      }
    },
    staleTime: 30_000,
    enabled: activeTab === "agenda",
  });

  const conflictsQuery = useQuery({
    queryKey: ["calendar", "conflicts"],
    queryFn: async () => {
      try {
        const res = await api<ConflictLite[]>("/api/calendar/conflicts");
        return Array.isArray(res) ? res : [];
      } catch {
        return [] as ConflictLite[];
      }
    },
    staleTime: 30_000,
    enabled: activeTab === "agenda",
  });

  const availabilityQuery = useQuery({
    queryKey: ["calendar", "availability"],
    queryFn: () => api<CalendarAvailability>("/api/calendar/availability").catch(() => null),
    staleTime: 60_000,
    enabled: activeTab === "agenda",
  });

  // Inbox & D9 Drafts queries
  const inboxQuery = useQuery({
    queryKey: ["cockpit", "inbox-recent"],
    queryFn: async () => {
      try {
        const accounts = await api<Array<{ type: string }>>("/api/mail/accounts").catch(() => []);
        const acc =
          (Array.isArray(accounts) &&
            (accounts.find((a) => a.type === "cloudflare")?.type || accounts[0]?.type)) ||
          "cloudflare";
        const res = await api<{ messages?: MailMsgLite[] }>(`/api/mail/${acc}/messages?limit=8`);
        return { account: acc, messages: Array.isArray(res?.messages) ? res.messages : [] };
      } catch {
        return { account: "cloudflare", messages: [] as MailMsgLite[] };
      }
    },
    staleTime: 30_000,
    enabled: activeTab === "inbox",
  });

  const draftsQuery = useQuery({
    queryKey: ["cockpit", "mail-drafts"],
    queryFn: async () => {
      try {
        const res = await api<{ drafts?: MailDraftItem[] } | MailDraftItem[]>("/api/mail/drafts");
        if (Array.isArray(res)) return res;
        return Array.isArray(res?.drafts) ? res.drafts : [];
      } catch {
        return [] as MailDraftItem[];
      }
    },
    staleTime: 30_000,
    enabled: activeTab === "inbox",
  });

  // Integrations & Proactive queries
  const integrationsQuery = useQuery({
    queryKey: ["cockpit", "integrations"],
    queryFn: async () => {
      try {
        const res = await api<{ integrations?: IntegrationLite[] } | IntegrationLite[]>(
          "/api/integrations",
        );
        if (Array.isArray(res)) return res;
        return Array.isArray(res?.integrations) ? res.integrations : [];
      } catch {
        return [] as IntegrationLite[];
      }
    },
    staleTime: 60_000,
    enabled: activeTab === "integrations",
  });

  const proactiveQuery = useQuery({
    queryKey: ["cockpit", "proactive"],
    queryFn: async () => {
      try {
        const res = await api<{ rules?: ProactiveRuleLite[] } | ProactiveRuleLite[]>(
          "/api/pr/rules",
        );
        if (Array.isArray(res)) return res;
        return Array.isArray(res?.rules) ? res.rules : [];
      } catch {
        return [] as ProactiveRuleLite[];
      }
    },
    staleTime: 60_000,
    enabled: activeTab === "integrations",
  });

  const handleApprovalDecision = async (id: string, approve: boolean) => {
    try {
      await api(`/api/approvals/${encodeURIComponent(id)}`, {
        method: "POST",
        body: JSON.stringify({ approve }),
      });
      toast.success(approve ? "Aprovação D9 executada." : "Ação D9 recusada.");
      await queryClient.invalidateQueries({ queryKey: ["cockpit", "approvals"] });
    } catch (e) {
      toast.error(String((e as Error)?.message || e));
    }
  };

  const handleCreateQuickEvent = async (e: FormEvent) => {
    e.preventDefault();
    if (!evTitle.trim()) return;
    setCreatingEv(true);
    try {
      const start = new Date(`${evDate}T${evTime}:00`);
      const end = new Date(start.getTime() + 60 * 60_000);
      await api("/api/calendar/events", {
        method: "POST",
        body: JSON.stringify({
          title: evTitle.trim(),
          starts_at_utc: start.toISOString(),
          ends_at_utc: end.toISOString(),
        }),
      });
      setEvTitle("");
      toast.success("Evento criado na agenda!");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["calendar", "events"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar", "conflicts"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar", "availability"] }),
      ]);
    } catch (err) {
      toast.error(`Falha ao criar evento: ${String((err as Error)?.message || err)}`);
    } finally {
      setCreatingEv(false);
    }
  };

  // Smart Triage Actions (D9 strictly preserved: creates draft only, NEVER sends without confirm === "ENVIAR")
  const handleTriageCreateEvent = async (msg: MailMsgLite) => {
    try {
      const start = new Date(Date.now() + 24 * 60 * 60_000);
      start.setMinutes(0, 0, 0);
      const end = new Date(start.getTime() + 60 * 60_000);
      await api("/api/calendar/events", {
        method: "POST",
        body: JSON.stringify({
          title: `Follow-up: ${msg.subject || "E-mail"}`,
          starts_at_utc: start.toISOString(),
          ends_at_utc: end.toISOString(),
        }),
      });
      toast.success("Evento criado na agenda a partir do e-mail.");
      await queryClient.invalidateQueries({ queryKey: ["calendar", "events"] });
    } catch (err) {
      toast.error(`Erro ao criar evento: ${String((err as Error)?.message || err)}`);
    }
  };

  const handleTriageGenerateDraft = async (msg: MailMsgLite, account: string) => {
    try {
      await api("/api/mail/drafts", {
        method: "POST",
        body: JSON.stringify({
          account,
          to: msg.from,
          subject: msg.subject?.startsWith("Re:") ? msg.subject : `Re: ${msg.subject || ""}`,
          body: `Olá,\n\nRecebi sua mensagem sobre "${msg.subject}". Retorno em breve com os próximos passos.\n\nAtenciosamente,`,
        }),
      });
      toast.success("Rascunho D9 salvo na fila (envio requer confirmação ENVIAR).");
      await queryClient.invalidateQueries({ queryKey: ["cockpit", "mail-drafts"] });
    } catch (err) {
      toast.error(`Erro ao gerar rascunho D9: ${String((err as Error)?.message || err)}`);
    }
  };

  const tabs: { id: DrawerTab; label: string; icon: React.ElementType }[] = [
    { id: "ops", label: t("cockpit_tab_ops"), icon: ShieldAlert },
    { id: "agenda", label: t("cockpit_tab_agenda"), icon: Calendar },
    { id: "inbox", label: t("cockpit_tab_inbox"), icon: Mail },
    { id: "integrations", label: t("cockpit_tab_integrations"), icon: Cable },
    { id: "history", label: t("cockpit_tab_history"), icon: History },
  ];

  const pendingApprovals = (approvalsQuery.data ?? []).filter(
    (a) => a.status === "pending" || a.status === "running",
  );

  return (
    <aside
      data-testid="cockpit-context-drawer"
      className="flex h-full min-h-0 flex-col border-l border-border bg-card/50"
    >
      {/* Tab Bar */}
      <div className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2 py-1.5">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              data-testid={`drawer-tab-${tab.id}`}
              onClick={() => onTabChange(tab.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                active
                  ? "bg-primary/20 text-primary border border-primary/40"
                  : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-4 text-xs">
        {activeTab === "ops" && (
          <div data-testid="drawer-panel-ops" className="space-y-4">
            <div className="flex items-center justify-between">
              <span className="hud-label">Aprovações Pendentes (D9)</span>
              <button
                type="button"
                onClick={() =>
                  void queryClient.invalidateQueries({ queryKey: ["cockpit", "approvals"] })
                }
                className="text-muted-foreground hover:text-foreground"
                title="Atualizar"
              >
                <RefreshCw className="h-3 w-3" />
              </button>
            </div>
            {pendingApprovals.length === 0 ? (
              <p className="rounded-md border border-border/60 bg-background/40 p-2.5 text-muted-foreground">
                Nenhuma aprovação pendente no momento.
              </p>
            ) : (
              <div className="space-y-2">
                {pendingApprovals.map((ap) => (
                  <div
                    key={ap.id}
                    className="rounded-md border border-amber-500/40 bg-amber-500/5 p-2.5 space-y-2"
                  >
                    <code className="block break-all font-mono text-[11px] text-amber-300">
                      {ap.command}
                    </code>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => void handleApprovalDecision(ap.id, true)}
                      >
                        <Check className="h-3 w-3 mr-1" />
                        Aprovar
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 px-2 text-[11px]"
                        onClick={() => void handleApprovalDecision(ap.id, false)}
                      >
                        <X className="h-3 w-3 mr-1" />
                        Recusar
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="space-y-1.5 pt-2 border-t border-border/60">
              <span className="hud-label">Foco da Sessão</span>
              {focusQuery.data?.objective ? (
                <div className="rounded-md border border-border/60 bg-background/40 p-2.5 space-y-1">
                  <div className="font-medium text-foreground">{focusQuery.data.objective}</div>
                  {focusQuery.data.summary && (
                    <p className="text-muted-foreground">{focusQuery.data.summary}</p>
                  )}
                </div>
              ) : (
                <p className="text-muted-foreground">Nenhum objetivo ativo definido.</p>
              )}
            </div>
          </div>
        )}

        {activeTab === "agenda" && (
          <div data-testid="drawer-panel-agenda" className="space-y-4">
            {/* Quick Create Event */}
            <form
              onSubmit={handleCreateQuickEvent}
              className="space-y-2 rounded-md border border-border/70 bg-background/40 p-2.5"
            >
              <div className="hud-label">Criar evento rápido</div>
              <Input
                value={evTitle}
                onChange={(e) => setEvTitle(e.target.value)}
                placeholder="Título do evento..."
                className="h-7 text-xs"
              />
              <div className="grid grid-cols-2 gap-1.5">
                <Input
                  type="date"
                  value={evDate}
                  onChange={(e) => setEvDate(e.target.value)}
                  className="h-7 text-xs"
                />
                <Input
                  type="time"
                  value={evTime}
                  onChange={(e) => setEvTime(e.target.value)}
                  className="h-7 text-xs"
                />
              </div>
              <Button
                type="submit"
                size="sm"
                disabled={creatingEv || !evTitle.trim()}
                className="h-7 w-full text-xs"
              >
                <Plus className="h-3 w-3 mr-1" />
                {creatingEv ? "Criando..." : "Criar evento"}
              </Button>
            </form>

            {/* Availability & Conflicts */}
            {availabilityQuery.data && (
              <div className="rounded-md border border-border/60 bg-background/40 p-2 text-[11px] flex items-center justify-between">
                <span className="text-muted-foreground">Disponibilidade (24h)</span>
                <span
                  className={
                    availabilityQuery.data.available ? "text-emerald-400" : "text-amber-400"
                  }
                >
                  {availabilityQuery.data.free?.length ?? 0} janelas livres
                </span>
              </div>
            )}

            {(conflictsQuery.data?.length ?? 0) > 0 && (
              <div className="flex items-center gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-amber-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{conflictsQuery.data!.length} conflito(s) de horário detectado(s)</span>
              </div>
            )}

            {/* Upcoming Events */}
            <div className="space-y-1.5">
              <div className="hud-label">Próximos eventos</div>
              {(eventsQuery.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">Nenhum evento agendado.</p>
              ) : (
                (eventsQuery.data ?? []).slice(0, 6).map((ev) => (
                  <div
                    key={ev.id}
                    className="rounded-md border border-border/60 bg-background/40 p-2 space-y-0.5"
                  >
                    <div className="font-medium text-foreground truncate">{ev.title}</div>
                    <div className="font-mono text-[10px] text-muted-foreground">
                      {new Date(ev.starts_at_utc).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === "inbox" && (
          <div data-testid="drawer-panel-inbox" className="space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="hud-label">Mensagens Recentes</span>
                <span className="text-[10px] text-muted-foreground">Triagem Inteligente D9</span>
              </div>
              {(inboxQuery.data?.messages ?? []).length === 0 ? (
                <p className="rounded-md border border-border/60 bg-background/40 p-2.5 text-muted-foreground">
                  Nenhuma mensagem recente na caixa de entrada.
                </p>
              ) : (
                (inboxQuery.data?.messages ?? []).slice(0, 5).map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-md border border-border/70 bg-background/40 p-2.5 space-y-2"
                  >
                    <div>
                      <div className="font-medium text-foreground truncate">
                        {msg.subject || "(Sem assunto)"}
                      </div>
                      <div className="text-[11px] text-muted-foreground truncate">{msg.from}</div>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          onQuickPrompt(
                            `Resuma o e-mail de ${msg.from} com assunto "${msg.subject}" e sugira ações.`,
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] hover:bg-secondary cursor-pointer"
                      >
                        <Sparkles className="h-2.5 w-2.5 text-primary" />
                        Resumir
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTriageCreateEvent(msg)}
                        className="inline-flex items-center gap-1 rounded border border-border bg-secondary/60 px-1.5 py-0.5 text-[10px] hover:bg-secondary cursor-pointer"
                      >
                        <Calendar className="h-2.5 w-2.5 text-primary" />
                        Criar evento na agenda
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void handleTriageGenerateDraft(
                            msg,
                            inboxQuery.data?.account || "cloudflare",
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary hover:bg-primary/20 cursor-pointer"
                      >
                        <FileEdit className="h-2.5 w-2.5" />
                        Gerar rascunho D9
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t border-border/60">
              <div className="hud-label">Fila de Rascunhos (D9)</div>
              {(draftsQuery.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">Nenhum rascunho na fila.</p>
              ) : (
                (draftsQuery.data ?? []).slice(0, 5).map((d) => (
                  <div
                    key={d.id}
                    className="rounded-md border border-border/60 bg-background/40 p-2 space-y-0.5"
                  >
                    <div className="font-medium text-foreground truncate">
                      {d.subject || "(Rascunho)"}
                    </div>
                    <div className="text-[10px] text-muted-foreground truncate">
                      Para: {d.to || "—"} · Status: {d.status || "draft"}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === "integrations" && (
          <div data-testid="drawer-panel-integrations" className="space-y-4">
            <div className="space-y-1.5">
              <div className="hud-label">Integrações</div>
              {(integrationsQuery.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">Nenhuma integração registrada.</p>
              ) : (
                (integrationsQuery.data ?? []).slice(0, 8).map((it) => (
                  <div
                    key={it.id}
                    className="flex items-center justify-between rounded-md border border-border/60 bg-background/40 px-2.5 py-1.5"
                  >
                    <span className="truncate font-medium text-foreground">{it.name}</span>
                    <span className="font-mono text-[10px] text-primary">
                      {it.status || "configured"}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t border-border/60">
              <div className="hud-label">Regras Proativas</div>
              {(proactiveQuery.data ?? []).length === 0 ? (
                <p className="text-muted-foreground">Nenhuma regra proativa ativa.</p>
              ) : (
                (proactiveQuery.data ?? []).slice(0, 6).map((rule) => (
                  <div
                    key={rule.id}
                    className="flex items-center justify-between rounded-md border border-border/60 bg-background/40 px-2.5 py-1.5"
                  >
                    <span className="truncate text-foreground">
                      {rule.name || rule.title || rule.id}
                    </span>
                    <span
                      className={`text-[10px] ${rule.enabled !== false ? "text-emerald-400" : "text-muted-foreground"}`}
                    >
                      {rule.enabled !== false ? "ativa" : "pausada"}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {activeTab === "history" && (
          <div data-testid="drawer-panel-history" className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="hud-label">{t("conversations")}</span>
              <Button
                size="sm"
                variant="outline"
                className="h-6 px-2 text-[11px]"
                onClick={onNewChat}
              >
                <Plus className="h-3 w-3 mr-1" />
                {t("new_chat")}
              </Button>
            </div>
            {listError && (
              <Button size="sm" variant="outline" onClick={onRetryList}>
                {t("retry")}
              </Button>
            )}
            {!listError && conversations.length === 0 && (
              <p className="text-muted-foreground">{t("no_conversations")}</p>
            )}
            {conversations.map((c) => (
              <div
                key={c.id}
                className={`flex items-center gap-1 rounded-md px-2 py-1.5 hover:bg-secondary ${
                  c.id === activeConversationId ? "bg-secondary" : ""
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectConversation(c.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="truncate text-xs font-medium text-foreground">{c.title}</div>
                  <div className="hud-label text-[10px]">
                    {formatConversationDate(c.updated_at, lang)}
                  </div>
                </button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6"
                  aria-label={t("delete_conversation")}
                  onClick={() => onDeleteConversation(c)}
                >
                  <Trash2 className="h-3 w-3" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
