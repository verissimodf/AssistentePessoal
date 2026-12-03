import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { ensureWebStorage } from "./storage-shim";

const stopSpeakingMock = vi.fn();
const speakMock = vi.fn();

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock("@/lib/bridge", () => ({
  api: vi.fn(async (path: string) => (path === "/api/agents" ? [] : {})),
  loadSettings: vi.fn(async () => ({ general: { agentName: "Kayla" }, voice: { tts: "local" } })),
  listConversations: vi.fn(async () => []),
  openConversation: vi.fn(async () => null),
  deleteConversation: vi.fn(async () => {}),
  chatConversation: vi.fn(async () => ({
    reply: "Resposta em voz local",
    conversation: {
      id: "c-voice",
      title: "Voz",
      created_at: "2026-12-02T10:00:00.000Z",
      updated_at: "2026-12-02T10:00:00.000Z",
      agent_id: null,
    },
    reasoning: null,
    tools: [],
    pending: [],
  })),
  chatConversationStream: vi.fn(async () => ({
    reply: "Resposta em voz local",
    conversation: {
      id: "c-voice",
      title: "Voz",
      created_at: "2026-12-02T10:00:00.000Z",
      updated_at: "2026-12-02T10:00:00.000Z",
      agent_id: null,
    },
    reasoning: null,
    tools: [],
    pending: [],
  })),
}));

vi.mock("@/components/Avatar3D", () => ({ Avatar3D: () => null }));
vi.mock("@/lib/voice", () => ({
  listenOnce: vi.fn(async () => "olá Kayla"),
  speak: (...args: unknown[]) => speakMock(...args),
  stopSpeaking: (...args: unknown[]) => stopSpeakingMock(...args),
  useWake: () => 0,
}));

import { ChatPage } from "@/routes/index";

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("Sprint 0 Frontend P0 fixes", () => {
  beforeEach(() => {
    stopSpeakingMock.mockReset();
    speakMock.mockReset();
    localStorage.clear();
  });

  it("ensureWebStorage installs working localStorage/sessionStorage when globalThis.localStorage is broken (Node 26 simulation)", () => {
    const fakeWindow: Record<string, unknown> = { localStorage: undefined, sessionStorage: {} };
    const fakeGlobal: Record<string, unknown> = { localStorage: {}, sessionStorage: undefined };

    const { localStorage: ls, sessionStorage: ss } = ensureWebStorage(fakeWindow, fakeGlobal);

    expect(typeof ls.clear).toBe("function");
    expect(typeof ss.clear).toBe("function");
    expect(fakeWindow["localStorage"]).toBe(ls);
    expect(fakeGlobal["localStorage"]).toBe(ls);

    ls.setItem("k1", "v1");
    expect(ls.getItem("k1")).toBe("v1");
    expect(ls.length).toBe(1);
    ls.clear();
    expect(ls.length).toBe(0);
    expect(ls.getItem("k1")).toBeNull();
  });

  it("ensureWebStorage recovers when globalThis.localStorage getter throws", () => {
    const fakeWindow: Record<string, unknown> = {};
    const fakeGlobal: Record<string, unknown> = {};
    Object.defineProperty(fakeGlobal, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError: localStorage unavailable without --localstorage-file");
      },
    });

    const { localStorage: ls } = ensureWebStorage(fakeWindow, fakeGlobal);
    ls.setItem("safe", "yes");
    expect((fakeGlobal["localStorage"] as Storage).getItem("safe")).toBe("yes");
    ls.clear();
    expect(ls.length).toBe(0);
  });

  it("calls stopSpeaking() (not only speechSynthesis.cancel()) when stopping speech in ChatPage", async () => {
    let finishSpeak!: () => void;
    speakMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finishSpeak = resolve;
        }),
    );

    render(<ChatPage />);

    const micOrStopButton = screen.getByRole("button", { name: "Microfone" });
    fireEvent.click(micOrStopButton);

    await waitFor(() => expect(speakMock).toHaveBeenCalledTimes(1));

    // Clicking the button while state === "speaking" must call stopSpeaking()
    fireEvent.click(micOrStopButton);

    expect(stopSpeakingMock).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishSpeak();
    });
  });
});
