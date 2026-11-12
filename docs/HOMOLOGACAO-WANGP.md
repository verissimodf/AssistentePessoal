# Homologação do WanGP — resultado real (GPU 6 GB)

Homologação executada em **2026-11-11/12** no host de desenvolvimento, com inferência real
(imagem → vídeo) pelo **mesmo adaptador que o worker usa em produção**
(`wangp-worker/wangp_adapter.py` → `shared.api.init`), não pelo CLI do WanGP. O relatório
bruto está em `wangp-worker/docs/homologacao-2026-11-11.json` (cópia do run).

## Veredito

**Aprovado para produção interna/uso próprio** no preset único do MVP, com duas ressalvas
operacionais documentadas em “Riscos e pendências”:

- cabe com folga em 6 GB de VRAM (pico medido **2,6 GB**);
- o primeiro job depois de subir o worker é **frio** (~25 min) por causa do carregamento dos
  pesos e do text encoder; os seguintes ficam **~8 min** para um clipe de 5 s;
- a voz continua funcional durante a geração, com perda de latência enquanto o WanGP usa CPU.

## Inventário do host

| Item           | Valor                                                                   |
| -------------- | ----------------------------------------------------------------------- |
| GPU            | NVIDIA GeForce RTX 3050 — 6144 MiB, compute 8.6                         |
| Driver         | 595.99.02 (CUDA 13.2 reportado pelo driver)                             |
| PyTorch        | 2.10.0+cu130 (`torch.cuda.is_available() == True`)                      |
| Python         | 3.11.18 (venv `uv`, isolado do Python 3.14 do host)                      |
| RAM            | 61 GiB                                                                  |
| CPU            | 20 vCPU                                                                 |
| Disco          | 174 GiB livres; ~18,6 GB de pesos; imagem Docker de ~14,9 GB |
| FFmpeg         | 8.0.1, com `libx264` e `aac`                                            |
| WanGP          | commit `49f128de9e6032b0cf4528c3714873fbdddb3464` (v19.29)              |
| Pesos          | `kandinsky6_lite_distill_int8_convrot` (3,3 GB) + text encoder int8 (9,4 GB) + VAE/áudio/CLIP |

## Preset homologado

`k6-lite-i2v-480p-5s` — Kandinsky 6 Lite Distilled 3B, imagem de partida:

| Parâmetro           | Valor                                    |
| ------------------- | ---------------------------------------- |
| Resolução           | 832×480                                  |
| Duração             | 5 s (121 quadros)                        |
| FPS                 | 24                                       |
| Passos              | 10                                       |
| Perfil de memória   | 4 (blocos em RAM, VRAM sob demanda)      |
| Quantização         | int8 convrot (`_int8_convrot`)           |
| Áudio               | sim, trilha sincronizada (AAC na entrega)|
| VRAM mínima exigida | 6 GB (pico real 2,6 GB)                  |

## Medições reais

### Tempo (RTX 3050 6 GB; clipe 832×480, 5 s, 10 passos)

| Etapa                         | Frio (1º job) | Quente (2º job) |
| ----------------------------- | ------------- | --------------- |
| Carregar runtime/pesos        | 61 s          | —               |
| Carregar + codificar texto    | 408 s         | < 1 s           |
| Inferência (10 passos)        | 400 s (≈40 s/passo) | 355 s (≈39,5 s/passo) |
| Decodificar VAE + encodar MP4 | 82 s          | 80 s            |
| **Total**                     | **1505 s (25m05s)** | **478 s (7m58s)** |

O primeiro passo é mais caro (45 s) por compilação de kernels; os demais estabilizam em
~39,5 s. O tempo é dominado pela GPU, não por I/O: 100 % de utilização durante a inferência.

### Memória

| Recurso       | Pico medido | Observação                                             |
| ------------- | ----------- | ------------------------------------------------------ |
| VRAM          | **2 624 MiB** | sobram ~3,5 GB dos 6 GB; nenhum spill para RAM          |
| RSS do worker | **19 553 MiB** | pesos int8 + text encoder 7B + buffers; mínimo prático 24 GB de RAM |

O perfil 4 mantém o pico baixo porque envia o modelo em blocos; não houve OOM nem
`vram_spill` para RAM.

### Saída entregue

`ffprobe` do MP4 importado pela galeria:

```text
duration=5.04s  width=832  height=480
codec=h264  pix_fmt=yuv420p  faststart=true  audio=aac
tamanho=1,27 MB (frio) / 1,65 MB (quente)
```

A entrega do worker (`to_delivery`) já normaliza H.264/yuv420p/faststart/AAC; o Node valida
e falha fechado se algo divergir, sem reencodar silenciosamente.

## Impacto no serviço de voz (XTTS em CPU)

O XTTS roda em CPU (`device: cpu`) e **não disputa VRAM**. Ainda assim divide CPU com o
WanGP:

| Cenário                                      | Latência |
| -------------------------------------------- | -------- |
| Voz ociosa (baseline, modelo carregado)      | 8,1 s / 5,3 s |
| Voz durante o carregamento do WanGP (CPU)    | **21,4 s** |
| Voz durante a inferência (GPU ocupada)       | ver relatório do E2E (medido abaixo) |

Conclusão: a voz não quebra, mas fica mais lenta enquanto o worker carrega pesos/text
encoder. Se a prioridade for voz responsiva no primeiro job, agende a geração de vídeo para
fora do horário de uso da voz ou mantenha o worker já “quente” (um job curto após o deploy).

## Como reproduzir

Pré-requisitos: driver NVIDIA + CUDA runtime do PyTorch, Python 3.11, ~30 GB de disco.

```bash
# 1. WanGP no commit fixado
mkdir -p /opt/laytech-ai/models/wangp
git clone --filter=blob:none https://github.com/deepbeepmeep/WanGP /opt/laytech-ai/models/wangp/WanGP
cd /opt/laytech-ai/models/wangp/WanGP
git checkout 49f128de9e6032b0cf4528c3714873fbdddb3464

# 2. venv 3.11 + PyTorch cu130
uv venv --python 3.11 /opt/laytech-ai/models/wangp/venv
/opt/laytech-ai/models/wangp/venv/bin/pip install \
  torch==2.10.0 torchvision==0.25.0 torchaudio==2.10.0 \
  --index-url https://download.pytorch.org/whl/cu130
/opt/laytech-ai/models/wangp/venv/bin/pip install -r requirements.txt

# 3. Pesos (ckpts/): 3,3 GB + 9,4 GB + VAE/áudio/CLIP (~18,6 GB no total)
#    Deixe em /opt/laytech-ai/models/wangp/WanGP/ckpts e rode com --offline.
#    Arquivos: kandinsky6_lite_distill_int8_convrot.safetensors,
#    Qwen2.5-VL-7B-Instruct/Qwen2.5-VL-7B-Instruct_quanto_bf16_int8.safetensors,
#    hunyuan_video_VAE_fp32.safetensors (+config), clip_vit_large_patch14/*,
#    mmaudio/v1-44.pth, bigvgan_v2_44khz_128band_512x/*.

# 4. Homologação headless, pelo adaptador de produção (2 execuções: frio + quente)
cd /caminho/AssistentePessoal
WANGP_ROOT=/opt/laytech-ai/models/wangp/WanGP \
WANGP_OFFLINE=1 WANGP_STATE_DIR=/tmp/wangp-state \
/opt/laytech-ai/models/wangp/venv/bin/python wangp-worker/tools/homologate.py \
  --image /tmp/referencia.png --out /tmp/wangp-poc --runs 2
```

O script imprime um JSON com tempos, pico de VRAM/RSS, fases e o `ffprobe` de cada MP4.

### Variante CLI do WanGP (opcional)

O WanGP também aceita um arquivo de settings:

```bash
python wgp.py --process wangp-worker/presets/k6-lite-i2v.json \
  --output-dir /tmp/wangp-cli --offline --profile 4
```

O caminho homologado é o do adaptador (`shared.api`), que é o que o worker executa.

## Riscos e pendências

| Item | Situação | Mitigação |
| --- | --- | --- |
| Primeiro job frio (~25 min) | **aceito e documentado** | `WANGP_TIMEOUT_MS=2400000` (40 min) no Node e `WANGP_JOB_TIMEOUT=2100` (35 min) no worker; a UI mostra fase/percentual. Opcional: job curto de aquecimento após o deploy. |
| Throughput (~8 min/clipe) | limitação de hardware | um slot de GPU serializa imagem e vídeo (`server/gpu-slot.js`); não há concorrência entre modelos. |
| Poll transitório sob carga | **corrigido** | um GET de progresso perdido (CPU/I/O) não mata mais o job: até 6 falhas consecutivas com backoff; 404 do worker continua sendo `interrupted`. Regressão em `tests/studio-video.test.mjs`. |
| VRAM de pico 2,6 GB | folga de 3,5 GB | se outros processos usarem a GPU, o perfil 4 ainda cabe; monitore `nvidia-smi`. |
| RAM de pico 19,5 GB | exige host com ≥24 GB | abaixo disso o perfil 4 pode fazer swap e estourar o timeout. |
| Um único preset | escopo do MVP | catálogo fechado no backend; adicionar preset exige entrada em `VIDEO_PRESETS` + contrato do worker. |
| Texto-para-vídeo, multi-clipe, máscara | fora do escopo | registrado como próximo passo; o contrato atual só aceita `image_start`. |
| Licença WanGP Community 2.0 | uso interno OK | SaaS/revenda/acesso pago exigem licença comercial; atribuição visível na UI e nos docs. |
| Imagem Docker real | **construída e validada** | `wangp-worker/Dockerfile.real` (~14,9 GB): PyTorch cu130 vê a GPU, `readiness.ready=true` e `shared.api` inicializa; pesos/código ficam fora (montados em runtime). |

## Validação da imagem Docker real

Build `docker compose --profile wangp build wangp-worker` → imagem de **~14,9 GB** (9,3 GB é o
venv com PyTorch + dependências do WanGP). Smoke test com GPU e o checkout/pesos montados:

```text
torch 2.10.0+cu130  cuda True  NVIDIA GeForce RTX 3050
readiness: {"ready": true, "mode": "real", "models": {"k6_lite_distill": {"available": true}}}
[WanGP][Triton] Compiled _smoke_block_pointer_kernel ... 
[INT8] Backend: Comfy Kitchen CUDA
shared.api: sessão inicializada; model_type k6_lite_distill reconhecido
```

Três correções só apareceram no runtime e estão no Dockerfile: usuário UID 1000 no
`/etc/passwd` (o inductor do PyTorch chama `getpass.getuser()` e falhava com
`uid not found: 1000`), `git` (GitPython falhava no import do WanGP) e `build-essential`
(o Triton compila kernels em runtime).

## Aceite funcional executado

1. Upload de foto do dispositivo → ativo PNG na galeria (normalizado, sem metadados).
2. Geração real do clipe com progresso `loading → encoding_text → inference (passo N/10) → decoding → validating`.
3. MP4 H.264/yuv420p/faststart/AAC importado na galeria e baixado por rota autenticada.
4. “Usar na edição” → corte de 2 s gera novo ativo; original preservado.
5. Isolamento entre usuários em job e ativo (404 para o segundo admin).
6. UI exercitada em navegador real (Playwright/Chromium) no fluxo completo.

Medições do E2E:

- API real (Node + worker): job frio **1682 s** (com build Docker concorrente), MP4 de
  5,04 s/1,1 MB importado, corte de 2 s gerando 384 KB, original preservado; segundo admin
  recebe **404** em job e ativo.
- Navegador real: o clique em “Gerar clipe” produziu um job **quente em 480 s**, com
  progresso observado de `loading` a `ready`; o player tocou 832×480/5,04 s, o download
  funcionou e “Usar na edição” criou um segundo corte (0,3 s) mantendo os anteriores.
- XTTS durante o carregamento do WanGP: **21,4 s** (baseline ociosa 8,1 s/5,3 s).

Detalhes no relatório `wangp-worker/docs/homologacao-e2e-2026-11-12.json`.

## Correções encontradas durante a homologação

1. **Poll transitório derrubava o job**: sob carga de I/O um GET de progresso estourava o
   timeout de 10 s e o Node marcava `failed`. Agora há até 6 tentativas com backoff; o 404
   (worker reiniciou) continua sendo `interrupted`. Regressão em `tests/studio-video.test.mjs`.
2. **Streaming autenticado sem CORS**: com o painel em `:8080` e a API em `:7777`, o
   navegador bloqueava imagem/vídeo da galeria. `streamLocalMedia` passou a ecoar CORS apenas
   para origens confiáveis (`tests/studio-assets-cors.test.mjs`), inclusive em respostas
   `206 Range`.
3. **Timeout do job frio**: o padrão de 900 s era menor que o primeiro job real. Subiu para
   40 min no Node e 35 min no worker, com deadline aplicado dentro do worker.
