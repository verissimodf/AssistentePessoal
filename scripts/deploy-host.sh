#!/usr/bin/env bash
# LayTech — Deploy automático de atualização do AssistentePessoal (Kayla / J.A.R.V.I.S.) no host.
#
# Verifica se existe uma versão estável (tag SemVer `vX.Y.Z`, ignorando pre-releases e `archive/*`)
# mais recente no repositório remoto e, quando disponível, executa a atualização completa com:
#   1. Lock de concorrência (`flock`) — seguro para execução manual, cron ou systemd timer.
#   2. Backup verificado (`tar -tf`) do diretório de dados antes de alterar código ou containers.
#   3. Build reprodutível da imagem Docker com `RELEASE_BUILD=1` e identidade completa
#      (`BUILD_VERSION`, `BUILD_COMMIT`, `BUILD_COMMIT_STATUS=Registrado`, `SCHEMA_VERSION`, `BUILD_TIME`).
#   4. Preservação da tag da imagem anterior (`assistente-pessoal:<versão>`) para rollback imediato.
#   5. Verificação de saúde em runtime (`/api/health`: status 200, versão e commit esperados).
#   6. Rollback automático para o commit e imagem anteriores caso o healthcheck falhe.
#
# Uso:
#   scripts/deploy-host.sh [opções]
#
# Opções:
#   --check               Apenas verifica se há nova versão estável disponível (não altera nada).
#   --tag vX.Y.Z          Implanta uma tag estável específica em vez da mais recente.
#   --force               Força rebuild/redeploy mesmo já estando na versão mais recente.
#   --no-cache            Passa `--no-cache` ao `docker compose build`.
#   --skip-verify         Pula a verificação pré-cutover (`verificar-imagem-release.sh`).
#   --compose FILE        Arquivo Docker Compose (padrão: `docker-compose.yml`).
#   --remote NAME         Remote Git (padrão: `origin`).
#   --backup-dir DIR      Diretório de destino dos backups (padrão: `$DATA_DIR/backups`).
#   --health-timeout SEC  Tempo máximo em segundos aguardando `/api/health` (padrão: `90`).
#   -h, --help            Exibe esta ajuda.
#
# Variáveis de ambiente opcionais:
#   JARVIS_DATA_DIR       Diretório de dados montado no container (padrão: `<repo>/data`).
#   DEPLOY_BACKUP_DIR     Sobrescreve o diretório de backups (ex.: `/opt/laytech-ai/backups`).
#   DEPLOY_LOCK_FILE      Caminho do lockfile (padrão: `/tmp/jarvis-deploy-host.lock`).
#   DEPLOY_SERVICE        Nome do serviço no Compose (padrão: `assistente`).
#   DEPLOY_CONTAINER      Nome do container (padrão: `assistente-pessoal`).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

# ---------- Defaults ----------
REMOTE="origin"
COMPOSE_FILE="docker-compose.yml"
SERVICE_NAME="${DEPLOY_SERVICE:-assistente}"
CONTAINER_NAME="${DEPLOY_CONTAINER:-assistente-pessoal}"
DATA_DIR="${JARVIS_DATA_DIR:-$ROOT/data}"
BACKUP_DIR="${DEPLOY_BACKUP_DIR:-}"
LOCK_FILE="${DEPLOY_LOCK_FILE:-/tmp/jarvis-deploy-host.lock}"
HEALTH_TIMEOUT=90
CHECK_ONLY=0
FORCE=0
NO_CACHE=0
SKIP_VERIFY=0
EXPLICIT_TAG=""

log()  { printf '[deploy-host %s] %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }
warn() { printf '[deploy-host %s] AVISO: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; }
die()  { printf '[deploy-host %s] ERRO: %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2; exit 1; }

usage() {
  sed -n '2,36p' "$0" | sed 's/^# \{0,1\}//'
}

# ---------- Parse args ----------
while [ $# -gt 0 ]; do
  case "$1" in
    --check)          CHECK_ONLY=1 ;;
    --force)          FORCE=1 ;;
    --no-cache)       NO_CACHE=1 ;;
    --skip-verify)    SKIP_VERIFY=1 ;;
    --tag)            [ $# -ge 2 ] || die "--tag requer um argumento (ex.: v1.15.0)"; EXPLICIT_TAG="$2"; shift ;;
    --compose)        [ $# -ge 2 ] || die "--compose requer um arquivo"; COMPOSE_FILE="$2"; shift ;;
    --remote)         [ $# -ge 2 ] || die "--remote requer um nome"; REMOTE="$2"; shift ;;
    --backup-dir)     [ $# -ge 2 ] || die "--backup-dir requer um diretório"; BACKUP_DIR="$2"; shift ;;
    --health-timeout) [ $# -ge 2 ] || die "--health-timeout requer segundos"; HEALTH_TIMEOUT="$2"; shift ;;
    -h|--help)        usage; exit 0 ;;
    *)                die "opção desconhecida: $1 (use --help)" ;;
  esac
  shift
done

if [ -z "$BACKUP_DIR" ]; then
  BACKUP_DIR="$DATA_DIR/backups"
fi

# ---------- Pré-requisitos ----------
command -v git >/dev/null 2>&1 || die "git não encontrado no PATH."
if [ "$CHECK_ONLY" = "0" ]; then
  command -v docker >/dev/null 2>&1 || die "docker não encontrado no PATH."
  docker compose version >/dev/null 2>&1 || die "plugin 'docker compose' não disponível."
  [ -f "$COMPOSE_FILE" ] || die "arquivo compose não encontrado: $COMPOSE_FILE"
fi

# ---------- Lock de concorrência ----------
if command -v flock >/dev/null 2>&1 && [ "$CHECK_ONLY" = "0" ]; then
  exec 9>"$LOCK_FILE"
  flock -n 9 || die "outro deploy já está em execução (lock: $LOCK_FILE)."
fi

# ---------- Helpers ----------
is_stable_semver_tag() {
  printf '%s\n' "$1" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$'
}

extract_schema_version() {
  local mig="$ROOT/server/migrations.js"
  [ -f "$mig" ] || die "arquivo não encontrado: $mig"
  local ver
  ver="$(grep -Eo 'version:[[:space:]]*[0-9]+' "$mig" | awk -F: '{print $2}' | tr -d ' ' | sort -n | tail -1)"
  [ -n "$ver" ] || die "não foi possível extrair SCHEMA_VERSION de $mig"
  printf '%s' "$ver"
}

extract_pkg_version() {
  local pkg="$ROOT/package.json"
  [ -f "$pkg" ] || die "arquivo não encontrado: $pkg"
  sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$pkg" | head -1
}

container_running_version() {
  if ! command -v docker >/dev/null 2>&1; then
    return 0
  fi
  if ! docker inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
    return 0
  fi
  docker inspect "$CONTAINER_NAME" --format '{{index .Config.Labels "org.opencontainers.image.version"}}' 2>/dev/null || true
}

container_running_image_tag() {
  if ! command -v docker >/dev/null 2>&1; then
    return 0
  fi
  if ! docker inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
    return 0
  fi
  local img
  img="$(docker inspect "$CONTAINER_NAME" --format '{{.Config.Image}}' 2>/dev/null || true)"
  case "$img" in
    *:*) printf '%s' "${img##*:}" ;;
    *)   printf '' ;;
  esac
}

# ---------- 1) Buscar tags estáveis do repositório remoto ----------
log "Consultando tags estáveis em '$REMOTE'..."
git fetch --tags --prune "$REMOTE" >/dev/null 2>&1 || git fetch --tags "$REMOTE"

if [ -n "$EXPLICIT_TAG" ]; then
  is_stable_semver_tag "$EXPLICIT_TAG" || die "tag '$EXPLICIT_TAG' não é uma versão estável SemVer (esperado vX.Y.Z)."
  git rev-parse -q --verify "refs/tags/$EXPLICIT_TAG" >/dev/null || die "tag '$EXPLICIT_TAG' não encontrada no repositório."
  TARGET_TAG="$EXPLICIT_TAG"
else
  # Maior tag SemVer estável (ignora pre-releases como -rc.1, -beta.1 e tags archive/*)
  TARGET_TAG="$(git tag -l 'v[0-9]*.[0-9]*.[0-9]*' --sort=-v:refname | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | head -1 || true)"
  [ -n "$TARGET_TAG" ] || die "nenhuma tag estável (vX.Y.Z) encontrada no repositório."
fi

TARGET_SHA="$(git rev-parse "${TARGET_TAG}^{commit}")"
TARGET_VER="${TARGET_TAG#v}"

PREV_SHA="$(git rev-parse HEAD)"
PREV_REF="$(git symbolic-ref --quiet --short HEAD 2>/dev/null || git describe --tags --exact-match "$PREV_SHA" 2>/dev/null || echo "$PREV_SHA")"
RUNNING_VER="$(container_running_version)"
PREV_IMAGE_TAG="$(container_running_image_tag)"

log "Atual: ref=${PREV_REF} sha=${PREV_SHA:0:7}${RUNNING_VER:+ container=${RUNNING_VER}}"
log "Alvo estável: tag=${TARGET_TAG} sha=${TARGET_SHA:0:7}"

# ---------- 2) Verificar se já está atualizado ----------
UP_TO_DATE=0
if [ "$PREV_SHA" = "$TARGET_SHA" ]; then
  if [ -z "$RUNNING_VER" ] || [ "$RUNNING_VER" = "$TARGET_VER" ]; then
    UP_TO_DATE=1
  fi
fi

if [ "$CHECK_ONLY" = "1" ]; then
  if [ "$UP_TO_DATE" = "1" ]; then
    log "Nenhuma atualização pendente (já está na versão estável mais recente: ${TARGET_TAG})."
  else
    log "Atualização estável disponível: ${PREV_REF} (${PREV_SHA:0:7}) -> ${TARGET_TAG} (${TARGET_SHA:0:7})."
  fi
  exit 0
fi

if [ "$UP_TO_DATE" = "1" ] && [ "$FORCE" = "0" ]; then
  log "Sistema já está na versão estável mais recente (${TARGET_TAG}). Use --force para reconstruir mesmo assim."
  exit 0
fi

# ---------- 3) Garantir working tree limpa ----------
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  die "há alterações locais não commitadas no repositório. Faça commit/stash antes do deploy."
fi

# ---------- 4) Backup verificado dos dados ----------
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILE=""
if [ -d "$DATA_DIR" ]; then
  mkdir -p "$BACKUP_DIR"
  BACKUP_FILE="$BACKUP_DIR/pre-${TARGET_TAG}-${STAMP}.tar.gz"
  log "Criando backup verificado de $DATA_DIR -> $BACKUP_FILE"
  tar -C "$(dirname "$DATA_DIR")" --exclude="backups" -czf "$BACKUP_FILE" "$(basename "$DATA_DIR")"
  tar -tf "$BACKUP_FILE" >/dev/null || die "falha na verificação de integridade do backup $BACKUP_FILE"
  log "Backup verificado com sucesso ($(du -h "$BACKUP_FILE" | cut -f1))."
else
  warn "Diretório de dados '$DATA_DIR' não encontrado — backup pulado."
fi

# ---------- 5) Checkout da tag estável ----------
log "Fazendo checkout da tag estável ${TARGET_TAG} (${TARGET_SHA:0:7})..."
git checkout --detach "$TARGET_TAG" >/dev/null

PKG_VER="$(extract_pkg_version)"
if [ -n "$PKG_VER" ] && [ "$PKG_VER" != "$TARGET_VER" ]; then
  warn "package.json declara versão '$PKG_VER', enquanto a tag é '$TARGET_TAG' — usando BUILD_VERSION='$TARGET_VER'."
fi

SCHEMA_VER="$(extract_schema_version)"
BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

export IMAGE_TAG="$TARGET_VER"
export BUILD_VERSION="$TARGET_VER"
export BUILD_COMMIT="$TARGET_SHA"
export BUILD_COMMIT_STATUS="Registrado"
export SCHEMA_VERSION="$SCHEMA_VER"
export BUILD_TIME="$BUILD_TIME"
export RELEASE_BUILD="1"

# ---------- 6) Build da imagem com identidade estrita ----------
log "Construindo imagem assistente-pessoal:${IMAGE_TAG} (schema=${SCHEMA_VERSION}, commit=${BUILD_COMMIT:0:7})..."
BUILD_ARGS=(compose -f "$COMPOSE_FILE" build)
if [ "$NO_CACHE" = "1" ]; then
  BUILD_ARGS+=(--no-cache)
fi
BUILD_ARGS+=("$SERVICE_NAME")

if ! docker "${BUILD_ARGS[@]}"; then
  warn "Build falhou — revertendo checkout para ${PREV_REF} (${PREV_SHA:0:7})."
  git checkout --detach "$PREV_SHA" >/dev/null 2>&1 || true
  die "falha no build da imagem assistente-pessoal:${IMAGE_TAG}."
fi

# ---------- 7) Verificação pré-cutover da imagem (opcional) ----------
if [ "$SKIP_VERIFY" = "0" ] && [ -x "$ROOT/scripts/verificar-imagem-release.sh" ]; then
  if command -v node >/dev/null 2>&1; then
    log "Executando verificação de release da imagem assistente-pessoal:${IMAGE_TAG}..."
    if ! "$ROOT/scripts/verificar-imagem-release.sh" "assistente-pessoal:${IMAGE_TAG}" "$BUILD_COMMIT" "$BUILD_VERSION"; then
      warn "Verificação de imagem reprovada — revertendo checkout para ${PREV_REF} (${PREV_SHA:0:7})."
      git checkout --detach "$PREV_SHA" >/dev/null 2>&1 || true
      die "imagem assistente-pessoal:${IMAGE_TAG} reprovada em verificar-imagem-release.sh."
    fi
  else
    warn "Node.js não instalado no host — pulando verificar-imagem-release.sh (validação de saúde ocorrerá no container)."
  fi
fi

# ---------- 8) Cutover do container + healthcheck ----------
rollback() {
  warn "Iniciando rollback automático para ${PREV_REF} (${PREV_SHA:0:7})..."
  git checkout --detach "$PREV_SHA" >/dev/null 2>&1 || true
  if [ -n "$PREV_IMAGE_TAG" ]; then
    IMAGE_TAG="$PREV_IMAGE_TAG" docker compose -f "$COMPOSE_FILE" up -d --no-deps --no-build "$SERVICE_NAME" || true
    warn "Container restaurado com imagem anterior assistente-pessoal:${PREV_IMAGE_TAG}."
  fi
  if [ -n "$BACKUP_FILE" ]; then
    warn "Backup pré-deploy preservado em: $BACKUP_FILE"
  fi
}

log "Subindo serviço '$SERVICE_NAME' com imagem assistente-pessoal:${IMAGE_TAG}..."
if ! docker compose -f "$COMPOSE_FILE" up -d --no-deps --no-build "$SERVICE_NAME"; then
  rollback
  die "falha ao subir serviço '$SERVICE_NAME'."
fi

log "Aguardando /api/health responder com versão=${BUILD_VERSION} commit=${BUILD_COMMIT:0:7} (timeout ${HEALTH_TIMEOUT}s)..."
HEALTH_JS='const ip=process.env.JARVIS_BIND_IP||"127.0.0.1";const port=process.env.JARVIS_PORT||"7777";fetch("http://"+ip+":"+port+"/api/health").then(r=>r.ok?r.json():Promise.reject(r.status)).then(j=>{if(j.version===process.env.EXPECT_VER&&j.commit===process.env.EXPECT_SHA){console.log(JSON.stringify(j));process.exit(0);}console.error("mismatch",j.version,j.commit);process.exit(2);}).catch(e=>{console.error(e);process.exit(1);})'

DEADLINE=$(( $(date +%s) + HEALTH_TIMEOUT ))
HEALTH_OK=0
HEALTH_OUT=""
while [ "$(date +%s)" -lt "$DEADLINE" ]; do
  if HEALTH_OUT="$(docker exec -e "EXPECT_VER=$BUILD_VERSION" -e "EXPECT_SHA=$BUILD_COMMIT" "$CONTAINER_NAME" node -e "$HEALTH_JS" 2>/dev/null)"; then
    HEALTH_OK=1
    break
  fi
  sleep 2
done

if [ "$HEALTH_OK" != "1" ]; then
  warn "Container '$CONTAINER_NAME' não ficou saudável em ${HEALTH_TIMEOUT}s."
  docker logs --tail 40 "$CONTAINER_NAME" >&2 || true
  rollback
  die "deploy de ${TARGET_TAG} abortado com rollback automático."
fi

log "Deploy concluído com sucesso!"
log "  Tag:       ${TARGET_TAG}"
log "  Imagem:    assistente-pessoal:${IMAGE_TAG}"
log "  Commit:    ${BUILD_COMMIT}"
log "  Schema:    v${SCHEMA_VERSION}"
log "  Health:    ${HEALTH_OUT}"
if [ -n "$BACKUP_FILE" ]; then
  log "  Backup:    ${BACKUP_FILE}"
fi
if [ -n "$PREV_IMAGE_TAG" ] && [ "$PREV_IMAGE_TAG" != "$IMAGE_TAG" ]; then
  log "  Rollback:  git checkout ${PREV_REF} && IMAGE_TAG=${PREV_IMAGE_TAG} docker compose -f ${COMPOSE_FILE} up -d --no-deps --no-build ${SERVICE_NAME}"
fi
