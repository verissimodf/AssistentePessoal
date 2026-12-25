import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = { success: vi.fn(), error: vi.fn(), loading: vi.fn() };
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastMock.success(...a),
    error: (...a: unknown[]) => toastMock.error(...a),
    loading: (...a: unknown[]) => toastMock.loading(...a),
  },
}));

const apiMock = vi.fn();
const loadSettingsMock = vi.fn();
const listConversationsMock = vi.fn();
const openConversationMock = vi.fn();
const deleteConversationMock = vi.fn();
const chatConversationMock = vi.fn();
const chatConversationStreamMock = vi.fn();
const listenOnceMock = vi.fn();
const speakMock = vi.fn();
const stopSpeakingMock = vi.fn();

vi.mock("@/lib/bridge", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/bridge")>();
  return {
    ...actual,
    api: (...a: unknown[]) => apiMock(...a),
    loadSettings: (...a: unknown[]) => loadSettingsMock(...a),
    listConversations: (...a: unknown[]) => listConversationsMock(...a),
    openConversation: (...a: unknown[]) => openConversationMock(...a),
    deleteConversation: (...a: unknown[]) => deleteConversationMock(...a),
    chatConversation: (...a: unknown[]) => chatConversationMock(...a),
    chatConversationStream: (...a: unknown[]) => chatConversationStreamMock(...a),
  };
});

vi.mock("@/components/Avatar3D", () => ({
  Avatar3D: ({ state }: { state: string }) => <div data-testid="avatar3d-mock">{state}</div>,
}));

vi.mock("@/lib/voice", () => ({
  listenOnce: (...a: unknown[]) => listenOnceMock(...a),
  speak: (...a: unknown[]) => speakMock(...a),
  stopSpeaking: (...a: unknown[]) => stopSpeakingMock(...a),
  useWake: () => 0,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    useNavigate: () => vi.fn(),
    Link: ({
      children,
      to,
      className,
    }: {
      children?: React.ReactNode;
      to: string;
      className?: string;
    }) => (
      <a href={to} className={className}>
        {children}
      </a>
    ),
  };
});

import { ChatPage } from "@/routes/index";
import { AgendaPage } from "@/routes/agenda";
import { CommandPalette } from "@/components/CommandPalette";
import { I18nProvider, isLocaleLoaded, loadLocale, useI18n } from "@/lib/i18n";
import type { ChatStreamEvent } from "@/lib/bridge";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("Fase 1 — Cockpit HUD, Streaming, ContextDrawer, 27-Route CommandPalette, Lazy i18n & Query Cache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    loadSettingsMock.mockResolvedValue({
      general: { agentName: "Kayla" },
      voice: { tts: "local" },
    });
    listConversationsMock.mockResolvedValue([
      {
        id: "conv-1",
        title: "Revisão Executiva",
        created_at: "2026-12-02T09:00:00.000Z",
        updated_at: "2026-12-02T09:30:00.000Z",
      },
    ]);
    openConversationMock.mockResolvedValue({
      conversation: {
        id: "conv-1",
        title: "Revisão Executiva",
        created_at: "2026-12-02T09:00:00.000Z",
        updated_at: "2026-12-02T09:30:00.000Z",
      },
      messages: [],
    });
    apiMock.mockImplementation(async (path: string) => {
      if (path === "/api/health") return { ok: true, version: "1.15.0", schemaVersion: 42 };
      if (path === "/api/agents") return [{ id: "ag-1", name: "Kayla Pro" }];
      if (path === "/api/approvals")
        return {
          approvals: [
            {
              id: "ap-1",
              command: "git status",
              status: "pending",
              createdAt: "2026-12-02T09:00:00.000Z",
            },
          ],
        };
      if (path === "/api/session-focus")
        return {
          objective: "Lançar Fase 1 Cockpit HUD",
          summary: "Consolidar 3 painéis e TanStack Query",
          decisions: ["Usar react-resizable-panels"],
          updatedAt: "2026-12-02T09:00:00.000Z",
        };
      if (path === "/api/calendar/events")
        return [
          {
            id: "ev-1",
            external_id: "ext-1",
            title: "Daily Arquitetura Kayla",
            starts_at_utc: new Date(Date.now() + 60 * 60_000).toISOString(),
            status: "confirmed",
          },
        ];
      if (path === "/api/calendar/conflicts") return [];
      if (path.startsWith("/api/calendar/availability"))
        return {
          from: new Date().toISOString(),
          to: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
          durationMinutes: 30,
          available: true,
          busy: [],
          free: [
            { start: new Date().toISOString(), end: new Date().toISOString(), durationMinutes: 60 },
          ],
        };
      if (path === "/api/mail/accounts")
        return [{ type: "cloudflare", user: "ops@kayla.local", enabled: true }];
      if (path.includes("/api/mail/cloudflare/messages"))
        return {
          messages: [
            {
              id: "mail-1",
              from: "cliente@empresa.com",
              subject: "Proposta Comercial Q4",
              date: "2026-12-02T08:00:00.000Z",
              unseen: true,
            },
          ],
        };
      if (path === "/api/mail/drafts")
        return {
          drafts: [
            { id: "dr-1", to: "cliente@empresa.com", subject: "Re: Proposta", status: "draft" },
          ],
        };
      if (path === "/api/integrations")
        return { integrations: [{ id: "int-1", name: "Google Calendar", status: "active" }] };
      if (path === "/api/pr/rules")
        return { rules: [{ id: "pr-1", name: "Briefing Matinal", enabled: true }] };
      return {};
    });
  });

  it("1. renders 3-panel Cockpit HUD, TelemetryBar, dockable Avatar auto-expanding on voice, and .prose markdown", async () => {
    let resolveVoice!: (val: string) => void;
    listenOnceMock.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveVoice = resolve;
        }),
    );

    render(<ChatPage />);

    // Telemetry Bar & docked avatar orb initially visible
    expect(screen.getByTestId("cockpit-hud-root")).toBeInTheDocument();
    expect(screen.getByTestId("cockpit-telemetry-bar")).toBeInTheDocument();
    expect(screen.getByTestId("cockpit-avatar-orb")).toBeInTheDocument();
    expect(screen.queryByTestId("cockpit-avatar-panel")).not.toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("telemetry-health")).toHaveTextContent("v1.15.0");
      expect(screen.getByTestId("telemetry-approvals")).toHaveTextContent("D9: 1");
    });

    // Trigger voice listening → Avatar panel must auto-expand!
    fireEvent.click(screen.getByRole("button", { name: "Microfone" }));
    await waitFor(() => {
      expect(screen.getByTestId("cockpit-avatar-panel")).toBeInTheDocument();
      expect(screen.getByTestId("avatar3d-mock")).toHaveTextContent("listening");
    });

    await act(async () => {
      resolveVoice("");
    });
  });

  it("2. streams token-by-token deltas + tool_start/tool_end ToolCallCard timeline and falls back to POST /api/chat", async () => {
    let finishStream!: () => void;
    chatConversationStreamMock.mockImplementationOnce(
      async (
        _convId: string | null,
        _msg: string,
        _clientMsgId: string,
        _agentId: string | undefined,
        onEvent: (e: ChatStreamEvent) => void,
      ) => {
        onEvent({ type: "tool_start", tool: "read_calendar", args: { range: "today" } });
        onEvent({ type: "delta", text: "Olá, " });
        onEvent({ type: "delta", text: "**Kayla online!**" });
        await new Promise<void>((resolve) => {
          finishStream = resolve;
        });
        onEvent({
          type: "tool_end",
          tool: "read_calendar",
          args: { range: "today" },
          durationMs: 42,
          ok: true,
        });
        return {
          reply: "Olá, **Kayla online!**",
          conversation: {
            id: "conv-1",
            title: "Revisão Executiva",
            created_at: "2026-12-02T09:00:00.000Z",
            updated_at: "2026-12-02T09:35:00.000Z",
          },
          tools: [{ name: "read_calendar", input: { range: "today" }, output: "2 eventos" }],
          citations: [
            {
              documentId: "doc-1",
              name: "Manual-Kayla.md",
              chunk_index: 3,
              search_mode: "hybrid",
              score: 0.92,
            },
          ],
          pending: [],
        };
      },
    );

    render(<ChatPage />);
    await waitFor(() => expect(listConversationsMock).toHaveBeenCalled());

    const ta = screen.getByPlaceholderText("Fale ou digite um comando…");
    fireEvent.change(ta, { target: { value: "Status da agenda" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

    // While streaming: live tool card & accumulated delta text appear before final arrives
    await waitFor(() => {
      const toolCard = screen.getByTestId("tool-call-card-read_calendar");
      expect(toolCard).toHaveAttribute("data-status", "running");
      expect(screen.getByText("Kayla online!")).toBeInTheDocument();
    });

    await act(async () => {
      finishStream();
    });

    await waitFor(() => {
      const toolCard = screen.getByTestId("tool-call-card-read_calendar");
      expect(toolCard).toHaveAttribute("data-status", "ok");
      expect(toolCard).toHaveTextContent("42ms");
      expect(screen.getByTestId("citation-chips")).toHaveTextContent("Manual-Kayla.md");
    });

    // Now test fallback to POST /api/chat when stream returns null
    chatConversationStreamMock.mockResolvedValueOnce(null);
    chatConversationMock.mockResolvedValueOnce({
      reply: "Fallback POST /api/chat funcionou",
      conversation: null,
      tools: [],
      pending: [],
    });

    fireEvent.change(ta, { target: { value: "Teste fallback" } });
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }));

    await waitFor(() => {
      expect(chatConversationMock).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Fallback POST /api/chat funcionou")).toBeInTheDocument();
    });
  });

  it("3. ContextDrawer switches across all 5 live tabs and executes Smart Triage preserving D9 (never sends directly)", async () => {
    render(<ChatPage />);

    // Tab 1: Ops & Focus (default)
    await waitFor(() => {
      expect(screen.getByTestId("drawer-panel-ops")).toBeInTheDocument();
      expect(screen.getByText("Lançar Fase 1 Cockpit HUD")).toBeInTheDocument();
      expect(screen.getByText("git status")).toBeInTheDocument();
    });

    // Tab 2: Agenda & Prazos
    fireEvent.click(screen.getByTestId("drawer-tab-agenda"));
    await waitFor(() => {
      expect(screen.getByTestId("drawer-panel-agenda")).toBeInTheDocument();
      expect(screen.getByText("Daily Arquitetura Kayla")).toBeInTheDocument();
    });

    // Tab 3: Inbox & D9 Smart Triage
    fireEvent.click(screen.getByTestId("drawer-tab-inbox"));
    await waitFor(() => {
      expect(screen.getByTestId("drawer-panel-inbox")).toBeInTheDocument();
      expect(screen.getByText("Proposta Comercial Q4")).toBeInTheDocument();
    });

    // Click "Gerar rascunho D9" -> MUST POST to /api/mail/drafts and NEVER call /send
    fireEvent.click(screen.getByRole("button", { name: /Gerar rascunho D9/i }));
    await waitFor(() => {
      expect(apiMock).toHaveBeenCalledWith(
        "/api/mail/drafts",
        expect.objectContaining({ method: "POST" }),
      );
    });
    const sendCalls = apiMock.mock.calls.filter(([path]) => String(path).includes("/send"));
    expect(sendCalls).toHaveLength(0);

    // Tab 4: Integrations & Proactive
    fireEvent.click(screen.getByTestId("drawer-tab-integrations"));
    await waitFor(() => {
      expect(screen.getByTestId("drawer-panel-integrations")).toBeInTheDocument();
      expect(screen.getByText("Google Calendar")).toBeInTheDocument();
      expect(screen.getByText("Briefing Matinal")).toBeInTheDocument();
    });

    // Tab 5: History
    fireEvent.click(screen.getByTestId("drawer-tab-history"));
    await waitFor(() => {
      expect(screen.getByTestId("drawer-panel-history")).toBeInTheDocument();
      expect(screen.getByText("Revisão Executiva")).toBeInTheDocument();
    });
  });

  it("4. CommandPalette indexes all 28 routes derived from HUBS with Kayla branding", async () => {
    render(
      <I18nProvider>
        <CommandPalette />
      </I18nProvider>,
    );

    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    await waitFor(() => {
      expect(screen.getByTestId("command-palette-dialog")).toBeInTheDocument();
    });

    const routeNodes = document.querySelectorAll("[data-route-path]");
    expect(routeNodes.length).toBe(28);
    expect(screen.getByText("Kayla Command")).toBeInTheDocument();
  });

  it("5. Lazy i18n keeps pt synchronous and dynamically loads en and es on demand", async () => {
    expect(isLocaleLoaded("pt")).toBe(true);

    function LocaleProbe() {
      const { lang, setLang, t } = useI18n();
      return (
        <div>
          <span data-testid="probe-lang">{lang}</span>
          <span data-testid="probe-text">{t("shell_subtitle")}</span>
          <button type="button" onClick={() => setLang("en")}>
            EN
          </button>
          <button type="button" onClick={() => setLang("es")}>
            ES
          </button>
        </div>
      );
    }

    render(
      <I18nProvider>
        <LocaleProbe />
      </I18nProvider>,
    );

    expect(screen.getByTestId("probe-text")).toHaveTextContent("Inteligência Pessoal Autônoma");

    fireEvent.click(screen.getByRole("button", { name: "EN" }));
    await waitFor(() => {
      expect(screen.getByTestId("probe-text")).toHaveTextContent(
        "Autonomous Personal Intelligence",
      );
    });
    expect(isLocaleLoaded("en")).toBe(true);

    const esDict = await loadLocale("es");
    expect(esDict.shell_subtitle).toBe("Inteligencia Personal Autónoma");
    expect(isLocaleLoaded("es")).toBe(true);
  });

  it("6. TanStack Query deduplicates /api/calendar/events across Cockpit HUD and /agenda using shared cache", async () => {
    const sharedClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });

    const { unmount } = render(
      <QueryClientProvider client={sharedClient}>
        <ChatPage />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(apiMock.mock.calls.filter(([p]) => p === "/api/calendar/events").length).toBe(1);
    });

    unmount();

    // Mounting AgendaPage with the same QueryClient within staleTime reuses cached calendar events!
    render(
      <QueryClientProvider client={sharedClient}>
        <AgendaPage />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText("Agenda & Calendário Executivo")).toBeInTheDocument();
    });

    // Still only 1 fetch to /api/calendar/events (cache hit!)
    expect(apiMock.mock.calls.filter(([p]) => p === "/api/calendar/events").length).toBe(1);
  });
});
