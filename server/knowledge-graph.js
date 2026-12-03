// Knowledge Graph & Relationship Matrix engine (Fase 2 — schema v43).
// Operates strictly per owner_admin_id + ownership table; zero external native deps.
import { db, now, uid, audit } from "./db.js";
import { assignNew, owns, dropOwnership } from "./ownership.js";

export const ENTITY_TYPES = new Set(["person", "org", "concept", "project", "tool", "event"]);
export const NODE_TYPES = new Set(["source", "notebook", "library", "memory", "entity", "chunk"]);
export const RELATION_TYPES = new Set([
  "mentions",
  "supports",
  "contradicts",
  "depends_on",
  "derived_from",
  "related_to",
]);

export class GraphError extends Error {
  constructor(status, code, detail) {
    super(code);
    this.status = status;
    this.code = code;
    if (detail !== undefined) this.detail = detail;
  }
}

export function canonicalizeName(raw) {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s._/-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
}

export function escapeFtsQuery(raw) {
  const tokens = String(raw || "")
    .replace(/[^\p{L}\p{N}_]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .slice(0, 12);
  if (!tokens.length) return "";
  return tokens.map((t) => `"${t.replace(/"/g, '""')}"*`).join(" OR ");
}

function parseJsonSafe(raw, fallback = {}) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function hasTable(name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
}

// ---------------------------------------------------------------------------
// Entities CRUD + FTS5
// ---------------------------------------------------------------------------

export function upsertEntity(adminId, input = {}) {
  if (!adminId) throw new GraphError(403, "admin_required");
  const name = String(input.name || "")
    .trim()
    .slice(0, 160);
  if (!name) throw new GraphError(400, "entity_name_required");
  const type = ENTITY_TYPES.has(input.type) ? input.type : "concept";
  const canonical = canonicalizeName(name);
  if (!canonical) throw new GraphError(400, "entity_name_invalid");
  const description = String(input.description || "")
    .trim()
    .slice(0, 1000);
  const embeddingJson = Array.isArray(input.embedding) ? JSON.stringify(input.embedding) : null;
  const ts = now();

  const existing = db
    .prepare(
      `SELECT e.* FROM kh_entities e
       JOIN ownership o ON o.resource_type = 'kh_entity' AND o.resource_id = e.id AND o.owner_admin_id = ?
       WHERE e.owner_admin_id = ? AND e.type = ? AND e.canonical_name = ?`,
    )
    .get(adminId, adminId, type, canonical);

  if (existing) {
    const nextDesc =
      description && description.length > (existing.description || "").length
        ? description
        : existing.description;
    const nextEmb = embeddingJson || existing.embedding_json;
    db.prepare(
      "UPDATE kh_entities SET name = ?, description = ?, embedding_json = ?, updated_at = ? WHERE id = ?",
    ).run(existing.name || name, nextDesc, nextEmb, ts, existing.id);
    if (hasTable("kh_entities_fts")) {
      db.prepare("DELETE FROM kh_entities_fts WHERE entity_id = ?").run(existing.id);
      db.prepare(
        "INSERT INTO kh_entities_fts (entity_id, owner_admin_id, type, name, description) VALUES (?, ?, ?, ?, ?)",
      ).run(existing.id, adminId, type, existing.name || name, nextDesc || "");
    }
    return { ...existing, description: nextDesc, updated_at: ts, created: false };
  }

  const id = uid("ent");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      `INSERT INTO kh_entities (id, owner_admin_id, type, name, canonical_name, description, embedding_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, adminId, type, name, canonical, description, embeddingJson, ts, ts);
    assignNew("kh_entity", id, adminId);
    if (hasTable("kh_entities_fts")) {
      db.prepare(
        "INSERT INTO kh_entities_fts (entity_id, owner_admin_id, type, name, description) VALUES (?, ?, ?, ?, ?)",
      ).run(id, adminId, type, name, description);
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }

  return {
    id,
    owner_admin_id: adminId,
    type,
    name,
    canonical_name: canonical,
    description,
    created_at: ts,
    updated_at: ts,
    created: true,
  };
}

export function getEntity(adminId, id) {
  if (!adminId || !id) return null;
  if (!owns(adminId, "kh_entity", id)) return null;
  return (
    db
      .prepare(
        `SELECT id, owner_admin_id, type, name, canonical_name, description, created_at, updated_at
         FROM kh_entities WHERE id = ? AND owner_admin_id = ?`,
      )
      .get(id, adminId) || null
  );
}

export function listEntities(adminId, { type, q, limit = 100 } = {}) {
  if (!adminId) return [];
  const cap = Math.max(1, Math.min(500, Number(limit) || 100));
  const ftsQuery = q ? escapeFtsQuery(q) : "";
  if (ftsQuery && hasTable("kh_entities_fts")) {
    try {
      const sql =
        type && ENTITY_TYPES.has(type)
          ? `SELECT e.id, e.type, e.name, e.canonical_name, e.description, e.created_at, e.updated_at
           FROM kh_entities_fts f
           JOIN kh_entities e ON e.id = f.entity_id
           JOIN ownership o ON o.resource_type = 'kh_entity' AND o.resource_id = e.id AND o.owner_admin_id = ?
           WHERE kh_entities_fts MATCH ? AND e.owner_admin_id = ? AND e.type = ?
           ORDER BY bm25(kh_entities_fts) LIMIT ?`
          : `SELECT e.id, e.type, e.name, e.canonical_name, e.description, e.created_at, e.updated_at
           FROM kh_entities_fts f
           JOIN kh_entities e ON e.id = f.entity_id
           JOIN ownership o ON o.resource_type = 'kh_entity' AND o.resource_id = e.id AND o.owner_admin_id = ?
           WHERE kh_entities_fts MATCH ? AND e.owner_admin_id = ?
           ORDER BY bm25(kh_entities_fts) LIMIT ?`;
      return type && ENTITY_TYPES.has(type)
        ? db.prepare(sql).all(adminId, ftsQuery, adminId, type, cap)
        : db.prepare(sql).all(adminId, ftsQuery, adminId, cap);
    } catch {
      /* fallback to LIKE below */
    }
  }
  const where = ["e.owner_admin_id = ?"];
  const args = [adminId, adminId];
  if (type && ENTITY_TYPES.has(type)) {
    where.push("e.type = ?");
    args.push(type);
  }
  if (q && String(q).trim()) {
    where.push("(e.name LIKE ? OR e.description LIKE ?)");
    const like = `%${String(q).trim()}%`;
    args.push(like, like);
  }
  args.push(cap);
  return db
    .prepare(
      `SELECT e.id, e.type, e.name, e.canonical_name, e.description, e.created_at, e.updated_at
       FROM kh_entities e
       JOIN ownership o ON o.resource_type = 'kh_entity' AND o.resource_id = e.id AND o.owner_admin_id = ?
       WHERE ${where.join(" AND ")}
       ORDER BY e.updated_at DESC LIMIT ?`,
    )
    .all(...args);
}

export function deleteEntity(adminId, id) {
  if (!adminId || !owns(adminId, "kh_entity", id)) throw new GraphError(404, "entity_not_found");
  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare(
      "DELETE FROM kh_relationships WHERE owner_admin_id = ? AND ((from_type = 'entity' AND from_id = ?) OR (to_type = 'entity' AND to_id = ?))",
    ).run(adminId, id, id);
    if (hasTable("kh_entities_fts")) {
      db.prepare("DELETE FROM kh_entities_fts WHERE entity_id = ?").run(id);
    }
    db.prepare("DELETE FROM kh_entities WHERE id = ? AND owner_admin_id = ?").run(id, adminId);
    dropOwnership("kh_entity", id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  audit("kh_entity.delete", { entityId: id }, adminId);
  return { ok: true, id };
}

// ---------------------------------------------------------------------------
// Relationships CRUD & Review
// ---------------------------------------------------------------------------

export function linkNodes(adminId, input = {}) {
  if (!adminId) throw new GraphError(403, "admin_required");
  const fromType = String(input.fromType || input.from_type || "").trim();
  const fromId = String(input.fromId || input.from_id || "").trim();
  const toType = String(input.toType || input.to_type || "").trim();
  const toId = String(input.toId || input.to_id || "").trim();
  const relation = String(input.relation || "related_to").trim();
  const kind = input.kind === "inferred" ? "inferred" : "explicit";
  const confidence =
    input.confidence === undefined || input.confidence === null
      ? kind === "explicit"
        ? 1.0
        : 0.7
      : Math.max(0, Math.min(1, Number(input.confidence) || 0));
  const provenance =
    typeof input.provenance === "string"
      ? input.provenance
      : JSON.stringify(input.provenance || {});

  if (!NODE_TYPES.has(fromType) || !NODE_TYPES.has(toType)) {
    throw new GraphError(400, "invalid_node_type");
  }
  if (!fromId || !toId) throw new GraphError(400, "node_id_required");
  if (fromType === toType && fromId === toId) throw new GraphError(400, "self_loop_not_allowed");
  if (!RELATION_TYPES.has(relation)) throw new GraphError(400, "invalid_relation");

  const existing = db
    .prepare(
      `SELECT * FROM kh_relationships
       WHERE owner_admin_id = ? AND from_type = ? AND from_id = ? AND relation = ? AND to_type = ? AND to_id = ?`,
    )
    .get(adminId, fromType, fromId, relation, toType, toId);

  if (existing) {
    const nextKind = existing.kind === "explicit" || kind === "explicit" ? "explicit" : "inferred";
    const nextConf = Math.max(Number(existing.confidence || 0), confidence);
    db.prepare(
      "UPDATE kh_relationships SET kind = ?, confidence = ?, provenance = ? WHERE id = ?",
    ).run(nextKind, nextConf, provenance || existing.provenance, existing.id);
    return {
      ...existing,
      kind: nextKind,
      confidence: nextConf,
      provenance: parseJsonSafe(provenance || existing.provenance),
      created: false,
    };
  }

  const id = uid("rel");
  const ts = now();
  db.prepare(
    `INSERT INTO kh_relationships (id, owner_admin_id, from_type, from_id, relation, to_type, to_id, kind, confidence, provenance, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, adminId, fromType, fromId, relation, toType, toId, kind, confidence, provenance, ts);

  return {
    id,
    owner_admin_id: adminId,
    from_type: fromType,
    from_id: fromId,
    relation,
    to_type: toType,
    to_id: toId,
    kind,
    confidence,
    provenance: parseJsonSafe(provenance),
    created_at: ts,
    created: true,
  };
}

export function unlinkNodes(adminId, relationshipId) {
  if (!adminId) throw new GraphError(403, "admin_required");
  const row = db
    .prepare("SELECT id FROM kh_relationships WHERE id = ? AND owner_admin_id = ?")
    .get(relationshipId, adminId);
  if (!row) throw new GraphError(404, "relationship_not_found");
  db.prepare("DELETE FROM kh_relationships WHERE id = ? AND owner_admin_id = ?").run(
    relationshipId,
    adminId,
  );
  return { ok: true, id: relationshipId };
}

export function reviewRelationship(adminId, relationshipId, decision) {
  if (!adminId) throw new GraphError(403, "admin_required");
  const row = db
    .prepare("SELECT * FROM kh_relationships WHERE id = ? AND owner_admin_id = ?")
    .get(relationshipId, adminId);
  if (!row) throw new GraphError(404, "relationship_not_found");
  if (decision === "reject") {
    db.prepare("DELETE FROM kh_relationships WHERE id = ? AND owner_admin_id = ?").run(
      relationshipId,
      adminId,
    );
    return { ok: true, id: relationshipId, decision: "rejected" };
  }
  if (decision === "confirm") {
    db.prepare("UPDATE kh_relationships SET kind = 'explicit', confidence = 1.0 WHERE id = ?").run(
      relationshipId,
    );
    return {
      ok: true,
      id: relationshipId,
      decision: "confirmed",
      relationship: {
        ...row,
        kind: "explicit",
        confidence: 1.0,
        provenance: parseJsonSafe(row.provenance),
      },
    };
  }
  throw new GraphError(400, "invalid_decision");
}

export function listRelationships(
  adminId,
  { fromType, fromId, toType, toId, kind, minConfidence = 0, limit = 200 } = {},
) {
  if (!adminId) return [];
  const where = ["owner_admin_id = ?"];
  const args = [adminId];
  if (fromType && NODE_TYPES.has(fromType)) {
    where.push("from_type = ?");
    args.push(fromType);
  }
  if (fromId) {
    where.push("from_id = ?");
    args.push(String(fromId));
  }
  if (toType && NODE_TYPES.has(toType)) {
    where.push("to_type = ?");
    args.push(toType);
  }
  if (toId) {
    where.push("to_id = ?");
    args.push(String(toId));
  }
  if (kind === "explicit" || kind === "inferred") {
    where.push("kind = ?");
    args.push(kind);
  }
  if (Number(minConfidence) > 0) {
    where.push("COALESCE(confidence, 1.0) >= ?");
    args.push(Number(minConfidence));
  }
  args.push(Math.max(1, Math.min(1000, Number(limit) || 200)));
  return db
    .prepare(
      `SELECT id, owner_admin_id, from_type, from_id, relation, to_type, to_id, kind, confidence, provenance, created_at
       FROM kh_relationships WHERE ${where.join(" AND ")}
       ORDER BY created_at DESC LIMIT ?`,
    )
    .all(...args)
    .map((r) => ({ ...r, provenance: parseJsonSafe(r.provenance) }));
}

// ---------------------------------------------------------------------------
// Wikilink + Deterministic Entity/Triple Extraction
// ---------------------------------------------------------------------------

export function extractWikilinks(text) {
  const out = [];
  const seen = new Set();
  const re = /\[\[([^\[\]|#]{2,80})(?:\|[^\[\]]{1,80})?\]\]/g;
  let m;
  while ((m = re.exec(String(text || ""))) !== null && out.length < 50) {
    const target = m[1].trim();
    const canon = canonicalizeName(target);
    if (!canon || seen.has(canon)) continue;
    seen.add(canon);
    out.push({ name: target, canonical: canon });
  }
  return out;
}

const KNOWN_TOOLS = [
  "Docker",
  "SQLite",
  "React",
  "TypeScript",
  "Node.js",
  "Playwright",
  "Nginx",
  "Cloudflare",
  "Ollama",
  "Whisper",
  "Kokoro",
  "OpenFilm",
  "WanGP",
  "Crawl4AI",
  "SearXNG",
  "Stirling-PDF",
  "AppFlowy",
  "Chatwoot",
  "Mailflare",
  "GitHub",
  "PostgreSQL",
  "Redis",
  "Prometheus",
  "Grafana",
  "CapCut",
];

const STOP_PROPER = new Set([
  "the",
  "this",
  "that",
  "para",
  "como",
  "com",
  "sobre",
  "entre",
  "depois",
  "antes",
  "quando",
  "onde",
  "porque",
  "resumo",
  "nota",
  "fonte",
  "projeto",
  "sistema",
  "documento",
  "arquivo",
  "relatorio",
  "conclusao",
  "introducao",
]);

function extractExcerpt(text, needle) {
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return text.slice(0, 180).trim();
  const start = Math.max(0, idx - 60);
  const end = Math.min(text.length, idx + needle.length + 100);
  return text.slice(start, end).replace(/\s+/g, " ").trim();
}

export function extractEntitiesHeuristic(text, title = "") {
  const full = `${title ? title + "\n" : ""}${String(text || "")}`;
  const found = new Map(); // canonical -> { name, type, confidence, excerpt }

  // 1. Explicit #hashtags -> concept
  const tagRe = /(?:^|\s)#([a-zA-Z0-9_\-À-ÿ]{3,40})\b/g;
  let m;
  while ((m = tagRe.exec(full)) !== null && found.size < 30) {
    const name = m[1].replace(/[_-]+/g, " ").trim();
    const canon = canonicalizeName(name);
    if (!canon || STOP_PROPER.has(canon) || found.has(canon)) continue;
    found.set(canon, {
      name,
      type: "concept",
      confidence: 0.85,
      excerpt: extractExcerpt(full, m[0]),
    });
  }

  // 2. Known tools/platforms
  const lower = full.toLowerCase();
  for (const tool of KNOWN_TOOLS) {
    if (lower.includes(tool.toLowerCase())) {
      const canon = canonicalizeName(tool);
      if (!found.has(canon)) {
        found.set(canon, {
          name: tool,
          type: "tool",
          confidence: 0.9,
          excerpt: extractExcerpt(full, tool),
        });
      }
    }
  }

  // 3. Multi-word Capitalized Phrases (2-3 words, likely Person / Org / Project)
  const properRe = /\b([A-ZÀ-Ý][a-zà-ÿ0-9]+(?:\s+[A-ZÀ-Ý][a-zà-ÿ0-9]+){1,2})\b/g;
  const counts = new Map();
  while ((m = properRe.exec(full)) !== null) {
    const phrase = m[1].trim();
    const canon = canonicalizeName(phrase);
    if (!canon || canon.length < 4 || STOP_PROPER.has(canon.split(" ")[0])) continue;
    counts.set(canon, { phrase, count: (counts.get(canon)?.count || 0) + 1 });
  }
  for (const [canon, info] of counts.entries()) {
    if (found.size >= 25) break;
    if (found.has(canon)) continue;
    // Prefer phrases mentioned at least once in title or >= 2x in body
    const inTitle = title && title.toLowerCase().includes(info.phrase.toLowerCase());
    if (!inTitle && info.count < 2 && full.length > 400) continue;
    const type = /\b(Ltda|Inc|Corp|Labs|Tech|AI|Studio|Cloud|Team)\b/i.test(info.phrase)
      ? "org"
      : /\b(Projeto|Project|Sprint|Fase|Release|Hub|Engine)\b/i.test(info.phrase)
        ? "project"
        : "concept";
    found.set(canon, {
      name: info.phrase,
      type,
      confidence: inTitle ? 0.82 : 0.72,
      excerpt: extractExcerpt(full, info.phrase),
    });
  }

  return [...found.values()].slice(0, 25);
}

export function extractAndLinkFromSource(
  adminId,
  { sourceId, documentId = null, notebookId = null, title = "", text = "" } = {},
) {
  if (!adminId || !sourceId) return { entities: 0, relationships: 0, wikilinks: 0 };
  if (!hasTable("kh_entities") || !hasTable("kh_relationships")) {
    return { entities: 0, relationships: 0, wikilinks: 0 };
  }
  const body = String(text || "");
  if (!body.trim() && !title.trim()) return { entities: 0, relationships: 0, wikilinks: 0 };

  let entitiesCount = 0;
  let relCount = 0;

  // 1. Explicit [[wikilinks]] -> match existing source by title OR create concept entity
  const wikilinks = extractWikilinks(body);
  for (const wl of wikilinks) {
    const matchedSource = db
      .prepare(
        `SELECT s.id, s.title FROM kh_sources s
         JOIN ownership o ON o.resource_type = 'kh_source' AND o.resource_id = s.id AND o.owner_admin_id = ?
         WHERE s.owner_admin_id = ? AND lower(s.title) = lower(?) AND s.id != ? LIMIT 1`,
      )
      .get(adminId, adminId, wl.name, sourceId);

    if (matchedSource) {
      linkNodes(adminId, {
        fromType: "source",
        fromId: sourceId,
        relation: "related_to",
        toType: "source",
        toId: matchedSource.id,
        kind: "explicit",
        confidence: 1.0,
        provenance: { via: "wikilink", target: wl.name, documentId },
      });
      relCount++;
    } else {
      const ent = upsertEntity(adminId, { type: "concept", name: wl.name });
      entitiesCount++;
      linkNodes(adminId, {
        fromType: "source",
        fromId: sourceId,
        relation: "mentions",
        toType: "entity",
        toId: ent.id,
        kind: "explicit",
        confidence: 1.0,
        provenance: {
          via: "wikilink",
          sourceId,
          documentId,
          excerpt: extractExcerpt(body, `[[${wl.name}`),
        },
      });
      relCount++;
    }
  }

  // 2. Heuristic entity extraction -> inferred mentions links
  const extracted = extractEntitiesHeuristic(body, title);
  for (const item of extracted) {
    const ent = upsertEntity(adminId, { type: item.type, name: item.name });
    entitiesCount++;
    linkNodes(adminId, {
      fromType: "source",
      fromId: sourceId,
      relation: "mentions",
      toType: "entity",
      toId: ent.id,
      kind: "inferred",
      confidence: item.confidence,
      provenance: { via: "extractor", sourceId, documentId, notebookId, excerpt: item.excerpt },
    });
    relCount++;
  }

  return { entities: entitiesCount, relationships: relCount, wikilinks: wikilinks.length };
}

// ---------------------------------------------------------------------------
// Real Graph Snapshot (Canvas/WebGL UI)
// ---------------------------------------------------------------------------

export function getGraph(
  adminId,
  {
    libraryId = null,
    notebookId = null,
    includeInferred = true,
    minConfidence = 0,
    nodeTypes = null,
    limit = 250,
  } = {},
) {
  if (!adminId)
    return { nodes: [], edges: [], stats: { nodes: 0, edges: 0, explicit: 0, inferred: 0 } };
  const allowedTypes =
    Array.isArray(nodeTypes) && nodeTypes.length
      ? new Set(nodeTypes.filter((t) => NODE_TYPES.has(t)))
      : new Set(["library", "notebook", "source", "entity", "memory"]);

  const nodesMap = new Map(); // `${type}:${id}` -> node
  const addNode = (type, id, label, meta = {}) => {
    if (!allowedTypes.has(type)) return;
    const key = `${type}:${id}`;
    if (!nodesMap.has(key)) {
      nodesMap.set(key, { key, id, type, label: String(label || id), degree: 0, ...meta });
    }
  };

  // Load owner libraries, notebooks, sources (scoped by filter)
  const libs = db
    .prepare(
      `SELECT l.id, l.name, l.kind FROM kh_libraries l
       JOIN ownership o ON o.resource_type = 'kh_library' AND o.resource_id = l.id AND o.owner_admin_id = ?
       WHERE l.owner_admin_id = ? ${libraryId ? "AND l.id = ?" : ""}`,
    )
    .all(...(libraryId ? [adminId, adminId, libraryId] : [adminId, adminId]));
  for (const l of libs) addNode("library", l.id, l.name, { kind: l.kind });

  const nbArgs = [adminId, adminId];
  const nbWhere = ["n.owner_admin_id = ?"];
  if (libraryId) {
    nbWhere.push("n.library_id = ?");
    nbArgs.push(libraryId);
  }
  if (notebookId) {
    nbWhere.push("n.id = ?");
    nbArgs.push(notebookId);
  }
  const notebooks = db
    .prepare(
      `SELECT n.id, n.library_id, n.name FROM kh_notebooks n
       JOIN ownership o ON o.resource_type = 'kh_notebook' AND o.resource_id = n.id AND o.owner_admin_id = ?
       WHERE ${nbWhere.join(" AND ")}`,
    )
    .all(...nbArgs);
  const nbIds = new Set(notebooks.map((n) => n.id));
  for (const n of notebooks) addNode("notebook", n.id, n.name, { libraryId: n.library_id });

  const srcArgs = [adminId, adminId];
  const srcWhere = ["s.owner_admin_id = ?"];
  if (notebookId) {
    srcWhere.push("s.notebook_id = ?");
    srcArgs.push(notebookId);
  } else if (libraryId && nbIds.size) {
    srcWhere.push(`s.notebook_id IN (${[...nbIds].map(() => "?").join(",")})`);
    srcArgs.push(...nbIds);
  } else if (libraryId && !nbIds.size) {
    srcWhere.push("1 = 0");
  }
  const sources = db
    .prepare(
      `SELECT s.id, s.notebook_id, s.title, s.type AS source_type, s.ingest_status FROM kh_sources s
       JOIN ownership o ON o.resource_type = 'kh_source' AND o.resource_id = s.id AND o.owner_admin_id = ?
       WHERE ${srcWhere.join(" AND ")} LIMIT ?`,
    )
    .all(...srcArgs, Math.min(200, limit));
  const srcIds = new Set(sources.map((s) => s.id));
  for (const s of sources)
    addNode("source", s.id, s.title, {
      notebookId: s.notebook_id,
      kind: s.source_type,
      status: s.ingest_status,
    });

  // Load owner entities
  const entities = hasTable("kh_entities")
    ? db
        .prepare(
          `SELECT e.id, e.type, e.name, e.description FROM kh_entities e
           JOIN ownership o ON o.resource_type = 'kh_entity' AND o.resource_id = e.id AND o.owner_admin_id = ?
           WHERE e.owner_admin_id = ? LIMIT ?`,
        )
        .all(adminId, adminId, Math.min(200, limit))
    : [];
  const entityMap = new Map(entities.map((e) => [e.id, e]));

  // Load owner memories (only those linked or top recent)
  const memories = db
    .prepare(
      `SELECT m.id, m.content, m.tags FROM memories m
       JOIN ownership o ON o.resource_type = 'memory' AND o.resource_id = CAST(m.id AS TEXT) AND o.owner_admin_id = ?
       ORDER BY m.created_at DESC LIMIT 100`,
    )
    .all(adminId);
  const memMap = new Map(memories.map((m) => [String(m.id), m]));

  const edges = [];
  // Structural containment edges (library -> notebook -> source)
  for (const n of notebooks) {
    if (nodesMap.has(`library:${n.library_id}`) && nodesMap.has(`notebook:${n.id}`)) {
      edges.push({
        id: `struct:lib:${n.library_id}:nb:${n.id}`,
        source: `library:${n.library_id}`,
        target: `notebook:${n.id}`,
        relation: "contains",
        kind: "explicit",
        confidence: 1.0,
        structural: true,
        provenance: {},
      });
    }
  }
  for (const s of sources) {
    if (nodesMap.has(`notebook:${s.notebook_id}`) && nodesMap.has(`source:${s.id}`)) {
      edges.push({
        id: `struct:nb:${s.notebook_id}:src:${s.id}`,
        source: `notebook:${s.notebook_id}`,
        target: `source:${s.id}`,
        relation: "contains",
        kind: "explicit",
        confidence: 1.0,
        structural: true,
        provenance: {},
      });
    }
  }

  // Real semantic relationships from kh_relationships
  const rels = listRelationships(adminId, {
    kind: includeInferred ? undefined : "explicit",
    minConfidence,
    limit: 500,
  });

  const scopedFilterActive = Boolean(libraryId || notebookId);
  for (const r of rels) {
    if (scopedFilterActive) {
      const touchesScope =
        (r.from_type === "source" && srcIds.has(r.from_id)) ||
        (r.to_type === "source" && srcIds.has(r.to_id)) ||
        (r.from_type === "notebook" && nbIds.has(r.from_id)) ||
        (r.to_type === "notebook" && nbIds.has(r.to_id));
      if (!touchesScope) continue;
    }

    // Ensure referenced entity/memory nodes are present
    for (const [t, id] of [
      [r.from_type, r.from_id],
      [r.to_type, r.to_id],
    ]) {
      if (t === "entity" && entityMap.has(id)) {
        const e = entityMap.get(id);
        addNode("entity", e.id, e.name, { entityType: e.type, description: e.description });
      } else if (t === "memory" && memMap.has(id)) {
        const m = memMap.get(id);
        addNode("memory", String(m.id), String(m.content || "").slice(0, 64), { tags: m.tags });
      }
    }

    const srcKey = `${r.from_type}:${r.from_id}`;
    const dstKey = `${r.to_type}:${r.to_id}`;
    if (!nodesMap.has(srcKey) || !nodesMap.has(dstKey)) continue;

    edges.push({
      id: r.id,
      source: srcKey,
      target: dstKey,
      relation: r.relation,
      kind: r.kind,
      confidence: Number(r.confidence ?? 1.0),
      structural: false,
      provenance: r.provenance,
    });
  }

  // Also include standalone entities when no library/notebook filter is active
  if (!scopedFilterActive && allowedTypes.has("entity")) {
    for (const e of entities) {
      addNode("entity", e.id, e.name, { entityType: e.type, description: e.description });
    }
  }

  // Compute degree
  for (const edge of edges) {
    const a = nodesMap.get(edge.source);
    const b = nodesMap.get(edge.target);
    if (a) a.degree++;
    if (b) b.degree++;
  }

  const semanticEdges = edges.filter((e) => !e.structural);
  return {
    nodes: [...nodesMap.values()],
    edges,
    stats: {
      nodes: nodesMap.size,
      edges: edges.length,
      semanticEdges: semanticEdges.length,
      explicit: semanticEdges.filter((e) => e.kind === "explicit").length,
      inferred: semanticEdges.filter((e) => e.kind === "inferred").length,
      entities: [...nodesMap.values()].filter((n) => n.type === "entity").length,
    },
  };
}

// ---------------------------------------------------------------------------
// Interactive Relationship Matrix
// ---------------------------------------------------------------------------

export function getRelationshipMatrix(
  adminId,
  {
    rowType = "entity",
    colType = "source",
    notebookId = null,
    libraryId = null,
    minConfidence = 0,
    limit = 30,
  } = {},
) {
  if (!adminId)
    return { rowType, colType, rows: [], cols: [], cells: [], stats: { activeCells: 0 } };
  const cap = Math.max(1, Math.min(60, Number(limit) || 30));

  const graph = getGraph(adminId, {
    libraryId,
    notebookId,
    includeInferred: true,
    minConfidence,
    nodeTypes: ["library", "notebook", "source", "entity", "memory"],
    limit: 250,
  });

  const nodesByType = (t) =>
    graph.nodes
      .filter((n) => n.type === t)
      .sort((a, b) => b.degree - a.degree || a.label.localeCompare(b.label))
      .slice(0, cap);

  let rows = nodesByType(rowType);
  let cols = nodesByType(colType);

  // If memory is requested and none were linked yet, load owner's recent memories so memory×entity matrix can show mentions
  if ((rowType === "memory" || colType === "memory") && nodesByType("memory").length === 0) {
    const mems = db
      .prepare(
        `SELECT m.id, m.content, m.tags FROM memories m
         JOIN ownership o ON o.resource_type = 'memory' AND o.resource_id = CAST(m.id AS TEXT) AND o.owner_admin_id = ?
         ORDER BY m.created_at DESC LIMIT ?`,
      )
      .all(adminId, cap)
      .map((m) => ({
        key: `memory:${m.id}`,
        id: String(m.id),
        type: "memory",
        label: String(m.content || "").slice(0, 56),
        content: String(m.content || ""),
      }));
    if (rowType === "memory") rows = mems;
    if (colType === "memory") cols = mems;
  }

  const rowSet = new Set(rows.map((r) => r.key));
  const colSet = new Set(cols.map((c) => c.key));
  const cellMap = new Map(); // `${rowKey}|${colKey}` -> cell

  const addCell = (rKey, cKey, edge) => {
    const ck = `${rKey}|${cKey}`;
    const existing = cellMap.get(ck) || {
      rowId: rKey.split(":").slice(1).join(":"),
      colId: cKey.split(":").slice(1).join(":"),
      rowKey: rKey,
      colKey: cKey,
      weight: 0,
      count: 0,
      relations: [],
      kind: "inferred",
      evidence: [],
    };
    existing.count++;
    existing.weight = Math.min(1, Math.max(existing.weight, Number(edge.confidence ?? 0.7)));
    if (edge.kind === "explicit") existing.kind = "explicit";
    if (!existing.relations.includes(edge.relation)) existing.relations.push(edge.relation);
    existing.evidence.push({
      id: edge.id,
      relation: edge.relation,
      kind: edge.kind,
      confidence: edge.confidence,
      provenance: edge.provenance || {},
    });
    cellMap.set(ck, existing);
  };

  // Direct semantic edges
  const semanticEdges = graph.edges.filter((e) => !e.structural);
  for (const e of semanticEdges) {
    if (rowSet.has(e.source) && colSet.has(e.target)) addCell(e.source, e.target, e);
    else if (rowSet.has(e.target) && colSet.has(e.source)) addCell(e.target, e.source, e);
  }

  // Co-occurrence for source × source (via shared entities) or entity × entity (via shared sources)
  if (rowType === colType && (rowType === "source" || rowType === "entity")) {
    const bridgeType = rowType === "source" ? "entity" : "source";
    const byBridge = new Map(); // bridgeKey -> Set<nodeKey>
    for (const e of semanticEdges) {
      const aType = e.source.split(":")[0];
      const bType = e.target.split(":")[0];
      if (aType === rowType && bType === bridgeType && rowSet.has(e.source)) {
        if (!byBridge.has(e.target)) byBridge.set(e.target, new Set());
        byBridge.get(e.target).add(e.source);
      } else if (bType === rowType && aType === bridgeType && rowSet.has(e.target)) {
        if (!byBridge.has(e.source)) byBridge.set(e.source, new Set());
        byBridge.get(e.source).add(e.target);
      }
    }
    const nodeLabelByKey = new Map(graph.nodes.map((n) => [n.key, n.label]));
    for (const [bridgeKey, peers] of byBridge.entries()) {
      const arr = [...peers];
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const synth = {
            id: `co:${bridgeKey}:${arr[i]}:${arr[j]}`,
            relation: "shared_" + bridgeType,
            kind: "inferred",
            confidence: 0.65,
            provenance: { via: bridgeType, sharedNode: nodeLabelByKey.get(bridgeKey) || bridgeKey },
          };
          addCell(arr[i], arr[j], synth);
          addCell(arr[j], arr[i], synth);
        }
      }
    }
  }

  // Memory × Entity lexical co-mention enrichment when direct links aren't yet created
  if (
    (rowType === "memory" && colType === "entity") ||
    (rowType === "entity" && colType === "memory")
  ) {
    const memNodes = rowType === "memory" ? rows : cols;
    const entNodes = rowType === "entity" ? rows : cols;
    const memTextById = new Map();
    if (memNodes.length) {
      const rawMems = db
        .prepare(
          `SELECT m.id, m.content FROM memories m
           JOIN ownership o ON o.resource_type = 'memory' AND o.resource_id = CAST(m.id AS TEXT) AND o.owner_admin_id = ?`,
        )
        .all(adminId);
      for (const m of rawMems) memTextById.set(String(m.id), String(m.content || "").toLowerCase());
    }
    for (const m of memNodes) {
      const txt = memTextById.get(m.id) || "";
      if (!txt) continue;
      for (const e of entNodes) {
        if (e.label.length >= 3 && txt.includes(e.label.toLowerCase())) {
          const rKey = rowType === "memory" ? m.key : e.key;
          const cKey = colType === "memory" ? m.key : e.key;
          if (!cellMap.has(`${rKey}|${cKey}`)) {
            addCell(rKey, cKey, {
              id: `mem-ent:${m.id}:${e.id}`,
              relation: "mentions",
              kind: "inferred",
              confidence: 0.6,
              provenance: { via: "memory_match", excerpt: txt.slice(0, 140) },
            });
          }
        }
      }
    }
  }

  const cells = [...cellMap.values()];
  return {
    rowType,
    colType,
    rows: rows.map((r) => ({
      id: r.id,
      key: r.key,
      label: r.label,
      type: r.type,
      entityType: r.entityType,
    })),
    cols: cols.map((c) => ({
      id: c.id,
      key: c.key,
      label: c.label,
      type: c.type,
      entityType: c.entityType,
    })),
    cells,
    stats: {
      rowCount: rows.length,
      colCount: cols.length,
      activeCells: cells.length,
    },
  };
}

// ---------------------------------------------------------------------------
// 1-Hop GraphRAG Context Expansion (for khSearch & recall)
// ---------------------------------------------------------------------------

export function expandGraphContext(
  adminId,
  { query = "", sourceIds = [], memoryIds = [], limit = 6 } = {},
) {
  if (!adminId || !hasTable("kh_entities") || !hasTable("kh_relationships")) {
    return { entities: [], relatedSources: [], relatedMemories: [] };
  }
  const cap = Math.max(1, Math.min(20, Number(limit) || 6));

  // 1. Find entities matching query via FTS5
  const matchedEntities = query ? listEntities(adminId, { q: query, limit: cap }) : [];
  const entityIds = new Set(matchedEntities.map((e) => e.id));

  // 2. Find entities linked to seed sources or memories
  for (const sid of sourceIds) {
    const linked = db
      .prepare(
        `SELECT to_id AS eid FROM kh_relationships WHERE owner_admin_id = ? AND from_type = 'source' AND from_id = ? AND to_type = 'entity'
         UNION
         SELECT from_id AS eid FROM kh_relationships WHERE owner_admin_id = ? AND to_type = 'source' AND to_id = ? AND from_type = 'entity'`,
      )
      .all(adminId, String(sid), adminId, String(sid));
    for (const r of linked) entityIds.add(r.eid);
  }
  for (const mid of memoryIds) {
    const linked = db
      .prepare(
        `SELECT to_id AS eid FROM kh_relationships WHERE owner_admin_id = ? AND from_type = 'memory' AND from_id = ? AND to_type = 'entity'
         UNION
         SELECT from_id AS eid FROM kh_relationships WHERE owner_admin_id = ? AND to_type = 'memory' AND to_id = ? AND from_type = 'entity'`,
      )
      .all(adminId, String(mid), adminId, String(mid));
    for (const r of linked) entityIds.add(r.eid);
  }

  if (!entityIds.size) return { entities: [], relatedSources: [], relatedMemories: [] };

  const eids = [...entityIds].slice(0, cap * 2);
  const placeholders = eids.map(() => "?").join(",");

  const entities = db
    .prepare(
      `SELECT e.id, e.type, e.name, e.description FROM kh_entities e
       JOIN ownership o ON o.resource_type = 'kh_entity' AND o.resource_id = e.id AND o.owner_admin_id = ?
       WHERE e.owner_admin_id = ? AND e.id IN (${placeholders}) LIMIT ?`,
    )
    .all(adminId, adminId, ...eids, cap);

  const seedSourceSet = new Set(sourceIds.map(String));
  const relatedSources = db
    .prepare(
      `SELECT DISTINCT s.id, s.title, s.notebook_id, r.relation, r.kind, r.confidence, e.name AS via_entity
       FROM kh_relationships r
       JOIN kh_entities e ON e.id = CASE WHEN r.from_type = 'entity' THEN r.from_id ELSE r.to_id END
       JOIN kh_sources s ON s.id = CASE WHEN r.from_type = 'source' THEN r.from_id ELSE r.to_id END
       JOIN ownership os ON os.resource_type = 'kh_source' AND os.resource_id = s.id AND os.owner_admin_id = ?
       WHERE r.owner_admin_id = ?
         AND ((r.from_type = 'entity' AND r.from_id IN (${placeholders}) AND r.to_type = 'source')
           OR (r.to_type = 'entity' AND r.to_id IN (${placeholders}) AND r.from_type = 'source'))
       ORDER BY COALESCE(r.confidence, 1.0) DESC LIMIT ?`,
    )
    .all(adminId, adminId, ...eids, ...eids, cap + seedSourceSet.size)
    .filter((s) => !seedSourceSet.has(String(s.id)))
    .slice(0, cap);

  const seedMemSet = new Set(memoryIds.map(String));
  const relatedMemories = db
    .prepare(
      `SELECT DISTINCT m.id, m.content, m.tags, r.relation, e.name AS via_entity
       FROM kh_relationships r
       JOIN kh_entities e ON e.id = CASE WHEN r.from_type = 'entity' THEN r.from_id ELSE r.to_id END
       JOIN memories m ON CAST(m.id AS TEXT) = CASE WHEN r.from_type = 'memory' THEN r.from_id ELSE r.to_id END
       JOIN ownership om ON om.resource_type = 'memory' AND om.resource_id = CAST(m.id AS TEXT) AND om.owner_admin_id = ?
       WHERE r.owner_admin_id = ?
         AND ((r.from_type = 'entity' AND r.from_id IN (${placeholders}) AND r.to_type = 'memory')
           OR (r.to_type = 'entity' AND r.to_id IN (${placeholders}) AND r.from_type = 'memory'))
       LIMIT ?`,
    )
    .all(adminId, adminId, ...eids, ...eids, cap + seedMemSet.size)
    .filter((m) => !seedMemSet.has(String(m.id)))
    .slice(0, cap);

  return { entities, relatedSources, relatedMemories };
}
