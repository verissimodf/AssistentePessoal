// Bridge domain module split from ../bridge.ts (Fase 1, Pacote C / item 1.4).
// Public surface is re-exported unchanged by ../bridge.ts; do not import from here directly.
import { api, ping } from "./base";

// --- Fase I: Diagnóstico Operacional (somente leitura, sessão administrativa) -------------

export type DiagnosticEvidence = {
  metodo: "codigo" | "config" | "teste" | "execucao" | "documento";
  ref: string;
  data: string | null;
  nota?: string;
};

export type DiagnosticItem = {
  id: string;
  categoria: "servico" | "ferramenta" | "acesso" | "integracao" | "automacao" | "dados";
  nome: string;
  estado: string;
  flags: { implementado: boolean; habilitado: boolean; testado: boolean };
  evidencias: DiagnosticEvidence[];
  limitacoes: string[];
  confianca: "alta" | "media" | "baixa";
  detalhes?: Record<string, string | number | boolean | null>;
};

export type DiagnosticInventory = {
  generatedAt: string;
  versao: { app: string | null; banco: number | null; node: string | null; uptimeSegundos: number };
  resumo: {
    saude: "ok" | "atencao";
    total: number;
    porEstado: Record<string, number>;
    pendencias: number;
  };
  itens: DiagnosticItem[];
  testes: Array<{ arquivo: string; area: string }>;
  riscos: string[];
  oportunidades: string[];
  decisoesHumanas: string[];
  notas: string[];
};

/** Inventário de diagnóstico (somente leitura; exige sessão administrativa no servidor). */
export async function loadDiagnostics(): Promise<DiagnosticInventory | null> {
  if (await ping()) return api<DiagnosticInventory>("/api/diagnostics");
  return null;
}

// --- Fase 1 item 1.5 (Pacote D): observabilidade local (sessão administrativa) ---

export type Readiness = {
  generatedAt: string;
  ready: boolean;
  status: "ok" | "degraded" | "down";
  attention: string[];
  uptimeSeconds: number;
  database: { status: string; schema: number | null; schemaExpected: number | null };
  queues: {
    status: string;
    jobs: {
      queued: number;
      running: number;
      awaitingApproval: number;
      needsReconciliation: number;
      failed: number;
      oldestQueuedAgeSeconds: number | null;
    } | null;
    approvals: { pending: number; oldestPendingAgeSeconds: number | null } | null;
    unknown: number;
  };
  providers: Array<{
    id: string;
    enabled: boolean;
    configured: boolean;
    hasKey: boolean;
    model: string | null;
  }>;
  mailArchive: {
    status: string;
    accounts: number;
    byState: Record<string, number> | null;
    sync: { running: number; paused: number; pausedBudget: number; error: number } | null;
    outgoingUnknown: number;
    lastSyncAgeSeconds: number | null;
  };
};

export type MetricRow = {
  name: string;
  count: number;
  errors: number;
  errorRate: number;
  unknown: number;
  avgMs: number;
  p95Ms: number | null;
  maxMs: number;
};

export type MetricsSnapshot = {
  generatedAt: string;
  uptimeSeconds: number;
  windowMinutes: number;
  totals: {
    routes: { count: number; errors: number; unknown: number; errorRate: number };
    tools: { count: number; errors: number; unknown: number; errorRate: number };
    voice: { count: number; errors: number; unknown: number; errorRate: number };
  };
  voiceStages: MetricRow[];
  slowestRoutes: MetricRow[];
  errorRoutes: MetricRow[];
  slowestTools: MetricRow[];
  errorTools: MetricRow[];
  seriesCount: number;
  maxSeries: number;
  droppedSeries: number;
  droppedInvalid: number;
};

/** Readiness + métricas locais (somente leitura; sessão administrativa). */
export async function loadObservability(
  windowMinutes: 60 | 1440 = 60,
): Promise<{ readiness: Readiness; metrics: MetricsSnapshot } | null> {
  if (!(await ping())) return null;
  const [readiness, metrics] = await Promise.all([
    api<Readiness>("/api/readiness"),
    api<MetricsSnapshot>(`/api/metrics?window=${windowMinutes}`),
  ]);
  return { readiness, metrics };
}

// ---------- P0.1: aprovações, execuções (ledger) e auditoria (fonte de verdade = servidor) ----------
export type ApprovalRow = { id: string; command: string; status: string; createdAt: string };
export type BrowserApprovalReview = {
  operation: string;
  host: string | null;
  selector: string | null;
  hasText: boolean;
  preview: string | null;
  fingerprint: string;
};
export type ExecutionRow = {
  id: string;
  approvalId: string | null;
  kind: string;
  state: string;
  exitCode: number | null;
  verification: string;
  verifiedBy: string;
  correlation: string | null;
  auditId: number | null;
  at: string;
};
export type AuditRow = { id: number; at: string; kind: string; detail: string };

/** Aprovações do administrador. `null` = indisponível (offline) — nunca dados de demonstração. */
export async function listApprovals(): Promise<ApprovalRow[] | null> {
  if (await ping()) return (await api<{ approvals: ApprovalRow[] }>("/api/approvals")).approvals;
  return null;
}
/** Ledger de execuções (evidências) do administrador. `null` = indisponível (offline). */
export async function listExecutions(): Promise<ExecutionRow[] | null> {
  if (await ping())
    return (await api<{ executions: ExecutionRow[] }>("/api/executions")).executions;
  return null;
}

// ---------- P0.2: foco da sessão (objetivo/resumo/decisões) — explícito, por dono ----------
// Pendências e "próximo passo" NÃO vêm daqui: o painel deriva-os de aprovações/execuções reais.
export type SessionFocus = {
  objective: string;
  summary: string;
  decisions: string[];
  updatedAt: string | null;
};

/** Foco do administrador autenticado. `null` = indisponível (offline) — nunca um objetivo de demonstração. */
export async function loadSessionFocus(): Promise<SessionFocus | null> {
  if (await ping()) return api<SessionFocus>("/api/session-focus");
  return null;
}
/** Grava o foco do próprio administrador (PUT com CSRF). Lança em erro HTTP (400/403). */
export async function saveSessionFocus(focus: {
  objective: string;
  summary: string;
  decisions: string[];
}): Promise<SessionFocus> {
  return api<SessionFocus>("/api/session-focus", { method: "PUT", body: JSON.stringify(focus) });
}

// ---------- P0.2: proveniência das configurações (origem de cada valor, nunca o valor) ----------
export type ProvenanceRow = {
  path: string;
  origin: "default" | "personal" | "global";
  class: string;
  secret: boolean;
};
export type Provenance = {
  keys: ProvenanceRow[];
  env: {
    reported: { name: string; set: boolean; value: string | null }[];
    presenceOnly: { name: string; set: boolean }[];
  };
};
/** Inventário de proveniência. `null` = indisponível (offline) — nunca um inventário de demonstração. */
export async function loadProvenance(): Promise<Provenance | null> {
  try {
    if (await ping()) return await api<Provenance>("/api/settings/provenance");
  } catch {
    /* offline ou sessão expirada */
  }
  return null;
}
/** Histórico de auditoria (escopo `audit:read`). `null` = indisponível ou sem permissão. */
export async function loadAudit(): Promise<AuditRow[] | null> {
  if (!(await ping())) return null;
  try {
    return await api<AuditRow[]>("/api/audit");
  } catch {
    return null;
  }
}
