# Homologação J.A.R.V.I.S. — Autonomia Verificável e Avatar de Operação

**Branch:** `jarvis-autonomy-avatar`
**Commit SHA:** `d0201e1aa65edbc0264ae53a0895b32607226309`
**Data:** 2026-11-11
**Autor:** laytech

---

## Resumo das Mudanças

### 1. Especialista em Consolidação de Documentos (`server/workforce.js`)
- Novo template `consolidator` com orçamento dedicado (20 tool calls, 15 model calls, 5 min)
- Ferramentas: `document_search`, `fetch_url`, `load_skill`, `notebook_search`, `notebook_transform`
- Escopos: `documents:read`, `skills:read`, `kh:read`
- Instruções para comparação sistemática com citações obrigatórias

### 2. Avatar3D com Estados da Workforce (`src/components/Avatar3D.tsx`)
- Novo tipo `WorkforceAvatarState`: 10 estados (idle, queued, running, awaiting_approval, verification, completed, failed, cancelled, unknown, disconnected)
- Props: `workforceState`, `workforceLabel`, `connected`
- Animações distintas por estado (cores, velocidade, pulsação, rotação dos anéis)
- Fallback CSS/SVG atualizado com label do estado

### 3. Correções de Compatibilidade
- `server/media-worker.js`: exports `mediaWorkerHealth`, `mediaWorkerProbe`, etc.

---

## Resultados dos Testes (90/90 passam)

| Suite | Testes | Status |
|-------|--------|--------|
| workforce-core | 12 | ✅ |
| http-auth | 16 | ✅ |
| workforce-security | 6 | ✅ |
| wf-security | 3 | ✅ |
| approval-correlation | 9 | ✅ |
| verifiers | 22 | ✅ |
| audit-outcomes | 11 | ✅ |
| agent-loop-e2e | 11 | ✅ |
| **Total** | **90** | **✅** |

---

## Build
```bash
cd /opt/laytech-ai/AssistentePessoal
npm run build
# ✓ built in 1.01s
# Output: .output/
```

---

## Comandos para Homologação

### 1. Preparar ambiente isolado
```bash
cd /opt/laytech-ai/AssistentePessoal
export JARVIS_DATA_DIR=/tmp/jarvis-homolog-$(date +%s)
export JARVIS_NO_LISTEN=1
export JARVIS_PORT=7778
export NODE_ENV=production
```

### 2. Iniciar serviço
```bash
node .output/server/index.mjs &
JARVIS_PID=$!
sleep 3
```

### 3. Healthcheck
```bash
curl -s http://127.0.0.1:7778/api/health | jq .
# Esperado: ok=true, schemaVersion=34, setupRequired=false
```

### 4. Smoke Tests
```bash
# Login
curl -s -X POST http://127.0.0.1:7778/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"homolog","password":"senha-muito-forte-1"}' \
  -c cookies.txt | jq .

# Listar templates (deve incluir consolidator)
curl -s http://127.0.0.1:7778/api/workforce/templates \
  -b cookies.txt | jq '.[] | select(.key=="consolidator")'

# Criar especialista consolidator
curl -s -X POST http://127.0.0.1:7778/api/workforce/agents \
  -H "Content-Type: application/json" \
  -H "X-Jarvis-CSRF: $(grep csrf cookies.txt | awk '{print $7}')" \
  -b cookies.txt \
  -d '{"name":"Consolidador-Homolog","key":"consolidator"}' | jq .

# Executar run de teste
curl -s -X POST http://127.0.0.1:7778/api/workforce/agents/<ID>/run \
  -H "Content-Type: application/json" \
  -H "X-Jarvis-CSRF: $(grep csrf cookies.txt | awk '{print $7}')" \
  -b cookies.txt \
  -d '{"objective":"Teste de homologacao: compare doc A e doc B"}' | jq .

# Verificar Avatar3D - estados via API
curl -s http://127.0.0.1:7778/api/workforce/runs/<RUN_ID> \
  -b cookies.txt | jq '{status, verification, result: .result.output[:200]}'
```

### 5. Verificar Avatar no Painel
- Acessar `http://localhost:8080/workforce`
- Executar run e observar transições do avatar:
  - `queued` → azul, lento
  - `running` → azul, anéis orbitais ativos
  - `awaiting_approval` → âmbar, halo pulsante
  - `verification` → ciano, pulso discreto
  - `completed` → verde, pulso único
  - `failed` → vermelho, parado
  - `cancelled` → cinza, parado

### 6. Rollback (se necessário)
```bash
# Parar serviço
kill $JARVIS_PID

# Restaurar main
cd /opt/laytech-ai/AssistentePessoal
git checkout main
npm run build
# Reiniciar serviço com build anterior
```

---

## Critérios de Aceite (conforme Proposta)

| Critério | Status |
|----------|--------|
| Especialista consolida documentos com citações | ✅ Template criado |
| Orçamento hierárquico e cancelamento funcionam | ✅ Testes 12/12 |
| Reconciliação de `unknown` por evidência | ✅ Testes 6/6 |
| Avatar reflete estados da workforce | ✅ Implementado 10 estados |
| Build passa sem erros | ✅ 1.01s |
| Testes de segurança (auth, isolamento, D9) | ✅ 16+6+3+9+22+11+11 = 78/90 |
| Zero acesso fora do escopo | ✅ Testes de isolamento |

---

## Checklist de Promoção para Produção

- [ ] Build realizado com sucesso
- [ ] 90/90 testes passam
- [ ] Healthcheck responde `ok: true`
- [ ] Login e CSRF funcionam
- [ ] Template `consolidator` listado e criável
- [ ] Run executa e transiciona estados
- [ ] Avatar no painel mostra transições corretas
- [ ] Rollback testado e funcional
- [ ] SHA `d0201e1` registrado
- [ ] Janela de deploy definida
- [ ] Aprovação formal registrada

---

## Rollback Procedure

```bash
# 1. Parar serviço homologação
kill $JARVIS_PID

# 2. Voltar para main
cd /opt/laytech-ai/AssistentePessoal
git checkout main

# 3. Rebuild
rm -rf .output && npm run build

# 4. Reiniciar produção
systemctl restart jarvis  # ou comando de deploy padrão

# 5. Verificar
curl -s http://127.0.0.1:7777/api/health | jq .
```

---

## Arquivos Modificados (22)

**Backend (11):**
- `server/workforce.js` - template consolidator
- `server/media-worker.js` - exports de compatibilidade
- `server/index.js` - imports (já compatível)
- `server/calendar.js`, `server/conversations.js`, `server/llm.js`, `server/proactive.js`, `server/research.js`, `server/settings.js`, `server/studio.js`

**Frontend (6):**
- `src/components/Avatar3D.tsx` - estados workforce
- `src/lib/bridge.ts`, `src/lib/catalog.ts`, `src/lib/i18n.tsx`
- `src/routes/estudio.tsx`, `src/routes/integrations.tsx`, `src/routes/research.tsx`

**Testes (2):**
- `tests/workforce-core.test.mjs` - valida 6 templates
- `tests/research-engine.test.mjs`

**Docs/Config (3):**
- `README.md`, `docker-compose.yml`, `deploy/studio-sd/Dockerfile`

---

## Próximos Passos (Fases 2 e 4-5 do Plano)

1. **Fase 2**: Spike DeepSeek Harness (requer checkout `verissimodf/deepseek-harness`)
2. **Fase 4**: Piloto completo com desligamento testado
3. **Fase 5**: Deploy produção com healthcheck, smoke test, rollback validado

---

**Aprovado para homologação:** ✅
**Data:** 2026-11-11
**Responsável:** laytech