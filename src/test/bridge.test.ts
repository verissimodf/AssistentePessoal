import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  bridgeUrl,
  loadSettings,
  ping,
  resetPingCache,
  resolveBridge,
  sanitizeOfflineSettings,
  saveSettings,
} from "@/lib/bridge";

// resolveBridge decides which base URL the panel uses to reach the local service.
// It must keep the explicit :7777 port on loopback (dev) and on non-HTTPS remote
// hosts (Tailscale relay), and switch to the page's own origin on HTTPS, where a
// reverse proxy serves panel + API under a single hostname.
describe("resolveBridge", () => {
  it("keeps :7777 on localhost (local development)", () => {
    expect(
      resolveBridge({ protocol: "http:", hostname: "localhost", origin: "http://localhost:3000" }),
    ).toBe("http://localhost:7777");
  });

  it("keeps :7777 on 127.0.0.1", () => {
    expect(
      resolveBridge({ protocol: "http:", hostname: "127.0.0.1", origin: "http://127.0.0.1:8090" }),
    ).toBe("http://127.0.0.1:7777");
  });

  it("uses the page origin on a remote HTTPS hostname, without a fixed port", () => {
    const url = resolveBridge({
      protocol: "https:",
      hostname: "jarvis.laytech.com.br",
      origin: "https://jarvis.laytech.com.br",
    });
    expect(url).toBe("https://jarvis.laytech.com.br");
    expect(url).not.toContain(":7777");
  });

  it("keeps :7777 on a non-HTTPS remote host (Tailscale relay)", () => {
    expect(
      resolveBridge({
        protocol: "http:",
        hostname: "100.87.104.126",
        origin: "http://100.87.104.126:8090",
      }),
    ).toBe("http://100.87.104.126:7777");
  });

  it("falls back to localhost when there is no hostname (SSR / file://)", () => {
    expect(resolveBridge({ protocol: "http:", hostname: "" })).toBe("http://localhost:7777");
  });
});

describe("bridgeUrl override", () => {
  beforeEach(() => localStorage.clear());

  it("honours the explicit localStorage override", () => {
    localStorage.setItem("jarvis.bridge", "https://bridge.example.test");
    expect(bridgeUrl()).toBe("https://bridge.example.test");
  });

  it("uses DEFAULT_BRIDGE when no override is set", () => {
    expect(bridgeUrl()).toBe(resolveBridge(window.location));
  });
});

describe("offline settings never persist secrets", () => {
  beforeEach(async () => {
    localStorage.clear();
    resetPingCache();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await ping(true); // fixa o estado offline do módulo antes de cada cenário
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("remove recursivamente chaves, tokens, senhas e segredos", () => {
    const input = {
      general: { agentName: "Jarvis", language: "pt" },
      providers: {
        openai: { apiKey: "sk-live", hasKey: true, model: "gpt-4.1" },
        ollama: { enabled: true, baseUrl: "http://localhost:11434" },
      },
      integrations: {
        telegram: { token: "bot-token", enabled: true },
        custom: { clientSecret: "nested-secret", command: "tool" },
      },
      comms: {
        whatsapp: { password: "senha-real", phoneNumberId: "123" },
      },
      voice: {
        tts: "browser",
        nested: { accessToken: "access-token", keep: "yes" },
      },
      host: { enabled: false, allowlist: "ls, git status" },
    };

    const safe = sanitizeOfflineSettings(input);
    const serialized = JSON.stringify(safe);

    expect(serialized).not.toContain("sk-live");
    expect(serialized).not.toContain("bot-token");
    expect(serialized).not.toContain("nested-secret");
    expect(serialized).not.toContain("senha-real");
    expect(serialized).not.toContain("access-token");
    expect(safe.providers.openai).toEqual({ hasKey: true, model: "gpt-4.1" });
    expect(safe.providers.ollama).toEqual({ enabled: true, baseUrl: "http://localhost:11434" });
    expect(safe.integrations.telegram).toEqual({ enabled: true });
    expect(safe.comms.whatsapp).toEqual({ phoneNumberId: "123" });
    expect(safe.voice.nested).toEqual({ keep: "yes" });
    expect(safe.host).toEqual({ enabled: false, allowlist: "ls, git status" });
  });

  it("sanitiza arrays de contas e objetos aninhados", () => {
    const safe = sanitizeOfflineSettings({
      accounts: [
        { name: "a", apiKey: "a-key", enabled: true },
        { name: "b", nested: { token: "b-token", keep: 1 } },
      ],
    });
    expect(safe.accounts).toEqual([
      { name: "a", enabled: true },
      { name: "b", nested: { keep: 1 } },
    ]);
  });

  it("saveSettings offline grava somente configurações não secretas", async () => {
    await saveSettings({
      general: { agentName: "Jarvis", language: "pt" },
      providers: { openai: { apiKey: "sk-save", model: "gpt" } },
      integrations: { telegram: { token: "tg-save", enabled: true } },
      comms: { whatsapp: { password: "pw-save", phoneNumberId: "9" } },
      voice: {
        tts: "browser",
        stt: "browser",
        sensitivity: 6,
        hotkey: "Ctrl+Shift+J",
        wake: { clap: true, word: true, hotkey: true, ptt: true },
      },
      host: { enabled: false, allowlist: "ls" },
    });

    const stored = JSON.parse(localStorage.getItem("jarvis.demo.settings") || "{}");
    expect(stored.providers.openai).toEqual({ model: "gpt" });
    expect(stored.integrations.telegram).toEqual({ enabled: true });
    expect(stored.comms.whatsapp).toEqual({ phoneNumberId: "9" });
    expect(JSON.stringify(stored)).not.toContain("sk-save");
    expect(JSON.stringify(stored)).not.toContain("tg-save");
    expect(JSON.stringify(stored)).not.toContain("pw-save");
  });

  it("loadSettings remove segredos de armazenamento legado e preserva o resto", async () => {
    localStorage.setItem(
      "jarvis.demo.settings",
      JSON.stringify({
        general: { agentName: "Legado", language: "pt" },
        providers: { openai: { apiKey: "sk-legacy", model: "gpt" } },
        integrations: { telegram: { token: "tg-legacy", enabled: true } },
        voice: { tts: "browser" },
      }),
    );

    const loaded = await loadSettings();
    expect(loaded.general.agentName).toBe("Legado");
    expect(loaded.providers["openai"]).toEqual({ model: "gpt" });
    expect(loaded.integrations["telegram"]).toEqual({ enabled: true });

    const rewritten = JSON.parse(localStorage.getItem("jarvis.demo.settings") || "{}");
    expect(JSON.stringify(rewritten)).not.toContain("sk-legacy");
    expect(JSON.stringify(rewritten)).not.toContain("tg-legacy");
    expect(rewritten.general.agentName).toBe("Legado");
  });

  it("loadSettings trata JSON inválido sem bloquear e sem apagar outras chaves", async () => {
    localStorage.setItem("jarvis.demo.settings", "{invalido");
    localStorage.setItem("outra.chave", "preservar");

    const loaded = await loadSettings();
    expect(loaded.general.agentName).toBe("Jarvis");
    expect(localStorage.getItem("outra.chave")).toBe("preservar");
  });

  it("modo online mantém o comportamento e não grava fallback local", async () => {
    const onlineSettings = {
      general: { agentName: "Online", language: "pt" },
      providers: { openai: { apiKey: "sk-online", model: "gpt" } },
      integrations: {},
      comms: {},
      voice: {
        tts: "browser",
        stt: "browser",
        sensitivity: 6,
        hotkey: "Ctrl+Shift+J",
        wake: { clap: true, word: true, hotkey: true, ptt: true },
      },
      host: { enabled: false, allowlist: "ls" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request) => {
        const target = String(url);
        if (target.endsWith("/api/health")) {
          return new Response(JSON.stringify({ ok: true, setupRequired: false }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        if (target.endsWith("/api/settings")) {
          return new Response(JSON.stringify(onlineSettings), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        throw new Error(`unexpected fetch: ${target}`);
      }),
    );

    resetPingCache();
    const loaded = await loadSettings();
    expect(loaded.general.agentName).toBe("Online");
    expect(loaded.providers["openai"]).toEqual({ apiKey: "sk-online", model: "gpt" });
    expect(localStorage.getItem("jarvis.demo.settings")).toBeNull();
  });
});

describe("ping() TTL cache and in-flight coalescing", () => {
  beforeEach(() => {
    resetPingCache();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetPingCache();
  });

  it("coalesces concurrent calls into a single /api/health fetch", async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const p1 = ping();
    const p2 = ping();
    const p3 = ping();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(
      new Response(JSON.stringify({ ok: true, setupRequired: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const results = await Promise.all([p1, p2, p3]);
    expect(results).toEqual([true, true, true]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("caches result within TTL, expires after TTL, and bypasses cache on ping(true)", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, setupRequired: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await ping()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within TTL (8000ms) -> 0 new fetches
    vi.advanceTimersByTime(4_000);
    expect(await ping()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Explicit force=true bypasses TTL cache immediately
    expect(await ping(true)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // After TTL expires (>= 8000ms) -> performs a fresh fetch
    vi.advanceTimersByTime(8_500);
    expect(await ping()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
