#!/bin/bash
# =============================================================================
# J.A.R.V.I.S. - Backup Automatizado para HD 8TB Externo
# =============================================================================
# Descrição: Script de backup automatizado para HD externo 8TB
#            Realiza VACUUM INTO do SQLite + rsync incremental + verificação de integridade
# =============================================================================

set -euo pipefail

# =============================================================================
# CONFIGURAÇÕES
# =============================================================================

# Diretórios
BACKUP_SOURCE="/opt/laytech-ai/AssistentePessoal/data"
BACKUP_DEST="/run/media/laytech/Seagate Expansion Drive/backups/jarvis"
LOG_DIR="/opt/laytech-ai/AssistentePessoal/logs/backup"
LOG_FILE="${LOG_DIR}/backup-$(date +%Y%m%d-%H%M%S).log"

# Configurações de backup
KEEP_DAILY=7      # Manter backups diários por 7 dias
KEEP_WEEKLY=4     # Manter backups semanais por 4 semanas
KEEP_MONTHLY=6    # Manter backups mensais por 6 meses
MAX_PARALLEL=4    # Jobs paralelos para rsync

# Configurações SQLite
SQLITE_DB="/opt/laytech-ai/AssistentePessoal/data/jarvis.db"
VACUUM_TIMEOUT=300  # 5 minutos

# Configurações rsync
RSYNC_OPTS="-avh --progress --delete --partial --stats --human-readable"
RSYNC_EXCLUDE="--exclude='*.tmp' --exclude='*.log' --exclude='*.pid' --exclude='*.sock' --exclude='*.tmp.*'"

# Notificações
NOTIFY_EMAIL=""  # Opcional: email para notificações
WEBHOOK_URL=""   # Opcional: webhook para notificações (Slack/Discord)

# =============================================================================
# FUNÇÕES AUXILIARES
# =============================================================================

log() {
    local level="$1"
    shift
    local msg="$*"
    local timestamp=$(date '+%Y-%m-%d %H:%M:%S')
    echo "[$timestamp] [$level] $msg" | tee -a "$LOG_FILE"
}

log_info() { log "INFO" "$@"; }
log_warn() { log "WARN" "$@"; }
log_error() { log "ERROR" "$@"; }
log_debug() { log "DEBUG" "$@"; }

notify() {
    local subject="$1"
    local body="$2"

    if [[ -n "$NOTIFY_EMAIL" ]]; then
        echo "$body" | mail -s "$subject" "$NOTIFY_EMAIL" 2>/dev/null || true
    fi

    if [[ -n "$WEBHOOK_URL" ]]; then
        curl -s -X POST -H "Content-Type: application/json" \
            -d "{\"text\":\"$subject\n$body\"}" "$WEBHOOK_URL" >/dev/null 2>&1 || true
    fi
}

check_prerequisites() {
    log_info "Verificando pré-requisitos..."

    # Verifica HD externo montado
    if ! mountpoint -q "$(dirname "$BACKUP_DEST")"; then
        log_error "HD externo não montado em $(dirname "$BACKUP_DEST")"
        return 1
    fi

    # Verifica espaço disponível
    local available=$(df -BG "$BACKUP_DEST" | awk 'NR==2 {print $4}' | sed 's/G//')
    if [[ $available -lt 10 ]]; then
        log_warn "Espaço disponível baixo: ${available}GB"
    fi

    # Verifica SQLite
    if ! command -v sqlite3 &> /dev/null; then
        log_error "sqlite3 não encontrado"
        return 1
    fi

    # Verifica rsync
    if ! command -v rsync &> /dev/null; then
        log_error "rsync não encontrado"
        return 1
    fi

    # Verifica banco de dados
    if [[ ! -f "$SQLITE_DB" ]]; then
        log_error "Banco de dados não encontrado: $SQLITE_DB"
        return 1
    fi

    log_info "Pré-requisitos OK"
    return 0
}

run_vacuum_into() {
    log_info "Executando VACUUM INTO para backup consistente do SQLite..."

    local backup_file="${BACKUP_DEST}/sqlite/jarvis-$(date +%Y%m%d-%H%M%S).db"
    mkdir -p "$(dirname "$backup_file")"

    # VACUUM INTO com timeout
    timeout "$VACUUM_TIMEOUT" sqlite3 "$SQLITE_DB" "VACUUM INTO '$backup_file';" 2>&1 | tee -a "$LOG_FILE"

    local exit_code=${PIPESTATUS[0]}
    if [[ $exit_code -eq 124 ]]; then
        log_error "VACUUM INTO timeout após ${VACUUM_TIMEOUT}s"
        return 1
    elif [[ $exit_code -ne 0 ]]; then
        log_error "VACUUM INTO falhou com código $exit_code"
        return 1
    fi

    # Verifica integridade
    log_info "Verificando integridade do backup SQLite..."
    if ! sqlite3 "$backup_file" "PRAGMA integrity_check;" | grep -q "ok"; then
        log_error "Falha na verificação de integridade do backup SQLite"
        return 1
    fi

    log_info "VACUUM INTO concluído: $backup_file"
    echo "$backup_file"
    return 0
}

run_rsync_backup() {
    log_info "Iniciando backup incremental com rsync..."

    local dest_dir="${BACKUP_DEST}/files/$(date +%Y%m%d)"
    mkdir -p "$dest_dir"

    # rsync com opções otimizadas
    rsync $RSYNC_OPTS $RSYNC_EXCLUDE \
        "$BACKUP_SOURCE/" \
        "$dest_dir/" \
        2>&1 | tee -a "$LOG_FILE"

    local exit_code=${PIPESTATUS[0]}
    if [[ $exit_code -ne 0 ]]; then
        log_error "rsync falhou com código $exit_code"
        return 1
    fi

    log_info "rsync concluído com sucesso"
    return 0
}

verify_backup_integrity() {
    log_info "Verificando integridade dos backups..."

    # Verifica backup SQLite
    local latest_sqlite=$(find "${BACKUP_DEST}/sqlite" -name "*.db" -type f -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -1 | cut -d' ' -f2-)
    if [[ -n "$latest_sqlite" ]]; then
        log_info "Verificando integridade: $latest_sqlite"
        if sqlite3 "$latest_sqlite" "PRAGMA integrity_check;" | grep -q "ok"; then
            log_info "Integridade SQLite OK"
        else
            log_error "Falha na integridade do SQLite"
            return 1
        fi
    fi

    # Verifica rsync (contagem de arquivos)
    local source_count=$(find "$BACKUP_SOURCE" -type f | wc -l)
    local dest_count=$(find "${BACKUP_DEST}/files" -type f | wc -l)

    log_info "Arquivos origem: $source_count | Destino: $dest_count"

    if [[ $dest_count -lt $((source_count * 90 / 100)) ]]; then
        log_warn "Contagem de arquivos destino baixa (${dest_count}/${source_count})"
    fi

    return 0
}

cleanup_old_backups() {
    log_info "Limpando backups antigos..."

    # Diários: manter últimos KEEP_DAILY
    find "${BACKUP_DEST}/sqlite" -name "*.db" -type f -mtime +$KEEP_DAILY -delete 2>/dev/null || true
    find "${BACKUP_DEST}/files" -type d -mtime +$KEEP_DAILY -exec rm -rf {} + 2>/dev/null || true

    # Semanais: manter últimas KEEP_WEEKLY (manter domingos)
    find "${BACKUP_DEST}/sqlite" -name "*.db" -type f -mtime +$((KEEP_WEEKLY * 7)) ! -newermt "sunday" -delete 2>/dev/null || true

    # Mensais: manter últimos KEEP_MONTHLY (manter primeiro dia do mês)
    find "${BACKUP_DEST}/sqlite" -name "*.db" -type f -mtime +$((KEEP_MONTHLY * 30)) ! -newermt "$(date -d "$(date +%Y-%m-01)" +%Y-%m-%d)" -delete 2>/dev/null || true

    log_info "Limpeza concluída"
}

send_notification() {
    local status="$1"
    local message="$2"

    if [[ -n "$NOTIFY_EMAIL" ]]; then
        echo "$message" | mail -s "[JARVIS Backup] $status" "$NOTIFY_EMAIL" 2>/dev/null || true
    fi

    if [[ -n "$WEBHOOK_URL" ]]; then
        curl -s -X POST -H "Content-Type: application/json" \
            -d "{\"text\":\"[JARVIS Backup] $status\n$2\"}" "$WEBHOOK_URL" >/dev/null 2>&1 || true
    fi
}

# =============================================================================
# MAIN
# =============================================================================

main() {
    local start_time=$(date +%s)

    mkdir -p "$LOG_DIR"

    log_info "=== INICIANDO BACKUP JARVIS ==="
    log_info "Origem: $BACKUP_SOURCE"
    log_info "Destino: $BACKUP_DEST"
    log_info "Log: $LOG_FILE"

    # Verifica pré-requisitos
    if ! check_prerequisites; then
        send_notification "FALHA" "Pré-requisitos falharam"
        exit 1
    fi

    local vacuum_file=""

    # 1. VACUUM INTO SQLite
    log_info "=== PASSO 1: VACUUM INTO SQLite ==="
    if vacuum_file=$(run_vacuum_into); then
        log_info "VACUUM INTO concluído: $vacuum_file"
    else
        log_error "Falha no VACUUM INTO"
        send_notification "FALHA" "VACUUM INTO falhou"
        exit 1
    fi

    # 2. rsync incremental
    log_info "=== PASSO 2: rsync incremental ==="
    if ! run_rsync_backup; then
        log_error "Falha no rsync"
        send_notification "FALHA" "rsync falhou"
        exit 1
    fi

    # 3. Verificação de integridade
    log_info "=== PASSO 3: Verificação de integridade ==="
    if ! verify_backup_integrity; then
        log_error "Falha na verificação de integridade"
        send_notification "FALHA" "Verificação de integridade falhou"
        exit 1
    fi

    # 4. Limpeza de backups antigos
    log_info "=== PASSO 4: Limpeza de backups antigos ==="
    cleanup_old_backups

    # Estatísticas finais
    local end_time=$(date +%s)
    local duration=$((end_time - start_time))
    local duration_min=$((duration / 60))
    local duration_sec=$((duration % 60))

    log_info "=== BACKUP CONCLUÍDO COM SUCESSO ==="
    log_info "Duração: ${duration_min}min ${duration_sec}s"

    # Estatísticas finais
    local total_size=$(du -sh "$BACKUP_DEST" 2>/dev/null | cut -f1)
    log_info "Tamanho total do backup: $total_size"

    send_notification "SUCESSO" "Backup concluído em ${duration_min}m${duration_sec}s. Tamanho: $total_size"

    log_info "=== FIM DO BACKUP ==="
}

# =============================================================================
# EXECUÇÃO
# =============================================================================

# Trap para limpeza em caso de interrupção
trap 'log_error "Backup interrompido"; send_notification "INTERRUPIDO" "Backup interrompido pelo usuário"; exit 130' INT TERM

# Executa main
main "$@"