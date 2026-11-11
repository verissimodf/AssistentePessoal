#!/usr/bin/env bash
# E2E Authenticated Matrix Tests for AssistentePessoal 1.12.0
# Execute no host onde o Docker roda (ex.: /opt/laytech-ai/AssistentePessoal)

set -euo pipefail

API_BASE="http://192.168.2.40:7777"
PANEL_BASE="http://192.168.2.40:8090"
RESULTS_DIR="/opt/laytech-ai/AssistentePessoal/tests/e2e-results/$(date +%Y%m%dT%H%M%S)"
mkdir -p "$RESULTS_DIR"

log() { echo "[$(date -u +%H:%M:%S)] $*"; }
pass() { log "✅ PASS: $*"; echo "PASS: $*" >> "$RESULTS_DIR/summary.txt"; }
fail() { log "❌ FAIL: $*"; echo "FAIL: $*" >> "$RESULTS_DIR/summary.txt"; }

# ----------------------------------------
# 1. HEALTH CHECK BÁSICO
# ----------------------------------------
log "=== 1. HEALTH CHECK ==="
HEALTH=$(curl -sf "$API_BASE/api/health" || echo "FAIL")
if echo "$HEALTH" | grep -q '"ok":true'; then
  pass "Health check OK"
  echo "$HEALTH" | jq . > "$RESULTS_DIR/health.json"
else
  fail "Health check: $HEALTH"
  exit 1
fi

# ----------------------------------------
# 2. LOGIN / SESSÃO (usa credenciais de teste)
# ----------------------------------------
log "=== 2. LOGIN / SESSÃO ==="
USER="test-e2e"
PASS="test-e2e-password-123"

LOGIN_RESP=$(curl -sf -c "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"username\":\"$USER\",\"password\":\"$PASS\"}" || echo "FAIL")

# A API retorna {admin:{...}, csrf:"..."} em caso de sucesso
if echo "$LOGIN_RESP" | grep -q '"admin"' && echo "$LOGIN_RESP" | grep -q '"csrf"'; then
  pass "Login OK"
else
  fail "Login falhou: $LOGIN_RESP"
  exit 1
fi

# Extrair CSRF token do JSON de resposta
CSRF=$(echo "$LOGIN_RESP" | jq -r '.csrf // empty')

# ----------------------------------------
# 3. CHAT VIA FREELLM
# ----------------------------------------
log "=== 3. CHAT VIA FREELLM ==="
if [ -n "$CSRF" ]; then
  CHAT_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/chat" \
    -H "Content-Type: application/json" \
    -H "x-jarvis-csrf: $CSRF" \
    -d '{"messages":[{"role":"user","content":"Olá, responda apenas: teste E2E FreeLLM"}],"stream":false}' || echo "FAIL")
  
  if echo "$CHAT_RESP" | grep -q '"content"'; then
    pass "Chat FreeLLM responde"
    echo "$CHAT_RESP" | jq . > "$RESULTS_DIR/chat-freellm.json"
    
    # Verificar provider/model no meta
    if echo "$CHAT_RESP" | grep -q '"provider"'; then
      PROV=$(echo "$CHAT_RESP" | jq -r '.meta.provider // "missing"')
      MODEL=$(echo "$CHAT_RESP" | jq -r '.meta.model // "missing"')
      log "  Provider: $PROV, Model: $MODEL"
      if [ "$PROV" = "freellm" ] || [ "$PROV" = "ollama" ] || [ "$PROV" = "headroom" ]; then
        pass "  Provider registrado no meta: $PROV"
      else
        log "  ⚠ Provider inesperado: $PROV"
      fi
    else
      log "  ⚠ Meta provider/model não encontrado na resposta"
    fi
  else
    fail "Chat FreeLLM: $CHAT_RESP"
  fi
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# 4. VOZ / STT / TTS
# ----------------------------------------
log "=== 4. VOZ / STT / TTS ==="
if [ -n "$CSRF" ]; then
  # TTS - gerar áudio
  TTS_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/voice/tts" \
    -H "Content-Type: application/json" \
    -H "x-jarvis-csrf: $CSRF" \
    -d '{"text":"Teste E2E voz","voice":"jarvis-ptbr"}' || echo "FAIL")
  
  if echo "$TTS_RESP" | grep -q '"audio"'; then
    pass "TTS gera áudio"
    echo "$TTS_RESP" | jq . > "$RESULTS_DIR/tts.json"
  else
    fail "TTS: $TTS_RESP"
  fi
  
  # STT - precisaria de arquivo de áudio; pular se não tiver
  log "  STT: precisa arquivo de áudio de teste (pular se não disponível)"
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# 5. BUSCA DOCUMENTAL / RAG
# ----------------------------------------
log "=== 5. BUSCA DOCUMENTAL / RAG ==="
if [ -n "$CSRF" ]; then
  # Upload de documento de teste
  DOC_CONTENT="Este é um documento de teste para E2E RAG. Contém informação sobre o projeto AssistentePessoal versão 1.12.0."
  DOC_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/documents" \
    -H "Content-Type: application/json" \
    -H "x-jarvis-csrf: $CSRF" \
    -d "{\"name\":\"e2e-test.txt\",\"mime\":\"text/plain\",\"content\":\"$DOC_CONTENT\"}" || echo "FAIL")
  
  if echo "$DOC_RESP" | grep -q '"id"'; then
    DOC_ID=$(echo "$DOC_RESP" | jq -r '.id')
    pass "Documento enviado: $DOC_ID"
    echo "$DOC_RESP" | jq . > "$RESULTS_DIR/doc-upload.json"
    
    # Aguardar indexação (RAG)
    sleep 3
    
    # Pesquisar
    SEARCH_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/documents/search" \
      -H "Content-Type: application/json" \
      -H "x-jarvis-csrf: $CSRF" \
      -d '{"query":"AssistentePessoal 1.12.0","limit":5}' || echo "FAIL")
    
    if echo "$SEARCH_RESP" | grep -q '"results"'; then
      pass "Busca documental funciona"
      echo "$SEARCH_RESP" | jq . > "$RESULTS_DIR/doc-search.json"
      
      # Verificar citações
      if echo "$SEARCH_RESP" | grep -q '"citations"'; then
        pass "  Citações presentes no resultado"
      fi
    else
      fail "Busca documental: $SEARCH_RESP"
    fi
  else
    fail "Upload documento: $DOC_RESP"
  fi
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# 6. GERAÇÃO DE IMAGEM (ESTÚDIO)
# ----------------------------------------
log "=== 6. GERAÇÃO DE IMAGEM (ESTÚDIO) ==="
if [ -n "$CSRF" ]; then
  # Verificar status do estúdio
  STUDIO_STATUS=$(curl -sf -b "$RESULTS_DIR/cookies.txt" "$API_BASE/api/studio/status" || echo "FAIL")
  if echo "$STUDIO_STATUS" | grep -q '"configured":true'; then
    pass "Estúdio configurado"
    echo "$STUDIO_STATUS" | jq . > "$RESULTS_DIR/studio-status.json"
    
    # Criar job de imagem
    IMG_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/studio/jobs" \
      -H "Content-Type: application/json" \
      -H "x-jarvis-csrf: $CSRF" \
      -d '{"prompt":"teste E2E imagem simples","width":512,"height":512,"steps":4,"model":"sd-turbo"}' || echo "FAIL")
    
    if echo "$IMG_RESP" | grep -q '"id"'; then
      IMG_JOB_ID=$(echo "$IMG_RESP" | jq -r '.id')
      pass "Job de imagem criado: $IMG_JOB_ID"
      echo "$IMG_RESP" | jq . > "$RESULTS_DIR/studio-job-create.json"
      
      # Iniciar job
      curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/studio/jobs/$IMG_JOB_ID/start" \
        -H "x-jarvis-csrf: $CSRF" > /dev/null
      
      # Aguardar conclusão (polling)
      for i in {1..60}; do
        sleep 5
        JOB_STATUS=$(curl -sf -b "$RESULTS_DIR/cookies.txt" "$API_BASE/api/studio/jobs/$IMG_JOB_ID" || echo "FAIL")
        STATUS=$(echo "$JOB_STATUS" | jq -r '.status')
        if [ "$STATUS" = "ready" ]; then
          pass "Imagem gerada com sucesso"
          echo "$JOB_STATUS" | jq . > "$RESULTS_DIR/studio-job-ready.json"
          ASSET_ID=$(echo "$JOB_STATUS" | jq -r '.assetId')
          log "  Asset ID: $ASSET_ID"
          break
        elif [ "$STATUS" = "failed" ]; then
          ERR=$(echo "$JOB_STATUS" | jq -r '.error')
          fail "Job de imagem falhou: $ERR"
          echo "$JOB_STATUS" | jq . > "$RESULTS_DIR/studio-job-failed.json"
          break
        fi
        [ $i -eq 60 ] && fail "Timeout aguardando geração de imagem"
      done
    else
      fail "Criar job imagem: $IMG_RESP"
    fi
  else
    log "⚠ Estúdio não configurado (GPU/Vulkan): $STUDIO_STATUS"
  fi
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# 7. GERAÇÃO DE VÍDEO (MONEYPRINTER)
# ----------------------------------------
log "=== 7. GERAÇÃO DE VÍDEO (MONEYPRINTER) ==="
if [ -n "$CSRF" ]; then
  # Verificar se MPT está acessível
  MPT_HEALTH=$(curl -sf "http://moneyprinter-turbo:8080/ping" 2>/dev/null || echo "FAIL")
  if [ "$MPT_HEALTH" = '"pong"' ] || [ "$MPT_HEALTH" = "pong" ]; then
    pass "MoneyPrinterTurbo acessível"
    
    # Gerar vídeo via atalho /video no chat (mais simples)
    VIDEO_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/chat" \
      -H "Content-Type: application/json" \
      -H "x-jarvis-csrf: $CSRF" \
      -d '{"messages":[{"role":"user","content":"/video Teste E2E vídeo curto"}],"stream":false}' || echo "FAIL")
    
    if echo "$VIDEO_RESP" | grep -q 'task_id'; then
      TASK_ID=$(echo "$VIDEO_RESP" | grep -o '"task_id":"[^"]*"' | cut -d'"' -f4)
      pass "Vídeo task criada: $TASK_ID"
      echo "$VIDEO_RESP" | jq . > "$RESULTS_DIR/mpt-task-create.json"
      
      # Polling status
      for i in {1..60}; do
        sleep 10
        STATUS_RESP=$(curl -sf -b "$RESULTS_DIR/cookies.txt" -X POST "$API_BASE/api/chat" \
          -H "Content-Type: application/json" \
          -H "x-jarvis-csrf: $CSRF" \
          -d "{\"messages\":[{\"role\":\"user\",\"content\":\"/video status $TASK_ID\"}],\"stream\":false}" || echo "FAIL")
        
        if echo "$STATUS_RESP" | grep -q '"state":1' || echo "$STATUS_RESP" | grep -q '"completed"'; then
          pass "Vídeo gerado com sucesso"
          echo "$STATUS_RESP" | jq . > "$RESULTS_DIR/mpt-task-complete.json"
          break
        elif echo "$STATUS_RESP" | grep -q '"state":-1'; then
          fail "Vídeo falhou"
          echo "$STATUS_RESP" | jq . > "$RESULTS_DIR/mpt-task-failed.json"
          break
        fi
        [ $i -eq 60 ] && log "  ⏳ Aguardando vídeo... (status atual: $(echo "$STATUS_RESP" | grep -o '"state":[0-9-]*' | cut -d: -f2))"
      done
    else
      fail "Criar task vídeo: $VIDEO_RESP"
    fi
  else
    log "⚠ MoneyPrinterTurbo não acessível: $MPT_HEALTH"
  fi
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# 8. ACOMPANHAMENTO DE JOBS
# ----------------------------------------
log "=== 8. ACOMPANHAMENTO DE JOBS ==="
if [ -n "$CSRF" ]; then
  # Listar jobs de estúdio
  STUDIO_JOBS=$(curl -sf -b "$RESULTS_DIR/cookies.txt" "$API_BASE/api/studio/jobs" || echo "FAIL")
  if echo "$STUDIO_JOBS" | grep -q '\['; then
    pass "Listar jobs estúdio OK"
    echo "$STUDIO_JOBS" | jq . > "$RESULTS_DIR/studio-jobs-list.json"
  else
    fail "Listar jobs estúdio: $STUDIO_JOBS"
  fi
  
  # Listar media tasks
  MEDIA_TASKS=$(curl -sf -b "$RESULTS_DIR/cookies.txt" "$API_BASE/api/media/tasks" || echo "FAIL")
  if echo "$MEDIA_TASKS" | grep -q '\['; then
    pass "Listar media tasks OK"
    echo "$MEDIA_TASKS" | jq . > "$RESULTS_DIR/media-tasks-list.json"
  else
    fail "Listar media tasks: $MEDIA_TASKS"
  fi
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# 9. EVIDÊNCIA NO HISTÓRICO
# ----------------------------------------
log "=== 9. EVIDÊNCIA NO HISTÓRICO ==="
if [ -n "$CSRF" ]; then
  # Buscar conversas recentes
  CONVS=$(curl -sf -b "$RESULTS_DIR/cookies.txt" "$API_BASE/api/conversations" || echo "FAIL")
  if echo "$CONVS" | grep -q '\['; then
    CONV_ID=$(echo "$CONVS" | jq -r '.[0].id // empty')
    if [ -n "$CONV_ID" ]; then
      MSGS=$(curl -sf -b "$RESULTS_DIR/cookies.txt" "$API_BASE/api/conversations/$CONV_ID/messages" || echo "FAIL")
      if echo "$MSGS" | grep -q '"meta"'; then
        # Verificar se meta tem provider/model
        HAS_PROV=$(echo "$MSGS" | jq '[.[] | select(.meta.provider != null)] | length')
        HAS_MODEL=$(echo "$MSGS" | jq '[.[] | select(.meta.model != null)] | length')
        if [ "$HAS_PROV" -gt 0 ] && [ "$HAS_MODEL" -gt 0 ]; then
          pass "Histórico registra provider/model ($HAS_PROV msgs com provider, $HAS_MODEL com model)"
        else
          log "⚠ Histórico tem meta mas provider/model ausentes (prov: $HAS_PROV, model: $HAS_MODEL)"
        fi
        echo "$MSGS" | jq . > "$RESULTS_DIR/history-messages.json"
      else
        log "⚠ Mensagens sem campo meta"
      fi
    fi
  else
    fail "Listar conversas: $CONVS"
  fi
else
  log "⚠ Pulando (sem sessão autenticada)"
fi

# ----------------------------------------
# SUMÁRIO
# ----------------------------------------
log "=== SUMÁRIO E2E ==="
cat "$RESULTS_DIR/summary.txt"
log "Resultados salvos em: $RESULTS_DIR"
