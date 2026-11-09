# ✅ Checklist de Deploy e Validação: MoneyPrinterTurbo + JARVIS

**Versão:** 1.1  
**Data:** 2026-11-08  
**Status:** Deploy validado em produção — geração real concluída (Pixabay, 1080×1920, H.264/AAC)

> **Notas da validação real (2026-11-08, imagem `moneyprinterturbo` v1.3.10):**
> - a imagem **não inicia a API sozinha** (CMD é o Streamlit) — o compose tem dois serviços, `moneyprinter-turbo` (API, `python3 main.py`) e `moneyprinter-webui`;
> - health real é **`GET /ping`** → `"pong"` (não existe `/health`) e o prefixo da API é **`/api/v1`**;
> - a imagem **não tem curl** e já traz ffmpeg próprio: healthcheck usa python3 e não se monta ffmpeg do host;
> - os containers rodam como **uid 1000** (com `cap_drop: ALL`, root perde `CAP_DAC_OVERRIDE` e não escreve nos bind mounts);
> - `config.toml` fica em **`/MoneyPrinterTurbo/config.toml`** e o schema é o do `config.example.toml` da imagem (o template antigo era incompatível);
> - **a config é lida no start**: depois de editar chaves, reinicie `moneyprinter-turbo` (senão a API continua com a config antiga em memória);
> - LLM configurado para o **Ollama local** (`http://ollama-llm:11434/v1`, `qwen2.5:7b`): script e termos são gerados sem chave paga;
> - geração real validada com **Pixabay** (`video_source = "pixabay"`); a chave Pexels está vazia, então o padrão do JARVIS não deve ser `pexels`;
> - o cross-post via `upload-post.com` retornava **HTTP 400** com a credencial atual; foi desativado (`upload_post_enabled = false`) para não marcar toda geração como falha;
> - as portas de host agora são **loopback** (`127.0.0.1:8081` e `127.0.0.1:8502`): o MPT não deve ser exposto diretamente;
> - a API do MPT está protegida por **`[app] api_key` + header `x-api-key`**; o JARVIS envia a chave em todas as chamadas;
> - download/preview passam pelo **proxy autenticado do JARVIS** (`/api/moneyprinter/<task>/<índice>`) com ownership e Range;
> - o JARVIS persiste **ownership + último estado/vídeos** em KV: após o MPT reiniciar, o status ainda informa o último estado conhecido e o arquivo final continua acessível pelo proxy;
> - o chat tem atalhos determinísticos `/video …` que não dependem do tool-calling do modelo.
> - o proxy de mídia recusa URL absoluta, redirecionamento, path de outra task e traversal; a `x-api-key` só vai para a origem configurada.
> - o pipeline de tutorial local está em `docs/TUTORIAL_LOCAL.md` (MP4 → transcrição → capítulos → Short/Reel → legenda, com prévia autenticada).


---

## 📋 Visão Geral

Este checklist cobre o deploy completo do MoneyPrinterTurbo integrado ao JARVIS (AssistentePessoal v1.11.0), com portas adaptadas para não conflitar com OpenWebUI.

### Arquitetura de Portas

| Serviço | Porta Host | Porta Container | Rede | Conflito OpenWebUI |
|---------|------------|-----------------|------|-------------------|
| OpenWebUI | 8080, 3000 | 8080, 3000 | Host | — |
| JARVIS Panel | 8090 (interno) | 8090 | CNC_APP_PROD_01 | Não |
| JARVIS API | 7777 (interno) | 7777 | CNC_APP_PROD_01 | Não |
| **MPT WebUI** | **8502** | **8501** | CNC_APP_PROD_01 | ✅ Evitado |
| **MPT API** | **8081** | **8080** | CNC_APP_PROD_01 | ✅ Evitado |
| Prometheus | 9090 | 9090 | CNC_APP_PROD_01 | Não |
| Grafana | 3000 | 3000 | CNC_APP_PROD_01 | ✅ Evitado (OpenWebUI usa 3000) |
| Ollama | 11434 | 11434 | Host | Não |

---

## 🚀 FASE 1: Preparação do Ambiente

### 1.1 Pré-requisitos no Host
- [ ] Docker instalado e rodando
- [ ] Docker Compose v2+ disponível (`docker compose version`)
- [ ] Rede Docker `CNC_APP_PROD_01` existe
- [ ] FFmpeg instalado no host (`which ffmpeg`)
- [ ] Python 3.11+ (se for rodar localmente sem Docker)

### 1.2 Diretórios e Permissões
- [ ] `/opt/laytech-ai/MoneyPrinterTurbo/data` existe
- [ ] Subdiretórios criados: `storage`, `models`, `temp`
- [ ] Permissões corretas: `chmod 755 /opt/laytech-ai/MoneyPrinterTurbo/data`
- [ ] `/opt/laytech-ai/AssistentePessoal/data` existe (JARVIS)

### 1.3 Arquivos de Configuração
- [ ] `/opt/laytech-ai/MoneyPrinterTurbo/config.toml` criado a partir do template
- [ ] `/opt/laytech-ai/AssistentePessoal/.env` atualizado com variáveis MPT
- [ ] `docker-compose.moneyprinter.yml` no diretório do AssistentePessoal

---

## 🐳 FASE 2: Deploy do MoneyPrinterTurbo

### 2.1 Build e Inicialização
```bash
cd /opt/laytech-ai/AssistentePessoal
./moneyprinter-turbo/deploy.sh start
```

### 2.2 Validação Imediata (pós-start)
- [ ] Container `moneyprinter-turbo` status: **Up/healthy**
- [ ] Healthcheck responde: `curl -sf http://localhost:8081/ping` → `"pong"`
- [ ] WebUI acessível: `http://localhost:8502`
- [ ] API Docs acessível: `http://localhost:8081/docs`
- [ ] Logs sem erros críticos: `./moneyprinter-turbo/deploy.sh logs`

### 2.3 Configuração via WebUI
- [ ] Acessar `http://localhost:8502`
- [ ] Configurar **Basic Settings**:
  - [ ] LLM Provider (ex.: kimi, openai, anthropic)
  - [ ] API Key do provedor LLM
  - [ ] Modelo LLM
  - [ ] TTS Provider: `edge_tts` (gratuito, PT-BR nativo)
  - [ ] Voz TTS: `pt-BR-AntonioNeural`
  - [ ] Footage Source: `pixabay` (use a fonte cuja chave está preenchida)
  - [ ] Pexels API Key (opcional, gratuito)
  - [ ] Pixabay API Key (obrigatória para o padrão `pixabay`)
- [ ] Testar geração simples: "Como financiar imóvel no DF"
- [ ] Verificar task_id retornado e acompanhar progresso

---

## 🔗 FASE 3: Integração JARVIS ↔ MoneyPrinterTurbo

### 3.1 Variáveis de Ambiente no JARVIS
Adicionar ao `/opt/laytech-ai/AssistentePessoal/.env`:
```bash
MPT_API_URL=http://moneyprinter-turbo:8080
MPT_WEBUI_URL=http://moneyprinter-turbo:8501
MPT_API_TIMEOUT=300000
MPT_LLM_PROVIDER=kimi
MPT_TTS_PROVIDER=edge_tts
MPT_TTS_VOICE=pt-BR-AntonioNeural
MPT_FOOTAGE_SOURCE=pixabay
# Mesmo valor de [app] api_key no config.toml do MPT (o JARVIS envia x-api-key)
MPT_API_KEY=
```

> No `config.toml` do MPT, defina `[app] api_key` com uma chave forte e mantenha o arquivo em
> modo `600`. O JARVIS envia `x-api-key` em todas as chamadas; sem a chave o MPT responde 401.
>
> No painel, habilite **Configurações → Integrações → MoneyPrinterTurbo** e defina a fonte de
> footage (`pixabay`). As ferramentas usam os escopos `media:generate` / `media:read`; o agente
> precisa expor `moneyprinter_generate`, `moneyprinter_status`, `moneyprinter_download` e
> `moneyprinter_preview` para o chat chamá-las.
>
> **Atalhos determinísticos no chat** (não dependem de tool-calling do modelo):
> `/video <tema> [:: roteiro]`, `/video status <task_id>` e `/video baixar <task_id> [índice]`.
> Download/preview usam o proxy autenticado `GET /api/moneyprinter/<task_id>/<índice>` com Range.

### 3.2 Reiniciar JARVIS com Nova Configuração
```bash
cd /opt/laytech-ai/AssistentePessoal
export BUILD_VERSION="$(node -p 'require("./package.json").version')"
export BUILD_COMMIT="$(git rev-parse HEAD)"
export SCHEMA_VERSION="$(node --no-warnings -e 'import("./server/migrations.js").then(m=>console.log(m.MIGRATIONS.length))')"
export BUILD_TIME="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
export BUILD_COMMIT_STATUS=local
export RELEASE_BUILD=1
export IMAGE_TAG="$(git rev-parse --short HEAD)"
docker compose -f docker-compose.yml build
docker compose -f docker-compose.yml up -d --no-build
```

### 3.3 Validação da Integração
- [ ] JARVIS healthcheck: `curl -sf https://jarvis.laytech.com.br/api/health`
- [ ] JARVIS acessa MPT via DNS: `docker exec assistente-pessoal node -e 'fetch("http://moneyprinter-turbo:8080/ping").then(r=>r.text()).then(t=>console.log(t))'` → `"pong"` (o container do JARVIS não tem curl)
- [ ] No chat do JARVIS, testar: "Gere um vídeo sobre 'como financiar imóvel no DF'"
- [ ] Verificar se task_id é retornado
- [ ] Acompanhar status via: "Qual o status da task [task_id]?"

---

## 🧪 FASE 4: Testes Funcionais Completos

### 4.1 Testes de Geração
| Teste | Comando | Esperado |
|-------|---------|----------|
| Geração simples | "Gere vídeo sobre X" | task_id + status generating |
| Geração com parâmetros | "Gere vídeo 16:9 sobre Y" | aspect_ratio respeitado |
| Geração PT-BR | "Gere vídeo em português" | Idioma correto no output |
| Status check | "Status da task [id]" | Progresso + vídeo URL |

### 4.2 Testes de Publicação (D9)
- [ ] moneyprinter_publish enfileira aprovação no painel
- [ ] Aprovação no painel → publicação efetiva
- [ ] TikTok: vídeo publicado na conta correta
- [ ] Instagram Reels: vídeo publicado
- [ ] YouTube Shorts: vídeo publicado

### 4.3 Testes de Orquestração (Workforce)
- [ ] Role "Video Content Strategist" criada no `/projeto`
- [ ] Bot de produção diária configurado
- [ ] Pipeline: Research → Topics → Scripts → Generate → Review → Publish

---

## 📊 FASE 5: Validação de Produção

### 5.1 Métricas de Sucesso
| Métrica | Target | Validação |
|---------|--------|-----------|
| Uptime MPT | > 99.5% | `docker stats` + healthcheck |
| Latência API MPT | < 500ms | `curl -w "%{time_total}" http://localhost:8081/ping` |
| Geração vídeo (média) | < 3 min | Logs MPT |
| Taxa sucesso geração | > 95% | 20/21 tasks success |
| Publicação D9 | 100% aprovação | Painel aprovações |

### 5.2 Monitoramento
- [ ] Prometheus coletando métricas do MPT (se configurado)
- [ ] Grafana dashboard: `jarvis_moneyprinter` (se criado)
- [ ] Logs centralizados: `journalctl -u docker` + `docker logs moneyprinter-turbo`
- [ ] Alertas: container unhealthy, API timeout, geração falha > 5 min

### 5.3 Backup e Recuperação
- [ ] Backup do `config.toml` versionado
- [ ] Backup do `data/storage` (vídeos gerados)
- [ ] Plano de rollback: `docker compose -f docker-compose.moneyprinter.yml down && docker compose up -d` com imagem anterior

---

## 🔒 FASE 6: Segurança e Conformidade

### 6.1 Checklist de Segurança (Alinhado Auditoria v1.11.0)
- [ ] MPT na rede CNC_APP_PROD_01 (isolado)
- [ ] CORS configurado apenas para origens JARVIS
- [ ] API Keys apenas no `config.toml` (não no código)
- [ ] Secrets criptografados no JARVIS → sincronizados para MPT
- [ ] Rate limiting JARVIS protege chamadas MPT
- [ ] D9 obrigatório para publicação (moneyprinter_publish)
- [ ] Auditoria de todas as gerações/publicações

### 6.2 LGPD/Privacidade
- [ ] Dados de vídeo não contêm PII sem consentimento
- [ ] Footage de stock: licenças verificadas (Pexels/Pixabay = free)
- [ ] TTS: Edge TTS não armazena dados
- [ ] Logs não contêm conteúdo sensível

---

## 📦 FASE 7: Documentação e Handoff

### 7.1 Documentos Atualizados
- [ ] `RECONCILIACAO_PROJETO.md` → inclui integração MPT
- [ ] `ESTRATEGIA_MONEYPRINTER_INTEGRACAO.md` → estratégia completa
- [ ] `CHECKLIST_DEPLOY_MONEYPRINTER.md` → este documento
- [ ] `docs/CONFIGURACAO.md` → variáveis MPT documentadas
- [ ] `docs/ARQUITETURA.md` → diagrama atualizado com MPT
- [ ] `README.md` → badges atualizados, seção MPT

### 7.2 Runbooks
- [ ] Runbook deploy MPT: `moneyprinter-turbo/deploy.sh`
- [ ] Runbook troubleshooting: logs, healthcheck, restart
- [ ] Runbook rollback: imagem anterior, config.toml anterior
- [ ] Runbook escala: adicionar réplicas MPT (se necessário)

---

## ✅ CRITÉRIOS DE ACEITAÇÃO FINAL (GO/NO-GO)

### GO - Deploy Aprovado Se TODOS:
- [ ] MPT container **healthy** por 30+ min
- [ ] JARVIS ↔ MPT comunicação **DNS interno** funcionando
- [ ] Geração de vídeo **testada** e funcional (3+ testes)
- [ ] Publicação D9 **testada** e funcional (1+ teste)
- [ ] Chat JARVIS invoca tools MPT corretamente
- [ ] Métricas coletadas (Prometheus/Grafana se configurado)
- [ ] Backup testado (config.toml + storage)
- [ ] Rollback testado em staging
- [ ] Documentação atualizada e versionada

### NO-GO - Bloqueadores:
- [ ] Container MPT não sobe / crash loop
- [ ] JARVIS não acessa MPT via DNS
- [ ] Geração falha consistentemente (> 10%)
- [ ] Publicação não funciona
- [ ] Segurança comprometida (secrets expostos, CORS aberto)
- [ ] Performance inaceitável (> 10 min/geração)

---

## 📞 Contatos e Escalação

| Papel | Responsável | Contato |
|-------|-------------|---------|
| Deploy Lead | Engenheiro DevOps | — |
| JARVIS Owner | Product Owner | — |
| Segurança | Security Engineer | — |
| Infraestrutura | SysAdmin | — |

---

## 📝 Log de Execução

| Data | Fase | Responsável | Status | Observações |
|------|------|-------------|--------|-------------|
| 2026-11-08 | Preparação | — | Planejado | Checklist criado |
| | Deploy MPT | — | Pendente | |
| | Integração | — | Pendente | |
| | Testes | — | Pendente | |
| | Produção | — | Pendente | |
| | Handoff | — | Pendente | |

---

**Assinatura de Aprovação:**

```
Deploy Lead: _________________________ Data: __________
JARVIS Owner: _________________________ Data: __________
Security: _____________________________ Data: __________
```

---

**Documento gerado em:** 2026-11-08  
**Baseado em:** AssistentePessoal v1.11.0 + MoneyPrinterTurbo latest  
**Próxima revisão:** Pós-deploy em produção (2026-11-15)