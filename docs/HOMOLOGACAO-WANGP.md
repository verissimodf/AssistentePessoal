# Homologação do WanGP — inventário e pendências

Registro da prova de conceito headless do MVP. Medições feitas em 2026-11-11 no host de
desenvolvimento. **A inferência real não foi executada**: não há WanGP nem pesos instalados.

## Inventário do host

| Item           | Valor                                                                    |
| -------------- | ------------------------------------------------------------------------ |
| GPU            | NVIDIA GeForce RTX 3050 — 6144 MiB, compute 8.6                          |
| Driver         | 595.99.02 (CUDA 13.2 reportado pelo driver)                              |
| Toolkit CUDA   | 12.4 (`nvcc`)                                                            |
| RAM            | 61 GiB (≈35 GiB disponíveis durante a medição)                           |
| CPU            | 20 vCPU                                                                  |
| Disco          | 174 GiB livres em `/`                                                    |
| FFmpeg         | 8.0.1, com `libx264` e `aac`                                             |
| Python do host | 3.14.4 (WanGP recomenda 3.11)                                            |
| PyTorch        | ausente                                                                  |
| WanGP          | ausente                                                                  |
| Pesos          | ausentes (`/opt/laytech-ai/models/studio` só tem `sd-turbo.safetensors`) |

## Serviço de voz (impacto medido)

`xtts-service` em `127.0.0.1:8010`, `device: cpu`.

| Cenário                             | Latência |
| ----------------------------------- | -------- |
| Fria (1ª chamada, carrega o modelo) | 119,4 s  |
| Quente, amostra 1                   | 8,1 s    |
| Quente, amostra 2                   | 5,3 s    |

VRAM durante as três chamadas: 124 MiB (baseline do desktop). **A voz não usa VRAM** — ela
disputa CPU, não GPU. Ainda assim, imagem e vídeo ficam serializados no mesmo slot de GPU
(`server/gpu-slot.js`), então não há concorrência entre os dois modelos.

## Bloqueios e comandos para destravar

1. **WanGP não instalado.**
   ```bash
   git clone https://github.com/deepbeepmeep/WanGP /opt/laytech-ai/models/wangp/WanGP
   cd /opt/laytech-ai/models/wangp/WanGP && git checkout 49f128de9e6032b0cf4528c3714873fbdddb3464
   ```
2. **Python incompatível no host (3.14).** Criar venv 3.11 e instalar o stack:
   ```bash
   python3.11 -m venv .venv && . .venv/bin/activate
   pip install torch==2.10.0 torchvision==0.25.0 torchaudio==2.10.0 \
     --index-url https://download.pytorch.org/whl/cu130
   pip install -r requirements.txt
   ```
3. **Pesos ausentes.** Baixar o checkpoint do preset `k6_lite_distill` (Kandinsky 6 Lite
   Distilled 3B) e deixá-lo na pasta de checkpoints do WanGP, com `--offline` para garantir que
   o job não baixe nada.
4. **Medir frio e quente com o preset real:**
   ```bash
   cd /opt/laytech-ai/models/wangp/WanGP
   PRESET=/caminho/AssistentePessoal/wangp-worker/presets/k6-lite-i2v.json
   python wgp.py --process "$PRESET" --output-dir /tmp/wangp-poc --dry-run   # valida preset e pesos
   /usr/bin/time -v python wgp.py --process "$PRESET" --output-dir /tmp/wangp-poc   # frio
   /usr/bin/time -v python wgp.py --process "$PRESET" --output-dir /tmp/wangp-poc   # quente
   ```
   Ajuste `image_start` no preset para uma imagem real antes de rodar. Registrar: tempo em fila,
   carga dos pesos, inferência, encoding, VRAM/RAM de pico (`nvidia-smi dmon`), disco temporário
   e duração efetiva do MP4.
5. **Comparar com Wan 2.2 I2V** somente se os pesos permitirem o uso e couberem em 6 GB com
   margem. O perfil 4 do WanGP envia o modelo em blocos e pode transbordar para RAM; medir antes
   de promover.

## Aceite funcional (quando a GPU estiver pronta)

1. Gerar uma imagem no Estúdio (ou usar uma existente) e selecioná-la em “Imagem para vídeo”.
2. Gerar o clipe e acompanhar `phase`/`step`/`percent`; confirmar `gpu_wait` separado de
   `inference`.
3. Reproduzir o MP4 na galeria e baixá-lo.
4. “Usar na edição” → cortar um trecho → confirmar novo ativo e original preservado.
5. Medir a latência de voz com e sem geração de vídeo ativa.

## O que já está provado sem GPU

- Contrato completo Node ↔ worker com worker falso (`tests/studio-video.test.mjs`) e com o
  worker Python em `WANGP_FAKE=1` (`wangp-worker/tests/test_worker.py`).
- Importação validada (H.264/`yuv420p`/faststart/AAC), SHA-256 e proveniência.
- Idempotência, cancelamento confirmado, recuperação após reinício sem duplicar ativo.
- Isolamento entre usuários em job, cancelamento, corte e galeria.
- Corte confinado no `media-worker` e fallback local sem shell.
