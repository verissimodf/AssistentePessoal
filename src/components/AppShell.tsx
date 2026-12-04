import { Link, Outlet, useLocation } from "@tanstack/react-router";
import {
  Activity,
  AudioLines,
  BookOpen,
  Bot,
  Brain,
  Briefcase,
  Calendar,
  Cable,
  Clapperboard,
  Coins,
  FileText,
  Film,
  GitBranch,
  GraduationCap,
  LayoutDashboard,
  LogOut,
  Mail,
  Send,
  MessageSquare,
  Monitor,
  Network,
  Settings,
  ShieldCheck,
  Sparkles,
  Telescope,
  Users,
  Search,
  Wand2,
} from "lucide-react";
import { logout, useAuthState, useBridgeStatus } from "@/lib/bridge";
import { AuthGate, useAuthText } from "@/components/AuthGate";
import { LANGS, useI18n, type Lang, type TKey } from "@/lib/i18n";

export interface HubSubRoute {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

export interface HubDefinition {
  id: string;
  label: string;
  labelKey?: TKey;
  icon: React.ComponentType<{ className?: string }>;
  primaryTo: string;
  description: string;
  subRoutes: HubSubRoute[];
}

export const HUBS: HubDefinition[] = [
  {
    id: "core",
    label: "Kayla Core",
    labelKey: "hub_core",
    icon: Sparkles,
    primaryTo: "/",
    description: "Presença 3D, conversação e memória",
    subRoutes: [
      { to: "/", label: "Conversa 3D", icon: MessageSquare },
      { to: "/visao-geral", label: "Visão Geral", icon: LayoutDashboard },
      { to: "/memoria", label: "Memória", icon: Brain },
      { to: "/execucoes", label: "Execuções", icon: Activity },
    ],
  },
  {
    id: "comms",
    label: "Comunicação",
    labelKey: "hub_comms",
    icon: Network,
    primaryTo: "/agentes",
    description: "Canais omnichannel e atendimento",
    subRoutes: [
      { to: "/agentes", label: "Atendimento & Canais", icon: Users },
      { to: "/proactive", label: "Proatividade", icon: Sparkles },
    ],
  },
  {
    id: "agenda",
    label: "Agenda & Tempo",
    labelKey: "hub_agenda",
    icon: Calendar,
    primaryTo: "/agenda",
    description: "Calendário executivo, Cal.diy e prazos",
    subRoutes: [
      { to: "/agenda", label: "Calendário Executivo", icon: Calendar },
      { to: "/projeto", label: "Projetos & Prazos", icon: Briefcase },
    ],
  },
  {
    id: "mail",
    label: "E-mails & Fila",
    labelKey: "hub_mail",
    icon: Mail,
    primaryTo: "/inbox",
    description: "Caixa postal e aprovação de rascunhos",
    subRoutes: [
      { to: "/inbox", label: "Caixa de Entrada", icon: Mail },
      { to: "/rascunhos", label: "Rascunhos & Fila", icon: Send },
    ],
  },
  {
    id: "workspace",
    label: "Workspace & Notas",
    labelKey: "hub_workspace",
    icon: FileText,
    primaryTo: "/documentos",
    description: "Acervo RAG, Stirling-PDF e AppFlowy",
    subRoutes: [{ to: "/documentos", label: "Documentos & PDF", icon: FileText }],
  },
  {
    id: "research",
    label: "Pesquisa & Saber",
    labelKey: "hub_research",
    icon: Telescope,
    primaryTo: "/research",
    description: "Deep Research, acervo e aprendizagem",
    subRoutes: [
      { to: "/research", label: "Deep Research", icon: Telescope },
      { to: "/knowledge", label: "Knowledge Hub", icon: BookOpen },
      { to: "/learning", label: "Learning Studio", icon: GraduationCap },
      { to: "/harness", label: "Harness² Studio", icon: Brain },
    ],
  },
  {
    id: "studio",
    label: "Estúdio Criativo",
    labelKey: "hub_studio",
    icon: Wand2,
    primaryTo: "/montage",
    description: "Vídeos OpenMontage, CapCut e GPU",
    subRoutes: [
      { to: "/montage", label: "OpenMontage", icon: Film },
      { to: "/estudio", label: "Imagens GPU", icon: Wand2 },
      { to: "/money", label: "MoneyPrinter", icon: Coins },
      { to: "/multimodal", label: "Multimodal", icon: AudioLines },
    ],
  },
  {
    id: "engineering",
    label: "Vibe-Coding",
    labelKey: "hub_engineering",
    icon: GitBranch,
    primaryTo: "/workflows",
    description: "Workflows, workforce e automação",
    subRoutes: [
      { to: "/workflows", label: "Workflows", icon: GitBranch },
      { to: "/workforce", label: "Workforce", icon: Network },
      { to: "/tutoriais", label: "Tutoriais", icon: Clapperboard },
    ],
  },
  {
    id: "automation",
    label: "Automação & Robô",
    labelKey: "hub_automation",
    icon: Monitor,
    primaryTo: "/computer",
    description: "Computer Studio e bots agendados",
    subRoutes: [
      { to: "/computer", label: "Computer Studio", icon: Monitor },
      { to: "/bots", label: "Bots Autônomos", icon: Bot },
    ],
  },
  {
    id: "governance",
    label: "Governança & Ops",
    labelKey: "hub_governance",
    icon: ShieldCheck,
    primaryTo: "/policies",
    description: "Policy Studio, integrações e telemetria",
    subRoutes: [
      { to: "/policies", label: "Policy Studio", icon: ShieldCheck },
      { to: "/integrations", label: "Integrações", icon: Cable },
      { to: "/custos", label: "Custos", icon: Coins },
      { to: "/configuracoes", label: "Configurações", icon: Settings },
    ],
  },
];

export function AppShell() {
  const { t, lang, setLang } = useI18n();
  const online = useBridgeStatus();
  const auth = useAuthState();
  const a = useAuthText();
  const location = useLocation();

  // Encontra o Hub ativo baseado na rota atual (fallback garantido para o primeiro hub)
  const activeHub: HubDefinition =
    HUBS.find((h) =>
      h.subRoutes.some((sub) =>
        sub.to === "/" ? location.pathname === "/" : location.pathname.startsWith(sub.to),
      ),
    ) ?? HUBS[0]!;

  return (
    <div className="flex h-screen overflow-hidden flex-col md:flex-row">
      <aside className="flex shrink-0 flex-row items-center gap-1 border-b border-border bg-sidebar/90 p-2 md:w-60 md:flex-col md:items-stretch md:border-b-0 md:border-r md:p-3 overflow-y-auto">
        <div className="mb-0 mr-2 md:mb-4 md:mr-0">
          <div className="flex items-center justify-between">
            <div className="font-display text-xl font-bold tracking-wider text-primary text-glow">
              KAYLA
            </div>
            <span className="hidden md:inline-flex items-center rounded-full bg-primary/10 px-2 py-0.5 text-[10px] font-semibold text-primary border border-primary/20">
              10 HUBS
            </span>
          </div>
          <div className="hud-label hidden md:block text-[10px] text-muted-foreground mt-0.5">
            {t("shell_subtitle")}
          </div>
        </div>

        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent("open-command-palette"))}
          className="hidden md:flex items-center justify-between mb-3 rounded-md border border-border/80 bg-secondary/50 px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-secondary hover:text-foreground transition-all cursor-pointer"
          data-testid="btn-open-command-palette"
          title={t("shell_commands_title")}
        >
          <span className="flex items-center gap-2">
            <Search className="h-3.5 w-3.5" />
            <span>{t("shell_commands_btn")}</span>
          </span>
          <kbd className="pointer-events-none rounded border border-border bg-background px-1.5 py-0.5 text-[10px] font-mono font-medium text-muted-foreground">
            Ctrl K
          </kbd>
        </button>

        <nav className="flex flex-1 flex-row gap-1 overflow-x-auto md:flex-col md:overflow-x-visible">
          {HUBS.map((hub) => {
            const Icon = hub.icon;
            const isCurrent = hub.id === activeHub.id;
            const hubLabel = hub.labelKey ? t(hub.labelKey) : hub.label;
            return (
              <Link
                key={hub.id}
                to={hub.primaryTo}
                activeOptions={{ exact: hub.primaryTo === "/" }}
                className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                  isCurrent
                    ? "bg-sidebar-accent font-medium text-primary shadow-xs"
                    : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-foreground"
                }`}
                title={hub.description}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${isCurrent ? "text-primary" : "text-muted-foreground"}`}
                />
                <span className="hidden md:inline truncate">{hubLabel}</span>
              </Link>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 pt-2 border-t border-border/60 md:flex-col md:items-stretch mt-2">
          <select
            value={lang}
            onChange={(e) => setLang(e.target.value as Lang)}
            className="rounded-md border border-input bg-secondary px-2 py-1 text-xs"
            aria-label="Language"
          >
            {LANGS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2 text-xs" title={online ? "" : t("demo_hint")}>
            <span
              className={`h-2 w-2 rounded-full ${online ? "bg-chart-3" : "bg-accent"} animate-pulse`}
            />
            <span className="text-muted-foreground">{online ? t("connected") : t("demo")}</span>
          </div>
          {auth === "ok" && (
            <button
              onClick={() => logout()}
              className="flex items-center gap-2 rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground"
              aria-label={a("logout")}
            >
              <LogOut className="h-3 w-3" />
              <span className="hidden md:inline">{a("logout")}</span>
            </button>
          )}
        </div>
      </aside>

      <main className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Barra de Sub-Navegação Tabulada do Hub Ativo */}
        {activeHub.subRoutes.length > 1 && (
          <header className="flex shrink-0 items-center gap-1 border-b border-border bg-background/95 backdrop-blur px-4 py-2 overflow-x-auto">
            <span className="text-xs font-semibold text-muted-foreground mr-2 shrink-0 hidden sm:inline">
              {activeHub.labelKey ? t(activeHub.labelKey) : activeHub.label}:
            </span>
            <div className="flex items-center gap-1">
              {activeHub.subRoutes.map((sub) => {
                const SubIcon = sub.icon;
                const isActive =
                  sub.to === "/"
                    ? location.pathname === "/"
                    : location.pathname === sub.to || location.pathname.startsWith(sub.to + "/");
                return (
                  <Link
                    key={sub.to}
                    to={sub.to}
                    className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs transition-all ${
                      isActive
                        ? "bg-primary text-primary-foreground font-medium shadow-xs"
                        : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                    }`}
                  >
                    <SubIcon className="h-3.5 w-3.5" />
                    <span>{sub.label}</span>
                  </Link>
                );
              })}
            </div>
          </header>
        )}

        <div className="flex-1 min-h-0 overflow-auto">
          <AuthGate>
            <Outlet />
          </AuthGate>
        </div>
      </main>
    </div>
  );
}

export function PageHeader({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
        {sub && <p className="mt-1 text-sm text-muted-foreground">{sub}</p>}
      </div>
      {children}
    </div>
  );
}
