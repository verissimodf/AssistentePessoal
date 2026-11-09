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
| `GET /api/studio/assets/:id` | `media:read` | Imagem (stream autenticado) |

Limites: lado 256–1024 (múltiplo de 64), passos 1–50, prompt ≤ 2000, negativo ≤ 1000.
Uma geração por vez (GPU compartilhada); `STUDIO_TIMEOUT_MS` limita a execução.
Jobs interrompidos por restart viram `failed: interrupted`; a fila é retomada no boot.

### Instalação do motor (sd-server persistente)

Produção usa o serviço `studio-sd` do `docker-compose.yml` (rede `studio_internal`, modelo
carregado uma vez, GPU via CDI quando o backend Vulkan aparece; sem GPU ele cai para CPU):

```bash
# 1) Binário Vulkan (Ubuntu 26.04) para a imagem do Estúdio
./deploy/studio-sd/prepare.sh        # baixa para deploy/studio-sd/runtime/ (ignorado no Git)
# 2) Modelo (exemplo: sd-turbo, ~4.9 GB)
mkdir -p /opt/laytech-ai/models/studio
curl -L -o /opt/laytech-ai/models/studio/sd-turbo.safetensors \
  https://huggingface.co/stabilityai/sd-turbo/resolve/main/sd_turbo.safetensors
# 3) Suba o serviço
docker compose up -d --build studio-sd
```

No `.env`:

```env
STUDIO_SD_URL=http://studio-sd:7870
STUDIO_DEFAULT_MODEL=sd-turbo
STUDIO_TIMEOUT_MS=300000
```

Alternativa sem container (host Linux com Vulkan): `deploy/systemd/jarvis-studio.service`
(escuta em `172.30.0.1:7870`, gateway da rede `studio_internal`) e `STUDIO_SD_URL`
apontando para esse endereço. Não rode os dois ao mesmo tempo.

No host de referência (RTX 3050, 4 vCPU no container) uma imagem 512×512/4 passos leva
~20 s; o modelo permanece carregado entre jobs. Modelos irmãos do arquivo configurado
aparecem automaticamente no catálogo.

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
- `tests/migrations-studio.test.mjs`: v33 → v34 preserva conexões e cria as tabelas.
- `tests/http-auth.test.mjs`: a rota pública de mídia é a única nova e é assinada.
