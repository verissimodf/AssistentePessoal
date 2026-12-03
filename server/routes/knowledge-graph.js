// Modular domain router: Knowledge Graph, Relationship Matrix & Research/Crawl Pipelines (Fase 3).
// Registers routes onto server/index.js's central routeTable() so the single auth/CSRF/rate-limit
// choke point remains 100% authoritative.

export function registerKnowledgeGraphRoutes(route, { me, AuthError }) {
  route("GET", "/api/kh/graph", "kh:read", async ({ url, principal }) => {
    const { getGraph } = await import("../knowledge-graph.js");
    const nodeTypes = url.searchParams.get("nodeTypes")
      ? url.searchParams
          .get("nodeTypes")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : null;
    return getGraph(me(principal), {
      libraryId: url.searchParams.get("library_id") || null,
      notebookId: url.searchParams.get("notebook_id") || null,
      includeInferred: url.searchParams.get("includeInferred") !== "false",
      minConfidence: Number(url.searchParams.get("minConfidence") || 0),
      nodeTypes,
      limit: Number(url.searchParams.get("limit") || 250),
    });
  });

  route("GET", "/api/kh/matrix", "kh:read", async ({ url, principal }) => {
    const { getRelationshipMatrix } = await import("../knowledge-graph.js");
    return getRelationshipMatrix(me(principal), {
      rowType: url.searchParams.get("rowType") || "entity",
      colType: url.searchParams.get("colType") || "source",
      libraryId: url.searchParams.get("library_id") || null,
      notebookId: url.searchParams.get("notebook_id") || null,
      minConfidence: Number(url.searchParams.get("minConfidence") || 0),
      limit: Number(url.searchParams.get("limit") || 30),
    });
  });

  route("GET", "/api/kh/entities", "kh:read", async ({ url, principal }) => {
    const { listEntities } = await import("../knowledge-graph.js");
    return listEntities(me(principal), {
      type: url.searchParams.get("type") || undefined,
      q: url.searchParams.get("q") || undefined,
      limit: Number(url.searchParams.get("limit") || 100),
    });
  });

  route("POST", "/api/kh/entities", "kh:write", async ({ body, principal }) => {
    const { upsertEntity, GraphError } = await import("../knowledge-graph.js");
    try {
      return upsertEntity(me(principal), body || {});
    } catch (e) {
      if (e instanceof GraphError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });

  route("DELETE", "/api/kh/entities/:id", "kh:write", async ({ params, principal }) => {
    const { deleteEntity, GraphError } = await import("../knowledge-graph.js");
    try {
      return deleteEntity(me(principal), params.id);
    } catch (e) {
      if (e instanceof GraphError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });

  route("GET", "/api/kh/relationships", "kh:read", async ({ url, principal }) => {
    const { listRelationships } = await import("../knowledge-graph.js");
    return listRelationships(me(principal), {
      fromType: url.searchParams.get("fromType") || undefined,
      fromId: url.searchParams.get("fromId") || undefined,
      toType: url.searchParams.get("toType") || undefined,
      toId: url.searchParams.get("toId") || undefined,
      kind: url.searchParams.get("kind") || undefined,
      minConfidence: Number(url.searchParams.get("minConfidence") || 0),
    });
  });

  route("POST", "/api/kh/relationships", "kh:write", async ({ body, principal }) => {
    const { linkNodes, GraphError } = await import("../knowledge-graph.js");
    try {
      return linkNodes(me(principal), body || {});
    } catch (e) {
      if (e instanceof GraphError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });

  route(
    "POST",
    "/api/kh/relationships/:id/review",
    "kh:write",
    async ({ params, body, principal }) => {
      const { reviewRelationship, GraphError } = await import("../knowledge-graph.js");
      try {
        return reviewRelationship(me(principal), params.id, body?.decision);
      } catch (e) {
        if (e instanceof GraphError) throw new AuthError(e.status, e.code);
        throw e;
      }
    },
  );

  route("DELETE", "/api/kh/relationships/:id", "kh:write", async ({ params, principal }) => {
    const { unlinkNodes, GraphError } = await import("../knowledge-graph.js");
    try {
      return unlinkNodes(me(principal), params.id);
    } catch (e) {
      if (e instanceof GraphError) throw new AuthError(e.status, e.code);
      throw e;
    }
  });

  route("POST", "/api/research/:id/promote", "kh:write", async ({ params, body, principal }) => {
    const { promoteResearchToNotebook } = await import("../research.js");
    const out = await promoteResearchToNotebook(me(principal), params.id, body?.notebook_id);
    if (out?.error) {
      const code = out.error === "not_found" || out.error === "notebook_not_found" ? 404 : 400;
      throw new AuthError(code, out.error);
    }
    return out;
  });

  route("GET", "/api/research/engines/health", "research:read", async () => {
    const { getResearchEnginesHealth } = await import("../research.js");
    return getResearchEnginesHealth();
  });

  route(
    "POST",
    "/api/crawler/runs/:id/import-notebook",
    "kh:write",
    async ({ params, body, principal }) => {
      const { importCrawlToNotebook } = await import("../crawler.js");
      return importCrawlToNotebook(me(principal), params.id, body?.notebook_id, {
        maxPages: body?.max_pages,
      });
    },
  );
}
