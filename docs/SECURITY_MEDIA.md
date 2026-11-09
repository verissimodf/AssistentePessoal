# Segurança da camada de mídia

Este documento cobre o proxy do MoneyPrinterTurbo e o pipeline de tutoriais.

## Escopos e rotas

| Rota | Escopo | Observação |
|---|---|---|
| `GET /api/moneyprinter/:taskId/:index` | `media:read` | ownership + proxy com Range |
| `POST /api/tutorials` | `media:generate` | upload multipart validado |
| `GET /api/tutorials` / `:id` / `:id/transcript` | `media:read` | somente o dono |
| `GET /api/tutorials/:id/video` | `media:read` | ownership + Range |
| `/video` no chat | `media:generate`/`media:read` | via `callTool` |
| `/tutorial` no chat | `media:generate`/`media:read` | checagem explícita no handler |

## Proxy do MPT

- Só aceita caminho relativo vinculado ao `taskId`.
- Rejeita URL absoluta, redirect, path de outra task, traversal e codificação.
- Base precisa ser origem HTTP(S) sem usuário/senha/path.
- Host da base precisa estar em `MPT_ALLOWED_HOSTS` (padrão: `moneyprinter-turbo,mpt`).
- `x-api-key` só vai para a origem aprovada.
- Limites: `MPT_FILE_TIMEOUT` (120 s) e `MPT_MAX_BYTES` (200 MiB).
- `Range` é repassado; 200/206/416 são explícitos.

## Tutoriais

- Upload: magic `ftyp`, MIME, tamanho (`JARVIS_MAX_UPLOAD`), taxa por credencial.
- Nome de arquivo não define caminho; o storage usa o ID do job.
- `ffprobe`/`ffmpeg` usam argv fixo, sem shell.
- Duração máxima `TUTORIAL_MAX_SECONDS` (600 s).
- Concorrência `TUTORIAL_CONCURRENCY` (1 por padrão); fila em memória.
- STT real usa whisper.cpp local; fallback fixture é explícito (`engine.transcript=fixture`).
- Jobs de admin inativo não são retomados; jobs interrompidos viram `failed`.
- Caminho interno nunca aparece no JSON; só a rota autenticada serve o MP4.

## Dados e ownership

- `ownership` é a fonte canônica (`media_task`, `tutorial_job`).
- Migration v33 preserva os tipos existentes e cria o ledger.
- Outro administrador recebe `404`; anônimo recebe `401`.
- Backup verificado é criado antes de qualquer migração.

## Dependências

- `npm audit --omit=dev` em `server/`: 0 vulnerabilidades.
- `npm audit --omit=dev` na raiz: 0 após override de `minimatch`.
- Gitleaks no CI: verde.
