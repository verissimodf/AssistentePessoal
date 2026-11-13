# PLAN.md — Phase 1: JARVIS Engineering Lab Integration

**Branch:** `feature/jarvis-engenharia`  
**Base:** `develop`  
**Date:** 2026-11-12  
**PRD:** `docs/PROPOSTA-JARVIS-ENGENHARIA.md`  
**Architecture:** `AGENTS.md`  
**Risk Policy:** `CONTRIBUTING.md` §"Política de desenvolvimento por risco"

---

## 1. Vertical Tracer Slice (End-to-End Proof)

**Operation:** `engineering:analyze:electron-app`  
**Flow:** User drops an `.asar`/Electron app → JARVIS Engineering page → Craft Anything worker (isolado) inventories components → Trail-Code indexes symbols/dependencies → Results rendered in page + chat + evidence store → Decision recorded with provenance → Second session recovers decision.

**Why this slice:** Exercises Craft CLI/MCP, Trail index/query, evidence persistence, ownership isolation, authorization re-check, and session resume — all Phase 1 deliverables in one traceable path.

---

## 2. Task Breakdown with Dependencies

| ID | Task | Dependencies | Risk | Verification Criteria |
|----|------|--------------|------|----------------------|
| **1.1** | **Capability Matrix — Craft Anything** | — | **Baixo** | Matrix file exists at `.planning/capability-craft.md` with every public CLI/MCP operation mapped to: `estado no JARVIS` (suportado/parcial/pendente/bloqueado), `equivalência`, `adaptação necessária`, `dependência`, `limitação conhecida`, `teste de validação`. |
| **1.2** | **Capability Matrix — Trail-Code** | — | **Baixo** | Matrix file at `.planning/capability-trail.md` with same columns; covers all 6 MCP tools + CLI entrypoints. |
| **1.3** | **Version Pins & Licenses** | 1.1, 1.2 | **Baixo** | `versions.json` with: `craft: {commit, tag, digest, license, repo}`, `trail: {commit, tag, digest, license, repo}`. License compatibility confirmed (MIT/Apache-2.0). |
| **1.4** | **Staging Proof — Craft CLI/MCP** | 1.3 | **Moderado** | `staging-craft.log` shows: `craft analyze <test.asar>` runs in isolated worker, returns JSON inventory, no host filesystem mutation, credentials not leaked, idempotent re-run produces same digest. |
| **1.5** | **Staging Proof — Trail CLI/MCP** | 1.3 | **Moderado** | `staging-trail.log` shows: `trail index <repo>` + `trail query <symbol>` works incrementally, learnings persisted in `.trail/`, MCP tools respond via HTTP. |
| **1.6** | **ADR: Adapter Pattern — Craft** | 1.4 | **Moderado** | `adr/001-craft-adapter.md` documents: CLI vs MCP tradeoff, worker isolation boundary, artifact mount strategy (read-only), error mapping, retry/resume/cancel semantics, degradation mode. |
| **1.7** | **ADR: Adapter Pattern — Trail** | 1.5 | **Moderado** | `adr/002-trail-adapter.md` documents: incremental index protocol, MCP tool wrapping, learning scope (repo vs user), Git sync strategy, auth re-check at callTool. |
| **1.8** | **Migration Plan: Engineering Schema** | 1.6, 1.7 | **Alto** | `migrations/engineering-schema.md` defines: new tables (`engineering_projects`, `investigations`, `evidence`, `learnings`, `decisions`), ownership columns (`principal_admin_id`), indexes, versioned entry in `server/migrations.js` with backup verification step. |
| **1.9** | **Auth Model Extension: Engineering Scope** | 1.8 | **Alto** | `server/auth.js` adds `engineering` scope; `callTool` re-checks scope at execution; `ownership` table filters by `principal_admin_id`; legacy rows have `NULL` owner (invisible). Route declarations in `server/index.js` updated. |
| **1.10** | **Integration Test Harness** | 1.4, 1.5, 1.9 | **Moderado** | `tests/engineering-phase1.test.mjs` runs tracer slice end-to-end: drop test app → analyze → index → query → record decision → new session recovers decision. CI passes. |
| **1.11** | **Documentation & Handoff** | 1.1–1.10 | **Baixo** | `docs/ENGENHARIA-FASE1.md` summarizes matrices, versions, ADRs, migration, auth changes. `NEXT_UP.md` created for Phase 2. |

---

## 3. Risk Ratings Detail

| Task | Rating | Justification |
|------|--------|---------------|
| 1.1, 1.2, 1.3 | **Baixo** | Read-only inventory, no code change, no data mutation. |
| 1.4, 1.5 | **Moderado** | Runs external CLIs in staging; validates isolation, idempotency, credential handling — new integration surface. |
| 1.6, 1.7 | **Moderado** | Architecture decisions; reversible but affect all downstream work. |
| 1.8 | **Alto** | Schema migration touches `migrations.js`; requires backup verification, single transaction, preserved-row check. Ownership model must not leak cross-admin data. |
| 1.9 | **Alto** | Auth/authz/isolation change; every route/tool re-checked at execution. Must pass `tests/http-auth.test.mjs` assertions. |
| 1.10 | **Moderado** | Test code only; validates high-risk paths. |
| 1.11 | **Baixo** | Documentation only. |

---

## 4. Verification Criteria per Task (Expanded)

### 1.1–1.2 Capability Matrices
- [ ] Every public operation from upstream `--help` / MCP tool list accounted for
- [ ] Columns: `operação`, `estado no JARVIS`, `equivalência`, `adaptação`, `dependência`, `limitação`, `teste`
- [ ] Marked `pendente` where upstream alpha limitation documented

### 1.3 Version Pins
- [ ] `craft: commit=52f1daa668021a84e8c72f2564cf3dfe36ccec67, tag=?, digest=sha256:<calc>, license=MIT/Apache-2.0`
- [ ] `trail: commit=b22055dce3c3ff22722793ed0a5a3be4491a9140, tag=?, digest=sha256:<calc>, license=MIT`
- [ ] License scan passes (no GPL/viral)

### 1.4 Craft Staging Proof
- [ ] Worker process spawns with isolated tmp dir
- [ ] Input `.asar` mounted read-only (or copied to worker tmp)
- [ ] Output JSON contains: `components[]`, `entrypoints[]`, `dependencies[]`, `limitations[]`
- [ ] Re-run with same input → identical output digest
- [ ] No host env vars / credentials in worker output

### 1.5 Trail Staging Proof
- [ ] `trail index` creates `.trail/` with incremental metadata
- [ ] `trail query <symbol>` returns: `definition`, `references[]`, `impact[]`
- [ ] MCP `/tools/list` returns 6 tools; `/tools/call` works via HTTP
- [ ] Learnings in `.trail/learnings/` survive re-index

### 1.6–1.7 ADRs
- [ ] Decision record format: `context`, `decision`, `consequences`, `alternatives considered`
- [ ] Explicit degradation mode documented (engine unavailable → cached/fallback response)
- [ ] Retry/resume/cancel mapped to idempotent keys

### 1.8 Migration Plan
- [ ] Tables: `engineering_projects`, `investigations`, `evidence`, `learnings`, `decisions`
- [ ] Each row has `principal_admin_id` (FK to `admins`), `created_at`, `updated_at`
- [ ] `ownership` table extended with `resource_type='engineering_project'`
- [ ] Migration entry in `server/migrations.js` with `backup_verified=true`, `single_transaction=true`, `preserved_row_check=true`
- [ ] Rollback script documented

### 1.9 Auth Extension
- [ ] `server/auth.js`: `isEngineeringScope(scope)` helper, `validateEngineeringAccess(principal, resource)` 
- [ ] `callTool` in `server/index.js` invokes re-check for `engineering` scope
- [ ] `server/index.js` route declarations include `access: "engineering"` for new endpoints
- [ ] `tests/http-auth.test.mjs` assertions pass for new routes
- [ ] Legacy engineering rows (if any) have `NULL owner` → invisible until explicit assignment

### 1.10 Integration Test
- [ ] Test file: `tests/engineering-phase1.test.mjs`
- [ ] Steps: upload test Electron app → `POST /engineering/analyze` → `POST /engineering/index` → `POST /engineering/query` → `POST /engineering/decision` → new session `GET /engineering/decision/:id`
- [ ] Assertions: decision recovered, provenance intact, ownership isolated, no cross-admin leak
- [ ] Runs in CI (`npm test`)

### 1.11 Documentation
- [ ] `docs/ENGENHARIA-FASE1.md` links all artifacts
- [ ] `NEXT_UP.md` lists Phase 2 tasks with owners

---

## 5. Execution Order (Critical Path)

```
1.1 → 1.3
1.2 → 1.3
1.3 → 1.4
1.3 → 1.5
1.4 → 1.6
1.5 → 1.7
1.6, 1.7 → 1.8
1.8 → 1.9
1.4, 1.5, 1.9 → 1.10
1.1–1.10 → 1.11
```

**Parallelizable:** 1.1 || 1.2, 1.4 || 1.5, 1.6 || 1.7

---

## 6. Next Up Command

```bash
# After Phase 1 merge to develop:
git checkout develop && git pull && git checkout -b feature/jarvis-engenharia-fase2
# Phase 2: Entregar página Engenharia, traduções, fila e evidências. Validar uma análise Electron/ASAR real na página, chat e delegação.
```

---

## 7. Artifacts Index (for reviewers)

| Artifact | Path |
|----------|------|
| Craft Capability Matrix | `.planning/capability-craft.md` |
| Trail Capability Matrix | `.planning/capability-trail.md` |
| Version Pins | `.planning/versions.json` |
| Craft Staging Log | `.planning/staging-craft.log` |
| Trail Staging Log | `.planning/staging-trail.log` |
| ADR: Craft Adapter | `adr/001-craft-adapter.md` |
| ADR: Trail Adapter | `adr/002-trail-adapter.md` |
| Migration Plan | `migrations/engineering-schema.md` |
| Auth Extension Diff | `server/auth.js`, `server/index.js` |
| Integration Test | `tests/engineering-phase1.test.mjs` |
| Phase 1 Docs | `docs/ENGENHARIA-FASE1.md` |
| Next Phase Plan | `NEXT_UP.md` |

---

*Generated per GSD plan-phase + Ponytail (laziest working plan). No speculative tasks. Each task has explicit verification. Risk ratings follow CONTRIBUTING.md policy.*