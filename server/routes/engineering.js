// Rotas de Engineering Lab: projetos, investigações, evidências, aprendizados, decisões.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { AuthError } from "../auth.js";
import {
  approveDecision,
  cancelInvestigation,
  createDecision,
  createEngineeringProject,
  createInvestigation,
  createLearning,
  deleteEngineeringProject,
  getDecision,
  getEngineeringProject,
  getEvidence,
  getInvestigation,
  getLearning,
  listDecisions,
  listEngineeringProjects,
  listEvidenceByInvestigation,
  listInvestigations,
  listLearnings,
  promoteLearning,
  runInvestigation,
} from "../engineering.js";

export function registerEngineeringRoutes(route, ctx) {
  const { me, notFound } = ctx;
  // ============================================================
  // Engineering Lab (JARVIS-Engenharia) — Phase 1
  // Access: "engineering:read" | "engineering:write" | "engineering:run"
  // Revalidação em callTool por ownership table (principal_admin_id)
  // ============================================================

  // Projects
  route("POST", "/api/engineering/projects", "engineering:write", async ({ principal, body }) => {
    const adminId = me(principal);
    const { name, repo_path, repo_type = "git", default_branch = "main" } = body || {};
    if (!name || !repo_path) throw new AuthError(400, "name_and_repo_path_required");
    const project = await createEngineeringProject(adminId, {
      name,
      repo_path,
      repo_type,
      default_branch,
    });
    return { project };
  });
  route("GET", "/api/engineering/projects", "engineering:read", ({ principal }) => ({
    projects: listEngineeringProjects(me(principal)),
  }));
  route("GET", "/api/engineering/projects/:id", "engineering:read", ({ params, principal }) => {
    const project = getEngineeringProject(me(principal), params.id);
    if (!project) notFound();
    return { project };
  });
  route("DELETE", "/api/engineering/projects/:id", "engineering:write", ({ params, principal }) => {
    const ok = deleteEngineeringProject(me(principal), params.id);
    if (!ok) notFound();
    return { ok: true };
  });

  // Investigations
  route(
    "POST",
    "/api/engineering/investigations",
    "engineering:write",
    async ({ principal, body }) => {
      const adminId = me(principal);
      const { project_id, type, target, engine_version, config_json = {} } = body || {};
      if (!project_id || !type || !target || !engine_version)
        throw new AuthError(400, "missing_fields");
      const investigation = await createInvestigation(adminId, {
        project_id,
        type,
        target,
        engine_version,
        config_json,
      });
      return { investigation };
    },
  );
  route("GET", "/api/engineering/investigations", "engineering:read", ({ principal, query }) => ({
    investigations: listInvestigations(me(principal), query?.project_id),
  }));
  route(
    "GET",
    "/api/engineering/investigations/:id",
    "engineering:read",
    ({ params, principal }) => {
      const inv = getInvestigation(me(principal), params.id);
      if (!inv) notFound();
      return { investigation: inv };
    },
  );
  route(
    "POST",
    "/api/engineering/investigations/:id/cancel",
    "engineering:write",
    ({ params, principal }) => {
      const ok = cancelInvestigation(me(principal), params.id);
      if (!ok) notFound();
      return { ok: true };
    },
  );

  // REA Investigation Runner
  route(
    "POST",
    "/api/engineering/investigations/:id/run",
    "engineering:run",
    async ({ params, principal }) => {
      const adminId = me(principal);
      const result = await runInvestigation(adminId, params.id);
      if (!result.success) {
        throw new AuthError(400, result.error || "run_failed");
      }
      return result;
    },
  );
  // Evidence
  route("GET", "/api/engineering/evidence/:id", "engineering:read", ({ params, principal }) => {
    const ev = getEvidence(me(principal), params.id);
    if (!ev) notFound();
    return { evidence: ev };
  });
  route("GET", "/api/engineering/evidence", "engineering:read", ({ principal, query }) => ({
    evidence: listEvidenceByInvestigation(me(principal), query?.investigation_id),
  }));

  // Learnings
  route("POST", "/api/engineering/learnings", "engineering:write", async ({ principal, body }) => {
    const adminId = me(principal);
    const {
      project_id,
      repo_path,
      revision,
      scope,
      title,
      body_md,
      symbols_json = "[]",
      provenance = "human",
    } = body || {};
    if (!title || !body_md || !scope) throw new AuthError(400, "title_body_scope_required");
    const learning = await createLearning(adminId, {
      project_id,
      repo_path,
      revision,
      scope,
      title,
      body_md,
      symbols_json,
      provenance,
    });
    return { learning };
  });
  route("GET", "/api/engineering/learnings", "engineering:read", ({ principal, query }) => ({
    learnings: listLearnings(me(principal), query?.project_id, query?.scope),
  }));
  route("GET", "/api/engineering/learnings/:id", "engineering:read", ({ params, principal }) => {
    const l = getLearning(me(principal), params.id);
    if (!l) notFound();
    return { learning: l };
  });
  route(
    "POST",
    "/api/engineering/learnings/:id/promote",
    "engineering:write",
    ({ params, principal, body }) => {
      const adminId = me(principal);
      const ok = promoteLearning(adminId, params.id, body?.promote_to_repo === true);
      if (!ok) notFound();
      return { ok: true };
    },
  );

  // Decisions
  route("POST", "/api/engineering/decisions", "engineering:write", async ({ principal, body }) => {
    const adminId = me(principal);
    const { project_id, learning_id, title, body_md, type, evidence_ids_json = "[]" } = body || {};
    if (!title || !body_md || !type) throw new AuthError(400, "title_body_type_required");
    const decision = await createDecision(adminId, {
      project_id,
      learning_id,
      title,
      body_md,
      type,
      evidence_ids_json,
    });
    return { decision };
  });
  route("GET", "/api/engineering/decisions", "engineering:read", ({ principal, query }) => ({
    decisions: listDecisions(me(principal), query?.project_id),
  }));
  route("GET", "/api/engineering/decisions/:id", "engineering:read", ({ params, principal }) => {
    const d = getDecision(me(principal), params.id);
    if (!d) notFound();
    return { decision: d };
  });
  route(
    "POST",
    "/api/engineering/decisions/:id/approve",
    "engineering:write",
    ({ params, principal }) => {
      const adminId = me(principal);
      const ok = approveDecision(adminId, params.id);
      if (!ok) notFound();
      const decision = getDecision(adminId, params.id);
      return { ok: true, decision };
    },
  );
}
