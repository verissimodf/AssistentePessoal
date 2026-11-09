# Tutorial local — primeira entrega do Agente de Conteúdo

Pipeline local que recebe um MP4, transcreve com tempos e produz um pacote editorial
pré-visualizável no Assistente. Não publica nada externamente.

## Fluxo

```text
MP4 → ffprobe (duração/dimensões) → ffmpeg (áudio 16 kHz mono MP3)
    → STT local (whisper.cpp, verbose_json) → transcrição com segmentos
    → capítulos/título/thumbnail/Short-Reel/legenda (heurística local)
    → data/tutorials/<id>/package.json + transcript.{json,srt,vtt}
    → prévia autenticada com Range
```

Se o STT local não responder e `TUTORIAL_FIXTURE=1`, o pacote é gerado com uma
transcrição **fixture** e `engine.transcript = "fixture"`. Isso é explícito no JSON;
nunca é apresentado como execução real. Para exigir STT real, use `TUTORIAL_FIXTURE=0`.
O idioma do STT é `TUTORIAL_LANGUAGE` (`pt` por padrão).

## Interface HTTP

Todas as rotas exigem sessão/token e escopo `media:*`.

| Método | Rota | Escopo | Função |
|---|---|---|---|
| `POST` | `/api/tutorials` | `media:generate` | Upload multipart `file` (MP4) e criação do job |
| `GET` | `/api/tutorials` | `media:read` | Lista jobs do administrador |
| `GET` | `/api/tutorials/:id` | `media:read` | Pacote completo (sem caminho interno) |
| `GET` | `/api/tutorials/:id/transcript` | `media:read` | Segmentos + pacote + engine |
| `GET` | `/api/tutorials/:id/video` | `media:read` | MP4 com `Range` (200/206/416) |

O upload padrão é limitado por `JARVIS_MAX_UPLOAD` (25 MB no Compose de produção; a
homologação usa 50 MB). O pipeline limita `TUTORIAL_MAX_SECONDS` (600 s).

### Chat determinístico

```text
/tutorial <arquivo.mp4>        # arquivo já em data/tutorials/inbox
/tutorial status <id>
```

Não depende de tool-calling do LLM.

## Dados, ownership e recuperação

- Migration `v33` cria `media_tasks` e `tutorial_jobs` e amplia o `CHECK` de
  `ownership` para `media_task` e `tutorial_job`.
- O dono canônico está em `ownership`; `tutorial_jobs.owner_admin_id` é a coluna de
  compatibilidade/reidratação.
- Outro administrador recebe `404` em metadados e prévia.
- Jobs `processing` interrompidos por restart viram `failed: interrupted` no arranque.
- O caminho interno (`data/tutorials/<id>/source.mp4`) nunca aparece no JSON; a
  prévia só é servida pela rota autenticada.

## Skills editoriais

Importação seletiva e fixada por commit, em `skills/vendor/`:

| Fonte | Commit | Skills |
|---|---|---|
| `Jakeschincariol/youtube-agent-skill` | `a2feb2104981a375ffd4f87ee04f4f5344ac43c6` | `yt-script`, `yt-package`, `yt-chapters`, `yt-shorts` |
| `Jakeschincariol/instagram-agent-skill` | `d03c56bb598be770c60b201f94237e5d1a4268a6` | `ig-reel`, `ig-caption` |

Licença MIT, autoria e hashes preservados em `LICENSE`, `PROVENANCE.md`,
`manifest.json` e `SHA256SUMS`. Scripts Python do upstream **não** são copiados nem
executados. O provisionamento é offline, idempotente e preserva skills de terceiros.

## Homologação isolada

```bash
cd /opt/laytech-ai/AssistentePessoal-staging
export BUILD_VERSION=1.11.0-staging
export BUILD_COMMIT=$(git rev-parse HEAD)
export BUILD_TIME=$(date -u +%Y-%m-%dT%H:%M:%SZ)
docker compose -f docker-compose.staging.yml up -d --build
```

- Porta: `127.0.0.1:7800` (loopback).
- Rede: `assistente-pessoal-staging-net`.
- Volume: `assistente-pessoal-staging_staging-data`.
- Container: `assistente-pessoal-staging`.
- Não usa dados, rede, volume nem portas de produção.

Parar sem apagar dados:

```bash
docker compose -f docker-compose.staging.yml stop
# ou
docker compose -f docker-compose.staging.yml down   # preserva o volume
```

Remover tudo (destrutivo):

```bash
docker compose -f docker-compose.staging.yml down -v
```

## Testes

```bash
rtk node --no-warnings --test \
  tests/moneyprinter-contract.test.mjs \
  tests/moneyprinter-proxy.test.mjs \
  tests/http-auth.test.mjs \
  tests/migrations.test.mjs \
  tests/migrations-media.test.mjs \
  tests/media-tasks.test.mjs \
  tests/tutorials.test.mjs \
  tests/tutorials-http.test.mjs \
  tests/diagnostics.test.mjs
```

Cobertura principal: SSRF do proxy, ownership canônico, migração v32→v33, pipeline
com MP4 sintético, upload HTTP, Range/416, isolamento entre administradores e
recuperação de job interrompido.

## Limitações conhecidas

- A edição editorial é heurística local (`heuristic-local`); as skills estão
  disponíveis como playbooks, mas não há execução de scripts do upstream.
- Sem STT local, o pacote usa fixture explícita.
- Publicação externa continua fora do escopo (a API do MPT não publica).
- O gate de upload usa memória do processo; vídeos muito grandes exigem aumentar
  `JARVIS_MAX_UPLOAD` com consciência do custo de memória.
