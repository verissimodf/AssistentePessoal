// Rotas de e-mail nativo, arquivo Gmail (M1/M2) e rascunhos.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { AuthError } from "../auth.js";
import { audit } from "../db.js";
import { getMailArchive } from "../mail-archive-service.js";
import { MailArchiveError } from "../mail-archive.js";
import { getDraftStore } from "../mail-drafts.js";
import { getMailService } from "../mail-service.js";
import { ACCOUNT_TYPES, MailError, redactAccount, validateOutgoing } from "../mail.js";
import { getSettings, updateSettings } from "../settings.js";
import { queueApproval } from "../tools.js";

export function registerMailRoutes(route, ctx) {
  const { me, numParam } = ctx;
  // ---------- Phase 4: e-mail (F4.2/F4.3/F4.5/F4.9) ----------
  // The transport is a mock placeholder (see mail-service.js): no provider is contacted, nothing is
  // sent. Ownership is enforced in the service (account resolved per adminId); "not yours" and "does
  // not exist" are indistinguishable. Reads use `comms:read`; the manual send is human-session only
  // and requires the explicit confirmation ENVIAR (D9). No body is ever persisted or audited.

  route("GET", "/api/mail/accounts", "comms:read", ({ principal }) => {
    const comms = getSettings(principal.adminId)?.comms || {};
    const list = ACCOUNT_TYPES.filter(
      (t) => comms[t] && comms[t].enabled !== false && typeof comms[t] === "object",
    ).map((t) => redactAccount({ ...comms[t], type: t }));

    const cfConfigured = Boolean(
      process.env.JARVIS_MAILFLARE_API_KEY ||
      process.env.CF_TOKEN ||
      process.env.JARVIS_MAILFLARE_URL ||
      process.env.JARVIS_MAIL_TRANSPORT === "cloudflare",
    );

    if (comms.cloudflare?.enabled !== false) {
      const cf = getMailService().resolveAccount?.(principal.adminId, "cloudflare");
      if (cf && (cf.apiKey || cfConfigured)) {
        const redacted = redactAccount({ ...cf, type: "cloudflare" });
        const cfIdx = list.findIndex((a) => a.type === "cloudflare");
        if (cfIdx >= 0) {
          list[cfIdx] = redacted;
          // Se Cloudflare for o transporte primário pelo .env, prioriza no topo
          if (
            process.env.JARVIS_MAIL_TRANSPORT === "cloudflare" ||
            process.env.JARVIS_MAILFLARE_URL
          ) {
            list.splice(cfIdx, 1);
            list.unshift(redacted);
          }
        } else {
          if (
            process.env.JARVIS_MAIL_TRANSPORT === "cloudflare" ||
            process.env.JARVIS_MAILFLARE_URL
          ) {
            list.unshift(redacted);
          } else {
            list.push(redacted);
          }
        }
      }
    }
    return list;
  });
  route("DELETE", "/api/mail/:account", "session", ({ params, principal }) => {
    const account = params.account;
    if (!ACCOUNT_TYPES.includes(account)) throw new MailError(400, "invalid_account");
    updateSettings({ comms: { [account]: null } }, { adminId: me(principal), allowGlobal: false });
    audit("mail.account_removed", { account, adminId: me(principal) });
    return { ok: true, removed: account };
  });
  // P1-B: prova conectividade e autenticação IMAP/SMTP SEM enviar mensagem. Sessão humana + CSRF.
  // Falha de conexão é RESULTADO do teste (200 com estados), não erro do servidor; configuração
  // incompleta é erro de validação (400). Nenhuma credencial ou texto do provedor é retornado.
  route("POST", "/api/mail/:account/test-connection", "session", ({ params, principal }) =>
    getMailService().testConnection(principal.adminId, params.account),
  );
  route("GET", "/api/mail/:account/messages", "comms:read", ({ params, query, principal }) =>
    getMailService().list(principal.adminId, params.account, {
      limit: numParam(query.get("limit")),
      offset: numParam(query.get("offset")),
    }),
  );
  route("GET", "/api/mail/:account/search", "comms:read", ({ params, query, principal }) => {
    // Forward every non-paging parameter so the core can reject forbidden/unknown filters explicitly.
    const criteria = {};
    for (const [k, v] of query) {
      if (k === "limit" || k === "offset") continue;
      criteria[k] = k === "unseen" ? v === "true" : v;
    }
    return getMailService().search(principal.adminId, params.account, criteria, {
      limit: numParam(query.get("limit")),
      offset: numParam(query.get("offset")),
    });
  });
  route("GET", "/api/mail/:account/messages/:id", "comms:read", ({ params, principal }) =>
    getMailService().read(principal.adminId, params.account, params.id),
  );
  route("POST", "/api/mail/:account/send", "session", ({ params, body, principal }) =>
    getMailService().send(principal.adminId, params.account, body),
  );
  // ---------- PR-M1: arquivo local completo do Gmail (somente leitura) ----------
  // Conta com ID próprio por admin; senha de app cifrada e nunca devolvida. Conectar,
  // testar, sincronizar e pausar são sessão humana; listar/buscar/ler usam comms:read.
  // Nada aqui envia nem organiza (PR-M2). Erros saem como código fechado, sem texto do
  // provedor e sem credencial.
  const mailArchiveRoute = (fn) => async (ctx) => {
    try {
      return await fn(ctx);
    } catch (e) {
      if (e instanceof MailArchiveError) throw new AuthError(e.status, e.code);
      throw e;
    }
  };
  route(
    "GET",
    "/api/mail-archive/accounts",
    "comms:read",
    mailArchiveRoute(({ principal }) => getMailArchive().listAccounts(principal.adminId)),
  );
  route(
    "POST",
    "/api/mail-archive/accounts/gmail",
    "session",
    mailArchiveRoute(({ body, principal }) =>
      getMailArchive().createGmailAccount(principal.adminId, body || {}),
    ),
  );
  route(
    "DELETE",
    "/api/mail-archive/accounts/:id",
    "session",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().disconnectAccount(principal.adminId, params.id),
    ),
  );
  route(
    "POST",
    "/api/mail-archive/accounts/:id/test-connection",
    "session",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().testConnection(principal.adminId, params.id),
    ),
  );
  route(
    "POST",
    "/api/mail-archive/accounts/:id/sync",
    "session",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().syncAccount(principal.adminId, params.id),
    ),
  );
  route(
    "POST",
    "/api/mail-archive/accounts/:id/pause",
    "session",
    mailArchiveRoute(({ params, body, principal }) =>
      getMailArchive().setPaused(principal.adminId, params.id, body?.paused !== false),
    ),
  );
  route(
    "GET",
    "/api/mail-archive/accounts/:id/search",
    "comms:read",
    mailArchiveRoute(({ params, query, principal }) =>
      getMailArchive().search(principal.adminId, params.id, {
        q: query.get("q") || undefined,
        from: query.get("from") || undefined,
        since: query.get("since") || undefined,
        before: query.get("before") || undefined,
        label: query.get("label") || undefined,
        folder: query.get("folder") || undefined,
        hasAttachment: query.has("hasAttachment")
          ? query.get("hasAttachment") === "true"
          : undefined,
        limit: numParam(query.get("limit")),
        offset: numParam(query.get("offset")),
      }),
    ),
  );
  route(
    "GET",
    "/api/mail-archive/accounts/:id/messages/:messageId",
    "comms:read",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().readMessage(principal.adminId, params.id, params.messageId),
    ),
  );

  // PR-M2: envio aprovado + organização. Preparar envio (sessão humana ou agente)
  // nunca envia: enfileira aprovação D9 com fingerprint; a resolução executa.
  // Organização direta do painel é imediata até o limiar do núcleo; lote grande e
  // lixeira em lote enfileiram aprovação. Estados sent/failed/unknown são listáveis.
  route(
    "POST",
    "/api/mail-archive/accounts/:id/send/prepare",
    "session",
    mailArchiveRoute(({ params, body, principal }) => {
      const outgoing = getMailArchive().prepareSend(principal.adminId, params.id, body || {});
      const summary =
        `Enviar e-mail Gmail para ${outgoing.to.join(", ")}: ${outgoing.subject}`.slice(0, 500);
      const approvalId = queueApproval(
        {
          command: summary,
          action: {
            kind: "gmail_send",
            outgoingId: outgoing.id,
            fingerprint: outgoing.fingerprint,
          },
        },
        principal.adminId,
      );
      return { outgoing, approvalId, state: "pending_approval" };
    }),
  );
  route(
    "GET",
    "/api/mail-archive/accounts/:id/outgoing",
    "comms:read",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().listOutgoing(principal.adminId, params.id),
    ),
  );
  route(
    "POST",
    "/api/mail-archive/outgoing/:id/remote-draft",
    "session",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().saveRemoteDraft(principal.adminId, params.id),
    ),
  );
  route(
    "POST",
    "/api/mail-archive/outgoing/:id/reconcile",
    "session",
    mailArchiveRoute(({ params, principal }) =>
      getMailArchive().reconcileSend(principal.adminId, params.id),
    ),
  );
  route(
    "POST",
    "/api/mail-archive/accounts/:id/organize",
    "session",
    mailArchiveRoute(async ({ params, body, principal }) => {
      const request = getMailArchive().prepareOrganize(principal.adminId, params.id, body || {});
      if (!request.requiresApproval)
        return getMailArchive().executeOrganize(principal.adminId, request.id, request.fingerprint);
      const summary =
        `Organizar Gmail: ${request.action} em ${request.count} mensagem(ns)${request.target ? ` → ${request.target}` : ""}`.slice(
          0,
          500,
        );
      const approvalId = queueApproval(
        {
          command: summary,
          action: {
            kind: "gmail_organize",
            requestId: request.id,
            fingerprint: request.fingerprint,
          },
        },
        principal.adminId,
      );
      return { ...request, approvalId, state: "pending_approval" };
    }),
  );
  // Drafts for human approval (D9): created by an agent/bot tool, reviewed and confirmed by a human.
  // The body lives only in process memory (mail-drafts.js) — never persisted, never audited.
  const draftView = (d) => ({
    ...d,
    createdAt: new Date(d.createdAt).toISOString(),
    expiresAt: new Date(d.expiresAt).toISOString(),
  });
  route("GET", "/api/mail/drafts", "session", ({ principal }) =>
    getDraftStore().list(principal.adminId).map(draftView),
  );
  route("GET", "/api/mail/drafts/:id", "session", ({ params, principal }) => {
    const d = getDraftStore().get(params.id, principal.adminId);
    if (!d) throw new AuthError(404, "not_found");
    return draftView(d);
  });
  route("DELETE", "/api/mail/drafts/:id", "session", ({ params, principal }) => {
    if (!getDraftStore().cancel(params.id, principal.adminId))
      throw new AuthError(404, "not_found");
    return { ok: true };
  });
  // P1-A: human-created drafts live in the SAME transient store (D9). Creating or editing a draft is
  // NOT an authorisation to send: the send still requires a human `POST /:id/send` with ENVIAR, the
  // body is never persisted and the TTL semantics stay identical to agent-created drafts.
  /** Map a MailError from `validateOutgoing` onto the route contract without exposing internals. */
  const rejectBadDraftInput = (e) => {
    if (e instanceof MailError) throw new AuthError(e.status, e.code);
    throw e;
  };
  route("POST", "/api/mail/drafts", "session", ({ body, principal }) => {
    const account = String(body?.account ?? "");
    // The account must resolve FOR THIS ADMIN (ownership) — otherwise composition is meaningless.
    const resolved =
      getSettings(principal.adminId)?.comms?.[account] ||
      getMailService().resolveAccount?.(principal.adminId, account);
    if (!resolved || resolved.enabled === false) throw new AuthError(400, "invalid_account");
    let outgoing;
    try {
      outgoing = validateOutgoing({ to: body?.to, subject: body?.subject, body: body?.body });
    } catch (e) {
      rejectBadDraftInput(e);
    }
    const { id, expiresAt } = getDraftStore().put({
      adminId: principal.adminId,
      account,
      to: outgoing.to,
      subject: outgoing.subject,
      body: outgoing.text,
    });
    audit("mail.draft_created", { admin: principal.adminId, status: "pending_review" });
    return { id, state: "pending", account, to: outgoing.to, subject: outgoing.subject, expiresAt };
  });
  route("PUT", "/api/mail/drafts/:id", "session", ({ params, body, principal }) => {
    let outgoing;
    try {
      outgoing = validateOutgoing({ to: body?.to, subject: body?.subject, body: body?.body });
    } catch (e) {
      rejectBadDraftInput(e);
    }
    const edited = getDraftStore().edit(params.id, principal.adminId, {
      to: outgoing.to,
      subject: outgoing.subject,
      body: outgoing.text,
    });
    if (!edited) throw new AuthError(404, "not_found"); // terminal, foreign and unknown alike
    audit("mail.draft_edited", { admin: principal.adminId, status: "pending_review" });
    return edited;
  });
  route("POST", "/api/mail/drafts/:id/send", "session", async ({ params, body, principal }) => {
    if (body.confirm !== "ENVIAR") throw new AuthError(400, "confirmation_required");
    const pending = getDraftStore().get(params.id, principal.adminId);
    if (!pending || pending.state !== "pending") throw new AuthError(404, "not_found");
    getMailService().peekRate(principal.adminId, pending.account, "send"); // reject before consuming the draft
    const draft = getDraftStore().claim(params.id, principal.adminId); // single-use claim, before sending
    if (!draft) throw new AuthError(404, "not_found");
    try {
      const result = await getMailService().send(principal.adminId, draft.account, {
        to: draft.to,
        subject: draft.subject,
        body: draft.body,
        confirm: "ENVIAR",
      });
      getDraftStore().settle(params.id, principal.adminId, "sent");
      return { ...result, state: "sent" };
    } catch (e) {
      // Ambiguous provider result → `unknown`: the message MAY have gone out, so never invite a resend.
      getDraftStore().settle(
        params.id,
        principal.adminId,
        e?.outcome === "unknown" ? "unknown" : "failed",
      );
      throw e;
    }
  });
}
