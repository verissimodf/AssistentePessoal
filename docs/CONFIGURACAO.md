# Configuração

Atualizado para **v1.15+ / Modernização Kayla** (runtime **Node 26**, esquema SQLite **v44**). A configuração de aplicação é feita no painel e persistida
cifrada em `data/jarvis.db`; variáveis de ambiente cobrem infraestrutura e segurança.

## Proveniência dos valores

A aba **Proveniência** mostra, para cada caminho efetivo, de onde o valor vem
(`GET /api/settings/provenance`, escopo `settings:read`):

- **padrão** — valor de fábrica (`PERSONAL_DEFAULTS`/`GLOBAL_DEFAULTS`);
- **pessoal** — `admin_settings` do administrador;
- **global** — política da instalação (`host`, `integrations`, `voice.localVoiceUrl`), alterável
  apenas por administrador verificado.

Segredos aparecem somente como `secret: true`; variáveis sensíveis aparecem como
definida/não definida, sem valor. O servidor nunca devolve chaves, tokens ou senhas.

## Variáveis de ambiente

| Variável                                        | Efeito                                                                             |
| ----------------------------------------------- | ---------------------------------------------------------------------------------- |
| `JARVIS_DATA_DIR`                               | diretório de dados (`/app/data` no container)                                      |
| `JARVIS_HOST` / `JARVIS_PORT`                   | bind da API; o entrypoint usa o IP do container, nunca `0.0.0.0`                   |
| `PANEL_PORT`                                    | porta do painel (8090 no container)                                                |
| `JARVIS_ALLOWED_ORIGINS`                        | origens permitidas, separadas por vírgula                                          |
| `JARVIS_COOKIE_SECURE`                          | vazio/`auto`: `Secure` só no HTTPS efetivo; `1` força sempre, `0` nunca (boot avisa em produção) |
| `JARVIS_TRUSTED_PROXIES`                        | IPs/CIDRs IPv4 de proxy cujo `X-Forwarded-Proto` é honrado no auto (ex.: Nginx na rede Docker); loopback sempre confiável |
| `JARVIS_ALLOW_INSECURE_SIDECAR`                 | `1` permite enviar chaves de API para `http://` não-loopback (padrão: bloqueado)  |
| `JARVIS_RATE_LIMIT_DEFAULT` / `_LLM` / `_PUBLIC`| teto de requisições/minuto por credencial/IP (padrão 600, 120 e 60)                |
| `JARVIS_MAX_UPLOAD` / `JARVIS_MAX_DOCUMENT`     | limites de upload/documento                                                        |
| `STIRLING_PDF_URL` / `VITE_STIRLING_PDF_URL`    | URL opcional do Stirling-PDF para ponte OCR automática de PDFs sem camada de texto |
| `JARVIS_SEARXNG_URL` / `JARVIS_CRAWL4AI_URL`    | motores reais de Deep Research e coleta web verificados por `/api/research/engines/health` |
| `MONTAGE_WORKER_URL` / `MEDIA_WORKER_URL`       | workers externos opcionais para render OpenMontage e OpenFilm (fail-closed se ausentes) |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                   | habilita OpenTelemetry OTLP somente quando explicitamente definido                 |
| `JARVIS_MAILFLARE_URL` / `JARVIS_MAILFLARE_FROM`| configuração portátil do adaptador Mailflare (sem defaults hardcoded)              |
| `JARVIS_MASTER_KEY`                             | chave mestra alternativa ao `data/master.key`                                      |
| `JARVIS_SERVICE_TOKEN`                          | token de serviço para MCP/scripts (criado no painel)                               |
| `JARVIS_GLOBAL_SKILLS_DIR`                      | hub de skills (padrão `$HOME/.agent-skills`)                                       |
| `JARVIS_SKILLS_SETUP`                           | `builtin` (padrão), `off` ou `full` (rede opt-in)                                  |
| `JARVIS_MAIL_TRANSPORT`                         | `imap` ativa o adaptador real de e-mail; ausente = mock (leituras simuladas; envio falha) |
| `XTTS_URL`                                      | endpoint do TTS local (padrão `http://xtts-service:8000`)                          |
| `XTTS_SPEAKER`                                  | voz pré-carregada do serviço XTTS (padrão `jarvis-ptbr`)                           |
| `JARVIS_STT_URL`                                | serviço local whisper.cpp; profile Docker `stt`, padrão interno `http://stt:8080`  |
| `JARVIS_BROWSER_WORKER_SOCKET`                  | socket Unix privado do worker Playwright; profile Docker `browser`                 |
| `GOOGLE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI`    | app OAuth Gmail; callback `/api/oauth/callback`                                    |
| `MICROSOFT_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI` | app OAuth Microsoft Graph; callback `/api/oauth/callback`                          |
| `MICROSOFT_OAUTH_TENANT`                        | tenant Microsoft (padrão `common`)                                                 |
| `JARVIS_NO_LISTEN`                              | `1` para testes sem abrir socket                                                   |

OAuth e STT são capacidades opcionais. O OAuth precisa de aplicações registradas e credenciais no
`.env`; valores vazios desativam a conexão. Configuração operacional, callbacks, escopos e modelo
local fixado por hash: [`OPERACAO-FILA-STT-OAUTH-RETENCAO.md`](OPERACAO-FILA-STT-OAUTH-RETENCAO.md).

## Provedores de IA

Os endereços abaixo refletem a topologia Docker atual; no modo local use `127.0.0.1`/`localhost`.

| Provedor                   | URL base padrão                    | Chave    | Estado 2026-10-26                                                  |
| -------------------------- | ---------------------------------- | -------- | ------------------------------------------------------------------ |
| Ollama                     | `http://ollama-llm:11434/v1`       | não      | **OPERATIONAL** (`/models` 200, 9 modelos)                         |
| Anthropic                  | `https://api.anthropic.com`        | sim      | BLOCKED-CONFIGURATION sem chave                                    |
| OpenAI                     | `https://api.openai.com/v1`        | sim      | BLOCKED-CONFIGURATION sem chave                                    |
| HuggingFace                | `https://router.huggingface.co/v1` | sim      | não testado                                                        |
| OmniRoute                  | `http://omniroute:20128/v1`        | sim      | **OPERATIONAL** (`/models` 200, 268 modelos; chat real 200 `PONG`) |
| OpenCode Go                | `https://opencode.ai/zen/v1`       | sim      | não testado                                                        |
| OpenRouter / Groq / Gemini | compatíveis com OpenAI             | sim      | não testados                                                       |
| OpenWebUI                  | `http://openwebui:8080/api`        | sim      | não testado                                                        |
| Headroom                   | `http://headroom:8787/v1`          | sim      | **OPERATIONAL** (`/models` 200, 9 modelos; chat 200 em 2026-10-27) |
| Compatível com OpenAI      | qualquer `/v1`                     | opcional | conforme configuração                                              |

O estado “operacional” da tabela é histórico, não uma garantia após o endurecimento do transporte.
O fallback local (Ollama) também exige configuração e conectividade; ele não é autorizado apenas
por ter nome de serviço Docker ou endereço privado.

### Sidecars de provedores: aprovação explícita de URL e IP

Por padrão, conexões a destinos privados são bloqueadas, inclusive o Ollama padrão
`http://ollama-llm:11434/v1`. Os arquivos Compose de produção e staging repassam as variáveis
abaixo ao serviço principal; valores ausentes ou vazios não autorizam nenhum destino. Antes de
qualquer implantação, o operador deve verificar independentemente o endpoint e os IPs do serviço
na rede compartilhada com o assistente. **Não copie automaticamente respostas DNS para a lista de
confiança**: a decisão de confiar e a conferência dos IPs são do operador.

Exemplo ilustrativo para um `.env` local protegido, não versionado (substitua o IP pelo endereço
verificado; não é um valor padrão do projeto):

```dotenv
JARVIS_TRUSTED_PROVIDER_URLS='http://ollama-llm:11434/v1'
JARVIS_TRUSTED_PROVIDER_IPS='{"http://ollama-llm:11434/v1":["172.20.0.5"]}'
```

- `JARVIS_TRUSTED_PROVIDER_URLS`: lista de URLs base exatas, incluindo esquema, porta e caminho,
  separadas por vírgula. Para vários sidecars, liste cada URL aprovada.
- `JARVIS_TRUSTED_PROVIDER_IPS`: objeto JSON que associa cada URL base com hostname a uma lista
  não vazia de endereços IP literais autorizados. Todas as respostas DNS de cada conexão devem
  estar na lista; respostas mistas, IPs alterados, JSON inválido ou lista ausente falham fechados.
  Uma URL base aprovada com IP literal fixa esse endereço; para hostname, informar os IPs é
  obrigatório. O pin não autentica o serviço que ocupa o IP: proteja também a rede e use TLS quando
  apropriado.
- O IP do container pode mudar após recriação: revise e atualize os pins por procedimento operacional
  antes de retomar chamadas. Remover uma URL ou pin revoga o acesso após aplicar a configuração ao
  processo; configure o ambiente e recrie o serviço apenas seguindo o procedimento de implantação
  aprovado. Não há aprovação automática por DNS, sub-rede ou nome do provedor.
- O endpoint configurado no painel deve corresponder à URL aprovada. `127.0.0.1` em um container é
  o próprio container, não o host nem outro sidecar. No staging, o Compose não inclui nem conecta
  um Ollama por padrão: é preciso um serviço explicitamente acessível pela rede isolada de staging.
  O mesmo requisito de aprovação vale para Headroom, OmniRoute, OpenWebUI, FreeLLM e outros
  endpoints privados, com suas próprias portas e URLs; sem isso, chat, fallback, catálogo e
  embeddings podem falhar ou recorrer ao comportamento de contingência já existente.
- Redirecionamentos de provedores são recusados. A política existente de envio de credenciais por
  HTTP não é alterada por essa aprovação; use HTTPS ou avalie explicitamente a opção de sidecar
  inseguro existente antes de transportar chaves em texto claro.

## Integrações de agentes

| Integração                     | Tipo           | Endereço/config                                                   | Estado                                                               |
| ------------------------------ | -------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------- |
| Claude Code / Codex / OpenCode | CLI            | comando com `{prompt}`                                            | depende do CLI instalado/logado                                      |
| Hermes                         | CLI/HTTP       | gateway local                                                     | `/models` 200; chat depende de sessão/gateway                        |
| OpenClaw                       | HTTP           | `http://openclaw:18789/v1`                                        | **BLOCKED-CONFIGURATION** — `/healthz`/`/models` 200, chat 404       |
| Odysseus                       | HTTP           | `http://odysseus:8000/v1`                                         | não exposto como ferramenta de agente                                |
| OpenHands Agent Canvas         | HTTP local     | `http://openhands:8000` (Docker) / `http://127.0.0.1:8085` (host) | chave de sessão no `.env`; execução segue aprovação humana           |
| Context7                       | MCP            | `http://127.0.0.1:8000/mcp`                                       | ferramenta `context7_docs`                                           |
| crawl4ai                       | HTTP           | `http://crawl4ai:11235` (DNS de serviço)                          | coleta nativa (`crawl_web`…) — ver `docs/COLETA-WEB-NATIVA.md`       |
| Headroom                       | HTTP           | `http://headroom:8787/v1`                                         | imagem `0.42.0`, token em `.env`; somente loopback publicado no host |
| Playwright                     | worker isolado | socket Unix e profile Docker `browser`                            | desligado por padrão; sem fallback local                             |
| REA                            | CLI            | `rea-agents` na imagem                                            | ferramenta `rea_analyze` com aprovação                               |
| Gigabrain                      | CLI/MCP        | store em `data/gigabrain/`                                        | ferramentas `gigabrain_recall/remember`                              |

### REA no host

A imagem instala `rea-agents@6.5.0` e expõe `/usr/local/bin/rea`. No host, o mesmo pacote
global do npm resolve para `~/.local/node-v22.22.2-linux-x64/bin/rea`; esse diretório não está
no `PATH` padrão do serviço. Antes de rodar o servidor no host com REA real, inclua-o no `PATH`
ou crie um symlink em um diretório já presente. Sem isso, `spawn("rea", ...)` falha com
`ENOENT`. O container em execução foi verificado em `/usr/local/bin/rea` com `rea --version`
= 6.5.0.

### OpenClaw

- O adaptador HTTP (`server/http-integration.js`) já aplica allowlist de integração, Bearer do
  settings, timeout de 30 s, limite de prompt/resposta e auditoria sem conteúdo.
- O gateway atual tem `gateway.http.endpoints = null`; `/v1/chat/completions` responde **404**.
  `gateway.trustedProxies` está restrito a loopback e `auth.mode = token`.
- Para habilitar: configurar o endpoint de chat no gateway, validar o token e executar um teste
  autorizado com mensagem sintética. Até lá, a integração deve permanecer **desabilitada para
  agentes**; não há execução de ferramentas pelo agente remoto.

### OmniRoute e Headroom

- São componentes **independentes e complementares**: OmniRoute multiplexa provedores;
  Headroom é um proxy local de contexto/compactação. O J.A.R.V.I.S. fala com cada um como
  provider OpenAI-compatible.
- OmniRoute: `auto/best-coding` disponível no catálogo; logs do gateway mostram pools `auto/*`
  vazios para alguns aliases. Não habilite chamadas pagas sem confirmar provedores conectados e
  orçamento.
- Headroom: requer token (`HEADROOM_PROXY_TOKEN` no serviço); a porta é publicada só em loopback.
  Imagem fixada em `ghcr.io/headroomlabs-ai/headroom:0.42.0`. O valor é mantido em
  `/opt/laytech-ai/docker/headroom/.env` e também no `.env` local do Assistente para autenticação;
  ambos os arquivos devem permanecer com permissão `0600` e não ser versionados. Integração do
  Assistente usa o provider OpenAI-compatible. Codex, OpenCode e Claude Code podem usar a mesma
  instalação via `headroom wrap` ou MCP, conforme a configuração local de cada CLI.
- Falhas de gateway caem no fallback local (Ollama); não há loops de retry infinito — o router
  tem timeout por tentativa e circuit breaker.

### OpenHands Agent Canvas local

- A integração usa `OPENHANDS_URL=http://openhands:8000` e `OPENHANDS_API_KEY` no `.env` raiz
  (0600), transferida do arquivo gerado pelo Agent Canvas sem exibir seu conteúdo. A chamada local
  usa `X-Session-API-Key`, `agent_settings`, `workspace` e `initial_message`; a API Cloud Bearer
  não é usada.
- O healthcheck e o acesso de host usam a porta unificada 8000 do Agent Canvas. O volume persistente
  `/.openhands` e o workspace são preservados ao recriar o container.
- O envio de tarefa permanece atrás da aprovação humana. A verificação operacional usa endpoints
  autenticados de leitura; ela não cria nem executa uma conversa de agente.

## Comunicações

| Canal              | Configuração                   | Estado 2026-10-26                                                                       |
| ------------------ | ------------------------------ | --------------------------------------------------------------------------------------- |
| Telegram           | `botToken` + `chatId`          | token/chat presentes; `getMe` **404** (token inválido/revogado) — BLOCKED-CONFIGURATION |
| WhatsApp Cloud API | `token`, `phoneNumberId`, `to` | não testado                                                                             |
| Signal             | `number`, `to` (signal-cli)    | desabilitado                                                                            |
| Gmail              | `user` + `appPassword`         | conta habilitada; login IMAP real **authenticationFailed**                              |
| Outlook            | `user` + `appPassword`         | não configurado                                                                         |
| Agenda ICS         | `icsUrl`                       | não testado                                                                             |

- Com `JARVIS_MAIL_TRANSPORT` ausente, o modo **mock** pode simular leituras de e-mail, mas
  tentativas de envio falham: o mock não envia mensagens nem atesta entrega. Nenhuma mensagem real
  foi enviada nesta auditoria.
- Para e-mail real via IMAP: corrigir a senha de app/permissão, definir
  `JARVIS_MAIL_TRANSPORT=imap`, testar leitura e só depois habilitar envio com aprovação humana.
- Para Telegram: gerar novo token no @BotFather, atualizar no painel e validar `getMe`; não envie
  mensagens a terceiros sem autorização.

## AgentMail (integração server-side)

AgentMail usa REST v0 e webhook Svix no backend (`server/agentmail.js`). Configure a integração
`agentmail` em **Configurações → Integrações**, incluindo API key e inbox. Segredos ficam na
configuração global cifrada; as variáveis `AGENTMAIL_API_KEY`, `AGENTMAIL_WEBHOOK_SECRET` e
`AGENTMAIL_INBOX_ID` são fallback operacional no container e não devem ser versionadas.

- A inbox configurada deve ser reivindicada uma única vez por um administrador em
  **Configurações → Integrações → Reivindicar inbox AgentMail**. A ação exige confirmação e cria
  ownership imutável para o admin autenticado. A migração v14 não reivindica recursos legados.
- Sem ownership, status não revela o identificador da inbox; eventos ficam ocultos e leitura, registro
  de webhook e ferramentas de agente falham fechados. Depois de reivindicar, eventos/metadados e
  leitura sob demanda ficam limitados ao proprietário.
- Webhook registra somente metadados de envelope e usa assinatura Svix; o corpo não é persistido.
  Envio de agentes requer aprovação humana D9 e é cancelado se inbox ou conteúdo mudarem antes da
  aprovação.
- Não configure o MCP remoto do AgentMail diretamente em `.mcp.json`/`opencode.json`: esse
  caminho é independente e não herda ownership, aprovação D9 nem auditoria do Jarvis. Os
  templates que faziam isso foram removidos (Fase 0, item 0.3), os arquivos locais estão no
  `.gitignore` e devem ser apagados da máquina. O caminho suportado é o e-mail pelo servidor:
  ferramentas integradas com aprovação e o arquivo local do Gmail
  ([`EMAIL-ARQUIVO.md`](EMAIL-ARQUIVO.md)).

O estado implantado e a pendência de reivindicação desta instalação estão em
[`INTEGRACOES-LAYTECH.md`](../INTEGRACOES-LAYTECH.md) e [`docs/RUNBOOK-RELEASE-2026-10-18.md`](RUNBOOK-RELEASE-2026-10-18.md)
(homologação da 1.9.3 arquivada em [`historico/HOMOLOGACAO_STATUS-1.9.3.md`](historico/HOMOLOGACAO_STATUS-1.9.3.md)).

## Voz

- Motor: Web Speech API (navegador), XTTS-v2 local via `xtts-service`, ou ElevenLabs.
- Voz clonada: amostra de 10–60 s; arquivos em `data/voices/`.
- A ponte `scripts/voice-adapter.mjs` traduz `/tts` para `/voice/speak` ou `/voice/clone`; encaminha
  somente amostras dentro de `data/voices/` e consulta o health real do `xtts-service`. O container
  XTTS desta instalação carrega o modelo sob demanda e opera em CPU. Sem o serviço, o painel usa o
  fallback do navegador. Kokoro só funciona quando `localVoiceUrl` aponta para um servidor Python
  compatível separado; não é fornecido pelo `xtts-service`.

## Bots e autonomia

Gatilhos: horário, intervalo, arquivo alterado, mensagem recebida e comando de voz. Autonomia:
_Pedir confirmação_ (padrão), _Só ações seguras_ (allowlist) ou _Autônomo total_ (exceto comandos
destrutivos). O limite de passos é 1–50. Toda execução é auditada.

Bancos que já estavam no schema 36 antes da implantação do módulo de Engenharia precisam da migração v38, tratada na PR #110. A PR #105 não altera o schema; o serviço cria backup verificado antes de qualquer migração.
