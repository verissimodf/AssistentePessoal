// Cliente Telegram (Bot API) testável, sem rede nos testes.
//
// Verdade operacional (Fase 1, item 1.9): o canal é long-polling (`getUpdates`)
// por administrador, com o token nas settings pessoais cifradas do dono e um
// único `chatId` pareado. Não há webhook, mídia/voz nem aprovação D9 pelo
// Telegram — aprovação continua no painel.
//
// Defeitos corrigidos aqui (evidência no código anterior, em comms.js):
//  - token inválido/revogado (401/404) entrava em loop silencioso a cada 3 s,
//    sem estado visível e sem backoff;
//  - o offset vivia só em memória e era avançado ANTES de processar, então
//    uma falha no handler perdia a mensagem e um restart reentregava updates;
//  - erro de envio devolvia o corpo cru da API e falha de rede lançava exceção;
//  - nada validava o formato do token nem a presença do chat pareado antes
//    de montar uma aprovação de envio.
//
// Regras: o token nunca aparece em erro, log, auditoria ou status (só o
// estado); chat não pareado não executa nada (fail-closed); update duplicado
// é ignorado; o offset só avança depois do handler concluir.
export const TELEGRAM_TOKEN_RE = /^\d{5,}:[A-Za-z0-9_-]{20,}$/;
export const TELEGRAM_POLL_TIMEOUT_S = 5;
export const TELEGRAM_BASE_DELAY_MS = 3_000;
export const TELEGRAM_MAX_DELAY_MS = 5 * 60_000;

export function isValidBotToken(token) {
  return typeof token === "string" && TELEGRAM_TOKEN_RE.test(token.trim());
}

/** Configuração utilizável? Devolve o motivo claro quando não, sem vazar segredo. */
export function telegramConfigProblem(cfg) {
  if (!cfg?.enabled) return "Canal telegram não habilitado.";
  if (!cfg.botToken) return "Telegram sem token configurado (painel → Comunicações).";
  if (!isValidBotToken(cfg.botToken))
    return "Token do Telegram em formato inválido: gere um novo no @BotFather e atualize no painel.";
  if (cfg.chatId === undefined || cfg.chatId === null || String(cfg.chatId) === "")
    return "Telegram sem chat pareado (chatId) configurado.";
  return null;
}

export class TelegramError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = "TelegramError";
    this.code = code; // invalid_token | rate_limited | upstream | network | timeout | malformed
    this.status = status ?? null;
  }
}

const classify = (status) =>
  status === 401 || status === 404
    ? new TelegramError(
        "invalid_token",
        `Telegram recusou o token (HTTP ${status}): token inválido ou revogado. Gere um novo no @BotFather e atualize no painel.`,
        status,
      )
    : status === 429
      ? new TelegramError("rate_limited", "Telegram limitou as chamadas (HTTP 429).", status)
      : new TelegramError("upstream", `Telegram respondeu HTTP ${status}.`, status);

/** Chamada à Bot API com timeout; erros tipados e sem corpo cru nem token. */
export async function telegramApi(
  cfg,
  method,
  { fetchImpl = (...a) => globalThis.fetch(...a), timeoutMs = 15_000, params } = {},
) {
  const problem = telegramConfigProblem(cfg);
  if (problem) throw new TelegramError("invalid_token", problem);
  const qs = params ? `?${new URLSearchParams(params)}` : "";
  let r;
  try {
    r = await fetchImpl(`https://api.telegram.org/bot${cfg.botToken.trim()}/${method}${qs}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new TelegramError(
      e?.name === "TimeoutError" ? "timeout" : "network",
      e?.name === "TimeoutError"
        ? "Tempo esgotado ao falar com o Telegram."
        : "Telegram inacessível (falha de rede).",
    );
  }
  let body = null;
  try {
    body = await r.json();
  } catch {
    /* corpo malformado tratado abaixo */
  }
  if (!r.ok || body?.ok !== true) throw classify(r.status || 502);
  return body.result;
}

/** Envio com pós-condição: só confirma com o message_id emitido pelo provedor. */
export async function sendTelegramMessage(cfg, text, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? ((...a) => globalThis.fetch(...a));
  const problem = telegramConfigProblem(cfg);
  if (problem) return { output: problem, verify: { verifier: "config", ok: false } };
  let r;
  try {
    r = await fetchImpl(`https://api.telegram.org/bot${cfg.botToken.trim()}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: cfg.chatId, text }),
      signal: AbortSignal.timeout(deps.timeoutMs ?? 15_000),
    });
  } catch (e) {
    const err =
      e?.name === "TimeoutError"
        ? "Tempo esgotado ao enviar pelo Telegram; entrega não comprovada."
        : "Falha de rede ao enviar pelo Telegram; entrega não comprovada.";
    return { output: err, verify: { verifier: "network", ok: false } };
  }
  let body = null;
  try {
    body = await r.json();
  } catch {
    /* sem comprovação */
  }
  if (!r.ok || body?.ok !== true) {
    return {
      output: classify(r.status || 502).message,
      verify: { verifier: "http_status", ok: false },
    };
  }
  const id = body?.result?.message_id;
  return {
    output: "Enviado no Telegram.",
    verify:
      id !== undefined && id !== null && id !== ""
        ? { verifier: "provider_message_id", ok: true }
        : { verifier: "http_status", ok: false },
  };
}

/** Backoff exponencial com teto; token inválido espera o teto (não adianta insistir). */
export function telegramBackoffMs(failures, code) {
  if (code === "invalid_token") return TELEGRAM_MAX_DELAY_MS;
  return Math.min(TELEGRAM_BASE_DELAY_MS * 2 ** Math.max(0, failures - 1), TELEGRAM_MAX_DELAY_MS);
}

export function newTelegramPollState() {
  return { offset: 0, seen: new Set(), failures: 0, lastError: null, lastOkAt: null };
}

/**
 * Um ciclo de polling para um administrador. `state` é mutado (offset/seen/
 * failures) e pode ser persistido pelo chamador. Devolve { delivered, delayMs }.
 * O offset só avança após o handler concluir cada update; se o handler falhar,
 * o ciclo para e o update é reentregue no próximo ciclo (sem perda, com
 * deduplicação por update_id dentro do processo).
 */
export async function pollTelegramOnce(cfg, state, onMessage, deps = {}) {
  const problem = telegramConfigProblem(cfg);
  if (problem) {
    state.lastError = problem;
    return { delivered: 0, delayMs: TELEGRAM_MAX_DELAY_MS, problem };
  }
  let updates;
  try {
    updates = await telegramApi(cfg, "getUpdates", {
      ...deps,
      timeoutMs: deps.timeoutMs ?? (TELEGRAM_POLL_TIMEOUT_S + 10) * 1000,
      params: { timeout: String(TELEGRAM_POLL_TIMEOUT_S), offset: String(state.offset) },
    });
  } catch (e) {
    state.failures += 1;
    state.lastError = e.message;
    return { delivered: 0, delayMs: telegramBackoffMs(state.failures, e.code), error: e.code };
  }
  state.failures = 0;
  state.lastError = null;
  state.lastOkAt = new Date().toISOString();
  let delivered = 0;
  for (const u of Array.isArray(updates) ? updates : []) {
    if (!u || typeof u.update_id !== "number") continue;
    if (state.seen.has(u.update_id)) {
      state.offset = Math.max(state.offset, u.update_id + 1);
      continue;
    }
    const text = u.message?.text;
    const chatId = u.message?.chat?.id;
    if (text && String(chatId) === String(cfg.chatId)) {
      try {
        await onMessage(text);
      } catch {
        state.failures += 1;
        state.lastError = "Falha ao processar mensagem do Telegram; será reentregue.";
        return { delivered, delayMs: telegramBackoffMs(state.failures), error: "handler" };
      }
      delivered += 1;
    }
    state.seen.add(u.update_id);
    if (state.seen.size > 1000) state.seen = new Set([...state.seen].slice(-500));
    state.offset = Math.max(state.offset, u.update_id + 1);
  }
  return { delivered, delayMs: TELEGRAM_BASE_DELAY_MS };
}

// Estado visível por administrador (sem token, sem chatId, sem conteúdo).
const statusByAdmin = new Map();
export function recordTelegramStatus(adminId, patch) {
  statusByAdmin.set(String(adminId), { ...statusByAdmin.get(String(adminId)), ...patch });
}
export function getTelegramStatus(adminId) {
  return statusByAdmin.get(String(adminId)) ?? { state: "unknown" };
}
