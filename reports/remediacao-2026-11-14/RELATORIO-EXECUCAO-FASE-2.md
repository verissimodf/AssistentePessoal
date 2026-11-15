# Relatório de execução — remediação Fase 2

Data: 2026-11-14
Repositório: `verissimodf/AssistentePessoal`
Checkout principal preservado: `/opt/laytech-ai/AssistentePessoal`

## A. Sumário executivo

| Frente | Estado local | Estado remoto | Veredicto |
| --- | --- | --- | --- |
| Baseline de lint (PR #107) | PASS | Todos os jobs PASS, incluindo Windows | PASS |
| TTS linear + PR #105 (PR #105) | PASS | Todos os jobs PASS, incluindo Windows | PASS |
| Segredos offline (PR #108) | PASS | Todos os jobs PASS, incluindo Windows | PASS |
| Auditoria por proprietário (PR #109) | PASS | Todos os jobs PASS, incluindo Windows | PASS |
| Migração v38 (PR #110) | PASS | Todos os jobs PASS, incluindo Windows | PASS |

Veredicto geral: **PASS**. Todas as frentes passaram localmente e no GitHub Actions, incluindo
Windows. Em 2026-11-15, após autorização humana explícita, as correções foram integradas
serialmente em `develop`, com CI verde entre cada PR. Nenhuma tag, release ou deploy foi executado.

## B. Estado Git

```text
main                          dea73014d491ff716c9e948af86fc1f44224a446
develop                       368943c24dc2225ba5a0156bfd2a0f80d0a745e6
fix/ci-prettier               247919767c8e747a69f9a75f7dcd6e2c841803d0
fix/security-p1                c6a574b
fix/security-offline-secrets  5b99818
fix/security-audit-ownership  04ba26a
fix/migration-engineering-v38 24883fa
docs/remediation-2026-11-14   2032b45
```

PRs:

| PR | Título | Base | Head |
| --- | --- | --- | --- |
| #105 | fix(security): resolve P1 provider disclosure and TTS ReDoS | develop | c45bf7f |
| #107 | fix(ci): resolve Prettier violations in develop baseline | develop | 2479197 |
| #108 | fix(security): prevent offline settings from persisting secrets | develop | 112c80a |
| #109 | fix(security): isolate audit reads by administrator | develop | e3bfc8a |
| #110 | fix(migrations): repair Engineering schema omitted in v36 | develop | aaabc8f |
| #111 | docs(remediation): add phase 2 execution and final reports | develop | head corrente |
| #113 | fix(ci): format crawler files required by the CI baseline | develop | ca37d6b |

As PRs foram atualizadas sobre o `develop` corrente antes de cada validação. A #113 corrigiu a
formatação do crawler exposta pelo primeiro CI pós-merge da #107; depois dela, a sequência
#110 → #105 → #108 → #109 passou integralmente.

A PR #112 (cleanup Windows) foi fechada como duplicata: seus dois commits foram incorporados à #107, que é a dependência das demais.

Nenhuma operação destrutiva, force-push, reset ou clean foi executada. Os merges autorizados desta
fase ocorreram somente em `develop`.

### WIP preservado

O checkout principal manteve, sem commit ou descarte:

```text
 M .planning/staging-rea.log
 M .planning/staging-trail.log
?? .ignore
?? backups/jarvis-2026-11-13T03-35-22-099Z-v0.db
?? backups/jarvis-2026-11-13T03-55-12-449Z-v0.db
?? backups/jarvis-2026-11-13T03-59-14-800Z-v0.db
```

Nenhum stash foi usado. O trabalho novo foi feito em worktrees independentes.

## C. Correções

### C.1 Baseline de lint — PR #107

- Defeito: 42 erros Prettier em `server/diagnostics.js` (2), `server/reach.js` (12) e
  `server/video/opuscar.js` (28).
- Causa: arquivos integrados em `develop` fora do formato do Prettier 3.9 do lockfile.
- Implementação: `prettier --write` exclusivamente nos três arquivos; sem mudança de lógica.
- Commit: `68f09ae`, seguido do cleanup Windows (`a936dba`, `2479197`).
- Testes locais: lint PASS; backend 1027/1027; frontend 199/199; `tsc` PASS; `eval:agents` PASS;
  build PASS; `npm audit` raiz/server 0.

### C.2 Scanner TTS linear — PR #105

- Defeito: `input.indexOf("]", labelStart)` reexaminava o sufixo para cada `[` sem fechamento,
  produzindo crescimento quadrático.
- Implementação: varredura monotônica única; rótulo, destino, parênteses aninhados e imagens no
  mesmo cursor; limite explícito de 8 KiB por destino; descarte do destino e preservação do rótulo
  em entradas incompletas; limite final de 12.000 caracteres preservado.
- Commit: `de115e9`.
- Regressão medida: 100k→400k `[` no código antigo ~46,7→690 ms (14,76x); no novo ~2,9→6,9 ms
  (2,37x). O caso de destino extenso antigo expunha `[label](example.com`; o novo devolve `label`.
- Testes: 15/15 em `tests/voice-tts.test.mjs`, incluindo 400k `[`, 400k `]`, links malformados,
  imagens, parênteses aninhados, rótulo/destino incompletos, entrada vazia e texto comum.
- REA: a PR #105 manteve a finalização corrigida; a migração v38 foi removida e isolada na #110.

### C.3 Segredos offline — PR #108

- Defeito: `saveSettings()` offline serializava o objeto completo em
  `localStorage["jarvis.demo.settings"]`, incluindo `apiKey`, tokens e senhas.
- Implementação: `sanitizeOfflineSettings()` recursivo com a mesma classificação do backend
  (`/key|token|password|secret/i`), remoção de strings/subárvores secretas, preservação de
  `hasKey` booleano e de campos não sensíveis. `loadSettings()` sanitiza e reescreve legado;
  JSON inválido retorna defaults sem apagar outras chaves; caminho online inalterado.
- Commit: `8f17a3e`.
- Testes: 13 casos em `src/test/bridge.test.ts`; frontend 205/205; backend 1027/1027; `tsc` PASS;
  lint PASS após a dependência #107; build/eval PASS; audit 0.

### C.4 Auditoria por proprietário — PR #109

- Defeito: `GET /api/audit` retornava os 200 eventos globais sem filtro; `audit:read` é concedível
  a tokens de serviço.
- Inventário: identidade aparece em `admin`, `adminId`, `by`, `owner`, `fromAdmin`, `toAdmin`.
  `adminId` foi adicionado à allowlist de `sanitizeAudit` para não perder eventos que já usavam
  esse nome.
- Implementação: filtro SQL por `principal.adminId` nesses campos, com `json_valid(detail)`.
  Sem coluna nova, sem reconstrução da tabela, sem alteração de registros. Eventos sem dono/globais
  ficam invisíveis em consultas pessoais. `?scope=all`/`?adminId=` não autorizam nada.
- Commit: `b2bc874`.
- Testes: 5 casos em `tests/audit-isolation.test.mjs`; backend 1032/1032; frontend 199/199;
  `tsc` PASS; lint PASS após #107; build/eval PASS; audit 0.

### C.5 Migração v38 — PR #110

- Defeito: duas migrações `version: 36`; banco já em 36 avançava para 37 sem o bloco de Engenharia.
- Implementação: DDL extraído para `ENGINEERING_SCHEMA` (mesmo conteúdo da v36 publicada) e nova
  migração `version: 38` com `CREATE ... IF NOT EXISTS` e `expect` das cinco tabelas. v36/v37 não
  foram editadas; `ownership` não foi reconstruída.
- Commit: `7db084c`.
- Testes: 10 casos em `tests/engineering-migration.test.mjs`, incluindo cenários A (v36 afetado),
  B (v37 afetado), C (tabelas já existentes/idempotência), D (instalação nova) e E (falha simulada,
  rollback, backup preservado e retry). Backend 1031/1031; frontend 199/199; `tsc`, lint, build,
  eval e audit PASS.

## D. Migrações

Esquema de origem dos fixtures: v36 e v37 sem o bloco de Engenharia.
Esquema final: v38.

Objetos criados pela v38:

- `engineering_projects` + `idx_eng_projects_owner`, `idx_eng_projects_repo`
- `investigations` + `idx_investigations_project`, `idx_investigations_owner`,
  `idx_investigations_idempotency`
- `evidence` + `idx_evidence_investigation`, `idx_evidence_owner`
- `learnings` + `idx_learnings_owner`, `idx_learnings_project`, `idx_learnings_repo`
- `decisions` + `idx_decisions_owner`, `idx_decisions_project`

Provas:

- v36 afetado: 36→38 cria as cinco tabelas, preserva `kv`/`admins`, `foreign_key_check` vazio.
- v37 afetado: 37→38 repara as tabelas e preserva dados.
- Tabelas já existentes: v38 não duplica nem altera registros; segunda execução é no-op.
- Instalação nova: 0→38 com tabelas, índices e tipos de ownership.
- Falha simulada em v38: rollback mantém `user_version=37`, remove o DDL parcial, mantém backup
  verificado e o retry chega a 38.

Nenhum banco de produção ou dado real foi usado. Backups e fixtures ficaram em diretórios temporários.

## E. Segurança

- TTS: sem regex com quantificadores aninhados; avanço monotônico; limite de destino e de saída.
- Offline: credenciais não são gravadas em `localStorage`; legado é limpo; caminho online intacto.
- Auditoria: A não vê B; token de A não vê B; eventos sem dono/globais não vazam; anônimo recebe 401.
- REA: evidência e conclusão na mesma transação; falha reverte evidência e marca `failed`.
- Gitleaks: PASS nos runs observados.
- Dependências: `npm audit` raiz e `server/` com 0 vulnerabilidades. Os 56 alertas pip do worker
  WanGP permanecem fora de escopo, conforme instrução.

## F. CI/CD

Runs observados durante a execução:

| PR | Run final | Resultado |
| --- | --- | --- |
| #105 | 43671626430 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #107 | 43671481909 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #108 | 43671507766 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #109 | 43671516073 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #110 | 43671526717 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #111 | 43671538364 (antes do relatório final) | Gitleaks, Ubuntu, Windows e Container: PASS |

Runs pós-merge observados durante a integração serial em `develop`:

| Commit integrado | Run | Resultado |
| --- | --- | --- |
| #113 — `c59eec6` | 43678248873 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #110 — `00debc9` | 43679760320 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #105 — `b4a509c` | 43683085031 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #108 — `64ddc34` | 43724397317 | Gitleaks, Ubuntu, Windows e Container: PASS |
| #109 — `368943c` | 43727143803 | Gitleaks, Ubuntu, Windows e Container: PASS |

O job de container do CI executa build da imagem, inicialização, API/painel 200, fluxo autenticado
em banco temporário e verificação de schema. Ele é a evidência de container usada neste relatório;
nenhum container de produção foi reiniciado ou alterado.

### Windows

A primeira execução da #107 após o lint chegou ao step `Testes do serviço local` e falhou em dois
testes por `EBUSY: resource busy or locked` ao remover `jarvis.db` no cleanup. A causa era uma
segunda conexão SQLite aberta por `server/db.js` depois que o teste já tinha aberto a sua. O cleanup
de `engineering-api.test.mjs` e `engineering-crud.test.mjs` agora fecha as duas conexões e usa
`rmSync` com retries. O commit está na #107; a #112 foi fechada como duplicata. O run final
`43671481909` passou o Windows, incluindo `Testes do serviço local` e `Serviço sobe e responde`.

## G. Evidências — comandos principais

```text
npm run lint
node --no-warnings --test tests/*.test.mjs
npx vitest run
npx tsc --noEmit
npm run eval:agents
npm run build
npm audit --omit=dev
node --no-warnings --test tests/engineering-migration.test.mjs
node --no-warnings --test tests/audit-isolation.test.mjs
node --no-warnings --test tests/voice-tts.test.mjs
```

Contagens locais por branch:

| Branch | Backend | Frontend |
| --- | --- | --- |
| fix/ci-prettier | 1027 | 199 |
| fix/security-p1 (após separar v38 e merge develop) | 1046 | 199 |
| fix/security-offline-secrets | 1027 | 205 |
| fix/security-audit-ownership | 1032 | 199 |
| fix/migration-engineering-v38 | 1031 | 199 |

## H. Pendências

1. Integrar e validar a PR documental #111; depois confirmar o estado cumulativo antes do gate de
   promoção de `develop` para `main`.
2. 56 alertas pip do `wangp-worker` permanecem fora de escopo, conforme instrução; o manifest é
   copiado de upstream fixado e exige bump dedicado validado em máquina com GPU.
3. A PR #112 foi fechada como duplicata; os commits de cleanup Windows estão na #107, que é
   dependência de CI das demais branches empilhadas.

Não há bloqueio técnico de CI conhecido: Windows, Ubuntu, Gitleaks e Container passaram nas
correções integradas em `develop`.
