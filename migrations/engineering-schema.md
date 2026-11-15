---
type: plan
status: draft
tags: [migration, engineering-schema, phase-1]
relatedTo: [jarvis-engenharia, craft-anything, trail-code]
---

# Migration Plan: Engineering Schema (v36)

## Tables to Add

### 1. `engineering_projects`
Projetos de engenharia (repositórios alvo de análise)

| Coluna | Tipo | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY |
| `owner_admin_id` | TEXT | NOT NULL REFERENCES admins(id) |
| `name` | TEXT | NOT NULL |
| `repo_path` | TEXT | NOT NULL (caminho absoluto) |
| `repo_type` | TEXT | NOT NULL CHECK IN ('git','local') |
| `default_branch` | TEXT | DEFAULT 'main' |
| `created_at` | TEXT | NOT NULL (ISO 8601) |
| `updated_at` | TEXT | NOT NULL (ISO 8601) |
| `archived_at` | TEXT | NULLABLE |

### 2. `investigations`
Investigações/análises dentro de um projeto

| Coluna | Tipo | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY |
| `project_id` | TEXT | NOT NULL REFERENCES engineering_projects(id) |
| `owner_admin_id` | TEXT | NOT NULL REFERENCES admins(id) |
| `type` | TEXT | NOT NULL CHECK IN ('craft_study','craft_spec','craft_build','craft_check','trail_index','trail_query','trail_note') |
| `target` | TEXT | NOT NULL (artifact path, URL, symbol, etc.) |
| `status` | TEXT | NOT NULL DEFAULT 'pending' CHECK IN ('pending','running','completed','failed','cancelled') |
| `engine_version` | TEXT | NOT NULL (ex: 'craft@52f1daa', 'trail@b22055d') |
| `config_json` | TEXT | NOT NULL DEFAULT '{}' |
| `idempotency_key` | TEXT | UNIQUE per project |
| `evidence_digest` | TEXT | SHA-256 do evidence bundle |
| `started_at` | TEXT | NOT NULL |
| `completed_at` | TEXT | NULLABLE |
| `error` | TEXT | NULLABLE |
| `created_at` | TEXT | NOT NULL |

### 3. `evidence`
Evidências brutas preservadas com proveniência

| Coluna | Tipo | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY |
| `investigation_id` | TEXT | NOT NULL REFERENCES investigations(id) |
| `owner_admin_id` | TEXT | NOT NULL REFERENCES admins(id) |
| `kind` | TEXT | NOT NULL CHECK IN ('craft_inventory','craft_spec','craft_build','craft_check','trail_index','trail_symbols','trail_callers','trail_map','trail_learnings','trail_blast','raw_output') |
| `format` | TEXT | NOT NULL CHECK IN ('json','text','binary') |
| `sha256` | TEXT | NOT NULL (64 hex chars) |
| `bytes` | INTEGER | NOT NULL |
| `storage_path` | TEXT | NOT NULL (caminho relativo em dataDir/evidence/) |
| `provenance_json` | TEXT | NOT NULL DEFAULT '{}' (engine, version, config, timestamps) |
| `created_at` | TEXT | NOT NULL |

### 4. `learnings`
Aprendizados aprovados (do Trail, Craft, ou agentes)

| Coluna | Tipo | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY |
| `owner_admin_id` | TEXT | NOT NULL REFERENCES admins(id) |
| `project_id` | TEXT | REFERENCES engineering_projects(id) |
| `repo_path` | TEXT | NULLABLE (se scope='repo') |
| `revision` | TEXT | NULLABLE (Git commit SHA) |
| `scope` | TEXT | NOT NULL CHECK IN ('user','repo') |
| `title` | TEXT | NOT NULL |
| `body_md` | TEXT | NOT NULL |
| `symbols_json` | TEXT | NOT NULL DEFAULT '[]' (array de símbolos relacionados) |
| `provenance` | TEXT | NOT NULL CHECK IN ('human','agent','craft','trail') |
| `status` | TEXT | NOT NULL DEFAULT 'draft' CHECK IN ('draft','approved','promoted','archived') |
| `promoted_at` | TEXT | NULLABLE |
| `promoted_by` | TEXT | NULLABLE REFERENCES admins(id) |
| `created_at` | TEXT | NOT NULL |
| `updated_at` | TEXT | NOT NULL |

### 5. `decisions`
Decisões registradas com autoria e procedência

| Coluna | Tipo | Constraints |
|--------|------|-------------|
| `id` | TEXT | PRIMARY KEY |
| `owner_admin_id` | TEXT | NOT NULL REFERENCES admins(id) |
| `project_id` | TEXT | REFERENCES engineering_projects(id) |
| `learning_id` | TEXT | REFERENCES learnings(id) |
| `title` | TEXT | NOT NULL |
| `body_md` | TEXT | NOT NULL |
| `type` | TEXT | NOT NULL CHECK IN ('architectural','technical','process','security','recovery') |
| `status` | TEXT | NOT NULL DEFAULT 'proposed' CHECK IN ('proposed','approved','rejected','superseded') |
| `approved_by` | TEXT | NULLABLE REFERENCES admins(id) |
| `approved_at` | TEXT | NULLABLE |
| `superseded_by` | TEXT | NULLABLE REFERENCES decisions(id) |
| `evidence_ids_json` | TEXT | NOT NULL DEFAULT '[]' (array de evidence IDs) |
| `created_at` | TEXT | NOT NULL |
| `updated_at` | TEXT | NOT NULL |

## Ownership Table Extension

Adicionar aos `resource_type` válidos na tabela `ownership`:
- `engineering_project`
- `investigation`
- `evidence`
- `learning`
- `decision`

## Indexes

```sql
-- engineering_projects
CREATE INDEX idx_eng_projects_owner ON engineering_projects(owner_admin_id, created_at);
CREATE INDEX idx_eng_projects_repo ON engineering_projects(repo_path);

-- investigations
CREATE INDEX idx_investigations_project ON investigations(project_id, status);
CREATE INDEX idx_investigations_owner ON investigations(owner_admin_id, started_at);
CREATE INDEX idx_investigations_idempotency ON investigations(project_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

-- evidence
CREATE INDEX idx_evidence_investigation ON evidence(investigation_id, kind);
CREATE INDEX idx_evidence_owner ON evidence(owner_admin_id, created_at);

-- learnings
CREATE INDEX idx_learnings_owner ON learnings(owner_admin_id, scope, status);
CREATE INDEX idx_learnings_project ON learnings(project_id, scope);
CREATE INDEX idx_learnings_repo ON learnings(repo_path, revision) WHERE repo_path IS NOT NULL;

-- decisions
CREATE INDEX idx_decisions_owner ON decisions(owner_admin_id, status);
CREATE INDEX idx_decisions_project ON decisions(project_id, type);
```

## Migration Entry for migrations.js

```javascript
{
  version: 36,
  name: "engenharia: projetos, investigações, evidências, aprendizados, decisões",
  sql: (db) => {
    // ... full SQL here
  },
  expect: [
    { table: "engineering_projects", type: "table", columns: [...], primaryKey: ["id"] },
    { table: "investigations", type: "table", columns: [...], primaryKey: ["id"] },
    { table: "evidence", type: "table", columns: [...], primaryKey: ["id"] },
    { table: "learnings", type: "table", columns: [...], primaryKey: ["id"] },
    { table: "decisions", type: "table", columns: [...], primaryKey: ["id"] },
    { table: "ownership", type: "table", columns: ["resource_type", "resource_id", "owner_admin_id", "assigned_at", "origin"], primaryKey: ["resource_type", "resource_id"] },
    // indexes...
  ],
}
```

## Rollback Script

```sql
DROP TRIGGER IF EXISTS trg_ownership_immutable;
DROP INDEX IF EXISTS idx_ownership_owner;
ALTER TABLE ownership RENAME TO ownership_v36;
CREATE TABLE ownership (
  resource_type TEXT NOT NULL CHECK (resource_type IN (...original list...)),
  resource_id TEXT NOT NULL,
  owner_admin_id TEXT NOT NULL REFERENCES admins(id),
  assigned_at TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('created','migrated','claimed','transferred')),
  PRIMARY KEY (resource_type, resource_id)
);
-- copy back from ownership_v36
DROP TABLE ownership_v36;
CREATE INDEX idx_ownership_owner ON ownership(owner_admin_id, resource_type);
CREATE TRIGGER trg_ownership_immutable BEFORE UPDATE ON ownership BEGIN SELECT RAISE(ABORT, 'ownership_immutable'); END;

DROP TABLE IF EXISTS decisions;
DROP TABLE IF EXISTS learnings;
DROP TABLE IF EXISTS evidence;
DROP TABLE IF EXISTS investigations;
DROP TABLE IF EXISTS engineering_projects;
```

## Backup Verification

- `backup_verified: true` — VACUUM INTO + integrity_check + snapshot comparison
- `single_transaction: true` — BEGIN IMMEDIATE ... COMMIT
- `preserved_row_check: true` — snapshot before/after must match for PRESERVED tables

---

*Criado em 2026-11-12 — Phase 1 task 1.8*