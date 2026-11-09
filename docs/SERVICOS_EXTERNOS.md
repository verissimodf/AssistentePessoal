# Serviços externos isolados (Chatwoot, Cal.diy, AppFlowy)

Todas as stacks rodam com **nome de projeto, rede, volumes e portas próprios**, publicadas
apenas em loopback. Nenhuma compartilha a rede de produção do JARVIS e nenhum segredo é
commitado: os `.env` são gerados localmente com modo `600` por `deploy/services/setup.sh`.

## Preparação

```bash
./deploy/services/setup.sh all
```

Gera:

- `deploy/services/.env.services` — segredos do Chatwoot e do Cal.diy.
- `deploy/services/appflowy/.env` — segredos do AppFlowy.
- `deploy/services/cal.diy/` — checkout do Cal.diy (ignorado pelo Git).

## Chatwoot — http://127.0.0.1:3100

```bash
docker compose -f deploy/services/chatwoot.compose.yml \
  --env-file deploy/services/.env.services up -d
docker compose -f deploy/services/chatwoot.compose.yml logs -f chatwoot
```

- Imagem oficial `chatwoot/chatwoot` (fixe a versão com `CHATWOOT_IMAGE` em produção).
- Postgres **pgvector** + Redis 7 + `sidekiq`, com volumes próprios; uploads em
  `ACTIVE_STORAGE_SERVICE=local`.
- O serviço `chatwoot-init` roda `rails db:chatwoot_prepare` uma vez por subida; a UI só
  inicia depois de `service_completed_successfully`.

## Cal.diy — http://127.0.0.1:3200

A imagem `calcom/cal.diy` **não está publicada** em registry público (verificado em
2026-11-09 via `docker manifest inspect`). Por isso a stack compila o fork AGPL a partir do
checkout local:

```bash
docker compose -f deploy/services/caldiy.compose.yml \
  --env-file deploy/services/.env.services up -d --build
```

- O build é pesado (Next.js) e pode levar 20–40 min; requer ~4 GB de espaço livre.
- Para reprodutibilidade, defina `CALDIY_REF=<tag>` antes do `setup.sh` e registre o commit
  em `deploy/services/cal.diy/.commit`.
- Rede/porta/volumes são exclusivos (`jarvis-caldiy`).

## AppFlowy Cloud — http://127.0.0.1:3300

```bash
docker compose -f deploy/services/appflowy.compose.yml \
  --env-file deploy/services/appflowy/.env up -d
```

Serviços: nginx, postgres+pgvector, redis, minio, gotrue, appflowy_cloud, appflowy_worker,
appflowy_search, appflowy_web e admin_frontend. O `nginx` é HTTP (sem TLS) e o AI externo
está desligado (`AI_ENABLED=false`). `GOTRUE_MAILER_AUTOCONFIRM=true` evita SMTP local.

- MinIO saiu do Docker Hub em 2025: a stack usa o espelho comunitário `pgsty/minio`
  (`MINIO_VERSION` para fixar).
- O admin do GoTrue **não** é criado automaticamente (o entrypoint tenta a cada start e
  falha sem `search_path=auth`). Crie uma única vez:

```bash
PW="$(grep '^POSTGRES_PASSWORD=' deploy/services/appflowy/.env | cut -d= -f2)"
docker compose -f deploy/services/appflowy.compose.yml \
  --env-file deploy/services/appflowy/.env run --rm --no-deps --entrypoint sh gotrue \
  -c './auth admin createuser --admin --confirm "$GOTRUE_ADMIN_EMAIL" "$GOTRUE_ADMIN_PASSWORD"'
```

  Use as credenciais do `.env` (as mesmas variáveis existem lá) ou exporte-as no comando
  com a URL de conexão contendo `?search_path=auth`.
- O `appflowy_cloud` aplica as migrações SQL no primeiro start (por isso o healthcheck tem
  tolerância maior); `appflowy_search` depende da função `af_search_tasks_enabled()` criada
  por elas.
- Versões das imagens vêm de `*_VERSION` (padrão `latest`); fixe-as após validar.
- Recursos: ~4–6 GB de RAM em operação normal; o stack do JARVIS tem prioridade.

## Isolamento e segurança

- Nenhuma porta é publicada fora de `127.0.0.1`.
- Cada stack tem rede bridge própria; não há `external: true` nem rede compartilhada.
- `security_opt: no-new-privileges` em todos os serviços.
- Segredos nunca entram no Git (`.gitignore`) e são gerados com `openssl rand`.
- Nenhum desses serviços recebe credenciais do JARVIS; a integração, quando necessária,
  deve ser feita por API com token próprio e escopo mínimo.
