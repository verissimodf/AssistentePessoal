# Integração OpenFilm no AssistentePessoal — Plano Técnico

**Status:** proposta em revisão (PoC validada com o CLI oficial; nada implantado)
**Autoria:** ciclo advisor-orchestrator-worker (advisor: Claude; workers: modo degradado com subagentes locais)
**Data:** 2026-11-30 · **Base:** `main` @ `8a6817e` (v1.13.1)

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
roteiro.json ──► tts.ts ──► assets/vo/NN.wav ──► probe.ts (ffprobe) ──► duração real (3 dec.)
                                        │                                      │
                                        └──► vtt.ts (cues + wordStarts)        ▼
                                              assets/vo/NN.vtt          scene.ts (frame(t), duration=áudio)
                                                                             │
                     film.ts (film.html: at cumulativo, trilhas, overrides) ◄┘
```

| Etapa | Implementação | Fonte no repo |
|---|---|---|
| TTS → arquivo | Adaptador fino (`tts.ts`): áudio fornecido, ou `POST {text,voice}` a endpoint XTTS-compatível, ou silêncio offline (`ffmpeg anullsrc`) | `voice.js` **intocado** (nota do advisor #2); integração futura: `server/tts-file.ts` |
| Medição | `ffprobe -show_format -show_streams` → `durationSec` arredondado a 3 decimais | padrão de `studio-video.js:685` e `worker.mjs /probe` |
| Legendas | Cues com `wordStarts` distribuídos pela duração real → WebVTT com `<MM:SS.mmm>` por palavra | mesma abordagem de `generateWordCues` (`server/media/speech-sync.js`) |
| Cena | `frame(t)` com derivadas de `t` apenas; entrada com from/to explícitos; caption word-by-word determinístico | SPEC §2/§3 |
| film.html | `at` cumulativo; trilhas: cenas / narração / bed; **ducking por janelas declarativas** (mesmo arquivo `bgm.mp3`, clipes `#t=` com `volume` 0.35 fora/0.10 sob a fala) — o host mistura (SPEC §Sound), sem ffmpeg | nota do advisor #3 rebatida parcialmente: não há `/mix` |
| Overrides | `extractOverrides()` lê o `film.html` atual e recoloca por `id` antes de regravar | manual: "Keep them as they are" |
| Validação | Atributos conhecidos apenas, `at` ≤ 3 decimais, sem `<script>`/`transition` no `film.html` | SPEC §1: "Anything else is an error" |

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
interface Cue { startSec: number; endSec: number; text: string; wordStarts?: number[]; }
```

---

## 4. PoC (validada)

`scripts/openfilm-poc/` nesta branch — sem acoplamento ao build do repo, roda com o Node do host:

```bash
cd scripts/openfilm-poc
node src/cli.ts --roteiro exemplo/roteiro.json --out /tmp/meu-film   # gera o projeto
node validar.ts /tmp/meu-film                                        # validador independente
cd /tmp/meu-film && npx -y openfilm@latest look                      # verificação oficial (contact sheet)
```

**Evidências de verificação** (executadas em 2026-11-30):

| Verificação | Ferramenta | Resultado |
|---|---|---|
| Geração offline (3 segmentos, 22.4 s) | `node src/cli.ts` | `ok: true, errors: []` |
| Atributos estritos, cenas, durações × ffprobe, VTT, `at` cumulativo | `validar.ts` | **PASS 14/14** |
| Parse estrito do `film.html` pelo host de referência | `openfilm@0.5.0 look` | sem erros; 12 quadros desenhados 2× em ordens embaralhadas: **mesmo t, mesma imagem** |
| Mix de áudio nos tempos certos (0 / 6.4 / 13.6 s) | `openfilm look` | 3 clipes nas posições corretas (WAVs silenciosos por serem offline — aviso esperado) |
| Contact sheet visual | `.openfilm/cache/look/0-22.4s.png` | 3 cenas nos tempos certos, caption word-by-word, barra de progresso |

**Limitações do PoC:** TTS real depende de `--tts-url` (não há serviço fixado no host); bed/ducking é demonstrado mas com arquivo sintético; render final (`openfilm render`) não foi executado — `look` já valida determinismo e mix.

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
