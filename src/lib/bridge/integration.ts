// Bridge domain module split from ../bridge.ts (Fase 1, Pacote C / item 1.4).
// Public surface is re-exported unchanged by ../bridge.ts; do not import from here directly.
import { api, ping } from "./base";

// ---------- Integration Studio (Fase 8: Integration Fabric — webhooks HMAC-SHA256,
// calendários com provider abstrato e Event Inspector; o segredo do produtor é exibido
// UMA única vez e nunca mais (§13); indisponibilidade do provider real é explícita) ----------
export type IfKind = "webhook" | "calendar";

export type IfCatalogEntry = {
  kind: IfKind | string;
  capabilities: string[];
  description: string;
  providers?: string[];
};

export type IfIntegrationStatus =
  "unconfigured" | "configured" | "active" | "degraded" | "disabled" | "error" | string;

export type IfProducer = {
  id: string;
  integration_id: string;
  name: string;
  allowed_event_types: string[];
  event_count: number;
  rejected_count: number;
  disabled_at: string | null;
  last_event_at: string | null;
  created_at: string;
};

/** Resposta da criação de produtor: `secret` aparece UMA vez (depois NUNCA — §13). */
export type IfProducerSecret = {
  id: string;
  name: string;
  integration_id: string;
  secret: string;
  note: string;
};

export type IfIntegration = {
  id: string;
  kind: IfKind | string;
  adapter: string;
  name: string;
  version: number;
  capabilities: string[];
  config: Record<string, unknown>;
  policy: Record<string, unknown>;
  status: IfIntegrationStatus;
  health: Record<string, unknown>;
  last_contact_at: string | null;
  last_error: string | null;
  producers?: IfProducer[];
  accounts?: IfCalendarAccount[];
  created_at?: string;
  updated_at?: string;
};

export type IfEventStatus =
  "received" | "normalized" | "forwarded" | "duplicate" | "rejected" | "error" | string;

export type IfEvent = {
  id: number;
  producer_id: string;
  producer_name: string;
  event_id: string;
  event_type: string;
  schema_version: string;
  occurred_at: string | null;
  received_at: string;
  correlation_id: string | null;
  idempotency_key: string | null;
  trust_level: string;
  status: IfEventStatus;
  error_code: string | null;
  payload: Record<string, unknown>;
};

export type IfCalendarAccount = {
  id: string;
  integration_id: string;
  provider: string;
  provider_account: string;
  status: string;
  sync_cursor: number | string | null;
  last_sync_at: string | null;
  last_error: string | null;
  /** Provider de TESTE (ex.: fixture) — sempre marcado; NUNCA apresentar como real. */
  provider_test_only: boolean;
  created_at?: string;
  updated_at?: string;
};

export type IfSyncResult = {
  upserted: number;
  cancelled: number;
  cursor: number | string | null;
  testOnly: boolean;
  proactive?: string;
};

export type IfCalendarEvent = {
  id?: string;
  external_id: string;
  title: string;
  starts_at_utc: string | null;
  ends_at_utc: string | null;
  timezone: string | null;
  recurrence: unknown;
  status: string;
};

export type IfConflictSide = {
  external_id: string;
  title: string;
  starts_at_utc: string | null;
} | null;

export type IfConflict = {
  id: string;
  account_id: string;
  kind: string;
  detected_at: string;
  resolved_at: string | null;
  eventA: IfConflictSide;
  eventB: IfConflictSide;
};

export async function listIfCatalog(): Promise<IfCatalogEntry[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfCatalogEntry[]>("/api/if/catalog");
  } catch {
    return null;
  }
}

export async function listIfIntegrations(): Promise<IfIntegration[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfIntegration[]>("/api/if/integrations");
  } catch {
    return null;
  }
}

export async function createIfIntegration(body: {
  kind: string;
  adapter: string;
  name: string;
  config?: Record<string, unknown>;
}): Promise<IfIntegration | null> {
  if (!(await ping())) return null;
  return await api<IfIntegration>("/api/if/integrations", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function getIfIntegration(id: string): Promise<IfIntegration | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfIntegration>(`/api/if/integrations/${encodeURIComponent(id)}`);
  } catch {
    return null;
  }
}

export async function activateIfIntegration(id: string): Promise<IfIntegration | null> {
  if (!(await ping())) return null;
  return await api<IfIntegration>(`/api/if/integrations/${encodeURIComponent(id)}/activate`, {
    method: "POST",
  });
}

export async function disableIfIntegration(id: string): Promise<IfIntegration | null> {
  if (!(await ping())) return null;
  return await api<IfIntegration>(`/api/if/integrations/${encodeURIComponent(id)}/disable`, {
    method: "POST",
  });
}

/** Teste de conectividade/saúde por adaptador (sem segredos na resposta). */
export async function testIfIntegration(id: string): Promise<IfIntegration | null> {
  if (!(await ping())) return null;
  return await api<IfIntegration>(`/api/if/integrations/${encodeURIComponent(id)}/test`, {
    method: "POST",
  });
}

/** Cria produtor: a resposta contém o secret — exibido UMA vez, nunca mais recuperável. */
export async function createIfProducer(
  integrationId: string,
  body: { name: string; allowedEventTypes?: string[] },
): Promise<IfProducerSecret | null> {
  if (!(await ping())) return null;
  return await api<IfProducerSecret>(
    `/api/if/integrations/${encodeURIComponent(integrationId)}/producers`,
    { method: "POST", body: JSON.stringify(body) },
  );
}

export async function listIfProducers(integrationId: string): Promise<IfProducer[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfProducer[]>(
      `/api/if/integrations/${encodeURIComponent(integrationId)}/producers`,
    );
  } catch {
    return null;
  }
}

/** Event Inspector (§14): sem payload sensível na listagem. */
export async function listIfEvents(limit = 100): Promise<IfEvent[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfEvent[]>(`/api/if/events?limit=${limit}`);
  } catch {
    return null;
  }
}

export async function listIfCalendarAccounts(): Promise<IfCalendarAccount[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfCalendarAccount[]>("/api/if/calendar/accounts");
  } catch {
    return null;
  }
}

export async function createIfCalendarAccount(body: {
  integrationId: string;
  provider: string;
  providerAccount: string;
}): Promise<IfCalendarAccount | { error: string } | null> {
  if (!(await ping())) return null;
  return await api<IfCalendarAccount>("/api/if/calendar/accounts", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

/** Sync incremental — indisponibilidade do provider real vem como 503 com código estável. */
export async function syncIfCalendarAccount(id: string): Promise<IfSyncResult | null> {
  if (!(await ping())) return null;
  return await api<IfSyncResult>(`/api/if/calendar/accounts/${encodeURIComponent(id)}/sync`, {
    method: "POST",
  });
}

export async function listIfCalendarEvents(
  id: string,
  limit = 100,
): Promise<IfCalendarEvent[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfCalendarEvent[]>(
      `/api/if/calendar/accounts/${encodeURIComponent(id)}/events?limit=${limit}`,
    );
  } catch {
    return null;
  }
}

export async function listIfCalendarConflicts(id: string): Promise<IfConflict[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<IfConflict[]>(`/api/if/calendar/accounts/${encodeURIComponent(id)}/conflicts`);
  } catch {
    return null;
  }
}

// ---------- Cliente MCP governado (Fase 1, item 1.8 — Pacote G) ----------
// Servidor nasce desabilitado; ferramenta descoberta fica em quarentena até o
// admin classificar (escopo + D9). Segredos de ambiente nunca voltam da API
// (só os nomes das variáveis).
export type McpToolStatus = "quarantine" | "classified";

export type McpTool = {
  id: string;
  serverId: string;
  remoteName: string;
  publicName: string;
  description: string;
  inputSchema: Record<string, unknown>;
  definitionHash: string;
  status: McpToolStatus;
  scope: string | null;
  requiresApproval: boolean;
  classifiedAt: string | null;
  discoveredAt: string;
  updatedAt: string;
};

export type McpServer = {
  id: string;
  name: string;
  slug: string;
  transport: string;
  command: string;
  args: string[];
  envNames: string[];
  enabled: boolean;
  state: string;
  protocolVersion: string | null;
  serverInfo: { name: string; version: string } | null;
  lastDiscoveryAt: string | null;
  lastErrorCode: string | null;
  toolCounts?: Record<string, number>;
  tools?: McpTool[];
  discovered?: number;
  quarantined?: number;
  requarantined?: number;
  createdAt: string;
  updatedAt: string;
};

export type McpCall = {
  id: string;
  server_id: string;
  tool_id: string;
  public_name: string;
  scope: string;
  outcome: string;
  duration_ms: number;
  approval_id: string | null;
  created_at: string;
};

export async function listMcpServers(): Promise<McpServer[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<McpServer[]>("/api/mcp/servers");
  } catch {
    return null;
  }
}

export async function registerMcpServer(body: {
  name: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}): Promise<McpServer | null> {
  if (!(await ping())) return null;
  return await api<McpServer>("/api/mcp/servers", {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function getMcpServer(id: string): Promise<McpServer | null> {
  if (!(await ping())) return null;
  try {
    return await api<McpServer>(`/api/mcp/servers/${encodeURIComponent(id)}`);
  } catch {
    return null;
  }
}

export async function discoverMcpServer(id: string): Promise<McpServer | null> {
  if (!(await ping())) return null;
  return await api<McpServer>(`/api/mcp/servers/${encodeURIComponent(id)}/discover`, {
    method: "POST",
  });
}

export async function setMcpServerEnabled(id: string, enabled: boolean): Promise<McpServer | null> {
  if (!(await ping())) return null;
  return await api<McpServer>(
    `/api/mcp/servers/${encodeURIComponent(id)}/${enabled ? "enable" : "disable"}`,
    { method: "POST" },
  );
}

export async function deleteMcpServer(id: string): Promise<{ ok: boolean } | null> {
  if (!(await ping())) return null;
  return await api<{ ok: boolean }>(`/api/mcp/servers/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function classifyMcpTool(
  toolId: string,
  scope: string,
  requiresApproval: boolean,
): Promise<McpTool | null> {
  if (!(await ping())) return null;
  return await api<McpTool>(`/api/mcp/tools/${encodeURIComponent(toolId)}/classify`, {
    method: "POST",
    body: JSON.stringify({ scope, requiresApproval }),
  });
}

export async function quarantineMcpTool(toolId: string): Promise<McpTool | null> {
  if (!(await ping())) return null;
  return await api<McpTool>(`/api/mcp/tools/${encodeURIComponent(toolId)}/quarantine`, {
    method: "POST",
  });
}

export async function listMcpCalls(limit = 50): Promise<McpCall[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<McpCall[]>(`/api/mcp/calls?limit=${limit}`);
  } catch {
    return null;
  }
}
