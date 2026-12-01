# Integração OpenFilm no AssistentePessoal — Plano Técnico

**Status:** proposta em revisão (PoC endurecida após revisão independente de segurança; nada implantado)
**Autoria:** ciclo advisor-orchestrator-worker (advisor: Claude; workers: modo degradado com subagentes locais)
**Data:** 2026-11-30 · **Revisão de segurança:** 2026-12-01 · **Base:** `main` @ `8a6817e` (v1.13.1)

---

## 1. Diagnóstico de ambiente

Requisitos do OpenFilm (`openfilm/openfilm`, SPEC Protocolo 0.1, MIT) contra o estado real do `main`:

| Requisito | Exigência | Estado no `main` @ 8a6817e | Ação |
|---|---|---|---|
| Node.js | 22.2+ | `engines >=26.0.0` (`package.json:7-9`, `server/package.json`), imagens `node:26.13.1-bookworm-slim` (`Dockerfile:7,57`) | **Nenhuma** — suprido com folga |
| ffmpeg/ffprobe | sistema/container | `apt-get install ffmpeg` no principal (`Dockerfile:81`) e no `media-worker` (`Dockerfile.media:4`); ffprobe incluído no pacote | **Nenhuma** |
| Chromium (host de render) | para `openfilm render`/Studio | Playwright/Chromium só no `Dockerfile.browser` (sem ffmpeg); `media-worker` tem ffmpeg mas sem Chromium | **Fase 2**: estender `media-worker` com Chromium + CLI `openfilm` com versão fixada (ver §5) |
| Pasta de projetos | — | `data/studio`, `data/video`, `data/tutorials` existem; nada para filmes | **Fase 2**: `data/films/` montada no worker confinado |
| Build TS | — | Vite/Nitro, `tsc --noEmit` (TS 5.8 strict) | PoC independente do build do repo (`node --experimental-strip-types` equivalente: type stripping nativo no Node 26) |

**Conclusão:** nenhuma mudança de `package.json`/`tsconfig` é necessária. O único ajuste de infraestrutura real é o **host de render** (Chromium + CLI), que fica na fase de integração dentro do `media-worker` (worker confinado único — decisão após revisão do advisor contra a proliferação de profiles).

---

## 2. Arquitetura da Skill Customizada

**Instalação oficial:** `npx skills add openfilm/openfilm` (skill `film`, manual do agente = `npx openfilm skill film`).
**Posição no repo:** `skills/vendor/openfilm-film/SKILL.md`, mesmo formato do `lemo-opuscar` (frontmatter `name/description/category/tags`), descoberta pelo hub de skills existente.

### Conteúdo do `SKILL.md` (esqueleto)

```yaml
---
name: "openfilm-film"
description: "Filmes OpenFilm (protocolo 0.1): pasta com film.html (trilhas/clipes), cenas com frame(t) determinístico, áudio apenas como clipes da timeline, legendas WebVTT ao lado do arquivo e overrides do Studio preservados."
category: "video"
tags: ["video", "film", "openfilm", "canvas", "webvtt"]
---
```

Corpo (seções, em PT-BR, seguindo o manual oficial):

1. **O projeto** — pasta `data/films/<id>/`: `film.html` (ler antes de editar; mudar só o que se pretende), `scenes/*.html`, `assets/`; começar com ponto é da ferramenta.
2. **film.html** — gramática completa de clipes: `src` com `#t=in,out`, `at`, `speed` (0.1–100; duração = (out−in)/speed), `volume`, `muted`, `disabled`, `size`; trilhas sem sobreposição; posicionamento só por `left/top/width/height/rotate` (CSS de posição em outro lugar é **erro** — parsing é estrito); animação por `@keyframes` com `--clip-length`; **`overrides` são sagrados** ("Keep them as they are").
3. **A página** — `window.film = { frame(t), duration?, ready?, width?, height? }`; **a regra única**: mesma imagem para o mesmo `t`; sem acumulação, sem `to()` sem `fromTo`, sem transition, sem autoplay com `filmHost` presente; WebGL com `preserveDrawingBuffer: true`.
4. **Som** — página **não tem som**; todo áudio é clipe em `film.html`; VTT ao lado (`vo/1.wav → vo/1.vtt`) com timestamp por palavra; legendas nunca desenhadas na página.
5. **Regras do AssistentePessoal** — filmes sob `data/films/`; ownership `openfilm_project` (uma linha por filme); arquivos servidos só por rota autenticada com Range; D9 apenas na publicação social; render com o CLI fixado no `media-worker`.

---

## 3. Pipeline TypeScript: TTS → `film.html`

Fluxo (interfaces reais da PoC em `scripts/openfilm-poc/src/`):

```text
roteiro.json ──► validação (regex+realpath, hex6) ──► áudio WAV local obrigatório (RIFF/WAVE + ffprobe)
                                        │                                      │
                                        └──► vtt.ts (cue simples + NOTE)       ▼
                                               assets/vo/NN.vtt         scene.ts (frame(t) puro, duration=áudio)
                                                                             │
                     film.ts (film.html: at cumulativo, trilhas, overrides) ◄┘
```

| Etapa | Implementação (código corrigido) | Fonte no repo |
|---|---|---|
| Áudio narrado | **WAV local obrigatório** (`safe.ts`): assinatura RIFF/WAVE nos 12 primeiros bytes + `ffprobe` (stream de áudio verificado). **Sem TTS por URL e sem rede** — a opção `--tts-url` e o fallback silencioso (`anullsrc`) foram removidos; sem `--audio-dir` o CLI recusa rodar | `voice.js` intocado; integração futura: `server/tts-file.ts` |
| Caminhos | `safe.ts`: regex estrita (sem `..`, sem absoluto) + `realpath` + `relative` contra a raiz — symlink que escapa da raiz é rejeitado; `execFile` sem shell | padrão de seguro do repo |
| Cores | Paleta apenas hex de 6 dígitos (`#rrggbb`) — entrada inválida é recusada (fail-closed), nada além de `[0-9a-f#]` entra no `<style>` (sem injeção de `</style>`) | — |
| Geração | Destino exige **diretório inexistente** (`EEXIST` fail-closed; nunca sobrescreve projeto); geração em **staging irmão privado (0700)** + `rename` atômico; em falha o staging é removido — nunca sobra árvore parcial | — |
| Medição | `ffprobe -show_format -show_streams` → `durationSec` arredondado a 3 decimais | padrão de `studio-video.js:685` e `worker.mjs /probe` |
| Legendas | **Cue simples + NOTE de proveniência** (`vtt.ts`): sem timestamps por palavra estimadas — tags `<HH:MM:SS.mmm>` por palavra só com alinhamento real medido e estritamente crescentes após arredondamento; texto não confiável escapado (`&`, `<`, `>`, quebras de linha); timestamps sempre com horas; parser VTT real no validador | SPEC §Words; `generateWordCues` (`server/media/speech-sync.js`) fica para a fase com ASR |
| Cena | `frame(t)` **puro** (sem acumulação nem mutação de estado entre frames); **a cena NÃO desenha transcrição** — legendas ficam no WebVTT (regra SPEC §Words) | SPEC §2/§3 |
| film.html | `at` cumulativo; trilhas: cenas / narração / bed; **ducking por janelas declarativas** limitadas à duração real do bed — janela com `in >= out` nunca é emitida (bed curto omite janelas; bed sem cobertura recusa a geração) | SPEC §Sound (o host mistura, sem ffmpeg) |
| Overrides | `extractOverrides()` lê o `film.html` atual (aspas duplas **E** simples) e recoloca por `id` com escape correto | manual: "Keep them as they are" |
| Validação | Atributos conhecidos apenas, `at` ≤ 3 decimais, `volume` em [0,1], `#t=in,out` com `in<out`, sem `<script>`/`transition` no `film.html` | SPEC §1: "Anything else is an error" |

**Interfaces principais:**

```ts
interface AudioAsset { id: string; file: string; durationSec: number; }
interface FilmPlan {
  stageW: number; stageH: number;
  scenes: Array<{ id: string; page: string; durationSec: number; at: number }>;
  narration: AudioAsset[];
  bed?: { file: string; durationSec: number };
  bedVolumeIdle?: number; bedVolumeUnderSpeech?: number;
}
interface Cue { startSec: number; endSec: number; text: string; wordStarts?: number[]; } // wordStarts SÓ com alinhamento medido
```

---

## 4. PoC (endurecida e revalidada)

`scripts/openfilm-poc/` nesta branch — sem acoplamento ao build do repo, roda com o Node do host:

```bash
cd scripts/openfilm-poc
node src/cli.ts --roteiro exemplo/roteiro.json --out /tmp/meu-film --audio-dir DIR/COM/01.wav,02.wav,...  # gera o projeto
node --test "tests/*.test.mjs"                                       # 36 testes (unitários + E2E + hostilidade)
node validar.ts /tmp/meu-film                                        # validador independente (prova real)
cd /tmp/meu-film && npx -y openfilm@latest look                      # verificação oficial (contact sheet)
```

### 4a. Evidências da versão anterior — **HISTÓRICAS, não refletem o código atual**

> As evidências abaixo foram produzidas em 2026-11-30 sobre a primeira versão da PoC
> (com `--tts-url`, fallback silencioso, timestamps por palavra estimadas e caption
> desenhado na cena). **Foram supersadas pela revisão de segurança de 2026-12-01**
> e são mantidas apenas como registro histórico. Revalidadas de novo em 2026-12-01
> com o código corrigido (tabela 4b).

| Verificação (2026-11-30) | Ferramenta | Resultado |
|---|---|---|
| Geração offline (3 segmentos, 22.4 s) | `node src/cli.ts` | `ok: true, errors: []` |
| Atributos estritos, cenas, durações × ffprobe, VTT, `at` cumulativo | `validar.ts` | **PASS 14/14** |
| Parse estrito do `film.html` pelo host de referência | `openfilm@0.5.0 look` | sem erros; 12 quadros desenhados 2× em ordens embaralhadas: **mesmo t, mesma imagem** |
| Mix de áudio nos tempos certos (0 / 6.4 / 13.6 s) | `openfilm look` | 3 clipes nas posições corretas (WAVs silenciosos por serem offline — aviso esperado) |
| Contact sheet visual | `.openfilm/cache/look/0-22.4s.png` | 3 cenas nos tempos certos, caption word-by-word, barra de progresso |

**Por que foi supersada:** a revisão independente identificou que a PoC aceitava
cores fora de hex6 (injeção em `<style>`), desenhava a transcrição dentro da cena
(viola SPEC §Words), emitia timestamps por palavra *estimados*, aceitava bed curto
gerando `#t=in,out` com `in>=out`, sobrescrevia o destino e fazia fetch de rede
(`--tts-url`). Todos corrigidos; ver 4b.

### 4b. Revalidação com o código corrigido (2026-12-01)

Projeto gerado com `exemplo/roteiro.json` + 3 WAVs locais reais (6.4 / 5.2 / 8.0 s):

| Verificação | Ferramenta | Resultado |
|---|---|---|
| Geração (3 segmentos, 19.6 s) | `node src/cli.ts` | `ok: true`; staging removido; sem rede |
| Validador honesto (45 checks: ffprobe real == cena == página, `at` áudio == `at` cena, continuidade, VTT parseado, bed, caminhos) | `validar.ts` | **PASS 45/45 — VEREDITO: PASS (subconjunto)** |
| Testes novos (unitários + E2E + hostilidade: EEXIST, staging parcial, cor maliciosa, `<script>` no título, WAV inválido, symlink, bed curto, VTT corrompido, traversal) | `node --test "tests/*.test.mjs"` | **36 pass / 0 fail** |
| Parse estrito + determinismo pelo host de referência | `openfilm@latest look` | 12 quadros desenhados 2× em ordens embaralhadas: **mesmo t, mesma imagem** |
| Mix de áudio nos tempos certos (0 / 6.4 / 11.6 s) | `openfilm look` | peak −9 dB por clipe; mix −9.5 LUFS / −8.7 dBTP (WAVs reais) |
| Fail-closed sobre projeto pronto | `cli.ts` (2ª execução) | `EEXIST: destino já existe, recusando sobrescrever` |
| Contact sheet | `.openfilm/cache/look/0-19.6s.png` | 3 cenas nos tempos certos, sem caption desenhado na cena (legenda via VTT) |

**Limitações do validador (declaradas no próprio output):** veredito é PASS de
**subconjunto** — valida estrutura do `film.html`, durações reais (ffprobe),
sincronia `at`, continuidade, VTT parseado, janelas do bed e integridade de
caminhos; **não valida o JavaScript das cenas** (apenas presença de
`frame(t)`/`duration`) e **não é conformidade geral** com a SPEC OpenFilm.

---

## 5. Plano de integração (após aprovação do PoC)

| Fase | Escopo | Notas |
|---|---|---|
| **2a. Persistência de TTS** | `server/tts-file.ts` (adaptador sobre os providers de `voice.js`, grava em `data/films/<id>/assets/vo/`) | `voice.js` intocado |
| **2b. Tools do agente** | `openfilm_project_create/scaffold`, `openfilm_scene_write`, `openfilm_render` (tools em `server/tools.js` com escopos `media:generate`/`media:read`, ownership `openfilm_project`, fail-closed sem worker, audit por transição — padrão dos `montage_*`) | rota autenticada com Range serve a árvore por `id` |
| **2c. Render** | Extensão do `media-worker`: Chromium (playwright-core) + `openfilm@<pin>` com ffmpeg já presente; endpoint confinado; sem egress para páginas do filme (assets locais) | decisão do advisor contra novo profile |
| **2d. D9** | Publicação do filme continua passando pelo gate existente de `social_publish` | geração/edição são ops autenticadas |
| **2e. Painel** | Página `/filmes` (lista de projetos, `openfilm look` inline, link para Studio local do operador) | opcional na 1ª iteração |

**Riscos remanescentes:** (1) tamanho da imagem do `media-worker` ao receber Chromium; (2) `overrides` só são exercitados de fato no Studio (PoC preserva, mas não os cria); (3) word timings do TTS escolhido podem exigir ASR real em vez de distribuição uniforme (há STT no worker para isso); (4) `develop` foi removida do remoto — trabalho novo parte de `main`.
