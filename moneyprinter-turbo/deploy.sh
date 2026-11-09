#!/usr/bin/env bash
# MoneyPrinterTurbo Deployment Script for JARVIS Integration
# Uso: ./deploy.sh [start|stop|restart|logs|status|update]

set -euo pipefail

# Configurações
# Resolve o compose relativo ao script (o script pode ser chamado de qualquer cwd)
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
COMPOSE_FILE="$SCRIPT_DIR/docker-compose.moneyprinter.yml"
PROJECT_NAME="moneyprinter-jarvis"
DATA_DIR="/opt/laytech-ai/MoneyPrinterTurbo/data"
CONFIG_FILE="/opt/laytech-ai/MoneyPrinterTurbo/config.toml"
ENV_FILE="/opt/laytech-ai/AssistentePessoal/.env"

# Cores para output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

log_info() { echo -e "${BLUE}[INFO]${NC} $*"; }
log_success() { echo -e "${GREEN}[OK]${NC} $*"; }
log_warn() { echo -e "${YELLOW}[WARN]${NC} $*"; }
log_error() { echo -e "${RED}[ERROR]${NC} $*"; }

check_docker() {
    if ! command -v docker &> /dev/null; then
        log_error "Docker não encontrado. Instale o Docker primeiro."
        exit 1
    fi
    if ! command -v docker compose &> /dev/null; then
        log_error "Docker Compose não encontrado. Instale o Docker Compose primeiro."
        exit 1
    fi
    log_success "Docker e Docker Compose disponíveis"
}

check_network() {
    if ! docker network ls --format '{{.Name}}' | grep -q "^CNC_APP_PROD_01$"; then
        log_warn "Rede CNC_APP_PROD_01 não existe. Criando..."
        docker network create CNC_APP_PROD_01 || {
            log_error "Falha ao criar rede CNC_APP_PROD_01"
            exit 1
        }
        log_success "Rede CNC_APP_PROD_01 criada"
    else
        log_success "Rede CNC_APP_PROD_01 existe"
    fi
}

check_data_dir() {
    if [[ ! -d "$DATA_DIR" ]]; then
        log_info "Criando diretório de dados: $DATA_DIR"
        mkdir -p "$DATA_DIR"/{storage,models,temp}
        chmod 755 "$DATA_DIR"
        log_success "Diretório de dados criado"
    else
        log_success "Diretório de dados existe"
    fi
}

check_config() {
    if [[ ! -f "$CONFIG_FILE" ]]; then
        log_warn "config.toml não encontrado. Copiando template..."
        cp /opt/laytech-ai/AssistentePessoal/moneyprinter-turbo/config.example.toml "$CONFIG_FILE"
        log_info "Configure $CONFIG_FILE com suas API keys antes de iniciar"
        return 1
    fi
    log_success "config.toml encontrado"
    return 0
}

check_env() {
    if [[ ! -f "$ENV_FILE" ]]; then
        log_warn ".env não encontrado em $ENV_FILE"
        return 1
    fi
    log_success ".env encontrado"
    return 0
}

check_ffmpeg() {
    if ! command -v ffmpeg &> /dev/null; then
        log_warn "FFmpeg não encontrado no host. O container tentará usar o binário montado."
        return 1
    fi
    log_success "FFmpeg disponível no host: $(ffmpeg -version | head -1)"
    return 0
}

start() {
    log_info "Iniciando MoneyPrinterTurbo..."
    check_docker
    check_network
    check_data_dir
    check_config || true
    check_env || true
    check_ffmpeg || true

    log_info "Subindo containers..."
    docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" up -d

    log_info "Aguardando API responder em /ping (até 120s)..."
    # A API do MPT 1.3.10 leva ~20-25s só para importar; não usar sleep fixo.
    local ready=0
    for _ in $(seq 1 60); do
        if curl -sf -m 3 http://localhost:8081/ping 2>/dev/null | grep -q "pong"; then
            ready=1
            break
        fi
        sleep 2
    done

    if [[ "$ready" == "1" ]]; then
        log_success "MoneyPrinterTurbo iniciado com sucesso!"
        echo
        log_info "Acesso:"
        echo "  WebUI:  http://localhost:8502"
        echo "  API:    http://localhost:8081"
        echo "  API Health: http://localhost:8081/ping"
        echo "  API Docs:   http://localhost:8081/docs"
        echo
        log_info "Integração JARVIS:"
        echo "  DNS interno: moneyprinter-turbo:8080"
        echo "  IP rede: 192.168.2.41:8080"
    else
        log_error "Falha ao iniciar. Verifique logs:"
        docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" logs --tail 50
        exit 1
    fi
}

stop() {
    log_info "Parando MoneyPrinterTurbo..."
    docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" down
    log_success "Parado"
}

restart() {
    stop
    sleep 2
    start
}

logs() {
    docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" logs -f --tail 100
}

status() {
    log_info "Status dos containers:"
    docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" ps
    echo
    log_info "Healthcheck:"
    docker inspect moneyprinter-turbo --format='{{.State.Health.Status}}' 2>/dev/null || echo "Container não encontrado"
}

update() {
    log_info "Atualizando MoneyPrinterTurbo..."
    docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" pull
    docker compose -f "$COMPOSE_FILE" -p "$PROJECT_NAME" up -d --build
    log_success "Atualizado e reiniciado"
}

test_api() {
    log_info "Testando API do MoneyPrinterTurbo..."
    if curl -sf http://localhost:8081/ping | grep -q "pong"; then
        log_success "API respondendo em http://localhost:8081/ping"
    else
        log_error "API não respondendo"
        exit 1
    fi
}

test_jarvis_integration() {
    log_info "Testando integração com JARVIS (requer JARVIS rodando)..."
    # Testar se o JARVIS consegue acessar o MPT via DNS interno.
    # O container do JARVIS não tem curl: usa o fetch nativo do Node 22.
    if docker exec assistente-pessoal node -e '
fetch("http://moneyprinter-turbo:8080/ping", { signal: AbortSignal.timeout(5000) })
  .then((r) => r.text())
  .then((t) => process.exit(t.includes("pong") ? 0 : 1))
  .catch(() => process.exit(1));
' > /dev/null 2>&1; then
        log_success "JARVIS consegue acessar MoneyPrinterTurbo via DNS interno"
    else
        log_warn "JARVIS NÃO consegue acessar MoneyPrinterTurbo via DNS interno"
        log_info "Verifique se ambos estão na rede CNC_APP_PROD_01"
    fi
}

# Main
case "${1:-start}" in
    start)
        start
        ;;
    stop)
        stop
        ;;
    restart)
        restart
        ;;
    logs)
        logs
        ;;
    status)
        status
        ;;
    update)
        update
        ;;
    test-api)
        test_api
        ;;
    test-jarvis)
        test_jarvis_integration
        ;;
    *)
        echo "Uso: $0 {start|stop|restart|logs|status|update|test-api|test-jarvis}"
        echo
        echo "Comandos:"
        echo "  start       - Iniciar MoneyPrinterTurbo (padrão)"
        echo "  stop        - Parar containers"
        echo "  restart     - Reiniciar containers"
        echo "  logs        - Ver logs em tempo real"
        echo "  status      - Ver status dos containers"
        echo "  update      - Atualizar imagem e reiniciar"
        echo "  test-api    - Testar API local"
        echo "  test-jarvis - Testar integração com JARVIS"
        exit 1
        ;;
esac