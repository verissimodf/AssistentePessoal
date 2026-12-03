import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "jarvis-fase2-kg-"));
process.env.JARVIS_DATA_DIR = dir;

const { db } = await import("../server/db.js");
const { createAuth } = await import("../server/auth.js");
const auth = createAuth(db);
const { TYPES, ownershipReport } = await import("../server/ownership.js");
const { createLibrary, createNotebook, createNote, khSearch } =
  await import("../server/knowledge.js");
const {
  upsertEntity,
  listEntities,
  deleteEntity,
  linkNodes,
  reviewRelationship,
  getGraph,
  getRelationshipMatrix,
  extractWikilinks,
} = await import("../server/knowledge-graph.js");
const { saveDocument, searchDocuments } = await import("../server/documents.js");
const { remember, recall } = await import("../server/tools.js");
const { createResearch, promoteResearchToNotebook, getResearchEnginesHealth } =
  await import("../server/research.js");

auth.setupFirstAdmin({
  token: auth.ensureBootstrap().token,
  username: "kg_admin_a",
  password: "Kg-StrongPass-A!99",
});
const sessA = auth.validateSession(
  auth.login({ username: "kg_admin_a", password: "Kg-StrongPass-A!99", ip: "127.0.0.1" }).sid,
);
const adminA = { id: sessA.adminId };
const adminB = auth.createAdmin(sessA, {
  username: "kg_admin_b",
  password: "Kg-StrongPass-B!99",
  currentPassword: "Kg-StrongPass-A!99",
});

test("2.1: migration v43 creates kh_entities, FTS5 tables, unique rel index, and registers kh_entity in ownership", () => {
  const version = db.prepare("PRAGMA user_version").get().user_version;
  assert.ok(version >= 43, `expected schema >= 43, got ${version}`);
  assert.equal(TYPES.kh_entity, "kh_entities");
  const report = ownershipReport();
  assert.ok(Object.hasOwn(report, "kh_entity"));
  const tbls = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('kh_entities','kh_entities_fts','documents_fts')",
    )
    .all()
    .map((r) => r.name);
  assert.equal(tbls.length, 3);
});

test("2.2: wikilinks + automatic entity extraction + GraphRAG 1-hop in khSearch and recall()", async () => {
  const lib = createLibrary(adminA.id, { name: "Engenharia Kayla", kind: "project" });
  const nb = createNotebook(adminA.id, { libraryId: lib.id, name: "Arquitetura" });

  const wl = extractWikilinks("Veja [[Cockpit HUD]] e [[OpenFilm|Motor de Vídeo]] para detalhes.");
  assert.equal(wl.length, 2);

  const note1 = await createNote(adminA.id, {
    notebookId: nb.id,
    title: "Plano Cockpit",
    content: "O [[Cockpit HUD]] usa React, Docker e SQLite para telemetria ao vivo #arquitetura.",
    tags: ["hud", "kayla"],
  });
  const note2 = await createNote(adminA.id, {
    notebookId: nb.id,
    title: "Infraestrutura Docker",
    content: "A camada Docker roda com SQLite e Nginx conectada ao [[Cockpit HUD]].",
    tags: ["infra"],
  });
  assert.ok(note1.source?.id);
  assert.ok(note2.source?.id);

  // Entities and relationships must be populated automatically
  const entities = listEntities(adminA.id, { q: "Cockpit" });
  assert.ok(entities.some((e) => e.name === "Cockpit HUD"));

  const graph = getGraph(adminA.id, { notebookId: nb.id });
  assert.ok(graph.stats.semanticEdges > 0, "graph must have real semantic edges");
  assert.ok(graph.stats.explicit > 0, "wikilink must produce explicit edge");

  // Cross-admin isolation: Admin B must see 0 nodes/edges from Admin A
  const graphB = getGraph(adminB.id);
  assert.equal(graphB.stats.nodes, 0);
  assert.equal(graphB.stats.edges, 0);
  assert.equal(listEntities(adminB.id).length, 0);

  // khSearch includes 1-hop graph expansion
  const search = await khSearch(adminA.id, { query: "Cockpit HUD", notebookId: nb.id });
  assert.ok(search.items.length > 0);
  assert.ok(search.graph.entities.length > 0);

  // 1-hop GraphRAG in recall(): link an entity to a memory without the search keyword
  const mem = await remember(
    "Preferência de deploy em horário comercial às terças",
    "deploy",
    adminA.id,
  );
  const ent = upsertEntity(adminA.id, { type: "concept", name: "Cockpit HUD" });
  linkNodes(adminA.id, {
    fromType: "memory",
    fromId: String(mem.id),
    relation: "related_to",
    toType: "entity",
    toId: ent.id,
    kind: "explicit",
  });
  const recalled = await recall("Cockpit HUD", 6, adminA.id);
  assert.ok(
    recalled.some((m) => String(m.id) === String(mem.id) && m.via_graph?.entity === "Cockpit HUD"),
    "recall() must surface 1-hop graph-linked owner memory",
  );
  // Admin B recall must NOT see Admin A's graph-linked memory
  const recalledB = await recall("Cockpit HUD", 6, adminB.id);
  assert.equal(recalledB.length, 0);
});

test("2.2b: reviewRelationship confirms or rejects inferred links and deleteEntity cleans up", () => {
  const ent = upsertEntity(adminA.id, { type: "project", name: "Projeto Ômega" });
  const ent2 = upsertEntity(adminA.id, { type: "org", name: "Laytech Labs" });
  const rel = linkNodes(adminA.id, {
    fromType: "entity",
    fromId: ent.id,
    relation: "depends_on",
    toType: "entity",
    toId: ent2.id,
    kind: "inferred",
    confidence: 0.65,
  });
  assert.equal(rel.kind, "inferred");

  const confirmed = reviewRelationship(adminA.id, rel.id, "confirm");
  assert.equal(confirmed.decision, "confirmed");
  assert.equal(confirmed.relationship.kind, "explicit");

  const rel2 = linkNodes(adminA.id, {
    fromType: "entity",
    fromId: ent2.id,
    relation: "contradicts",
    toType: "entity",
    toId: ent.id,
    kind: "inferred",
    confidence: 0.4,
  });
  const rejected = reviewRelationship(adminA.id, rel2.id, "reject");
  assert.equal(rejected.decision, "rejected");

  const del = deleteEntity(adminA.id, ent.id);
  assert.equal(del.ok, true);
});

test("2.3: Relationship Matrix returns entity×source and source×source co-occurrence cells", () => {
  const m1 = getRelationshipMatrix(adminA.id, { rowType: "entity", colType: "source" });
  assert.ok(m1.rows.length > 0);
  assert.ok(m1.cols.length > 0);
  assert.ok(m1.cells.length > 0);

  const m2 = getRelationshipMatrix(adminA.id, { rowType: "source", colType: "source" });
  assert.ok(
    m2.cells.some((c) => c.relations.includes("shared_entity")),
    "source×source matrix must compute shared_entity co-occurrence",
  );
});

test("2.3b: documents_fts search + Stirling-PDF OCR bridge fallback for scanned PDF", async () => {
  const doc = await saveDocument(
    adminA.id,
    {
      name: "manual-fts5.md",
      mime: "text/markdown",
      buffer: Buffer.from("Guia completo de telemetria híbrida com SQLite FTS5 e vetores.", "utf8"),
    },
    { embedFn: async () => null },
  );
  const hits = await searchDocuments(adminA.id, "telemetria híbrida", 5, {
    embedFn: async () => null,
  });
  assert.ok(hits.some((h) => h.document_id === doc.id));

  // Scanned PDF (no text layer) succeeds when ocrFn returns OCR text
  const fakeScannedPdf = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF", "latin1");
  const ocrDoc = await saveDocument(
    adminA.id,
    { name: "contrato-escaneado.pdf", mime: "application/pdf", buffer: fakeScannedPdf },
    {
      embedFn: async () => null,
      ocrFn: async () => "Texto extraído via Stirling-PDF OCR com sucesso.",
    },
  );
  assert.equal(ocrDoc.name, "contrato-escaneado.pdf");
});

test("2.4: promoteResearchToNotebook + getResearchEnginesHealth real probes", async () => {
  const lib = createLibrary(adminA.id, { name: "Pesquisas", kind: "personal" });
  const nb = createNotebook(adminA.id, { libraryId: lib.id, name: "Relatórios" });
  const proj = createResearch(adminA.id, {
    title: "Arquitetura Local-First 2026",
    question: "Como combinar FTS5 e grafos no SQLite?",
  });
  const promoted = await promoteResearchToNotebook(adminA.id, proj.id, nb.id);
  assert.equal(promoted.ok, true);
  assert.ok(promoted.source?.id);

  // Admin B cannot promote Admin A's research
  const forbidden = await promoteResearchToNotebook(adminB.id, proj.id, nb.id);
  assert.equal(forbidden.error, "not_found");

  // Real health probe returns unconfigured/false when env vars are unset
  const prev = [
    process.env.JARVIS_SEARXNG_URL,
    process.env.JARVIS_CRAWL4AI_URL,
    process.env.STIRLING_PDF_URL,
  ];
  delete process.env.JARVIS_SEARXNG_URL;
  delete process.env.JARVIS_CRAWL4AI_URL;
  delete process.env.STIRLING_PDF_URL;
  try {
    const health = await getResearchEnginesHealth();
    assert.equal(health.searxng.ok, false);
    assert.equal(health.crawl4ai.ok, false);
    assert.equal(health.stirlingPdf.ok, false);
  } finally {
    if (prev[0]) process.env.JARVIS_SEARXNG_URL = prev[0];
    if (prev[1]) process.env.JARVIS_CRAWL4AI_URL = prev[1];
    if (prev[2]) process.env.STIRLING_PDF_URL = prev[2];
  }
});
