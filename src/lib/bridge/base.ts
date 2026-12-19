// Bridge domain module split from ../bridge.ts (Fase 1, Pacote C / item 1.4).
// Public surface is re-exported unchanged by ../bridge.ts; do not import from here directly.
// Client for the local Jarvis service (server/ folder, runs on the user's machine).
// When the service is unreachable the panel falls back to a demo store in localStorage,
// so the interface still works in the online preview.
import { useEffect, useState } from "react";

// Loopback hosts keep the explicit service port (local development / systemd service).
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

/**
 * Where the panel should reach the local service.
 *  - loopback            → http://localhost:7777 (local dev, service on its own port)
 *  - HTTPS origin        → the page's own origin (a reverse proxy serves the panel and the
 *                          API under one hostname; no fixed :7777 and no cross-origin CORS)
 *  - any other HTTP host → <protocol>//<hostname>:7777 (e.g. the Tailscale relay, where the
 *                          API stays on port 7777 of the same tailnet host)
 * Kept pure so it can be unit-tested without a DOM.
 */
export function resolveBridge(loc: {
  protocol: string;
  hostname?: string;
  origin?: string;
}): string {
  const hostname = loc?.hostname || "";
  if (!hostname) return "http://localhost:7777";
  if (LOOPBACK_HOSTS.has(hostname)) return `${loc.protocol}//${hostname}:7777`;
  if (loc.protocol === "https:") return loc.origin || `https://${hostname}`;
  return `${loc.protocol}//${hostname}:7777`;
}

export const DEFAULT_BRIDGE =
  typeof window !== "undefined" && window.location
    ? resolveBridge(window.location)
    : "http://localhost:7777";
export const bridgeUrl = () =>
  (typeof localStorage !== "undefined" && localStorage.getItem("jarvis.bridge")) || DEFAULT_BRIDGE;

let online: boolean | null = null;
const listeners = new Set<(v: boolean) => void>();

let setupRequired = false;
const PING_TTL_MS = 8_000;
let lastPingAt = 0;
let pingInFlight: Promise<boolean> | null = null;

export function resetPingCache(): void {
  lastPingAt = 0;
  pingInFlight = null;
  online = null;
}

export async function ping(force = false): Promise<boolean> {
  if (!force && online !== null && Date.now() - lastPingAt < PING_TTL_MS) {
    return online;
  }
  if (!force && pingInFlight) {
    return pingInFlight;
  }
  const req = (async (): Promise<boolean> => {
    try {
      const r = await fetch(`${bridgeUrl()}/api/health`, { signal: AbortSignal.timeout(1500) });
      online = r.ok;
      if (r.ok) setupRequired = !!(await r.json()).setupRequired;
    } catch {
      online = false;
    } finally {
      lastPingAt = Date.now();
    }
    listeners.forEach((l) => l(online!));
    return online;
  })();
  pingInFlight = req;
  void req.finally(() => {
    if (pingInFlight === req) pingInFlight = null;
  });
  return req;
}

// ---------- authentication (local service) ----------
// The session lives in an HttpOnly cookie the panel cannot read. The CSRF token is kept only
// in memory (never localStorage) and re-fetched from /api/auth/me after a reload.
export type AuthState = "unknown" | "demo" | "setup" | "login" | "ok";
let csrf: string | null = null;
let authState: AuthState = "unknown";
let me: { id: string; username: string } | null = null;
const authListeners = new Set<(s: AuthState) => void>();
const setAuth = (s: AuthState) => {
  authState = s;
  authListeners.forEach((l) => l(s));
};
export const currentAdmin = () => me;

export async function refreshAuth(force = false): Promise<AuthState> {
  if (!(await ping(force))) {
    csrf = null;
    me = null;
    setAuth("demo");
    return authState;
  }
  if (setupRequired) {
    setAuth("setup");
    return authState;
  }
  const r = await fetch(`${bridgeUrl()}/api/auth/me`, { credentials: "include" }).catch(() => null);
  if (r?.ok) {
    const j = await r.json();
    csrf = j.csrf;
    me = j.admin;
    setAuth("ok");
  } else {
    csrf = null;
    me = null;
    setAuth("login");
  }
  return authState;
}
export function useAuthState() {
  const [s, setS] = useState<AuthState>(authState);
  useEffect(() => {
    authListeners.add(setS);
    refreshAuth();
    return () => {
      authListeners.delete(setS);
    };
  }, []);
  return s;
}
async function authPost(path: string, body: unknown) {
  const r = await fetch(`${bridgeUrl()}${path}`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok)
    throw Object.assign(new Error(j.error || String(r.status)), {
      code: j.error,
      retryAfter: j.retryAfter,
    });
  return j;
}
export async function login(username: string, password: string) {
  const j = await authPost("/api/auth/login", { username, password });
  csrf = j.csrf;
  me = j.admin;
  setAuth("ok");
}
export async function setupFirstAdmin(token: string, username: string, password: string) {
  await authPost("/api/auth/setup", { token: token.trim(), username, password });
  setupRequired = false;
  await login(username, password);
}
export async function logout() {
  await api("/api/auth/logout", { method: "POST", body: "{}" }).catch(() => undefined);
  csrf = null;
  me = null;
  setAuth("login");
}

export function useBridgeStatus() {
  const [state, setState] = useState<boolean | null>(online);
  useEffect(() => {
    listeners.add(setState);
    ping();
    const id = setInterval(ping, 10000);
    return () => {
      listeners.delete(setState);
      clearInterval(id);
    };
  }, []);
  return state;
}

export async function api<T = unknown>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const method = (init.method || "GET").toUpperCase();
  const h: Record<string, string> = { ...((init.headers as Record<string, string>) || {}) };
  if (!isForm) h["content-type"] = "application/json";
  if (method !== "GET" && csrf) h["x-jarvis-csrf"] = csrf;
  let body = init.body;
  if (
    body !== undefined &&
    body !== null &&
    !isForm &&
    typeof body === "object" &&
    !(body instanceof Blob) &&
    !(body instanceof ArrayBuffer)
  ) {
    body = JSON.stringify(body);
  }
  const reqInit: RequestInit = { ...init, credentials: "include", headers: h };
  if (body !== undefined) {
    reqInit.body = body;
  }
  const r = await fetch(`${bridgeUrl()}${path}`, reqInit);
  if (r.status === 401) {
    csrf = null;
    me = null;
    setAuth(setupRequired ? "setup" : "login");
  }
  if (!r.ok) throw new Error(`${r.status}: ${await r.text()}`);
  const ct = r.headers.get("content-type") || "";
  return (ct.includes("json") ? r.json() : r.blob()) as Promise<T>;
}

// Internal accessors for sibling bridge modules (not re-exported by ../bridge.ts,
// so the public surface stays identical to the pre-split bridge.ts).
export const isOnlineCached = (): boolean | null => online;
export const csrfToken = (): string | null => csrf;
