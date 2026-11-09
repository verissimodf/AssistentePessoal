#!/bin/sh
# Espera o modelo existir (volume pode ser montado depois) e sobe o servidor.
set -eu
MODEL="${STUDIO_MODEL_FILE:-/models/sd-turbo.safetensors}"
i=0
while [ ! -f "$MODEL" ]; do
  i=$((i + 1))
  if [ "$i" -gt 60 ]; then
    echo "modelo ausente: $MODEL" >&2
    exit 1
  fi
  sleep 2
done
exec /opt/sd/sd-server --listen-ip 0.0.0.0 --listen-port 7870 -m "$MODEL"
