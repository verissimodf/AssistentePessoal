// Bridge domain module split from ../bridge.ts (Fase 1, Pacote C / item 1.4).
// Public surface is re-exported unchanged by ../bridge.ts; do not import from here directly.
import { api, bridgeUrl, csrfToken, ping } from "./base";

// ---------- chat & histórico de conversas (Fase H: fonte da verdade no servidor) ----------
export type ToolCall = { name: string; input: unknown; output?: string };
export type PendingAction = { id: string; command: string; status?: string };
/** Fonte preservada no momento da resposta (document_search; sobrevive a edições do documento). */
export type Citation = {
  documentId: string;
  name: string;
  chunk_index: number;
  search_mode: string;
  score: number;
};
/** JEV Reflex (advisory, opt-in): decisão pré-resposta registrada; nunca gatilha/bloqueia. */
export type ReflexRun = {
  source: "jev" | "fallback";
  route?: string;
  confidence?: number;
  reason?: string;
  model?: string;
  latencyMs: number;
};
export type ChatStreamToolStartEvent = {
  type: "tool_start";
  tool: string;
  args: Record<string, unknown>;
};
export type ChatStreamToolEndEvent = {
  type: "tool_end";
  tool: string;
  args: Record<string, unknown>;
  durationMs: number;
  ok: boolean;
};
export type ChatStreamEvent =
  | { type: "reflex"; reflex: ReflexRun }
  | { type: "progress"; step: number; tool?: string }
  | { type: "delta"; text: string }
  | ChatStreamToolStartEvent
  | ChatStreamToolEndEvent
  | { type: "final"; exchange: ChatExchange }
  | { type: "error"; code: string };

export type ChatStreamCallbacks =
  | ((e: ChatStreamEvent) => void)
  | {
      onEvent?: (e: ChatStreamEvent) => void;
      onDelta?: (text: string) => void;
      onToolStart?: (ev: { tool: string; args: Record<string, unknown> }) => void;
      onToolEnd?: (ev: {
        tool: string;
        args: Record<string, unknown>;
        durationMs: number;
        ok: boolean;
      }) => void;
      onReflex?: (reflex: ReflexRun) => void;
      onProgress?: (ev: { step: number; tool?: string }) => void;
    };
export type ChatReply = {
  reply: string;
  reasoning?: string;
  tools?: ToolCall[];
  pending?: PendingAction[];
};
export type ConversationSummary = {
  id: string;
  title: string;
  agent_id?: string | null;
  created_at: string;
  updated_at: string;
};
export type MessageVersion = {
  id: string;
  label: string;
  reply: string;
  provider: string;
  model: string;
  createdAt: string;
};
export type ChatOptions = {
  conselho?: boolean | undefined;
};
export type ConversationMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  meta?: {
    reasoning?: string;
    tools?: ToolCall[];
    pending?: PendingAction[];
    citations?: Citation[];
    reflex?: ReflexRun;
    versions?: MessageVersion[];
    activeVersionId?: string;
    feedback?: 1 | -1;
  } | null;
};
export type ChatExchange = ChatReply & {
  conversation: ConversationSummary | null;
  userMessage?: { id: string; content: string; created_at: string };
  assistantMessageId?: string;
  duplicate?: boolean;
  citations?: Citation[];
  reflex?: ReflexRun | null;
  versions?: MessageVersion[];
  activeVersionId?: string;
  feedback?: 1 | -1;
};

/** Conversas do administrador, mais recentes primeiro (vazio no modo demonstração). */
export async function listConversations(): Promise<ConversationSummary[]> {
  if (await ping()) return api<ConversationSummary[]>("/api/conversations");
  return [];
}

/** Uma conversa com as mensagens persistidas (404 se não existir ou não for do usuário). */
export async function openConversation(
  id: string,
): Promise<{ conversation: ConversationSummary; messages: ConversationMessage[] }> {
  return api(`/api/conversations/${encodeURIComponent(id)}`);
}

export async function deleteConversation(id: string): Promise<void> {
  if (await ping()) await api(`/api/conversations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** Cria uma conversa vazia com título explícito (usada pelo Multimodal Studio). */
export async function createConversation(title: string): Promise<ConversationSummary | null> {
  if (!(await ping())) return null;
  return await api<ConversationSummary>("/api/conversations", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

/**
 * Envia UMA mensagem e recebe a troca persistida. `clientMsgId` é gerado no cliente e reutilizado
 * em retries — o servidor nunca duplica a mesma mensagem. Com `conversationId` nulo, o servidor
 * cria a conversa (título derivado da mensagem).
 */
export async function chatConversation(
  conversationId: string | null,
  message: string,
  clientMsgId: string,
  agentId?: string,
  options?: ChatOptions,
): Promise<ChatExchange> {
  if (await ping())
    return api<ChatExchange>("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: conversationId ?? undefined,
        message,
        clientMsgId,
        agentId,
        ...(options?.conselho ? { options: { conselho: true } } : {}),
      }),
    });
  await new Promise((r) => setTimeout(r, 700));
  return {
    conversation: null,
    reply: `**Modo demonstração.** Recebi: _"${message}"_.\n\nPara respostas reais, instale o Jarvis local (scripts/instalar) e configure um provedor como Ollama em **Configurações**.`,
    reasoning: "Serviço local indisponível; resposta simulada.",
    tools: [],
    pending: [],
  };
}

/**
 * Envio com STREAMING de progresso (/api/chat/stream, NDJSON): os eventos ao vivo chegam por
 * `onEvent` (reflex/progress) e a troca PERSISTIDA completa chega no evento `final`.
 *
 * Retornos:
 *  - `ChatExchange`        → sucesso (evento final recebido; use-o como no chatConversation);
 *  - `null`                → stream indisponível: chame o fallback `chatConversation(...)`;
 *  - `Error("stream_incomplete:")` or `("stream_incomplete:<code>")` → o stream começou, mas
 *    não terminou (o run falhou): NÃO rode o fallback (evita reexecutar um run já a meio);
 *    propague para o Fluxo de retry da interface (clientMsgId idempotente).
 *
 * O POST /api/chat continua sendo a fonte de verdade para compatibilidade/demonstração.
 */
export async function chatConversationStream(
  conversationId: string | null,
  message: string,
  clientMsgId: string,
  agentId: string | undefined,
  onEvent: ChatStreamCallbacks,
  signal?: AbortSignal,
  options?: ChatOptions,
): Promise<ChatExchange | null> {
  if (!(await ping())) return null;
  const h: Record<string, string> = { "content-type": "application/json" };
  const csrf = csrfToken();
  if (csrf) h["x-jarvis-csrf"] = csrf;
  let res: Response;
  try {
    res = await fetch(`${bridgeUrl()}/api/chat/stream`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({
        conversationId: conversationId ?? undefined,
        message,
        clientMsgId,
        agentId,
        ...(options?.conselho ? { options: { conselho: true } } : {}),
      }),
      credentials: "include",
      ...(signal ? { signal } : {}),
    });
  } catch {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    return null; // rede falhou antes do stream: fallback normal
  }
  if (!res.ok || !res.body) return null; // (ex.: 401/404/502/rota ausente em build antigo) — fallback
  const dispatch = (ev: ChatStreamEvent) => {
    if (typeof onEvent === "function") {
      onEvent(ev);
      return;
    }
    if (ev.type === "delta") onEvent.onDelta?.(ev.text);
    else if (ev.type === "tool_start")
      onEvent.onToolStart?.({ tool: ev.tool, args: ev.args ?? {} });
    else if (ev.type === "tool_end")
      onEvent.onToolEnd?.({
        tool: ev.tool,
        args: ev.args ?? {},
        durationMs: ev.durationMs ?? 0,
        ok: Boolean(ev.ok),
      });
    else if (ev.type === "reflex") onEvent.onReflex?.(ev.reflex);
    else if (ev.type === "progress")
      onEvent.onProgress?.(ev.tool ? { step: ev.step, tool: ev.tool } : { step: ev.step });
    onEvent.onEvent?.(ev);
  };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  let exchange: ChatExchange | null = null;
  let lastError = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      let ev: ChatStreamEvent;
      try {
        ev = JSON.parse(line);
      } catch {
        continue; // linha parcial/corrompida: em vez de mentir, ignora
      }
      if (ev.type === "final") exchange = ev.exchange;
      else if (ev.type === "error") lastError = ev.code;
      dispatch(ev);
    }
  }
  if (!exchange) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    throw new Error(`stream_incomplete:${lastError}`); // run falhou no meio: propagar para retry
  }
  return exchange;
}

export type CalendarAvailabilitySlot = {
  start: string;
  end: string;
  durationMinutes?: number;
  titles?: string[];
};

export type CalendarAvailability = {
  from: string;
  to: string;
  durationMinutes: number;
  available: boolean;
  busy: CalendarAvailabilitySlot[];
  free: CalendarAvailabilitySlot[];
};

/** Consulta disponibilidade consolidada sobre `cal_events` (Fase 1 / Sub-step 1.5). */
export async function getCalendarAvailability(params?: {
  from?: string;
  to?: string;
  durationMinutes?: number;
}): Promise<CalendarAvailability | null> {
  if (!(await ping())) return null;
  const qs = new URLSearchParams();
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  if (typeof params?.durationMinutes === "number") {
    qs.set("durationMinutes", String(params.durationMinutes));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return api<CalendarAvailability>(`/api/calendar/availability${suffix}`);
}

/** Envia avaliação 👍 (+1) ou 👎 (-1) do usuário para aprendizado EMA do roteador (A2b). */
export async function sendRouterFeedback(params: {
  conversationId?: string | null | undefined;
  messageId: string;
  rating: 1 | -1;
}): Promise<{ ok: boolean; rating: 1 | -1 }> {
  return api<{ ok: boolean; rating: 1 | -1 }>("/api/router/feedback", {
    method: "POST",
    body: JSON.stringify({
      ...(params.conversationId ? { conversationId: params.conversationId } : {}),
      messageId: params.messageId,
      rating: params.rating,
    }),
  });
}

/** Alterna ou reverte a versão ativa de uma resposta do assistente com `meta.versions` (A3). */
export async function switchMessageVersion(
  conversationId: string,
  messageId: string,
  versionId: string,
): Promise<{
  ok: boolean;
  conversationId: string;
  messageId: string;
  activeVersionId: string;
  content: string;
  versions: MessageVersion[];
}> {
  return api(
    `/api/conversations/${encodeURIComponent(conversationId)}/messages/${encodeURIComponent(messageId)}/version`,
    {
      method: "POST",
      body: JSON.stringify({ versionId }),
    },
  );
}
