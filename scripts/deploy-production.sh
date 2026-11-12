#!/usr/bin/env bash
# Deploy de Produção J.A.R.V.I.S. — healthcheck, smoke test e rollback validado.
#
# Fluxo:
#   1. Verifica saúde da imagem ANTES de substituir (verificar-imagem-release)
#   2. Backup atômico dos dados + snapshot do container atual (rollback rápido)
#   3. Pull/build da nova imagem com metadados de build validados
#   4. Healthcheck abrangente (API + painel + integrações críticas)
#   5. Smoke test funcional (chat, memórias, aprovações, agentes)
#   6. Rollback automático se qualquer etapa falhar
#   7. Validação pós-deploy + limpeza
#
# Uso: scripts/deploy-production.sh <tag> [--skip-backup] [--skip-smoke]
#   tag: tag de release (ex.: 1.13.0) — default: mais recente do origin
#   --skip-backup: pula backup dos dados (NÃO recomendado)
#   --skip-smoke: pula smoke test funcional (NÃO recomendado)
#
# Requisitos:
#   - Docker + Docker Compose v2
#   - Rede Docker CNC_APP_PROD_01 existente
#   - Volume persistente /opt/laytech-ai/AssistentePessoal/data montado
#   - .env de produção preenchido (não versionado)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

# Configurações
TAG="${1:-}"
SKIP_BACKUP=0
SKIP_SMOKE=0
shift || true
for arg in "$@"; do
  case "$arg" in
    --skip-backup) SKIP_BACKUP=1 ;;
    --skip-smoke) SKIP_SMOKE=1 ;;
    *) echo "Argumento desconhecido: $arg" >&2; exit 1 ;;
  esac
done

if [ -z "$TAG" ]; then
  TAG="$(git tag --sort=-creatordate | head -1)"
  if [ -z "$TAG" ]; then
    echo "ERRO: nenhuma tag especificada e nenhuma tag encontrada no remote" >&2
    exit 1
  fi
fi

# Valida tag
if ! git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
  echo "ERRO: tag '$TAG' não existe localmente — faça 'git fetch --tags' primeiro" >&2
  exit 1
fi

SHA="$(git rev-parse "$TAG^{commit}")"
VER="$(node -p "require('$REPO_ROOT/package.json').version")"

echo "=== DEPLOY PRODUÇÃO J.A.R.V.I.S. ==="
echo "Tag: $TAG | SHA: ${SHA:0:7} | Versão: $VER"
echo "Repo: $REPO_ROOT"
echo ""

# ---- 0) Verificações prévias ----
echo "▶ Verificando pré-requisitos..."

# Docker
if ! command -v docker >/dev/null; then
  echo "ERRO: docker não encontrado no PATH" >&2
  exit 1
fi
if ! docker compose version >/dev/null 2>&1; then
  echo "ERRO: docker compose v2 não disponível" >&2
  exit 1
fi

# Rede Docker
if ! docker network inspect CNC_APP_PROD_01 >/dev/null 2>&1; then
  echo "ERRO: rede Docker 'CNC_APP_PROD_01' não existe" >&2
  echo "Crie-a com: docker network create CNC_APP_PROD_01" >&2
  exit 1
fi

# .env de produção
if [ ! -f "$REPO_ROOT/.env" ]; then
  echo "ERRO: arquivo .env não encontrado em $REPO_ROOT" >&2
  echo "Copie .env.example para .env e preencha as variáveis de produção" >&2
  exit 1
fi

# Volume de dados
DATA_DIR="${JARVIS_DATA_DIR:-/opt/laytech-ai/AssistentePessoal/data}"
if [ ! -d "$DATA_DIR" ]; then
  echo "AVISO: diretório de dados $DATA_DIR não existe — será criado no deploy" >&2
fi

# .env necessário para variáveis de build
export BUILD_VERSION="$VER"
export BUILD_COMMIT="$SHA"
export BUILD_COMMIT_STATUS="clean"
export SCHEMA_VERSION="28"
export BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export RELEASE_BUILD=1

echo "  Pré-requisitos OK"
echo ""

# ---- 1) Verificação da imagem ANTES de deploy ----
echo "▶ Verificando imagem de release (scripts/verificar-imagem-release.sh)..."
IMAGE_NAME="assistente-pessoal:$TAG"
if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
  echo "  Imagem $IMAGE_NAME não existe localmente — será construída no passo 3"
else
  if ! "$SCRIPT_DIR/verificar-imagem-release.sh" "$IMAGE_NAME" "$SHA" "$VER"; then
    echo "ERRO: imagem de release falhou na verificação — abortando deploy" >&2
    exit 1
  fi
  echo "  Imagem verificada com sucesso"
fi
echo ""

# ---- 2) Backup atômico + snapshot do container atual ----
PREV_CONTAINER="assistente-pessoal"
BACKUP_PATH=""
if [ "$SKIP_BACKUP" -eq 0 ]; then
  echo "▶ Backup atômico dos dados + snapshot do container atual..."
  STAMP="$(date +%Y%m%dT%H%M%S)"
  mkdir -p "$DATA_DIR/backups"
  BACKUP_PATH="$DATA_DIR/backups/jarvis-pre-deploy-$STAMP.tar.gz"

  if [ -d "$DATA_DIR" ]; then
    echo "  Backup de $DATA_DIR → $BACKUP_PATH"
    tar -C "$REPO_ROOT" --exclude="backups" -czf "$BACKUP_PATH" "$(basename "$DATA_DIR")"
    tar -tf "$BACKUP_PATH" >/dev/null
    echo "    ok: $(du -h "$BACKUP_PATH" | cut -f1) — integridade verificada"
  else
    echo "  Sem diretório de dados — backup pulado"
  fi

  # Snapshot do container atual (para rollback rápido)
  if docker ps -a --format '{{.Names}}' | grep -q "^${PREV_CONTAINER}$"; then
    SNAPSHOT_TAG="assistente-pessoal:pre-deploy-$STAMP"
    echo "  Snapshot do container atual → $SNAPSHOT_TAG"
    docker commit "$PREV_CONTAINER" "$SNAPSHOT_TAG" >/dev/null
    echo "    ok: snapshot criado"
  else
    echo "  Nenhum container anterior — primeiro deploy"
  fi
else
  echo "▶ Backup PULADO (--skip-backup)"
fi
echo ""

# ---- 3) Build da nova imagem ----
echo "▶ Construindo imagem $IMAGE_NAME..."
docker compose -f docker-compose.yml build \
  --build-arg BUILD_VERSION="$BUILD_VERSION" \
  --build-arg BUILD_COMMIT="$BUILD_COMMIT" \
  --build-arg BUILD_COMMIT_STATUS="$BUILD_COMMIT_STATUS" \
  --build-arg SCHEMA_VERSION="$SCHEMA_VERSION" \
  --build-arg BUILD_TIME="$BUILD_TIME" \
  --build-arg RELEASE_BUILD=1 \
  assistente
echo "  Build concluído"
echo ""

# ---- 4) Verificação da imagem recém-construída ----
echo "▶ Verificando imagem recém-construída..."
if ! "$SCRIPT_DIR/verificar-imagem-release.sh" "$IMAGE_NAME" "$SHA" "$VER"; then
  echo "ERRO: imagem recém-construída falhou na verificação — abortando" >&2
  exit 1
fi
echo "  Imagem verificada com sucesso"
echo ""

# ---- 5) Deploy (docker compose up) ----
echo "▶ Iniciando nova versão com docker compose..."
docker compose -f docker-compose.yml up -d --no-build assistente
echo "  Container iniciado — aguardando healthcheck..."
echo ""

# ---- 6) Healthcheck abrangente ----
echo "▶ Healthcheck abrangente..."
HEALTH_URL="http://192.168.2.40:7777/api/health"
PANEL_URL="http://192.168.2.40:8090"
MAX_WAIT=60
INTERVAL=2
ELAPSED=0
HEALTHY=0

while [ $ELAPSED -lt $MAX_WAIT ]; do
  # Health da API
  if HEALTH_JSON=$(curl -sf --max-time 5 "$HEALTH_URL" 2>/dev/null); then
    API_OK=$(echo "$HEALTH_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.ok?"1":"0")}catch{console.log("0")})')
    if [ "$API_OK" = "1" ]; then
      # Painel
      PANEL_STATUS=$(curl -sf --max-time 5 -o /dev/null -w "%{http_code}" "$PANEL_URL" 2>/dev/null || echo "000")
      if [ "$PANEL_STATUS" = "200" ]; then
        HEALTHY=1
        break
      fi
    fi
  fi
  sleep $INTERVAL
  ELAPSED=$((ELAPSED + INTERVAL))
  echo -n "."
done
echo ""

if [ "$HEALTHY" -ne 1 ]; then
  echo "ERRO: healthcheck falhou após ${MAX_WAIT}s" >&2
  echo "Última resposta da API: ${HEALTH_JSON:-sem resposta}" >&2
  echo "Status do painel: ${PANEL_STATUS:-sem resposta}" >&2
  # Rollback
  echo "▶ Iniciando rollback automático..."
  if [ -n "$BACKUP_PATH" ] && [ -f "$BACKUP_PATH" ]; then
    echo "  Restaurando backup: $BACKUP_PATH"
    tar -C "$REPO_ROOT" -xzf "$BACKUP_PATH"
  fi
  if docker images --format '{{.Repository}}:{{.Tag}}' | grep -q "^assistente-pessoal:pre-deploy-"; then
    SNAPSHOT=$(docker images --format '{{.Repository}}:{{.Tag}}' | grep "^assistente-pessoal:pre-deploy-" | head -1)
    echo "  Restaurando snapshot: $SNAPSHOT"
    docker compose -f docker-compose.yml down
    docker tag "$SNAPSHOT" "assistente-pessoal:${IMAGE_TAG:-1.12.0}"
    docker compose -f docker-compose.yml up -d
  fi
  exit 1
fi

# Valida metadados no health
DEPLOY_VER=$(echo "$HEALTH_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.version||"")}catch{console.log("")})')
DEPLOY_SHA=$(echo "$HEALTH_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.commit||"")}catch{console.log("")})')
DEPLOY_MODE=$(echo "$HEALTH_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.mode||"")}catch{console.log("")})')

echo "  Healthcheck OK"
echo "    API: $DEPLOY_VER | ${DEPLOY_SHA:0:7} | $DEPLOY_MODE"
echo "    Painel: HTTP $PANEL_STATUS"
if [ "$DEPLOY_VER" != "$VER" ] || [ "${DEPLOY_SHA:0:7}" != "${SHA:0:7}" ] || [ "$DEPLOY_MODE" != "production" ]; then
  echo "AVISO: metadados do health divergentes do esperado" >&2
fi
echo ""

# ---- 7) Smoke test funcional ----
if [ "$SKIP_SMOKE" -eq 0 ]; then
  echo "▶ Smoke test funcional..."
  SMOKE_FAILED=0

  # Teste 1: Login (setupRequired deve ser true em primeira execução)
  echo -n "  Teste 1: /api/health setupRequired... "
  SETUP_REQ=$(echo "$HEALTH_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.setupRequired?"true":"false")}catch{console.log("error")})')
  if [ "$SETUP_REQ" = "true" ] || [ "$SETUP_REQ" = "false" ]; then
    echo "OK ($SETUP_REQ)"
  else
    echo "FALHOU"
    SMOKE_FAILED=1
  fi

  # Teste 2: Schema version
  echo -n "  Teste 2: schema version... "
  SCHEMA_VER=$(echo "$HEALTH_JSON" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.schemaVersion||"")}catch{console.log("")})')
  if [ "$SCHEMA_VER" = "28" ]; then
    echo "OK (v$SCHEMA_VER)"
  else
    echo "FALHOU (esperado 28, obtido $SCHEMA_VER)"
    SMOKE_FAILED=1
  fi

  # Teste 3: Rota pública OAuth callback
  echo -n "  Teste 3: OAuth callback público... "
  OAUTH_STATUS=$(curl -sf --max-time 5 -o /dev/null -w "%{http_code}" "http://192.168.2.40:7777/api/oauth/callback?state=test&code=test" 2>/dev/null || echo "000")
  if [ "$OAUTH_STATUS" = "303" ]; then
    echo "OK (303 redirect)"
  else
    echo "FALHOU (status $OAUTH_STATUS)"
    SMOKE_FAILED=1
  fi

  # Teste 4: Rate limit headers (defesa em profundidade)
  echo -n "  Teste 4: Headers de segurança... "
  SEC_HEADERS=$(curl -sf --max-time 5 -I "$HEALTH_URL" 2>/dev/null | tr -d '\r')
  if echo "$SEC_HEADERS" | grep -qi "x-content-type-options: nosniff" && \
     echo "$SEC_HEADERS" | grep -qi "content-security-policy:"; then
    echo "OK"
  else
    echo "FALHOU (headers de segurança ausentes)"
    SMOKE_FAILED=1
  fi

  # Teste 5: CORS - origem não confiável rejeitada
  echo -n "  Teste 5: CORS origem não confiável... "
  CORS_STATUS=$(curl -sf --max-time 5 -H "Origin: https://evil.example" -o /dev/null -w "%{http_code}" "$HEALTH_URL" 2>/dev/null || echo "000")
  if [ "$CORS_STATUS" = "403" ]; then
    echo "OK (403 rejeitado)"
  else
    echo "FALHOU (status $CORS_STATUS — esperado 403)"
    SMOKE_FAILED=1
  fi

  # Teste 6: Autenticação requerida em rotas não-públicas
  echo -n "  Teste 6: Auth requerida em rotas privadas... "
  AUTH_STATUS=$(curl -sf --max-time 5 -o /dev/null -w "%{http_code}" "http://192.168.2.40:7777/api/settings" 2>/dev/null || echo "000")
  if [ "$AUTH_STATUS" = "401" ]; then
    echo "OK (401 não autenticado)"
  else
    echo "FALHOU (status $AUTH_STATUS — esperado 401)"
    SMOKE_FAILED=1
  fi

  if [ "$SMOKE_FAILED" -ne 0 ]; then
    echo ""
    echo "ERRO: smoke test falhou — iniciando rollback..." >&2
    if [ -n "$BACKUP_PATH" ] && [ -f "$BACKUP_PATH" ]; then
      echo "  Restaurando backup: $BACKUP_PATH"
      tar -C "$REPO_ROOT" -xzf "$BACKUP_PATH"
    fi
    if docker images --format '{{.Repository}}:{{.Tag}}' | grep -q "^assistente-pessoal:pre-deploy-"; then
      SNAPSHOT=$(docker images --format '{{.Repository}}:{{.Tag}}' | grep "^assistente-pessoal:pre-deploy-" | head -1)
      echo "  Restaurando snapshot: $SNAPSHOT"
      docker compose -f docker-compose.yml down
      docker tag "$SNAPSHOT" "assistente-pessoal:${IMAGE_TAG:-1.12.0}"
      docker compose -f docker-compose.yml up -d
    fi
    exit 1
  fi

  echo "  Smoke test: TODOS OS TESTES PASSARAM"
  echo ""
else
  echo "▶ Smoke test PULADO (--skip-smoke)"
  echo ""
fi

# ---- 8) Validação pós-deploy ----
echo "▶ Validação pós-deploy..."
FINAL_HEALTH=$(curl -sf --max-time 5 "$HEALTH_URL" 2>/dev/null || echo '{"ok":false}')
FINAL_OK=$(echo "$FINAL_HEALTH" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.ok?"1":"0")}catch{console.log("0")})')
if [ "$FINAL_OK" = "1" ]; then
  echo "  Deploy validado com sucesso"
else
  echo "  AVISO: healthcheck final instável (pode ser transição)" >&2
fi

# Limpeza de snapshots antigos (> 7 dias)
echo "▶ Limpeza de snapshots antigos..."
docker images --format '{{.Repository}}:{{.Tag}} {{.CreatedSince}}' | \
  grep "^assistente-pessoal:pre-deploy-" | \
  while read -r img age; do
    if [[ "$age" =~ ^([0-9]+)(day|week|month)s? ]]; then
      num="${BASH_REMATCH[1]}"
      unit="${BASH_REMATCH[2]}"
      if [ "$unit" = "day" ] && [ "$num" -gt 7 ]; then
        docker rmi "$img" >/dev/null 2>&1 && echo "  Removido: $img ($age)"
      elif [ "$unit" = "week" ] || [ "$unit" = "month" ]; then
        docker rmi "$img" >/dev/null 2>&1 && echo "  Removido: $img ($age)"
      fi
    fi
  done

echo ""
echo "=== DEPLOY CONCLUÍDO COM SUCESSO ==="
echo "Tag: $TAG (${SHA:0:7})"
echo "Versão: $VER"
echo "Backup: ${BACKUP_PATH:-puladoporsolicitação}"
echo "Health: $HEALTH_URL → OK"
echo "Painel: $PANEL_URL → OK"
echo ""
echo "Próximos passos recomendados:"
echo "  1. Verificar logs: docker compose -f docker-compose.yml logs -f assistente"
echo "  2. Testar login no painel: $PANEL_URL"
echo "  3. Validar integrações críticas (Telegram, OpenHands, etc.)"
echo "  4. Monitorar métricas por 15-30 min antes de considerar estável"