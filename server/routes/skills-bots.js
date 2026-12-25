// Rotas de skills, router, CRUD agents/bots, runs, jobs.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import {
  AuthError,
  DEFAULT_BOT_SCOPES,
  effectiveBotAutonomy,
  effectiveBotScopes,
} from "../auth.js";
import { auditLegacyBlocked, listRuns, runBot } from "../bots.js";
import { recordMessageRouterFeedback } from "../conversations.js";
import { agents, audit, bots } from "../db.js";
import { listScheduledJobs } from "../jobs.js";
import {
  ROUTING_PROFILES,
  getLearnedRouterProfiles,
  getProviderTelemetry,
  getRouterStatus,
  recordRouterFeedback,
  recordVoiceMetric,
  resolveTaskSamplingProfile,
} from "../llm.js";
import { assignNew, dropOwnership, ownedIds, ownerOf, owns, tx } from "../ownership.js";
import { getCatalog, listSkills, loadSkill, matchSkillsForPrompt } from "../skills.js";

export function registerSkillsBotsRoutes(route, ctx) {
  const { me, notFound } = ctx;
  // ---------- skills (Hub Global de Skills: catalog, search & injection) ----------
  route("GET", "/api/skills", "skills:read", ({ query, principal }) => {
    const q = (query.get("q") || "").trim();
    const category = (query.get("category") || "").trim();
    const rawLimit = query.get("limit");
    const limit = rawLimit !== null && rawLimit !== "" ? Number(rawLimit) : undefined;

    const catalog = getCatalog();
    const allSkills = Array.isArray(catalog?.skills) ? catalog.skills : [];
    const categories = [...new Set(allSkills.map((s) => s.category).filter(Boolean))].sort();

    let results = [];
    if (q) {
      const scoredMatches = matchSkillsForPrompt(q, limit || 100);
      const seenIds = new Set(scoredMatches.map((m) => m.id));
      results = [...scoredMatches];

      // Fallback de correspondência por substring para capturar buscas literais exatas
      const qLower = q.toLowerCase();
      for (const s of allSkills) {
        if (!seenIds.has(s.id)) {
          const idLower = (s.id || "").toLowerCase();
          const nameLower = (s.name || "").toLowerCase();
          const descLower = (s.description || "").toLowerCase();
          const tagsArr = Array.isArray(s.tags) ? s.tags.map((t) => t.toLowerCase()) : [];
          if (
            idLower.includes(qLower) ||
            nameLower.includes(qLower) ||
            descLower.includes(qLower) ||
            tagsArr.some((t) => t.includes(qLower))
          ) {
            results.push({
              id: s.id,
              name: s.name,
              description: s.description,
              tags: s.tags || [],
              category: s.category || "general",
              path: s.path,
            });
            seenIds.add(s.id);
          }
        }
      }
    } else {
      results = listSkills({ category: category || undefined });
    }

    if (category && q) {
      const catLower = category.toLowerCase();
      results = results.filter((s) => (s.category || "").toLowerCase() === catLower);
    }

    if (limit && Number.isInteger(limit) && limit > 0) {
      results = results.slice(0, limit);
    }

    const routerStatus = getRouterStatus(me(principal));

    return {
      total: results.length,
      totalCatalog: catalog?.totalSkills || allSkills.length,
      categories,
      skills: results,
      routerStatus,
    };
  });

  route("GET", "/api/skills/:id", "skills:read", ({ params }) => {
    try {
      return loadSkill(params.id);
    } catch (err) {
      if (err.message === "path_traversal_detected" || err.message === "caminho_invalido") {
        throw new AuthError(400, "invalid_skill_path");
      }
      if (err.message === "skill_not_found" || err.message === "skill_identifier_required") {
        throw new AuthError(404, "skill_not_found");
      }
      if (err.message === "skill_too_large") {
        throw new AuthError(413, "skill_too_large");
      }
      throw err;
    }
  });

  route("GET", "/api/router/classify", "skills:read", ({ query }) => {
    const q = (query.get("q") || "").trim();
    const isVoice = query.get("voice") === "true" || query.get("voice") === "1";
    const hasTools = query.get("tools") === "true" || query.get("tools") === "1";
    const hasRagContext = query.get("rag") === "true" || query.get("rag") === "1";
    const model = (query.get("model") || "").trim();
    const resolved = resolveTaskSamplingProfile(q, { isVoice, hasTools, hasRagContext, model });
    return {
      query: q,
      profile: resolved.profile,
      subProfile: resolved.subProfile,
      sampling: resolved.sampling,
      profiles: ROUTING_PROFILES,
    };
  });

  route("GET", "/api/router/telemetry", "skills:read", () => {
    return getProviderTelemetry();
  });

  route("POST", "/api/router/telemetry/voice", "skills:read", ({ body }) => {
    const latencyMs = Number(body?.latencyMs) || 0;
    const isBargeIn = Boolean(body?.isBargeIn);
    recordVoiceMetric({ latencyMs, isBargeIn });
    return { ok: true, telemetry: getProviderTelemetry() };
  });

  route("POST", "/api/router/feedback", "chat", ({ body, principal }) => {
    const adminId = me(principal);
    const rating = Number(body?.rating);
    if (rating !== 1 && rating !== -1) throw new AuthError(400, "invalid_rating");
    const msgContext = recordMessageRouterFeedback(adminId, {
      conversationId: body?.conversationId ?? null,
      messageId: body?.messageId,
      rating,
    });
    const profile = recordRouterFeedback({
      adminId,
      conversationId: msgContext.conversationId,
      messageId: msgContext.messageId,
      subprofile: msgContext.subprofile,
      rating,
      temperature: msgContext.temperature,
      topP: msgContext.topP,
    });
    return { ok: true, rating, profile, profiles: getLearnedRouterProfiles(adminId) };
  });

  for (const [name, store, type] of [
    ["agents", agents, "agent"],
    ["bots", bots, "bot"],
  ]) {
    const withOwner = (item, adminId) =>
      name === "bots" ? { ...item, owner_admin_id: adminId } : item;
    route("GET", `/api/${name}`, `${name}:read`, ({ principal }) =>
      [...ownedIds(me(principal), type)]
        .map((id) => store.get(id))
        .filter(Boolean)
        .map((i) => withOwner(i, me(principal))),
    );
    const stamp = (body, existing, principal) => {
      if (name !== "bots") return body;
      const requested = body.scopes ?? existing?.scopes ?? DEFAULT_BOT_SCOPES;
      const scopes = effectiveBotScopes(principal, requested);
      const autonomy = effectiveBotAutonomy(principal, body.autonomy ?? existing?.autonomy, scopes);
      return { ...body, scopes, autonomy };
    };
    // Fase G: alterações de AGENTES são auditadas (ator, item e estado resultante — nunca o conteúdo).
    // Bots mantêm o comportamento anterior (fora do escopo desta fase).
    route("POST", `/api/${name}`, `${name}:write`, ({ body, principal }) => {
      const adminId = me(principal);
      if (!adminId) throw new AuthError(403, "owner_required");
      const saved = tx(() => {
        const s = store.save(
          stamp(
            { ...body, id: undefined, ...(name === "bots" ? { owner_admin_id: adminId } : {}) },
            null,
            principal,
          ),
        );
        assignNew(type, s.id, adminId);
        return s;
      });
      if (name === "agents")
        audit("agent.created", { admin: adminId, type: "agent", ids: [saved.id] });
      return saved;
    });
    route("PUT", `/api/${name}/:id`, `${name}:write`, ({ params, body, principal }) => {
      if (!owns(me(principal), type, params.id)) notFound();
      const existing = store.get(params.id);
      const { owner_admin_id: _ignored, ...rest } = body || {};
      const out = withOwner(
        store.save(
          stamp(
            {
              ...rest,
              id: params.id,
              ...(name === "bots"
                ? { owner_admin_id: existing?.owner_admin_id ?? me(principal) }
                : {}),
            },
            existing,
            principal,
          ),
        ),
        me(principal),
      );
      if (name === "agents")
        audit("agent.updated", {
          admin: me(principal),
          type: "agent",
          ids: [params.id],
          status: out.active ? "active" : "inactive",
        });
      return out;
    });
    route("DELETE", `/api/${name}/:id`, `${name}:write`, ({ params, principal }) => {
      if (!owns(me(principal), type, params.id)) notFound();
      tx(() => {
        store.remove(params.id);
        dropOwnership(type, params.id);
      });
      if (name === "agents")
        audit("agent.deleted", { admin: me(principal), type: "agent", ids: [params.id] });
      return { ok: true };
    });
  }
  route("POST", "/api/bots/:id/run", "bots:run", ({ params, principal }) => {
    if (!owns(me(principal), "bot", params.id)) {
      if (bots.get(params.id) && !ownerOf("bot", params.id))
        auditLegacyBlocked(params.id, "manual"); // still 404 to the caller
      notFound();
    }
    return runBot(bots.get(params.id), "manual", "manual");
  });
  route("GET", "/api/bots/:id/runs", "bots:read", ({ params, principal }) => {
    if (!owns(me(principal), "bot", params.id)) notFound();
    return listRuns(params.id, me(principal));
  });
  route("GET", "/api/jobs", "bots:read", ({ principal }) => listScheduledJobs(me(principal)));
}
