import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Calendar,
  Cpu,
  Mail,
  Mic,
  MicOff,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  ShieldAlert,
} from "lucide-react";
import { api, type ApprovalRow } from "@/lib/bridge";
import { useI18n } from "@/lib/i18n";
import type { DrawerTab } from "./ContextDrawer";

type HealthPayload = {
  ok?: boolean;
  version?: string;
  schemaVersion?: number;
};

type CalendarEventLite = {
  id: string;
  title: string;
  starts_at_utc: string;
};

type MailDraftLite = {
  id: string;
  status?: string;
};

export interface TelemetryBarProps {
  activeModel: string;
  wakeOn: boolean;
  onToggleWake: () => void;
  avatarExpanded: boolean;
  onToggleAvatar: () => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
  onSelectDrawerTab: (tab: DrawerTab) => void;
}

export function TelemetryBar({
  activeModel,
  wakeOn,
  onToggleWake,
  avatarExpanded,
  onToggleAvatar,
  drawerOpen,
  onToggleDrawer,
  onSelectDrawerTab,
}: TelemetryBarProps) {
  const { t } = useI18n();

  const healthQuery = useQuery({
    queryKey: ["cockpit", "health"],
    queryFn: () => api<HealthPayload>("/api/health").catch(() => null),
    staleTime: 30_000,
  });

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
  });

  const eventsQuery = useQuery({
    queryKey: ["calendar", "events"],
    queryFn: async () => {
      try {
        const res = await api<CalendarEventLite[]>("/api/calendar/events");
        return Array.isArray(res) ? res : [];
      } catch {
        return [] as CalendarEventLite[];
      }
    },
    staleTime: 30_000,
  });

  const draftsQuery = useQuery({
    queryKey: ["cockpit", "mail-drafts"],
    queryFn: async () => {
      try {
        const res = await api<{ drafts?: MailDraftLite[] } | MailDraftLite[]>("/api/mail/drafts");
        if (Array.isArray(res)) return res;
        return Array.isArray(res?.drafts) ? res.drafts : [];
      } catch {
        return [] as MailDraftLite[];
      }
    },
    staleTime: 30_000,
  });

  const health = healthQuery.data;
  const pendingApprovals = (approvalsQuery.data ?? []).filter(
    (a) => a.status === "pending" || a.status === "running",
  );
  const nowMs = Date.now();
  const nextEvent = (eventsQuery.data ?? [])
    .filter((ev) => ev.starts_at_utc && new Date(ev.starts_at_utc).getTime() >= nowMs - 15 * 60_000)
    .sort((a, b) => new Date(a.starts_at_utc).getTime() - new Date(b.starts_at_utc).getTime())[0];

  const draftsCount = (draftsQuery.data ?? []).length;

  return (
    <div
      data-testid="cockpit-telemetry-bar"
      className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/80 px-3 py-1.5 backdrop-blur-sm text-xs"
    >
      <div className="flex flex-wrap items-center gap-2 min-w-0">
        {/* Avatar Dock Toggle */}
        <button
          type="button"
          onClick={onToggleAvatar}
          data-testid="btn-toggle-avatar-dock"
          title={avatarExpanded ? t("cockpit_avatar_dock") : t("cockpit_avatar_expand")}
          className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-secondary/50 px-2 py-1 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground transition-colors"
        >
          {avatarExpanded ? (
            <PanelLeftClose className="h-3.5 w-3.5" />
          ) : (
            <PanelLeftOpen className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline font-display tracking-wider text-primary">KAYLA</span>
        </button>

        {/* Health / Version */}
        <div
          data-testid="telemetry-health"
          className="inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-[11px]"
        >
          <span
            className={`h-2 w-2 rounded-full ${health?.ok ? "bg-emerald-400" : "bg-amber-400"}`}
          />
          <Activity className="h-3 w-3 text-muted-foreground" />
          <span className="font-mono text-foreground">
            {health?.ok ? `v${health.version || "local"}` : "demo"}
          </span>
        </div>

        {/* Active Model */}
        <div
          data-testid="telemetry-model"
          className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground"
        >
          <Cpu className="h-3 w-3 text-primary" />
          <span className="max-w-[130px] truncate text-foreground">{activeModel}</span>
        </div>

        {/* Pending D9 Approvals */}
        <button
          type="button"
          data-testid="telemetry-approvals"
          onClick={() => onSelectDrawerTab("ops")}
          className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] transition-colors cursor-pointer ${
            pendingApprovals.length > 0
              ? "border-amber-500/50 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
              : "border-border/70 bg-background/60 text-muted-foreground hover:text-foreground"
          }`}
          title="Abrir Ops & Aprovações D9"
        >
          <ShieldAlert className="h-3 w-3" />
          <span>D9: {pendingApprovals.length}</span>
        </button>

        {/* Next Calendar Event */}
        <button
          type="button"
          data-testid="telemetry-next-event"
          onClick={() => onSelectDrawerTab("agenda")}
          className="hidden lg:inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          title="Abrir Agenda & Prazos"
        >
          <Calendar className="h-3 w-3 text-primary" />
          <span className="max-w-[170px] truncate">
            {nextEvent
              ? `${new Date(nextEvent.starts_at_utc).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · ${nextEvent.title}`
              : "Agenda livre"}
          </span>
        </button>

        {/* Inbox / D9 Drafts */}
        <button
          type="button"
          data-testid="telemetry-inbox"
          onClick={() => onSelectDrawerTab("inbox")}
          className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-background/60 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          title="Abrir Inbox & Rascunhos D9"
        >
          <Mail className="h-3 w-3 text-primary" />
          <span>Rascunhos: {draftsCount}</span>
        </button>
      </div>

      <div className="flex items-center gap-1.5">
        {/* Hands-Free / Wake Toggle */}
        <button
          type="button"
          onClick={onToggleWake}
          data-testid="telemetry-voice-toggle"
          aria-pressed={wakeOn}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors cursor-pointer ${
            wakeOn
              ? "border-primary/50 bg-primary/20 text-primary"
              : "border-border/80 bg-secondary/50 text-muted-foreground hover:text-foreground"
          }`}
          title={t("wake_methods")}
        >
          {wakeOn ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
          <span className="hidden md:inline">{wakeOn ? "Voz ON" : "Voz"}</span>
        </button>

        {/* Context Drawer Toggle */}
        <button
          type="button"
          onClick={onToggleDrawer}
          data-testid="btn-toggle-context-drawer"
          title={drawerOpen ? t("cockpit_drawer_close") : t("cockpit_drawer_open")}
          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] transition-colors cursor-pointer ${
            drawerOpen
              ? "border-primary/40 bg-primary/15 text-primary"
              : "border-border/80 bg-secondary/50 text-muted-foreground hover:text-foreground"
          }`}
        >
          {drawerOpen ? (
            <PanelRightClose className="h-3.5 w-3.5" />
          ) : (
            <PanelRightOpen className="h-3.5 w-3.5" />
          )}
          <span className="hidden sm:inline">HUD</span>
        </button>
      </div>
    </div>
  );
}
