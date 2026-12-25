// Rotas de AgentMail (isolado para remoção no PR-M3).
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
// ATENÇÃO (PR-M3): este módulo isola TODAS as rotas do AgentMail. A remoção total
// do AgentMail deve apagar este arquivo, o registro em index.js e server/agentmail.js.
import {
  agentMailConfig,
  claimAgentMailInbox,
  createAgentMailClient,
  getAgentMailClient,
  insertAgentMailEvent,
  listAgentMailEvents,
  verifySvixSignature,
} from "../agentmail.js";
import { AuthError } from "../auth.js";
import { audit } from "../db.js";
import { ClaimError, owns } from "../ownership.js";
import { getSettings, updateSettings } from "../settings.js";

export function registerAgentmailRoutes(route, ctx) {
  // Rejeições do webhook público não podem virar uma linha de auditoria permanente por
  // requisição: `audit` é append-only e o SQLite cresceria sem teto com POSTs anônimos.
  // No máximo uma linha por (status, IP) a cada 60 s, com a contagem suprimida.
  const webhookRejections = new Map();
  function auditWebhookRejection(status, ip) {
    const key = `${status}|${ip || "?"}`;
    const now = Date.now();
    const prev = webhookRejections.get(key);
    if (prev && now - prev.at < 60_000) {
      prev.n += 1;
      return;
    }
    audit("agentmail.webhook_rejected", {
      status,
      account: "agentmail",
      suppressed: prev ? prev.n : 0,
    });
    if (!webhookRejections.has(key) && webhookRejections.size >= 512) {
      webhookRejections.delete(webhookRejections.keys().next().value);
    }
    webhookRejections.set(key, { at: now, n: 0 });
  }

  // ---------- AgentMail (integração server-side; ver server/agentmail.js) ----------
  // Webhook `message.received` (Svix): rota PÚBLICA por natureza — AgentMail que entrega — mas
  // autenticada pela assinatura HMAC do envelope e dedupe por svix-id. O choke point continua sendo
  // a única porta de auth: qualquer desvio de assinatura/segredo é 400/503 fail-closed.
  route(
    "POST",
    "/api/integrations/agentmail/webhook",
    "public",
    ({ rawBody: raw, req }) => {
      const ip = req?.socket?.remoteAddress;
      const cfg = agentMailConfig();
      if (!cfg.enabled) {
        auditWebhookRejection("integration_disabled", ip);
        throw new AuthError(503, "integration_disabled");
      }
      if (!cfg.webhookSecret) {
        auditWebhookRejection("secret_missing", ip);
        throw new AuthError(503, "integration_unconfigured");
      }
      const svixId = req.headers["svix-id"];
      const verified = verifySvixSignature(raw, req.headers, cfg.webhookSecret);
      if (!verified) {
        auditWebhookRejection(svixId ? "bad_signature" : "missing_headers", ip);
        throw new AuthError(400, "invalid_signature");
      }
      let evt = null;
      try {
        evt = JSON.parse(raw.toString("utf8"));
      } catch {
        auditWebhookRejection("bad_json", ip);
        throw new AuthError(400, "invalid_json");
      }
      const m = evt?.message ?? {};
      const dup = insertAgentMailEvent({
        svixId,
        eventType: evt?.event_type,
        eventId: evt?.event_id,
        inboxId: m.inbox_id,
        threadId: m.thread_id,
        messageId: m.message_id,
        from: m.from,
        subject: m.subject,
        to: m.to,
        receivedAt: m.created_at ?? m.timestamp,
      });
      audit(dup ? "agentmail.webhook_received" : "agentmail.webhook_duplicate", {
        status: "accepted",
        account: "agentmail",
        type: String(evt?.event_type ?? "").slice(0, 64),
      });
      return { ok: true, duplicated: !dup };
    },
    { raw: true },
  );

  // Diagnóstico da integração (somente sessão verificada): SEM extrair segredos — só presença.
  route("GET", "/api/integrations/agentmail/status", "session", ({ principal }) => {
    const cfg = agentMailConfig(process.env, getSettings(principal.adminId));
    return {
      enabled: cfg.enabled,
      hasApiKey: !!cfg.apiKey,
      hasWebhookSecret: !!cfg.webhookSecret,
      inboxId:
        cfg.inboxId && owns(principal.adminId, "agentmail_inbox", cfg.inboxId) ? cfg.inboxId : null,
      inboxClaimed: !!cfg.inboxId && owns(principal.adminId, "agentmail_inbox", cfg.inboxId),
      webhookId: cfg.webhookId || null,
    };
  });

  // Inbox ownership is an explicit claim, never inferred from the shared organization API key.
  route("POST", "/api/integrations/agentmail/inbox/claim", "session", ({ body, principal }) => {
    try {
      return claimAgentMailInbox(principal.adminId, body);
    } catch (e) {
      if (e instanceof ClaimError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });

  // Registro do webhook na AgentMail (sessão verificada): cria a assinatura nacional na org e
  // grava o segredo retornado direto no global_settings — o segredo nunca passa pela resposta.
  route(
    "POST",
    "/api/integrations/agentmail/webhook-register",
    "session",
    async ({ body, principal }) => {
      const publicUrl = String(body?.publicUrl || "").trim();
      if (!/^https:\/\/[a-z0-9.-]+(:\d+)?\/api\/integrations\/agentmail\/webhook$/.test(publicUrl))
        throw new AuthError(400, "invalid_public_url");
      const cfg = agentMailConfig(process.env, getSettings(principal.adminId));
      if (!cfg.enabled || !cfg.apiKey) throw new AuthError(400, "integration_missing_apikey");
      if (!cfg.inboxId || !owns(principal.adminId, "agentmail_inbox", cfg.inboxId))
        throw new AuthError(403, "inbox_not_owned");
      const client = createAgentMailClient(cfg);
      const webhook = await client.createWebhook(publicUrl, ["message.received"]);
      const data = { enabled: true, webhookId: String(webhook?.webhook_id ?? webhook?.id ?? "") };
      if (webhook?.secret) data.webhookSecret = String(webhook.secret);
      // allowGlobal integral: o chokepoint desta rota já garante isVerifiedAdmin (acesso "session").
      updateSettings({ integrations: { agentmail: data } });
      audit("agentmail.webhook_registered", {
        status: data.webhookId ? "registered" : "registered_no_id",
      });
      return { webhookId: data.webhookId, secretStored: !!data.webhookSecret, publicUrl };
    },
  );

  // Histórico de eventos recebidos (metadados, ordem cronológica decrescente): leitura por escopo.
  route("GET", "/api/integrations/agentmail/events", "comms:read", ({ query, principal }) => {
    const limit = Number(query.get("limit"));
    return { events: listAgentMailEvents({ adminId: principal.adminId, limit }) };
  });

  // Caixa AgentMail pela mesma conta de ferramentas (leitura on-demand; conteúdo sanitizado a jusante
  // quando usado como ferramenta — aqui é rota bruta da API): escopo comms:read, session/token.
  route(
    "GET",
    "/api/integrations/agentmail/messages",
    "comms:read",
    async ({ query, principal }) => {
      const cfg = agentMailConfig(process.env, getSettings(principal.adminId));
      if (!cfg.enabled || !cfg.apiKey) throw new AuthError(400, "integration_missing_apikey");
      const inboxId = cfg.inboxId;
      if (!inboxId || !owns(principal.adminId, "agentmail_inbox", inboxId))
        throw new AuthError(403, "inbox_not_owned");
      if (query.has("inbox") && query.get("inbox") !== inboxId)
        throw new AuthError(404, "inbox_not_found");
      const page = await getAgentMailClient().listMessages(inboxId, {
        limit: Math.max(1, Math.min(Number(query.get("limit")) || 10, 50)),
      });
      // Lista traz metadados apenas (como na referencia da API). Corpo só via get_message sob demanda.
      return { inboxId, messages: page?.messages ?? [], count: page?.count ?? 0 };
    },
  );
}
