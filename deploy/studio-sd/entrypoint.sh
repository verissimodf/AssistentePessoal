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

set -- --listen-ip 0.0.0.0 --listen-port 7870 -m "$MODEL"
if [ -n "${STUDIO_WEIGHT_TYPE:-}" ]; then
  set -- "$@" --type "$STUDIO_WEIGHT_TYPE"
fi
if [ -n "${STUDIO_MAX_VRAM:-}" ]; then
  set -- "$@" --max-vram "$STUDIO_MAX_VRAM"
fi

# STUDIO_EXTRA_ARGS é intencionalmente dividido por espaços (ex.: "--vae-tiling --eager-load").
# shellcheck disable=SC2086
exec /opt/sd/sd-server "$@" ${STUDIO_EXTRA_ARGS:---vae-tiling --eager-load}
