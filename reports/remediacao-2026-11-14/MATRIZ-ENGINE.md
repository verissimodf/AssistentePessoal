# Matriz de paridade — Crawl4AI instalado (0.9.2)

Imagem: `crawl4ai-egress:failclosed-69e8afb`
ID: `sha256:c14fcdccd64d2ce35b408f4eb83a812d2605ba3ee29ccfc5055c2bf277bc0981`
Criada: 2026-10-24 · Contêiner: `crawl4ai` · Rede: `CNC_APP_PROD_01` (192.168.2.19) · sem portas
publicadas · rootfs **read-only** · `pids_limit=512` · `mem_limit=4 GiB` · sem mounts

Patches verificados no contêiner: `egress_broker.failclosed.patch` e
`server.permanent-browser.patch` (TLS obrigatório, proxies/args de proxy removidos, pinning ou
`EgressNotReady`; resolução recusa qualquer IP não global, incluindo NAT64/6to4/v4-mapeado;
`/crawl` carrega config do corpo como `Provenance.UNTRUSTED`).

| # | Capacidade | Interface upstream | Interface nativa | Permissão | Limites | Entrada/saída | Teste real | Estado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Página individual | `POST /crawl` | `crawl_web`/`POST /api/crawl/runs` modo `single` | `web` | 1 página, timeout ≤60 s, bytes ≤25 MB | URL → página + Markdown + links | ✅ E2E `example.com` | Completa |
| 2 | Lote (`urls[]`) | `POST /crawl` | — | — | — | — | — | ⛔ fechado por design (uma página por chamada; BFS controla o conjunto) |
| 3 | Renderização dinâmica | browser interno | mesma rota | `web` | page_timeout | URL → DOM/Markdown renderizado | ✅ E2E `quotes.toscrape.com/js` | Completa |
| 4 | Progresso/resultados parciais | `POST /crawl/stream`, job | estado `partial` + `crawl_events` + `GET /runs/:id/pages` | `web` | 500 eventos/run | progresso por página | ✅ E2E parcial (orçamento) | Parcial (não há SSE por página; polling) |
| 5 | Crawl recursivo | `deep_crawl_strategy` | BFS no adaptador | `web` | `max_pages` ≤50, `max_depth` ≤5, mesma origem, prefixo | semente → páginas descobertas | ✅ E2E `books.toscrape.com` | Completa (orquestrada no adaptador) |
| 6 | Sitemap | `/sitemap.xml` do alvo | modo `sitemap` | `web` | URLs ≤ `max_pages`, só origem/prefixo | sitemap → fila | ✅ unitário (fetch injetado) | Completa (E2E real pendente de alvo estável) |
| 7 | HTML tratado | `html`, `cleaned_html` | artefato Markdown + trecho | `web` | 400 KB/página | HTML → texto sanitizado | ✅ E2E | Completa (HTML cru não é exposto) |
| 8 | Markdown filtrado | `markdown.fit_markdown`/`raw_markdown` | `crawl_results`/artefato | `web` | orçamento de bytes | Markdown | ✅ E2E | Completa |
| 9 | Metadados/links | `metadata`, `links` | página (`title`, `links[]`) | `web` | 200 links/página | — | ✅ E2E | Completa |
| 10 | Extração CSS/XPath | `JsonCssExtractionStrategy` etc. | — | — | — | — | — | ⛔ fechado por design (schema do agente não inclui extração) |
| 11 | Extração por LLM | `LLMExtractionStrategy`, `LLMContentFilter` | — | — | — | — | — | ⛔ não exposta (política local-first; sem autorização de processamento externo) |
| 12 | Chunking/filtros | `chunking_strategy`, content filter | — | — | — | — | — | ⛔ fechado por design |
| 13 | Cache | `cache_mode` | forçado `BYPASS` | — | — | — | ✅ E2E (corpo enviado) | Completa (isolamento entre donos) |
| 14 | Deduplicação | — | hash canônico por run + `UNIQUE(run_id,url_hash)` | — | — | — | ✅ unitário | Completa |
| 15 | Retomada/reinício | — | `recoverCrawls` (lease + `crawl_interrupted`) | — | 15 min de carência | — | ✅ unitário | Completa |
| 16 | Cancelamento | — (sem endpoint de job) | `crawl_cancel` (abort + fronteira + estado) | `web` | — | — | ✅ E2E | Parcial (engine pode concluir a página em curso) |
| 17 | Rate limit/concorrência | `WorkQueue` do motor | 2 ativos/proprietário, 6 globais, lease | `web` | — | — | ✅ E2E (`crawl_busy`) | Completa (adaptador + motor) |
| 18 | Backpressure | filas do motor | sequencial por run; fila limitada | — | — | — | ✅ E2E saturação | Completa |
| 19 | Sessões/contextos | `session_id` | — | — | — | — | — | ⛔ fechado por design (contextos são por requisição) |
| 20 | Capturas/PDF | `screenshot`, `pdf` | — | — | — | — | — | ⛔ fechado por design (artefatos limitados a Markdown/índice) |
| 21 | Artefatos | `artifacts/{id}` | `GET /api/crawl/artifacts/:id` | `web` + ownership | ≤20/run, 0600, hash verificado | — | ✅ E2E | Completa |
| 22 | Importação/RAG | — | `crawl_import` → documento com proveniência | `documents:write` | ≤50 páginas | — | ✅ E2E (documento + citação) | Completa |
| 23 | Admin/SDK | endpoints administrativos, SDK | — | — | — | — | — | ⛔ não expostos (extensão via SDK avaliada, não implantada) |
| 24 | robots.txt | `check_robots_txt` | dupla checagem (adaptador + motor) | — | cache 10 min | — | ✅ E2E (Google bloqueado) | Completa |

## Estados nativos

`queued → running → completed | partial | failed | cancelled`

- `partial`: orçamento esgotado com páginas concluídas, ou falha de página isolada;
- `failed`: nenhuma página concluída, sitemap vazio, engine inacessível, versão divergente;
- `cancelled`: pedido do usuário (`crawl_cancelled`);
- reinício: `crawl_interrupted` (nunca reexecuta);
- indisponível: `crawl_unavailable` quando falta motor/token/versão/egress fail-closed.
