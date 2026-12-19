# Integrações — estado verdadeiro

Fase 1, item 1.9. Este documento diz o que existe, o que não existe e o que
foi removido. Declaração em catálogo/painel sem módulo correspondente é
defeito; a trava `tests/integrations-truth.test.mjs` impede a reintrodução
do caso abaixo.

## OpenClaw — removido da declaração (2026-12-19)

Não havia módulo do servidor para OpenClaw: só uma entrada genérica no
catálogo do painel (`kind: "http"`), metadado de diagnóstico e linhas em
README/`docs/CONFIGURACAO.md` prometendo um provedor cujo endpoint de chat
respondia 404 no gateway. Removidos: entrada do catálogo, metadado de
diagnóstico, linhas e seção nas docs vivas. O adaptador HTTP genérico
(`server/http-integration.js`) continua para as integrações reais.

- **Configuração legada:** se as settings persistidas ainda tiverem uma
  integração `openclaw`, a resolução falha fechada com
  `integration_removed` e motivo claro — sem crash e sem chamada de rede.
  Apague a entrada no painel.
- **Histórico preservado:** menções em `docs/historico/`, `CHANGELOG.md`,
  `reports/` e scripts de infraestrutura do host (`restore-containers.sh`,
  bindings do Hermes) são registro do ambiente, não declaração de
  capacidade do produto, e permanecem.

## Telegram — existe, consertado, teste real pendente

Caminho real: **long-polling** (`getUpdates`), um loop por administrador,
token e `chatId` pareado nas **settings pessoais cifradas** (painel →
Comunicações). Não há webhook, mídia/voz nem aprovação D9 pelo Telegram;
aprovação continua no painel. Mensagem recebida só é aceita do chat pareado
(fail-closed) e roda com escopos reduzidos (`chat`, `web`, `memories:read`);
auto-resposta só com `autoReply: true` explícito.

Diagnóstico do histórico de token: na auditoria de 2026-10-26 o `getMe`
retornou 404 (token inválido/revogado) e o código antigo entrava em loop
silencioso a cada 3 s, sem estado visível. Correções em
`server/telegram.js` (testes com fake da Bot API em
`tests/telegram.test.mjs`):

- validação de formato do token e do chat pareado antes de montar aprovação
  de envio ou iniciar polling, com erro claro e sem vazar o token;
- token recusado (401/404), 429, rede e timeout viram erros tipados, sem
  corpo cru da API; estado por administrador via `getTelegramStatus`
  (sem token, sem chatId, sem conteúdo);
- backoff exponencial com teto de 5 min (token inválido espera o teto);
- offset só avança depois do handler concluir — falha não perde mensagem —
  e update duplicado é ignorado;
- envio só confirma entrega com o `message_id` do provedor.
- `.env.example` não declara mais `TELEGRAM_BOT_TOKEN`/`TELEGRAM_ALLOWED_CHAT_IDS`:
  eram variáveis mortas, nenhum código as lia.

### Roteiro de teste real no host (operador)

1. Deploy da `main` no host.
2. No @BotFather, gere/confirme o token do bot. **Nunca cole o token no
   chat** — só no painel (Comunicações → Telegram), junto do `chatId`
   pareado, e habilite o canal.
3. Envie uma mensagem do chat pareado e confirme que o agente responde no
   painel (e no Telegram apenas se `autoReply` estiver ligado).
4. Envie de outro chat e confirme que nada executa.
5. Peça um envio pelo agente, aprove no painel e confirme a entrega.
6. Se o token estiver revogado, o estado deve mostrar erro de token com
   espera longa — não loop de chamadas. Gere um novo no @BotFather e
   atualize no painel.

O que só o teste real prova: validade do token atual, pareamento do chat,
entrega ponta a ponta e comportamento com o bot em uso simultâneo por outro
cliente (conflito de `getUpdates`).
