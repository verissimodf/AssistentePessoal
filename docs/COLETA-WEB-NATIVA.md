# Coleta web nativa (Crawl4AI)

Status: **implementado e validado E2E** no motor local `crawl4ai-egress:failclosed-69e8afb`
(versão 0.9.2). A capacidade é **fail-closed**: sem motor interno autenticado, versão pinada e
declaração de egresso _fail-closed_, a coleta fica indisponível — nunca cai para um caminho
alternativo sem política.

---

## 1. O que é

O Jarvis controla o Crawl4AI a partir dos seus pontos de entrada normais (HTTP, ferramentas do
agente e Workforce). O motor é um detalhe interno: o chamador nunca envia scripts, hooks, proxies,
cookies, sessões, perfis ou configuração crua — só URL, modo e orçamentos.

```
UI / chat / especialista
        │  (escopo web | documents:write p/ importar)
        ▼
server/index.js  ── rotas /api/crawl/*  (choke point: sessão/token + CSRF + escopo + ownership)
        ▼
server/crawler.js ── contrato fechado, política de rede, robots, orçamentos, BFS, persistência
        ▼  HTTP interno + Bearer (config global do operador)
Crawl4AI 0.9.2 (egress broker fail-closed, sem portas publicadas)
```

## 2. Contrato de entrada (fechado)

Campos aceitos, e **somente** eles (campo desconhecido é recusado, não ignorado):

| Campo              | Tipo     | Padrão | Limite server-side                    |
| ------------------ | -------- | ------ | ------------------------------------- |
| `url`              | string   | —      | http(s) público, ≤ 2048, sem credenciais na query |
| `mode`             | enum     | single | `single` \| `recursive` \| `sitemap`  |
| `max_pages`        | int      | 1/5/20 | ≤ 50 (single fica sempre 1)           |
| `max_depth`        | int      | 0/1    | ≤ 5, só em `recursive`                |
| `max_bytes`        | int      | 5 MB   | 100 KB – 25 MB                        |
| `max_duration_ms`  | int      | 120 s  | 5 s – 300 s                           |
| `max_artifacts`    | int      | 10     | 1 – 20                                |
| `same_origin`      | bool     | true   | —                                     |
| `path_prefix`      | string   | —      | começa com `/`, ≤ 200, sem `..`/query |
| `label`            | string   | —      | ≤ 80, sem caracteres de controle      |
| `idempotency_key`  | string   | —      | ≤ 200, `[\\w.:@-]`                    |

Recusas explícitas:

- `file:`, IP privado/loopback/link-local/metadata, userinfo na URL e **query com chave
  sensível** (`token`, `api_key`, `code`, `session`, `sig`…) → `crawl_invalid_request`;
- orçamento acima do teto → `crawl_budget_exceeded` (nunca arredonda em silêncio);
- `script`, `hooks`, `proxy`, `session_id`, `crawler_config`, `deep_crawl_strategy` → campo
  desconhecido.

## 3. Política de rede

1. Validação estática da URL (esquema, porta 80/443, sem credenciais) **e** resolução DNS com
   recusa de qualquer endereço não global (inclui NAT64/6to4/IPv4-mapeado).
2. Revalidação em **cada** redirect final informado pelo motor.
3. Revalidação de **cada** link enfileirado (BFS) e do **sitemap** (busca feita pelo adaptador via
   `safeFetch`, com a mesma política).
4. `robots.txt` é aplicado **pelo adaptador antes do motor** (RFC 9309: `*`/`crawl4ai`, regra mais
   específica vence, empate → Allow, 401/403 = bloqueado) e o motor também roda
   `check_robots_txt`.
5. O motor continua interno, autenticado e sem portas publicadas; o egresso efetivo é o broker
   fail-closed da imagem. Sem essa garantia (`egressPolicy == "failclosed"`), a capacidade fica
   indisponível.

## 4. Conteúdo não confiável

- HTML/Markdown passam por `sanitizeCollectedText`: remove `<script>`, `<style>`, iframe/object/
  embed/form/inputs, handlers `on*`, `javascript:` e `data:text/html`, além de caracteres de
  controle; trunca no orçamento.
- Toda saída para o modelo é delimitada por
  `--- INÍCIO DADO NÃO CONFIÁVEL DE WEB ---` … `--- FIM ---`.
- Artefatos ficam em `data/crawl/<runId>/` com modo `0600` e diretório `0700`, hash SHA-256
  verificado na leitura; caminho é reconstruído e comparado (nunca confiado do banco).
- Logs/auditoria não guardam conteúdo, cookies, tokens nem URL com query sensível.

## 5. Persistência e estados (schema v37)

| Tabela            | Conteúdo                                                        |
| ----------------- | --------------------------------------------------------------- |
| `crawl_runs`      | pedido normalizado, orçamento, status/fase, lease, contadores    |
| `crawl_pages`     | uma linha por URL tentada (status, http, título, hash, trecho)   |
| `crawl_artifacts` | índice e Markdown por página (hash, tamanho, caminho, status)    |
| `crawl_events`    | trilha ordenada e limitada (500 eventos por execução)            |

Toda execução/artefato tem linha em `ownership` (`crawl_run`, `crawl_artifact`); nenhuma rota,
ferramenta ou leitura de artefato ignora o proprietário.

Estados: `queued → running → completed | partial | failed | cancelled`. `partial` significa que
havia páginas concluídas quando um orçamento acabou (`crawl_budget_pages|bytes|time`) ou quando
uma página falhou (`crawl_partial_failures`). Reinício marca execuções órfãs como `partial`/
`failed` com `crawl_interrupted` (nunca reexecuta efeito externo). Cancelamento é do adaptador
(aborta a requisição, limpa a fronteira e grava `crawl_cancelled`); a engine 0.9.2 não expõe
cancelamento de job.

## 6. API e ferramentas

| Rota                                    | Acesso            |
| --------------------------------------- | ----------------- |
| `GET /api/crawl/status`                 | `web`             |
| `POST /api/crawl/runs`                  | `web`             |
| `GET /api/crawl/runs`                   | `web`             |
| `GET /api/crawl/runs/:id`               | `web`             |
| `GET /api/crawl/runs/:id/pages`         | `web`             |
| `GET /api/crawl/runs/:id/artifacts`     | `web`             |
| `GET /api/crawl/artifacts/:id`          | `web`             |
| `POST /api/crawl/runs/:id/cancel`       | `web`             |
| `POST /api/crawl/runs/:id/reconcile`    | `web`             |
| `POST /api/crawl/runs/:id/import`       | `documents:write` |
| `POST /api/crawl/cleanup`               | `session` (admin) |

Ferramentas: `crawl_web`, `crawl_status`, `crawl_results`, `crawl_cancel` (escopo `web`) e
`crawl_import` (`documents:write`). A ferramenta legada `crawl_page` continua existindo para
compatibilidade e aponta para o mesmo motor interno.

## 7. Especialista de scraping (Workforce)

Template versionado `web-scraping` (v1), criado pelo fluxo normal de Workforce. Ferramentas:
`crawl_web`, `crawl_status`, `crawl_results`, `crawl_cancel`, `document_search`, `load_skill`.
Escopos: `web`, `documents:read`, `skills:read` (sem `documents:write`, logo sem importação).

Cada chamada de ferramenta de um run revalida no backend, em tempo de execução:

```
escopos congelados do run ∩ escopos atuais do definition ∩ ferramenta permitida agora
```

mais: status do run (`running`), definição habilitada, proprietário ativo e política corrente. Um
escopo removido, uma ferramenta retirada, a desabilitação do especialista ou o cancelamento valem
**na hora** — não no próximo run. Toda recusa é auditada com motivo sanitizado.

## 8. Configuração do operador

Somente administrador verificado, em **Configurações → global** (`integrations.crawl4ai`):

```json
{
  "enabled": true,
  "command": "http://crawl4ai:11235",
  "apiKey": "<token do motor>",
  "engineVersion": "0.9.2",
  "egressPolicy": "failclosed",
  "engineImage": "crawl4ai-egress:failclosed-69e8afb"
}
```

Observações:

- Use o **DNS de serviço** (`http://crawl4ai:11235`) dentro do Compose; IP privado literal é
  recusado pela validação de settings em container (e aceito apenas como host literal interno
  quando a execução é nativa).
- `apiKey` é segredo cifrado em repouso; a UI mostra apenas `hasKey`.
- `engineVersion` é pinada: health com versão diferente → `crawl_version_mismatch` (503).
- `egressPolicy` vazio → `crawl_unavailable` (`egress_guarantee_missing`).

## 9. Operação

**Habilitar**: configurar o bloco acima e conferir `GET /api/crawl/status` → `available: true`.

**Desabilitar sem perder dados**: `integrations.crawl4ai.enabled = false`. As rotas continuam
legíveis (histórico/artefatos), mas novas execuções retornam `crawl_unavailable` (503). Nenhuma
migração é revertida.

**Retenção**: `cleanupCrawls` roda diariamente e no boot; remove execuções terminais com mais de
30 dias e mantém as 50 mais recentes por proprietário (páginas, eventos, artefatos, arquivos e
linhas de ownership saem junto). `POST /api/crawl/cleanup` permite ajuste pontual.

**Reconciliação**: `POST /api/crawl/runs/:id/reconcile` revalida hash/tamanho dos artefatos,
marca `missing` o que sumiu e recalcula contadores — nunca reescreve conteúdo.

**Rollback**: desabilitar a integração e restaurar o backup verificado da migração
(`data/backups/jarvis-<timestamp>-v36.db`). As tabelas `crawl_*` são aditivas; removê-las exige
`DROP` explícito e apaga histórico. A chave mestra (`data/master.key`) não muda.

## 10. Paridade da engine instalada (0.9.2)

| Capacidade upstream                    | Interface nativa                                  | Estado |
| -------------------------------------- | ------------------------------------------------- | ------ |
| `/crawl` página única                  | `crawl_web` modo `single`                         | ✅ E2E |
| Renderização dinâmica (browser)        | mesma rota (engine renderiza)                     | ✅ E2E |
| Lote (`urls[]`)                        | não exposto (uma página por chamada, por política) | ⛔ fechado por design |
| Deep crawl / estratégias               | BFS no adaptador (profundidade, mesma origem)     | ✅ E2E |
| Sitemap                                | `mode: sitemap` com `safeFetch` + política        | ✅ unitário/E2E parcial |
| Markdown/HTML/metadata/links           | artefatos + páginas                               | ✅ E2E |
| Extração declarativa CSS/XPath         | não exposta (schema fechado)                      | ⛔ fechado por design |
| Cache                                  | forçado `BYPASS` (isolamento entre donos)         | ✅ |
| Cancelamento                           | adaptador (abort + fronteira + estado)            | ✅ E2E (engine-side limitado) |
| Captura/PDF                            | desabilitados no adaptador                        | ⛔ fechado por design |
| Sessões/perfis/proxies/scripts/hooks   | recusados no contrato                             | ⛔ fechado por design |
| Job API (`/crawl/job`)                 | não usada (sem cancelamento; ownership próprio)   | ⛔ não adotada |

## 11. Limitações conhecidas

- Cancelamento não interrompe um job já aceito pela engine; a página em curso pode concluir no
  motor, mas o resultado é descartado pelo adaptador.
- A engine retorna HTTP 500 quando o robots.txt nega a coleta; o adaptador aplica robots antes,
  então o caso normal vira `crawl_robots_blocked` sem acionar o motor.
- Sem verificação de egresso do broker em runtime, a coleta fica indisponível por definição.
- Extração estruturada por LLM, capturas e PDF não são expostas nesta versão.

## 12. Validação

- `tests/crawler.test.mjs` — contrato, política (SSRF/redirect/DNS/robots), orçamentos,
  idempotência, isolamento, cancelamento, recuperação, artefatos, limpeza e importação.
- `tests/crawler-http.test.mjs` — CSRF, escopos, ownership em rotas/artefatos e importação.
- `tests/crawler-migration.test.mjs` — v37 aditiva, backup verificado, rollback e preservação de
  ownership.
- E2E real (`/tmp/opencode/e2e-crawl.mjs`, executado no host): 26/26 verificações, incluindo
  página estática, renderização dinâmica, recursivo com orçamento, cancelamento, robots,
  importação/citação, saturação e o especialista usando a engine registrada.
