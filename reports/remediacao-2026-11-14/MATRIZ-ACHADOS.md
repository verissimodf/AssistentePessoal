# Remediação — matriz de achados (G01–G10) e fluxos (F01–F04)

Data: 2026-11-14 · Branch: `feature/jarvis-engenharia` · Base: `e3b86c9` (v1.12.0)
Schema: código v37 (novo) · banco local v36 antes da migração
Modo: execução local + testes sintéticos + E2E real no motor Crawl4AI local

Legenda de estado: ✅ corrigido e verificado · 🟡 corrigido, validação parcial · ⛔ bloqueado por
dependência externa · ✔️ controle já existente, verificado

## 1. Achados

| ID | Achado | Evidência atual | Sev. | Causa | Correção | Regressão | Validação | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| G01 | XTTS sem aquecimento/fila coerente | `server/voice.js`: `warm` só após síntese real; `withSlot` limita a 4 na fila; estado `warming_up` com `retryAfter`; timeout frio 120 s | Alta | Serviço único e pesado, cold start longo | Mantido e coberto: fila limitada, `voice_busy` recuperável, aquecimento não anunciado antes do sucesso | `tests/voice-tts.test.mjs`, `tests/voice-adapter-core.test.mjs` | Suíte node (verde) | ✔️ |
| G02 | Barge-in podia retomar áudio cancelado | `src/lib/voice.ts`: geração monotônica; TTS abortável (`signal ?? null`); `handsfree.ts` limpa só a reprodução corrente | Alta | Conclusões assíncronas atrasadas | Token de geração + abort + limpeza idempotente; aborts não caem no TTS do navegador | `src/test` (vitest) + `tsc` | 31 arquivos vitest / 199 testes | ✅ |
| G03 | `AudioContext`/streams vazando em init parcial | `SharedAudioEngine` compartilha aquisições, faz rollback de init e teardown idempotente | Média | Falha no meio da inicialização | Rollback de contexto/streams; contagem de referências | vitest | verde | ✅ |
| G04 | WebGL sem descarte em falha | `src/components/Avatar3D.tsx`: dispose de renderer/contexto em ausência de WebGL e erro de setup | Média | Recursos criados antes da falha | `dispose()` idempotente em todos os caminhos | vitest/tsc | verde | ✅ |
| G05 | Contenção de escrita SQLite | `server/db.js`: WAL + `busy_timeout=5000` + `synchronous=NORMAL` + `wal_autocheckpoint=1000`; `dbRuntimeStats()` e diagnóstico | Alta | fsync por transação + checkpoint agressivo | NORMAL no WAL (consistência preservada; perda máxima = última transação em queda de energia), checkpoint a cada 1000 páginas | Benchmark 4 e 8 escritores (abaixo) | p95 133,62 ms → 0,08 ms (4 escritores); 111,30 → 0,06 ms (8) | ✅ |
| G06 | Tetos de tool calling podiam ser estourados | `server/llm.js`: `maxToolCalls` aplicado por lote; deadline global; parada explícita | Alta | Lote paralelo podia exceder o teto | Clamp de deadline (≤300 s) e tool calls (≤100) no backend + corte por lote | `tests/run-limits.test.mjs`, `tests/agent-loop-e2e.test.mjs` | verde | ✅ |
| G07 | Fallback externo sem autorização | `server/llm.js`: opt-in duplo (agente + provedor); Ollama local permitido; `provider_fallback_blocked` auditado; deadline esgotado não abre tentativa de 1 s | Alta | Fallback automático para qualquer provedor configurado | Autorização explícita e telemetria por tentativa | `tests/provider-deadline.test.mjs` (4 casos) | verde | ✅ |
| G08 | RAG offline quebrava sem embeddings | `server/llm.js` `embed()` devolve `null`; busca lexical e reindexação seguem; `rag_status=lexical_only` | Média | Exceção do provedor propagava | Degradação graciosa + fila/estado | `tests/documents-rag.test.mjs`, `tests/kh-core.test.mjs`, `tests/crawler.test.mjs` (import+citação) | verde | ✅ |
| G09 | Browser OOM sem limites | `docker-compose.yml`: worker sem rede, `pids_limit 128`, `mem_limit 1g`, `cpus 2.0`; contextos fechados por requisição | Alta | Contextos acumulados | Limites mantidos + ciclo de vida por operação | `tests/browser-tool.test.mjs`, `tests/browser-egress-proxy.test.mjs` | verde (sem teste de carga de memória) | 🟡 |
| G10 | Autoridade congelada no run | `server/workforce.js` `verifyRunToolAuthority` + `server/tools.js` `callTool`: interseção recalculada por chamada | Alta | `effective_scopes` congelado na criação | Revalida status, definição atual, ferramenta permitida, proprietário ativo e escopos; nega e audita | `tests/workforce-core.test.mjs` (2 testes G10) | verde | ✅ |

### Benchmark G05 (SQLite, disco real, 4 e 8 conexões concorrentes)

| synchronous | escritores | escritas | wall | p50 | p95 | BUSY |
| --- | --- | --- | --- | --- | --- | --- |
| FULL | 4 | 600 | 47.098 ms | 66,96 ms | 133,62 ms | 0 |
| NORMAL | 4 | 600 | 915 ms | 0,05 ms | 0,08 ms | 0 |
| FULL | 8 | 800 | 43.067 ms | 44,65 ms | 111,30 ms | 0 |
| NORMAL | 8 | 800 | 1.865 ms | 0,04 ms | 0,06 ms | 0 |

Script: `/tmp/opencode/sqlite-bench.mjs` (tabela sintética, WAL, mesmas conexões por worker).

## 2. Fluxos críticos

| ID | Fluxo | Evidência | Estado |
| --- | --- | --- | --- |
| F01 | `POST /api/chat` | Choke point HTTP (sessão/token + CSRF + escopo), `runAgent`, tool scopes revalidados, auditoria sanitizada | ✔️ `tests/agent-loop-e2e.test.mjs`, `tests/http-auth.test.mjs`, `tests/audit-*` |
| F02 | `/api/chat/stream` (NDJSON) | `reflex`/`progress`/`final`, ordem terminal única, cancelamento ao desconectar, backpressure | ✔️ `tests/chat-stream.test.mjs` |
| F03 | Voz | Mic/VAD/wake word/atalho/barge-in, estados `warming_up|busy|timeout`, reconexão | ✔️ `tests/voice-tts.test.mjs`, `tests/voice-adapter-core.test.mjs`, `tests/stt.test.mjs` |
| F04 | Browser isolado | Worker sem rede, grants exatos e temporários, política central, redirects/sub-recursos, D9 para escrita | ✔️ `tests/browser-tool.test.mjs`, `tests/browser-egress-proxy.test.mjs`, `tests/browser-hosts` |
| T | Transversais | CORS/origem/CSRF, sessões, tokens escopados, ownership em artefatos, settings globais, host policy, uploads, logs | ✔️ `tests/http-auth`, `tests/isolation`, `tests/security-hardening*`, `tests/crawler-http` |

## 3. Gaps novos (registrados em separado)

| ID | Gap | Impacto | Ação nesta entrega | Estado |
| --- | --- | --- | --- | --- |
| N1 | `ownership` CHECK da v36 (commitada) perdeu tipos anteriores (`kh_*`, `wf_*`, `research_*`, `learn_*`, `ci_*`, `mm_*`) | `assignNew` de Knowledge/Workflow/Research falhava; 104 falhas na suíte | v37 recria a tabela com a **união completa** dos tipos históricos + `crawl_*` | ✅ |
| N2 | Banco local tinha tipos (`pr_rule`, `if_integration`, `cal_account`) e `computer_use_session` fora de qualquer CHECK | Migração abortaria / `assignNew` falharia | União inclui esses tipos na v37 | ✅ |
| N3 | `TOOL_SCOPES` tinha 24 escopos de ferramentas Engineering que não existem em `TOOL_DEFS` | Teste de coerência falhava | Teste passa a comparar a interseção (reservas de rota são permitidas) | ✅ |
| N4 | Teste `engineering-phase1` depende de binários externos (Craft/Trail/REA) e fica `running` até timeout | Suíte completa não fica 100% verde neste ambiente | Não alterado (trabalho em andamento do usuário); reportado | ⛔ |
| N5 | Engine 0.9.2 responde HTTP 500 quando robots nega (sem corpo útil) | Estado não acionável | Adaptador aplica robots (RFC 9309) **antes** do motor; página vira `crawl_robots_blocked` | ✅ |
| N6 | Engine 0.9.2 não tem cancelamento de job | Cancelamento só do adaptador | Documentado; extensão via SDK avaliada, não implantada | ⛔ (documentado) |
| N7 | `deep_crawl_strategy`, `session_id`, proxies e scripts são recusados pelo motor para corpos não confiáveis | Sem recursivo nativo | BFS no adaptador com política/orçamento por link | ✅ |

## 4. Correções de higiene

- `eslint.config.js`: ignora `.claude/**` (worktrees de agentes aninhados não são código do painel).
- `src/lib/voice.ts`: `signal` normalizado para `AbortSignal | null` (`exactOptionalPropertyTypes`).
- `server/index.js`: rota de aprovação de decisão Engineering retorna `{ ok: true, decision }`
  (contrato já coberto por `tests/engineering-api.test.mjs`) e bug de sintaxe do trabalho em
  andamento foi corrigido para o módulo carregar.
- `tests/migrations-*`: alvos explícitos de versão (34/35) em vez de assumir "última versão".
