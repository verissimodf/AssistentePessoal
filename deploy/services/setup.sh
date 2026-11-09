#!/usr/bin/env bash
# Prepara as stacks externas isoladas (Chatwoot/Cal.diy/AppFlowy) SEM segredos no Git.
# Gera arquivos .env locais com modo 600 e clona o Cal.diy no commit/ref escolhido.
#
# Uso: ./deploy/services/setup.sh [caldiy|appflowy|all]
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
umask 077

rand() { openssl rand -hex "${1:-32}"; }

write_if_missing() {
  local file="$1"
  if [[ -e "$file" ]]; then
    echo "mantido: $file"
    return 0
  fi
  cat >"$file"
  chmod 600 "$file"
  echo "criado: $file (modo 600)"
}

setup_caldiy() {
  local dir="$ROOT/cal.diy"
  local ref="${CALDIY_REF:-main}"
  if [[ ! -d "$dir/.git" ]]; then
    echo "clonando cal.diy@$ref…"
    git clone --depth 1 --branch "$ref" https://github.com/calcom/cal.diy.git "$dir"
    git -C "$dir" rev-parse HEAD >"$dir/.commit"
  else
    echo "cal.diy já presente: $(git -C "$dir" rev-parse --short HEAD 2>/dev/null || echo desconhecido)"
  fi
  write_if_missing "$ROOT/.env.services" <<EOF
# Segredos locais das stacks externas (NUNCA commitar; modo 600).
CHATWOOT_POSTGRES_PASSWORD=$(rand 24)
CHATWOOT_SECRET_KEY_BASE=$(rand 64)
CHATWOOT_PORT=3100
CHATWOOT_FRONTEND_URL=http://127.0.0.1:3100
CALDIY_POSTGRES_PASSWORD=$(rand 24)
CALDIY_NEXTAUTH_SECRET=$(rand 32)
CALDIY_ENCRYPTION_KEY=$(rand 24)
CALDIY_PORT=3200
CALDIY_WEBAPP_URL=http://127.0.0.1:3200
EOF
}

setup_appflowy() {
  local dir="$ROOT/appflowy"
  mkdir -p "$dir/nginx"
  write_if_missing "$dir/.env" <<EOF
POSTGRES_USER=postgres
POSTGRES_DB=appflowy
POSTGRES_PASSWORD=$(rand 24)
APPFLOWY_PORT=3300
APPFLOWY_BASE_URL=http://127.0.0.1:3300
APPFLOWY_S3_ACCESS_KEY=appflowy$(rand 6)
APPFLOWY_S3_SECRET_KEY=$(rand 32)
APPFLOWY_S3_BUCKET=appflowy
APPFLOWY_S3_REGION=us-east-1
GOTRUE_JWT_SECRET=$(rand 48)
GOTRUE_JWT_EXP=7200
GOTRUE_ADMIN_EMAIL=admin@jarvis.local
GOTRUE_ADMIN_PASSWORD=$(rand 18)
GOTRUE_DISABLE_SIGNUP=false
APPFLOWY_CLOUD_VERSION=latest
APPFLOWY_WEB_VERSION=latest
APPFLOWY_WORKER_VERSION=latest
APPFLOWY_SEARCH_VERSION=latest
APPFLOWY_ADMIN_FRONTEND_VERSION=latest
GOTRUE_VERSION=latest
EOF
}

case "${1:-all}" in
  caldiy) setup_caldiy ;;
  appflowy) setup_appflowy ;;
  all)
    setup_caldiy
    setup_appflowy
    ;;
  *)
    echo "uso: $0 [caldiy|appflowy|all]" >&2
    exit 2
    ;;
esac

echo
echo "Próximos passos:"
echo "  Chatwoot: docker compose -f $ROOT/chatwoot.compose.yml --env-file $ROOT/.env.services up -d"
echo "  Cal.diy:  docker compose -f $ROOT/caldiy.compose.yml --env-file $ROOT/.env.services up -d --build"
echo "  AppFlowy: docker compose -f $ROOT/appflowy.compose.yml --env-file $ROOT/appflowy/.env up -d"
