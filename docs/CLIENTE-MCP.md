# Cliente MCP governado (Fase 1, item 1.8 — Pacote G)

O J.A.R.V.I.S. já era **servidor** MCP (`server/mcp.js`: outros clientes usam
memória/RAG/skills dele). Este pacote o torna também **cliente** de servidores
MCP registrados pelo admin dono — com governança, não com confiança implícita.
Decisão F5: **somente fixture local nesta rodada**; nenhum servidor externo
real é registrado por este código, e conectar um de verdade exige aprovação
separada. É a fundação da futura integração com o Muse (Fase 3): o desenho é
o de produção, a prova é com fixture.

## Modelo de ameaça

| Ameaça | Tratamento |
|---|---|
| Ferramenta nova/desconhecida executando sem revisão | Descoberta coloca tudo em **quarentena**: invisível para agentes e inexequível até o admin classificar |
| Servidor muda a definição depois de classificado (rug pull) | Hash da definição (nome+descrição+schema) gravado na classificação; mudança na redescoberta **volta para quarentena** e perde escopo/D9 |
| Efeito externo sem aprovação humana | Classificação declara D9 ou não; com D9 (ou política `require_approval`), a chamada só enfileira aprovação com **fingerprint dos argumentos** e revalida tudo na execução |
| Prompt-injection na saída/descrição | Saída delimitada (`<<<MCP_UNTRUSTED …>>>`), neutralizada e truncada; descrição neutralizada no catálogo; instrução do servidor é dado, nunca ordem |
| Timeout com efeito incerto | Estado **unknown**, sem reexecução automática; auditoria registra o desfecho |
| Segredo vazando | Variáveis de ambiente cifradas (AES-256-GCM, `master.key`), API devolve só os nomes, auditoria/log nunca carregam argumentos, segredos ou saída; stderr do servidor é descartado |
| Outro admin acessando | Tudo é do dono (`owner_admin_id`): listar, classificar, descobrir e executar de outro dono = não existe |
| Comando arbitrário via agente/modelo | Registro só em **sessão humana verificada** (rotas `session`); comando absoluto, sem shell, sem interpolação, argv registrado, ambiente mínimo, cwd isolado em `data/mcp/<id>` |
| Servidor hostil travando/inundando | Timeout de descoberta/chamada, teto de linha/resposta/schema/ferramentas, concorrência limitada por servidor e global, processo efêmero por operação |

**Limite honesto:** registrar um servidor stdio é confiar em **código local**
(equivalente a `host:run`). A quarentena governa quais ferramentas os agentes
podem chamar e sob qual escopo/aprovação — ela **não é sandbox** do processo
registrado. Por isso o registro é só do admin humano, o servidor nasce
desabilitado, e `host:run`/`settings:write`/`bots:write`/`agents:write` são
escopos proibidos de classificação (esconderiam o risco em vez de declará-lo).

## Como registrar e classificar

Painel: Configurações → Agentes → **Cliente MCP governado**. Ou pelas rotas
(todas `session`, públicas continuam 7; total 389):

1. `POST /api/mcp/servers` `{ name, command, args?, env? }` — comando
   absoluto, `args` lista de strings, `env` segredos (cifrados, mascarados).
   Nasce **desabilitado**.
2. `POST /api/mcp/servers/:id/discover` — `initialize` + `tools/list`
   (paginado, com limites). Ferramentas entram em **quarentena**; definição
   alterada re-quarentena; ferramenta que sumiu é removida.
3. `POST /api/mcp/tools/:id/classify` `{ scope, requiresApproval }` — escopo
   **existente** do efeito (ex.: leitura → `documents:read`, envio →
   `comms:send`) e decisão D9. `POST /api/mcp/tools/:id/quarantine` desfaz.
4. `POST /api/mcp/servers/:id/enable` — só então a ferramenta classificada
   aparece no catálogo, com nome público `mcp__<servidor>__<ferramenta>`.
   O agente ainda precisa listar esse nome nas suas tools.
5. `GET /api/mcp/calls` — auditoria sem conteúdo (servidor, ferramenta,
   escopo, desfecho, duração).

Execução: mesmo despachante das ferramentas internas (`callTool`):
re-checagem de escopo (`can()`), policy engine (inclusive alvo
`mcp__...` em política e `require_approval` forçando D9), D9 com fingerprint
quando classificado/forçado, saída delimitada como dado não confiável,
`unknown` sem retry. Schema **48** (`mcp_servers`, `mcp_tools`, `mcp_calls`).

Transporte: **somente stdio** nesta rodada (mínimo seguro). HTTP/streamable
fica para pacote futuro com aprovação separada — traz superfície própria de
SSRF, autenticação e redirecionamento que não deve entrar de carona.

## O que a fixture prova — e o que não prova

`tests/fixtures/mcp-fixture-server.mjs` (stdio, sem rede) tem leitura, efeito,
injeção com quebra de delimitador, lentidão (timeout), falha e eco de segredo.
`tests/mcp-client.test.mjs` prova: nascimento desabilitado e segredo
cifrado/mascarado; quarentena invisível e inexequível mesmo com servidor
habilitado; classificação só com escopo válido; execução delimitada; injeção
sem quebrar o delimitador; D9 enfileirando sem executar e executando uma vez
pós-aprovação com fingerprint; timeout → `unknown` sem retry; segredo fora de
listagem/auditoria; mudança de definição re-quarentenando; outro dono sem
acesso; desabilitar removendo do catálogo.

Não prova: servidor real de terceiros (protocolo além do subconjunto
`initialize`/`tools/list`/`tools/call`, recursos/prompts MCP, notificações),
transporte HTTP, sandbox do processo, nem comportamento sob carga. Nada disso
deve ser declarado como pronto antes de um pacote próprio com servidor real
aprovado pelo operador.

## Caminho para servidor real futuro

1. Aprovação separada nomeando o servidor, origem do binário/pacote e versão
   fixada (pin + hash, como as skills vendorizadas).
2. Registro pelo admin, descoberta, classificação ferramenta a ferramenta —
   efeito externo sempre com D9 na primeira rodada.
3. Transporte HTTP, se necessário, em pacote próprio (allowlist de destino,
   TLS, autenticação, anti-SSRF).
4. Só então a integração com o Muse (Fase 3) usa este cliente — ou o
   caminho inverso — com o mesmo contrato de quarentena/escopo/D9.
