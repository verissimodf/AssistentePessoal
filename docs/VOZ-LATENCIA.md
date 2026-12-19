# Latência de voz — medição por etapa (Fase 1, item 1.7)

Decisão F4: a prioridade é a **latência até o primeiro áudio**, e **mede-se antes
de otimizar**. Este pacote entrega instrumentação e roteiro; nenhum número de
latência real é declarado aqui — eles só existem depois da medição no host do
operador, com o hardware e os motores reais.

## Mapa do caminho real (evidência de código)

Há **dois caminhos de voz**, ambos sequenciais por etapas, sem streaming de áudio:

### 1. Turno multimodal (`src/routes/multimodal.tsx` → `server/multimodal.js`)

1. Captura explícita no navegador (`getUserMedia` + `MediaRecorder`, só no clique;
   sem wake word neste caminho) ou upload de arquivo.
2. `POST /api/mm/sessions/:id/audio` → `submitAudio` → `transcribeAudio`
   (`server/stt.js`): validação de MIME/assinatura/tamanho em memória, rate limit,
   um STT por vez (`stt_busy` se ocupado) e chamada ao **whisper.cpp local**
   (`JARVIS_STT_URL`, padrão `http://stt:8080/inference`, timeout 45 s). Áudio bruto
   não é persistido. A transcrição é **candidata**: só vira mensagem no envio
   explícito (confirmação/correção humana é parte do produto, não latência).
3. `POST /api/mm/turns/:id/send` → `sendTurn` → `chatExchange` com `runAgent`
   (mesmo caminho do chat textual, Policy Engine/D9 intactos). **Sem streaming**:
   a resposta completa é gerada antes de qualquer síntese — o primeiro token do
   LLM não é observável neste caminho hoje.
4. `POST /api/mm/turns/:id/speak` → `speakTurn` → `tts` (`server/voice.js`):
   motor local XTTS/Kokoro em `127.0.0.1:7778` com fila serial limitada
   (concorrência 1, até 4 esperando, `voice_busy` além disso) e timeout
   frio/morno (cold-start ~40 s documentado no código), ou ElevenLabs na nuvem
   se configurado. O áudio volta **inteiro** no corpo HTTP; o painel só toca
   depois de baixar o blob completo.

### 2. Voz do chat (`src/lib/voice.ts`)

- Escuta: `SpeechRecognition` do navegador ou gravação local com VAD simples
  (RMS a cada 100 ms; encerra após **1,2 s de silêncio**; teto 20 s) seguida de
  `POST /api/stt`. Wake word/palmas/hotkey e barge-in existem aqui
  (`useHandsFree`, `src/lib/handsfree.ts`), sempre opt-in.
- Fala: `speak()` faz `ping()` (cache de 8 s) e depois `POST /api/tts`,
  baixando o blob inteiro antes de tocar; fallback para `speechSynthesis`.
  No cold-start local, espera o `retryAfter` e tenta uma vez.

Correção da inferência anterior: não é um único "gravar→enviar→transcrever→
responder→sintetizar" — são **três requisições sequenciais** no caminho
multimodal (com confirmação humana no meio) e etapas equivalentes no chat,
com a geração **sem streaming** e o TTS **sem primeiro byte** (buffer completo).

## Etapas medidas

Instrumentação em `server/voice-latency.js` sobre o coletor do Pacote D
(`server/observability.js`, kind `voice`, allowlist fechada). Relógio
monotônico (`performance.now`), correlação por turno em memória (teto 256,
TTL 30 min), **fail-open**: medir nunca quebra a voz. Amostra é só
etapa + duração + erro — nunca transcrição, áudio, texto ou ID.

| Etapa | O que mede |
| --- | --- |
| `stt_validate` | leitura/validação do áudio recebido (MIME, assinatura, tamanho) |
| `stt_service` | chamada ao whisper.cpp até a resposta parseada |
| `stt_total` | `transcribeAudio` inteiro (inclui rate limit/fila de um por vez) |
| `generation` | `chatExchange` inteiro no envio do turno (sem primeiro token) |
| `tts_queue` | espera na fila serial do TTS local |
| `tts_synth` | síntese até o buffer completo (local ou ElevenLabs) |
| `tts_total` | `tts` inteiro (formatação + fila + síntese) |
| `turn_first_audio` | soma stt+generation+tts do turno multimodal |

`turn_first_audio` é **processamento do servidor**: exclui captura, upload,
confirmação humana da transcrição, download do blob e início da reprodução no
cliente — por isso é um piso, não a latência percebida ponta a ponta. Os marcos
também persistem por turno em `latency_json`
(`stt_ms`, `generation_ms`, `tts_ms`, `first_audio_server_ms`).

Leitura: painel Diagnóstico → Observabilidade local → "Voz por etapa"
(janela 1 h/24 h, sessão admin, mesma rota `/api/metrics` do Pacote D —
nenhuma rota nova; públicas continuam 7). Contagem, média, p95 e máximo por
etapa; métricas vivem em memória e reiniciam com o serviço.

## Roteiro de medição real no host

Pré-requisitos: deploy feito, STT local e TTS configurados como no uso real,
modelo de TTS já aquecido para a série morna (a fria se mede à parte).

1. Reinicie o serviço (zera as métricas) e abra Diagnóstico → Observabilidade.
2. **Série fria (1 interação):** logo após subir o serviço de voz, faça um turno
   multimodal completo e anote `tts_synth`/`turn_first_audio` — é o cold-start.
3. **Série morna (N=20 interações representativas):** frases curtas, médias e
   longas; perguntas com e sem ferramenta; pelo menos 5 com resposta longa.
   Use o fluxo real (captura → confirmar → enviar → falar), sem editar a
   transcrição, para não misturar espera humana no registro.
4. Leia a janela de 1 h: p95 e média de cada etapa e de `turn_first_audio`.
   Confira 3 turnos individuais em `latency_json` para sanidade da soma.
5. Registre a linha de base copiando `docs/voz-latencia-baseline.example.json`
   para um arquivo datado (ex.: `docs/voz-latencia-baseline-2026-12-20.json`)
   **sem nenhum dado pessoal**: só hardware/motor de forma genérica, N, janela
   e os números agregados. Commitar o registro é opcional e decisão do operador.
6. Repita após qualquer mudança de motor/modelo/hardware antes de comparar.

## Como decidir o próximo passo (streaming)

Ataque a etapa dominante do p95 morno, nesta ordem de evidência:

- **`generation` dominante** → pipelining por sentença: usar o streaming NDJSON
  do chat (`/api/chat/stream`, já existe) no envio do turno, cortar a primeira
  sentença completa e sintetizar enquanto o resto gera. Exige pacote próprio:
  cancelamento/barge-in, D9 no meio do stream e descarte de turno obsoleto.
- **`tts_synth` dominante** → TTS em streaming/primeiro byte (motor local ou
  ElevenLabs) + reprodução progressiva no cliente (MediaSource), ou sentenças
  menores na fila. Medir `tts_queue` junto: fila cheia é concorrência, não síntese.
- **`stt_service` dominante** → modelo whisper menor/quantizado, ou STT parcial
  durante a captura (streaming de entrada) — muda o contrato de confirmação.
- **`stt_validate`/rede relevantes** → só então otimizar upload/cópias.
- **Cold-start dominante na prática** → pré-aquecimento opt-in do TTS ao abrir o
  painel de voz (custo de GPU/RAM explícito, nunca automático silencioso).

## Otimizações feitas e deixadas

Feitas neste pacote: nenhuma mudança de comportamento — só instrumentação
(incluindo buckets de histograma acima de 10 s para o p95 do cold-start não
saturar) e a tabela no painel. Não havia desperdício óbvio provado sem mudar
comportamento: a formatação de fala já roda fora da fila do TTS e o `ping()`
do cliente já tem cache/coalescência.

Deixadas para depois, com motivo:

- `ping()` serial antes do `/api/tts` no cliente quando o cache de 8 s expira:
  candidato a pular quando o estado online é conhecido, mas exige teste de
  frontend do fallback offline/demo — medir o peso real primeiro.
- Três requisições sequenciais do turno multimodal: a confirmação da
  transcrição é requisito de produto; fundir envio+fala mudaria a UX.
- VAD com 1,2 s de silêncio no cliente: é latência percebida real, mas encurtar
  sem medir corte de fala seria chute.
- ElevenLabs sem timeout/streaming e STT de um por vez com rejeição: limites
  conhecidos, tratar junto do pacote de streaming se a medição apontar aí.
