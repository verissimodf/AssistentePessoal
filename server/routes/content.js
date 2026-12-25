// Rotas de memórias, documentos/RAG, crawl web.
// Extraído de server/index.js no Pacote B da Fase 1 (item 1.2), sem mudança de
// comportamento: mesma ordem de registro, mesmos padrões e mesmos acessos.
// Registra no choke point único de server/index.js (auth/CSRF/escopos/rate-limit).
import { AuthError } from "../auth.js";
import {
  cancelCrawl,
  cleanupCrawls,
  crawlEngineConfig,
  createCrawl,
  getCrawl,
  importCrawlToDocuments,
  listCrawlArtifacts,
  listCrawlPages,
  listCrawls,
  readCrawlArtifact,
  reconcileCrawl,
} from "../crawler.js";
import { audit, auth, db } from "../db.js";
import {
  deleteDocument,
  getDocument,
  listDocumentChunks,
  listDocuments,
  reindexDocument,
  reindexPendingDocuments,
  saveDocument,
  searchDocuments,
} from "../documents.js";
import {
  listQuarantinedMemories,
  memoryRetentionPolicy,
  previewMemoryRetention,
  restoreQuarantinedMemory,
  setMemoryRetentionPolicy,
  visibleMemorySql,
} from "../memory-retention.js";
import { dropOwnership, owns, tx } from "../ownership.js";
import { recall, remember, updateMemory } from "../tools.js";

export function registerContentRoutes(route, ctx) {
  const { me, notFound } = ctx;
  const MEM_OWNED = `SELECT m.id, m.content, m.tags, m.created_at FROM memories m
    JOIN ownership o ON o.resource_type = 'memory' AND o.resource_id = m.id AND o.owner_admin_id = ?
    WHERE 1=1 ${visibleMemorySql("m", "o")} ORDER BY m.created_at DESC`;
  route("GET", "/api/memories", "memories:read", async ({ query, principal }) =>
    query.get("q")
      ? (await recall(query.get("q"), 50, me(principal))).map(({ score: _s, ...m }) => m)
      : db.prepare(MEM_OWNED).all(me(principal)),
  );
  route("GET", "/api/memories/export", "memories:read", ({ principal }) => {
    const rows = db.prepare(MEM_OWNED).all(me(principal));
    audit("memory.exported", { admin: me(principal), count: rows.length });
    return { exportedAt: new Date().toISOString(), count: rows.length, memories: rows };
  });
  route("POST", "/api/memories", "memories:write", ({ body, principal }) =>
    remember(String(body.content || ""), body.tags, me(principal)),
  );
  route("PUT", "/api/memories/:id", "memories:write", async ({ params, body, principal }) => {
    if (!owns(me(principal), "memory", params.id)) notFound();
    const content = String(body.content || "").trim();
    if (!content) throw new AuthError(400, "memory_content_required");
    if (!(await updateMemory(params.id, content, body.tags, me(principal)))) notFound();
    audit("memory.updated", { admin: me(principal), id: params.id });
    return { ok: true };
  });
  route("DELETE", "/api/memories/:id", "memories:write", ({ params, principal }) => {
    if (!owns(me(principal), "memory", params.id)) notFound();
    tx(() => {
      db.prepare("DELETE FROM memories WHERE id=?").run(params.id);
      dropOwnership("memory", params.id);
    });
    audit("memory.deleted", { admin: me(principal), id: params.id });
    return { ok: true };
  });
  route("GET", "/api/memories/retention", "memories:read", ({ query, principal }) => {
    const adminId = me(principal);
    const days = Number(query.get("days") || memoryRetentionPolicy(adminId).retentionDays || 90);
    return {
      policy: memoryRetentionPolicy(adminId),
      preview: previewMemoryRetention(adminId, days),
    };
  });
  route("GET", "/api/memories/retention/quarantine", "memories:read", ({ principal }) =>
    listQuarantinedMemories(me(principal)),
  );
  route("PUT", "/api/memories/retention", "session", ({ body, principal }) => {
    if (!auth.hasRecentReauth(principal)) throw new AuthError(403, "reauth_required");
    if (body?.enabled && body.confirm !== "ATIVAR_RETENCAO")
      throw new AuthError(400, "confirmation_required");
    try {
      return setMemoryRetentionPolicy(me(principal), body);
    } catch (e) {
      if (e.message === "invalid_retention_policy") throw new AuthError(400, e.message);
      throw e;
    }
  });
  route("POST", "/api/memories/:id/restore", "memories:write", ({ params, principal }) => {
    if (!restoreQuarantinedMemory(me(principal), params.id)) notFound();
    return { ok: true };
  });

  // ---------- documents (Phase 3: private local document store, TXT first) ----------
  route("GET", "/api/documents", "documents:read", ({ principal }) => listDocuments(me(principal)));
  route("GET", "/api/documents/search", "documents:read", async ({ query, principal }) =>
    searchDocuments(me(principal), query.get("q") || ""),
  );
  route("GET", "/api/documents/:id", "documents:read", ({ params, principal }) => {
    const d = getDocument(me(principal), params.id);
    if (!d) notFound();
    return {
      id: d.id,
      name: d.name,
      mime: d.mime,
      size: d.size,
      created_at: d.created_at,
      chunk_count: d.chunk_count ?? 0,
      rag_status: d.rag_status ?? "lexical",
      content: d.content_text,
    };
  });
  route("GET", "/api/documents/:id/chunks", "documents:read", ({ params, principal }) =>
    listDocumentChunks(me(principal), params.id),
  );
  route("POST", "/api/documents", "documents:write", async ({ body, form, principal }) => {
    const owner = me(principal);
    if (form) {
      const file = form.get("file");
      if (!file || typeof file === "string") throw new AuthError(400, "file_required");
      const buf = Buffer.from(await file.arrayBuffer());
      return saveDocument(owner, {
        name: String(form.get("name") || file.name || "documento.txt"),
        mime: String(form.get("mime") || file.type || "text/plain"),
        buffer: buf,
      });
    }
    const encoding = body?.encoding === "base64" ? "base64" : "utf8";
    return saveDocument(owner, {
      name: String(body.name ?? ""),
      mime: String(body.mime || "text/plain"),
      buffer: Buffer.from(String(body.content ?? ""), encoding),
    });
  });
  route("DELETE", "/api/documents/:id", "documents:write", ({ params, principal }) => {
    if (!deleteDocument(me(principal), params.id).ok) notFound();
    return { ok: true };
  });
  route("POST", "/api/documents/reindex-pending", "documents:write", async ({ principal }) => {
    return reindexPendingDocuments(me(principal));
  });
  route("POST", "/api/documents/:id/reindex", "documents:write", async ({ params, principal }) => {
    const r = await reindexDocument(me(principal), params.id);
    if (!r) notFound();
    return r;
  });

  // ---------- coleta web nativa (Crawl4AI) ----------
  // Motor configurado apenas pelo operador em `integrations.crawl4ai` (global). O contrato da
  // requisição é fechado no adaptador; nenhum script/hook/proxy/sessão crua chega ao motor.
  route("GET", "/api/crawl/status", "web", ({ principal }) => {
    const cfg = crawlEngineConfig(me(principal));
    return {
      enabled: cfg.enabled,
      available: cfg.available,
      reasons: cfg.reasons,
      engineVersion: cfg.engineVersion,
      egressPolicy: cfg.egressPolicy || null,
      engineImage: cfg.engineImage || null,
      limits: { maxPages: 50, maxDepth: 5, maxBytes: 25_000_000, maxDurationMs: 300_000 },
    };
  });
  route("POST", "/api/crawl/runs", "web", ({ body, principal }) =>
    createCrawl(me(principal), body, { waitMs: 0 }),
  );
  route("GET", "/api/crawl/runs", "web", ({ query, principal }) =>
    listCrawls(me(principal), {
      limit: query.get("limit") ?? undefined,
      offset: query.get("offset") ?? undefined,
    }),
  );
  route("GET", "/api/crawl/runs/:id", "web", ({ params, principal }) => {
    const run = getCrawl(me(principal), params.id);
    if (!run) notFound();
    return run;
  });
  route("GET", "/api/crawl/runs/:id/pages", "web", ({ params, query, principal }) => {
    const items = listCrawlPages(me(principal), params.id, {
      limit: query.get("limit") ?? undefined,
      offset: query.get("offset") ?? undefined,
    });
    if (!items) notFound();
    return { items };
  });
  route("GET", "/api/crawl/runs/:id/artifacts", "web", ({ params, principal }) => {
    const items = listCrawlArtifacts(me(principal), params.id);
    if (!items) notFound();
    return { items };
  });
  route("GET", "/api/crawl/artifacts/:id", "web", ({ params, principal }) => {
    const artifact = readCrawlArtifact(me(principal), params.id);
    if (!artifact) notFound();
    const type = /^text\/|^application\/json/.test(artifact.mime)
      ? artifact.mime
      : "application/octet-stream";
    return { __raw: artifact.content, __type: type };
  });
  route("POST", "/api/crawl/runs/:id/cancel", "web", ({ params, principal }) =>
    cancelCrawl(me(principal), params.id),
  );
  route("POST", "/api/crawl/runs/:id/reconcile", "web", ({ params, principal }) =>
    reconcileCrawl(me(principal), params.id),
  );
  route(
    "POST",
    "/api/crawl/runs/:id/import",
    "documents:write",
    async ({ body, params, principal }) =>
      importCrawlToDocuments(me(principal), params.id, { maxPages: body?.max_pages }),
  );
  route("POST", "/api/crawl/cleanup", "session", ({ body }) =>
    cleanupCrawls({
      olderThanDays: body?.older_than_days,
      keepPerOwner: body?.keep_per_owner,
    }),
  );
}
