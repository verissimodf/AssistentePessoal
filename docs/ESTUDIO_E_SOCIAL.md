# Estúdio de imagem e publicação social (Fase 2–5)

## Princípios

- **Local-first**: imagens são geradas na própria máquina (`stable-diffusion.cpp`). Não há
  chamada a serviço de imagem externo.
- **D9 sempre**: `social_publish` apenas enfileira aprovação humana. O upload real acontece
  em `resolveApproval`, depois de revalidar conexão OAuth, ownership e **impressão digital**
  do conteúdo (arquivo + metadados). Conteúdo alterado desde a aprovação não é publicado.
- **Falha fechada**: sem binário/modelo, sem conexão OAuth ou sem URL pública de mídia, a
  operação recusa com código explícito. Nada é simulado como sucesso.

## Estúdio (`/estudio`)

| Rota | Acesso | Função |
|---|---|---|
| `GET /api/studio/status` | `media:read` | Motor, modelos disponíveis e limites |
| `GET /api/studio/jobs` | `media:read` | Jobs do administrador |
| `POST /api/studio/jobs` | `media:generate` | Cria job e enfileira a execução |
| `GET /api/studio/jobs/:id` | `media:read` | Detalhe/estado |
| `POST /api/studio/jobs/:id/cancel` | `media:generate` | Cancela (mata o processo se em execução) |
| `GET /api/studio/assets` | `media:read` | Galeria (metadados) |
| `POST /api/studio/assets` | `media:generate` | Envia foto própria (multipart ou base64) |
| `GET /api/studio/assets/:id` | `media:read` | Imagem (stream autenticado) |

Limites: lado 256–1024 (múltiplo de 64), passos 1–50, prompt ≤ 2000, negativo ≤ 1000.
Uma geração por vez (GPU compartilhada); `STUDIO_TIMEOUT_MS` limita a execução.
Jobs interrompidos por restart viram `failed: interrupted`; a fila é retomada no boot.

### Instalação do motor (sd-server persistente)

Produção usa o serviço `studio-sd` do `docker-compose.yml` (rede `studio_internal`,
modelo carregado uma vez, backend CUDA compilado na imagem e GPU via CDI):

```bash
# 1) Modelo SDXL-Turbo fp16 (~6,5 GB)
mkdir -p /opt/laytech-ai/models/studio
curl -L -o /opt/laytech-ai/models/studio/sd_xl_turbo_1.0_fp16.safetensors \
  https://huggingface.co/stabilityai/sdxl-turbo/resolve/main/sd_xl_turbo_1.0_fp16.safetensors
# 2) Converta para GGUF q8_0 (~4,2 GB) usando a própria imagem
docker run --rm --device nvidia.com/gpu=all --entrypoint /opt/sd/sd-cli \
  -v /opt/laytech-ai/models/studio:/models -w /models \
  assistente-pessoal-studio-sd:1.12.0-cuda \
  -M convert -m /models/sd_xl_turbo_1.0_fp16.safetensors \
  -o /models/sd_xl_turbo_1.0_fp16.q8_0.gguf --type q8_0
# 3) Suba o serviço
docker compose up -d --build studio-sd
```

No `.env`:

```env
STUDIO_SD_URL=http://studio-sd:7870
STUDIO_DEFAULT_MODEL=sd-xl-turbo
STUDIO_MODEL_FILE=/models/sd_xl_turbo_1.0_fp16.q8_0.gguf
STUDIO_MAX_VRAM=6
STUDIO_EXTRA_ARGS=--vae-tiling --eager-load
STUDIO_TIMEOUT_MS=300000
```

No host de referência (RTX 3060 12 GB) uma imagem 1024×1024/4 passos leva ~6 s com
Ollama e Whisper carregados; o modelo permanece na VRAM entre jobs (`--eager-load`).
`STUDIO_MAX_VRAM=6` reserva espaço para os outros serviços.

Alternativa sem container: `deploy/systemd/jarvis-studio.service` (unidade legada,
escuta em `172.30.0.1:7870`) e `STUDIO_SD_URL` apontando para esse endereço. Não rode
os dois ao mesmo tempo.

## Estúdio de vídeo (`/estudio` → “Imagem para vídeo”)

Provedor local opcional: um worker Python chama o WanGP na própria máquina. A imagem de
referência é um ativo **do próprio usuário** na galeria (`sourceAssetId`) — gerado no Estúdio
ou enviado do dispositivo em “Enviar foto do dispositivo” (PNG/JPEG/WebP até 25 MB; o backend
converte para PNG, remove metadados e limita o lado a 2048 px). O pedido envia apenas
identificadores e o preset resolve resolução, fps, quadros e passos no backend.

| Rota | Acesso | Função |
|---|---|---|
| `GET /api/studio/video/status` | `media:read` | Configuração, prontidão do worker e presets |
| `GET /api/studio/video/jobs` | `media:read` | Jobs de vídeo do administrador |
| `POST /api/studio/video/jobs` | `media:generate` | Cria o job (idempotente) e despacha |
| `GET /api/studio/video/jobs/:id` | `media:read` | Estado, fase, passo e percentual |
| `POST /api/studio/video/jobs/:id/cancel` | `media:generate` | Cancelamento cooperativo |
| `POST /api/studio/video/jobs/:id/retry` | `media:generate` | Nova tentativa explícita |
| `POST /api/studio/assets/:id/trim` | `media:generate` | Corta um trecho em novo ativo |

Estados: `queued → running → validating → ready` (mais `cancelling`, `cancelled`, `failed`,
`interrupted`). `phase = gpu_wait` distingue espera de GPU da inferência. Reinício do backend
ou do worker reconcilia por recibo: resultado pronto é importado; inferência indeterminada vira
`interrupted` e **nunca** é reenviada sozinha. Saída tardia de job cancelado não entra na galeria.

**Envelope de entrega**: MP4 H.264, `yuv420p`, `faststart`, AAC quando há áudio. O Node valida
com FFprobe e falha fechado (`video_invalid*`) se o worker não conformar — não há reencode
silencioso na importação.

**Corte**: `POST /api/studio/assets/:id/trim` usa o `media-worker` (`/trim`, confinado) e cai
para `ffmpeg` com argumentos fixos e sem shell quando ele não está configurado. O corte cria um
novo `studio_asset`; o original permanece na galeria.

### Habilitar

1. Provisione o WanGP em um diretório (fora do pacote do AssistentePessoal) e os pesos do
   preset. O commit de referência é `49f128de9e6032b0cf4528c3714873fbdddb3464`; os comandos
   exatos e o inventário medido estão em `docs/HOMOLOGACAO-WANGP.md`.
2. Construa a imagem real do worker (PyTorch cu130 + dependências do WanGP; ~14,9 GB) e suba o
   perfil:
   ```bash
   docker compose --profile wangp build wangp-worker   # usa wangp-worker/Dockerfile.real
   docker compose --profile wangp up -d wangp-worker
   ```
   O código do WanGP e os pesos **não** entram na imagem: o compose monta
   `${WANGP_INSTALL_DIR}` em `/opt/WanGP:ro` e um volume para `ffmpeg_bins`. Para rodar sem
   container:
   ```bash
   WANGP_TOKEN=<token longo aleatório> WANGP_ROOT=/caminho/WanGP \
   WANGP_STATE_DIR=/var/lib/wangp-state WANGP_WORK_DIR=/var/lib/wangp-work \
   PORT=8091 python3 wangp-worker/worker.py
   ```
3. No serviço `assistente`, defina `WANGP_WORKER_URL=http://wangp-worker:8091` e
   `WANGP_WORKER_TOKEN=<mesmo token>` e reinicie. Confirme em `GET /api/studio/video/status`
   que `readiness.ready` é `true` e o preset está `available`.
4. Para validar sem GPU, rode o worker com `WANGP_FAKE=1` (gera um clipe sintético; não use em
   produção).

### Desempenho e timeout (RTX 3050 6 GB, preset único)

| Cenário | Tempo | VRAM pico | RAM pico |
|---|---|---|---|
| 1º job após subir o worker (frio) | ~25 min | 2,6 GB | 19,5 GB |
| Jobs seguintes (quente) | ~8 min | 2,7 GB | 19,7 GB |

O `WANGP_TIMEOUT_MS` padrão é **2 400 000 ms (40 min)** no Node e `WANGP_JOB_TIMEOUT=2100`
(35 min) no worker, para cobrir o job frio. Se o host tiver menos de 24 GB de RAM, reduza o
preset/quantização antes de habilitar. Em produção contínua, considere um job curto de
aquecimento após o deploy para tirar o custo frio do caminho do usuário.

### Desabilitar e reverter

1. Remova `WANGP_WORKER_URL`/`WANGP_WORKER_TOKEN` (ou deixe vazios) e reinicie o backend.
   O modo vídeo passa a responder 503 `video_provider_unavailable`; a galeria e a reprodução
   dos clipes já importados continuam funcionando.
2. Cancele jobs pendentes em `POST /api/studio/video/jobs/:id/cancel` e pare o worker
   (`docker compose --profile wangp stop wangp-worker`).
3. Nenhum ativo ou job é apagado por desabilitar o provedor. Para remover dados, use os
   mecanismos de retenção/purge existentes — nunca apague linhas de `ownership` manualmente.

### GPU e concorrência

Imagem (`studio.js`) e vídeo (`studio-video.js`) disputam um **slot único** (`server/gpu-slot.js`),
serializando as inferências. O serviço de voz local (XTTS) roda em CPU neste host, então não
consome VRAM; a voz continua respondendo durante a geração, mas fica mais lenta enquanto o
WanGP carrega pesos/text encoder (medido: 8,1 s ociosa → 21,4 s durante o carregamento).
Durante a inferência a GPU fica em 100 % e a CPU sobra para a voz. Veja os números completos em
`docs/HOMOLOGACAO-WANGP.md`.

### Licença e atribuição

O WanGP usa a **WanGP Community License 2.0**: uso próprio/interno e integração privada são
permitidos; acesso pago, SaaS/API paga, white-label e incorporação a produto pago exigem licença
comercial. A documentação do WanGP pede menção ao WanGP na interface e na documentação — a
atribuição aparece no Estúdio e neste documento. Os pesos e componentes de terceiros têm termos
próprios e devem ser conferidos antes de escolher o preset ou distribuir imagens. A instalação do
WanGP fica separada do pacote do AssistentePessoal.

## Publicação social (`/tutoriais` → painel)

| Rota | Acesso | Função |
|---|---|---|
| `GET /api/social/catalog` | `media:read` | Provedores, conexão, formatos e pré-requisitos |
| `GET /api/social/posts` | `media:read` | Posts do administrador |
| `POST /api/social/posts` | `media:generate` | Cria rascunho (valida origem) |
| `GET /api/social/posts/:id` | `media:read` | Detalhe |
| `POST /api/social/posts/:id/update` | `media:generate` | Edita rascunho/falha |
| `DELETE /api/social/posts/:id` | `media:generate` | Remove rascunho/falha (nunca publicado) |
| `POST /api/social/posts/:id/publish` | `media:publish` | **Enfileira D9** (não publica) |
| `POST /api/social/posts/:id/metrics` | `media:read` | Atualiza métricas oficiais |
| `GET /api/social/media/:token` | público assinado | Mídia efêmera para o provedor baixar |

Matriz de origem:

| Provedor | Formato | Origem |
|---|---|---|
| YouTube | `video` | tutorial (MP4) |
| Instagram | `reel` | tutorial (MP4) |
| Instagram | `image` | asset do Estúdio (PNG) |

### Fluxo D9

1. `POST /api/social/posts` cria o rascunho.
2. `social_publish` calcula a impressão digital e cria uma aprovação (`approvals`), com
   `action.kind = "social_publish"`; o post fica `pending_approval`.
3. No painel de aprovações, o administrador aprova. `resolveApproval` revalida:
   post ainda pendente, impressão digital idêntica, conexão `connected`, arquivo existente.
4. Upload:
   - **YouTube**: resumable upload (`videos.insert`), privacidade `private` por padrão.
   - **Instagram**: container (`media`) → polling de `status_code` → `media_publish`;
     a mídia é servida por URL HMAC de 15 minutos (`SOCIAL_PUBLIC_MEDIA_BASE_URL`).
5. Sucesso grava `external_id`, `external_url` e `published_at`; falha grava o código em
   `error` (nunca inventa publicação). Rejeição devolve o post para `draft`.

### OAuth oficial

| Provedor | Variáveis | Escopos |
|---|---|---|
| YouTube | `YOUTUBE_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI` | `youtube.readonly` + `youtube.upload` |
| Instagram | `META_OAUTH_CLIENT_ID/SECRET/REDIRECT_URI` (alias `INSTAGRAM_OAUTH_*`) | `instagram_business_basic`, `instagram_business_manage_insights`, `instagram_business_content_publish` |

O redirect deve ser exatamente `https://<host>/api/oauth/callback`. Sem credenciais, o
catálogo mostra `configured: false` e o botão de conexão falha fechado.

## Métricas

- YouTube: `videos.statistics` (views, likes, comments, favorites).
- Instagram: `insights` (`views,likes,comments,shares,saved`).
- Falha do provedor vira erro com código; o JSON anterior não é sobrescrito por zeros.

## Testes

- `tests/studio-social.test.mjs`: executa um binário falso, valida limites, ownership,
  impressão digital, URL assinada e falha fechada sem conexão.
- `tests/studio-video.test.mjs`: worker falso, progresso, idempotência, acesso entre usuários,
  cancelamento confirmado, recuperação após reinício, corte e recusa de MP4 fora do envelope.
- `tests/studio-video-disabled.test.mjs`: provedor desligado falha fechado (503).
- `tests/migrations-studio.test.mjs`: v33 → v34 preserva conexões e cria as tabelas.
- `tests/migrations-studio-video.test.mjs`: v34 → v35 cria jobs de vídeo, unicidade por
  resultado e CHECK de ownership ampliado.
- `tests/media-worker.test.mjs`: probe/áudio/thumbnail e `/trim` confinado.
- `wangp-worker/tests/test_worker.py`: contrato do worker Python (backend falso): token,
  prontidão, submit idempotente, progresso, cancelamento e reinício.
- `tests/http-auth.test.mjs`: a rota pública de mídia é a única nova e é assinada.
