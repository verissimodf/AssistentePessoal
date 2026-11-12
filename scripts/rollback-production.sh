#!/usr/bin/env bash
# Rollback Manual de Produção J.A.R.V.I.S. — restaura versão anterior validada.
#
# Uso: scripts/rollback-production.sh [--backup <caminho>] [--snapshot <tag>]
#   --backup: caminho do arquivo .tar.gz de backup (ex.: data/backups/jarvis-pre-deploy-20241112T100000.tar.gz)
#   --snapshot: tag da imagem snapshot (ex.: assistente-pessoal:pre-deploy-20241112T100000)
#   Se nenhum for fornecido, lista opções disponíveis e pede confirmação.
#
# O script NUNCA inicia o serviço automaticamente — apenas restaura código/dados/imagem.
# A retomada é responsabilidade do operador (docker compose up -d / systemctl start).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

BACKUP_FILE=""
SNAPSHOT_TAG=""
LIST_ONLY=0

for arg in "$@"; do
  case "$arg" in
    --backup)
      BACKUP_FILE="${2:-}"; shift 2 ;;
    --snapshot)
      SNAPSHOT_TAG="${2:-}"; shift 2 ;;
    --list)
      LIST_ONLY=1; shift ;;
    -h|--help)
      echo "Uso: $0 [--backup <arquivo>] [--snapshot <tag>] [--list]"
      echo "  --backup: arquivo .tar.gz de backup dos dados"
      echo "  --snapshot: tag Docker da imagem snapshot (ex.: assistente-pessoal:pre-deploy-...)"
      echo "  --list: lista backups e snapshots disponíveis"
      exit 0 ;;
    *) echo "Argumento desconhecido: $arg" >&2; exit 1 ;;
  esac
done

# Lista backups disponíveis
echo "=== BACKUPS DISPONÍVEIS ==="
DATA_DIR="${JARVIS_DATA_DIR:-/opt/laytech-ai/AssistentePessoal/data}"
if [ -d "$DATA_DIR/backups" ]; then
  ls -lh "$DATA_DIR/backups"/jarvis-pre-*.tar.gz 2>/dev/null | awk '{print $9 "  (" $5 ")"}' || echo "  (nenhum)"
else
  echo "  Diretório de backups não existe: $DATA_DIR/backups"
fi

echo ""
echo "=== SNAPSHOTS DISPONÍVEIS ==="
docker images --format '{{.Repository}}:{{.Tag}}  {{.CreatedSince}}  {{.Size}}' | \
  grep "^assistente-pessoal:pre-deploy-" | head -10 || echo "  (nenhum)"

if [ "$LIST_ONLY" -eq 1 ]; then
  exit 0
fi

# Seleção interativa se não fornecido
if [ -z "$BACKUP_FILE" ] && [ -z "$SNAPSHOT_TAG" ]; then
  echo ""
  echo "Nenhum backup/snapshot especificado. Escolha:"
  echo "  1) Restaurar último backup de dados"
  echo "  2) Restaurar último snapshot de imagem"
  echo "  3) Ambos (recomendado para rollback completo)"
  echo "  4) Cancelar"
  read -rp "Opção [1-4]: " choice
  case "$choice" in
    1)
      BACKUP_FILE=$(ls -t "$DATA_DIR/backups"/jarvis-pre-*.tar.gz 2>/dev/null | head -1)
      ;;
    2)
      SNAPSHOT_TAG=$(docker images --format '{{.Repository}}:{{.Tag}}' | grep "^assistente-pessoal:pre-deploy-" | head -1)
      ;;
    3)
      BACKUP_FILE=$(ls -t "$DATA_DIR/backups"/jarvis-pre-*.tar.gz 2>/dev/null | head -1)
      SNAPSHOT_TAG=$(docker images --format '{{.Repository}}:{{.Tag}}' | grep "^assistente-pessoal:pre-deploy-" | head -1)
      ;;
    *) echo "Cancelado"; exit 0 ;;
  esac
fi

# Confirmação
echo ""
echo "=== ROLLBACK PLANEJADO ==="
[ -n "$BACKUP_FILE" ] && echo "  Backup de dados: $BACKUP_FILE"
[ -n "$SNAPSHOT_TAG" ] && echo "  Snapshot de imagem: $SNAPSHOT_TAG"

if [ -z "$BACKUP_FILE" ] && [ -z "$SNAPSHOT_TAG" ]; then
  echo "ERRO: nenhum backup ou snapshot selecionado" >&2
  exit 1
fi

read -rp "Confirmar rollback? [s/N]: " confirm
if [[ ! "$confirm" =~ ^[sS]$ ]]; then
  echo "Cancelado"
  exit 0
fi

# ---- 1) Para o serviço atual ----
echo ""
echo "▶ Parando serviço atual..."
if docker ps --format '{{.Names}}' | grep -q "^assistente-pessoal$"; then
  docker compose -f docker-compose.yml stop assistente
  echo "  Container parado"
else
  echo "  Nenhum container rodando"
fi

# ---- 2) Restaura backup de dados ----
if [ -n "$BACKUP_FILE" ] && [ -f "$BACKUP_FILE" ]; then
  echo ""
  echo "▶ Restaurando backup de dados: $BACKUP_FILE"
  tar -C "$REPO_ROOT" -xzf "$BACKUP_FILE"
  echo "  Dados restaurados"
else
  echo ""
  echo "▶ Backup de dados: PULADO (arquivo não encontrado ou não especificado)"
fi

# ---- 3) Restaura snapshot de imagem ----
if [ -n "$SNAPSHOT_TAG" ]; then
  if docker image inspect "$SNAPSHOT_TAG" >/dev/null 2>&1; then
    echo ""
    echo "▶ Restaurando snapshot de imagem: $SNAPSHOT_TAG"
    CURRENT_TAG="${IMAGE_TAG:-1.12.0}"
    docker tag "$SNAPSHOT_TAG" "assistente-pessoal:$CURRENT_TAG"
    echo "  Imagem restaurada como assistente-pessoal:$CURRENT_TAG"
  else
    echo ""
    echo "ERRO: snapshot $SNAPSHOT_TAG não encontrado" >&2
    exit 1
  fi
else
  echo ""
  echo "▶ Snapshot de imagem: PULADO (não especificado)"
fi

# ---- 4) Instruções de retomada ----
cat <<EOF

=== ROLLBACK CONCLUÍDO ===

O código/dados/imagem da versão anterior foram restaurados.

Para RETOMAR o serviço, execute UMA das opções:

  Docker Compose:
    docker compose -f docker-compose.yml up -d

  Systemd (se instalado como serviço):
    systemctl start assistente-pessoal

  Script local (desenvolvimento):
    scripts/jarvis.sh

Verifique a saúde após retomada:
  curl http://192.168.2.40:7777/api/health
  curl http://192.168.2.40:8090/

Logs:
  docker compose -f docker-compose.yml logs -f assistente
EOF