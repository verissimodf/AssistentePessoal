---
type: plan
status: draft
tags: [trail-code, capability-matrix, engineering-lab, phase-1]
relatedTo: [jarvis-engenharia, craft-anything, rea]
---

# Trail-Code — Matriz de Capacidades no JARVIS

**Upstream:** https://github.com/trailhq/Trail-Code
**Commit de referência:** `b22055dce3c3ff22722793ed0a5a3be4491a9140`
**Versão:** `0.28.0` (package.json) — SemVer 0.x.y (pre-1.0)
**Licença:** MIT

---

## Legenda de Estados
- **Suportado**: Paridade comprovada via caso real executado
- **Parcial**: Funciona com limitações conhecidas/documentadas
- **Pendente**: Aguardando validação ou implementação
- **Bloqueado**: Limitação upstream documentada

---

## Interface CLI (`trail` / `graft`)

| Operação | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|----------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `trail ask <query>` | Pendente | CLI → Tool `engineering:trail:ask` | Wrapper CLI + MCP tool | Node 20.16+/22.3+ | Tier 1 langs full-fidelity; Tier 2 name-resolved | Consultar símbolo em repo test |
| `trail grep <regex>` | Pendente | CLI → Tool `engineering:trail:grep` | Wrapper CLI + MCP tool | — | Exaustivo; agrupa por símbolo envolvente | Regex search em repo test |
| `trail skeleton <file>` | Pendente | CLI → Tool `engineering:trail:skeleton` | Wrapper CLI + MCP tool | — | ~1/10 tokens do source completo | Signatures-only view |
| `trail callers <symbol> [-d N]` | Pendente | CLI → Tool `engineering:trail:callers` | Wrapper CLI + MCP tool | — | Transitive até N hops | Call graph de símbolo |
| `trail blast [--base origin/main]` | Pendente | CLI → Tool `engineering:trail:blast` | Wrapper CLI + MCP tool | Git | Diff-based impact analysis | Blast radius de PR |
| `trail map` | Pendente | CLI → Tool `engineering:trail:map` | Wrapper CLI + MCP tool | — | Token-budgeted orientation | Repo map clusters/hubs |
| `trail note [--title] [--body]` | Pendente | CLI → Tool `engineering:trail:note` | Wrapper CLI + MCP tool | — | Salva em `.trail/learnings/` | Criar e recuperar learning |
| `trail build [--deep] [--lsp]` | Pendente | CLI → Tool `engineering:trail:build` | Wrapper CLI + MCP tool | LSP servers (opcional) | Incremental; content-hash cached | Rebuild + query fresh |
| `trail check` | Pendente | CLI → Tool `engineering:trail:check` | Wrapper CLI + MCP tool | — | Fail se graph stale (CI) | CI integration test |
| `trail init [--agents] [--team]` | Pendente | CLI → Tool `engineering:trail:init` | Wrapper CLI + MCP tool | Detecta agents | `--team` commita `.trail/` | Init em repo test |
| `trail upgrade` | Pendente | CLI → Tool `engineering:trail:upgrade` | Wrapper CLI + MCP tool | npm | Global npm upgrade | Verificar versão |
| `trail telemetry [status/enable/disable]` | Pendente | CLI → Tool `engineering:trail:telemetry` | Wrapper CLI + MCP tool | — | Anonymous ping; DO_NOT_TRACK=1 | Status telemetry |
| `trail viz` | Pendente | CLI → Tool `engineering:trail:viz` | Wrapper CLI + MCP tool | Porta 4400 default | Interactive graph viewer | Servir + acessar UI |
| `trail mcp` | Pendente | MCP server nativo | Conectar via MCP client JARVIS | MCP transport | 6 tools anunciados | `tools/list` retorna 6 |

---

## Interface MCP (6 tools)

### `trail_find_code` (equivalente: `trail ask`)
| Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Pendente | MCP → Tool | Wrap MCP tool | Node, graft index | Ranked nodes com file:line + source inlined | Query símbolo em repo |

### `trail_find_all` (equivalente: `trail grep`)
| Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Pendente | MCP → Tool | Wrap MCP tool | — | Hits agrupados por símbolo envolvente | Regex search agrupado |

### `trail_trace_calls` (equivalente: `trail callers`)
| Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Pendente | MCP → Tool | Wrap MCP tool | — | Transitive callers/callees até N hops | Call graph transitivo |

### `trail_file_api` (equivalente: `trail skeleton`)
| Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Pendente | MCP → Tool | Wrap MCP tool | — | Signatures-only (~1/10 tokens) | Skeleton de arquivo |

### `trail_repo_map` (equivalente: `trail map`)
| Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Pendente | MCP → Tool | Wrap MCP tool | — | Token-budgeted: dir clusters, hubs, hotspots | Mapa do repo |

### `trail_check_freshness` (equivalente: `trail check`)
| Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Pendente | MCP → Tool | Wrap MCP tool | — | Fail se graph stale (CI) | Freshness check CI |

---

## Modos Especiais MCP

| Modo | Descrição | Estado no JARVIS | Notas |
|------|-----------|------------------|-------|
| `--brains` | Serve apenas tools do workspace Trail emparelhado | Pendente | Tools do workspace têm precedência em conflitos de nome |
| `--dir` override | Permite tools sem graft index local | Pendente | Útil para queries ad-hoc |

---

## Indexação Incremental por Revisão & Working Tree

| Funcionalidade | Estado no JARVIS | Equivalência | Adaptação Necessária | Limitação Conhecida |
|----------------|------------------|--------------|----------------------|---------------------|
| Auto-refresh a cada query | Pendente | Worker monitora working tree | `GRAFT_NO_REFRESH=1` desabilita | ~50ms stat por query |
| Rebuild apenas arquivos alterados | Pendente | Estrutural, $0, sem LLM | Content-hash cached (tree-sitter + LLM) | Second build ~0.6s em 312 arquivos |
| Flags de controle | Pendente | `GRAFT_REFRESH=hash`, `--no-reuse` | Forces content-hash check / re-parse | — |

---

## Suporte de Linguagens

### Tier 1 (Full-fidelity extractors com cross-file call/import resolution)
| Linguagem | Estado no JARVIS | Notas |
|-----------|------------------|-------|
| TypeScript | Pendente | Inclui TSX |
| JavaScript | Pendente | Inclui JSX |
| Python | Pendente | — |
| Go | Pendente | — |
| Java | Pendente | — |
| Kotlin | Pendente | — |
| PHP | Pendente | — |
| Swift | Pendente | — |
| R | Pendente | — |

### Tier 2 (Broad symbols + name-resolved calls via generic extractor)
| Linguagem | Estado no JARVIS | Notas |
|-----------|------------------|-------|
| Rust | Pendente | — |
| C | Pendente | — |
| C++ | Pendente | — |
| C# | Pendente | — |
| Ruby | Pendente | — |
| Scala | Pendente | — |
| Elixir | Pendente | — |
| Solidity | Pendente | — |
| Dart | Pendente | — |
| Clojure | Pendente | — |
| Nix | Pendente | — |
| Lua | Pendente | — |
| Gleam | Pendente | — |
| Julia | Pendente | — |
| PowerShell | Pendente | — |
| OCaml | Pendente | — |
| Zig | Pendente | — |
| GLSL | Pendente | — |
| Bash | Pendente | — |

### Single-file components
| Framework | Estado no JARVIS | Notas |
|-----------|------------------|-------|
| Vue | Pendente | Roteia através do TS extractor |
| Svelte | Pendente | Roteia através do TS extractor |
| Astro | Pendente | Roteia através do TS extractor |

---

## LSP Servers Opcionais (para `--lsp` compiler-grade edges)

| LSP Server | Linguagem | Estado no JARVIS |
|------------|-----------|------------------|
| `rust-analyzer` | Rust | Pendente |
| `clangd` | C/C++ | Pendente |
| `gopls` | Go | Pendente |
| `pyright` | Python | Pendente |
| `typescript-language-server` | TypeScript/JavaScript | Pendente |

---

## LLM Providers Opcionais (para `--deep` concept-synthesis)

| Provider | Tipo | Estado no JARVIS |
|----------|------|------------------|
| OpenAI-compatible | API | Pendente |
| Anthropic | API | Pendente |
| LiteLLM | Proxy | Pendente |
| OrcaRouter | Proxy | Pendente |

---

## Dependências de Sistema

| Dependência | Versão | Estado | Notas |
|-------------|--------|--------|-------|
| Node.js | `^20.16.0 || >=22.3.0` | Obrigatório | Engines field |
| `tree-sitter-wasm` + `web-tree-sitter` | Vendored at build | Obrigatório | 28 linguagens |
| LSP servers | Latest | Opcional | Para `--lsp` |
| LLM provider | Latest | Opcional | Para `--deep` |

---

## Instalação e Distribuição

| Método | Estado | Notas |
|--------|--------|-------|
| `npm install -g @trailhq/trail-code` | Suportado | Dual package: `@trailhq/trail-code` (CLI `trail`) + `@nanonets/graft` (CLI `graft`) |
| `trail init --dry-run` | Suportado | Preview changes |
| `trail init --just-me` | Suportado | Local only |
| `trail init --team` | Suportado | Commits `.trail/` para sharing |
| `trail upgrade` | Suportado | `npm install -g @trailhq/trail-code` |

---

## Telemetria

| Aspecto | Detalhe | Estado no JARVIS |
|---------|---------|------------------|
| Tipo | Anonymous daily version check + batched usage ping | Configurável |
| Campos | Buckets/labels only — "never your code, file paths, repo name, symbols, queries, learnings or error messages" | Documentado em TELEMETRY.md |
| Desabilitar | `DO_NOT_TRACK=1` ou `trail telemetry disable` | Suportado |
| Default | Off em CI e source builds | Respeitado |
| Fork safety | Telemetry key "stamped in only at publish time" — forks never send | Garantido |

---

## Versionamento e Atualização

| Aspecto | Detalhe |
|---------|---------|
| Versão atual | `0.28.0` |
| SemVer | 0.x.y (pre-1.0) |
| Changelog | Agrupado por Added/Changed/Fixed/Removed |
| Update | `trail upgrade` |
| Auto-check | Diário anuncia novas versões; próxima sessão refresha wiring |
| CI | Exercita breadth grammars no Node 24; Windows gated em `windows-latest` |

---

## Integração com Agents

| Agent | Integração | Estado no JARVIS |
|-------|------------|------------------|
| Claude Code | Hooks: session start, prompt context, blast radius, auto-sync | Pendente |
| Cursor | Hooks + MCP | Pendente |
| Codex | Hooks + MCP | Pendente |
| Gemini | Hooks + MCP | Pendente |
| Copilot | Hooks + MCP | Pendente |
| Windsurf | Hooks + MCP | Pendente |
| Kiro | Hooks + MCP | Pendente |
| Opencode | Hooks + MCP | Pendente |

---

## Matriz de Decisão por Operação (Resumo)

| Prioridade | Operações | Ação |
|------------|-----------|------|
| **P0 (Tracer Slice)** | `trail_find_code`, `trail_trace_calls`, `trail_repo_map`, `trail_check_freshness` | Implementar + validar caso real |
| **P1 (Core)** | `trail_find_all`, `trail_file_api`, `trail_note` (learnings) | Implementar após P0 |
| **P2 (Extensão)** | `trail_blast` (impact), `trail_viz`, LSP edges, `--deep` | Aguardar validação P0/P1 |
| **P3 (Infra)** | `trail_init`, `trail_upgrade`, telemetry, team workspace | Integrar diagnóstico JARVIS |

---

## Limitações Upstream Documentadas

1. **Pre-1.0**: API pode mudar (SemVer 0.x.y)
2. **Tier 2 languages**: Name-resolved calls via generic extractor (menos preciso que Tier 1)
3. **`--deep`**: Experimental; requer LLM provider configurado
4. **`--lsp`**: Experimental; requer LSP servers instalados
5. **Team workspace**: Cloud sync "coming" — não disponível ainda
6. **Skills**: Beta flags (`trail skills on/off/offers`)
7. **`--follow-submodules` / `--follow-nested-repos`**: Opt-in, não default

---

*Última atualização: 2026-11-12 — Baseado em commit `b22055dce3c3ff22722793ed0a5a3be4491a9140` (v0.28.0)*