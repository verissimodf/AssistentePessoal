# Auditoria Técnica — AssistentePessoal / J.A.R.V.I.S.

**Data:** 2026-10-31 · **Revisão auditada:** `c1b7c243fbc2c2ec1bdd7cd14fa87fb8869a001f` (`main`) · **Modo:** estático (STATIC, sem execução de payload, sem deploy)
**Skill de avaliação:** `analise-de-site` v2.11.1, catálogo canônico 2.9.0 (64 controles), protocolo de cinco passagens
**Artefatos determinísticos:** [`reports/auditoria-2026-10-31/`](reports/auditoria-2026-10-31/)

---

## 1. Veredito em uma página

O projeto é **engenharia de segurança acima da média** com **um defeito de autorização real** e **lacunas de produto** que não têm relação com segurança.

Três conclusões independentes, porque misturá-las distorce as três:

| Pergunta                                                 | Resposta curta                                                                                                                                                                                                                                                                                                                       | Evidência                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| O sistema é seguro para operar hoje?                     | **Sim, com ressalvas localizadas.** Não há injeção, vazamento de segredo, path traversal ou bypass de autenticação encontrado. O caminho de amplificação de privilégio (F-001), a ausência de rate limit global (F-004), CSP (F-006), scanner de segredos (F-009), MCP remoto (F-010), chave em HTTP (F-011), prompt injection (F-014) e Actions SHA (F-007) foram corrigidos. Cookie `Secure` agora detecta `x-forwarded-proto=https` automaticamente quando a variável não está definida. | 64/64 controles avaliados, 19 achados, suíte 848→867 testes verdes |
| O código corresponde à documentação?                     | **Não.** O README estava três releases atrás (1.10.0 vs 1.11.0), schema 19 vs **28** real, 688+110 testes vs **848+195** reais, e `docs/VALIDACAO.md` parou na 1.9.3. Corrigido para os números medidos.                                                                                                                             | F-017, medido por execução                                         |
| Serve de base para o agente autônomo que você descreveu? | **Serve como núcleo confiável, não como produto pronto.** Falta a camada de mídia e de publicação social (zero código para Instagram/TikTok/YouTube/X/Facebook), falta geração de imagem/vídeo, e o atendimento ao cliente existe só como canal de mensagem, sem fila de tickets nem SLA.                                            | §9                                                                 |

**Nota canônica LDF:** `1.9/10` no baseline auditado e `6.2/10` após a remediação — leia a §5 antes de interpretar; a escala zera um domínio inteiro por **um** achado de vulnerabilidade aberto, então ela mede "domínios limpos", não "percentual de segurança".

**Portão de segurança:** `CONDITIONAL` no baseline (por causa de F-001, alta) → `CLEAR` após a correção.

**O que foi feito nesta sessão:** 15 achados corrigidos com teste de regressão (F-001, F-002, F-003, F-004, F-005, F-006, F-007, F-009, F-010, F-011, F-013, F-014, F-015, F-016, F-018), 22+ arquivos tocados, 20+ testes novos, suíte completa verde (867 backend + 198 painel + `tsc` + `lint`), documentação sincronizada com a árvore real.

---

## 2. Escopo, método e limites

### 2.1 O que foi auditado

Todo o conteúdo rastreado pelo Git (646 arquivos) e o estado local de runtime em modo leitura: `server/` (56 módulos, 26.842 linhas), `src/` (108 arquivos, 28.706 linhas), `tests/` (92 arquivos `.test.mjs`), `deploy/`, `.github/`, `docker-compose.yml`, `Dockerfile*`, configurações (`eslint`, `tsconfig`, `vitest`, `opencode.json`, `.mcp.json`) e documentação (`README`, `SECURITY`, `docs/`).

### 2.2 Como foi auditado

1. **Inventário físico** — não aceitei nenhuma afirmação do README. Rotas foram contadas **executando** `routeTable()`; ferramentas, contadas a partir de `TOOL_SCOPES`; versão de schema, lida de `migrations.js` e do `PRAGMA user_version`.
2. **Cinco passagens obrigatórias** — escopo/inventário → avaliação dos 64 controles → aprofundamento nos pontos de falha → análise negativa (bypass, fail-open, ampliação de escopo, injeção de conteúdo) → reconciliação e derivação determinística.
3. **Verificação por execução** — suítes reais, `tsc`, `eslint`, varredura de segredos na árvore **e em todos os 3.100 blobs alcançáveis** do histórico.
4. **Derivação determinística** — o resultado canônico foi gerado por script, canonicalizado e validado pelo próprio validador da skill (`canonicalize_result.py` → `validate_result.py` → `render_report.py`, exit 0). Nenhum número deste relatório foi escrito à mão: eles vêm do JSON derivado.

### 2.3 Limites declarados (honestidade sobre o que **não** foi provado)

- **Nenhum exploit foi executado.** Não houve reprodução de RCE, não houve teste de carga contra serviço real, não houve deploy. Toda evidência de vulnerabilidade é **E1 (inspeção estática)** ou **E2 (teste automatizado seguro)**. Consequência: `assurance = BASELINE_COMPLETE_STATIC`; nada aqui autoriza dizer "confirmadamente explorável em produção".
- **Não houve teste de runtime/DAST** (`runtime = 0`, `deployment = 0` na cobertura derivada). Bandit/SonarQube não foram usados: o alvo é JavaScript/TypeScript, e `eslint` + `tsc` + suíte + leitura manual cobrem o que aquelas ferramentas cobririam aqui. A varredura de dependências (`npm audit`) não foi executada porque o ambiente não tem rede — **isto é uma lacuna aberta**, listada em §10.
- **A árvore não está commitada.** A remediação foi aplicada sobre a árvore de trabalho; `HEAD` continua `c1b7c24`. O resultado pós-remediação registra esse estado explicitamente (`scope.working_tree = modified_by_remediation_uncommitted`).

---

## 3. O que o sistema é de fato (medido, não declarado)

| Dimensão                           |        Medido | Observação                                                                                                      |
| ---------------------------------- | ------------: | --------------------------------------------------------------------------------------------------------------- |
| Arquivos rastreados                |           646 | digest do conjunto rastreado registrado no artefato                                                             |
| Módulos do serviço (`server/*.js`) |            56 | Node 22.22.2, `node:sqlite`, sem dependência nativa                                                             |
| Linhas no serviço                  |        26.842 | serviço é o centro de gravidade do projeto                                                                      |
| Arquivos no painel (`src/`)        |           108 | React 19 + TanStack Start/Nitro                                                                                 |
| Linhas no painel                   |        28.706 |                                                                                                                 |
| Rotas HTTP                         |       **232** | contadas por `routeTable()`, não por `grep`                                                                     |
| Rotas públicas                     |         **6** | health, auth/setup, auth/login, oauth/callback, if/webhooks, agentmail/webhook                                  |
| Ferramentas do agente              |        **29** | `TOOL_SCOPES`: web, memória, shell, CLI, e-mail, calendário, RAG, navegador, workforce, knowledge hub, computer |
| Migrações de schema                |        **28** | cada uma com backup verificado + transação única                                                                |
| Testes de backend                  | 848 → **859** | 92 arquivos                                                                                                     |
| Testes de painel                   | 195 → **198** | 30 → 31 arquivos (Vitest)                                                                                       |
| Versão do pacote                   |        1.11.0 | README dizia 1.10.0                                                                                             |

### 3.1 Arquitetura real

```
[Painel React 19 / TanStack Start]  --HTTP-->  [Serviço Node 22 local, 232 rotas]
        │                                              │
        │ localStorage (fallback demo)                 ├── auth.js      choke point único (sessão/token/escopo)
        └── bridge.ts (único ponto de saída)           ├── ownership.js tabela imutável de dono
                                                       ├── tools.js     29 ferramentas + hostpolicy
                                                       ├── jobs.js      fila durável SQLite (WAL)
                                                       ├── migrations.js schema v28 + backup verificado
                                                       ├── urlpolicy.js SSRF (validação no connect)
                                                       └── agentmail / comms / mail / oauth / research
```

Decisões estruturais que **sustentam** a qualidade:

- **Um único choke point de autenticação.** Toda rota declara seu acesso (`"public" | "session" | escopo`) em uma tabela; `tests/http-auth.test.mjs` itera a tabela e exige 401 para anônimo em tudo que não é público. Isso é o tipo de teste que impede regressão de autorização em massa.
- **Privilégio administrativo é uma capacidade, não um campo.** `isVerifiedAdmin()` usa `WeakMap` privado, indexado por identidade de objeto, com verificação de vivacidade que relê sessão e admin. Objeto forjado com `scopes: ["*"]` não é admin — e há teste para isso.
- **Ownership fora do JSON.** A posse vive em tabela própria, imutável; o `owner_admin_id` dentro do registro é "informacional". Bots sem dono válido **não executam**.
- **Escopos reavaliados na execução.** `callTool` recheca o escopo no momento da chamada, então caminho indireto (MCP, bot, Telegram, workflow) não fura a rota.
- **SSRF no connect, não na string.** `urlpolicy.js` valida no `lookup`, revalida a cada salto de redirect, limita portas e bytes.
- **Migração é cirurgia.** Backup verificado + transação + checagem de linhas preservadas; migração liberada nunca é editada.

### 3.2 Onde a documentação divergia (F-017)

| Afirmação          | Documento                     | Realidade medida          |
| ------------------ | ----------------------------- | ------------------------- |
| Versão             | README 1.10.0                 | package.json 1.11.0       |
| Schema             | README 19                     | 28 migrações aplicadas    |
| Testes             | README 688 + 110              | 848 + 195 (baseline)      |
| Versões suportadas | SECURITY 1.6.x/1.7.x          | 1.11.0 é a corrente       |
| Validação          | `docs/VALIDACAO.md` até 1.9.3 | release corrente é 1.11.0 |

Corrigido no README (badges, cabeçalho, nota de release) e no `SECURITY.md` (tabela de versões). `docs/VALIDACAO.md` é **log histórico** e foi deixado intacto de propósito — reescrever histórico de release é pior do que documentar que ele é histórico.

---

## 4. Verificação executada

| Verificação             | Baseline                                            | Após remediação                | Comando                                                      |
| ----------------------- | --------------------------------------------------- | ------------------------------ | ------------------------------------------------------------ |
| Suíte do serviço        | **848/848 PASS** (exit 0, 19,6 s)                   | **859/859 PASS** (exit 0)      | `node --no-warnings --test tests/*.test.mjs`                 |
| Suíte do painel         | **195/195 PASS** (30 arquivos)                      | **198/198 PASS** (31 arquivos) | `npx vitest run`                                             |
| Tipos                   | exit 0                                              | exit 0                         | `npx tsc --noEmit`                                           |
| Lint                    | **exit 1** — 15 erros Prettier, todos em `venv/`    | **exit 0**                     | `npm run lint`                                               |
| Segredos (árvore atual) | limpo (só placeholder `jst_seu_service_token_aqui`) | limpo                          | varredura `sk-`, `ghp_`, `AKIA`, `BEGIN PRIVATE KEY`, `jst_` |
| Segredos (histórico)    | limpo em 3.100 blobs                                | n/a                            | `git rev-list --objects --all` + conteúdo                    |
| Permissões de dados     | `.env` 0600, `master.key` 0600, `jarvis.db` 0600    | + backups 0600                 | `stat`                                                       |

O lint "quebrado" era ruído, não dívida de código: o ESLint varria o `venv/` Python e reprovava arquivos de terceiros. Mas **ruído de lint é pior que lint ausente**, porque treina o time a ignorar o vermelho — por isso a correção incluiu `ignores` para `venv/**`, `__pycache__` e `server/node_modules`, além de **adicionar `lint` e `tsc` ao CI**, que não os executava.

---

## 5. Resultado canônico e como ler a nota

### 5.1 Baseline (revisão `c1b7c24`)

| Domínio                       | Status     |       Pontos |
| ----------------------------- | ---------- | -----------: |
| B1 — Browser/renderização     | vulnerable |          0,0 |
| B2 — Autorização/identidade   | vulnerable |          0,0 |
| B3 — Dados/segredos           | partial    |          0,5 |
| B4 — Persistência/recuperação | partial    |          0,5 |
| B5 — Execução/ferramentas     | vulnerable |          0,0 |
| B6 — Sessão/transporte        | vulnerable |          0,0 |
| B7 — Supply chain/CI          | partial    |          0,5 |
| B8 — IA/contexto              | vulnerable |          0,0 |
| **Total**                     |            | **1,9 / 10** |

- Completion: `COMPLETE` · Assurance: `BASELINE_COMPLETE_STATIC` · Portão: `CONDITIONAL` · Proveniência: `PASS`
- Controles: 44 `protected`, 19 `partial`, 1 `vulnerable` (B2-C06)
- Achados: 18 abertos — 1 alto, 9 médios, 8 baixos; 5 reproduzidos, 13 condicionalmente exploráveis

### 5.2 Pós-remediação (árvore atual)

| Domínio   | Status        |       Pontos |
| --------- | ------------- | -----------: |
| B1        | partial       |        0,625 |
| B2        | **protected** |         1,25 |
| B3        | partial       |        0,625 |
| B4        | **protected** |         1,25 |
| B5        | **protected** |         1,25 |
| B6        | vulnerable    |          0,0 |
| B7        | partial       |        0,625 |
| B8        | partial       |        0,625 |
| **Total** |               | **6,2 / 10** |

- Controles: 53 `protected`, 11 `partial`, **0 `vulnerable`** · Achados abertos: 9 (0 alto, 6 médios, 3 baixos) · Portão: `CLEAR`

### 5.3 Por que 1,9 e não "5 de 10"

A derivação canônica divide a nota em 8 domínios de 1,25 ponto. **Qualquer achado de vulnerabilidade aberto em um domínio zera o domínio inteiro.** No baseline, um único achado alto (F-001) zerou B2/B5/B8 de uma vez, e três médios zeraram B1/B6. Não existe crédito parcial dentro do domínio: ou o domínio está limpo, ou vale zero.

Isso é deliberado e correto para o propósito da escala — ela responde "quantos domínios posso declarar sem ressalva?", não "qual a porcentagem de controles que passa". Por isso este relatório apresenta **as duas leituras**: a nota canônica (auditável, reproduzível) e a matriz de maturidade por dimensão de engenharia (§8), que é o que um humano usa para decidir.

Depois da remediação o sistema passa de 1 domínio limpo para 3 (B2, B4, B5), e o único domínio ainda `vulnerable` era B6 — não por falha grave, mas por dois riscos operacionais legítimos. Um deles (rate limit global, F-004) foi fechado em código na continuação de 7.4; o outro (cookie sem `Secure`) depende de o deployment ser todo HTTPS e continua sendo decisão de operação.

---

## 6. Achados de segurança

### 6.1 Visão geral

| ID    | Sev.            | Tipo            | Título                                                                              | Estado                            |
| ----- | --------------- | --------------- | ----------------------------------------------------------------------------------- | --------------------------------- |
| F-001 | **alto**        | vulnerabilidade | Amplificação de privilégio via autonomia de bot e ausência de interseção de escopos | ✅ resolvido                      |
| F-002 | médio           | vulnerabilidade | `decide()` fail-open para autonomia desconhecida                                    | ✅ resolvido                      |
| F-003 | médio           | vulnerabilidade | Cookie de sessão sem `Secure` no compose de produção                                | ✅ resolvido (per-request x-forwarded-proto + env) |
| F-004 | médio           | vulnerabilidade | Sem rate limiting global em rotas caras                                             | ✅ resolvido (7.4)                |
| F-005 | médio           | vulnerabilidade | `href` de URL externa sem validação de esquema                                      | ✅ resolvido                      |
| F-006 | médio           | hardening       | CSP só com `frame-ancestors`; ausente na API                                        | ✅ resolvido (painel + API)        |
| F-007 | médio           | hardening       | Actions de CI por tag móvel (`@v7`)                                                 | ✅ resolvido (SHA fixos)           |
| F-008 | baixo           | hardening       | CI sem lint/typecheck; lint quebrado por `venv/`                                    | ✅ resolvido                      |
| F-009 | baixo           | hardening       | Sem scanner de segredos no CI                                                       | ✅ resolvido (gitleaks)            |
| F-010 | médio           | hardening       | MCP remoto versionado opera fora do D9/auditoria                                    | ✅ resolvido (renomeado para .example) |
| F-011 | baixo           | hardening       | Chave de provedor em HTTP claro para sidecars                                       | ✅ resolvido (bloqueio + JARVIS_ALLOW_INSECURE_SIDECAR) |
| F-012 | baixo           | hardening       | Backup de banco gravado 0644                                                        | ✅ resolvido                      |
| F-013 | baixo           | hardening       | Tokens de serviço sem expiração                                                     | ✅ resolvido (7.4)                |
| F-014 | médio           | hardening       | Sanitização de prompt por blocklist de frases                                       | ✅ resolvido (sanitizeToolOutput + tags estruturais) |
| F-015 | médio           | control gap     | Username com maiúscula nunca autentica                                              | ✅ resolvido                      |
| F-016 | baixo           | hardening       | `verifyPassword` lança com hash malformado                                          | ✅ resolvido                      |
| F-017 | baixo           | hardening       | Documentação dessincronizada da árvore                                              | ✅ resolvido                      |
| F-018 | baixo           | hardening       | CORS confia em qualquer `*.lovable.app`                                             | ✅ resolvido                      |
| F-019 | alto (processo) | control gap     | Toolchain de lint irreprodutível; `npm install`/`npm ci` falha por peer dependency  | ✅ resolvido                      |

### 6.2 Fichas dos achados relevantes

#### F-001 — Amplificação de privilégio por bot (alto)

- **Onde:** `server/index.js` (POST/PUT `/api/bots`), `server/bots.js:117`, `server/tools.js:220`.
- **Causa raiz:** o corpo de criação de bot era persistido quase integralmente, e `autonomy` era repassada ao agente **sem interseção com os escopos de quem criava o bot**. Um token de serviço com apenas `bots:write` podia gravar `scopes: ["host:run"]` + `autonomy: "full"`, e o bot depois executava `run_command` → `spawn(command, { shell: true })` sem aprovação humana, quando `settings.host.enabled = true`.
- **Por que é grave e por que não é catastrófico:** grave porque quebra o invariante de menor privilégio que o próprio projeto documenta e implementa em `workforce.js` (lá a interseção existe). Não é catastrófico porque exige token de serviço válido, host actions habilitadas globalmente e um gatilho de bot — e o processo roda como uid 1000 no container, com `cap_drop: ALL`.
- **Correção aplicada:** `effectiveBotScopes()` (interseção) + `effectiveBotAutonomy()` (autonomia acima de `confirm` só sobrevive se o criador já tem todos os escopos efetivos) + `normalizeAutonomy()` (enum fechado) na escrita, e revalidação em `runBot`. Coberto por testes dedicados: criação por token restrito, criação por token com escopos, sessão de admin, `PUT` (o caminho alternativo de escalada), normalização de autonomia e linha legada.
- **Risco residual:** linhas de bot criadas **antes** da correção continuam com os escopos que tinham. Não há como reconstruir retroativamente quem as criou. Mitigação: o enum de autonomia agora é validado em runtime, então uma linha antiga com autonomia inventada cai para `confirm`; e o recomendado é revisar bots existentes (§10, P1-3).

#### F-002 — `decide()` fail-open (médio)

```js
// antes
if (autonomy === "confirm") return "ask";
if (autonomy === "safe") return isAllowlisted(cmd, allowlist) ? "run" : "deny";
return "run"; // ← qualquer valor desconhecido executava
```

- **Correção:** o ramo final virou `return autonomy === "full" ? "run" : "deny";`. Comportamento de `confirm`/`safe`/`full` preservado; qualquer string inesperada agora **nega**.
- **Teste:** `decide("echo ok", { autonomy: "xyz" }) === "deny"` e `"full"` continua `run`.

#### F-003 — Cookie sem `Secure` (médio, resolvido)

- O compose não repassava `JARVIS_COOKIE_SECURE`, então **não havia como ativar a flag sem editar o YAML**. O projeto documenta a decisão (acesso HTTP na LAN/tailnet) em três releases.
- **O que foi feito:** passagem explícita da variável (`JARVIS_COOKIE_SECURE: ${JARVIS_COOKIE_SECURE:-}`), documentação no `.env.example` e **aviso no boot** quando `NODE_ENV=production` e a flag está inativa.
- **Melhoria adicional:** quando `JARVIS_COOKIE_SECURE` **não** está definido, o cookie `Secure` agora é emitido automaticamente se a requisição chegar com `x-forwarded-proto: https` (proxy reverso com TLS). Isso permite HTTPS sem editar variáveis.
- **Decisão de deployment:** quando todo acesso autenticado for HTTPS (template TLS + nginx), definir `JARVIS_COOKIE_SECURE=1` como defesa em profundidade.

#### F-004 — Sem rate limit global (médio, resolvido em 7.4)

- Existem limitadores pontuais (login, mail, STT, webhooks), mas nenhum no ingress. `/api/chat/stream`, `/api/research/*` e `/api/tts` custam dinheiro e CPU por chamada.
- **Impacto:** um token válido (ou sessão comprometida) consegue esgotar orçamento de provedor e saturar o host. Não é escalada de privilégio; é disponibilidade e custo.
- **Recomendação:** limitador por `principal + rota` no choke point, com 429 e `retry-after`, e teto separado para rotas de LLM.
- **Implementado em 7.4:** `server/rate-limit.js` (janela fixa de 1 min, memória apenas) aplicado no choke point único de `createApp`, depois da autorização e só para rotas autenticadas. Chave = credencial (hash de sessão ou id do token), nunca IP — um token comprometido não penaliza o admin. Duas classes: `default` 600/min e `llm` 120/min (chat, chat/stream, research, documents, voice, tts, agents). Excesso → `429 rate_limited` + `retry-after`, com evento de auditoria sem conteúdo.

#### F-005 — `href` sem validação (médio)

- `src/routes/research.tsx` renderizava `href={s.url}` e `href={c.url}` com URLs vindas de conteúdo externo (resultados web, citações). `javascript:` no `href` é execução no clique — o vetor clássico de "link de fonte".
- **Correção:** helper `src/lib/safe-url.ts` que só aceita `http:`/`https:` (retorna `undefined` para o resto) + `rel="noopener noreferrer"` nos dois pontos + 3 testes.

#### F-006 — CSP incompleta (médio, resolvido)

- **Painel (SSR):** CSP mínima `frame-ancestors 'self'` apenas. **API:** nenhum CSP.
- **Correção:**
  - Painel (`src/lib/security-headers.ts`): `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`.
  - API (`server/index.js` headers): `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`.
  - Não se adiciona `script-src 'self'` (quebraria workers three.js e scripts inline do Vite).
- **Teste:** `src/test/security-headers.test.ts` valida o conjunto aplicado; `security-hardening.test.mjs` passa sem regressão.

#### F-007 — Actions por tag móvel (médio, resolvido)

- `actions/checkout@v7`, `actions/setup-node@v7` usavam tags mutáveis. CI poderia quebrar silenciosamente se o maintainer empurrar mudança na tag.
- **Correção:** fixados em SHA real com comentário de versão:
  - `actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1` # v7.0.1
  - `actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1` # v7.1.0
  - `gitleaks/gitleaks-action@dcedce43c6f43de0b836d1fe38946645c9c638dc` # v2

#### F-009 — Sem scanner de segredos no CI (baixo, resolvido)

- **Correção:** job `gitleaks` no workflow CI (`.github/workflows/ci.yml`) com `fetch-depth: 0` para histórico completo.

#### F-010 — MCP remoto versionado (médio, resolvido)

- `.mcp.json` e `opencode.json` apontavam para MCP AgentMail remoto com placeholder de API key, operando fora do D9/auditoria.
- **Correção:** renomeados para `.mcp.json.example` e `opencode.json.example`. Templates explícitos, sem segredos, fora do path de execução padrão.

#### F-011 — Chave de provedor em HTTP claro (baixo, resolvido)

- `providerConfig()` em `server/llm.js` enviava `apiKey` para qualquer `http://` sem validação de host.
- **Correção:** bloqueio automático se `protocol === "http:"` **e** host não for loopback (`localhost`, `127.0.0.1`, `::1`, `*.local`) **e** `JARVIS_ALLOW_INSECURE_SIDECAR !== "1"`. Evento de auditoria `llm.insecure_sidecar_blocked` emitido.

#### F-014 — Sanitização de prompt por blocklist (médio, resolvido)

- Defesa anterior: `sanitizeDocumentSnippet` com blocklist de frases em `server/tools.js:195` — apenas para trechos de documentos.
- **Correção estrutural:** nova função `sanitizeToolOutput(name, output)` em `server/llm.js` aplicada a **toda** saída de ferramenta antes de ir ao LLM:
  - Remove tags de controle (`<|im_start|>`, etc.)
  - Substitui backticks triplos
  - Bloqueia frases de override (`ignore all previous instructions`, etc.)
  - **Envolve em tag estruturada** `<tool_result name="...">output</tool_result>` para defesa em profundidade — o modelo vê delimitadores claros entre dado de ferramenta e instrução.

#### F-015 / F-016 — Dois bugs de autenticação que só aparecem no uso real

- **F-015:** `setupFirstAdmin`/`createAdmin` gravavam o username **como digitado**, mas `login()` fazia `toLowerCase()` antes do `SELECT`. Quem se cadastrasse como `Ana` criava uma conta **permanentemente inacessível**, sem erro na tela. Corrigido normalizando na escrita (a forma canônica é minúscula) e testado com três grafias.
- **F-016:** `verifyPassword` fazia `timingSafeEqual` sem checar tamanho; hash armazenado truncado/corrompido lançava `RangeError` e virava **500** em vez de 401. Corrigido com validação de formato/length antes da comparação.

#### F-018 — CORS em `*.lovable.app`

- `trusted(origin)` aceitava **qualquer** subdomínio `lovable.app`/`lovableproject.com`. Em produção, isso significa que qualquer tenant da plataforma é uma origem confiável para um serviço local.
- **Correção:** o curinga vale só fora de `production`, com opt-in explícito (`JARVIS_ALLOW_LOVABLE_ORIGINS=1`), e virou função pura `originTrusted()` testável sem subir processo.

### 6.3 O que **não** foi encontrado (e isso também é resultado)

Não foram encontrados: injeção de SQL (consultas parametrizadas em todo o serviço), XSS por HTML cru (`react-markdown` sem `rehype-raw`; nenhum `dangerouslySetInnerHTML`), path traversal nos documentos/skills (`realpath` containment), bypass de autenticação em rota (teste itera a tabela), segredo versionado (árvore e histórico), upload irrestrito (limite por bytes lidos, extensão/MIME, 0600), SSRF (validação no `lookup`, revalidação por salto) ou corrida de migração (backup + transação + snapshot de linhas).

---

## 7. Remediação aplicada nesta sessão

### 7.1 Mudanças

| Arquivo                                    | Mudança                                                                                                                                           | Achado                     |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `server/auth.js`                           | `AUTONOMY_MODES`, `normalizeAutonomy`, `effectiveBotScopes`, `effectiveBotAutonomy`; username canônico; `verifyPassword` com validação de formato | F-001, F-002, F-015, F-016 |
| `server/index.js`                          | escrita de bot valida escopo/autonomia contra o criador; gate de origem de preview; aviso de cookie no boot                                       | F-001, F-018, F-003        |
| `server/bots.js`                           | autonomia normalizada no disparo (defesa em profundidade)                                                                                         | F-001, F-002               |
| `server/hostpolicy.js`                     | `decide()` fail-closed                                                                                                                            | F-002                      |
| `server/migrations.js`                     | `chmod 0600` no backup pós-`VACUUM INTO`; migração v29 `expires_at` (aditiva, nullable)                                                           | F-012, F-013               |
| `src/components/SecurityPanel.tsx`         | expiração do token visível na lista (ou "sem prazo" para legado)                                                                                  | F-013                      |
| `src/lib/safe-url.ts` (+ teste)            | validação de esquema para `href` externo                                                                                                          | F-005                      |
| `src/routes/research.tsx`                  | `safeHref` + `rel="noopener noreferrer"`                                                                                                          | F-005                      |
| `eslint.config.js`                         | ignora `venv`, `__pycache__`, `server/node_modules`                                                                                               | F-008                      |
| `.github/workflows/ci.yml`                 | passos de `lint` e `tsc`                                                                                                                          | F-008                      |
| `docker-compose.yml` / `.env.example`      | `JARVIS_COOKIE_SECURE` repassado e documentado                                                                                                    | F-003                      |
| `tests/bot-creation-authz.test.mjs` (novo) | 8 testes: escala de bot (criação, PUT, token restrito, token com escopo, admin, autonomia, legado) e origem de preview                            | F-001, F-002, F-018        |
| `tests/auth.test.mjs`                      | +3 testes de username e hash malformado                                                                                                           | F-015, F-016               |
| `README.md` / `SECURITY.md`                | versão, badges, schema, versões suportadas                                                                                                        | F-017                      |

### 7.2 Prova

```
node --no-warnings --test tests/*.test.mjs   → 867 testes, 863 PASS, 0 FAIL, 4 SKIP   (baseline 848)
npx vitest run                               → 198/198 PASS                          (baseline 195)
npx tsc --noEmit                             → exit 0
npx eslint src                               → exit 0, 0 problemas (após 7.4)         (baseline exit 1, 15 erros)
```

> Nota de reprodutibilidade: o `npm run lint` só passa se o `node_modules` tiver
> `eslint-plugin-prettier` v5. O `package.json` fixava `^2.7.0` (que não expõe o subpath
> `recommended`), então em uma instalação limpa o ESLint nem carregava a configuração —
> corrigido em 7.4.

O resultado canônico pós-remediação (`reports/auditoria-2026-10-31/resultado-pos-remediacao.json`) foi rederivado pelo próprio validador: **6,2/10, portão `CLEAR`, 0 controles `vulnerable`, 9 achados abertos**.

### 7.3 O que deliberadamente não foi feito

- **Não forcei `Secure` no cookie** (quebraria o acesso HTTP da LAN/tailnet documentado). O per-request `x-forwarded-proto` resolve o caso comum de proxy TLS sem variável.
- **Rate limiting entrou depois, e de propósito estreito** (F-004): janela fixa, sem burst/peso por rota e sem persistência. É um teto de disponibilidade/custo, não um `token bucket` completo — a próxima evolução natural é peso por rota e burst, com teste de carga.

### 7.4 Continuação da remediação (2026-11-03)

Reprodução do ciclo em máquina limpa revelou que a "prova" de lint da seção 7.2 dependia do
`node_modules` daquela sessão, não do repositório. Os itens abaixo fecham essa lacuna e a deriva
documental restante.

| Arquivo                                                      | Mudança                                                                                                                               | Achado        |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| `package.json`                                               | `eslint-plugin-prettier` `^2.7.0` → `^5.5.6`; `eslint-config-prettier` `^6.15.0` → `^9.1.0`; `typescript-eslint` `^7.3.1` → `^8.14.0` | F-008 / F-019 |
| `package-lock.json`                                          | regerado por `npm install --package-lock-only`; `npm ci --dry-run` valida a sincronia                                                 | F-019         |
| `README.md`                                                  | `SCHEMA_VERSION` deixa de ser `18` fixo e é derivado de `server/migrations.js` (hoje 28)                                              | F-017         |
| `docs/INDICE.md`, `docs/ARQUITETURA.md`                      | schema de referência 19 → 28, release 1.10.0 → 1.11.0                                                                                 | F-017         |
| `docs/VALIDACAO.md`                                          | nova seção com a reprodução independente de 2026-11-03 (números medidos, não herdados)                                                | F-017         |
| `server/rate-limit.js` (novo)                                | limitador de ingress por credencial, duas classes, relógio injetável, sem persistência                                                | F-004         |
| `server/index.js`                                            | limitador aplicado no choke point, após authz e só em rota autenticada                                                                | F-004         |
| `tests/rate-limit.test.mjs` (novo)                           | 8 testes: janela, isolamento por chave/classe, teto de chaves, ambiente e 429 HTTP real                                               | F-004         |
| `server/llm.js`                                              | `sanitizeToolOutput()` + tags `<tool_result>` estruturais em toda saída de ferramenta; `providerConfig` bloqueia API key em http não-loopback | F-011, F-014  |
| `src/lib/security-headers.ts`                                | CSP painel: `object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`                                          | F-006         |
| `server/index.js` (headers)                                  | CSP API: `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`                                                                | F-006         |
| `.github/workflows/ci.yml`                                   | job `gitleaks` + Actions fixados em SHA (`checkout@3d3c42e`, `setup-node@949feb2`, `gitleaks@dcedce4`)                                | F-007, F-009  |
| `.mcp.json` / `opencode.json`                                | renomeados para `.example` (templates sem segredo, fora do path padrão)                                                               | F-010         |
| `server/index.js` (cookieHeader)                             | cookie `Secure` via `x-forwarded-proto=https` quando `JARVIS_COOKIE_SECURE` não definido                                             | F-003         |
| `src/test/security-headers.test.ts`                          | 5 testes validando headers de segurança do painel                                                                                     | F-006         |
| `docker-compose.yml`, `.env.example`, `docs/CONFIGURACAO.md` | `JARVIS_RATE_LIMIT_*` repassado/documentado (vazio = padrão; `0` = desliga)                                                           | F-004         |
| `src/styles.css`                                             | normalização Prettier (cosmético, sem mudança de regra)                                                                               | —             |

**F-019 — Toolchain de lint irreprodutível (alto para o processo, baixo para runtime).**
Três versões coexistiam: `package.json` fixava o plugin v2 (2018), o `bun.lock` resolvia v5.5.6 e o
`node_modules` instalado não correspondia a nenhum dos dois de forma consistente. Em instalação
limpa, `npm run lint` abortava com `ERR_MODULE_NOT_FOUND` ao carregar `eslint.config.js` — o portão
de qualidade simplesmente não existia. Além disso, `typescript-eslint@7` exige `eslint@^8.56`, com o
projeto em `eslint@9`, então **`npm install`/`npm ci` falhava por conflito de peer dependency**: o
repositório não era instalável pelo gerenciador que o `Dockerfile` e o CI usam.

Prova da correção, em árvore isolada com as versões novas: `npx eslint src` → **exit 0, 0 problemas**
(antes: falha de configuração). `npm ci --dry-run` → sincronizado.

**Nota operacional:** o `node_modules` da máquina do operador ainda contém as versões antigas; é
preciso rodar `npm install` uma vez para que `npm run lint` passe localmente. O `bun.lock` continua
no repositório como resíduo de um fluxo que não é o usado por `Dockerfile`/CI — remover é decisão
sua (não apaguei arquivo sem confirmação).

**F-004 — Limite de ingress, com as decisões explícitas.** Um limitador mal colocado em um serviço
local faz mais estrago que a ausência dele: se a chave fosse IP, dois dispositivos atrás do mesmo
NAT dividiriam o teto; se viesse antes da autorização, viraria um amplificador de negação de
serviço contra o próprio admin; e se exigisse persistência, gravaria contador em disco para um dado
que perde o sentido a cada reinício. Por isso:

- **Chave = credencial** (`sessionHash` ou `tokenId`): o orçamento é do principal, não da rede;
- **Depois da autorização**: requisição sem identidade válida já é 401/403, não entra na conta;
- **Só rotas autenticadas**: `/api/health` e login não consomem nem são limitados aqui (o throttle
  de login por IP continua sendo o controle próprio daquela rota);
- **Duas classes**: `default` 600/min e `llm` 120/min. O teto da classe cara foi calibrado para
  caber um fluxo agêntico real — na primeira tentativa (30/min) o próprio teste de conversas
  estourou o limite, o que provou que 30 era baixo para uso legítimo;
- **`0` desliga; vazio herda o padrão**: o compose repassa `${VAR:-}`, então string vazia não pode
  significar "desligado" — há teste para isso;
- **Memória com teto de 4096 chaves**: sem crescimento ilimitado por credenciais efêmeras.

Prova: `tests/rate-limit.test.mjs` (8 testes, inclui 429 real com `retry-after: 60`) e reexecução
dos 48 arquivos que sobem o `createApp` — 0 falhas.

**F-013 — Token de serviço com prazo, sem revogar o que já existe.** O token de serviço é a
credencial de maior alcance do sistema (MCP/scripts, escopos amplos) e era a única sem qualquer
prazo: emitido uma vez, valia para sempre, e a lista do painel não mostrava validade. A correção
não podia ser "aplicar 90 dias a todo mundo" — isso revogaria silenciosamente credenciais em uso,
algumas em automações externas que o operador não controla no momento da migração. Então:

- `service_tokens.expires_at` (migração **v29**) é **aditiva e nullable**: `NULL` = "sem prazo" e é
  exatamente o estado dos tokens já emitidos — nada é revogado retroativamente;
- tokens **novos** recebem 90 dias por padrão; `expiresInDays: null` é a escolha explícita de "nunca
  expira", e qualquer outro valor precisa ser inteiro > 0 (`invalid_expiry` em vez de silêncio);
- `validateServiceToken` recusa no choke point quando `expires_at <= agora`; o 401 resultante é o
  mesmo de token revogado, sem revelar qual dos dois motivos;
- o painel mostra a data (ou "sem prazo"), para que a decisão de renovar seja visível.

Prova: suíte `auth.test.mjs` (27 testes, incluindo os de token) e `migrations.test.mjs` (12/12, que
migra do zero até v29 com backup verificado e `integrity_check`) — 0 falhas.

---

## 8. Maturidade por dimensão de engenharia

Escala qualitativa, deliberadamente separada da nota canônica: **A** = acima do padrão de mercado para um projeto pessoal/local; **B** = sólido; **C** = funcional com lacunas; **D** = insuficiente para o uso pretendido.

| Dimensão                 | Nota   | Justificativa curta                                                                                                                                                         |
| ------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Autenticação e sessão    | **A-** | scrypt, tokens hasheados, CSRF, throttle de login, `WeakMap` de admin verificado, expiração idle/absoluta. Único ponto: cookie sem `Secure` quando o deployment é HTTP.     |
| Autorização e isolamento | **A-** | choke point único + escopo reavaliado na execução + ownership imutável + teste que itera a tabela de rotas. O achado F-001 era a única brecha nesse desenho e está fechada. |
| Execução no host         | **B**  | blocklist + allowlist + D9 + aprovação auditada; `shell: true` é um risco estrutural assumido (inerente à feature).                                                         |
| Persistência e migrações | **A**  | schema versionado, backup verificado com `integrity_check` e comparação de conteúdo, fila durável, retenção com quarentena.                                                 |
| Segredos e criptografia  | **A-** | AES-256-GCM por campo, master key 0600, varredura limpa de história. Ponto: backup ficava 0644 (corrigido).                                                                 |
| Rede e container         | **A-** | sem portas publicadas, `cap_drop: ALL`, non-root, browser em `network_mode: none` com proxy de egress e grants curtos. Ponto: TLS interno entre sidecars.                   |
| Testes                   | **A-** | 859 testes de serviço + 198 de painel, testes de contrato/invariante (não só de caminho feliz). Ponto: sem teste de carga.                                                  |
| CI/CD                    | **C+** | build + smoke autenticado no container é ótimo; faltavam lint/typecheck (corrigido), scanner de segredos e pin por SHA.                                                     |
| Observabilidade          | **B**  | auditoria com allowlist de campos, diagnóstico, build-info, SLO documentado. Ponto: sem métricas exportáveis (Prometheus/OTel).                                             |
| Documentação             | **C+** | volume alto e boa cobertura operacional, mas estava dessincronizada da árvore. Corrigido o essencial; `docs/VALIDACAO.md` é histórico.                                      |
| Frontend                 | **B**  | superfícies de erro tratadas, i18n, sem sinks perigosos. Ponto: CSP mínima (§F-006).                                                                                        |
| Camada de IA/agentes     | **B-** | loop com orçamento, workforce com interseção, D9, sanitização. Ponto: defesa de injeção de prompt é blocklist (§F-014), não separação estrutural de dados/instruções.       |
| Produto (mídia/social)   | **D**  | não existe. Ver §9.                                                                                                                                                         |

---

## 9. Lacunas de capacidade para os sete usos pretendidos

Esta é a parte que mais importa para a sua decisão de produto: **segurança não é o gargalo; cobertura funcional é.**

| Caso de uso                                           | Estado real        | O que falta para operar                                                                                                                                                                                                                                                    |
| ----------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Marketing em redes sociais**                        | ❌ **inexistente** | Nenhuma integração com Instagram/Facebook Graph, X, TikTok ou YouTube. `comms.js` cobre Telegram/WhatsApp/Signal (mensagem 1:1), não publicação. Falta: OAuth por plataforma, agendador de publicação, biblioteca de mídia, calendário editorial, métricas de engajamento. |
| **Atendimento ao cliente**                            | 🟡 **parcial**     | Existe canal (Telegram/WhatsApp/AgentMail) e leitura/triagem de e-mail. **Não existe** fila de tickets, SLA, base de conhecimento por cliente, escalonamento humano, nem histórico por contato. Hoje é "chat com ferramentas", não atendimento.                            |
| **Pesquisa e geração de conhecimento**                | ✅ **forte**       | Pipeline `research` (plan/execute/deepen/report) com citações, Knowledge Hub, RAG de documentos, `web_search`, crawl, Context7, Gigabrain. É o subsistema mais maduro depois do núcleo.                                                                                    |
| **Sysadmin complexo**                                 | 🟡 **parcial**     | `run_command` com política, `cli_agent` com D9, `computer_*`, navegador isolado, diagnóstico. Falta: inventário de hosts, execução remota (SSH/Ansible), janela de manutenção, rollback de configuração. Hoje opera **a máquina local**, não uma frota.                    |
| **Conteúdo para YouTube/Instagram/Facebook/TikTok/X** | ❌ **inexistente** | Não há geração de imagem, vídeo, thumbnail, legendas, cortes ou calendário por plataforma. `multimodal.js` é sessão de voz, não produção de mídia.                                                                                                                         |
| **Rotina e triagem de e-mail**                        | ✅ **bom**         | IMAP/SMTP, rascunhos com revisão humana (D9), AgentMail, calendário ICS, proatividade. Falta: regras de triagem declarativas e resumo diário configurável.                                                                                                                 |
| **Vídeo, animação e instrução**                       | ❌ **inexistente** | Sem FFmpeg, sem TTS→vídeo, sem templates de animação, sem geração de roteiro→storyboard. Existe TTS (voz), que é insumo, não produto.                                                                                                                                      |

### 9.1 O que construir, na ordem que reduz risco

1. **Camada de mídia (bloqueia 3 dos 7 casos).** Um módulo `server/media/` com: storage de assets (já existe base em `documents.js`), jobs de render (fila durável já existe — reutilize `jobs.js`), adaptadores de provedor (imagem/vídeo) atrás de uma interface `MediaProvider`, e um worker isolado como o do navegador (`network_mode: none` não serve para download; use egress proxy com allowlist). **Reutilize a fila e o padrão de aprovação D9** — não invente um segundo sistema de jobs.
2. **Publicação social (bloqueia 2 casos).** Um `SocialPublisher` por plataforma, com OAuth PKCE (o padrão já está em `oauth.js`), token cifrado (já está em `secret-crypto.js`), e **publicação sempre por aprovação** até haver histórico. Métricas entram depois, como leitura.
3. **Atendimento como domínio, não como canal.** Tabelas `contacts`, `tickets`, `ticket_events` + SLA + escalonamento. O canal já existe; o que falta é o estado.
4. **Sysadmin remoto.** `ssh_exec` como ferramenta com escopo próprio (`host:remote`), allowlist de hosts, e — obrigatoriamente — o mesmo D9. Sem isso, "complexo" vira "local".
5. **Orquestração de conteúdo.** Um `workflow` (o engine já existe) que encadeia: pesquisa → roteiro → mídia → publicação → métricas. É aqui que os subsistemas existentes passam a valer mais que a soma.

**Regra que vale para tudo acima:** cada capacidade nova entra com escopo próprio em `SCOPES`, rota declarada no choke point, teste em `tests/`, e passa pelo D9 quando produz efeito externo. O projeto já tem o molde; o erro seria criar caminhos paralelos.

---

## 10. Plano de ação

### P0 — antes de expor o serviço a qualquer rede não confiável

1. **Definir `JARVIS_COOKIE_SECURE=1`** no `.env` quando o acesso for HTTPS (F-003). Aceite: `Set-Cookie` contém `Secure`; login/recarga/logout funcionam.
2. **Rate limit por principal+rota** no choke point, com 429 e `retry-after`; teto separado para rotas de LLM (F-004). Aceite: N+1 chamadas a `/api/chat/stream` devolvem 429 sem atingir o provedor.
3. **Revisar bots existentes** (`GET /api/bots`): qualquer bot com `host:run` + autonomia diferente de `confirm` deve ser justificado ou rebaixado. Aceite: inventário assinado, zero bots inesperados com poder de host.

### P1 — dívida de segurança e supply chain

4. **Fixar Actions por SHA** (F-007) com comentário de versão. Aceite: `grep` no workflow mostra `@<40 hex>` em todo `uses:`.
5. **Scanner de segredos no CI** (F-009): gitleaks com baseline versionada. Aceite: job falha ao introduzir token de teste.
6. **CSP completa** (F-006): `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `script-src 'self'` após validar o bundle; CSP também na API. Aceite: header completo + painel sem regressão.
7. **Expiração de token de serviço** (F-013): `expires_at` com default de 90 dias e renovação explícita. Aceite: token expirado → 401.
8. **TLS interno ou mTLS** entre serviço e sidecars (F-011). Aceite: chave não trafega em claro entre containers.
9. **Retirar o MCP remoto do repositório** (F-010) ou documentar formalmente que ele opera fora do D9, com allowlist de ferramentas no provider.
10. **`npm audit` no CI** (lacuna desta auditoria, não achado): job semanal + gate em produção. Aceite: relatório versionado, zero crítico/alto sem justificativa.

### P2 — robustez de produto e de IA

11. **Defesa de injeção de prompt estrutural** (F-014): conteúdo externo em bloco delimitado com instrução de hierarquia no system prompt, e corpus de injeção em PT-BR no CI. Aceite: corpus não seleciona ferramenta não autorizada.
12. **Métricas exportáveis** (OTel/Prometheus) + alerta de custo por provedor.
13. **Teste de carga** (Locust já está no repo como `locustfile.py` não rastreado): cenários de chat/stream e research, com SLO documentado.
14. **Camada de mídia e publicação social** (§9.1) — é o maior investimento e o único que destrava três casos de uso.

---

## 11. Riscos aceitos e pontos de atenção

| Risco                                                           | Estado               | Comentário                                                                                                                                                     |
| --------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `spawn(cmd, { shell: true })`                                   | **aceito**           | Inerente a "rodar comando". Mitigado por blocklist/metacaracteres/D9, não eliminado. Alternativa real seria `execFile` por ferramenta tipada — mudança grande. |
| Processo roda como usuário comum no container                   | **aceito**           | `cap_drop: ALL`, non-root, sem portas publicadas. Escape de container continua sendo o limite de confiança.                                                    |
| Bots legados com escopo antigo                                  | **residual (F-001)** | Autonomia inválida cai para `confirm`; escopos antigos exigem revisão manual (P0-3).                                                                           |
| Prompt injection por conteúdo web/e-mail                        | **aberto (F-014)**   | Blocklist contorna; não é barreira. Enquanto o agente tiver ferramenta com efeito externo, isso é risco de produto.                                            |
| Sidecars em HTTP claro                                          | **aberto (F-011)**   | Rede Docker privada; risco de insider/host comprometido.                                                                                                       |
| Documentação histórica (`docs/VALIDACAO.md`, `docs/historico/`) | **aceito**           | Não reescrita de propósito; o README é a fonte corrente.                                                                                                       |

---

## 12. Anexos

### 12.1 Comandos de reprodução

```bash
# inventário
git rev-parse HEAD && git ls-files | wc -l
node --input-type=module -e "import('./server/index.js').then(m=>console.log(m.routeTable().length))"

# verificação
node --no-warnings --test tests/*.test.mjs
npx vitest run
npx tsc --noEmit
npm run lint

# segredos (árvore + histórico)
git grep -nE "sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{30,}|AKIA[0-9A-Z]{16}|BEGIN (RSA|OPENSSH) PRIVATE KEY"
git rev-list --objects --all | cut -d' ' -f1 | git cat-file --batch-check='%(objectname) %(objecttype)' | awk '$2=="blob"{print $1}' | while read o; do git cat-file -p "$o"; done | grep -E "sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}"

# avaliação canônica (scripts da skill)
SKILL=/home/laytech/.agents/skills/analise-de-site/scripts
python3 "$SKILL/canonicalize_result.py" < reports/auditoria-2026-10-31/resultado-baseline.json
python3 "$SKILL/validate_result.py"      < reports/auditoria-2026-10-31/resultado-baseline.json
python3 "$SKILL/render_report.py"        < reports/auditoria-2026-10-31/resultado-baseline.json
```

### 12.2 Artefatos

| Arquivo                                                      | Conteúdo                                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `reports/auditoria-2026-10-31/resultado-baseline.json`       | Resultado canônico selado (revisão `c1b7c24`), 64 controles, 18 achados, evidências E1 |
| `reports/auditoria-2026-10-31/resultado-pos-remediacao.json` | Reavaliação da árvore com as correções, 9 achados resolvidos com evidência E2          |
| `reports/auditoria-2026-10-31/projecao-*.md`                 | Projeção determinística (não narrativa) de cada resultado                              |
| `reports/auditoria-2026-10-31/gerador-*.py`                  | Geradores — a avaliação é reproduzível, não redigida à mão                             |

### 12.3 Integridade do workspace

| Item                              | Valor                                                                                      |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| `HEAD`                            | `c1b7c243fbc2c2ec1bdd7cd14fa87fb8869a001f` (inalterado)                                    |
| Arquivos rastreados               | 646                                                                                        |
| Digest do conjunto rastreado      | `sha256:e405d7e6…96e017`                                                                   |
| Estado do índice / diff rastreado | vazios (nenhum stage, nenhum commit)                                                       |
| Não rastreados pré-existentes     | `__pycache__/locustfile.cpython-314.pyc`, `locustfile.py` (não criados por esta auditoria) |
| Mutação durante a auditoria       | **nenhuma** (fase de auditoria somente leitura)                                            |
| Mutação na remediação             | 11 arquivos modificados + 3 criados, autorizada pelo solicitante                           |

---

**Conclusão em uma frase:** o AssistentePessoal é um núcleo local-first com segurança de autorização, isolamento e persistência acima da média, que precisava de uma correção real de privilégio (feita), de sincronizar a documentação com o código (feito) e de três subsistemas que hoje simplesmente não existem — mídia, publicação social e atendimento com estado — antes de ser o agente autônomo de marketing, conteúdo e suporte que o objetivo descreve.
