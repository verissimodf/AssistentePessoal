#!/usr/bin/env bash
# Restaura todos os stacks na ORDEM DE DEPENDÊNCIA correta.
#
# Contexto: em 2026-11-07 08:34:30 todos os containers foram parados via API do Docker.
# Como `restart: unless-stopped` não religa container parado manualmente, eles ficaram
# ~10h fora do ar (nginx incluído — e o nginx não sobe se um upstream não resolver o DNS).
#
# Uso:
#   ./restore-containers.sh            # sobe tudo na ordem
#   ./restore-containers.sh --status   # só mostra o estado atual
#
# Seguro para rodar de novo: `compose up -d` é idempotente.
set -uo pipefail

DOCKER_DIR="${DOCKER_DIR:-/opt/laytech-ai/docker}"
LOG="${LOG:-/opt/laytech-ai/logs/restore-containers.log}"
mkdir -p "$(dirname "$LOG")"

log() { echo "[$(date -Is)] $*" | tee -a "$LOG"; }

up() { # up <nome> <dir> <arquivo>
  local name="$1" dir="$2" file="$3"
  if [ ! -f "$dir/$file" ]; then
    log "SKIP $name (arquivo $dir/$file não existe)"
    return 0
  fi
  log "up $name"
  ( cd "$dir" && docker compose -f "$file" up -d ) >>"$LOG" 2>&1 \
    || log "AVISO: $name falhou — ver $LOG"
}

show_status() {
  echo
  docker ps --format 'table {{.Names}}\t{{.Status}}' | sort
  echo
  echo "Parados:"
  docker ps -a --filter status=exited --format 'table {{.Names}}\t{{.Status}}'
}

if [ "${1:-}" = "--status" ]; then
  show_status
  exit 0
fi

log "=== restauração iniciada ==="

# 1. Base de dados/busca do Odysseus — o nginx depende do upstream odysseus-odysseus-1.
up odysseus "$DOCKER_DIR/odysseus" docker-compose.yml

# 2. Infra de LLM/voz usada pelo J.A.R.V.I.S.
up ollama      "$DOCKER_DIR/ollama"        docker-compose.yml
up headroom    "$DOCKER_DIR/headroom"      docker-compose.yaml
up xtts        "$DOCKER_DIR/xtts-service"  docker-compose.yml

# 3. Serviços de aplicação.
up omniroute    "$DOCKER_DIR/omniroute"    docker-compose.yml
up openwebui    "$DOCKER_DIR/openwebui"    docker-compose.yml
up hermes       "$DOCKER_DIR/hermes"       docker-compose.yml
up openclaw     "$DOCKER_DIR/openclaw"     docker-compose.yml
up openhands    "$DOCKER_DIR/openhands"    docker-compose.yaml
up crawl4ai     "$DOCKER_DIR/crawl4ai"     docker-compose.yml
up stirling-pdf "$DOCKER_DIR/stirling-pdf" docker-compose.yml

# 4. O próprio assistente (não depende do nginx para subir).
up assistente-pessoal "/opt/laytech-ai/AssistentePessoal" docker-compose.yml

# 5. Nginx por último: ele resolve os upstreams por DNS no start, então tudo acima
#    precisa existir antes.
up nginx "$DOCKER_DIR/nginx" docker-compose.yml

log "=== restauração concluída ==="
show_status
