---
type: adr
status: accepted
tags: [trail-code, adapter, engineering-lab, phase-1]
relatedTo: [jarvis-engenharia, craft-anything, rea]
---

# ADR 002: Trail-Code Adapter Pattern

## Context

O Trail-Code (commit `b22055dce3c3ff22722793ed0a5a3be4491a9140`, v0.28.0) fornece 14 operações CLI + 6 ferramentas MCP para indexação incremental de código, consulta de símbolos, análise de impacto (blast radius) e registro de aprendizados. O JARVIS precisa integrar preservando:

- Isolamento entre administradores (ownership por `principal_admin_id`)
- Revalidação de escopo em `callTool` no momento da execução
- Rotas com acesso declarado (`public` | `session` | `engineering`)
- Indexação incremental por repositório e revisão
- Aprendizados com escopo (repo vs user) e sincronização Git
- Evidências brutas preservadas com proveniência

## Decision

### CLI vs MCP

**Escolha: MCP como primary, CLI como fallback**

| Aspecto | MCP | CLI |
|---------|-----|-----|
| Estado | 6 tools estáveis, protocol JSON-RPC | 14 comandos, output texto |
| Incremental | Auto-refresh a cada query (~50ms) | `trail build` manual |
| Workspace | `--brains` para tools do workspace | `--team` commita `.trail/` |
| Integração | Nativa no JARVIS via MCP client | Wrapper subprocess |
| Degradação | Daemon down → CLI wrapper | Sem daemon |

O MCP nativo permite indexação incremental transparente, cache por content-hash, e tools tipadas. O CLI serve como fallback quando daemon indisponível e para `trail init/upgrade/telemetry`.

### Incremental Index Protocol

```typescript
interface TrailIndexConfig {
  repoPath: string;           // Repositório alvo (caminho absoluto)
  graftDir: string;           // .trail/ no repo ou JARVIS_TRAIL_GLOBAL
  refreshMode: 'auto' | 'hash' | 'none'; // GRAFT_REFRESH
  lspServers: string[];       // Opcional: para --lsp edges
  deepMode: boolean;          // Opcional: --deep concept-synthesis
}
```

- **Auto-refresh**: A cada `trail_find_code` / `trail_trace_calls`, o graft verifica working tree (stat ~50ms). Arquivos alterados → re-parse apenas esses (content-hash cached).
- **Content-hash cache**: `tree-sitter` + LLM output cached por hash do conteúdo. Second build ~0.6s em 312 arquivos.
- **Flags de controle**: `GRAFT_REFRESH=hash` força check de hash; `--no-reuse` força re-parse completo.

### MCP Tool Wrapping

| MCP Tool | CLI Equivalente | JARVIS Tool | Parâmetros JARVIS |
|----------|-----------------|-------------|-------------------|
| `trail_find_code` | `trail ask` | `engineering:trail:ask` | `{query, repo?, depth?}` |
| `trail_find_all` | `trail grep` | `engineering:trail:grep` | `{regex, repo?}` |
| `trail_trace_calls` | `trail callers` | `engineering:trail:callers` | `{symbol, repo?, hops?}` |
| `trail_file_api` | `trail skeleton` | `engineering:trail:skeleton` | `{file, repo?}` |
| `trail_repo_map` | `trail map` | `engineering:trail:map` | `{repo?}` |
| `trail_check_freshness` | `trail check` | `engineering:trail:check` | `{repo?}` |

### Learning Scope (Repo vs User)

```typescript
interface TrailLearning {
  id: string;               // UUID
  repoPath: string;         // Repositório de origem
  revision: string;         // Git commit SHA
  author: string;           // principal_admin_id
  scope: 'repo' | 'user';   // 'repo' → commita em .trail/learnings/ (--team)
                            // 'user' → armazena no JARVIS ownership table
  title: string;
  body: string;             // Markdown
  symbols: string[];        // Símbolos relacionados
  provenance: 'human' | 'agent' | 'craft';
  createdAt: string;        // ISO 8601
}
```

- **Repo scope** (`--team`): Commita `.trail/learnings/<id>.md` no repositório. Visível para todos admins com acesso ao repo.
- **User scope**: Armazena na tabela `learnings` do JARVIS com `principal_admin_id`. Isolado por admin.
- **Promoção**: Learning `user` → `repo` via aprovação explícita (PR ou commit manual).

### Git Sync Strategy

| Operação | Estratégia |
|----------|------------|
| `trail init --team` | Commita `.trail/` + `.trail/learnings/` no repo |
| `trail note` (scope=repo) | Append em `.trail/learnings/` + `git add/commit` |
| `trail note` (scope=user) | Insert em `learnings` table (ownership) |
| Recovery | `trail build` reconstrói graft index do `.trail/` committado |

### Auth Re-check at callTool

```typescript
// Em server/index.js — callTool wrapper
async function callTool(name, args, principal) {
  if (name.startsWith('engineering:trail:')) {
    const repoPath = args.repo || defaultRepo;
    await validateEngineeringAccess(principal, repoPath); // ownership table
    const scope = await getRepoScope(principal, repoPath); // 'read' | 'write' | 'admin'
    if (scope === 'read' && isMutatingTool(name)) throw FORBIDDEN;
  }
  return mcpClient.callTool(name, args);
}
```

- Toda tool `engineering:trail:*` revalida acesso ao repo no momento da execução
- `ownership` table filtra por `principal_admin_id` + `resource_type='trail_repo'`
- Legacy rows (sem owner) → invisíveis até atribuição explícita

## Consequences

**Positivo:**
- Indexação incremental transparente (zero config para usuário)
- Cache por content-hash → builds rápidos
- Aprendizados com proveniência e escopo controlado
- Compatível com auth model existente

**Negativo:**
- Requer daemon MCP ou CLI fallback
- Pre-1.0 (SemVer 0.x.y) → API pode mudar
- Tier 2 languages: name-resolved calls menos precisos

## Alternatives Considered

1. **CLI only** — Rejeitado: sem auto-refresh, sem cache incremental, wrapper frágil
2. **Shared graft index global** — Rejeitado: vazamento cross-repo, ownership complexo
3. **In-process (tree-sitter WASM)** — Rejeitado: 28 linguagens = bundle grande, LSP edges não suportados

---

*Decidido em 2026-11-12 — Baseado no PLAN.md Phase 1 task 1.7*