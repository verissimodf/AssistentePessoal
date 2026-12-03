# Validação

## Modernização Kayla — Sprint 0 + Fases 1, 2 e 3 (2026-12-02, schema v44)

Consolidação integrada na branch `develop` (Git Flow a partir de `main @ bb4f400`):

| Marco | Branch / Schema | Entregáveis Principais | Verificação |
| --- | --- | --- | --- |
| **Sprint 0 (P0)** | `feature/sprint0-estabilizacao-p0` (v42) | Vitest Node 26 + 20 erros `tsc`, Ownership 40/40, Secret Crypto, 3 bugs Calendar/OAuth + `read_calendar`, Knowledge Hub FTS5/415/tags, Graceful Shutdown, OTel opcional, `cli-doctor` read-only, Compose hardening, `ping()` cache, `stopSpeaking()`, `h-screen` nas 20 rotas | Backend 1.176/1.176 · Vitest 37/37 (222) · `tsc` 0 · `lint` 0 · Gate 5/5 unânime |
| **Fase 1 (Cockpit HUD + Comms)** | `feature/fase1-cockpit-hud-comms` (v42) | Streaming NDJSON token-a-token, Cockpit 3-painéis (`react-resizable-panels`), `TelemetryBar`, `ToolCallCard`, `ContextDrawer` (TanStack Query), `CommandPalette` 27 rotas, marca **Kayla**, `i18n` lazy (`en`/`es`), sync bidirecional Google/Outlook/CalDAV + MIME multipart | Backend 1.189/1.189 · Vitest 38/38 (228) · `tsc` 0 · `lint` 0 · Gate 5/5 unânime |
| **Fase 2 (Conhecimento & Grafo v43)** | `feature/fase2-knowledge-graph-v43` (**v43**) | `kh_entities` + FTS5 unificado (`kh_entities_fts`, `documents_fts`), `server/knowledge-graph.js`, GraphRAG 1-hop (`khSearch`/`recall`), `Float32Array` cache, ponte OCR Stirling-PDF, pipelines 1-clique (Research→Notebook, Crawl4AI→Notebook), `KnowledgeGraphCanvas` + `RelationshipMatrix` reais (0 SVG decorativo) | `fase2-knowledge-graph.test.mjs` + regressão 105/105 · Vitest 39/39 (230) · `tsc` 0 · `lint` 0 |
| **Fase 3 (Estúdio & Modularização v44)** | `feature/fase3-studio-modularizacao` (**v44**) | Remoção de 4 arquivos Python mortos (2.281 LOC), migração v44 (`montage_jobs` + `moneyprinter_jobs` em SQLite), consolidação Estúdio, `openfilm_*` em `auth.js`, roteador modular `server/routes/knowledge-graph.js` + `src/lib/bridge/knowledge-graph.ts`, sincronização de `AGENTS.md` e `docs/` | `fase3-studio-persistence.test.mjs` + `migrations` + `http-auth` + `tool-scope-consistency` + Vitest + `tsc` + `lint` + `vite build` |

## Release 1.13.x — provas duráveis, cancelamento confiável e Node 26 (2026-11-29/30)

Resultados da 1.13.0 publicada (merge `5bb852e`) no Node local (v22.22.2), salvo indicação diferente; a última linha registra a validação do hotfix 1.13.1 (publicado como tag `v1.13.1`).

| Área | Comando | Resultado |
| --- | --- | --- |
| Backend | `node --test` sobre 149 arquivos (exclui `tests/lote1-lifecycle-freellm.test.mjs`, que executa `scripts/stop-services.mjs` real e não roda no host compartilhado) | **1159/1159 PASS** |
| Frontend | `npx vitest run` (36 arquivos) | **217/217 PASS** |
| Tipos | `npx tsc --noEmit` | **20 erros pré-existentes**, idênticos à base (`diff` base×diff = vazio) |
| Lint | `npx eslint` sobre os arquivos alterados | **PASS** (0 problemas) |
| Build | `npm run build` | **PASS** |
| Smoke container | `docker run --network none` (imagem candidata) | `/api/health` 200, `ok=true`, schema 41, Node `v26.13.1` |
| Backup pré-migração | cópia `cp -a` do volume + `PRAGMA integrity_check` + SHA-256 | schema 38, `ok`, chave presente, cópia byte-idêntica |
| Ensaio de migração | imagem candidata sobre **cópia** isolada, sem rede | v38→v41, 0 violações de `foreign_key_check`, admins preservados, backup v38 verificado criado pelo migrador |
| Ensaio de rollback | banco v38 (do backup do migrador) + imagem `1.12.1`, sem rede | `/api/health` 200, schema 38, admins preservados |
| Deploy local 1.13.0 | `docker compose up -d` | API HTTP 200, schema 41, commit `5bb852e`; rotas protegidas 401 sem sessão. O STT estava em execução, sem `healthy` comprovado |
| Hotfix candidato, não implantado | testes focados de `resolveApproval` e workflows | **43/43** Node local; **40/40** Node 26 em container. A execução mais ampla em Node 26 teve 42/43: teste de cancelamento externo recusado pela política para loopback |

Limitações conhecidas registradas em `tasks/lessons.md` e
[`workflow-recovery-conservador.md`](workflow-recovery-conservador.md): recovery automático de
órfãos `running` exige lease persistente; evento `master_key.created` pode faltar se houver crash
entre a criação da chave e a abertura do banco; aprovações legadas sem prova permanecem bloqueadas.

## Remediação P1 + governança — PR #105 (2026-11-14)

Escopo: os dois achados P1 (Conselho e TTS ReDoS) e a reconciliação documental. Branch
`fix/security-p1-2026-11-14`, em cima de `develop`.

| Área | Comando | Resultado |
| --- | --- | --- |
| Backend | `node --no-warnings --test tests/*.test.mjs` (123 arquivos versionados) | **1017/1017 PASS** |
| Frontend | `npx vitest run` (31 arquivos) | **199/199 PASS** |
| Tipos | `npx tsc --noEmit` | **0 erros** |
| Lint | `npm run lint` | **PASS** |
| Avaliação | `npm run eval:agents` | **PASS** (exit 0) |
| Build | `npm run build` | **PASS** |
| Container | `docker build` + `scripts/verificar-imagem-release.sh` | **PASS** (versão 1.12.0, schema 37, API e painel 200) |
| Fluxo autenticado | container efêmero próprio (setup → login → skills → rascunho → `test-connection` → `tts`) | **PASS** |
| Dependências | `npm audit` (raiz e `server/`) | **0 vulnerabilidades** |

Observações de escopo:

- A suíte local inclui `tests/engineering-phase1.test.mjs`, que **não está versionado** (trabalho em
  andamento) e por isso não entra no CI nem na contagem acima.
- O runner do GitHub Actions não executou nenhum job nesta conta (0 steps, 0 ms faturáveis, sem
  runner atribuído) tanto na PR quanto em `develop`; a validação acima é local e reprodutível.

## Auditoria independente — release 1.11.0 (2026-11-03)

Reprodução integral da suíte a partir do código físico, sem confiar nos números publicados.

| Área       | Comando                                                       | Resultado                                                                                                      |
| ---------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Backend    | `node --no-warnings --test ../tests/*.test.mjs` (94 arquivos) | **867 testes**: 863 PASS, 0 FAIL, 4 SKIP (store Gigabrain não inicializada no ambiente)                        |
| Frontend   | `npx vitest run` (31 arquivos)                                | **198/198 PASS**                                                                                               |
| Tipos      | `npx tsc --noEmit`                                            | **0 erros**                                                                                                    |
| Avaliação  | `npm run eval:agents`                                         | **6/6 cenários PASS** (88 verificações)                                                                        |
| Lint       | `npx eslint src`                                              | **0 problemas** — após alinhar `eslint-plugin-prettier`/`typescript-eslint` ao ESLint 9                        |
| Build      | `npx vite build` (client)                                     | **PASS**; SSR não executável no sandbox da auditoria (EPERM de `unlink` no mount)                              |
| Auditoria  | `npm audit` (raiz) / `npm audit` (server)                     | 14 moderadas **somente em toolchain de desenvolvimento** / **0 vulnerabilidades** em runtime                   |
| Smoke HTTP | `index.js` + setup/login/me/memories                          | `/api/health` 200 (`schemaVersion 28`), rota protegida 401 sem sessão, login grava `HttpOnly; SameSite=Strict` |

Composição do total: 859 testes da reprodução integral + 8 de `tests/rate-limit.test.mjs` (F-004).
Depois do limitador entrar no choke point, os **48 arquivos que sobem o `createApp`** foram
reexecutados individualmente: todos passaram, inclusive `conversations` (19/19) e
`agent-loop-e2e` (11/11), que são os que mais chamam rota da classe `llm`.

Observações desta reprodução: a suíte backend é sequencial e leva ~25 min somados por arquivo
(arquivos individuais variam de 0 s a 85 s, `auth.test.mjs` ~250 s); `JARVIS_COOKIE_SECURE` vazio
mantém o cookie sem `Secure` (comportamento documentado, com aviso no boot em `NODE_ENV=production`).

## Release 1.10.0 (2026-10-30)

- Backend **688/688** (incluindo 7 novos em `tests/chat-stream.test.mjs`: authz do stream, recusa
  do formato legado, status HTTP em validação pré-stream, persistência/idempotência idênticas ao
  `/api/chat`, reflex "jev" e fallback, erro de provedor estruturado e citações persistidas via
  `document_search`).
- Sem migração nova (schema permanece **19**); `/api/health` em produção confirmou
  `ok`, `version 1.10.0`, `commit 2a3085f`, `schemaVersion 19` e `commitStatus Registrado`.
- Build e deploy da imagem `assistente-pessoal:1.10.0` com evidências do deploy em
  `ee3d126`. Smoke: streaming NDJSON com eventos `reflex`/`progress`/`final` e `/api/chat`
  intocado como fallback.

## Release 1.9.3 (2026-10-28)

Atualizado em 2026-10-28 para a publicação de 1.9.3. Distingue testes automatizados, smoke de
imagem, validação do deploy e validação pendente contra provedores externos.

## Verificações da release implantada

| Área                   | Verificação                                                                      | Resultado                                                                              |
| ---------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Backend                | `node --no-warnings --test ../tests/*.test.mjs` (via `npm --prefix server test`) | **681/681 PASS**                                                                       |
| Migrações v16–v18      | backup, preservação de linhas, ownership, constraints e rollback                 | **PASS**                                                                               |
| Fila/scheduler         | idempotência, concorrência, atraso em disputa e recovery conservador             | **PASS**                                                                               |
| Retenção               | desativada por padrão, isolamento por dono, quarentena, restore e purga          | **PASS**                                                                               |
| OAuth                  | PKCE/state one-use, segredo cifrado, ownership, disconnect e buscas de metadados | **PASS com mocks**                                                                     |
| STT API                | assinatura/MIME, limite de tamanho, adapter e erros genéricos                    | **PASS com mocks**                                                                     |
| STT operacional        | whisper.cpp CPU, modelo small e transcrição WAV pública via rede interna         | **PASS**, HTTP 200; transcrição de referência reconhecida                              |
| TTS operacional        | Adaptador do Assistente → `xtts-service`, voz `jarvis-ptbr`                      | **PASS**, HTTP 200, WAV/RIFF de 137.804 bytes; health `modelLoaded=true`, `device=cpu` |
| Segurança da ponte TTS | caminho de amostra fora de `data/voices/`                                        | **PASS**, rejeitado com HTTP 400 `invalid_voice_sample`                                |
| Frontend               | `npm test`                                                                       | **110/110 PASS** (22 arquivos)                                                         |
| Avaliação agêntica     | `npm run eval:agents`                                                            | **86/86 PASS** em seis cenários offline                                                |
| Tipos                  | `npx tsc --noEmit`                                                               | **sem erros**                                                                          |
| ESLint/Prettier        | `npm run lint`                                                                   | **PASS**, 0 erros e 0 avisos                                                           |
| Build frontend/SSR     | `npm run build`                                                                  | **PASS**; avisos existentes de chunk >500 kB, Vite e `vite-tsconfig-paths`             |
| Docker STT             | `docker compose --profile stt build stt` e inicialização                         | **PASS**, não-root, sem porta publicada, zero reinícios no smoke                       |
| Compose                | `docker compose --profile stt config --quiet`                                    | **PASS**                                                                               |
| Modelo STT             | revisão `5359861c739e955e79d9a303bcbc70fb988958b1`                               | SHA-256 `1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b`             |

## Evidência histórica do deploy 1.9.2

| Item               | Resultado observado                                                                                                                                        |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit publicado   | `02519578f2ea3877949cee67d9bdf9222457945e` em `origin/main`                                                                                                |
| Imagem             | `assistente-pessoal:1.9.2`; ID `sha256:d19178dc4d270bacb6ca1e441baaaa36e94237220b40a3019b132344480602e8`                                                   |
| Build              | `2026-10-28T01:34:21Z`; `commitStatus=Registrado`; schema 18                                                                                               |
| Container          | `running`, `healthy`, reinícios 0                                                                                                                          |
| Health API         | HTTP **200**, versão `1.9.2`, SHA completo esperado, `setupRequired=false`, schema 18                                                                      |
| Painel             | HTTP **200**, servido pela porta interna 8090                                                                                                              |
| Release image gate | labels, `build-info`, health e painel **PASS**                                                                                                             |
| OpenHands          | `GET /server_info` com `X-Session-API-Key` HTTP **200** após recriação; chave persistida bate com a chave gerada sem exibir nenhum valor; health `healthy` |
| Headroom           | imagem `0.42.0`, `/health` **200**, `/v1/models` **200** (9 modelos), chat sintético `qwen2.5:7b` **200**                                                  |
| CLIs               | binários Claude Code, Codex e OpenCode presentes; versões conferidas; roteamento OpenAI, Anthropic e provider OpenCode configurados                        |
| Serviços           | Headroom e OpenHands `healthy`, reinícios 0                                                                                                                |
| Arquivos secretos  | `.env` raiz e `.env` do Headroom modo `0600`; ambos ignorados/não versionados                                                                              |

A chamada real `POST /api/conversations` do Agent Canvas não foi executada; o contrato foi validado
por teste de unidade com servidor stub, enquanto a comunicação local foi validada por endpoint
autenticado de leitura. O fluxo de produção continua protegido por aprovação no painel.

## Candidata de segurança Playwright — 2026-10-28

Validada em projeto Compose separado `jarvis-browser-candidate`; não usa dados nem rede Docker de
produção. Evidência executada:

| Item                                  | Resultado observado                                                                                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Imagens candidatas                    | `assistente-pessoal:browser-candidate` e `jarvis-browser-worker:playwright-1.64.1` construídas                                             |
| Browser worker                        | `running/healthy`, usuário `node`, `network_mode=none`, filesystem read-only, capabilities removidas, limite 1 GiB/128 PIDs                |
| Broker egress                         | `running/healthy`, usuário `1001:1000`, filesystem read-only, capabilities removidas, única rede `jarvis-browser-candidate_browser-egress` |
| Socket egress                         | diretório `1001:1000/0710`, socket `1001:1000/0620`; worker mount somente leitura e remoção bloqueada no smoke                             |
| App candidato                         | `running/healthy` na rede `candidate-app` (`internal: true`), sem saída externa                                                            |
| DNS/TCP direto no worker              | **BLOQUEADO** para lookup público e TCP público                                                                                            |
| Destino privado via proxy             | **BLOQUEADO** para `169.254.169.254:80`                                                                                                    |
| Navegação Chromium pública            | **PASS**, `https://example.com/` via broker; operação GET sintética                                                                        |
| Comunicação app → worker              | HTTP **200** em `/health` pelo socket Unix compartilhado                                                                                   |
| Testes focados de navegador           | `node --test tests/browser-tool.test.mjs tests/browser-egress-proxy.test.mjs`                                                              | **33/33 PASS**                                                                               |
| Smoke Playwright/Chromium             | `rtk docker exec jarvis-browser-candidate-browser-worker-1 node /app/scripts/browser-network-smoke.mjs`                                    | **PASS**: mutação de socket, socket de controle, TCP/DNS direto e destino privado bloqueados |
| Healthchecks após recriação candidata | `rtk docker compose -f deploy/browser-candidate/compose.yml ps --all` e GET `/health` no socket pelo app                                   | app, broker e worker **healthy**; socket **HTTP 200**                                        |
| Container ativo                       | permaneceu `assistente-pessoal:1.9.2`, `running/healthy`, na `CNC_APP_PROD_01`; não foi recriado                                           |

O smoke de rede foi executado no worker real. O smoke de integração executou Chromium real no
contexto da aplicação: `https://example.com/` concluiu e uma tentativa para `example.org`, enquanto
o worker recebeu uma allowlist local vazia, foi bloqueada pelo broker (`{"publicPage":"ok","brokerAllowlist":"blocked"}`). O broker registra grants de curta duração pelo socket privado `policy.sock`, inacessível ao worker; diretório `1001:1000/0710`, socket `1001:1000/0620`, e o worker confirmou que não tem esse socket montado. O smoke do worker retornou
`{"egressSocketMutation":"blocked","policyControlIsolation":"blocked","directTcp":"blocked","directDns":"blocked","privateTarget":"blocked"}`.

Validações adicionais do hardening antes da publicação: backend **681/681**, frontend **110/110**,
ESLint sem erros, TypeScript sem erros, build frontend/SSR concluído e os dois Compose
(`browser-candidate` e profile principal) validados. Naquele momento, somente a candidata foi
recriada; o container ativo permaneceu em 1.9.2 e `browser_enabled=false`.

**Estado:** a lacuna de enforcement da allowlist no broker foi fechada e validada na candidata. A
capacidade continua opt-in; a release 1.9.3 foi publicada e implantada conforme a seção seguinte,
sem habilitar a integração em produção.

## Deploy de produção 1.10.0 — 2026-10-30

| Item                | Evidência pós-deploy                                                                                                                                                                                                                                   |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Commit da imagem    | `2a3085f50944aca581c4405b9e8b5b34a4d93cbf` (`main`, `v1.10.0` em `origin/main`)                                                                                                                                                                        |
| Imagem              | `assistente-pessoal:1.10.0`; ID `sha256:bf877ef8623905f4b9265dba8961c585da8fe9cd68e08590aa9ad35982ffa3c3`                                                                                                                                              |
| Build               | `2026-10-30T15:26:24Z`; schema de build 19; `commitStatus=Registrado`                                                                                                                                                                                  |
| Gate de imagem      | `scripts/verificar-imagem-release.sh`: labels, build-info, API health e painel **APROVADOS**                                                                                                                                                           |
| Migração            | **nenhuma** — schema permanece 19; novos dados (`citations`/`reflex`) em `conversation_messages.meta` (JSON livre, v13+)                                                                                                                               |
| Backup externo      | `/opt/laytech-ai/jarvis-data-backups/manual-2026-10-30T12-26-18-792Z-pre-1.10.0`: cópia `VACUUM INTO` verificada pela rotina `backupAndVerify` do próprio servidor + `master.key`; manifesto SHA-256 conferido, diretório `0700`, banco e chave `0600` |
| Container           | `assistente-pessoal:1.10.0`, `running/healthy`, reinícios **0**                                                                                                                                                                                        |
| API e painel        | `/api/health` HTTP **200** com `version 1.10.0`, `commit 2a3085f`, `schema 19`, `setupRequired=false`; painel HTTP **200** via nginx                                                                                                                   |
| Banco após deploy   | schema 19, `integrity_check=ok`, `foreign_key_check=0`; 1 admin preservado                                                                                                                                                                             |
| Novas rotas         | `POST /api/chat/stream` **verificada no choke-point**: sem sessão → `401 {"error":"unauthenticated"}` (NDJSON nunca aberto)                                                                                                                            |
| `/api/chat`         | intocado (formato legado `messages` e fluxo persistente idênticos; fallback do painel)                                                                                                                                                                 |
| Rollback disponível | Imagem anterior `assistente-pessoal:1.9.3` preservada localmente; backup externo acima                                                                                                                                                                 |

O deploy recriou apenas o serviço `assistente` (`up -d --no-build`); os volumes de dados e a rede
persistente foram mantidos. O profile Playwright segue opt-in (`browser_enabled=false`). Streaming
NDJSON usa `x-accel-buffering: no` para atravessar o Nginx sem buffer; o JEV Reflex fica
desligado por padrão (opt-in por administrador em Configurações → Preferências). Evidências são
verificações pontuais de 30/10/2026.

## Deploy de produção 1.9.3 — 2026-10-28

| Item                | Evidência pós-deploy                                                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Commit da imagem    | `c0d14f4d1abb21333b178cfbf3dd10f856260541` (`main`, publicado em `origin/main`)                                                                    |
| CI                  | GitHub Actions run `40636274764`: jobs Ubuntu, Windows e Container concluídos com sucesso                                                          |
| Imagem              | `assistente-pessoal:1.9.3`; ID `sha256:045258363946c7eda7c72dc20745649b49b9468e9354d2f6fcedfe0fa540f136`                                           |
| Build               | `2026-10-28T05:09:05Z`; schema de build 19; `commitStatus=Registrado`                                                                              |
| Gate de imagem      | `scripts/verificar-imagem-release.sh`: labels, build-info, API health e painel **APROVADOS**                                                       |
| Migração            | v18 → v19 executada; backup verificado automaticamente antes da migração                                                                           |
| Backup externo      | `/opt/laytech-ai/jarvis-data-backups/manual-2026-10-28T05-16-09-253Z-pre-v19`; manifesto SHA-256 conferido, diretório `0700`, banco e chave `0600` |
| Ensaio de migração  | Cópia isolada do backup com rede desabilitada: schema 19, `integrity_check=ok`, zero violações FK e contagens preservadas                          |
| Container           | `assistente-pessoal:1.9.3`, `running/healthy`, reinícios 0                                                                                         |
| API e painel        | `/api/health` HTTP **200**, versão/commit/schema 1.9.3/c0d14f4/schema 19, `setupRequired=false`; painel HTTP **200**                               |
| Banco após deploy   | schema 19, `integrity_check=ok`, `foreign_key_check=0`; 1 admin, 0 approvals, 0 approval actions antes/depois                                      |
| Navegador           | `browser_enabled=false`; serviços do profile `browser` não iniciados                                                                               |
| Rollback disponível | Imagem anterior `assistente-pessoal:1.9.2` preservada localmente; backup pré-v19 acima                                                             |

O deploy recriou apenas o serviço `assistente`; os volumes de dados e a rede persistente foram
mantidos. O profile Playwright segue opt-in. As evidências são verificações pontuais executadas em
28/10/2026, não monitoramento contínuo.

## Histórico do deploy 1.9.1

| Item               | Resultado observado                                                                                            |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| Commit publicado   | `80b3f65c81a53854e8f3dc9776c7c13f27c5732d` em `origin/main`                                                    |
| Imagem             | `assistente-pessoal:1.9.1`; manifest `sha256:77d96b77d4531182c79456b36d75c621fa1e8d369fb0ac26a384af0093a5100b` |
| Build              | `2026-10-27T23:48:20Z`; `commitStatus=Registrado`; schema de build 18                                          |
| Container          | `running`, `healthy`, `restarts=0`                                                                             |
| Health API         | HTTP **200**, versão `1.9.1`, SHA completo esperado, `setupRequired=false`, schema/build `18`                  |
| Painel             | HTTP **200**, HTML servido pela porta interna 8090                                                             |
| Banco              | schema **18** mantido; `integrity_check=ok`; `foreign_key_check=0`; não houve migração nesta versão            |
| Release image gate | `scripts/verificar-imagem-release.sh`: labels, `build-info`, health e painel **PASS**                          |
| TTS runtime        | adaptador local conectado ao container XTTS existente, dispositivo CPU, modelo carregado após síntese          |
| XTTS               | imagem preexistente `xtts-service-xtts-service`, health `healthy`, `restarts=0`; não foi reconstruída          |
| STT                | whisper.cpp permanece ativo na rede interna; smoke HTTP 200 com WAV público                                    |

O unit `jarvis.service` estava inativo antes da recriação. O deploy usou Compose com perfil `stt`,
recriou somente `assistente` e manteve o volume persistente. A imagem foi construída em modo release
com `BUILD_VERSION=1.9.1`, SHA publicado, `SCHEMA_VERSION=18` e `RELEASE_BUILD=1`. O backup verificado
da migração anterior v15→v18 continua disponível em
`/app/data/backups/jarvis-2026-10-27T23-09-38-162Z-v15.db`; a release 1.9.1 não alterou o schema.

## Pendências externas

- **OAuth real: BLOCKED-CONFIGURATION.** `.env` não contém Client ID, Client Secret ou Redirect URI
  para Google nem Microsoft. O cadastro do app, callback HTTPS exato, consentimento e conta de
  teste precisam ser configurados pelo operador. Mocks não provam consentimento, refresh nem envio
  real. O envio continua opcional, com confirmação humana D9.
- O teste STT usou amostra pública em inglês do repositório whisper.cpp, não uma gravação pessoal.
  Qualidade de português, latência em hardware de menor capacidade e experiência real pelo browser
  ficam para validação opt-in do operador.
- Lint: os nove usos explícitos de `any` foram substituídos por contratos tipados, os três `catch`
  agora documentam falhas esperadas de SpeechRecognition e as 16 advertências foram eliminadas na
  validação anterior; os arquivos alterados nesta fase também passam no lint.
- OpenHands Agent Canvas e Headroom: estado atualizado e evidências operacionais no documento
  [`INTEGRACOES-AGENT-CANVAS-HEADROOM-2026-10-27.md`](INTEGRACOES-AGENT-CANVAS-HEADROOM-2026-10-27.md).
- `.remember/**` é estado local ignorado pelo Git e excluído explicitamente do ESLint; seu conteúdo
  não foi editado nem adicionado ao repositório.
- O build aponta chunk JavaScript acima de 500 kB. Otimizar divisão de bundles requer medição de
  carregamento e fica fora da conclusão funcional desta release.

O smoke STT foi realizado com o servidor Whisper CPU e interface HTTP multipart documentados pelo
[projeto oficial whisper.cpp](https://github.com/ggml-org/whisper.cpp/blob/21ba6d269a02c14309355cb96822db6058d4cf48/examples/server/README.md).

## Segurança e dados

Não foi enviado e-mail real, não foram consultados corpos de e-mail de usuário e nenhuma gravação
pessoal foi usada. Áudios STT são validados e mantidos apenas em memória no serviço da aplicação; o
serviço whisper usa `/tmp` efêmero para conversão. Retenção continua desativada até ativação por
administrador. Backups antigos podem conter memórias até a expiração normal desses backups.
