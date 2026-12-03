# 🏛️ Arquitetura do Sistema e Fluxo de Dados

Documento atualizado para a linha **v1.15+ / Modernização Kayla** (runtime **Node 26**, esquema SQLite **v44** — inclui Cockpit HUD 3-painéis com streaming delta, Knowledge Graph & Matriz de Relacionamentos v43, persistência SQLite de jobs de Estúdio v44 e roteadores modulares `server/routes/*.js` + `src/lib/bridge/*.ts`). Descreve a topologia real, os componentes e os limites de confiança. Para configuração, ver `docs/CONFIGURACAO.md`.

---

## 1. Topologia de produção

```text
Internet
  └─ Cloudflare (TLS 1.2/1.3, HSTS, WAF)
       └─ cloudflared (túnel no host, systemd)
            └─ nginx-app :80  (rede Docker CNC_APP_PROD_01)
                 ├─ /api/  -> assistente-pessoal:7777
                 └─ /      -> assistente-pessoal:8090
                      └─ volume persistente -> /app/data
```

- **Um container de aplicação** (`assistente-pessoal`) serve API e painel; não há `ports:` no
  host. A exposição pública é responsabilidade do Nginx + Cloudflare.
- O container roda como **UID/GID 1000**, com `no-new-privileges` e `cap_drop: ALL`; o IP é fixo
  na rede Docker privada (`<ip-interno>` nesta instalação).
- O volume `/opt/laytech-ai/AssistentePessoal/data` contém `jarvis.db` (+ WAL/SHM),
  `master.key` (600), `voices/`, `backups/`, documentos e o store do Gigabrain.
- O hub de skills fica em `$HOME/.agent-skills` **dentro do container** e é sincronizado no boot
  a partir de `skills/vendor/` (imagem). Não é um volume persistente.

### Desenvolvimento local

```text
Navegador -> Vite (8080) -> API Node (127.0.0.1:7777) -> SQLite em ./data
                              └─ ponte de voz (7778) -> xtts-service (opcional)
```

O painel e a API são processos separados no modo local; em produção o entrypoint sobe API, ponte
de voz e painel no mesmo container e encerra o conjunto se um componente morrer.

---

## 2. Componentes

| Camada              | Módulo                                                                                                                                         | Responsabilidade                                                                                                             |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| HTTP/API            | `server/index.js`                                                                                                                              | rotas, autenticação, CSRF, escopos, CORS/Origin, erros                                                                       |
| Auth                | `server/auth.js`                                                                                                                               | sessões, tokens de serviço, escopos, `isVerifiedAdmin`                                                                       |
| Banco               | `server/db.js`, `server/migrations.js`                                                                                                         | SQLite WAL, migrações versionadas, backup verificado                                                                         |
| Settings            | `server/settings.js`                                                                                                                           | configuração pessoal/global, AES-256-GCM, proveniência                                                                       |
| Ownership           | `server/ownership.js`                                                                                                                          | isolamento por administrador e transferência explícita                                                                       |
| LLM/router          | `server/llm.js`                                                                                                                                | providers, fallback, timeouts, telemetria, testes de provider                                                                |
| Reflex              | `server/reflex.js`                                                                                                                             | classificador advisory pré-resposta (opt-in); registra rota/confiança/latência em `meta.reflex` — nunca gatilha nem autoriza |
| Agentes/ferramentas | `server/tools.js`, `server/bots.js`                                                                                                            | tool calling, autonomia, aprovações, auditoria                                                                               |
| Coleta web          | `server/crawler.js`                                                                                                                            | Crawl4AI interno, contrato fechado, política de rede, orçamentos, artefatos por proprietário                                 |
| Workforce           | `server/workforce.js`                                                                                                                          | especialistas persistentes (v20), runs duráveis, orçamento hierárquico, delegação, reconciliação de `unknown`                |
| Fila de scheduler   | `server/jobs.js`                                                                                                                               | jobs SQLite idempotentes, payload cifrado, leases e recovery sem replay cego                                                 |
| Retenção de memória | `server/memory-retention.js`                                                                                                                   | política opt-in por admin, quarentena, restore e purga limitada                                                              |
| OAuth de e-mail     | `server/oauth.js`                                                                                                                              | Gmail/Graph, Authorization Code + PKCE, refresh token cifrado e envio opcional                                               |
| STT local           | `server/stt.js`, `Dockerfile.stt`                                                                                                              | validação de upload e adaptador privado whisper.cpp CPU                                                                      |
| Browser isolado     | `server/browser.js`, `server/browser-egress-policy.js`, `scripts/browser-worker.mjs`, `scripts/browser-egress-proxy.mjs`, `Dockerfile.browser` | Playwright por UDS privado, worker sem rede e broker egress com grants de host exato e DNS pinado                            |
| Host                | `server/hostpolicy.js`                                                                                                                         | allowlist/negação de comandos e ações no host                                                                                |
| Skills              | `server/skills.js`, `scripts/setup-global-skills.mjs`                                                                                          | catálogo, carregamento sob demanda, checksums, confinamento                                                                  |
| Integrações HTTP    | `server/http-integration.js`                                                                                                                   | allowlist de integração, timeout, limite de prompt/resposta                                                                  |
| Comunicações        | `server/comms.js`, `server/mail-service.js`                                                                                                    | Telegram/WhatsApp/Signal, IMAP/SMTP, calendário                                                                              |
| AgentMail           | `server/agentmail.js`                                                                                                                          | webhook Svix, leitura sob demanda, envio D9 e ownership explícito da inbox                                                   |
| RAG                 | `server/documents.js`                                                                                                                          | ingestão, chunks, embeddings, busca híbrida                                                                                  |
| Voz                 | `scripts/voice-adapter.mjs`, `scripts/voice-adapter-core.mjs`, `server/voice.js`, `src/lib/voice.ts`                                           | TTS XTTS local com voz pré-cadastrada ou clone local; escolha entre reconhecimento do navegador ou STT local                 |
| Painel              | `src/` (React/TanStack/Vite/Nitro)                                                                                                             | UI, bridge HTTP, estados de saúde/diagnóstico                                                                                |

---

## 3. Fluxo de uma mensagem

1. O painel envia `POST /api/chat` com cookie de sessão e `X-Jarvis-CSRF`.
2. O servidor valida origem, sessão, CSRF e escopo; resolve o agente e o provedor.
3. O router monta o contexto (instruções, memória/RAG, histórico compactado) e chama o provedor
   com timeout e fallback para o próximo provider elegível.
4. Se o modelo pedir uma ferramenta, `callTool` revalida o escopo **no momento da execução**;
   ações de host entram na fila de aprovação quando a autonomia exige.
5. A resposta é persistida na conversa; a auditoria registra metadados (nunca prompt/conteúdo).
6. TTS (quando habilitado) passa pela ponte local; a ponte valida tamanho/voz, chama `/voice/speak`
   ou `/voice/clone` no `xtts-service` e devolve WAV sem expor mensagens internas. O painel reproduz.

### Fluxo do chat em streaming (1.10.0)

- `POST /api/chat/stream` (NDJSON, `application/x-ndjson`) emite `reflex` (rota classificada,
  apenas quando o JEV Reflex está habilitado), `progress` (etapas e ferramenta em execução) e
  `final` (a troca completa persistida). Validação de sessão/CSRF/escopo idêntica ao `/api/chat`,
  que permanece intocado como fallback do cliente.
- Cada chamada a `document_search` registra em `meta.citations` um snapshot da fonte no instante da
  resposta (documento, chunk, modo e score) — a referência sobrevive a edição/exclusão posterior
  do documento. O painel exibe em bloco "Fontes".
- O JEV Reflex é advisory: opt-in por administrador, em falha do roteador o chat segue normal com
  fonte "fallback" identificada; canais externos (Telegram/bots) não passam pelo Reflex.

### Fluxo de e-mail AgentMail

1. O webhook público valida a assinatura Svix sobre o corpo bruto, deduplica pelo id do provider e
   persiste apenas metadados do evento; o corpo do e-mail não é armazenado localmente.
2. O acesso a mensagens consulta a inbox configurada no provider sob o escopo `comms:read`.
3. Antes de expor eventos/mensagens ou permitir envio, Jarvis exige ownership da inbox na tabela
   `ownership`, reivindicado explicitamente por uma sessão administrativa. Inboxes legadas nunca
   recebem owner durante boot/migração.
4. Envio iniciado por agente passa por aprovação D9 e revalida configuração, owner e impressão
   digital do conteúdo no momento da execução.

O MCP hospedado de AgentMail é externo a esse fluxo: ele não passa pelo `callTool`, ownership,
aprovação D9 ou auditoria do Jarvis. Para manter as garantias deste sistema, use as ferramentas
AgentMail server-side do Jarvis; trate clientes MCP diretos como integrações independentes.

Falhas de provider são tipadas e não vazam payload/chave nos logs. O fallback local (Ollama) é o
caminho seguro quando um gateway externo está indisponível.

---

## 4. Skills: descoberta e carregamento

- Catálogo em `JARVIS_GLOBAL_SKILLS_DIR/catalog.json`; cada skill em
  `skills/<id>/SKILL.md` (referências em `skills/<id>/references/`).
- `GET /api/skills` lista/busca; `GET /api/skills/:id` carrega; as ferramentas `load_skill`
  (chat/MCP) fazem o mesmo sob o escopo `skills:read`.
- O provisionamento é offline e falha fechado: valida `manifest.json` + `SHA256SUMS`, copia para
  staging, troca por `rename` e só então grava o catálogo. Skills de terceiros são preservadas.
- Conteúdo Markdown é **dado não confiável**: não é executado, não altera permissões e não entra
  no system prompt permanente. Caminhos são confinados por `realpath`; symlink para fora,
  travessia e arquivos > 2 MiB são recusados.
- Estado atual: **11 skills** (4 embutidas + 7 vendorizadas de `addyosmani/agent-skills@aeac41d4`).

---

## 5. Segurança e limites de confiança

| Limite                  | Controle                                                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Internet → edge         | TLS/HSTS/WAF Cloudflare; Nginx só na rede Docker                                                                                  |
| Cliente → API           | sessão `HttpOnly`/`SameSite=Strict`, CSRF, Origin allowlist                                                                       |
| API → recursos          | escopos de rota e de ferramenta reavaliados; `ownership` por admin                                                                |
| Agente → host           | `hostpolicy`, allowlist, aprovação humana, auditoria imutável                                                                     |
| Browser → Internet      | worker `network_mode:none`, broker dedicado, grant app-issued por host exato, IP DNS validado no dial, bloqueio de redes privadas |
| Skills/LLM → filesystem | confinamento de caminho, sem execução, limite de tamanho                                                                          |
| API → integrações       | URL da configuração (admin), Bearer do settings, timeout/limite                                                                   |
| Segredos                | AES-256-GCM em repouso; `master.key` 600; nunca em logs/relatórios                                                                |

Rotas públicas incluem `GET /api/health`, `POST /api/auth/setup`, `POST /api/auth/login`, o callback
`GET /api/oauth/callback` (state opaco, one-use, PKCE e erro redirecionado sem detalhe) e o webhook
`POST /api/integrations/agentmail/webhook` (assinatura Svix). Tudo o mais exige sessão/token e
escopo. O CSRF é obrigatório em toda mutação com cookie.

---

## 6. Dados e migrações

- SQLite nativo (`node:sqlite`) em WAL, `busy_timeout=5000`, transações `BEGIN IMMEDIATE`.
- `PRAGMA user_version` é a versão do schema; a evolução Fase 1 (branch
  `evolution/phase-1-agent-workforce-20261030`) adiciona a migração **20** — tabelas
  `agent_definitions`/`agent_runs` da Workforce, com ownership estendido. Em `main`, a release
  1.10.0 usa **19** (a 1.10.0 não teve migração — novos dados em `conversation_messages.meta`,
  JSON livre). As v16–v18 adicionam
  fila durável de scheduler, políticas de retenção e conexões OAuth com backup verificado e
  preservação das linhas anteriores. A v15 cria o ledger
  idempotente `bot_schedule_claims`; v14 adicionou `agentmail_inboxes` e ownership explícito.
- A v19 criptografa payloads de `fill` das aprovações Playwright em repouso. Ela exige a
  `master.key` existente, backup verificado, transação e preservação de estado/contagem; detalhes de
  restore estão em `RECUPERACAO.md`.
- Cada migração roda em transação, compara contagens/hashes das tabelas preservadas e exige backup
  verificado antes de alterar. Falha → rollback e erro explícito.
- `master.key` é obrigatória para decifrar settings; o backup precisa incluir banco **e** chave.

---

## 7. Observabilidade e operação

- `/api/health` (público) expõe `ok`, versão, commit/status, build time, modo, esquema efetivo e
  `setupRequired`.
- `/api/diagnostics` (sessão) inventaria providers, integrações, skills, contagens e integridade.
- O navegador fica desligado por padrão. Quando habilitado, a aplicação fala apenas com o worker
  pelo socket privado; grants temporários de hosts exatos são registrados pelo app no broker em socket
  de controle inacessível ao worker. O worker não participa da rede de produção, e só o broker tem
  uma rede de egress própria. Endpoint HTTP de worker legado é recusado.
- `/api/router/telemetry` (escopo `skills:read`) expõe chamadas, falhas, latência e fallbacks.
- A telemetria é agregada em memória do processo e reinicia com o serviço; retenção durável/configurável
  ainda não existe. O endpoint não guarda prompt nem chave.
- O scheduler limita a duas execuções simultâneas por admin, bloqueia concorrência duplicada por bot e
  persiste chaves diárias/intervalo/arquivo. Uma ocorrência interrompida no restart vira `interrupted`
  e não é repetida automaticamente, pois o efeito externo pode já ter ocorrido.
- `npm run eval:agents` roda seis grupos de cenários locais versionados sem rede/chaves; o CI executa
  a avaliação e valida identidade da imagem e smoke API/painel em container descartável.
- Docker healthcheck, logs do container, auditoria e `PRAGMA integrity_check` são as fontes
  disponíveis. Não há Prometheus/Grafana instalados; SLOs e alertas propostos estão em
  `docs/OPERACAO-SLO-E-INCIDENTES.md`.

---

## 8. Deploy e rollback

- Build multi-stage (`Dockerfile`), runtime `node:26.13.1-bookworm-slim`, `tini`, usuário 1000.
- Metadados de build vêm de `BUILD_VERSION`/`BUILD_COMMIT`/`BUILD_COMMIT_STATUS`/
  `SCHEMA_VERSION`; o processo não infere commit do branch.
- Compose ativo: `docker-compose.yml` (serviço `assistente`), imagem `assistente-pessoal:<sha>`.
- Rollback: `IMAGE_TAG=<tag-anterior> docker compose -f docker-compose.yml up -d --no-build`,
  mantendo banco + `master.key` compatíveis. Runbook: `docs/RUNBOOK-RELEASE-2026-10-18.md`.
- Atualização assistida por tag (`scripts/update-release.sh`, `npm run update:release`): exige
  serviço parado, faz backup tar verificado de `data/`, checkout de tag, testes em banco
  temporário e build idêntico ao Dockerfile, com instruções exatas de reversão. Nunca inicia o
  serviço.
