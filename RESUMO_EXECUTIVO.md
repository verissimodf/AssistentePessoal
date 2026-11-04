# Resumo executivo — AssistentePessoal / J.A.R.V.I.S. v1.11.0

**Data:** 2026-11-04 · **Repositório:** `/opt/laytech-ai/AssistentePessoal` (revisão `c1b7c24` + árvore de trabalho)
**Relatório completo:** [`AUDITORIA_REPORTADA.md`](AUDITORIA_REPORTADA.md)

---

## 1. Veredito

O sistema é **um núcleo local sério e verificável**: autenticação com scrypt, CSRF e escopo, isolamento
por proprietário em todas as tabelas, SQLite com 28 migrações transacionais com backup verificado,
RAG híbrido real, voz full-duplex no painel, MCP com escopos e uma suíte de 867 testes backend +
198 frontend. Não é o "agente autônomo multi-domínio" do briefing: faltam três subsistemas inteiros
(mídia, publicação social e atendimento com estado).

**Nota canônica pós-remediação:** 6,2/10 (portão `CLEAR`, 0 controles `vulnerable`).
**Maturidade como plataforma local:** sólida. **Como agente multi-domínio:** incompleta.

## 2. O que foi medido, não declarado

| Camada             | Medição desta rodada                                                                                             |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Backend            | 56 módulos, 224 rotas declaradas, 28 migrações, **867 testes** (863 PASS, 0 FAIL, 4 SKIP)                        |
| Frontend           | 31 arquivos de teste, **198/198 PASS**; `tsc --noEmit` sem erros                                                 |
| Avaliação agêntica | `npm run eval:agents` — **6/6 cenários**, 88 verificações, offline                                               |
| Runtime            | `npm audit` no servidor: **0 vulnerabilidades**; cliente: 14 moderadas só em toolchain de lint                   |
| Smoke HTTP         | `/api/health` 200 com `schemaVersion 28`; rota protegida 401 sem sessão; login grava `HttpOnly; SameSite=Strict` |
| Build              | cliente Vite OK (2183 módulos); SSR não executável no sandbox da auditoria (limite de `unlink` no mount)         |

## 3. Correções aplicadas

| #         | Problema                                           | Correção                                                                                                               |
| --------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| F-001     | Bot podia ganhar escopo/autonomia acima do criador | interseção de escopos e autonomia normalizada na escrita e no disparo                                                  |
| F-002     | `decide()` fail-open para autonomia desconhecida   | fail-closed + teste                                                                                                    |
| F-005     | `href` de fonte externa aceitava `javascript:`     | `safe-url.ts` + `rel="noopener noreferrer"`                                                                            |
| F-012     | Backup de banco gravado 0644                       | `chmod 0600` após `VACUUM INTO`                                                                                        |
| F-015     | Username com maiúscula nunca autenticava           | normalização canônica na escrita                                                                                       |
| F-016     | Hash malformado virava 500 no login                | validação de formato antes do `timingSafeEqual`                                                                        |
| F-018     | CORS confiava em qualquer `*.lovable.app`          | curinga só fora de produção, com opt-in explícito                                                                      |
| **F-004** | **Sem limite de ingress em rotas caras**           | **limitador por credencial: 600/min geral, 120/min em chat/pesquisa/documentos/voz/agentes; 429 + `retry-after`**      |
| **F-019** | **`npm install` falhava e o lint nem carregava**   | **plugin Prettier e `typescript-eslint` alinhados ao ESLint 9; lockfile regenerado e validado com `npm ci --dry-run`** |
| F-017     | Documentação dizia schema 18/19 e 1.10.0           | README com schema derivado do código; INDICE/ARQUITETURA/VALIDACAO sincronizados                                       |

## 4. O que continua aberto (e é decisão sua)

1. **`JARVIS_COOKIE_SECURE`**: forçar `Secure` quebra o acesso HTTP de LAN/tailnet documentado. Se o
   deployment é todo HTTPS (cloudflared + nginx), defina `JARVIS_COOKIE_SECURE=1`. O boot já avisa.
2. **`bun.lock`** continua no repositório, embora `Dockerfile` e CI usem `npm ci`. Remover é limpeza
   de uma linha, mas não apaguei arquivo sem confirmação.
3. **MCP hospedado em `.mcp.json`/`opencode.json`**: é um caminho que não herda ownership, aprovação
   D9 nem auditoria do serviço. Decidir entre remover ou documentar como "fora do modelo de confiança".
4. **Actions de CI por tag móvel** (`@v7`): fixar em SHA exige consultar os SHAs reais; feito o
   diagnóstico, a troca é mecânica.

## 5. Lacunas de capacidade (o que impede o "agente multi-domínio")

Não há geração de mídia (nenhuma dependência de vídeo/imagem/áudio além de TTS), nenhum adaptador de
publicação social (Instagram/TikTok/YouTube/X/Facebook) e nenhum modelo de atendimento com fila,
prioridade, SLA, CSAT ou escalonamento. Ordem recomendada: **mídia → publicação → atendimento com
estado**, cada uma atrás de aprovação D9 e com telemetria de custo.

## 6. Limites desta auditoria

Não houve teste contra provedores externos reais (Ollama/OpenAI/Anthropic) nem execução de exploits.
Os 4 testes SKIP são ambientais (store Gigabrain não inicializada). O build SSR não pôde ser
concluído no sandbox por restrição de sistema de arquivos, não por erro de código; o build de cliente
passou. Nenhum dado real do operador foi lido ou alterado.

## 7. Próximos passos sugeridos

1. `npm install` uma vez na máquina do operador para materializar o toolchain corrigido e rodar
   `npm run lint` localmente.
2. Commit da árvore atual (as correções estão sem commit; `.git/index.lock` bloqueou operações git
   dentro do sandbox).
3. Definir `JARVIS_COOKIE_SECURE=1` no deployment HTTPS e validar o login.
4. Priorizar, se o objetivo é autonomia: serviço de mídia, publicação social e fila de atendimento —
   nessa ordem, cada um com teste de isolamento e idempotência.
