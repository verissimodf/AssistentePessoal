# Entrega — remediação G01–G10, Crawl4AI nativo e especialista de scraping

Data: 2026-11-14 · Branch `feature/jarvis-engenharia` · base `e3b86c9` (v1.12.0)
Schema: v36 → **v37** (aditivo) · Banco local: v36 (migração aplicada em cópias isoladas e E2E)

## 1. Resumo

- G01–G10: 8 corrigidos/verificados com teste, 1 parcial (G09, limites configurados sem teste de
  carga), 1 dependente de ambiente (nenhum).
- Crawl4AI integrado como capacidade nativa: contrato fechado, política de rede dupla
  (adaptador + motor), orçamentos server-side, persistência por proprietário, idempotência,
  leases, cancelamento, artefatos, reconciliação, limpeza e importação para o acervo.
- Especialista `web-scraping` registrado no Workforce com revalidação de autoridade **por chamada
  de ferramenta** (G10).
- E2E real no motor local: **26/26** verificações.
- Suíte: ver §4. Nenhum commit/push foi feito.

## 2. Arquivos alterados

Núcleo novo:

- `server/crawler.js` (novo, ~1.500 linhas) — adaptador tipado/versionado.
- `tests/crawler.test.mjs`, `tests/crawler-http.test.mjs`, `tests/crawler-migration.test.mjs`.
- `docs/COLETA-WEB-NATIVA.md`.

Alterados:

- `server/migrations.js` — v37 (`crawl_runs/pages/artifacts/events`) + união completa do CHECK de
  ownership.
- `server/ownership.js` — tipos `crawl_run`, `crawl_artifact`.
- `server/index.js` — rotas `/api/crawl/*`, recuperação no boot, limpeza diária; correção de
  sintaxe e `ok:true` na aprovação de decisão Engineering.
- `server/tools.js` — ferramentas `crawl_*`, revalidação G10 em `callTool`.
- `server/auth.js` — escopos de ferramenta `crawl_*`.
- `server/workforce.js` — `verifyRunToolAuthority`, template `web-scraping` v1.
- `server/settings.js` — defaults globais `integrations.crawl4ai`.
- `server/db.js` — pragmas WAL/NORMAL/checkpoint, `dbRuntimeStats`, razões de auditoria.
- `server/llm.js` — opt-in de fallback, clamps de orçamento, lote de ferramentas, `embed` gracioso.
- `server/diagnostics.js` — metadados das ferramentas de coleta + runtime do banco.
- `src/lib/voice.ts`, `src/lib/handsfree.ts`, `src/components/Avatar3D.tsx` — barge-in, ciclo de
  vida de áudio e WebGL.
- `src/lib/bridge.ts` — template com `instructions`.
- `eslint.config.js` — ignora `.claude/**`.
- `tests/workforce-core.test.mjs`, `tests/provider-deadline.test.mjs`, `tests/skills-hub.test.mjs`,
  `tests/kh-workforce.test.mjs`, `tests/diagnostics.test.mjs`, `tests/build-info` (contagem),
  `tests/engineering-migration.test.mjs`, `tests/migrations-{media,studio,studio-video}`.

Documentação: `docs/INDICE.md`, `reports/remediacao-2026-11-14/*`.

## 3. E2E real (motor local)

Comando: `node --no-warnings /tmp/opencode/e2e-crawl.mjs`
Ambiente: host, motor `http://192.168.2.19:11235` (Bearer do `.env` do Compose), dados em diretório
temporário.

| Verificação | Resultado |
| --- | --- |
| config + health + versão pinada | PASS |
| página estática (`example.com`) | PASS |
| renderização dinâmica (`quotes.toscrape.com/js`) | PASS |
| recursivo `books.toscrape.com` (3 páginas, profundidade 1, mesma origem) | PASS (`partial/crawl_budget_pages`) |
| cancelamento | PASS (`cancelled/crawl_cancelled`) |
| destino inexistente | PASS (`failed` + erro por página) |
| metadata `169.254.169.254` | PASS (recusado no contrato) |
| robots.txt (Google) | PASS (`crawl_robots_blocked`, sem acionar o motor) |
| importação + citação no acervo | PASS |
| reconciliação de artefatos | PASS (2/2 íntegros) |
| especialista Workforce via `callTool` | PASS (saída delimitada, engine registrada) |
| importação negada sem `documents:write` | PASS |
| saturação por proprietário | PASS (`crawl_busy`) |
| recuperação de boot | PASS |
| resumo sem HTML ativo | PASS |

## 4. Comandos e resultados

| Comando | Exit | Resultado |
| --- | --- | --- |
| `npx vitest run` | 0 | 31 arquivos / 199 testes |
| `npm run lint` | 0 | 0 erros |
| `npx tsc --noEmit` | 0 | 0 erros |
| `npm run build` | 0 | build concluído |
| `npm run eval:agents` | 0 | todos os cenários `passed` |
| `node --no-warnings --test tests/*.test.mjs` | 1 | 997/1000 (3 falhas no teste externo de REA) |
| E2E `/tmp/opencode/e2e-crawl.mjs` | 0 | 26/26 |
| Benchmark SQLite | 0 | p95 133,62 ms → 0,08 ms (4 escritores) |
| Restauração de backup | 0 | `integrity_check ok`, contagens iguais, conteúdo legível |

### 4.1 Suíte de servidor

Resultado final: **1000 casos, 997 aprovados, 3 falhas** — todas dentro de
um único conjunto:

```
COMMAND=node --no-warnings --test tests/engineering-phase1.test.mjs
EXIT_CODE=1
ERROR=3 subtests failed:
  approve REA analysis and verify evidence creation (investigação ficou 'running' até 240 s)
  evidence exists with valid SHA-256 and ownership (sem evidência)
  idempotent re-run does not duplicate evidence
```

O teste depende dos binários externos Craft/Trail/REA e pertence ao trabalho em andamento do
Engineering Lab (`tests/engineering-phase1.test.mjs`, não rastreado). Não foi alterado nesta
entrega; o restante da suíte (997 testes) passa, incluindo os 21 testes do crawler, 5 HTTP do
crawler, 2 de migração v37 e os testes de G10.

## 5. Segurança

- Varredura de padrões de segredo nos arquivos alterados/novos: nenhum achado
  (`sk-…`, `jst_…`, JWT, chave privada, `AKIA…`).
- Token do motor não aparece em respostas, logs, auditoria, testes ou documentação; E2E o lê do
  `.env` em runtime.
- Conteúdo coletado nunca entra em log/auditoria; URLs persistidas não têm userinfo nem query
  sensível (a query sensível é **recusada**, não apenas mascarada).
- Artefatos: caminho reconstruído + `0600` + hash verificado; leitura exige ownership do run.
- Cache do motor forçado a `BYPASS` (sem vazamento entre proprietários).

## 6. Bloqueios e pendências

| Item | Responsável | Pré-requisito | Verificação pendente |
| --- | --- | --- | --- |
| Cancelamento no lado da engine | operador (rebuild da imagem) | autorização para estender o worker com o SDK oficial | job cancelado no motor, não só no adaptador |
| Deep crawl nativo | operador (imagem) | extensão restrita que aceite a política para `Provenance.UNTRUSTED` | paridade BFS vs deep crawl |
| Sitemap E2E real | operador | alvo público estável com `sitemap.xml` | execução real do modo `sitemap` |
| Teste de carga do browser (G09) | operador | ambiente com carga controlada | memória/latência/OOM sob saturação |
| Migração do banco de produção | operador | janela de manutenção + backup verificado | `user_version=37` em produção |
| `engineering-phase1` | autor do trabalho em andamento | binários Craft/Trail/REA no PATH | suíte 100% verde |

## 7. Sequência de validação para o operador

1. `cp data/jarvis.db data/jarvis.db.pre-v37` (backup manual extra) e garantir `data/master.key`.
2. Subir a aplicação; conferir log `schema v36 → v37; backup verificado em …`.
3. `GET /api/health` → `schemaVersion: 37`.
4. Configurar `integrations.crawl4ai` (global) e conferir `GET /api/crawl/status` →
   `available: true`, `egressPolicy: "failclosed"`.
5. `POST /api/crawl/runs` com `{"url":"https://example.com"}`; acompanhar
   `GET /api/crawl/runs/:id` até `completed`; baixar artefato.
6. Criar o especialista a partir do template `web-scraping`, habilitar e executar pelo fluxo
   normal; confirmar que a saída vem delimitada e que `crawl_import` é negado sem
   `documents:write`.
7. Testar desabilitação (`enabled:false`): novas execuções devem retornar 503
   `crawl_unavailable`.
8. Rollback, se necessário: reativar o backup `.pre-v37`/backup verificado e desabilitar a
   integração; nenhuma migração é revertida em runtime.
