#!/usr/bin/env bash
# Baixa e extrai o sd-server (build Vulkan) para deploy/studio-sd/runtime/.
# O diretório `runtime/` é ignorado pelo Git (binários grandes).
set -Eeuo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REL="${SD_RELEASE:-master-1068-fc350be}"
PATTERN="${SD_PATTERN:-sd-*-bin-Linux-Ubuntu-26.04-x86_64-vulkan.zip}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

if [[ -x "$DIR/runtime/sd-server" ]]; then
  echo "runtime/sd-server já existe; nada a fazer"
  exit 0
fi
gh release download "$REL" --repo leejet/stable-diffusion.cpp --pattern "$PATTERN" --dir "$TMP"
unzip -o "$TMP"/*.zip -d "$DIR/runtime" >/dev/null
chmod +x "$DIR/runtime/sd-server"
echo "pronto: $DIR/runtime/sd-server"
