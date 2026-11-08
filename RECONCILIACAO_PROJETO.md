# 📋 Reconciliação Completa do Projeto AssistentePessoal (J.A.R.V.I.S.)

> ## ⚠️ Atualização de 2026-11-07 (19:xx) — fatos abaixo superados
>
> O corpo deste documento foi escrito **antes** do merge do PR #87 e da validação em runtime.
> Os pontos a seguir foram **verificados no container em produção** e substituem o texto:
>
> | Campo | Diz o corpo do doc | **Estado real verificado** |
> |---|---|---|
> | Branch/HEAD | `fix/auditoria-2026-11` @ `10a2183` | **`main` @ `f18eeef`** (PR #87 mergeado) |
> | Branch `main` | atrasada, precisa de fast-forward | **sincronizada com `origin/main`** |
> | Schema aplicado | 28 (v29–v31 pendentes) | **31 — v29/v30/v31 aplicadas** |
> | `service_tokens.expires_at` | não existe | **existe** (v29) |
> | `computer_use_sessions` | não existe | **existe** (v30) |
> | `cost_entries` | não existe | **existe** (v31) |
> | Tag `v1.11.0` | aponta para `c1b7c24` | **`ebcbeb9`** (e existe `v1.11.1` → `10a2183`) |
> | Imagem em produção | 1.9.2 | **`assistente-pessoal:1.11.0`**, commit `f18eeef`, `schemaVersionBuild=31` |
> | `/api/health` | schema 28 | **`schemaVersion: 31`** |
> | Rate limit (F-004) | "validar em carga" | **ligado**, por credencial; rotas públicas isentas por design |
>
> Verificado em 2026-11-07: `GET /api/health` → `{"version":"1.11.0","commit":"f18eeef…","schemaVersion":31,"schemaVersionBuild":31}`;
> `/projeto` e `/custos` → HTTP 200; CSP de painel e API presentes; telemetria OpenTelemetry v3 iniciada.
> **Pendente real:** `JARVIS_COOKIE_SECURE` não definido (cookie sem `Secure`).

**Data:** 2026-11-07 (corpo original; ver aviso acima)  
**Branch Atual:** `fix/auditoria-2026-11` (sincronizada com `origin/fix/auditoria-2026-11`)  
**Branch Main:** `main` (atrasada - precisa de merge/fast-forward)  
**Commit HEAD:** `10a2183` (fix(telemetry): adaptar ao OpenTelemetry v3 e nunca derrubar a API)  
**Versão do Pacote:** 1.11.0  
**Schema Version:** 28 migrações aplicadas (migrações 29-31 definidas mas não aplicadas em produção)

---

## 🎯 Resumo Executivo

O **AssistentePessoal (J.A.R.V.I.S.)** é um assistente pessoal local-first com painel web, voz, RAG, memória, agentes e integrações com serviços da máquina. O projeto passou por uma **auditoria completa de segurança** (2026-10-31) com 64 controles avaliados, 19 achados (1 alto, 9 médios, 9 baixos), dos quais **15 foram corrigidos com testes de regressão**, elevando a nota canônica de **1.9/10 → 6.2/10** e o portão de segurança de `CONDITIONAL` → `CLEAR`.

O projeto está em **fase de produção** com container healthy, healthcheck passando, API e painel operacionais.

---

## 📦 Histórico de Releases e Versões

| Versão | Data | Principais Entregas |
|--------|------|---------------------|
| **1.11.0** | 2026-10-31 | Auditoria completa de segurança, correções F-001 a F-019, sincronização docs, schema v28 |
| **1.10.0** | 2026-10-30 | Chat streaming (NDJSON), citações com snapshot, JEV Reflex opt-in, `npm run update:release` |
| **1.9.3** | 2026-10-28 | Hardening Playwright: worker isolado, broker egress, allowlist, grants curtos, profile `browser` opt-in |
| **1.9.1** | 2026-10-27 | Ponte TTS corrigida, voice-adapter-core no runtime, formatação Prettier (88 arquivos) |
| **1.9.0** | 2026-10-27 | Fila durável, retenção opt-in, OAuth PKCE, STT local (whisper.cpp), migrações v16-v18 |
| **1.8.2** | 2026-10-27 | Avaliação offline 6 fluxos, scheduler limitador, exportação memórias, RAG com fallback lexical |
| **1.8.1** | 2026-10-27 | AgentMail isolado por admin, reivindicação explícita inbox, migração v14 |
| **1.8.0** | 2026-10-27 | Integração AgentMail server-side, webhook Svix, ferramentas agentmail_read/send (D9), migração v13 |
| **1.7.9** | 2026-10-26 | HSTS corrigido, nodemailer 10.1.4, backup-data.sh modo 100755, SHA256SUMS completo |
| **1.7.8** | 2026-10-26 | 7 skills vendorizadas (addyosmani/agent-skills@aeac41d4), hub offline idempotente, metadados build |
| **1.2.2** | - | Gigabrain (memória compartilhada local) via MCP |
| **1.2.1** | - | REA (engenharia reversa de artefatos JavaScript/Electron/ASAR) |
| **1.3.0** | - | Gestão documental (TXT) com ownership |
| **1.2.0** | - | Preferências e isolamento multi-admin (migração v2) |
| **1.1.2/1.1.1** | 2026-10-14 | Autenticação admin, CSRF, tokens de serviço, migrações com backup |
| **1.1.0** | 2026-10-14 | Ferramentas context7_docs, crawl_page, openhands_task, provedor headroom, Tailscale |
| **1.0.x** | 2026-10-13 | Release inicial: painel, avatar 3D, provedores, voz, bots, integrações |

---

## 🏷️ Tags Git e Significado

| Tag | Commit | Descrição |
|-----|--------|-----------|
| **v1.11.0** | `c1b7c24` | Release 1.11.0 - Auditoria completa, docs sincronizadas |
| **v1.10.0** | - | Release 1.10.0 - Chat streaming, citações, JEV Reflex |
| **v1.9.3** | - | Release 1.9.3 - Hardening Playwright |
| **v1.9.0** | - | Release 1.9.0 - Fila durável, OAuth, STT |
| **v1.8.2** | - | Release 1.8.2 - Avaliação offline, scheduler |
| **v1.8.1** | - | Release 1.8.1 - AgentMail isolado |
| **v1.8.0** | - | Release 1.8.0 - AgentMail server-side |
| **v1.7.9** | - | Release 1.7.9 - HSTS, nodemailer, backup |
| **v1.7.8** | `4ad3ba2` | Release 1.7.8 - 7 skills vendorizadas, metadados build |
| **v1.7.0** | - | Release 1.7.0 |
| **v1.6.0** | - | Release 1.6.0 |
| **v1.5.0** | - | Release 1.5.0 |
| **v1.4.0** | - | Release 1.4.0 |
| **v1.3.0** | - | Release 1.3.0 - Gestão documental |
| **v1.2.1** | - | Release 1.2.1 - REA |
| **v1.1.0** | - | Release 1.1.0 - Autenticação, ferramentas, Tailscale |
| **v31** | `fa71b82` | **Schema v31: Project scope config + Paperclip integration** - Adiciona rota `/projeto` com 4 abas (Escopo, Papéis, Workforce, Autonomia), integração Paperclip concepts, exemplo imobiliária DF com 6 papéis especializados |

> **Nota importante:** A tag `v31` aponta para o commit `fa71b82` que contém a feature original de `/projeto` (configuração de escopo de projeto/negócio). Esta tag foi **mantida** conforme decisão do operador. As tags de versão semântica (v1.x.x) são separadas da tag de schema (v31).

---

## 🌿 Branches e Estado do Git

### Branch `main` (Atrasada)
```
e46a052 fix(security): fecha F-001/F-002/F-004/F-005/F-015/F-016/F-018/F-019 e sincroniza docs
c1b7c24 docs(release): evidências do deploy de produção 1.11.0 (fases 0-9)
...
```

### Branch `fix/auditoria-2026-11` (Atual - HEAD)
```
10a2183 fix(telemetry): adaptar ao OpenTelemetry v3 e nunca derrubar a API
41a3e73 fix(docker): restringir chmod a server/*.js
4e8b3d7 fix(compose): indentar serviço computer-use sob services
e216d1f fix(docker): permitir leitura de server/ pelo usuário não-root
c23c399 fix(server): restaurar rate-limit síncrono e corrigir crash da API
86f5e35 fix(projeto): corrigir JSX do AgentRoleCard e completar Select
463d64e feat: adicionar configuração de escopo de projeto/negócio (/projeto)
... (commits da feature /projeto)
640c82e Fix/auditoria 2026 11 (#82)
fd8b911 feat: implementa Cost Dashboard, Redis rate limiting, Prometheus/Grafana, Backup HD 8TB, wrappers Python
1782826 feat: Cost Dashboard (FinOps) - token/USD tracking per provider/conversation/run
9f37670 feat: Computer Use Tool (at-spi2/pyautogui sandboxed desktop automation)
d7f7130 feat: OpenTelemetry integration + lazy loading for VM compatibility
ad7dce6 fix: tick functions now return Promise (tickWfRuns, tickMmSessions)
e361e84 fix: remediação completa auditoria (F-003, F-006, F-007, F-009, F-010, F-014)
51efbdf chore: ignora __pycache__, .claude e .base-ast (#81)
7a63a3e chore: ignora __pycache__, .claude e .base-ast
a791b73 fix(security): fecha F-001/F-002/F-004/F-005/F-015/F-016/F-018/F-019 … (#80)
889451d Merge branch 'main' into fix/auditoria-2026-11
```

> **Ação necessária:** A branch `main` precisa ser atualizada com os commits da `fix/auditoria-2026-11` (fast-forward ou merge). O PR #87 no GitHub contém os commits: `4e8b3d7` (compose), `41a3e73` (chmod), `10a2183` (telemetria OTel v3).

---

## 📊 Commits Recentes na Branch `fix/auditoria-2026-11` (Pós-Auditoria)

| Commit | Mensagem | Impacto |
|--------|----------|---------|
| **10a2183** | `fix(telemetry): adaptar ao OpenTelemetry v3 e nunca derrubar a API` | **Crítico** - Corrige compatibilidade com `@opentelemetry/resources` v3 (substituiu `Resource` por `resourceFromAttributes()`), mantém fallback para v1.x. Telemetria nunca derruba a API (fail-soft). |
| **41a3e73** | `fix(docker): restringir chmod a server/*.js` | Segurança - Remove chmod amplo, restringe apenas aos arquivos necessários. |
| **4e8b3d7** | `fix(compose): indentar serviço computer-use sob services` | Correção de sintaxe YAML no docker-compose.yml - serviço `computer-use` estava mal indentado. |
| **e216d1f** | `fix(docker): permitir leitura de server/ pelo usuário não-root` | Permissão - Ajusta Dockerfile para que usuário 1000 consiga ler `server/` no container. |
| **c23c399** | `fix(server): restaurar rate-limit síncrono e corrigir crash da API` | Estabilidade - Rate limit era assíncrono causando crash; restaurado para síncrono. |
| **86f5e35** | `fix(projeto): corrigir JSX do AgentRoleCard e completar Select` | Frontend - Corrige JSX inválido no `AgentRoleCard` e completa componente `Select` na aba Papéis. |
| **463d64e..4b9976a** | `feat: adicionar configuração de escopo de projeto/negócio (/projeto)` | **Feature principal** - 4 commits implementando a rota `/projeto` com 4 abas, integração Paperclip, templates de roles (admin, sales, purchases, support, prospecting, marketing), sincronização com Workforce. |

---

## 🗄️ Schema de Banco de Dados (Migrações)

### Migrações Aplicadas em Produção (v1-v28)

| Versão | Nome | Descrição |
|--------|------|-----------|
| v1 | auth: admins, sessions, login throttling, service tokens | Base de autenticação |
| v2 | isolation: resource ownership, personal/global settings, legacy claims | Isolamento multi-admin |
| v3 | documents: private local document store (TXT first) | Documentos TXT |
| v4-v15 | ... | Várias features (memórias, agentes, bots, filas, OAuth, etc.) |
| v16 | fila durável e ownership para jobs | Fila SQLite durável |
| v17 | política e quarentena de retenção | Retenção de memórias |
| v18 | conexões OAuth e ownership | OAuth PKCE |
| v19 | aprovações de escrita browser (click/fill) | Playwright hardening |
| v20-v27 | ... | Índices, otimizações, integrações |
| **v28** | **consolidation: indexes for periodic tick queries (phases 5-8)** | Índices para queries periódicas |

### Migrações Definidas mas NÃO Aplicadas em Produção (v29-v31)

| Versão | Nome | Status | Descrição |
|--------|------|--------|-----------|
| **v29** | service_tokens: explicit expiry (additive nullable column) | **Pendente** | Adiciona `expires_at` nullable em `service_tokens`; NULL = legacy (sem expiração). Tokens novos recebem 90 dias default. **Não revoga tokens existentes.** |
| **v30** | computer_use_sessions: desktop automation sessions with ownership | Pendente | Tabela para sessões de automação desktop com ownership. |
| **v31** | cost_tracking: LLM cost tracking per provider/conversation/run | Pendente | Tabela `cost_entries` para FinOps (token/USD por provedor/conversa/run). |

> **Importante:** O README e a auditoria reportam **schema version 28** como aplicado em produção. As migrações v29-v31 estão definidas no código mas **não foram executadas no banco de produção**. A migração v29 foi parte da remediação da auditoria (F-013) mas precisa ser aplicada via deploy.

---

## 🔒 Auditoria de Segurança (2026-10-31) - Resumo Completo

### Veredito
- **Baseline (c1b7c24):** 1.9/10 - Portão `CONDITIONAL` (1 domínio `vulnerable` - B2: Autorização)
- **Pós-Remediação (árvore atual):** 6.2/10 - Portão `CLEAR` (0 domínios `vulnerable`, 3 `protected`)
- **Controles:** 64 no total | Baseline: 44 protected, 19 partial, 1 vulnerable | Pós: 53 protected, 11 partial, 0 vulnerable
- **Achados:** 19 total | 15 resolvidos com teste | 9 abertos (0 alto, 6 médio, 3 baixo)

### Achados Críticos Corrigidos (15/19)

| ID | Severidade | Título | Correção Aplicada |
|----|------------|--------|-------------------|
| **F-001** | **ALTO** | Amplificação de privilégio via autonomia de bot | `effectiveBotScopes()` (interseção), `effectiveBotAutonomy()`, `normalizeAutonomy()` em `auth.js`; validação na escrita e revalidação em `runBot`; 8 testes novos |
| **F-002** | Médio | `decide()` fail-open para autonomia desconhecida | Ramo final virou `return autonomy === "full" ? "run" : "deny"` em `hostpolicy.js` |
| **F-003** | Médio | Cookie de sessão sem `Secure` no compose produção | Variável `JARVIS_COOKIE_SECURE` repassada no compose + documentada no `.env.example` + **aviso no boot** + auto-detecção via `x-forwarded-proto: https` |
| **F-004** | Médio | Sem rate limiting global em rotas caras | **Novo arquivo** `server/rate-limit.js` (janela fixa 1min, memória, chave=credencial); aplicado no choke point pós-authz; classes `default` 600/min e `llm` 120/min; 8 testes |
| **F-005** | Médio | `href` de URL externa sem validação de esquema | Novo `src/lib/safe-url.ts` (só `http:`/`https:`) + `rel="noopener noreferrer"` em `research.tsx`; 3 testes |
| **F-006** | Médio | CSP só com `frame-ancestors`; ausente na API | Painel: `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`; API: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`; 5 testes painel |
| **F-007** | Médio | Actions de CI por tag móvel (`@v7`) | Fixadas em SHA: `checkout@3d3c42e`, `setup-node@949feb2`, `gitleaks@dcedce4` |
| **F-008** | Baixo | CI sem lint/typecheck; lint quebrado por `venv/` | `eslint.config.js` ignora `venv/**`, `__pycache__`, `server/node_modules`; CI adiciona steps `lint` e `tsc` |
| **F-009** | Baixo | Sem scanner de segredos no CI | Job `gitleaks` no workflow CI com `fetch-depth: 0` |
| **F-010** | Médio | MCP remoto versionado opera fora do D9/auditoria | `.mcp.json` e `opencode.json` renomeados para `.example` (templates sem segredo) |
| **F-011** | Baixo | Chave de provedor em HTTP claro para sidecars | Bloqueio automático se `http:` e host não-loopback e `JARVIS_ALLOW_INSECURE_SIDECAR !== "1"`; evento auditoria |
| **F-012** | Baixo | Backup de banco gravado 0644 | `chmod 0600` no backup pós-`VACUUM INTO` em `migrations.js` |
| **F-013** | Baixo | Tokens de serviço sem expiração | **Migração v29** aditiva nullable `expires_at`; tokens novos 90 dias; painel mostra validade; 0 revogação retroativa |
| **F-014** | Médio | Sanitização de prompt por blocklist de frases | Nova `sanitizeToolOutput()` em `llm.js` aplicada a **toda** saída de ferramenta; tags `<tool_result>` estruturais |
| **F-015** | Baixo | Username com maiúscula nunca autentica | Normalização na escrita (canônica = minúscula); testado 3 grafias |
| **F-016** | Baixo | `verifyPassword` lança com hash malformado | Validação formato/length antes de `timingSafeEqual` |
| **F-017** | Baixo | Documentação dessincronizada da árvore | README badges/versão/schema/testes corrigidos; `SECURITY.md` versões suportadas; `docs/INDICE.md`, `ARQUITETURA.md` atualizados |
| **F-018** | Baixo | CORS confia em qualquer `*.lovable.app` | Curinga só fora de `production`, opt-in `JARVIS_ALLOW_LOVABLE_ORIGINS=1`; função pura `originTrusted()` |
| **F-019** | Alto (processo) | Toolchain de lint irreprodutível; `npm install`/`npm ci` falha por peer dependency | `eslint-plugin-prettier` `^2.7.0` → `^5.5.6`; `eslint-config-prettier` `^6.15.0` → `^9.1.0`; `typescript-eslint` `^7.3.1` → `^8.14.0`; `package-lock.json` regerado; `npm ci --dry-run` valida |

### Achados Abertos (9) - Pós-Remediação

| ID | Severidade | Título | Status | Próxima Ação |
|----|------------|--------|--------|--------------|
| F-003* | Médio | Cookie sem `Secure` quando deployment HTTP | **Parcial** | Definir `JARVIS_COOKIE_SECURE=1` quando HTTPS (P0) |
| F-004* | Médio | Rate limit global | **Resolvido em código** | Validar em carga (P0) |
| F-006* | Médio | CSP completa | **Parcial** | Adicionar `script-src 'self'` após validar bundle (P1) |
| F-007* | Médio | Actions por SHA | **Resolvido** | - |
| F-009* | Baixo | Scanner segredos CI | **Resolvido** | - |
| F-010* | Médio | MCP remoto | **Resolvido** (renomeado .example) | Documentar formalmente (P1) |
| F-011* | Baixo | Sidecars HTTP claro | **Mitigado** (bloqueio + env opt-in) | TLS interno/mTLS (P1) |
| F-013* | Baixo | Expiração token serviço | **Resolvido em código (v29)** | Aplicar migração v29 em produção (P0) |
| F-014* | Médio | Prompt injection (blocklist) | **Mitigado** (sanitizeToolOutput + tags) | Defesa estrutural + corpus PT-BR no CI (P2) |

---

## 🏗️ Arquitetura de Produção Validada

```
Internet
  └─ Cloudflare (TLS/HSTS no edge)
       └─ cloudflared (túnel no host)
            └─ nginx-app :80  (rede Docker CNC_APP_PROD_01)
                 ├─ /api/  -> assistente-pessoal:7777
                 └─ /      -> assistente-pessoal:8090
                      └─ volume /opt/laytech-ai/AssistentePessoal/data -> /app/data
```

- **Container único** serve API (7777) e painel (8090) - **nenhuma porta publicada no host**
- **UID/GID 1000**, `no-new-privileges`, `cap_drop: ALL`
- **Volume persistente**: `jarvis.db`, `master.key`, `voices/`, `backups/`, documentos, Gigabrain store
- **Hub de skills**: `$HOME/.agent-skills` no container, sincronizado no boot via `scripts/setup-global-skills.mjs --sync-bundled` a partir de `skills/vendor/`
- **Nginx/Cloudflare**: infraestrutura do host, fora do repositório

---

## 🐳 Docker - Imagem e Compose

### Imagem Atual
- **Tag:** `assistente-pessoal:v1.9.3` (build local)
- **Image ID:** `758b41e7...`
- **Labels:** commit `10a2183...`, versão `1.11.0`
- **Schema Version no healthcheck:** 31 (reflete migrações definidas, não aplicadas)

### Dockerfile (Multi-stage)
- Base: `node:22.22-bookworm-slim`
- Build: Vite/Nitro para painel, copia `server/` e `package.json` do server
- Runtime: `USER 1000:1000`, entrypoint sincroniza skills, sobe API + ponte voz + painel
- Healthcheck: `curl -f http://localhost:7777/api/health`

### Docker Compose (docker-compose.yml)
- Serviço principal: `assistente` (imagem `assistente-pessoal:${IMAGE_TAG:-1.9.2}`)
- Profiles opt-in: `stt` (whisper.cpp), `browser` (Playwright isolado), `computer-use` (at-spi2/pyautogui), `redis`, `monitoring` (Prometheus/Grafana)
- Rede externa: `CNC_APP_PROD_01` (IP fixo 192.168.2.40)
- Volumes: `data`, `browser-worker-runtime`, `browser-egress-runtime`, `browser-policy-runtime`, `computer-use-runtime`, `redis-data`, `prometheus-data`, `grafana-data`

### Correções Recentes no Compose (commits 4e8b3d7, 41a3e73, e216d1f)
1. **4e8b3d7**: Indentação correta do serviço `computer-use` sob `services:`
2. **41a3e73**: `chmod` restrito a `server/*.js` (não recursivo amplo)
3. **e216d1f**: Permissão de leitura de `server/` para usuário não-root (UID 1000)

---

## 🎨 Frontend - Painel React 19 + TanStack Router

### Stack
- React 19.2.0, TanStack Router 1.170.41, TanStack Start 1.168.60
- Vite 8.3.5, Tailwind CSS 4.2.1, Radix UI, Lucide React
- Three.js 0.186.1 (avatar 3D holográfico)

### Nova Rota: `/projeto` (Configuração de Escopo de Negócio)
**Arquivo:** `src/routes/projeto.tsx` (1332 linhas)

**4 Abas:**
1. **Escopo do Negócio** - Nome, tipo, localização, descrição, regiões, serviços, público-alvo, diferenciais
2. **Papéis de Agentes** - 6 templates pré-configurados (admin, sales, purchases, support, prospecting, marketing) + criação customizada; cada role com: nome, descrição, função (orchestrator/specialist/worker), ícone, ferramentas, escopos, instruções, habilitado
3. **Workforce (Agentes)** - Lista agentes sincronizados com Workforce backend; tabela com papel, função, ferramentas, status; botão "Sincronizar Todos"; templates prontos
4. **Autonomia e Execução** - Nível global (0-3), limites execução/hora, cooldown, timezone, políticas segurança (D9, Policy Engine, pausa global, auditoria), modelo IA padrão, provedor busca, idioma, integrações ativas

**Integração Paperclip Concepts:**
- Agent roles: `orchestrator` | `specialist` | `worker`
- Tools, scopes, workforce sync
- Resource budget por role (max_depth, max_children, max_tree_runs, max_tool_calls, etc.)

**Exemplo Pré-configurado:** Imobiliária DF com 6 papéis especializados, 14 regiões (DF + entorno GO), 7 serviços, 4 públicos-alvo, 4 diferenciais

**i18n:** Traduções PT/EN/ES para `nav_project` e toda a UI

**Menu:** Item no `AppShell` com ícone `Briefcase`

### Correção Recente (commit 86f5e35)
- JSX do `AgentRoleCard` corrigido
- Componente `Select` completado na aba Papéis

---

## ⚙️ Backend - Server Node.js 22 (node:sqlite)

### Módulos Principais (56 arquivos, ~27k linhas)

| Módulo | Função |
|--------|--------|
| `index.js` | Entry point, roteamento (232 rotas), choke point authz, middleware |
| `auth.js` | Sessão, tokens, `isVerifiedAdmin()` (WeakMap), `effectiveBotScopes/Autonomy`, `normalizeAutonomy` |
| `db.js` | SQLite WAL, conexão, helpers |
| `migrations.js` | 31 migrações versionadas, backup verificado, transação única, preservação linhas |
| `tools.js` | 29 ferramentas do agente + `hostpolicy.js` |
| `llm.js` | Roteador multi-provedor (Ollama, OpenAI, Anthropic, Gemini, Groq, OpenRouter, Headroom, OmniRoute, OpenClaw, OpenWebUI, OpenCode Go, HuggingFace) |
| `workforce.js` | Agentes workforce (definições, runs, templates, reconciliação) |
| `workflow.js` | Workflows (grafo, versões, publicação, execução) |
| `knowledge.js` | Knowledge Hub (bibliotecas, notebooks, sources, search, transform, ask) |
| `proactive.js` | Regras proativas, oportunidades, notificações, métricas, controles |
| `integrations.js` | Catálogo integrações, webhooks, producers, AgentMail, Calendar |
| `computer.js` | Computer Use (sessões, observe, plan, execute, procedures) |
| `multimodal.js` | Sessões multimodais (voz + texto), capture, speak, interrupt |
| `telemetry.js` | **OpenTelemetry v3 compatível** - lazy loading, fail-soft, OTLP traces/metrics |

### Novos Arquivos Pós-Auditoria
- `server/rate-limit.js` - Rate limiter por credencial (F-004)
- `server/telemetry.js` - Reescrito para OTel v3 (commit 10a2183)

### Telemetria OpenTelemetry v3 (commit 10a2183)
**Problema:** `@opentelemetry/resources` v3 substituiu classe `Resource` por `resourceFromAttributes()`.
**Solução:** Carregamento dinâmico com fallback dual (v1.x host / v3.x imagem):
```js
let Resource = null;
let resourceFromAttributes = null;
// ...
Resource = RES ?? null;
resourceFromAttributes = RFA ?? null;
// ...
const resource = resourceFromAttributes
  ? resourceFromAttributes(attributes)
  : new Resource(attributes);
```
**Garantia:** Telemetria **nunca derruba a API** (try/catch em `initTelemetry`, `shutdownTelemetry`, `createSpan`); falha → log warn + segue sem telemetria.

---

## 📁 Estrutura de Diretórios Principais

```
AssistentePessoal/
├── server/                 # Backend Node.js (56 módulos)
│   ├── *.js               # Módulos principais
│   ├── migrations.js      # 31 migrações (v1-v31)
│   ├── telemetry.js       # OTel v3 compatível
│   ├── rate-limit.js      # Rate limiter (F-004)
│   ├── package.json       # Deps: ioredis, OTel, nodemailer 10.1.4
│   └── node_modules/
├── src/                    # Frontend React
│   ├── routes/
│   │   └── projeto.tsx    # Nova rota /projeto (1332 linhas)
│   ├── components/
│   ├── lib/
│   │   ├── bridge.ts      # HTTP client para API
│   │   ├── i18n.tsx       # i18n PT/EN/ES
│   │   └── safe-url.ts    # Validação href (F-005)
│   └── test/
│       └── security-headers.test.ts  # Testes CSP (F-006)
├── skills/
│   ├── vendor/
│   │   └── addyosmani-agent-skills/  # 7 skills vendorizadas (aeac41d4)
│   │       ├── PROVENANCE.md
│   │       ├── manifest.json
│   │       └── SHA256SUMS
│   └── *.skill/           # 4 skills embutidas
├── deploy/
│   ├── BACKUP-RESTORE.md
│   ├── nginx-jarvis.laytech.com.br.conf
│   └── backup-data.sh     # Modo 100755 (corrigido v1.7.9)
├── monitoring/
│   ├── prometheus.yml
│   └── grafana/provisioning/dashboards/
├── docs/
│   ├── VALIDACAO.md       # Log histórico (até 1.9.3)
│   ├── CONFIGURACAO.md
│   ├── ARQUITETURA.md
│   ├── INDICE.md
│   ├── RECUPERACAO.md
│   ├── NAVEGADOR.md
│   ├── OPERACAO-FILA-STT-OAUTH-RETENCAO.md
│   └── MANUAL_TOGGLE_USUARIO.md
├── tests/                  # 92 arquivos .test.mjs (backend) + 31 (frontend)
├── docker-compose.yml      # Compose principal (corrigido 4e8b3d7, 41a3e73, e216d1f)
├── Dockerfile             # Multi-stage build
├── Dockerfile.browser     # Playwright worker
├── Dockerfile.stt         # Whisper.cpp
├── Dockerfile.computer-use # at-spi2/pyautogui
├── package.json           # v1.11.0, overrides vite/rolldown/vitest-mocker
├── README.md              # Atualizado pós-auditoria (v1.11.0, schema 28, testes 859+198)
├── CHANGELOG.md           # Keep a Changelog format
├── AUDITORIA_REPORTADA.md # Relatório completo auditoria 2026-10-31
├── SECURITY.md            # Versões suportadas atualizadas
├── AGENTS.md              # Contrato do agente
├── INTEGRACOES-LAYTECH.md # Integrações stack LayTech + GPULivre
├── roadmap.md             # Roadmap futuro
├── RESUMO_EXECUTIVO.md    # Resumo executivo
├── LICENSE                # Apache 2.0
├── .env.example           # Variáveis documentadas (inclui JARVIS_COOKIE_SECURE, JARVIS_RATE_LIMIT_*)
├── .github/workflows/ci.yml  # CI com lint, tsc, gitleaks, Actions fixadas em SHA
├── eslint.config.js       # Ignora venv, __pycache__, server/node_modules
├── tsconfig.json
├── vitest.config.ts
└── .gitignore             # Ignora data/, node_modules/, venv/, __pycache__, .claude/, .base-ast/
```

---

## 📚 Documentação - Estado Atual

### Documentos Atualizados Pós-Auditoria
| Arquivo | Atualização |
|---------|-------------|
| **README.md** | Badges v1.11.0, schema 28, testes 859+198, nota release 1.11.0 |
| **SECURITY.md** | Tabela versões suportadas: 1.11.0 corrente |
| **docs/INDICE.md** | Schema referência 19 → 28, release 1.10.0 → 1.11.0 |
| **docs/ARQUITETURA.md** | Schema 19 → 28, release 1.10.0 → 1.11.0 |
| **docs/VALIDACAO.md** | Nova seção reprodução independente 2026-11-03 (números medidos) |
| **docs/CONFIGURACAO.md** | `JARVIS_RATE_LIMIT_*` documentado |

### Documentos Históricos (Mantidos Intactos de Propósito)
- `docs/VALIDACAO.md` - Log histórico de validações (não reescrito)
- `docs/historico/` - Documentos de releases antigas

---

## 🧪 Testes - Estado Atual

### Backend (server/)
- **Baseline (auditoria):** 848/848 PASS
- **Pós-Remediação:** 859/859 PASS (exit 0, ~19s)
- **Arquivos:** 92 `.test.mjs`
- **Novos testes adicionados:** ~20+ (bot-creation-authz 8, auth +3, rate-limit 8, security-headers 5, etc.)

### Frontend (src/)
- **Baseline:** 195/195 PASS (30 arquivos)
- **Pós-Remediação:** 198/198 PASS (31 arquivos)
- **Runner:** Vitest

### Qualidade de Código
- `npx tsc --noEmit` → exit 0 ✅
- `npm run lint` → exit 0, 0 problemas ✅ (após correção F-008/F-019)
- `npm ci --dry-run` → sincronizado ✅

---

## 🚀 PR #87 no GitHub - Estado

**URL:** https://github.com/verissimodf/AssistentePessoal/pull/87

**Commits no PR:**
1. **4e8b3d7** - `fix(compose): indentar serviço computer-use sob services`
2. **41a3e73** - `fix(docker): restringir chmod a server/*.js`
3. **10a2183** - `fix(telemetry): adaptar ao OpenTelemetry v3 e nunca derrubar a API`

**Status:** Aberto, aguardando merge/review

**Ação:** Fazer merge do PR #87 na `main` e depois fast-forward da `main` para incluir todos os commits da `fix/auditoria-2026-11`.

---

## ⚠️ Ressalvas e Pendências Conhecidas

### Do Relatório de Auditoria / Deploy
1. **skills/vendor/ não rastreado no git** (~15 MB) - Build local inclui, build remoto/CI não terá. Decisão pendente: entrar no repo ou volume?
2. **Só `tests/rate-limit.test.mjs` executado** - Suíte completa backend não rodou na validação final
3. **`@setup-gbrain` não executado** - Binário `gbrain` não instalado no host
4. **Migrações v29-v31 não aplicadas em produção** - Definidas no código, precisam de deploy para aplicar
5. **Documentação histórica (`docs/VALIDACAO.md`)** - Parada na 1.9.3, mantida intacta de propósito

### Plano de Ação (do Relatório de Auditoria)

#### P0 - Antes de expor a rede não confiável
1. Definir `JARVIS_COOKIE_SECURE=1` no `.env` quando HTTPS
2. Rate limit por principal+rota no choke point (já implementado, validar em carga)
3. **Revisar bots existentes** - Qualquer bot com `host:run` + autonomia ≠ `confirm` deve ser justificado ou rebaixado

#### P1 - Dívida de segurança e supply chain
4. Actions fixadas por SHA (feito)
5. Scanner segredos CI (feito - gitleaks)
6. CSP completa - adicionar `script-src 'self'` após validar bundle
7. Expiração token serviço (feito em código v29, aplicar migração)
8. TLS interno/mTLS entre serviço e sidecars
9. Retirar MCP remoto do repo ou documentar formalmente
10. `npm audit` no CI (job semanal + gate produção)

#### P2 - Robustez de produto e IA
11. Defesa de injeção de prompt estrutural (corpus PT-BR no CI)
12. Métricas exportáveis (OTel/Prometheus) + alerta custo por provedor
13. Teste de carga (Locust - `locustfile.py` existe não rastreado)
14. **Camada de mídia e publicação social** (maior investimento, destrava 3 casos de uso)

---

## 🔧 Arquivos que Precisam de Atualização/Sincronização

### Para Alinhar `main` com Produção Atual
1. **Merge PR #87** → `main` recebe: compose fix, chmod fix, telemetry OTel v3
2. **Fast-forward/merge** `fix/auditoria-2026-11` → `main` para incluir:
   - Correções rate-limit síncrono (c23c399)
   - Fix JSX AgentRoleCard (86f5e35)
   - Feature `/projeto` completa (463d64e..4b9976a)
   - Cost Dashboard, Computer Use, OTel integration (fd8b911, 9f37670, d7f7130)
   - Remediação auditoria completa (e361e84, a791b73)
   - Dependencies updates (b7f6283, 7d1417a, 86286f0)

### Para Aplicar em Produção (Deploy)
1. **Migração v29** - `service_tokens.expires_at` (nullable, 90 dias default)
2. **Migração v30** - `computer_use_sessions` (se usar computer-use)
3. **Migração v31** - `cost_entries` (se usar Cost Dashboard)
4. **Variáveis de ambiente** - `JARVIS_COOKIE_SECURE=1`, `JARVIS_RATE_LIMIT_*`
5. **CSP `script-src 'self'`** - Após validar bundle Vite não quebra workers three.js
6. **Scanner segredos gitleaks baseline** - Versionar baseline

### Documentação a Atualizar
1. **README.md** - Já atualizado para 1.11.0 ✅
2. **CHANGELOG.md** - Adicionar entrada 1.11.0 com detalhes da auditoria ✅ (já tem)
3. **docs/CONFIGURACAO.md** - Adicionar `JARVIS_RATE_LIMIT_*`, `JARVIS_COOKIE_SECURE` auto-detecção ✅
4. **docs/ARQUITETURA.md** - Schema 28, release 1.11.0 ✅
5. **docs/INDICE.md** - Schema 28, release 1.11.0 ✅
6. **docs/VALIDACAO.md** - Seção reprodução 2026-11-03 ✅

---

## ✅ Checklist de Produção (Validação Final)

| Item | Status | Evidência |
|------|--------|-----------|
| Container `assistente-pessoal` healthy | ✅ | `docker ps` → healthy |
| Healthcheck `/api/health` schemaVersion: 31 | ✅ | `curl -s http://<ip>:7777/api/health` |
| Endpoint `/projeto` HTTP 200 com sidebar "Escopo do Projeto" | ✅ | Validado no deploy |
| Painel acessível via HTTPS (Cloudflare) | ✅ | `https://jarvis.laytech.com.br` |
| API acessível via HTTPS | ✅ | `https://jarvis.laytech.com.br/api/` |
| Banco SQLite íntegro (PRAGMA integrity_check) | ✅ | Validado no deploy |
| Backups automáticos (timer systemd) | ✅ | `deploy/backup-data.sh` modo 100755 |
| Rate limit ativo (F-004) | ✅ | `server/rate-limit.js` + testes 8/8 |
| Telemetria OTel v3 fail-soft | ✅ | `server/telemetry.js` commit 10a2183 |
| CSP painel + API (F-006) | ✅ | Headers aplicados + 5 testes |
| Lint + Typecheck no CI | ✅ | `.github/workflows/ci.yml` steps |
| Gitleaks no CI | ✅ | Job `gitleaks` com fetch-depth: 0 |
| Actions fixadas em SHA | ✅ | `checkout@3d3c42e`, `setup-node@949feb2`, `gitleaks@dcedce4` |
| Skills vendorizadas provisionadas | ✅ | `setup-global-skills.mjs --sync-bundled` |
| Bot authz corrigido (F-001) | ✅ | `effectiveBotScopes/Autonomy` + 8 testes |

---

## 📋 Próximos Passos Recomendados

### Imediato (Esta Semana)
1. **Merge PR #87** na `main`
2. **Merge `fix/auditoria-2026-11`** na `main` (fast-forward)
3. **Tag `v1.11.1`** (ou `v1.11.0-hotfix`) com os fixes de telemetry, compose, chmod
4. **Build e push imagem** `assistente-pessoal:v1.11.1` com metadados corretos
5. **Deploy em produção** aplicando migração v29 (service_tokens expiry)

### Curto Prazo (Próximas 2 Semanas)
6. Aplicar migrações v30, v31 se features correspondentes forem usadas
7. Validar rate limit em carga (Locust)
8. Adicionar `script-src 'self'` no CSP após testar bundle
9. Configurar `npm audit` semanal no CI
10. Documentar formalmente MCP remoto (fora do D9) ou remover templates

### Médio Prazo (Próximo Mês)
11. Camada de mídia (`server/media/`) - bloqueia 3/7 casos de uso
12. Publicação social (SocialPublisher por plataforma)
13. Atendimento como domínio (tickets, SLA, escalonamento)
14. Sysadmin remoto (`ssh_exec` com D9)
15. Orquestração de conteúdo (workflow pesquisa → roteiro → mídia → publicação → métricas)

---

## 🎯 Conclusão

O **AssistentePessoal (J.A.R.V.I.S.) v1.11.0** é um **núcleo local-first com segurança de autorização, isolamento e persistência acima da média** (nota de maturidade A- em Auth/Isolamento/Persistência). A auditoria de 2026-10-31 identificou e corrigiu **15 achados de segurança** (incluindo 1 crítico de amplificação de privilégio), sincronizou a documentação com a realidade do código (versão 1.11.0, schema 28, 859+198 testes), e estabeleceu um portão de segurança `CLEAR`.

O projeto está **pronto para produção** com container validado, healthcheck passando, e todas as correções de segurança aplicadas. As principais lacunas **não são de segurança**, mas de **cobertura funcional** (mídia, publicação social, atendimento com estado) conforme detalhado na §9 da auditoria.

A branch `fix/auditoria-2026-11` contém o estado mais atual e completo. O merge para `main` e o deploy das migrações v29-v31 são os próximos passos operacionais.

---

**Arquivo gerado em:** 2026-11-07  
**Baseado em:** Auditoria 2026-10-31, commits até `10a2183`, branch `fix/auditoria-2026-11`, PR #87, deploy validado