#!/usr/bin/env bash
# Registra TODA atividade do daemon Docker (start/stop/die/create/exec) com timestamp.
# Motivo: em 2026-11-07 08:34:30 todos os containers foram parados via API e não havia
# registro de quando cada ação ocorreu. O auditd exige root; este logger roda como o
# usuário do grupo `docker` e cobre o "quando/o quê". A atribuição de "quem" (PID/UID do
# cliente do socket) continua exigindo auditd — ver docs/OPERACAO-CONTAINERS.md.
set -uo pipefail

LOG_DIR="${LOG_DIR:-/opt/laytech-ai/logs}"
LOG_FILE="$LOG_DIR/docker-events.log"
MAX_BYTES="${MAX_BYTES:-52428800}" # 50 MiB

mkdir -p "$LOG_DIR"

rotate() {
  if [ -f "$LOG_FILE" ]; then
    local size
    size=$(stat -c %s "$LOG_FILE" 2>/dev/null || echo 0)
    if [ "$size" -ge "$MAX_BYTES" ]; then
      mv -f "$LOG_FILE" "$LOG_FILE.1"
    fi
  fi
}

echo "=== docker-events-logger iniciado em $(date -Is) (pid $$) ===" >>"$LOG_FILE"

while true; do
  # Reconecta sozinho se o daemon reiniciar; --since evita perder o intervalo.
  docker events \
    --since "${SINCE:-10m}" \
    --format '{{.Time}} | {{.Type}} | {{.Action}} | {{.Actor.Attributes.name}} | {{if .Actor.Attributes.execID}}{{.Actor.Attributes.execID}}{{end}}' \
    >>"$LOG_FILE" 2>&1
  echo "=== $(date -Is) stream encerrado (daemon reiniciou ou erro); reconectando em 2s ===" >>"$LOG_FILE"
  rotate
  sleep 2
  SINCE=1s
done
