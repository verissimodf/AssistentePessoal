# Worker de vídeo do Estúdio (WanGP)

Serviço Python local, opcional, que executa clipes de imagem para vídeo no Estúdio.
Fala HTTP com o backend Node e isola PyTorch, CUDA e as dependências do WanGP.

O WanGP **não** é dependência deste pacote: a instalação fica separada e é montada no worker.

## Contrato

Token interno em `X-Wangp-Token`; `/health` é aberto.

| Rota | Retorno |
|---|---|
| `GET /health` | `{ok, engine, mode}` |
| `GET /readiness` | `{ready, mode, gpu, models, reasons}` |
| `POST /jobs` | `{job}` — idempotente por `jobId` |
| `GET /jobs/<id>` | `{job}` |
| `POST /jobs/<id>/cancel` | `{job}` — cancelamento cooperativo |
| `GET /jobs/<id>/result` | `video/mp4` somente quando `state=ready` |

`job` = `{jobId, state, phase, step, totalSteps, percent, error, result}`.
Estados: `queued`, `running`, `ready`, `failed`, `cancelled`, `interrupted`.
`phase` ∈ `gpu_wait`, `loading`, `inference`, `encoding`, `validating`, `ready`.

## Regras

- **Uma inferência por vez**: a GPU é compartilhada e o backend também serializa imagem e vídeo.
- **Recibo antes de executar**: `WORK/<jobId>/receipt.json` (pedido) e `state.json` (transições).
- **Cancelamento é cooperativo**: vira `cancelled` somente quando o gerador para.
- **Recuperação**: no boot, jobs em `queued`/`running` viram `interrupted` com
  `error=worker_restarted`. O backend decide entre reconciliar o resultado e pedir nova tentativa;
  o worker nunca reenvia sozinho.
- **Saída canônica**: MP4 H.264, `yuv420p`, `faststart`, AAC quando há áudio.
- **Sem caminho livre**: o backend envia o preset já resolvido e a referência em base64; o worker
  grava a referência no diretório do job e nunca aceita caminho do usuário.

## Modos

### Contrato/CI (sem GPU)

```bash
WANGP_FAKE=1 WANGP_TOKEN=token-de-teste WANGP_WORK_DIR=/tmp/wangp-work \
  PORT=8091 python3 wangp-worker/worker.py
```

Gera um clipe sintético com FFmpeg, exercitando todo o contrato. Não use em produção.

### Real

Requisitos (recomendação do WanGP): Python 3.11, PyTorch 2.10 + CUDA 13.x para RTX 20XX–50XX,
FFmpeg, e os pesos do preset escolhido. O commit de referência do plano é
`49f128de9e6032b0cf4528c3714873fbdddb3464`.

```bash
WANGP_TOKEN=<token> WANGP_ROOT=/opt/WanGP WANGP_WORK_DIR=/var/lib/wangp-work \
WANGP_OFFLINE=1 PORT=8091 python3 wangp-worker/worker.py
```

Variáveis: `WANGP_TOKEN` (obrigatória), `WANGP_ROOT`, `WANGP_WORK_DIR`, `WANGP_OFFLINE=1`
(sem downloads durante o job), `WANGP_JOB_TIMEOUT`, `WANGP_MIN_CLIP_SECONDS`,
`WANGP_MAX_CLIP_SECONDS`, `PORT`, `FFMPEG_PATH`, `FFPROBE_PATH`.

O adaptador real usa `shared.api.init()` com `--attention sdpa --profile 4 --offline`,
envia `settings` com `image_start` apontando para a referência local e acompanha
`job.events` (fase/passo) até `job.result()`, normalizando o arquivo para o envelope de entrega.

## Limites do MVP

- Um preset fechado (`k6-lite-i2v-480p-5s`, Kandinsky 6 Lite Distilled, 832×480, 5s, 24fps,
  10 passos). Catálogo e validação vivem em `server/studio-video.js`.
- Sem texto-para-vídeo, composição multi-clipe, máscara ou upscale.
- O caminho real (GPU + pesos) **não foi executado** neste host: não há WanGP nem pesos
  instalados. Ver `docs/HOMOLOGACAO-WANGP.md` para o procedimento pendente.
