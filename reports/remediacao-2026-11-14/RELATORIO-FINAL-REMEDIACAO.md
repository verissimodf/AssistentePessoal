# Relatório final — remediação P1, CI/CD e governança

**Data:** 2026-11-14 · **Executor:** OpenCode · **PR:** [#105](https://github.com/verissimodf/AssistentePessoal/pull/105)
**Branch de trabalho:** `fix/security-p1-2026-11-14` · **Integração:** `develop` · **Produção:** `main`

---

## A. Sumário executivo

**Veredicto: PARTIAL PASS.**

| Eixo | Estado | Evidência |
| --- | --- | --- |
| Vulnerabilidades P1 | **Corrigidas e comprovadas localmente** | testes de regressão falham no código antigo e passam no corrigido (§B) |
| Código e testes locais | **Verdes** | 1017 backend + 199 frontend, tsc, lint, eval, build, container (§H) |
| Pipeline remoto | **Bloqueado (plataforma)** | 4 jobs, 0 steps, 0 ms faturáveis, sem runner, em PR **e** `develop` (§C) |
| Documentação e versionamento | **Reconciliados** | README/SECURITY/INDICE/RUNBOOK/VALIDACAO (§F, §G) |
| PRs | **Classificadas** | §D |
| Branches | **Reconciliadas e limpas** | `develop` + `main`; 1 branch removida com evidência (§E) |
| Dependências | **npm zerado; pip triado** | 0 npm; 56 alertas pip no worker opcional (§I) |

O critério de encerramento do enunciado exige pipeline remoto verde. **Não é possível atingi-lo nesta conta**: nenhum runner é atribuído a job algum (§C). Declaro isso como bloqueio externo, não como sucesso.

---

## B. Vulnerabilidades

### B.1 Conselho enviava contexto a provedor desabilitado (P1 — PR #99)

- **Arquivo:** `server/llm.js` (`runConselho`).
- **Defeito:** `entry.enabled || entry.apiKey` incluía provedor com chave armazenada mesmo com `enabled: false`; configuração ausente também era aceita; o provedor principal era reinserido por fallback.
- **Correção:** participação exige `enabled === true`; removida a reinserção incondicional; painel vazio lança `conselho_unavailable` (falha fechada).
- **Testes:** `tests/conselho-research-a3.test.mjs`
  - habilitado participa;
  - desabilitado com chave recebe **0** chamadas (já existia);
  - **novo:** `apiKey` sem `enabled` explícito recebe **0** chamadas;
  - autorizados continuam respondendo; isolamento entre admins preservado.
- **Prova de regressão:** com o predicado antigo restaurado temporariamente, o teste novo falha com `expected: 0, actual: 1`. Restaurado em seguida.

### B.2 ReDoS na preparação de texto para TTS (P1 — PR #97)

- **Arquivo:** `server/voice.js` (`formatForSpeech`).
- **Defeito:** `(?:[^()\s]+|\([^)]*\))*` com quantificadores aninhados → backtracking excessivo em Markdown incompleto, bloqueando o event loop.
- **Correção:** varredura linear com cursor, limite de 8 KiB por span e consumo único de blocos malformados.
- **Defeito adicional encontrado nesta execução:** o commit `b0d5b80` deixou um `}` sobrando; o `while` era encerrado antes do `push`, e o `return` ficou fora da função (`SyntaxError: Illegal return statement`). **O arquivo não compilava** — por isso nenhuma validação local daquela versão poderia passar. Corrigido em `47f20cf`.
- **Testes:** `tests/voice-tts.test.mjs`
  - link e imagem incompletos com 50 mil caracteres terminam em < 500 ms e saída ≤ 12 000;
  - **novo:** imagem válida, parênteses aninhados e múltiplos links preservam apenas o rótulo.

### B.3 Achados adicionais (não corrigidos nesta PR)

| Achado | Evidência | Motivo de não corrigir aqui |
| --- | --- | --- |
| **Duas migrações com `version: 36`** | `server/migrations.js` (estúdio WanGP e engenharia); runner filtra `version > from` | Banco em v36 faz upgrade para v37 **sem** tabelas `eng_*` (reproduzido). Correção proposta na PR #110: migração `v38` idempotente, cenários v36/v37/instalação nova/rollback e verificação de linhas preservadas. |
| **`/api/audit` sem filtro de dono** | `server/index.js:1351` — `SELECT ... FROM audit ... LIMIT 200` global; `audit:read` é concedível a token | Exige modelagem (a auditoria não tem coluna de dono; o id está no JSON `detail`). Correção proposta na PR #109: filtro SQL por `adminId` nos campos de identidade do `detail`, com testes de isolamento. |
| **56 alertas pip** | `wangp-worker/requirements-wangp.txt` | Manifest copiado do upstream WanGP em commit fixado (“não edite localmente”); worker em perfil opcional. §I. |

---

## C. CI/CD

### C.1 Causa raiz

Todos os jobs falham **sem executar nenhum step**, com `runner_name` vazio e ~2 s de duração:

| Run | Branch | Jobs | Steps | Faturável |
| --- | --- | --- | --- | --- |
| `43663005233` | `fix/security-p1-2026-11-14` (6240d1c) | 4 falhos | 0 | 0 ms |
| `43659856709` | `fix/security-p1-2026-11-14` (b0d5b80) | 4 falhos | 0 | 0 ms |
| `43659695035` | `fix/security-p1-2026-11-14` (03407f7) | 4 falhos | 0 | 0 ms |
| `43620356307` | `develop` (`6052abf`) | 4 falhos | 0 | 0 ms |

Ações estão habilitadas (`enabled: true`, `allowed_actions: all`); não há runners self-hosted (esperado). Como o mesmo padrão ocorre em `develop`, **não é regressão da branch**. Logs retornam `BlobNotFound` e não há anotações.

**Conclusão:** bloqueio de plataforma (minutos/cobrança ou saúde de runners da conta), fora do código. Ação necessária: verificar cobrança/limite de Actions e a disponibilidade de runners do GitHub para a conta.

### C.2 Defeitos de CI que o código continha (e que teriam falhado)

1. `server/voice.js` não compilava → qualquer job de teste falharia no import.
2. Após integrar `main` em `develop`, a contagem fixa de ferramentas em `tests/diagnostics.test.mjs` (46) divergia do real (51). Corrigido em `8e89dae`, com o `deepEqual` de paridade `TOOL_META × TOOL_DEFS` mantido como guarda.

### C.3 Gitleaks

Executado localmente via container oficial sobre os 9 commits da branch: **9 commits, nenhum vazamento**. Nenhuma allowlist nova foi adicionada; as fixtures usadas nos testes são valores de baixa entropia e não foram marcadas.

---

## D. Pull Requests

| PR | Situação anterior | Intervenção | Situação final |
| --- | --- | --- | --- |
| #97 | CLOSED (não merged), `feature/g0dm0d3-adaptation` | Finding de TTS reimplementado e corrigido na #105 | **Incorporado na #105** |
| #99 | CLOSED (não merged), mesma branch | Finding do Conselho reimplementado e corrigido na #105 | **Incorporado na #105** |
| #100 | CLOSED, `jarvis-autonomy-avatar` | Branch preservada; tem commits exclusivos (avatar/autonomia) | **Funcionalidade parcialmente incorporada** (Avatar3D ativo); branch mantida |
| #101 | CLOSED (`develop` → `main`) | Substituída pelo fluxo normal de release | **Fechada corretamente** |
| #102 | MERGED (`main` → `develop`) | Sincronização anterior | **Integrada** |
| #103 | MERGED (`main`) | Funcionalidade (Agent Reach/Opuscar) ausente em `develop` | **Integrada a `develop`** nesta execução |
| #104 | MERGED (`develop`) | Coleta web/Crawl4AI e hardening | **Integrada** |
| #105 | OPEN, 4 jobs falhos, commit sem compilar | Correção de sintaxe, testes adicionais, docs, evidências | **Atualizada** (aguarda runner) |

---

## E. Branches

| Branch | Classificação | Ação |
| --- | --- | --- |
| `main` | Preservada | intacta (`17c3aaf`) |
| `develop` | Preservada e reconciliada | merge `main` → `develop` (`d271771`) + `8e89dae`; **12 à frente / 4 atrás → 0 atrás** |
| `fix/security-p1-2026-11-14` | Preservada | 4 commits novos, publicada |
| `jarvis-autonomy-avatar` | Preservada | commits exclusivos; aguarda avaliação |
| `codex/docs-plano-wangp` | Preservada | 1 commit exclusivo (plano WanGP) |
| `feature/g0dm0d3-adaptation` | **Removida** | tip é ancestral de `main` **e** `develop`; zero PRs abertas; zero commits exclusivos |

Conflito do merge `main`→`develop`: apenas `server/auth.js`, ambos os lados **adicionando** entradas distintas em `TOOL_SCOPES` → resolução por união, validada por `auth`/`http-auth`/`isolation` (57/57) e pela suíte completa (1027/1027).

---

## F. Versionamento

| Item | Valor reconciliado |
| --- | --- |
| Versão | `1.12.0` (`package.json` raiz e `server/`, lockfiles, tag `v1.12.0` → `8fe56df`) |
| Schema | `37` (`PRAGMA user_version`), `MIGRATIONS.length = 38` |
| Tag `v1.12.0` | presente em `main`; **não movida** |
| Release publicada | **não criada** nesta execução (fora de autorização) |

**Proposta SemVer:** a remediação é **patch** (`1.12.1`): corrige dois P1 e um erro de sintaxe sem mudar contrato público nem esquema. Não foi criada tag nem release.

**Pendência de esquema:** duplicidade `version: 36` (§B.3) é tratada na PR #110 (`v38`); enquanto não integrada, instalações atualizadas a partir de 36 ficam sem tabelas de engenharia. Isso é **defeito de integridade**, não de versão.

---

## G. Documentação

| Arquivo | Alteração |
| --- | --- |
| `README.md` | badge de schema 32→37; testes 859/198→1017/199; “release atual” 1.11.0→1.12.0 |
| `SECURITY.md` | adicionada a linha `1.12.x` como suportada |
| `docs/INDICE.md` | data/release/schema; referências de schema 32→37; runbook marcado como histórico |
| `docs/RUNBOOK-RELEASE-2026-10-18.md` | seção vigente 1.11.0/schema 32 → 1.12.0/schema 37 |
| `docs/VALIDACAO.md` | nova seção com os resultados medidos desta remediação |

Nenhuma contagem foi inventada: os números vêm das execuções registradas em §H.

---

## H. Evidências

**Commits**
- Branch da PR: `b0d5b80` → `47f20cf` → `66d1aea` → `f77ae18` → `6240d1c`
- `develop`: `6052abf` → `d271771` (merge) → `8e89dae`
- `main`: `17c3aaf`; tag `v1.12.0` = `8fe56df`

**Validação local (checkout limpo de `9f0a1e6`, Linux)**
| Verificação | Resultado |
| --- | --- |
| Backend (123 arquivos versionados) | 1017/1017 |
| Frontend `vitest` | 199/199 |
| `tsc --noEmit` | 0 erros |
| `npm run lint` | PASS |
| `npm run eval:agents` | PASS (exit 0) |
| `npm run build` | PASS |
| `npm audit` raiz / server | 0 / 0 |
| Gitleaks (9 commits) | nenhum vazamento |
| Container + `verificar-imagem-release.sh` | APROVADA — versão 1.12.0, schema 37, API e painel 200 |
| Fluxo autenticado em container efêmero | PASS (28 skills, rascunho, `test-connection` mock, TTS estruturado) |

**`develop` reconciliada (`8e89dae`)**
| Verificação | Resultado |
| --- | --- |
| Backend (suíte completa) | 1027/1027 |
| `tsc --noEmit` | 0 erros |
| `vitest` | 199/199 |
| `auth` + `http-auth` + `isolation` | 57/57 |

**GitHub**
- PR #105: OPEN, `MERGEABLE`, base `develop`, 9 arquivos.
- Runs: `43663005233`, `43659856709`, `43659695035`, `43620356307` — todos com 0 steps e 0 ms.
- Branch remota `feature/g0dm0d3-adaptation` removida.

---

## I. Pendências

1. **CI remoto não executa** (bloqueio de plataforma) — impede o critério “pipeline verde”. Requer ação do proprietário da conta.
2. **Windows não foi executado**: não há runner Windows disponível e não há máquina Windows neste ambiente. Todo o resultado acima é Linux. O job `Testes (windows-latest)` permanece **não verificável**.
3. **Migração duplicada v36** — defeito de integridade reproduzido; correção na PR #110.
4. **`/api/audit` sem filtro de dono** — vazamento de metadados entre admins; correção na PR #109.
5. **56 alertas pip** no `wangp-worker` — pin de upstream; requer bump do pin e validação em máquina com GPU.
6. **`docs/VALIDACAO.md` histórico** preserva números de 1.11.0 (não reescritos).
7. **Identidade dos commits**: os commits desta execução usam a identidade git local (`laytech-ia-debug`), não a do proprietário; não houve falsificação de autoria.
8. **WIP concorrente no checkout do host**: durante a execução, outro processo passou a modificar `server/index.js`, `server/tools.js`, `server/engineering.js`, `tasks/lessons.md` e `docs/PROPOSTA-JARVIS-ENGENHARIA.md` (correção do fluxo REA). Essas alterações foram **preservadas e não commitadas**; a validação final foi refeita em checkout limpo de `9f0a1e6` para não atribuir ao commit um estado de working tree alheio.

---

## J. Aprovação para a próxima etapa

**Não aprovado para merge em `main` neste estado.**

Motivos objetivos:
1. O pipeline remoto não executou nenhum step (§C); não existe prova de CI verde.
2. Windows não foi validado (§I.2).
3. Há defeito de integridade de migração aberto (§B.3) e vazamento de auditoria entre admins (§B.3).

O que **está** aprovado: o conteúdo técnico da PR #105 está localmente validado e pode seguir para revisão humana. A sequência recomendada é: (a) restabelecer runners do Actions; (b) tratar migração v36 e `/api/audit` em PRs próprios; (c) obter checks verdes em Ubuntu **e Windows**; (d) então avaliar merge em `main`.
