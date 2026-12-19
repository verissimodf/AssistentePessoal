// Bridge domain module split from ../bridge.ts (Fase 1, Pacote C / item 1.4).
// Public surface is re-exported unchanged by ../bridge.ts; do not import from here directly.
import { api, isOnlineCached, ping } from "./base";

// ---------- documents & hybrid RAG ----------
export type Doc = {
  id: string;
  name: string;
  mime: string;
  size: number;
  created_at: string;
  chunk_count?: number;
  rag_status?: "hybrid" | "lexical_only" | "lexical" | string;
  search_result?: {
    snippet: string;
    chunk_index: number;
    search_mode: string;
    fallback_reason?: string;
    score: number;
  };
};

export type DocChunk = {
  id: string;
  document_id: string;
  chunk_index: number;
  content: string;
  token_estimate: number;
  has_embedding?: number | boolean;
  embedding_model?: string | null;
  created_at?: string;
};

export async function listDocuments(): Promise<Doc[]> {
  if (await ping()) return api<Doc[]>("/api/documents");
  return [];
}

export async function getDocumentChunks(id: string): Promise<DocChunk[]> {
  if (await ping()) return api<DocChunk[]>(`/api/documents/${encodeURIComponent(id)}/chunks`);
  return [];
}

export type ReindexResult = {
  ok: boolean;
  id: string;
  rag_status: string;
  vectorizedChunks?: number | undefined;
  reason?: string | undefined;
};

export async function reindexDocument(id: string): Promise<ReindexResult | null> {
  if (!(await ping())) return null;
  try {
    return await api<ReindexResult>(`/api/documents/${encodeURIComponent(id)}/reindex`, {
      method: "POST",
    });
  } catch {
    return null;
  }
}

export type ReindexPendingResult = {
  ok: boolean;
  processed: number;
  upgraded: number;
  ids?: string[];
  reason?: string;
};

export async function reindexAllPendingDocuments(): Promise<ReindexPendingResult | null> {
  if (!(await ping())) return null;
  try {
    return await api<ReindexPendingResult>("/api/documents/reindex-pending", {
      method: "POST",
    });
  } catch {
    return null;
  }
}

// ---------- generic collections (server first, demo fallback) ----------
export type Memory = { id: string; content: string; tags: string; created_at: string };
export type Agent = {
  id: string;
  name: string;
  instructions: string;
  provider: string;
  model: string;
  tools: string[];
  active?: boolean;
};
export type Bot = {
  id: string;
  name: string;
  goal: string;
  agent_id: string;
  trigger_type: "daily" | "interval" | "voice" | "file" | "message";
  trigger_value: string;
  autonomy: "confirm" | "safe" | "full";
  max_steps: number;
  enabled: boolean;
  last_run?: string;
  scopes?: string[];
  owner_admin_id?: string | null;
  harness_domain_id?: string | null;
};
export type Run = {
  id: string;
  bot_id: string;
  started_at: string;
  status: string;
  output: string;
};

const seed: Record<string, unknown[]> = {
  memories: [
    {
      id: "m1",
      content: "O usuário prefere respostas curtas e objetivas.",
      tags: "preferência",
      created_at: new Date().toISOString(),
    },
    {
      id: "m2",
      content: "Reunião semanal da equipe toda segunda às 9h.",
      tags: "agenda",
      created_at: new Date().toISOString(),
    },
  ],
  agents: [
    {
      id: "jarvis",
      name: "Jarvis",
      instructions:
        "Você é J.A.R.V.I.S., assistente pessoal leal, preciso e elegante. Responda no idioma do usuário.",
      provider: "ollama",
      model: "qwen2.5:7b",
      tools: ["web_search", "remember", "recall", "run_command"],
      active: true,
    },
  ],
  bots: [
    {
      id: "b1",
      name: "Resumo matinal",
      goal: "Pesquise as principais notícias de tecnologia e me envie um resumo no Telegram.",
      agent_id: "jarvis",
      trigger_type: "daily",
      trigger_value: "08:00",
      autonomy: "safe",
      max_steps: 8,
      enabled: true,
    },
  ],
};

function demoGet<T>(name: string): T[] {
  const raw = localStorage.getItem(`jarvis.demo.${name}`);
  if (raw) return JSON.parse(raw);
  return (seed[name] as T[]) || [];
}
function demoSet(name: string, items: unknown[]) {
  localStorage.setItem(`jarvis.demo.${name}`, JSON.stringify(items));
}

export function collection<T extends { id: string }>(name: string) {
  return {
    async list(q = ""): Promise<T[]> {
      if (await ping()) return api<T[]>(`/api/${name}${q ? `?q=${encodeURIComponent(q)}` : ""}`);
      const items = demoGet<T>(name);
      return q
        ? items.filter((i) => JSON.stringify(i).toLowerCase().includes(q.toLowerCase()))
        : items;
    },
    async save(item: Partial<T>): Promise<T> {
      if (isOnlineCached()) {
        return item.id
          ? api<T>(`/api/${name}/${item.id}`, { method: "PUT", body: JSON.stringify(item) })
          : api<T>(`/api/${name}`, { method: "POST", body: JSON.stringify(item) });
      }
      const items = demoGet<T>(name);
      const full = {
        created_at: new Date().toISOString(),
        ...item,
        id: item.id || crypto.randomUUID(),
      } as unknown as T;
      const idx = items.findIndex((i) => i.id === full.id);
      if (idx >= 0) items[idx] = { ...items[idx], ...full };
      else items.unshift(full);
      demoSet(name, items);
      return full;
    },
    async remove(id: string) {
      if (isOnlineCached()) return api(`/api/${name}/${id}`, { method: "DELETE" });
      demoSet(
        name,
        demoGet<T>(name).filter((i) => i.id !== id),
      );
      return undefined;
    },
  };
}

// ---------- settings ----------
type SettingsRecord = {
  enabled?: boolean;
  baseUrl?: string;
  command?: string;
  apiKey?: string;
  hasKey?: boolean;
  model?: string;
  [key: string]: unknown;
};
export type Settings = {
  general: { agentName: string; language: string; [key: string]: unknown };
  providers: Record<string, SettingsRecord>;
  integrations: Record<string, SettingsRecord>;
  comms: Record<string, SettingsRecord>;
  voice: {
    tts: string;
    stt: string;
    sensitivity: number;
    hotkey: string;
    wake: { clap: boolean; word: boolean; hotkey: boolean; ptt: boolean; [key: string]: boolean };
    cloneEngine?: string;
    clonedVoiceId?: string;
    clonedName?: string;
    localVoiceUrl?: string;
    [key: string]: unknown;
  };
  host: { enabled: boolean; allowlist: string; [key: string]: unknown };
  /** JEV Reflex (advisory, opt-in — Configurações → Preferências). */
  reflex?: {
    enabled?: boolean;
    model?: string;
    threshold?: number;
    [key: string]: unknown;
  };
};
export const DEFAULT_SETTINGS: Settings = {
  general: { agentName: "Jarvis", language: "pt" },
  providers: {},
  integrations: {},
  comms: {},
  voice: {
    tts: "browser",
    stt: "browser",
    wake: { clap: true, word: true, hotkey: true, ptt: true },
    sensitivity: 6,
    hotkey: "Ctrl+Shift+J",
  },
  host: { enabled: false, allowlist: "ls, dir, git status, code ., start, xdg-open" },
  reflex: { enabled: false, model: "" },
};

// Offline persistence is only for non-secret preferences. Credentials, API keys, tokens and
// passwords require the local backend online; they must never be written to localStorage.
const OFFLINE_SECRET_KEY_RE = /key|token|password|secret/i;

/** Remove recursively any secret-bearing field before persisting settings offline. */
export function sanitizeOfflineSettings<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeOfflineSettings(item)) as T;
  }
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (OFFLINE_SECRET_KEY_RE.test(key)) {
      // Drop secret strings and secret subtrees. Keep harmless markers such as `hasKey: true`.
      if (typeof item === "string" || (item !== null && typeof item === "object")) continue;
    }
    out[key] = sanitizeOfflineSettings(item);
  }
  return out as T;
}

export async function loadSettings(): Promise<Settings> {
  if (await ping()) return { ...DEFAULT_SETTINGS, ...(await api<Settings>("/api/settings")) };
  const raw = localStorage.getItem("jarvis.demo.settings");
  if (!raw) return DEFAULT_SETTINGS;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const safe = sanitizeOfflineSettings(parsed);
    // Legacy stores may still contain credentials: rewrite the key with the sanitized value.
    if (JSON.stringify(safe) !== JSON.stringify(parsed)) {
      localStorage.setItem("jarvis.demo.settings", JSON.stringify(safe));
    }
    if (!safe || typeof safe !== "object" || Array.isArray(safe)) return DEFAULT_SETTINGS;
    return { ...DEFAULT_SETTINGS, ...(safe as Partial<Settings>) };
  } catch {
    // Invalid JSON must not block the panel. Leave other localStorage keys untouched.
    return DEFAULT_SETTINGS;
  }
}
export async function saveSettings(s: Settings) {
  if (isOnlineCached()) return api("/api/settings", { method: "PUT", body: JSON.stringify(s) });
  localStorage.setItem("jarvis.demo.settings", JSON.stringify(sanitizeOfflineSettings(s)));
  return undefined;
}
