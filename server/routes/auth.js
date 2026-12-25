// Rotas de setup/login/logout, admins, sessões, tokens, OAuth, aprovações, auditoria, session-focus.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { hideDeniedApproval } from "../approval-hidden.js";
import { AuthError, isVerifiedAdmin } from "../auth.js";
import { browserActionReview } from "../browser-approval.js";
import { audit, auth, db, listApprovals, listEvidence, listExecutions } from "../db.js";
import { finalizeReaInvestigation } from "../engineering.js";
import {
  OAuthError,
  beginOAuth,
  completeOAuth,
  disconnectOAuth,
  listOAuthConnections,
} from "../oauth.js";
import { owns } from "../ownership.js";
import { getSessionFocus, updateSessionFocus } from "../session-focus.js";
import { cancelApproval, resolveApproval } from "../tools.js";

export function registerAuthRoutes(route, ctx) {
  const { cookieHeader, me, notFound, readCookie } = ctx;
  route("POST", "/api/auth/setup", "public", ({ body }) => auth.setupFirstAdmin(body));
  route("POST", "/api/auth/login", "public", ({ body, req, res }) => {
    const r = auth.login({
      username: body.username,
      password: body.password,
      ip: req.socket.remoteAddress,
      userAgent: req.headers["user-agent"],
      previousSid: readCookie(req),
    });
    res.setCookie = cookieHeader(r.sid, 12 * 3600, req);
    return { admin: r.admin, csrf: r.csrf };
  });
  // OAuth callback is public only because providers redirect the browser here. Its high-entropy,
  // single-use state is bound to the initiating admin and expires after ten minutes.
  route("GET", "/api/oauth/callback", "public", async ({ query }) => {
    try {
      if (query.get("error")) throw new OAuthError(400, "oauth_denied");
      await completeOAuth({ state: query.get("state"), code: query.get("code") });
      return { __redirect: "/configuracoes?oauth=connected" };
    } catch {
      return { __redirect: "/configuracoes?oauth=failed" };
    }
  });

  // Session (human admin)
  route("GET", "/api/auth/me", "session", ({ principal }) => ({
    admin: { id: principal.adminId, username: principal.username },
    csrf: principal.csrf,
  }));
  route("POST", "/api/auth/logout", "session", ({ req, res }) => {
    auth.revokeSession(readCookie(req));
    res.setCookie = cookieHeader("", 0, req);
    return { ok: true };
  });
  route("GET", "/api/auth/admins", "session", () => auth.listAdmins());
  route("POST", "/api/auth/admins", "session", ({ principal, body }) =>
    auth.createAdmin(principal, body),
  );
  route("DELETE", "/api/auth/admins/:id", "session", ({ principal, params }) =>
    auth.removeAdmin(principal, params.id),
  );
  route("GET", "/api/auth/sessions", "session", ({ principal }) =>
    auth.listSessions(principal.adminId),
  );
  route("DELETE", "/api/auth/sessions/:id", "session", ({ principal, params }) =>
    auth.revokeSessionById(principal.adminId, params.id),
  );
  route("GET", "/api/auth/tokens", "session", () => auth.listServiceTokens());
  route("POST", "/api/auth/tokens", "session", ({ principal, body }) => {
    // Emitir credencial de longa duração pela API exige reautenticação recente (D_REC-3):
    // uma sessão deixada aberta não basta para criar um token que sobrevive ao logout.
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    return auth.createServiceToken(principal, body);
  });
  route("DELETE", "/api/auth/tokens/:id", "session", ({ principal, params }) =>
    auth.revokeServiceToken(principal, params.id),
  );
  // Fase G: troca da PRÓPRIA senha (sessão humana + CSRF; encerra as outras sessões deste admin).
  route("POST", "/api/auth/password", "session", ({ body, principal }) =>
    auth.changePassword(principal, body),
  );
  route("GET", "/api/oauth/connections", "session", ({ principal }) =>
    listOAuthConnections(principal.adminId),
  );
  route("POST", "/api/oauth/:provider/start", "session", ({ principal, params, body }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    return beginOAuth(principal.adminId, params.provider, { includeSend: !!body.includeSend });
  });
  route("POST", "/api/oauth/:provider/disconnect", "session", ({ principal, params, body }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    if (body.confirm !== "DESCONECTAR") throw new AuthError(400, "confirmation_required");
    if (!disconnectOAuth(principal.adminId, params.provider)) notFound();
    return { ok: true };
  });
  route("POST", "/api/approvals/:id", "session", async ({ params, body, principal }) => {
    if (!owns(principal?.adminId, "approval", params.id)) throw new AuthError(404, "not_found");
    const adminId = me(principal);
    const approve = !!body.approve;

    // Resolve the approval (runs reaAnalyzeApproved for rea_analyze)
    const result = await resolveApproval(params.id, !!body.approve, principal, {
      confirmWrite: body.confirmWrite === true,
      fingerprint: typeof body.fingerprint === "string" ? body.fingerprint : null,
    });

    // If REA analysis was approved and succeeded, finalize the Engineering investigation
    if (approve && result.reaEvidence) {
      const actionRow = db
        .prepare("SELECT action FROM approval_actions WHERE approval_id = ?")
        .get(params.id);
      if (actionRow?.action) {
        try {
          const action = JSON.parse(actionRow.action);
          // Apenas aprovações originadas pelo fluxo Engineering carregam investigationId.
          // O `/rea` avulso continua independente e não passa por finalização de investigação.
          if (action.kind === "rea_analyze" && action.investigationId) {
            const finalizeResult = await finalizeReaInvestigation(
              adminId,
              action,
              result.reaEvidence,
            );
            if (!finalizeResult.success) {
              // Finalization failed - investigation remains in failed state
              console.error("finalizeReaInvestigation failed:", finalizeResult.error);
            }
          }
        } catch (e) {
          console.error("finalizeReaInvestigation error:", e);
        }
      }
    }

    return result;
  });
  route("DELETE", "/api/approvals/:id", "session", ({ params, principal }) =>
    hideDeniedApproval(db, audit, params.id, principal),
  );
  // Cancelamento seguro de aprovação em execução: rota session com CSRF (o dispatcher já exige
  // X-Jarvis-CSRF em MUTATING para sessões cookie). Ownership + só estados em execução.
  route("POST", "/api/approvals/:id/cancel", "session", async ({ params, principal }) =>
    cancelApproval(params.id, principal),
  );
  const pendingBrowserAction = (id) => {
    const row = db.prepare("SELECT status FROM approvals WHERE id = ?").get(id);
    if (!row || row.status !== "pending") notFound();
    const stored = db.prepare("SELECT action FROM approval_actions WHERE approval_id = ?").get(id);
    if (!stored) notFound();
    let action;
    try {
      action = JSON.parse(stored.action);
    } catch {
      notFound();
    }
    if (action?.kind !== "browser_action") notFound();
    return action;
  };
  route("GET", "/api/approvals/:id/review", "session", ({ params, principal }) => {
    if (!owns(principal?.adminId, "approval", params.id)) notFound();
    return { review: browserActionReview(pendingBrowserAction(params.id)) };
  });
  route("POST", "/api/approvals/:id/reveal", "session", ({ params, principal }) => {
    if (!owns(principal?.adminId, "approval", params.id)) notFound();
    if (!isVerifiedAdmin(principal) || !auth.hasRecentReauth(principal))
      throw new AuthError(403, "reauth_required");
    return { review: browserActionReview(pendingBrowserAction(params.id), { reveal: true }) };
  });
  // Evidência por execução (P0): mesmo portão de posse da aprovação — foreign/legacy/unknown → 404.
  // Só metadados técnicos (estado, código de saída, verificação); nunca conteúdo privado.
  route("GET", "/api/approvals/:id/evidence", "session", ({ params, principal }) => {
    if (!owns(principal?.adminId, "approval", params.id)) throw new AuthError(404, "not_found");
    return { approvalId: params.id, evidence: listEvidence(params.id) };
  });
  // Painel (P0.1): listagens owner-scoped — só metadados (nunca output/conteúdo). Sem sessão → 401.
  route("GET", "/api/approvals", "session", ({ principal }) => ({
    approvals: listApprovals(me(principal)),
  }));
  route("GET", "/api/executions", "session", ({ principal }) => ({
    executions: listExecutions(me(principal)),
  }));

  // P0.2 — Foco da sessão: objetivo/resumo/decisões EDITÁVEIS e persistidos por dono (migração
  // v11). Sempre pelo admin da sessão — sem leitura cruzada e sem conteúdo na auditoria. Pendências
  // e "próximo passo" NÃO entram aqui: o painel deriva-os de aprovações/execuções reais.
  route("GET", "/api/session-focus", "session", ({ principal }) => getSessionFocus(me(principal)));
  route("PUT", "/api/session-focus", "session", ({ body, principal }) =>
    updateSessionFocus(me(principal), body),
  );
  // Audit is append-only and has no owner column. The detail JSON carries the admin identity in
  // different fields depending on the event (admin/adminId/by/owner/fromAdmin/toAdmin). The route
  // filters by the authenticated principal's adminId; unowned/global events stay invisible to
  // personal queries instead of leaking across administrators.
  const AUDIT_OWNER_FIELDS = ["admin", "adminId", "by", "owner", "fromAdmin", "toAdmin"];
  route("GET", "/api/audit", "audit:read", ({ principal }) => {
    const adminId = principal?.adminId;
    if (!adminId) return [];
    const owned = AUDIT_OWNER_FIELDS.map((field) => `json_extract(detail, '$.${field}') = ?`).join(
      " OR ",
    );
    return db
      .prepare(
        `SELECT id, at, kind, detail FROM audit
         WHERE json_valid(detail) AND (${owned})
         ORDER BY id DESC LIMIT 200`,
      )
      .all(...AUDIT_OWNER_FIELDS.map(() => adminId));
  });
}
