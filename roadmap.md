# Roadmap de evolução

## Estado atual (18/12/2026)

Release atual **1.16.0**, schema **48** (fontes: `package.json`, `server/package.json` e
`server/migrations.js`). **Fase 0 — Confiança** completa no código (itens 0.1–0.8 e
consolidação do claude-red mergeados em 18/12/2026; deploy e teste real do Gmail pendentes
com o operador). Em andamento: **Fase 1 — Núcleo sustentável**, aprovada pelo operador em
18/12/2026 com as recomendações F1–F7, executada em pacotes de aprovação única
(A fundação segura → B monolitos backend → D observabilidade → C frontend → E RAG →
H integrações → G MCP governado → F voz). Pacote A (itens 1.1 tipos incrementais
JSDoc/checkJs + 1.10 testes de filas/contrato de rotas, duração de testes e inventário
de skips) mergeado em 18/12/2026. Pacote B (itens 1.2 quebra de `server/index.js` em
`server/routes/<domínio>.js` + 1.3 registro declarativo de ferramentas em
`server/tools/<domínio>.js`, comportamento idêntico provado por inventário ordenado de
rotas e equivalência de catálogo/escopos/D9) mergeado em 18/12/2026; rotas e
ferramentas do AgentMail isoladas em módulos próprios para a remoção total no PR-M3,
após o Gmail provado em uso real. Pacote D (item 1.5 observabilidade local:
readiness e métricas em memória restritas à sessão admin, log estruturado com
correlação, seção no painel de diagnóstico; nada exportado, decisão F2) mergeado em
18/12/2026, junto da integração consolidada das atualizações minor/patch do
Dependabot com paridade npm/bun. Pacote C (item 1.4 quebra de `src/lib/bridge.ts`
em módulos por domínio em `src/lib/bridge/<domínio>.ts`, com re-export pela
superfície pública idêntica e nenhum import de consumidor alterado) mergeado em
19/12/2026. Pacote E (item 1.6 avaliação de RAG: dataset sintético em pt-BR,
métricas recall@k/MRR sobre o caminho real de `searchDocuments`, linha de base
medida da camada offline com trava de regressão na suíte e camada host com
embeddings reais sobre snapshot somente leitura; amostras reais somente no
host, decisão F3) mergeado em 19/12/2026. Pacote H (item 1.9 verdade das
integrações: OpenClaw removido da declaração com trava anti-reintrodução e
configuração legada fail-closed; Telegram consertado — validação de token,
backoff, offset sem perda, deduplicação, estado visível sem segredo — com
testes dedicados e roteiro de teste real no host) mergeado em 19/12/2026.
Pacote G (item 1.8 cliente MCP genérico governado, decisão F5 somente fixture
local: registro stdio pelo admin em sessão humana, descoberta em quarentena,
classificação com escopo existente + decisão D9 e hash de definição com
re-quarentena automática, execução pelo mesmo despachante com saída delimitada
como dado não confiável e unknown sem retry, schema 48, rotas 389/7 públicas)
mergeado em 19/12/2026; servidor externo real exige aprovação separada.
Pacote F (item 1.7 voz, decisão F4 medir antes de otimizar: instrumentação de
latência por etapa — STT validação/serviço, geração, fila/síntese de TTS e
total até o primeiro áudio do servidor — sobre a observabilidade do Pacote D,
sem conteúdo e fail-open, tabela no diagnóstico, roteiro de medição real no
host e critérios para o pacote de streaming; nenhuma latência real declarada
antes da medição do operador) preparado para revisão, fechando os pacotes da
Fase 1.
Nenhuma sugestão vira funcionalidade ativa sem validar necessidade, segurança, operação e
recuperação.

## Histórico até a release 1.10.0 (30/10/2026)

O conteúdo abaixo é o registro histórico do roadmap até 30/10/2026, preservado como foi
escrito; versões, schemas e contagens citados nele referem-se àquela época.

## Fechamento operacional do ciclo 1.8.0 → 1.10.0 (26/10 a 30/10/2026)

- [x] **1.8.0–1.8.2:** AgentMail server-side com webhook Svix verificado, ownership explícito de
  inboxes (v13/v14), avaliação offline de fluxos agênticos no CI e hardening do scheduler (v15).
- [x] **1.9.0–1.9.3:** fila SQLite durável e idempotente (v16), retenção de memória opt-in com
  quarentena (v17), OAuth Gmail/Graph por PKCE (v18), STT local whisper.cpp como profile isolado,
  TTS validado com XTTS e navegador Playwright em worker sem rede com broker egress pinado (v19).
- [x] **1.10.0:** streaming NDJSON do chat (`/api/chat/stream`), citações com snapshot pontual
  (`meta.citations`), JEV Reflex advisory opt-in e atualização assistida por tag
  (`npm run update:release`). Sem migração nova (schema 19).
- [x] Backend **688/688**, frontend **109/109**, avaliação offline, TypeScript, build e smoke do
  container aprovados. Deploy de produção verificado: imagem `assistente-pessoal:1.10.0`,
  commit `2a3085f`, health `ok`, schema 19.

## Pendências operacionais

- [x] Curadoria das skills vendorizadas (Fase 0, item 0.8/D7): inventário em
  `skills/vendor/CATALOGO.json` (28 ativas = 4 embutidas + 24 vendorizadas de 4 fontes
  revisadas; 82 arquivos `SKILL.md` somente-referência de 106 vendorizados, mantidos como
  referência de agentes especializados, sem remoção e sem ativação). Proveniência do
  `claude-red` corrigida (commit zero virou desconhecido/não verificado; manifest/checksums
  alinhados aos arquivos reais; contagem corrigida para 79 skills únicas — 3 arquivos
  grandes fora do índice de busca haviam sido subcontados — e cópias duplicadas do
  `claude-red` consolidadas numa cópia única, provadas idênticas por tree SHA antes da remoção) e trava `scripts/check-skills-catalog.mjs` na suíte
  backend contra ativação sem revisão, proveniência inválida e contagem defasada. Com isso
  a Fase 0 (0.1–0.8) fica completa no código; deploy continua decisão do operador.
- [x] Ensaio automatizado de restauração (Fase 0, item 0.7/D6): `scripts/restore-drill.mjs`
  restaura o backup em diretório isolado e verifica manifesto de hashes, integridade/FK do
  SQLite, schema da fonte canônica, `master.key` e `mail-archive/`, medindo o tempo de
  recuperação; recusa destino em produção e nunca toca dados vivos. Modo CI sintético na
  suíte backend; modo host real documentado em `deploy/BACKUP-RESTORE.md`. Resta ao operador
  agendar o ensaio no host (instruções no runbook; nada foi agendado por este PR).
- [x] Cookie de sessão `Secure` por requisição (Fase 0, item 0.6/D5): modo auto com
  proxy confiável explícito (`JARVIS_TRUSTED_PROXIES`), overrides `=1`/`=0` e aviso de
  boot em produção. Resta ao operador definir o IP/CIDR do Nginx no `.env` após o deploy
  e conferir `Secure` no login HTTPS e ausência da flag no HTTP local.
- [x] Clientes diretos do MCP hospedado AgentMail removidos (Fase 0, item 0.3): templates
  `.mcp.json.example`/`opencode.json.example` apagados e configs locais no `.gitignore`.
  Resta ao operador apagar `.mcp.json`/`opencode.json` reais da máquina, se existirem.
- [ ] Reduzir dívida do lint em lotes pequenos; a execução da 1.8.2 encontrou 407 ocorrências
  Prettier e 8 violações `no-explicit-any` nos 14 arquivos analisados, além de 1 aviso. Evitar
  reformatar todo o código de uma vez junto de mudanças funcionais.

## Melhorias aprovadas e estado de operacionalização

### P1 — Qualidade do núcleo e operação

- [x] **Avaliação offline dos fluxos agênticos:** cenários versionados de chat, escolha de
  ferramentas, recusa/approval D9, injeção em documentos/e-mail e fallback entre provedores. Critério:
  execução sem rede/chaves e resultados determinísticos; `npm run eval:agents` produz relatório JSON
  por cenário e o CI executa os cenários.
- [ ] **Observabilidade local do router — parcial:** o endpoint protegido existente expõe contagens,
  latência, falhas, fallback e tokens estimados, mas os dados são voláteis e não há retenção configurável.
  Próximo passo: retenção local com limite/expurgo configurável e testes de ausência de conteúdo/PII.
- [x] **Hardening do scheduler — dedupe e concorrência:** limite de duas execuções por admin, uma por bot
  em voo e ledger SQLite para daily/interval/file; replay do mesmo gatilho é bloqueado após restart.
- [ ] **Retomada do scheduler — parcial:** execução interrompida vira `interrupted` sem replay automático,
  pois o efeito externo pode ter ocorrido. Implementar retomada segura exige idempotência por ferramenta
  e fluxo explícito de reconciliação; cancelamento cooperativo já existe.
- [ ] **Portão de release — parcial:** CI executa migração/testes e smoke descartável; o script verifica
  metadados OCI/build-info/API/painel. Ainda falta ensaio automatizado de rollback da aplicação com DB
  compatível, sem dados reais.
- [ ] **Ciclo de vida de memória:** corrigir, apagar e exportar JSON por admin entregue; política
  opt-in de retenção com prévia, quarentena restaurável e purga em lotes entregue na 1.9.0 (v17).
  A retenção automática permanece desativada por padrão — exige consentimento explícito do
  administrador.
- [ ] **Qualidade do RAG — parcial:** painel mostra trecho, documento, bloco, modo, relevância e motivo do
  fallback; estados de indexação existentes e corpus sintético cobrem fallback/injeção. Falta métrica
  offline comparável de precisão/recall.
- [ ] **Captura de conhecimento opt-in — parcial:** guardar memória manualmente já exige ação explícita;
  resumo de documento/conversa com prévia editável e confirmação antes de persistir ainda não existe.
- [ ] **Calendário — parcial:** ICS somente leitura já é suportado; CRUD local de tarefas não foi
  implementado. OAuth de e-mail (Gmail/Microsoft Graph, PKCE, escopos de envio opcionais com
  confirmação manual) foi entregue na 1.9.0 (v18); OAuth de calendário continua sem requisito de
  produto — manter ICS read-only.
- [x] **Política de conectores de e-mail:** manter IMAP/SMTP como opções avançadas e AgentMail server-side
  para a integração por webhook; envio continua sob D9. OAuth Gmail/Microsoft não será adicionado sem
  requisito de produto e validação de credenciais/escopos.
- [x] **Fila local de tarefas longa — durável:** entregue na 1.9.0 (v16): fila SQLite
  idempotente com payload cifrado, leases e recovery conservador. Pendente apenas a retomada
  automática (idempotência por ferramenta + reconciliação explícita, item abaixo).
- [ ] **Voz conversacional local — parcial:** TTS local validado com XTTS (1.9.1) e STT local por
  whisper.cpp entregue como perfil Docker isolado e opt-in (1.9.0). Streaming de voz ainda não foi
  validado com um motor/host em produção. Não habilitar captura ou persistência de áudio sem
  indicador e consentimento.

## Decisões atualizadas em 2026-10-30

- Sem retenção automática de memória por padrão; política opt-in entregue na 1.9.0 mantém período
  por administrador, preview e confirmação antes de remover dados.
- OAuth de terceiros entregue para **e-mail** (Gmail/Graph, Authorization Code + PKCE, tokens
  cifrados) na 1.9.0; calendário permanece ICS read-only até haver requisito de produto.
- Sem Redis ou novo serviço de jobs: a fila durável da 1.9.0 (v16) usa SQLite com payload cifrado
  e leases; nenhuma infraestrutura externa foi adicionada.
- STT local existe como perfil Docker opt-in e não faz parte do container homologado de produção;
  sem captura ou persistência de áudio sem indicador e consentimento.


## Regras para priorização

1. Resolver pendências de ownership e os caminhos de integração que contornam os controles antes de
   adicionar novos canais com efeitos externos.
2. Preferir capacidades de bibliotecas/SQLite existentes; uma nova dependência ou serviço precisa de
   benefício medido, custo operacional e plano de recuperação.
3. Toda funcionalidade que cruza dados de admins precisa de teste de isolamento e caminho fail-closed.
4. Toda ação externa precisa de idempotência, evidência de resultado e confirmação proporcional ao
   impacto.
5. Manter provedores externos opcionais; dados e configuração do assistente permanecem na máquina do
   operador por padrão.

## Decisões históricas (2026-10-23)

- Agentes e bots não receberam CRUD genérico sem decisão de produto sobre identidade, agendamento e
  aprovação; as APIs implementadas e o estado atual estão em `docs/ARQUITETURA.md`.
- Rascunhos de e-mail permanecem transitórios por design; envio por agente usa aprovação humana D9.
- Skills usam catálogo embutido, offline e idempotente por padrão. O modo de rede `full` continua
  opt-in explícito.
