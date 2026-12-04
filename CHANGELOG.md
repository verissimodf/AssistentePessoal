# 📝 Changelog

Todas as mudanças notáveis neste projeto serão documentadas neste arquivo. O formato é baseado no [Keep a Changelog](https://keepachangelog.com) e este projeto adere ao [Semantic Versioning](https://semver.org).

## [1.16.0] — 2026-12-03

### Feature — Kayla Harness² Engine (Aprendizado Contínuo por Domínio + Cooperação JEV Reflex, Schema v45)

- **Migração SQLite v45 (`server/migrations.js`, `server/ownership.js`, `server/auth.js`)**: novas tabelas `harness_domains`, `harness_versions`, `harness_experiences` (+ índice FTS5 `harness_experiences_fts`) e `harness_proposals`, isoladas por `owner_admin_id` + tabela imutável `ownership` (`harness_domain`, `harness_proposal`), com escopos `harness:read` e `harness:write` e promoções/rollbacks protegidos por `session` (`isVerifiedAdmin()`).
- **Motor Harness² nativo em Node 26 (`server/harness.js`, `server/harness-reflector.js`)**: superfície editável estrita (`c1..c6`), proteção `EVIDENCE_BOUNDARY` contra prompt injection, orçamento `HarnessLedger` com prioridade para provedores de custo zero (**Ollama / FreeLLM**), **Experience Reflector (`k=0`)** pós-execução e **Propose–Probe–Compose (`k=1..2`)** com seleção anônima (`POOL_MIXED_SELECT`) bloqueando probes mutáveis.
- **Cooperação JEV Reflex ↔ Harness² (`server/reflex.js`, `server/index.js`, `server/bots.js`)**: JEV Reflex agora classifica também `domain` (domínios Harness² ativos do admin) e injeta o contexto/lições verificadas antes da resposta; Bots Autônomos aceitam vínculo a um domínio Harness² (`harness_domain_id`), injetando o playbook antes da execução e disparando o Reflector após a conclusão.
- **Presets prontos de 1 clique (`server/harness-presets.js`)**: (1) **Conteúdo & Vídeo por Nicho** (YouTube/TikTok/Reels via metadados + legendas/transcrição), (2) **Saúde do Host, Disco & Performance** (SO, Docker, RTX 3060 e conhecimento do volume externo Seagate 7 TB `/dev/sda2` em `/run/media/laytech/Seagate*` com offload D9), e (3) **Kayla Core & JEV Reflex**.
- **Harness² Studio (`/harness`, `src/routes/harness.tsx`, `src/lib/bridge/harness.ts`)**: nova tela no hub *Pesquisa & Saber* com instalação de presets, biblioteca FTS5 `{cue, lesson, evidence}`, laboratório `Propose–Probe–Compose (k=1)`, central de propostas D9 com diff visual e rollback 1-clique.

## [1.15.2] — 2026-12-03

### Hotfix — Origens permitidas (`origin_not_allowed`), feedback de UI e ferramentas OpenFilm/OpenHands

- **Correção `403 origin_not_allowed` em produção**: em `docker-compose.yml`, as origens canônicas (`https://jarvis.laytech.com.br`, `192.168.2.40:8090`, tailnet) voltam a ser sempre incluídas (com extensão opcional via `JARVIS_EXTRA_ALLOWED_ORIGINS`), impedindo que um `.env` local antigo sobrescreva e bloqueie requisições `POST`/`PUT`/`DELETE` (chat, teste de provedores, bots, workforce, integrações, policies). Em `server/index.js`, `originTrusted()` passa a normalizar espaços, aspas e barras finais.
- **Feedback de erro/progresso em Configurações e Bots**: `save()` e `testProvider()` em `src/routes/configuracoes.tsx` e o botão Salvar em `src/routes/bots.tsx` agora tratam falhas de `saveSettings`/`store.save` dentro de `try/catch` com toasts claros de carregamento, sucesso e erro.
- **Workforce**: seleciona automaticamente o especialista recém-criado a partir de modelo e exibe orientação clara quando não há especialistas criados.
- **OpenHands local e ferramentas OpenFilm**: `src/lib/catalog.ts` alinha o padrão do OpenHands ao container Docker local (`http://openhands:8000`) e expõe `load_skill` e `openfilm_*` no catálogo de ferramentas atribuíveis a agentes.
- **FinOps (`/custos`)**: migrado de cartões claros (`bg-white`) para os tokens escuros do HUD Kayla (`hud-panel`, `text-foreground`, `border-border`).

## [1.15.1] — 2026-12-03

### Hotfix — Defaults de produção no `docker-compose.yml` (`CNC_APP_PROD_01`)

- **Rede `CNC_APP_PROD_01` (`192.168.2.0/24`)**: restaurado o IP padrão `JARVIS_BIND_IP` para `192.168.2.40` (mantendo a parametrização `${JARVIS_BIND_IP:-192.168.2.40}` via `.env`), corrigindo o erro `no configured subnet contains IP address 172.28.0.40` no deploy em produção.
- **Origens e caminhos padrão de produção**: restaurados os valores default parametrizados de `JARVIS_ALLOWED_ORIGINS` (incluindo `https://jarvis.laytech.com.br` e tailnet), `JARVIS_MAILFLARE_URL`, `JARVIS_MAIL_FROM`, `JARVIS_HOST_DATA_DIR` (`/opt/laytech-ai/AssistentePessoal/data`, essencial como caminho absoluto em `FILMS_HOST_PATH`), `JARVIS_MODELS_DIR` (`/opt/laytech-ai/models`) e `WANGP_INSTALL_DIR`.

## [1.15.0] — 2026-12-03

### Feature — Modernização Kayla (Sprint 0 + Fases 1–3) e Deploy Automático no Host

- **Sprint 0 — Estabilização P0**: correção de 20 erros `tsc`, cobertura completa de `ownership` (40/40 tipos + `dropOwnership` em `deleteResearch`), compatibilidade de `JARVIS_MASTER_KEY` 64-hex e `FRESH_DIR_INDEPENDENT` (`films`, `computer-use`), unificação de `read_calendar` em `cal_events`, fusão FTS5+RAG no Knowledge Hub, URL HTML→Markdown (sem 415), tags em `createNote`, Graceful Shutdown, OTel opcional, `cli-doctor.mjs` somente-leitura, `boot.mjs` (`JARVIS_PORT`), cache/dedupe de `ping()` no `bridge.ts`, fix de `stopSpeaking()` e remoção do double-scroll (`h-screen`) em 20 rotas.
- **Fase 1 — Cockpit HUD, Streaming & Comunicações**: streaming NDJSON token-a-token (`delta`/`tool_start`/`tool_end`), Cockpit HUD redimensionável de 3 painéis (`TelemetryBar`, `ToolCallCard`, `ContextDrawer` com 5 abas via TanStack Query, `Avatar3D` acoplável), `CommandPalette` indexando as 27 rotas, identidade visual unificada **Kayla**, `i18n` lazy-loaded (`src/lib/locales/{pt,en,es}.ts`), sincronização bidirecional Google/Outlook/CalDAV e suporte MIME multipart em `mail-imap.js` (mantendo D9 `confirm === "ENVIAR"`).
- **Fase 2 — Knowledge Graph & Pesquisa (Schema v43)**: migração **v43** (`kh_entities`, `kh_entities_fts`, `documents_fts`, índice único em `kh_relationships`, `ownership` com 41 tipos), `server/knowledge-graph.js` + GraphRAG 1-hop em `khSearch` e `recall()`, cache vetorial `Float32Array` + ponte OCR Stirling-PDF em `documents.js`, pipelines 1-clique (`promoteResearchToNotebook`, `importCrawlToNotebook`, `getResearchEnginesHealth`), canvas interativo `KnowledgeGraphCanvas` e matriz `RelationshipMatrix`.
- **Fase 3 — Estúdio SQLite & Modularização (Schema v44)**: migração **v44** (`montage_jobs` e `moneyprinter_jobs` persistidos em SQLite), remoção de 4 módulos Python órfãos (-2.281 LOC), escopos `openfilm_*` centralizados em `server/auth.js`, router modular `server/routes/knowledge-graph.js` e bridge `src/lib/bridge/knowledge-graph.ts`, documentação atualizada (`AGENTS.md`, `ARQUITETURA.md`, `CONFIGURACAO.md`, `VALIDACAO.md`).
- **Deploy automático no host (`scripts/deploy-host.sh`)**: script idempotente que consulta a maior tag SemVer estável (`vX.Y.Z`, ignorando pre-releases e `archive/*`), protege concorrência com `flock`, executa backup verificado (`tar -tf`), build com `RELEASE_BUILD=1`, validação de saúde em `/api/health` (versão + commit) e rollback automático em caso de falha.

## [1.14.0] — 2026-12-01

### Feature — OpenFilm: motor de composição de vídeo em sandbox efêmero (fase 2)

- **Projetos OpenFilm** (`data/films/<uuid>/`): criação com scaffold válido (SPEC 0.1 — `film.html` + cenas `frame(t)` + `assets/`), ownership `openfilm_project` (migração **v42**, rebuild do CHECK pelo precedente, dados preservados/rollback provado) e listagem por dono.
- **Render em sandbox efêmero por job** (arquitetura aprovada): `media-worker` orquestra via Docker API por socket-proxy restrito (`CONTAINERS: 1`, socket `:ro`, rede dedicada sem acesso do painel); sandbox = Chromium + ffmpeg + `openfilm@0.5.2` fixados, `network none`, rootfs read-only, caps drop, não-root, PIDs/memória limitados; snapshot **somente-leitura** do projeto, saída em diretório próprio; **o token do worker nunca entra no sandbox**; timeout (30 min) com kill forçado; saída validada por ffprobe antes de publicar em `exports/`.
- **Tools e rotas**: `openfilm_create_project/render` (`media:generate`), `openfilm_list_projects/get_exports` (`media:read`); 6 rotas autenticadas, **nenhuma pública**; download **só de mídia** (mp4/wav/png/jpg/vtt — jamais html/js do filme); render falha fechado (`render_disabled`) sem worker — sem fallback local; D9 permanece apenas na publicação social.
- **Infra**: `Dockerfile.openfilm-sandbox` (node 26.13.1, `playwright-core@1.64.1`, ffmpeg; `--no-sandbox` documentado — a fronteira é o container); compose de produção e staging com profile `openfilm`.
- **Qualidade**: suíte completa **1181/1181** (155 arquivos); 12 testes novos (API + worker com Docker real); `docker compose config` OK (produção e staging); `docker build --check` limpo; imagem do sandbox verificada em runtime; PoC endurecida e validada com o CLI oficial (`openfilm@0.5.2 look`: determinismo e mix confirmados).

## [1.13.1] — 2026-11-30

### Segurança — Resolução de aprovações exige sessão humana verificada

- **Correção de autorização**: `resolveApproval` (aprovar ou negar) passou a exigir `isVerifiedAdmin()` — principal emitido por `validateSession()` com sessão ainda ativa — além do ownership da aprovação. Antes, a guarda aceitava objetos com a mera *forma* de sessão ou de token de serviço (`sessionHash`/`type: "service"`), sem provar origem.
- **Testes novos**: principal forjado com `adminId` do dono, cópia do objeto de sessão, `sessionHash` inventado, `type: "service"` fabricado, **token de serviço válido** (criado e validado via auth) e sessão revogada — todos rejeitados com a aprovação permanecendo `pending`; owner legítimo continua resolvendo. Reprodução falhou antes da correção e passou depois.
- **Contrato**: a rota pública `POST /api/approvals/:id` já era `session` com CSRF; a mudança fecha o limite da função exportada e torna o requisito de decisão humana explícito na própria guarda. Chamadas com principal de serviço são recusadas por design.
- **Verificação**: 43/43 testes focados no Node local; 40/40 no Node 26 em container isolado (o teste de cancelamento externo usa loopback, bloqueado pela política de rede do container — ver limitação registrada em `tests/approval-cancel.test.mjs`).

## [1.13.0] — 2026-11-29

### Segurança — Provas duráveis de aprovação, cancelamento confiável e bootstrap da chave

- **Node 26**: runtime, imagens próprias (principal, browser, media), Compose, CI e instaladores migrados para Node 26; imagem oficial executando `node --version` → `v26.13.1`.
- **Prova HMAC durável de criação (v40)**: toda aprovação registra, atomicamente à sua criação, uma prova HMAC (id, owner, comando, ação congelada). Aprovações legadas sem prova permanecem bloqueadas (fail-closed), sem fabricação retroativa.
- **Prova de resolução humana (v41)**: `workflow_approval_resolutions` grava prova separada vinculando aprovação, owner, decisão, run e nó na mesma transação da decisão; o tick do motor exige ambas as provas antes de retomar um workflow. Adulteração de status no banco (nó `completed`, run aprovado) não retoma execução.
- **Execução única entre processos**: `startWorkflowRun` e recovery disputam o mesmo CAS persistente `queued → running`; aquisição de nó só aceita `pending → running` (nunca `running → running`). Testes com dois processos e barreiras nas duas ordens.
- **Cancelamento confiável (D9)**: término do grupo local com espera limitada — sem confirmação de fechamento, resultado `unknown`/`interrupted` sem sobrescrita tardia; claim de nó revalida atomicamente que o run segue `running` (cancelamento vencendo não permite novo efeito); criação de aprovação correlacionada a run cancelado é bloqueada na mesma transação; cancelamento finaliza aprovações pendentes vinculadas com evidência.
- **Fan-out conservador**: ramos executados sequencialmente; grafos com subgrafos não suportados são recusados na validação/publicação e em versões já publicadas **antes** de qualquer efeito. Mudança de compatibilidade documentada em `docs/workflow-recovery-conservador.md`.
- **Recovery de boot sem assumir morte do executor**: runs `running` sem titularidade comprovada não são alterados automaticamente; sinal `recovery_attention` e reconciliação `operator_action_required` sem reexecutar efeitos.
- **Bootstrap da `master.key` fail-closed**: chave validada/criada **antes** de abrir o SQLite ou migrar; criação atômica (staging privado + hard link + fsync de arquivo e diretórios) com lock durável; candidato órfão preservado bloqueia chave substituta; concorrência entre 16 processos gera uma única chave; instalação nova admite apenas sidecars independentes conhecidos. Limitações conhecidas (evento de auditoria pós-crash, protocolo durável completo) documentadas em `tasks/lessons.md`.
- **Correções de transporte e mídia**: `safeFetch` com contrato e disposal testados, limite de descompressão, redirecionamento limitado, mock de e-mail fail-closed, telemetria automática desativada.
- **Exclusão lógica de aprovações negadas (v39)**: `approval_hidden` + `DELETE /api/approvals/:id` preservando auditoria, evidência, CSRF e ownership.
- **Qualidade**: suíte backend 1159/1159, painel 217/217, `tsc` sem novos erros, lint limpo nos arquivos alterados, smoke em container sem rede (`/api/health` 200, schema 41).

## [1.12.0] — 2026-11-12

### Feature — Estúdio: imagem para vídeo com WanGP (MVP)

- **Provedor local opcional**: worker Python (`wangp-worker/`) com health/readiness, catálogo fechado, submit idempotente, progresso por fase/passo, cancelamento cooperativo e recuperação por recibo.
- **API e persistência**: migração **v35** (`studio_video_jobs`, `studio_assets.video_job_id` único, CHECK de `ownership` com `studio_video_job`); rotas `media:read`/`media:generate` com ownership, idempotência (409 em conteúdo divergente) e reconciliação no boot sem duplicar job/inferência/ativo.
- **Importação validada**: MP4 H.264/`yuv420p`/faststart/AAC, FFprobe, SHA-256 e proveniência (preset, modelo, seed, referência); falha fechada fora do envelope.
- **Estúdio**: modo “Imagem para vídeo”, seleção de imagem própria **ou upload de foto do dispositivo** (PNG/JPEG/WebP até 25 MB, normalizada para PNG sem metadados, lado ≤ 2048 px, dedupe por SHA-256 e ownership), preset, prompt, seed, progresso, player autenticado, “Usar na edição” (corte em executor confinado) e download; o fluxo de imagem/publicação D9 permanece.
- **GPU**: slot único compartilhado entre imagem e vídeo (`server/gpu-slot.js`); timeouts ampliados para o job frio (`WANGP_TIMEOUT_MS=2400000`, `WANGP_JOB_TIMEOUT=2100`) e limite aplicado dentro do worker. Falha transitória de poll não mata mais a inferência (6 tentativas com backoff; 404 continua `interrupted`).
- **Homologação real**: inferência executada em RTX 3050 6 GB (Kandinsky 6 Lite int8, 832×480/5 s/10 passos): frio 25m05s, quente 7m58s, pico de 2,6 GB de VRAM e 19,5 GB de RAM; voz XTTS segue funcionando (21,4 s durante o carregamento). Relatório em `wangp-worker/docs/homologacao-2026-11-11.json`.
- **Docker real**: `wangp-worker/Dockerfile.real` (PyTorch cu130 + requirements do WanGP), perfil `wangp` usando código/pesos montados somente leitura e volume para `ffmpeg_bins`.
- **Docs**: `docs/ESTUDIO_E_SOCIAL.md` (habilitar/desabilitar, desempenho, licença) e `docs/HOMOLOGACAO-WANGP.md` (inventário, medições reais, riscos e reprodução).

## [1.11.0] — 2026-10-31

### Segurança — Auditoria Completa e Remediação

- **Auditoria técnica completa** (64 controles, protocolo de 5 passagens, verificação por execução): baseline 1.9/10 (portão `CONDITIONAL`) → pós-remediação 6.2/10 (portão `CLEAR`), 0 domínios `vulnerable`, 53 `protected`, 11 `partial`.
- **15 achados corrigidos com testes de regressão** (F-001 a F-019, exceto 9 abertos): 22+ arquivos tocados, 20+ testes novos, suíte completa verde (859 backend + 198 frontend + `tsc` + `lint`).
- **F-001 (ALTO)**: Amplificação de privilégio via autonomia de bot — `effectiveBotScopes()` (interseção), `effectiveBotAutonomy()`, `normalizeAutonomy()` em `server/auth.js`; validação na escrita e revalidação em `runBot`; 8 testes dedicados (`tests/bot-creation-authz.test.mjs`).
- **F-002**: `decide()` fail-open → fail-closed em `server/hostpolicy.js` (autonomia desconhecida nega).
- **F-003**: Cookie `Secure` via `JARVIS_COOKIE_SECURE` no compose + `.env.example` + aviso no boot + auto-detecção `x-forwarded-proto: https`.
- **F-004**: Rate limiting global por credencial — novo `server/rate-limit.js` (janela fixa 1min, memória, chave=credencial); classes `default` 600/min e `llm` 120/min; aplicado no choke point pós-authz; 8 testes (`tests/rate-limit.test.mjs`).
- **F-005**: Validação `href` externo — `src/lib/safe-url.ts` (só `http:`/`https:`) + `rel="noopener noreferrer"` em `research.tsx`; 3 testes.
- **F-006**: CSP completa — Painel: `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`; API: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`; 5 testes painel.
- **F-007**: Actions CI fixadas em SHA (`checkout@3d3c42e`, `setup-node@949feb2`, `gitleaks@dcedce4`).
- **F-008**: CI com `lint` e `tsc`; `eslint.config.js` ignora `venv/**`, `__pycache__`, `server/node_modules`.
- **F-009**: Scanner segredos no CI — job `gitleaks` com `fetch-depth: 0`.
- **F-010**: MCP remoto renomeado para `.example` (templates sem segredo, fora do path padrão).
- **F-011**: Bloqueio API key em HTTP não-loopback (`JARVIS_ALLOW_INSECURE_SIDECAR=1` para opt-in); evento auditoria.
- **F-012**: Backup `chmod 0600` pós-`VACUUM INTO` em `migrations.js`.
- **F-013**: Expiração token serviço — **Migração v29** aditiva nullable `expires_at`; tokens novos 90 dias; painel mostra validade; 0 revogação retroativa.
- **F-014**: Sanitização estrutural saída de ferramenta — `sanitizeToolOutput()` em `llm.js` + tags `<tool_result>` em toda saída.
- **F-015/F-016**: Username canônico minúscula; `verifyPassword` valida formato/length antes de `timingSafeEqual`.
- **F-017**: Documentação sincronizada — README badges/versão/schema/testes, `SECURITY.md` versões suportadas, `docs/INDICE.md`, `ARQUITETURA.md`, `VALIDACAO.md` (nova seção reprodução 2026-11-03).
- **F-018**: CORS `*.lovable.app` só fora de `production` + opt-in `JARVIS_ALLOW_LOVABLE_ORIGINS=1`.
- **F-019**: Toolchain lint reproduzível — `eslint-plugin-prettier` `^5.5.6`, `eslint-config-prettier` `^9.1.0`, `typescript-eslint` `^8.14.0`; `package-lock.json` regerado; `npm ci --dry-run` valida.

### Feature — Configuração de Escopo de Projeto/Negócio (`/projeto`)

- Nova rota `/projeto` com 4 abas: **Escopo do Negócio**, **Papéis de Agentes**, **Workforce (Agentes)**, **Autonomia e Execução**.
- Integração Paperclip concepts: agent roles (`orchestrator`/`specialist`/`worker`), tools, scopes, workforce sync, resource budget por role.
- 6 templates pré-configurados para imobiliária DF: Administrador, Corretor de Vendas, Corretor de Compras, Atendimento, Prospecção, Marketing.
- Criação de roles customizados, sincronização bidirecional com Workforce backend, templates prontos de agentes.
- Níveis de autonomia global (0-3), limites execução/hora, cooldown, timezone, políticas segurança (D9, Policy Engine, pausa global, auditoria).
- i18n PT/EN/ES completo; menu no AppShell com ícone Briefcase.

### Infraestrutura e Operação

- **OpenTelemetry v3 compatível** (`server/telemetry.js`): lazy loading dual v1.x/v3.x (`resourceFromAttributes` fallback), fail-soft (nunca derruba API), OTLP traces/metrics.
- **Docker Compose correções**: indentação serviço `computer-use` (4e8b3d7), `chmod` restrito a `server/*.js` (41a3e73), leitura `server/` por usuário não-root (e216d1f).
- **Rate limit síncrono restaurado** (c23c399) — corrige crash da API.
- **Cost Dashboard (FinOps)** — token/USD tracking por provider/conversa/run (migração v31 `cost_entries`).
- **Computer Use Tool** — at-spi2/pyautogui sandboxed desktop automation (profile `computer-use`, migração v30 `computer_use_sessions`).
- **Dependências**: `nodemailer` 10.1.4 (GHSA fixes), `pillow` 13.0.0, npm/yarn group updates.

### Migrações de Schema (v29-v31 definidas, v28 aplicado em produção)

- **v29**: `service_tokens.expires_at` (nullable, aditiva) — expiração 90 dias default, NULL = legacy sem expiração.
- **v30**: `computer_use_sessions` — sessões automação desktop com ownership.
- **v31**: `cost_entries` — FinOps LLM cost tracking por provider/conversa/run.

### Validação

- Backend **880/880 PASS** — revalidado em 2026-11-08 com `node --test tests/*.test.mjs` e `JARVIS_DATA_DIR` isolado (o total anterior de 859 estava desatualizado).
- Frontend **198/198 PASS** (31 arquivos), `tsc` e `lint` limpos — revalidados em 2026-11-08.
- Container `healthy` na imagem `1.11.0` (commit `f18eeef`); `/api/health` → `schemaVersion: 32`; `/projeto` e `/custos` → HTTP 200.
- CSP de painel e API presentes; telemetria OpenTelemetry v3 iniciada.

### Segunda onda de endurecimento — 2026-11-08

Auditoria focada em cinco lacunas; todas confirmadas por fonte e corrigidas com teste de regressão.

- **Saída de ferramenta**: `sanitizeToolOutput` neutraliza `<` de qualquer `<tool_result>` embutido e sanitiza o nome — uma página/e-mail/documento não fecha mais o bloco de dado não confiável.
- **Memória**: deixa de ir para o prompt de sistema; vira turno de usuário em `<memory_context trust="untrusted">` com delimitador neutralizado. Conteúdo gravado por `remember` não vira política.
- **Webhook público**: rejeições passam a ser amostradas (1 linha/status/IP por minuto), rotas públicas ganharam teto por IP (`public`, 60/min) e a auditoria tem retenção com arquivamento (migração **v32**, teto de 200k linhas).
- **Token de serviço**: `expiresInDays: null` recusado, teto de 365 dias, emissão pela API exige reautenticação recente e a troca de senha revoga os tokens do administrador.
- **Ingresso de rede**: allowlist opcional de peers (`JARVIS_TRUSTED_PEERS` + `JARVIS_TRUSTED_PEER_HOSTS`, com o proxy resolvido por DNS) impede que qualquer container vizinho alcance a API.
- **Schema**: migração v32 (`audit_retention_gate` + índices), agora aplicada (schema 32).

### Correções pós-release — 2026-11-07

- **Diagnósticos**: `computer_use` estava em `TOOL_DEFS` sem entrada em `TOOL_META`, o que fazia `buildInventory` lançar `DiagnosticsError` (endpoint `/api/diagnostics` inoperante) e quebrava 20 testes. Metadado adicionado e contagem fixa do teste atualizada — suíte voltou a **868/868**.
- **Schema**: migrações v29, v30 e v31 confirmadas **aplicadas** em produção (`user_version = 31`, `service_tokens.expires_at`, `computer_use_sessions`, `cost_entries`).
- **Docs**: badge de schema corrigido de 28 para 31 no `README.md` e `docs/INDICE.md`; aviso de atualização no topo de `RECONCILIACAO_PROJETO.md`.
- **Operação**: `restart: always` no compose e nos containers; restauração em ordem de dependência (`scripts/restore-containers.sh`).

---

## [1.10.0] — 2026-10-30

### Adicionado

- Streaming de progresso no chat do painel (`POST /api/chat/stream`, NDJSON): eventos `reflex` (rota da mensagem), `progress` (etapas/ferramentas em execução) e `final` (troca completa persistida). O `/api/chat` continua intocado como fallback transparente do cliente (demo/rede/build antigo).
- Citações com snapshot pontual (`meta.citations`): cada `document_search` registra a fonte usada (documento, chunk, modo e score) **no instante da resposta** — a referência sobrevive a edições ou exclusão posterior do documento. Exibida no painel em bloco "Fontes".
- JEV Reflex (advisory, **opt-in** por administrador em Configurações → Preferências): classificador pré-resposta registrado em `meta.reflex` (rota vault/communication/task/general/insufficient, confiança, latência, modelo). Nunca gatilha, bloqueia ou autoriza nada; em qualquer falha do roteador o chat segue normal com fonte "fallback" explicitamente identificada. Canais externos (Telegram/bots) não passam pelo Reflex.
- Botão de cancelamento do chat durante o processamento (remove o placeholder ao vivo; sem marca de falha) e progresso ao vivo (etapas e ferramenta em chamada) no painel.
- `npm run update:release` (`scripts/update-release.sh`): atualização assistida por tag com **backup tar verificado** de `data/` antes de tocar o código, teste de serviço parado via health ping, dependências/testes/build idênticos ao Dockerfile e instruções exatas de reversão. Nunca inicia o serviço.

### Validação

- Backend **688/688** (incluindo 7 novos em `tests/chat-stream.test.mjs`: authz do stream, recusa do formato legado, status HTTP em validação pré-stream, persistência/idempotência idênticas ao `/api/chat`, reflex "jev" e fallback, erro de provedor estruturado e citações persistidas via `document_search`).

## [1.9.3] — 2026-10-28

### Segurança — Playwright

- Worker Chromium dedicado com Playwright `1.64.1`, usuário não-root, filesystem somente leitura e sem interface de rede.
- Socket do broker separado do worker por UID/GID, volumes distintos e mount readonly; worker conecta sem poder substituir o socket.
- Broker egress por socket Unix valida todos os endereços DNS e conecta ao IP fixado; restringe a HTTP/HTTPS em portas 80/443 e rejeita destinos privados.
- App comunica com o worker somente por UDS; endpoint HTTP legado falha fechado e ausência do worker não inicia navegador local.
- Aprovações de escrita `click`/`fill` mantêm `web:write`, revisão, confirmação explícita e payload cifrado em repouso (migração v19).
- Compose principal ganha profile opt-in `browser`; configuração permanece desligada. O projeto de candidata usa volumes e rede interna próprios.
- Instruções e evidência de candidato em `docs/NAVEGADOR.md`; rollback v19 em `docs/RECUPERACAO.md`.
- Broker aplica allowlist exata com grants curtos emitidos pelo app via socket de controle privado; worker não monta esse socket e não pode ampliar a política.
- Smoke da candidata exercita navegação real e tentativa de bypass da allowlist local; release 1.9.3 implantada com a capacidade ainda desligada por padrão.
- Release 1.9.3 em produção: CI Ubuntu/Windows/Container aprovado, imagem verificada, migração v18→v19 ensaiada com cópia isolada e banco íntegro após deploy. Evidências e backup em `docs/VALIDACAO.md`.

## [1.9.1] — 2026-10-27

### Corrigido

- Ponte TTS usa a voz pré-cadastrada do container `xtts-service` e encaminha amostras clonadas, salvas pelo painel, ao endpoint `/voice/clone`.
- Validação de caminho, extensão, tamanho e texto na ponte de voz; erros do serviço upstream não expõem detalhes internos; health reflete a disponibilidade real do XTTS.
- Incluído `voice-adapter-core.mjs` no runtime Docker para evitar falha de import no boot.
- Formatados os 88 arquivos rastreados com violações Prettier no baseline. Não houve alteração intencional de comportamento nesses arquivos.

### Validação

- Backend **657/657**, frontend **109/109**, TypeScript e build Vite/Nitro aprovados; smoke TTS local sintetizou WAV via XTTS.
- `xtts-service` existente foi reutilizado, sem rebuild: XTTS-v2 carrega sob demanda e está operacional em CPU.

## [1.9.0] — 2026-10-27

### Adicionado

- Fila SQLite durável/idempotente para bots agendados, payload cifrado, ownership explícito e recuperação conservadora após restart; execuções que já iniciaram exigem reconciliação manual.
- Política opt-in de retenção de memória com prévia, ocultação da recuperação, quarentena restaurável e purga em lotes.
- Conexões Gmail/Microsoft Graph por OAuth 2.0 Authorization Code + PKCE, tokens cifrados e escopos de envio opcionais com confirmação manual mantida.
- STT local opcional por whisper.cpp, upload validado e limitado, profile Docker isolado e seleção do motor no painel.

### Migrações

- v16 fila durável e ownership para jobs; v17 política e quarentena de retenção; v18 conexões OAuth e ownership. Todas com verificação de backup e preservação de linhas.
- Testes automatizados específicos adicionados; OAuth com provedor real requer credenciais de aplicação e consentimento configurados pelo operador.

---

## [1.8.2] — 2026-10-27

### Melhorias aplicadas

- Avaliação offline e versionada de seis fluxos críticos (chat/aprovação, RAG/injeção, e-mail,
  fallback/telemetria, ownership/exportação de memória e scheduler), exposta por `npm run eval:agents`
  e executada no CI.
- Scheduler limita a duas execuções simultâneas por admin, impede concorrência duplicada por bot e
  grava chaves idempotentes para disparos daily/interval/file. Disparos interrompidos ficam em estado
  `interrupted` e não são repetidos automaticamente.
- Memórias podem ser corrigidas e exportadas em JSON pelo painel. Exportação e alterações geram
  eventos de auditoria sem registrar o conteúdo; a correção descarta embeddings antigos e tenta
  gerar um novo.
- Busca RAG mostra trecho, documento, bloco, modo, relevância e motivo do fallback lexical.
- CI constrói imagem com metadados estritos e executa o verificador isolado de artefato, API e painel.

### Migração e validação

- Migração v15 aditiva cria `bot_schedule_claims`; backup v14 verificado, tabelas preservadas e
  integridade/FKs conferidas.
- Backend **636/636**, frontend **109/109**, avaliação offline **86/86**, TypeScript sem erros,
  build Vite/Nitro, Compose e verificador Docker de release aprovados.
- Publicada e implantada como `assistente-pessoal:1.8.2`, commit `88a3ce55fbeb24dff4fcc8ea86142e3e9dbb8c6d`,
  manifest `sha256:98ee1d6b…`; container `healthy`, sem reinícios; API/painel HTTP 200 e SQLite íntegro.
- Não houve leitura de conteúdo de e-mail, envio real, chamada a modelo pago ou teste com provider
  externo nesta validação.

### Limites mantidos

- Telemetria continua agregada em memória do processo; retenção configurável persistente ainda não
  foi implementada.
- Retenção automática de memórias permanece desativada; requer política explícita por administrador.
- OAuth de calendário/e-mail, CRUD de tarefas, fila durável para tarefas longas, STT local e resumo
  automático com revisão humana continuam pendentes de validação de necessidade e operacionalização.

## [1.8.1] — 2026-10-27

### Segurança e corrigido

- AgentMail passa a respeitar isolamento por administrador: inbox com ownership explícito,
  histórico filtrado pelo proprietário e rotas/ferramentas restritas à inbox configurada.
- Novo endpoint de reivindicação explícita; registros históricos não recebem proprietário
  automaticamente. Aprovações de envio são invalidadas se a inbox mudar antes da confirmação.
- Corrigida a leitura do histórico de eventos (`SELECT` usa `.all()`, não metadados de `.run()`).
- Corrigidos erros de tipos, hooks e testes de componentes que impediam `tsc`/lint direcionado.
- Documentação operacional atualizada para a 1.8.1: arquitetura, configuração, backup, validação,
  integrações e roadmap; a especificação antiga de e-mail foi marcada como histórica.

### Migração e validação

- Migração v14 cria o registro de inboxes e amplia o tipo de ownership preservando linhas já
  existentes; backup verificado continua sendo requisito de migração.
- Backend **632/632**, frontend **109/109**, TypeScript limpo, build de produção concluído e
  configuração Compose válida; `npm audit` produção sem vulnerabilidades.
- Publicada em `origin/main` e reconstruída em 2026-10-27 como `assistente-pessoal:1.8.1`, commit
  `4556df8` (manifest `sha256:45ba84fe…`). `/api/health` confirmou versão/commit/schema 14,
  painel HTTP 200, SQLite íntegro, zero violações FK e container `healthy` sem reinícios.
- Inbox AgentMail reivindicada explicitamente (`ownership.origin=claimed`); zero eventos sem owner.
  Não houve leitura de conteúdo nem envio real nesta validação.

## [1.8.0] — 2026-10-27

### Adicionado

- **Integração server-side AgentMail** (`server/agentmail.js`): cliente REST `https://api.agentmail.to/v0`
  (`Authorization: Bearer`, timeout 10 s, erros instantâneos e sem vazar credencial), verificação de
  webhook **Svix** com `node:crypto` (HMAC-SHA256, janela de 5 min, comparação em tempo constante —
  sem dependência nova) e config por `global_settings.integrations.agentmail` com fallback de
  ambiente (`AGENTMAIL_API_KEY` / `AGENTMAIL_WEBHOOK_SECRET` / `AGENTMAIL_INBOX_ID`).
- **Rota pública `POST /api/integrations/agentmail/webhook`** para o evento `message.received`:
  assinatura verificada sobre o corpo BRUTO (novo suporte `route(..., { raw: true })` no dispatcher),
  dedupe por `svix-id` e persistência de **somente metadados** do envelope — o corpo do e-mail
  jamais vai ao banco; conteúdo é lido sob demanda, com escopo `comms:read`.
- **Rotas de administração (session)**: `GET /api/integrations/agentmail/status` (presença de segredo,
  nunca o valor), `POST /api/integrations/agentmail/webhook-register` (cria a assinatura na
  AgentMail e grava o segredo direto no `global_settings`, sem expô-lo na resposta) e
  `GET /api/integrations/agentmail/events|messages` (`comms:read`).
- **Ferramentas do agente**: `agentmail_read_email` (`comms:read`; metadados marcados como DADO NÃO
  CONFIÁVEL) e `agentmail_send_email` (`comms:send`; **D9** — nunca envia direto: enfileira
  aprovação humana; `resolveApproval` revalida gate + impressão digital no momento da aprovação e
  registra evidência `verified/provider_message_id`).
- **Migração v13**: tabela `agentmail_events` (PK `svix_id`; apenas metadados). Deploys passam a
  declarar `SCHEMA_VERSION=13`.
- **Release 1.8.0 em produção** (2026-10-27): imagem `assistente-pessoal:837e2f0`, migração
  v12→v13 com backup verificado, health `ok/healthy`. Webhook registrado no provider em
  2026-10-27 (`webhook_id: ep_3LI5BKyF1itW99uDsILhV3w5OjQ`); E2E real de ponta a ponta:
  entrega `message.received` assinada aceita, dedupe e envio D9 com evidência
  `verified(provider_message_id)`. Rollback: tag `a978f59`.
- Correção histórica: os 5 testes do script de build (`tests/build-info.test.mjs`) resolviam o
  caminho do script com `process.cwd()` e falhavam quando a suíte rodava de `server/` — os
  caminhos agora ficam ancorados no arquivo de teste (`import.meta.dirname`). 11/11 verdes.

### Segurança

- A lista pública de rotas passa a incluir apenas o webhook (recebido do provider, que não
  efetua login); a rota exige assinatura Svix válida e é fail-closed com 503 quando
  desabilitada/sem segredo — `tests/http-auth.test.mjs` e `tests/agentmail.test.mjs` (8/8)
  guardam os invariantes.
- Validado de ponta a ponta com a chave real: leitura, fila D9, envio real e evidência
  `verified(provider_message_id)`; suíte completa 625/630 (as 5 falhas são pré-existentes,
  relacionadas ao script de build, e também falham no HEAD limpo).

---

## [1.7.9] — 2026-10-26

### Segurança

- **HSTS:** removido o `add_header Strict-Transport-Security` do hop HTTP interno
  (`deploy/nginx-jarvis.laytech.com.br.conf`), regressão introduzida em
  `f1965d462c3c30cb9b8d9dbea42f607a8dce2f0d` que quebrava o guardrail
  `tests/tls-config.test.mjs` (“HSTS existe somente no bloco HTTPS, com always e sem preload”)
  e o CI. A diretiva continua no bloco 443 do template TLS (`always`, sem `preload`, conforme
  o guardrail) e na borda Cloudflare em produção.
- `nodemailer` atualizado de `10.1.1` para **`10.1.4`** (pin exato) no `server/package.json` e
  lockfile, corrigindo GHSA-8c8m-p3m8-cjg8, GHSA-m943-m63m-w62w e GHSA-85x2-q946-cp5h
  (addressparser: comentários aninhados, `;` em grupo e `>` em quoted local part).
  `npm audit` do backend e da raiz: **0 vulnerabilidades**.

### Corrigido

- `deploy/backup-data.sh` versionado com modo **`100755`** (estava `100644`; o timer systemd
  falhava com `203/EXEC` desde 2026-10-25).
- `SHA256SUMS.txt` do backup passou a cobrir **todos** os artefatos incluídos (banco, chave
  mestra e vozes), sem autorreferência ao próprio manifesto.
- Cópia externa de backup **opcional e fail-soft** via `JARVIS_BACKUP_REMOTE` (rclone);
  sem destino configurado o comportamento é inalterado. Reconexão do OAuth do remote
  pendente (`rclone config reconnect gdrive:`) — armazenamento externo permanece
  **BLOCKED-CONFIGURATION**.
- `server/package.json`/`package-lock.json` alinhados na versão da release (o lock ainda dizia
  1.0.0/1.1.0).

### Adicionado

- `tests/backup-guardrail.test.mjs`: guarda o modo Git executável do script de backup, o uso de
  `VACUUM INTO`, a validação de integridade, o manifesto completo e a cópia externa opt-in.
- Validação conversacional real via **OmniRoute** (`auto/best-coding` → `Beam-1.0-501B-A23B`):
  `POST /chat/completions` **200**, resposta `"PONG"` — provedor agora **OPERATIONAL**
  (integração atualizada em `INTEGRACOES-LAYTECH.md`).

### Documentação

- README, arquitetura, configuração, backup (incl. ensaio de restauração isolado validado),
  integrações, SLOs/incidentes, índice documental e relatórios de auditoria alinhados ao estado
  real; documentos históricos preservados.

---

## [1.7.8] — 2026-10-26

### Adicionado

- **Sete skills vendorizadas** de `addyosmani/agent-skills` no commit fixado
  `aeac41d4d005999432bb7312f7ff06383a91d59d` (MIT): `security-and-hardening`,
  `test-driven-development`, `code-review-and-quality`, `spec-driven-development`,
  `debugging-and-error-recovery`, `incremental-implementation` e `context-engineering`.
  Catálogo do hub: **11 skills** (4 embutidas + 7 vendorizadas).
- `manifest.json`, `PROVENANCE.md` e `SHA256SUMS` (10 arquivos verificados) para as skills
  vendorizadas; `sha256sum -c` validado em Linux e no CI Windows (LF preservado por
  `.gitattributes`).
- Sincronização offline e idempotente do hub no boot (`setup-global-skills.mjs --sync-bundled`),
  com preservação de skills de terceiros, detecção de conflito de id/diretório e falha fechada.
- Referências relativas de skills listadas/carregadas pelo mesmo loader (`load_skill`/MCP), com
  caminho completo retornado ao agente.
- Metadados de build `BUILD_VERSION`, `BUILD_COMMIT`, `BUILD_COMMIT_STATUS` e `SCHEMA_VERSION`
  (ARG/ENV no Dockerfile); `/api/health` expõe `schemaVersion`, `schemaVersionBuild` e
  `commitStatus`; painel mostra esquema e status do commit.
- HSTS (`max-age=31536000; includeSubDomains; preload`) no vhost `jarvis.laytech.com.br`, validado
  localmente e no edge Cloudflare.

### Segurança

- Confinamento de caminho por `realpath` no hub de skills, bloqueio de symlink para fora,
  validação de nomes de referência e limite de 2 MiB por arquivo.
- `GET /api/skills/:id` mapeia `skill_too_large` para HTTP 413; escopos e rotas de skills
  permanecem `skills:read`, sem rota pública nova.
- Nenhum script/hook do upstream foi importado ou executado; conteúdo Markdown é tratado como
  dado não confiável.

### Corrigido

- Compatibilidade Windows/CRLF nos checksums das skills (`.gitattributes`).
- Deploy interino com metadados `unknown` foi detectado e corrigido pelo build final `4ad3ba2`
  com release/esquema/commit exatos.
- Compose ativo consolidado em `docker-compose.yml`; `docker-compose.jarvis.yml` removido.

### Operacional

- PR **#76**, merge `4ad3ba2`, tag `v1.7.8`, imagem `assistente-pessoal:4ad3ba2` + `:latest`
  (digest `sha256:de0017e8…`), container `healthy`/`restarts=0`.
- CI remoto 3/3 (Ubuntu, Windows, container); backend 616/616, frontend 109/109; teste HTTP
  externo 12 PASS / 0 FAIL / 0 WARN.

---

## [1.2.2] — Memória compartilhada local (Gigabrain)

### Adicionado

- Ferramentas de agente `gigabrain_recall` (escopo `memories:read`) e `gigabrain_remember` (escopo `memories:write`): camada de memória local persistente e compartilhada com o pacote oficial `@legendaryvibecoder/gigabrain@0.11.0` (MIT) via MCP sobre stdio.
- Store no volume persistente `data/gigabrain/` (SQLite + notas diárias + perfil do usuário). Bootstrap standalone idempotente no `container-entrypoint.sh` via `gigabrain-codex-setup` (só roda quando `data/gigabrain/config.json` ainda não existe; sem depender de agentes CLI detectados).
- Cada operação é um processo MCP efêmero com argv fixo (`spawn` sem shell; nenhum byte do chamador no shell); consulta e conteúdo entram como argumentos JSON únicos com limite de tamanho. O `command` do painel é documental — divergência é recusada.
- Chamadas são leitura/escrita de memória de próprio dono (sem fila de aprovação, como as memórias nativas); tokens de serviço precisam dos escopos `memories:*` e são checados no momento da execução.
- Resultado de recall apresentado como **evidência candidata** (fonte, escopo e data) com nota explícita ao agente; orientação de uso no system prompt (recall sob demanda, sempre por pedido explícito do usuário, meta `project` by default e `user` apenas para preferências pessoais).
- Cartão **Gigabrain (memória compartilhada)** em Configurações → Integrações; config da store restrito a `data/` (sem traversal).
- `@legendaryvibecoder/gigabrain@0.11.0` na imagem do container (linha dos agentes CLI, versão fixa).
- Testes: `tests/gigabrain.test.mjs` (8 casos: validação de config, recusas, ciclo real remember→recall com o pacote de publicação, comando alterado recusado, escopos de token).

## [1.2.1] — Integração REA (engenharia reversa de artefatos)

### Adicionado

- Ferramenta de agente `rea_analyze` (escopo `host:run`): análise estática de aplicativos JavaScript/Electron/ASAR com o REA (`rea-agents@6.5.0`, MIT), com todos os resultados acompanhados de Evidence.
- Fluxo idêntico às demais delegações no host: aprovação humana **sempre**, ação estruturada congelada (`kind: rea_analyze`) com revalidação de caminho/raízes/fingerprint no momento da aprovação.
- Executor sem shell (`spawn` com argv fixo `rea analyze-javascript-application <path> --json`); o campo `command` da integração no painel é documental — qualquer divergência é recusada.
- Gravação integral da saída em `data/rea/`: `<file>.json` (Evidence completa), `<file>.log` (saída cru em falhas/timeout) e `index.jsonl` (recibo por execução: caminho, exit, bytes, `evidence_id`, hora). Resumo devolvido ao agente é marcado como conteúdo não confiável.
- Cartão **REA (engenharia reversa)** em Configurações → Integrações (habilitar/desabilitar; caminho do alvo dentro de `data/rea/targets` por padrão, raízes configuráveis em `integrations.rea.roots`).
- Comando determinístico no chat: **`/rea /caminho/do/app`** enfileira a aprovação direto, **sem passar pelo LLM** (modelos locais pequenos têm tool-calling instável — medido: ≤2/4 com o catálogo completo). Sem provider configurado, também funciona. Mesmo portão de segurança (aprovação, fingerprint, raízes reavaliadas). Testes dedicados em `tests/rea-analyze.test.mjs`.
- `rea_analyze` no template de agente padrão (`DEFAULT_AGENT`) e orientação de uso no system prompt do chat (raiz de alvos, aprovação, `data/rea/`), para que o modelo saiba chamar a ferramenta.
- `rea-agents@6.5.0` na imagem do container (linha dos agentes CLI, versão fixa) + `procps` no runtime (o provider de ownership de processos do REA exige `ps` no PATH).
- Testes: `tests/rea-analyze.test.mjs` (7 casos: validação, aprovação, execução, negação, revalidação, recusa de comando alterado).

## [1.3.0] — Fase 3: gestão documental (TXT)

### Adicionado

- Armazenamento local **privado** de documentos (primeiro formato: **TXT**), com propriedade por administrador via a tabela `ownership` (migração v3).
- Validação de entrada: nome, tipo suportado, documento vazio, limite de tamanho (`JARVIS_MAX_DOCUMENT`, padrão 2 MB) e rejeição de conteúdo binário (NUL).
- Rotas `GET/POST/DELETE /api/documents` e `GET /api/documents/search`, com escopos `documents:read`/`documents:write`.
- Ferramenta de agente `document_search` (escopo `documents:read`), reavaliada no momento da execução.
- Página **Documentos** no painel (enviar, listar, buscar, ver e excluir).
- Documentos são tratados como **dados não confiáveis**: armazenados e devolvidos como texto, nunca executados.
- Testes: `tests/documents.test.mjs`.

## [1.2.0] — Fase 2: preferências e isolamento

- Migração v2 (só tabelas novas): propriedade de recursos, configurações pessoais/globais, configurações antigas preservadas.
- Memórias, agentes, bots, execuções, aprovações e configurações isolados por administrador (rotas, ferramentas, agendador, Telegram).
- Dados antigos sem proprietário bloqueados; atribuição explícita, atômica e auditada; bots sem proprietário não executam (`legacy_blocked`).
- O agente padrão deixou de ser criado no banco; sem agente próprio usa-se um modelo embutido.

## [1.1.2] — 2026-10-14

### Segurança

- Curinga `*` vinculado a sessão de administrador verificada e viva (registro privado em `server/auth.js`); objetos forjados são negados.
- `createServiceToken()` exige sessão verificada e rejeita `*`, escopos de administrador, desconhecidos e listas inválidas com códigos específicos.
- Rotas `session` usam `isVerifiedAdmin()`.

### Testes

- Novos testes de identidade forjada, revogação/expiração/desativação e emissão de tokens; fixtures de admin sintético substituídos por login real.

## [1.1.1] — 2026-10-14

### Adicionado

- Autenticação de administradores (máx. 2) no serviço local: sessão em cookie HttpOnly/SameSite=Strict, expiração por inatividade (30 min) e absoluta (12 h), rotação no login, revogação no servidor.
- Proteção CSRF em toda operação que altera estado (inclusive logout).
- Primeiro acesso com código de uso único (15 min) gravado em `data/bootstrap-token.txt` (permissão 0600), consumido atomicamente.
- Limite progressivo de tentativas de login por origem+conta, origem e conta, com resposta genérica.
- Tokens de serviço com escopos e revogação para MCP e scripts; autorização reaplicada em cada ferramenta.
- Identidade responsável por execução de bots; novos bots registram proprietário; bots antigos não são reatribuídos.
- Migrações versionadas com backup verificado em `data/backups/` e reversão total em caso de falha.
- Aba Segurança no painel (administradores, sessões, tokens) e telas de entrada/primeiro acesso.

### Alterado

- `/api/health` passa a expor só `ok`, `version`, `setupRequired`.
- `cli_agent` em modo de confirmação exige aprovação no painel.
- O MCP exige `JARVIS_SERVICE_TOKEN`.

## [1.1.0] — 2026-10-14

### Adicionado

- **Novas ferramentas de agente** (`server/tools.js`):
  - `context7_docs` — busca documentação atualizada de bibliotecas no **Context7** (MCP sobre HTTP).
  - `crawl_page` — extrai markdown limpo de páginas (inclusive JS) via **crawl4ai**.
  - `openhands_task` — delega tarefas de código ao agente autônomo **OpenHands**.
- **Provedor `headroom`** (proxy OpenAI-compatível local com compactação de contexto) em `server/llm.js`
  e no catálogo do painel.
- **Acesso pela rede privada Tailscale**: `scripts/tailnet-proxy.mjs` expõe API e painel no IP do
  tailnet sem abrir na LAN e sem exigir `sudo`. O painel passa a detectar o endereço do serviço pelo
  hostname da página (`src/lib/bridge.ts`), funcionando igual em `localhost` e no tailnet.
- **Origens confiáveis dinâmicas**: `scripts/start-local.sh` adiciona automaticamente o IP Tailscale e
  o nome MagicDNS a `JARVIS_ALLOWED_ORIGINS`.
- **Integrações no catálogo do painel** (`src/lib/catalog.ts`): Context7 (MCP), OpenHands, Headroom e crawl4ai.

### Corrigido

- `server/db.js`: ativa **WAL** e `busy_timeout` no SQLite, evitando `database is locked` em acessos
  concorrentes (scripts/CLI lendo o banco enquanto o serviço roda).
- `server/bots.js`: o agendador agora captura exceções — uma falha de tick não derruba mais o serviço.
- `scripts/start-local.sh`: encerra quando qualquer componente morre, para o systemd (`Restart=always`)
  reiniciar o conjunto em vez de ficar com o serviço parcialmente no ar.

### Documentação

- `INTEGRACOES-LAYTECH.md`: instalação, portas, integrações, Tailscale, substituição do OpenJarvis e rollback.
- `docs/CONFIGURACAO.md`, `docs/ARQUITETURA.md`, `docs/IMPLANTACAO.md` e `docs/VALIDACAO.md` atualizados
  com as novas ferramentas, integrações e o acesso por Tailscale.

## [1.0.2] — 2026-10-13

### Corrigido

- `server/llm.js`: `callOpenAI` passa a enviar `stream: false`. Gateways compatíveis com OpenAI
  (Omniroute, entre outros) respondem em `text/event-stream` por padrão, e o `r.json()` quebrava
  com `Unexpected token 'd', "data: {...` — a conversa falhava mesmo com o provedor OK.

### Documentação

- Primeiro uso: trocar o provedor/modelo **do agente** é passo obrigatório (ligar um provedor em
  Configurações não troca o do agente, que nasce no Ollama), e o painel deve ser aberto por
  `localhost`, não pelo IP da máquina.
- Solução de problemas: `ECONNREFUSED` em `11434` com outro provedor ligado, resposta SSE,
  “Modo demonstração” por origem não confiável, microfone `not-allowed`/`abort`/`network` por
  falta de contexto seguro, campo de API Key vazio após salvar (mascaramento esperado) e a porta
  7777 não servir páginas.

## [1.0.1] — 2026-10-13

### Segurança

- `nodemailer` atualizado de `^6.9.16` para `^10.1.0`, zerando um alerta de severidade alta que
  agrupava 15 advisories: injeção de comando SMTP via CRLF (nome do transporte, `envelope.size`,
  cabeçalhos `List-*`), entrega a domínio não pretendido por erro de interpretação e por bypass de
  IDN/punycode, leitura arbitrária de arquivo e SSRF pela opção `raw` e por `resolveContent()`,
  vazamento de credencial SMTP entre transportes pelo cache global de DNS, e vários DoS no
  `addressparser`. A v10 pede Node >=20, abaixo do mínimo do projeto (22.13), e o uso em
  `server/comms.js` (`createTransport` + `sendMail`) não mudou de contrato.

### Corrigido

- `scripts/instalar-voz.cmd` e `instalar-voz.sh`: a seleção do Python procurava só pelo launcher
  (`where py`) e, quando nenhum 3.10–3.12 estava instalado, caía no `python` do PATH — em geral
  3.13/3.14, onde o `kokoro` (`requires_python <3.13`) não instala. A `.venv` era criada e o
  `pip install` falhava no fim. Agora procuram 3.11, 3.12 e 3.10 explicitamente, abortam com
  mensagem clara se não acharem e propagam erro em cada etapa.

### Documentação

- Faixa de Python da voz corrigida de 3.10–3.11 para **3.10–3.12** (o limite vem do `kokoro`).
- Instalação: comandos de verificação por etapa (`npx vitest run`, `/api/health`), nota de que o
  `npm install` fica silencioso, recomendação de caminho de instalação e nota sobre Pythons do uv.
- Validação: resultado real em Windows 11 com Node 24 (7/7 e 6/6) e a exposição de rede do painel
  em modo `dev`.
- Implantação: exemplo completo de NSSM e de atalho em `shell:startup`; URLs apontando para este
  repositório.

## [1.0.0] — 2026-10-13

### Adicionado

- Painel web com conversa, avatar 3D, memória, agentes, bots e configurações (PT/EN/ES).
- Serviço local Node.js (`server/`) com SQLite embutido e chaves cifradas.
- Provedores: Ollama, Anthropic, OpenAI, HuggingFace, Omniroute, OpenCode Go, OpenRouter, Groq, Gemini, OpenWebUI, compatível com OpenAI.
- Integrações: Claude Code, Codex, OpenCode, Hermes, OpenClaw, Odysseus, OpenWebUI, servidor MCP para Claude Desktop.
- Voz: navegador, Kokoro local, XTTS-v2 com voz clonada, ElevenLabs.
- Ativação por palmas duplas, nome do agente, atalho e apertar para falar.
- Bots autônomos com agenda, intervalo, arquivo, mensagem e frase de voz.
- Gmail/Outlook (IMAP/SMTP), agenda ICS, Telegram, WhatsApp, Signal.
- Scripts de instalação para Windows e Linux; CI em Ubuntu e Windows.

## - 2026-10-14

### ✨ Adicionado

- **Interface Web Imersiva:** Painel construído com React, TanStack e Tailwind CSS rodando por padrão em `http://localhost:8080`.
- **Núcleo Holográfico 3D:** Renderização de avatar interativo utilizando Three.js que reage visualmente aos estados de áudio (escutando, pensando, falando).
- **Mecanismos de Ativação Multi-Modais:** Suporte para ativação via palmas duplas (calibráveis), palavra de ativação (_Wake Word_ "Jarvis"), atalho de teclado `Ctrl+Shift+J` e _Push-to-Talk_.
- **Clonagem de Voz Local/Nuvem:** Integração nativa com XTTS-v2 (local via Python) e ElevenLabs (nuvem).
- **Ecossistema de IA Híbrido:** Suporte extensível para Ollama (100% offline), Anthropic, OpenAI, Gemini, Groq, OpenRouter e qualquer provedor compatível com a API da OpenAI.
- **Protocolo MCP:** Integração de agentes externos via Claude Desktop (Model Context Protocol).
- **Memória Semântica:** Armazenamento de fatos e notas utilizando busca vetorial local baseada em embeddings (Ollama ou OpenAI).
- **Canais de Comunicação:** Módulos de integração integrados para Gmail, Outlook (IMAP/SMTP), arquivos de agenda (.ics), Telegram, WhatsApp Cloud API e Signal.

### ⚙️ Modificado

- **Arquitetura de Banco de Dados:** Migração para o motor SQLite embutido do Node.js 22+, eliminando a necessidade de compilação nativa no host e simplificando o processo de instalação.

### 🔒 Segurança

- **Isolamento de Rede:** Restrição rígida de escuta do serviço local apenas para a interface de loopback (`127.0.0.1`), recusando origens externas por padrão.
- **Criptografia de Dados:** Implementação de algoritmo AES-256-GCM para cifragem de chaves e dados sensíveis persistidos no diretório `data/`.
- **Ações do Host Protegidas:** Sistema de execução de comandos locais vem desligado por padrão, operando sob uma lista de permissões estrita (_whitelist_) e registro em log de auditoria.

---

_Nota: Os lançamentos anteriores a este marco estão consolidados na árvore de commits do Git._
