# 🤖 AssistentePessoal (J.A.R.V.I.S.) — v1.16.0

[![Version](https://img.shields.io/badge/version-1.16.0-blue.svg?style=flat-square)](package.json)
[![Node.js](https://img.shields.io/badge/node-%3E%3D26-brightgreen.svg?style=flat-square&logo=node.js)](https://nodejs.org/)
[![Test Suite](https://img.shields.io/badge/tests-1317%20backend%20%2B%20228%20frontend-success.svg?style=flat-square)](tests/)
[![Schema](https://img.shields.io/badge/schema-47-informational.svg?style=flat-square)](server/migrations.js)
[![Privacy](https://img.shields.io/badge/privacy-local--first-blueviolet.svg?style=flat-square)](#-segurança-e-privacidade)
[![License](https://img.shields.io/badge/license-Apache%202.0-blue.svg?style=flat-square)](LICENSE)

O **AssistentePessoal (J.A.R.V.I.S.)** é um assistente pessoal local com painel web, voz, RAG,
memória, agentes e integrações com serviços da máquina. O desenho padrão é **local-first**:
dados, banco, documentos, memórias e segredos ficam na máquina do operador; chamadas externas só
acontecem quando o provedor/integração correspondente está configurado e habilitado.

> **Release 1.13.x:** provas HMAC duráveis de criação (v40) e de resolução humana (v41) para
> aprovações — adulteração de status no banco não retoma workflows; cancelamento D9 confiável
> (resultado `unknown` quando o término não é confirmado); execução única de workflows entre
> processos; validação da `master.key` antes de abrir/migrar o SQLite, com limitações de
> bootstrap e auditoria após interrupção ainda abertas;
> runtime **Node 26**. A 1.13.1 reforça a verificação de sessão humana em `resolveApproval`.
> Evidências e limitações em [`docs/workflow-recovery-conservador.md`](docs/workflow-recovery-conservador.md)
> e [`CHANGELOG.md`](CHANGELOG.md).
>
> **Release 1.12.0:** estúdio com imagem-para-vídeo WanGP (MVP local), slot único de GPU
> compartilhado e homologação real em RTX 3050. Ver [`docs/ESTUDIO_E_SOCIAL.md`](docs/ESTUDIO_E_SOCIAL.md).
>
> **Release 1.11.0:** auditoria completa de segurança (código × documentação) com relatório em
> [`AUDITORIA_REPORTADA.md`](AUDITORIA_REPORTADA.md); correções de privilégio de bots, autonomia
> fail-closed, escopo de origem em produção e higiene de CI.
>
> **Release 1.10.0:** chat do painel com streaming de progresso ao vivo (NDJSON, cancelável) e
> fontes preservadas por resposta (`meta.citations`, snapshot pontual do `document_search`);
> JEV Reflex advisory **opt-in** (pré-resposta, nunca bloqueia nada, canais externos não afetados);
> `npm run update:release` para atualização assistida por tag com backup verificado prévio.
> **Release 1.9.3:** hardening do Playwright com allowlist de hosts aplicada no broker e grants de curta duração; navegador desligado por padrão.
> A release 1.9.2 integrou o OpenHands Agent Canvas, fixou o Headroom na release estável e
> saneamento completo do lint. TTS continua integrado ao container `xtts-service`; a ponte local usa vozes
> pré-cadastradas, encaminha amostras clonadas e não expõe erros internos do serviço. A versão 1.9.0
> já entregou fila durável, retenção opt-in, OAuth PKCE e STT local. Evidências em
> [`docs/VALIDACAO.md`](docs/VALIDACAO.md).
> O worker isolado e o broker aplicam a allowlist exata; a integração permanece desligada até
> habilitação deliberada pelo operador. Uso e smoke test: [`docs/NAVEGADOR.md`](docs/NAVEGADOR.md).
> Ver o [runbook de release](docs/RUNBOOK-RELEASE-2026-10-18.md) (release 1.13.1, schema 41) e
> [`reports/JARVIS-AGENT-SKILLS-INTEGRATION-02.md`](reports/JARVIS-AGENT-SKILLS-INTEGRATION-02.md).

---

## 📑 Sumário

- [Arquitetura](#-arquitetura)
- [Requisitos](#-requisitos)
- [Instalação local](#-instalação-local)
- [Produção com Docker](#-produção-com-docker)
- [Configuração](#-configuração)
- [Segurança](#-segurança-e-privacidade)
- [Banco, backup e recuperação](#-banco-backup-e-recuperação)
- [Skills e MCP](#-skills-e-mcp)
- [Provedores de IA](#-provedores-de-ia)
- [Voz, e-mail e Telegram](#-voz-e-mail-e-telegram)
- [Documentação](#-documentação)

---

## 🏗 Arquitetura

### Produção (estado validado)

```text
Internet
  └─ Cloudflare (TLS/HSTS no edge)
       └─ cloudflared (túnel no host)
            └─ nginx-app :80  (rede Docker CNC_APP_PROD_01)
                 ├─ /api/  -> assistente-pessoal:7777
                 └─ /      -> assistente-pessoal:8090
                      └─ volume /opt/laytech-ai/AssistentePessoal/data -> /app/data
```

- Um único container de aplicação serve API e painel; **nenhuma porta é publicada no host**.
- O container roda como UID/GID 1000, com `no-new-privileges` e `cap_drop: ALL`.
- O volume persistente contém `jarvis.db`, `master.key`, `voices/`, `backups/`, documentos e o
  store do Gigabrain. O hub de skills fica em `$HOME/.agent-skills` dentro do container e é
  sincronizado no boot a partir de `skills/vendor/`.
- O Nginx ativo e o túnel Cloudflare são infraestrutura do host, fora do repositório.

### Desenvolvimento local

```text
Navegador -> Vite (8080) -> API Node (127.0.0.1:7777) -> SQLite em ./data
                              └─ ponte de voz (7778) -> xtts-service (opcional)
```

O backend é Node.js puro (`node:http`) com `node:sqlite`; o painel é React 19 + TanStack Router,
buildado com Vite/Nitro. O frontend fala com a API por HTTP (`src/lib/bridge.ts`).

---

## ✅ Requisitos

- **Node.js 26+** para desenvolvimento e testes (`engines` do `server/package.json`);
  a imagem configurada usa `node:26.13.1-bookworm-slim` e não compila dependência nativa
  (SQLite é `node:sqlite`).
- **npm 11+** (`npm ci` na raiz e em `server/`; o painel usa Vite/React 19). **Bun** também é
  suportado no desenvolvimento local da raiz: `package.json` é a fonte dos specs,
  `package-lock.json` é o lock canônico de CI/produção e `bun.lock` o lock local; ao mudar
  dependências, regenere os dois locks no mesmo PR e rode
  `node scripts/check-lockfile-parity.mjs` (ver CONTRIBUTING.md).
- **Docker Engine 29+** e **Docker Compose v2.40+** para produção (validado em 29.1.3 / 2.40.3).
- Rede Docker externa **`CNC_APP_PROD_01`** e o container **`nginx-app`** como único ingresso;
  **Cloudflare** na frente para DNS/TLS do domínio.
- **2 vCPU / 2 GB RAM / ~3 GB de disco** para o serviço (sem os perfis opcionais).
- Opcional: Ollama (inferência local), Headroom (proxy LLM), XTTS/Kokoro (voz, Python 3.10–3.12),
  Redis, Prometheus/Grafana, STT (whisper.cpp), browser worker (Playwright 1.64.1) e
  computer-use — cada um em profile/serviço próprio.

---

## 🚀 Instalação local

```bash
git clone https://github.com/verissimodf/AssistentePessoal.git
cd AssistentePessoal
npm ci
(cd server && npm ci)

# API (terminal 1)
cd server && npm start

# painel em modo dev (terminal 2, na raiz)
npm run dev
```

O painel de desenvolvimento abre em `http://localhost:8080` e a API em
`http://127.0.0.1:7777`. No primeiro acesso, o serviço cria um código de uso único em
`data/bootstrap-token.txt` (permissão 0600); use-o para criar o primeiro administrador no painel.
O arquivo é consumido e removido após o setup.

Para build de produção local:

```bash
NITRO_PRESET=node-server npm run build
```

---

## 🐳 Produção com Docker

O compose ativo é [`docker-compose.yml`](docker-compose.yml) (serviço `assistente`).

```bash
cd /opt/laytech-ai/AssistentePessoal
# build com metadados de release (ver docs/RUNBOOK-RELEASE-2026-10-18.md)
export BUILD_VERSION="$(node -p 'require("./package.json").version')"
export BUILD_COMMIT="$(git rev-parse HEAD)"
# Em build local ainda não publicado; use Registrado somente após merge/tag no remoto.
export BUILD_COMMIT_STATUS="Não registrado (local)"
export SCHEMA_VERSION="$(node --no-warnings -e 'import("./server/migrations.js").then(m=>console.log(m.MIGRATIONS.length))')"
export BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export RELEASE_BUILD=1
export IMAGE_TAG="$(git rev-parse --short HEAD)"
docker compose -f docker-compose.yml build
docker compose -f docker-compose.yml up -d --no-build
curl -s http://<ip-interno>:7777/api/health
```

O healthcheck do container consulta `/api/health` no IP interno. O entrypoint sincroniza o hub de
skills (`scripts/setup-global-skills.mjs --sync-bundled`), sobe API, ponte de voz e painel, e
encerra o conjunto se um componente cair (o Docker reinicia).

---

## ⚙️ Configuração

A configuração de aplicação é feita no painel e persistida cifrada em `data/jarvis.db`. As
variáveis de ambiente são de infraestrutura/segurança:

| Variável                                    | Uso                                                                              |
| ------------------------------------------- | -------------------------------------------------------------------------------- |
| `JARVIS_DATA_DIR`                           | diretório de dados (`/app/data` no container)                                    |
| `JARVIS_HOST` / `JARVIS_PORT`               | bind da API (o entrypoint descobre o IP do container; nunca `0.0.0.0`)           |
| `PANEL_PORT`                                | porta do painel no container (8090)                                              |
| `JARVIS_ALLOWED_ORIGINS`                    | origens permitidas para o painel/API, separadas por vírgula                      |
| `JARVIS_TRUSTED_PROVIDER_URLS`              | URLs base exatas de sidecars confiáveis, separadas por vírgula (ex.: `http://ollama-llm:11434/v1`) |
| `JARVIS_TRUSTED_PROVIDER_IPS`               | JSON associando cada URL base confiável com hostname aos IPs exatos autorizados; ex.: `{"http://ollama-llm:11434/v1":["172.20.0.5"]}`. Atualize após mudança de IP; literais IP confiáveis já fixam o próprio endereço. Todas as respostas DNS devem constar da lista. |
| `JARVIS_COOKIE_SECURE`                      | vazio/`auto`: `Secure` só no HTTPS efetivo; `1` força sempre, `0` nunca          |
| `JARVIS_TRUSTED_PROXIES`                    | IPs/CIDRs de proxy cujo `X-Forwarded-Proto` é confiável no modo auto (ex.: Nginx) |
| `JARVIS_MAX_UPLOAD` / `JARVIS_MAX_DOCUMENT` | limites de upload/documento                                                      |
| `JARVIS_MASTER_KEY`                         | chave mestra alternativa ao `data/master.key` (não versionar)                    |
| `JARVIS_SERVICE_TOKEN`                      | token de serviço para MCP/scripts (criado no painel)                             |
| `JARVIS_GLOBAL_SKILLS_DIR`                  | diretório do hub de skills (padrão `$HOME/.agent-skills`)                        |
| `JARVIS_SKILLS_SETUP`                       | `builtin` (padrão), `off` ou `full` (modo de rede opt-in)                        |
| `JARVIS_MAIL_TRANSPORT`                     | `imap` ativa o adaptador real de e-mail; ausente = mock                          |
| `XTTS_URL`                                  | endpoint do serviço de voz local (padrão `http://xtts-service:8000`)             |
| `JARVIS_STT_URL`                            | endpoint interno whisper.cpp (`http://stt:8080`); habilite compose profile `stt` |
| `GOOGLE_OAUTH_*`                            | Client ID, secret e callback OAuth do Gmail (opcional)                           |
| `MICROSOFT_OAUTH_*`                         | Client ID, secret, callback e tenant Microsoft Graph (opcional)                  |

Detalhes de provedores, integrações, canais e proveniência de valores:
[`docs/CONFIGURACAO.md`](docs/CONFIGURACAO.md).

Fila durável, retomada segura, retenção de memória, OAuth e ativação do STT local estão descritos
em [`docs/OPERACAO-FILA-STT-OAUTH-RETENCAO.md`](docs/OPERACAO-FILA-STT-OAUTH-RETENCAO.md).

---

## 🔒 Segurança e privacidade

- **Autenticação:** sessão de administrador em cookie `HttpOnly`, `SameSite=Strict`, expiração por
  inatividade (30 min) e absoluta (12 h), rotação no login e revogação no servidor.
- **CSRF:** toda requisição mutável com cookie exige `X-Jarvis-CSRF` vinculado à sessão (inclusive
  logout). Origem/CORS é defesa adicional, não autenticação.
- **Escopos:** rotas e ferramentas exigem escopos (`skills:read`, `documents:*`, `memories:*`,
  `host:run`, etc.); o escopo é reavaliado no momento da execução em chat, MCP, bots e canais.
- **Isolamento multi-admin:** propriedade explícita na tabela `ownership`; linhas sem dono são
  invisíveis; poderes administrativos exigem sessão verificada (`isVerifiedAdmin`).
- **Host:** comandos começam desabilitados (`host.enabled=false` por padrão) e passam por
  `server/hostpolicy.js`. No modo de confirmação, cada comando aguarda aprovação humana no
  painel; no modo seguro, só roda a allowlist, sem metacaracteres de shell; no modo autônomo
  total (`full`), roda qualquer comando que não esteja na blocklist de destrutivos, sem
  aprovação prévia — ou seja, execução arbitrária existe nesse modo e só deve ser habilitada
  deliberadamente pelo operador. Delegações a agentes CLI sempre exigem aprovação.
- **Skills:** conteúdo Markdown externo é tratado como dado não confiável, carregado sob demanda,
  com confinamento de caminho (`realpath`), bloqueio de symlink/travessia e limite de 2 MiB.
- **Segredos:** chaves e tokens ficam cifrados com AES-256-GCM; `data/master.key` é obrigatória
  para restaurar o banco. Nunca versione `data/`, `.env` ou a chave mestra.
- **Rede:** em desenvolvimento a API escuta em `127.0.0.1` por padrão (`JARVIS_HOST`). Em
  produção o container escuta no seu endereço da rede Docker privada (IP fixo
  `JARVIS_BIND_IP`), sem publicar portas no host e nunca em `0.0.0.0` no desenho suportado; o
  ingresso é pelo Nginx. O acesso local é HTTP na LAN/tailnet e o acesso externo é HTTPS via
  túnel Cloudflare no host, com HSTS no edge. Não publique `7777`/`8090` diretamente. O cookie
  de sessão leva `Secure` no caminho HTTPS (modo auto, com o Nginx em
  `JARVIS_TRUSTED_PROXIES` e `X-Forwarded-Proto` sanitizado nele) e não leva no HTTP local
  deliberado; `JARVIS_COOKIE_SECURE=1` força sempre, só quando todo acesso for HTTPS.

Relate vulnerabilidades conforme [`SECURITY.md`](SECURITY.md). Não abra issue pública com detalhes
de exploração.

---

## 💾 Banco, backup e recuperação

- SQLite nativo em WAL, esquema **45** (`PRAGMA user_version`), migrações versionadas com backup
  verificado antes de alterar o schema.
- Backup consistente: `VACUUM INTO` (ou `.backup`) do banco **e** cópia de `master.key`; sem a
  chave o serviço não inicia. Ver [`docs/RECUPERACAO.md`](docs/RECUPERACAO.md) e
  o runbook de deploy [`deploy/BACKUP-RESTORE.md`](deploy/BACKUP-RESTORE.md).
- O timer `jarvis-data-backup.timer` está instalado/habilitado; o script `deploy/backup-data.sh`
  (modo executável corrigido) mantém os 7 backups mais recentes no mesmo disco, com checksums de
  banco + chave + vozes. Cópia externa existe como opt-in (`JARVIS_BACKUP_REMOTE`, fail-soft);
  o OAuth do remote `gdrive:` está pendente de reversão. RPO/RTO e cifragem antes da
  transferência continuam propostas pendentes de aprovação (ver documento de backup).

---

## 🧩 Skills e MCP

O hub nativo fica em `JARVIS_GLOBAL_SKILLS_DIR` (`$HOME/.agent-skills`) com `catalog.json` e
`skills/<id>/SKILL.md`.

- **28 skills no catálogo atual:** 4 embutidas (`threejs-expert`, `gsap-motion`, `design-dna`,
  `karpathy-engineering`) + 24 vendorizadas ativas de quatro fontes revisadas e fixadas por
  commit: `addyosmani/agent-skills` (7), `Jakeschincariol/youtube-agent-skill` (4),
  `Jakeschincariol/instagram-agent-skill` (2) e `Jakeschincariol/replica-skill` (11).
- **Somente-referência (decisão D7):** 82 arquivos `SKILL.md` somente-referência (106 vendorizados no total)
  ficam em `skills/vendor/` como referência para agentes especializados e **não** são
  provisionados no hub — incluindo o pacote `claude-red` (79 skills únicas, cópia única em
  `claude-red/Skills/Skills/` após consolidação das duplicatas) e skills avulsas sem proveniência verificada. Referência não é
  ativação: ativar exige revisão registrada em
  [`skills/vendor/CATALOGO.json`](skills/vendor/CATALOGO.json), e a trava
  `scripts/check-skills-catalog.mjs` falha se provisionamento, proveniência ou contagens
  divergirem do inventário.
- O provisionamento é offline, idempotente e falha fechado: valida `manifest.json` e
  `SHA256SUMS` antes de copiar; preserva skills de terceiros.
- Descoberta: `GET /api/skills`; carregamento: `GET /api/skills/:id`, ferramenta `load_skill` e
  MCP `load_skill`. Referências relativas são listadas e carregadas pelo mesmo loader.
- MCP stdio: `server/mcp.js` (configure `JARVIS_SERVICE_TOKEN` com escopos mínimos). Exemplo de
  configuração em [`docs/CONFIGURACAO.md`](docs/CONFIGURACAO.md).

Origem, hashes e procedimento de atualização/remoção de cada fonte ativa: `PROVENANCE.md`
dentro da pasta da fonte em `skills/vendor/`; inventário completo (ativas × referência,
proveniência e contagens) em [`skills/vendor/CATALOGO.json`](skills/vendor/CATALOGO.json).

---

## 🤖 Provedores de IA

O roteador multi-provedor (`server/llm.js`) suporta Ollama, OpenAI, Anthropic, Gemini, Groq,
OpenRouter, HuggingFace, OpenCode Go, OpenWebUI, OmniRoute, Headroom e endpoints compatíveis com
OpenAI. O estado de cada integração depende de configuração e de uma chamada real bem-sucedida;
não presuma que o adaptador existe = integração operacional.

Estado verificado em 2026-10-26 (sem alterar configuração):

| Provedor           | Estado                    | Evidência                                                                                              |
| ------------------ | ------------------------- | ------------------------------------------------------------------------------------------------------ |
| Ollama             | **OPERATIONAL**           | `/models` 200, 9 modelos; chat real via agente                                                         |
| Headroom           | **OPERATIONAL**           | `/models` 200, 9 modelos; chat sintético 200 (~6,4 s)                                                  |
| OmniRoute          | **OPERATIONAL**           | `/models` 200, 268 modelos; chat real 200 (`auto/best-coding` → `Beam-1.0-501B-A23B`, resposta `PONG`) |
| Hermes             | **PASS-WITH-CONDITIONS**  | `/models` 200, 1 modelo; chat depende do gateway/sessão                                                |
| OpenClaw           | **BLOCKED-CONFIGURATION** | `/healthz` 200, `/models` 200; `/v1/chat/completions` 404 (endpoint desabilitado no gateway)           |
| OpenAI / Anthropic | **BLOCKED-CONFIGURATION** | exigem chave configurada; sem teste real                                                               |

---

## 🎙 Voz, e-mail e Telegram

- **Voz/TTS:** o painel usa Web Speech API; o backend pode usar XTTS/Kokoro local via
  `xtts-service` ou ElevenLabs. O adaptador de voz está em `scripts/voice-adapter.mjs`.
- **E-mail:** `JARVIS_MAIL_TRANSPORT` ausente mantém o transporte **mock**. A conta Gmail está
  configurada, mas o login IMAP real falhou na auditoria (`authenticationFailed`); envio real não
  foi testado. Ver estado e pendências em [`docs/CONFIGURACAO.md`](docs/CONFIGURACAO.md).
- **AgentMail:** integração server-side com webhook Svix, leitura sob demanda e envio de agente
  mediante aprovação D9. A inbox precisa de reivindicação explícita por administrador após a
  migração v14; o corpo do e-mail não é persistido. Não há template de MCP AgentMail direto:
  e-mail só pelas ferramentas integradas do servidor (ownership, aprovação D9 e auditoria) e
  pelo arquivo local do Gmail; `.mcp.json`/`opencode.json` locais são ignorados pelo git e
  devem ser apagados se existirem.
- **Telegram:** conta habilitada com token/chat configurados, mas `getMe` retornou HTTP 404 na
  auditoria (token inválido ou revogado). Nenhuma mensagem foi enviada. Reconfigure o token no
  painel antes de usar.

---

## 📚 Documentação

- [`docs/INDICE.md`](docs/INDICE.md) — índice documental completo.
- [`SECURITY.md`](SECURITY.md) — política de segurança, versões suportadas e reporte de
  vulnerabilidades.
- [`roadmap.md`](roadmap.md) — estado atual, pendências e histórico de evolução.
- [`CHANGELOG.md`](CHANGELOG.md) — mudanças por release.
- [`docs/MANUAL_TOGGLE_USUARIO.md`](docs/MANUAL_TOGGLE_USUARIO.md) — manual do mecanismo de
  toggle do GPULivre (modos orquestrado e bypass legado).
- [`docs/INTEGRACAO_GPULIVRE.md`](docs/INTEGRACAO_GPULIVRE.md) — integração técnica com o
  GPULivre: slots de VRAM com prioridade `P1_CRITICAL` e preempção graciosa.
- [`INTEGRACOES-LAYTECH.md`](INTEGRACOES-LAYTECH.md) — integrações com a stack local LayTech,
  incluindo túneis Tailscale e orquestração de hardware.
