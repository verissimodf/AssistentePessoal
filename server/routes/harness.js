// Modular domain router: Kayla Harness² (aprendizado contínuo por domínio).
// Registra todas as rotas em server/index.js (`routeTable`) mantendo o choke point único de
// autenticação, CSRF, escopos e rate-limit. Promoção e rollback exigem `session` (isVerifiedAdmin).

export function registerHarnessRoutes(route, { me, AuthError }) {
  const mapErr = (e) => {
    const msg = String(e?.message || "harness_error");
    if (msg === "not_found" || msg === "version_not_found" || msg === "preset_not_found")
      throw new AuthError(404, msg);
    if (msg === "verified_admin_required") throw new AuthError(403, msg);
    if (
      msg.startsWith("harness_surface_invalid") ||
      msg === "harness_slug_required" ||
      msg === "harness_domain_exists" ||
      msg === "experience_fields_required" ||
      msg === "experience_injection_blocked" ||
      msg === "proposal_not_pending" ||
      msg === "task_prompt_required" ||
      msg === "mutable_probes_forbidden"
    ) {
      throw new AuthError(400, msg);
    }
    throw e;
  };

  route("GET", "/api/harness/presets", "harness:read", async () => {
    const { listPresets } = await import("../harness-presets.js");
    return { presets: listPresets() };
  });

  route("POST", "/api/harness/presets/:id", "harness:write", async ({ params, principal }) => {
    try {
      const { installPreset } = await import("../harness-presets.js");
      return installPreset(me(principal), params.id);
    } catch (e) {
      mapErr(e);
    }
  });

  route("GET", "/api/harness/domains", "harness:read", async ({ principal }) => {
    const { listDomains } = await import("../harness.js");
    return { domains: listDomains(me(principal)) };
  });

  route("POST", "/api/harness/domains", "harness:write", async ({ body, principal }) => {
    try {
      const { createDomain } = await import("../harness.js");
      return { domain: createDomain(me(principal), body || {}) };
    } catch (e) {
      mapErr(e);
    }
  });

  route("GET", "/api/harness/domains/:id", "harness:read", async ({ params, principal }) => {
    const { getDomain } = await import("../harness.js");
    const domain = getDomain(me(principal), params.id);
    if (!domain) throw new AuthError(404, "not_found");
    return { domain };
  });

  route("DELETE", "/api/harness/domains/:id", "session", async ({ params, principal }) => {
    const { deleteDomain } = await import("../harness.js");
    const ok = deleteDomain(me(principal), params.id);
    if (!ok) throw new AuthError(404, "not_found");
    return { ok: true };
  });

  route(
    "GET",
    "/api/harness/domains/:id/versions",
    "harness:read",
    async ({ params, principal }) => {
      const { listVersions } = await import("../harness.js");
      return { versions: listVersions(me(principal), params.id) };
    },
  );

  route(
    "POST",
    "/api/harness/domains/:id/rollback/:versionId",
    "session",
    async ({ params, principal }) => {
      try {
        const { rollbackVersion } = await import("../harness.js");
        return { domain: rollbackVersion(principal, params.id, params.versionId) };
      } catch (e) {
        mapErr(e);
      }
    },
  );

  route(
    "GET",
    "/api/harness/domains/:id/experiences",
    "harness:read",
    async ({ params, url, principal }) => {
      const { listExperiences } = await import("../harness.js");
      return {
        experiences: listExperiences(me(principal), params.id, {
          query: url.searchParams.get("q") || "",
          status: url.searchParams.get("status") || "active",
          limit: Number(url.searchParams.get("limit") || 40),
        }),
      };
    },
  );

  route(
    "POST",
    "/api/harness/domains/:id/experiences",
    "harness:write",
    async ({ params, body, principal }) => {
      try {
        const { addExperience } = await import("../harness.js");
        return { experience: addExperience(me(principal), params.id, body || {}) };
      } catch (e) {
        mapErr(e);
      }
    },
  );

  route(
    "PATCH",
    "/api/harness/experiences/:id",
    "harness:write",
    async ({ params, body, principal }) => {
      const { updateExperienceStatus } = await import("../harness.js");
      const experience = updateExperienceStatus(me(principal), params.id, body || {});
      if (!experience) throw new AuthError(404, "not_found");
      return { experience };
    },
  );

  route("GET", "/api/harness/proposals", "harness:read", async ({ url, principal }) => {
    const { listProposals } = await import("../harness.js");
    return {
      proposals: listProposals(me(principal), {
        domainId: url.searchParams.get("domain_id") || null,
        status: url.searchParams.get("status") || null,
        limit: Number(url.searchParams.get("limit") || 40),
      }),
    };
  });

  route(
    "POST",
    "/api/harness/domains/:id/reflect",
    "harness:write",
    async ({ params, body, principal }) => {
      try {
        const { reflectExecution } = await import("../harness-reflector.js");
        return await reflectExecution(me(principal), params.id, body || {});
      } catch (e) {
        mapErr(e);
      }
    },
  );

  route(
    "POST",
    "/api/harness/domains/:id/optimize",
    "harness:write",
    async ({ params, body, principal }) => {
      try {
        const { runProposeProbeCompose } = await import("../harness-reflector.js");
        return await runProposeProbeCompose(me(principal), params.id, body || {});
      } catch (e) {
        mapErr(e);
      }
    },
  );

  route("POST", "/api/harness/proposals/:id/approve", "session", async ({ params, principal }) => {
    try {
      const { approveProposal } = await import("../harness.js");
      return approveProposal(principal, params.id);
    } catch (e) {
      mapErr(e);
    }
  });

  route(
    "POST",
    "/api/harness/proposals/:id/reject",
    "session",
    async ({ params, body, principal }) => {
      try {
        const { rejectProposal } = await import("../harness.js");
        return { proposal: rejectProposal(principal, params.id, body?.reason || "") };
      } catch (e) {
        mapErr(e);
      }
    },
  );
}
