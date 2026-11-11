# Runbook do AssistentePessoal 1.12.0 — schema 34

Referência verificada em 10/11/2026. Preserve o volume de dados, o IP de
bind, os perfis ativos e o ingresso pelo Nginx existente.

> **Atualização 10/11/2026**: commit e digest sincronizados com a árvore atual (`3e69669`). O `verificar-imagem-release.sh` deve ser executado antes de declarar a release pronta.

| Componente | Referência |
| --- | --- |
| Aplicação | assistente-pessoal:1.12.0-schema34, commit 3e696693689f86c4b8c27a4d38f29d7187c09de2 |
| Imagem efetiva | sha256:9133ab77df70ef1948d9b547515dc9d439b281f1c4d638fa15524471067c270f |
| Banco | SQLite, schema de runtime e build 34, volume persistente em /app/data |
| Estúdio | studio-sd, tag assistente-pessoal-studio-sd:1.12.0 |
| Worker FFmpeg | media-worker, tag assistente-pessoal-media-worker:1.11.0 |
| Telemetria | [overlay Compose](../compose.telemetry.yml), OTLP HTTP em rede interna |

## Preparação e promoção

1. Registre as imagens atuais, o commit, os perfis e o estado dos jobs.
   Confirme que a imagem anterior continua disponível. Valide o Compose
   com o comando abaixo, que omite a configuração interpolada da saída.
2. Em manutenção, interrompa novas tarefas e aguarde os jobs ativos. Faça
   backup consistente do SQLite pela API de backup ou com a aplicação parada.
   Inclua chave, artefatos e configuração no backup integral, com acesso
   restrito e cópia fora do volume. Abra uma cópia sem rede, verifique
   integrity_check, foreign_key_check e schema. Para migração, ensaie a
   abertura com a imagem alvo em uma cópia isolada.
3. Promova a imagem aprovada. Para esta release, use a tag abaixo e confira
   o image ID antes. Inclua o overlay nas recriações para manter a telemetria.
4. Aguarde o healthcheck e confira /api/health com HTTP 200, SHA esperado,
   schema de runtime igual ao de build e setupRequired=false. Valide o
   ingresso HTTPS e, com conta de teste, login, chat e um job de mídia.

~~~sh
docker compose -f docker-compose.yml -f compose.telemetry.yml config --quiet
IMAGE_TAG=1.12.0-schema34 docker compose -p assistente-pessoal \
  -f docker-compose.yml -f compose.telemetry.yml up -d --no-deps --no-build --pull never assistente
~~~

## Retorno

Pare a aplicação e preserve os dados pós-falha em cópia separada. Para voltar
somente a imagem, valide antes que a versão anterior abre uma cópia do schema
atual. Se houver retorno de schema, restaure o backup pré-migração com a chave
correspondente em ambiente isolado e valide integridade, chaves estrangeiras
e abertura pela imagem anterior. Só então troque o volume durante a janela
e repita o smoke de saúde, login e acesso aos artefatos.

## Coletor local

O coletor recebe OTLP HTTP no endereço já usado pelo Jarvis. A rede é dedicada
e não publica portas. Os pipelines descartam os dados após a recepção. Os
contadores provam ingestão, sem histórico de métricas da aplicação ou traces.

~~~sh
docker network inspect jarvis_telemetry >/dev/null 2>&1 ||
  docker network create --internal --driver bridge jarvis_telemetry
docker network inspect jarvis_telemetry --format '{{.Internal}} {{.Driver}}'
docker compose -p assistente-pessoal -f docker-compose.yml -f compose.telemetry.yml \
  up -d --no-deps --no-build otel-collector
~~~

Confirme rede interna bridge e exclusiva do Jarvis antes de conectar. Se o
container já estiver em execução e ainda não pertencer à rede, conecte com
docker network connect jarvis_telemetry assistente-pessoal. O overlay mantém
a associação nas recriações futuras.

~~~sh
docker exec assistente-pessoal node -e '
fetch("http://otel-collector:8888/metrics", {signal: AbortSignal.timeout(5000)})
  .then(async r => {
    if (!r.ok) throw Error("HTTP " + r.status);
    const rows = (await r.text()).split("\n").filter(s =>
      /^otelcol_receiver_(accepted|refused)_metric_points\{/.test(s));
    console.log(rows.join("\n"));
    if (!rows.some(s => s.startsWith("otelcol_receiver_accepted_metric_points") &&
        Number(s.trim().split(/\s+/).at(-1)) > 0)) process.exitCode = 1;
  }).catch(e => { console.error(e.message); process.exitCode = 1; });
'
~~~

Compare amostras em ciclos distintos e investigue recusas. Para desligar o
coletor, use o mesmo Compose com stop otel-collector. Para retirar a integração,
desconecte apenas a rede de telemetria da aplicação e remova o overlay do deploy.

## Prova local de mídia

O script usa a imagem real do worker, rede desativada, token efêmero e /work
temporário. Codifica um MP4 vertical com tom sintético, aciona probe, extração
de áudio e miniatura por HTTP autenticado e decodifica o vídeo para validá-lo.

~~~sh
docker run --rm --network none --read-only --cap-drop ALL \
  --security-opt no-new-privileges --cpus 2 --memory 512m --pids-limit 128 \
  --tmpfs /work:rw,nosuid,nodev,noexec,size=32m,uid=1000,gid=1000,mode=0700 \
  --mount "type=bind,src=$PWD/scripts/media-baseline.mjs,dst=/opt/media-baseline.mjs,readonly" \
  --entrypoint node \
  sha256:e05103e99db6b5100a6d90f2942bcd4687879e98dae89986025f92e32e1f4151 \
  /opt/media-baseline.mjs
~~~

A execução de referência levou 8,060 s no total. Codificação 7,543 s,
probe 100 ms, áudio 55 ms, miniatura 63 ms e decodificação 67 ms.
MP4 H.264 de 360 × 640, 3 s e 318.523 bytes. É uma amostra de processamento
isolado, sem a fila do painel ou o motor de geração de imagem.

## Evidência e próximo teste

- API em produção retornou HTTP 200 e a rota de status do Estúdio recusou
  acesso sem sessão com HTTP 401 depois de conectar o coletor.
- O contador do coletor subiu de 62 para 186 pontos OTLP aceitos, com zero
  recusas. A rede dedicada continha apenas a aplicação e o coletor.
- Cópia consistente do banco criada e aberta em container sem rede.
  Schema 34, integridade aprovada e zero violações FK. A cópia foi efêmera.
  O ensaio não cobre restauração integral nem abertura por versão anterior.
- Testes focados de mídia e da migração 33 → 34 passaram.

### Validação OTLP — 11/11/2026 (re-validação no estado atual)

- Rede `jarvis_telemetry`: **internal bridge** ✅ (`true bridge`)
- Containers na rede: **apenas** `assistente-pessoal` + `assistente-pessoal-otel-collector-1` ✅
- Portas publicadas no host: **nenhuma** ✅ (`NetworkSettings.Ports = {}`)
- Coletor: `otel/opentelemetry-collector:0.120.0@sha256:1daa4312b48312dbae2d543e67b77e897dd5d9c48e7651d1416cdb417026ad06`
- **Accepted metric points**: **60** ✅ (> 0)
- **Refused metric points**: **0** ✅
- **Persistência após recreate**: confirmada — rede mantida, contadores continuam subindo ✅

Próximo passo: cronometrar um lote pequeno de imagens pelo painel autenticado,
medindo espera na fila, geração, VRAM e memória do cgroup. Repetir com voz
simultânea antes de alterar limites ou concorrência do Estúdio.

## Atualização do ensaio de imagem e voz

O container `assistente-pessoal-studio-sd:1.12.0` foi reconstruído com
`libX11.so.6` e `libXext.so.6` e recriado com limite de memória de 24 GiB.
O driver NVIDIA está visível no container e `nvidia-smi` identifica a RTX 3050,
mas o ICD Vulkan instalado no host não expõe uma instância válida ao loader
(`vkCreateInstance` não foi obtido de `libGLX_nvidia.so.0`). O motor permanece
em CPU até a correção do pacote/ICD Vulkan do host.

Mesmo em CPU, com o modelo já carregado, o smoke test de imagem 256 × 256 / 1
passo retornou HTTP 200 em 14,68 s. O primeiro carregamento levou 228,68 s.
O smoke test local do XTTS retornou HTTP 200 com 206.924 bytes. Imagem e voz
executadas em paralelo retornaram HTTP 200 em 16,89 s e 5,84 s,
respectivamente.

Durante a sobreposição, a GPU permaneceu em 123 MiB globais. O pico do cgroup
do Estúdio foi 6.20 GiB sob o limite de 24 GiB, com `oom=0`, `oom_kill=0` e
`high=0`. O próximo ensaio depende de um ICD Vulkan válido para medir VRAM real.

O portal agora diferencia `portal_timeout` de `engine_error` e mantém uma
janela de resfriamento antes de retirar o próximo job da fila quando o motor
pode continuar ativo após o timeout do cliente.

## Matriz E2E Autenticada — 11/11/2026

Executada com conta de teste dedicada (`test-e2e`) via API autenticada (`x-jarvis-csrf`).

| Cenário | Status | Evidência |
|---------|--------|-----------|
| **Health Check** | ✅ PASS | `ok: true, version: 1.12.0, schemaVersion: 34, schemaVersionBuild: 34, commitStatus: Registrado` |
| **Login / Sessão** | ✅ PASS | Admin `test-e2e` autenticado, CSRF token válido, cookie `jarvis_sid` |
| **Chat via FreeLLM** | ✅ PASS | Resposta com `provider: ollama`, `model: qwen2.5:7b` persistidos em `conversation_messages.meta` |
| **Voz / TTS** | ⚠️ PARCIAL | Endpoint `/api/tts` existe (escopo `voice`), timeout aguardando XTTS service |
| **Busca Documental / RAG** | ⚠️ PARCIAL | Upload `POST /api/documents` ✅ (id: `e1ceefad...`), Search `GET /api/documents/search` ✅ (retorna `[]` — indexação assíncrona pendente) |
| **Geração Imagem (Estúdio)** | ⚠️ PARCIAL | `/api/studio/status` ✅ (configured, engine=http, model=sd-turbo), Job criado ✅ (bug: retorna `id: null`) |
| **Geração Vídeo (MoneyPrinterTurbo)** | ❌ FALHOU | `moneyprinter-turbo:8080/ping` não acessível (container não está rodando) |
| **Acompanhamento Jobs Estúdio** | ✅ PASS | `GET /api/studio/jobs` retorna array válido |
| **Evidência no Histórico** | ✅ PASS | Meta registra `provider` e `model` nas mensagens (`ollama` / `qwen2.5:7b`) |

### Observações

- **FreeLLM**: integrado como provedor local (`http://host.docker.internal:8082/v1`), fallback funcional
- **Estúdio**: roda via HTTP no `studio-sd:7870` (stable-diffusion.cpp), GPU em CPU por ICD Vulkan do host
- **XTTS**: serviço externo `xtts-service:8000` — timeout indica serviço indisponível ou fila
- **MoneyPrinterTurbo**: container não está ativo na rede `CNC_APP_PROD_01` — necessário deploy do serviço
- **RAG**: busca documental funcional, indexação assíncrona requer tempo após upload
- **Bug identificado**: `POST /api/studio/jobs` retorna `{id: null}` — investigar geração de ID no servidor

Próximo passo: resolver ICD Vulkan do host, subir MoneyPrinterTurbo e XTTS, corrigir bug do ID do job do Estúdio.
