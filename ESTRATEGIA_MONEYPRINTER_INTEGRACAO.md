# 💰 Estratégia de Integração: MoneyPrinterTurbo + AssistentePessoal
## Geração de Receita Passiva via Automação de Conteúdo em Vídeo

**Data:** 2026-11-08  
**Projeto Base:** AssistentePessoal (J.A.R.V.I.S.) v1.11.0 - Schema v28 (v31 definido)  
**Projeto Alvo:** MoneyPrinterTurbo (harry0703/MoneyPrinterTurbo)  
**Objetivo:** Implementar camada de mídia + publicação social (gap #1 identificado na auditoria) para desbloquear 3/7 casos de uso e criar pipeline de receita passiva

---

## 🎯 Resumo Executivo

O **MoneyPrinterTurbo** é exatamente a **camada de mídia** que a auditoria do AssistentePessoal identificou como ausente (§9.1, Item 1: "Camada de mídia bloqueia 3 dos 7 casos"). A integração destes dois projetos cria um **sistema completo de geração e publicação de conteúdo automatizado** capaz de operar 24/7 com intervenção humana mínima.

**Potencial de Receita:** R$ 5.000–50.000+/mês via:
- YouTube Shorts/TikTok/Reels monetization
- Affiliate marketing em vídeos
- Produtos digitais (cursos, templates, prompts)
- Serviço "Done-for-you" para clientes
- Licenciamento do pipeline para outros creators

---

## 🔍 Análise Comparativa: Complementaridade Perfeita

| Capacidade | AssistentePessoal (JARVIS) | MoneyPrinterTurbo | Sinergia |
|------------|---------------------------|-------------------|----------|
| **LLM Routing** | ✅ Multi-provider (Ollama, OpenAI, Anthropic, Headroom, OmniRoute, etc.) | ✅ Multi-provider (Kimi, OpenAI, Claude, Gemini, DeepSeek, etc.) | **Unificado** - mesmo router, mais provedores |
| **RAG/Pesquisa** | ✅ Research pipeline, Knowledge Hub, web_search, crawl | ❌ Limitado a script generation | **JARVIS alimenta MPT** com pesquisa profunda |
| **Voz/TTS** | ✅ XTTS, Kokoro, ElevenLabs, Edge TTS (bridge) | ✅ Edge TTS (grátis), ElevenLabs, Azure, MiniMax, etc. | **Complementar** - mais opções de voz |
| **Agentes/Workforce** | ✅ Workforce agents, Paperclip roles, autonomia configurável | ❌ Nenhum agente persistente | **JARVIS orquestra MPT** como ferramenta |
| **Geração de Vídeo** | ❌ **AUSÊNCIA TOTAL** (auditoria: "não existe") | ✅ Completo: script → footage → TTS → subs → music → edit → export | **MPT preenche gap crítico** |
| **Publicação Social** | ❌ **AUSÊNCIA TOTAL** | ✅ TikTok, Instagram, YouTube Shorts nativo | **MPT preenche gap crítico** |
| **Arquitetura** | Local-first, Docker, SQLite, Node.js 22 | Python 3.11+, Streamlit, FastAPI, Docker | **Compatível** - ambos containerizáveis |
| **API/Integração** | ✅ REST API, MCP, skills, webhooks | ✅ REST API (FastAPI), CLI, WebUI | **Integração nativa via API** |

---

## 🏗️ Arquitetura de Integração Proposta

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         ASSISTENTEPESOAL (ORQUESTRADOR)                     │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐       │
│  │  Research   │  │  Knowledge  │  │  Workforce  │  │  Scheduler  │       │
│  │  Pipeline   │  │    Hub      │  │  (Agents)   │  │  (Bots)     │       │
│  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘  └──────┬──────┘       │
│         │                │                │                │               │
│         └────────────────┼────────────────┼────────────────┘               │
│                          ▼                                                │
│              ┌───────────────────────┐                                   │
│              │   MONEYPRINTER TOOL   │  ← Nova ferramenta no JARVIS      │
│              │   (wrap MPT API)      │                                   │
│              └───────────┬───────────┘                                   │
└──────────────────────────┼────────────────────────────────────────────────┘
                           │ HTTP/JSON
                           ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│                        MONEYPRINTERTURBO (EXECUTOR DE MÍDIA)                │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐       │
│  │ Script Gen  │  │ Footage     │  │  TTS/Subs   │  │  Video Edit │       │
│  │ (LLM)       │  │ (Stock/AI)  │  │  (Multi)    │  │  (FFmpeg)   │       │
│  └─────────────┘  └─────────────┘  └─────────────┘  └──────┬──────┘       │
│                                                             │               │
│                              ┌─────────────┐  ┌─────────────┘               │
│                              │  Publisher  │  │                             │
│                              │ (TikTok/IG/ │  │                             │
│                              │  YT Shorts) │  │                             │
│                              └─────────────┘  │                             │
└────────────────────────────────────────────────┼────────────────────────────┘
                                                 │
                    ┌────────────────────────────┼────────────────────────────┐
                    ▼                            ▼                            ▼
            ┌───────────────┐            ┌───────────────┐            ┌───────────────┐
            │   TikTok      │            │   Instagram   │            │ YouTube       │
            │   (Creator    │            │   Reels       │            │ Shorts        │
            │   Marketplace)│            │               │            │               │
            └───────────────┘            └───────────────┘            └───────────────┘
```

---

## 🛠️ Implementação Técnica: 3 Fases

### FASE 1: Integração API Básica (Semana 1-2)
**Objetivo:** JARVIS chama MPT via API para gerar vídeos

#### 1.1 Adicionar MoneyPrinterTurbo como serviço no docker-compose.yml
```yaml
# docker-compose.yml - adicionar ao services:
moneyprinter:
  image: ghcr.io/harry0703/moneyprinterturbo:latest
  container_name: moneyprinter-turbo
  restart: unless-stopped
  ports:
    - "8501:8501"  # WebUI
    - "8080:8080"  # API
  volumes:
    - /opt/laytech-ai/MoneyPrinterTurbo/data:/app/data
    - /opt/laytech-ai/MoneyPrinterTurbo/config.toml:/app/config.toml:ro
  environment:
    - MPT_HOME=/app/data
    - CORS_ALLOWED_ORIGINS=http://assistente-pessoal:8090,https://jarvis.laytech.com.br
  networks:
    - CNC_APP_PROD_01
  healthcheck:
    test: ["CMD", "curl", "-f", "http://localhost:8080/health"]
    interval: 30s
    timeout: 10s
    retries: 3
```

#### 1.2 Criar ferramenta `moneyprinter_generate` em `server/tools.js`

> ⚠️ **Trecho histórico (proposta inicial).** A implementação real está em `server/moneyprinter.js`
> e `server/tools.js`: o endpoint é `POST /api/v1/videos`, o payload é `TaskVideoRequest`
> (`video_subject`, `video_script`, `video_aspect`, `video_source`, `voice_name`, `video_count`) e
> **não existe publicação** na API 1.3.10 (`publish_to`/`moneyprinter_publish` não são executáveis).

```javascript
// server/tools.js - adicionar ao TOOL_SCOPES
TOOL_SCOPES.moneyprinter_generate = "media:generate";

// Em callTool():
case "moneyprinter_generate": {
  const { topic, aspect_ratio = "9:16", language = "pt-BR", 
          voice_provider = "edge_tts", footage_source = "pexels",
          publish_targets = [] } = args;
  
  const response = await fetch("http://moneyprinter-turbo:8080/api/v1/videos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      video_subject: topic,
      video_aspect: aspect_ratio,
      video_language: language,
      voice_provider,
      footage_source,
      publish_to: publish_targets,
      // Herdar configurações do JARVIS (LLM provider, etc.)
      llm_provider: getActiveLLMProvider(principal),
      llm_model: getActiveLLMModel(principal)
    })
  });
  
  const result = await response.json();
  return { success: true, task_id: result.task_id, video_url: result.video_url };
}
```

#### 1.3 Adicionar escopo `media:generate` e rota no `server/index.js`
```javascript
// server/auth.js - adicionar escopo
SCOPES.push("media:generate");

// server/index.js - rota
route("POST", "/api/media/generate", "media:generate", 
  async ({ body, principal }) => callTool("moneyprinter_generate", body, principal));
```

### FASE 2: Orquestração Inteligente com Workforce (Semana 3-4)
**Objetivo:** Agentes JARVIS planejam, pesquisam e orquestram produção em lote

#### 2.1 Criar Agent Role "Video Content Strategist" no `/projeto`
```typescript
// src/routes/projeto.tsx - adicionar ao ROLE_TEMPLATES
video_strategist: {
  name: "Estrategista de Conteúdo em Vídeo",
  description: "Planeja calendário, pesquisa trends, define temas e orquestra produção",
  role: "orchestrator",
  icon: "Video",
  defaultTools: [
    "web_search", "remember", "recall", "moneyprinter_generate",
    "research", "document_search"
  ],
  defaultScopes: [
    "media:generate", "media:publish", "research", "memories:*"
  ],
  instructions: `Você é o Estrategista de Conteúdo em Vídeo para ${projectScope.name}.
Responsável por:
- Analisar trends no nicho (${projectScope.businessType})
- Pesquisar palavras-chave de alto CPM/engajamento
- Criar calendário editorial semanal
- Orquestrar produção em lote via MoneyPrinterTurbo
- Monitorar performance e otimizar
Publicar no TikTok, Instagram Reels, YouTube Shorts.
Sempre em português do Brasil.`,
}
```

#### 2.2 Bot de Produção Automatizada (server/bots.js)
```javascript
// Novo tipo de bot: "video_production"
const VIDEO_PRODUCTION_BOT = {
  type: "video_production",
  schedule: "0 6 * * *", // Todo dia 6h
  autonomy: "confirm", // Requer aprovação para publicar
  payload: {
    action: "generate_batch",
    count: 3,
    niche: "imobiliaria_df", // ou dinâmico baseado em project scope
    aspect_ratios: ["9:16", "16:9", "1:1"],
    publish_after_approval: true
  }
};
```

#### 2.3 Pipeline: Research → Script → Video → Publish
```javascript
// server/workforce.js - nova definição de workflow
const VIDEO_PRODUCTION_WORKFLOW = {
  name: "Produção de Vídeo Automatizada",
  steps: [
    { id: "research", tool: "research", prompt: "Trends da semana para {niche}" },
    { id: "topics", tool: "llm", prompt: "Extrair 5 tópicos de alto engajamento da pesquisa" },
    { id: "scripts", tool: "llm", prompt: "Gerar scripts para {topics} no formato MPT" },
    { id: "generate", tool: "moneyprinter_generate", forEach: "scripts" },
    { id: "review", tool: "approval", prompt: "Revisar vídeos gerados" },
    { id: "publish", tool: "moneyprinter_publish", forEach: "approved_videos" }
  ]
};
```

### FASE 3: Monetização e Escala (Semana 5-8)
**Objetivo:** Transformar pipeline em receita recorrente

#### 3.1 Módulo de Monetização (server/monetization.js - NOVO)
```javascript
// server/monetization.js
export const MONETIZATION_STRATEGIES = {
  youtube_shorts: {
    rpm_estimate: 0.01, // $0.01 por view (Shorts Fund)
    requirements: "1000 subs + 10M views/90d",
    auto_track: true
  },
  tiktok_creator_fund: {
    rpm_estimate: 0.02, // $0.02 por 1000 views
    requirements: "10k followers + 100k views/30d",
    auto_track: true
  },
  instagram_reels_bonus: {
    rpm_estimate: 0.05, // Variável
    requirements: "Convite only",
    auto_track: false
  },
  affiliate_marketing: {
    setup: "Links na bio + pinned comment",
    tracking: "UTM parameters per video",
    commission_rate: "5-30% por venda"
  },
  digital_products: {
    types: ["cursos", "templates", "prompts packs", "checklists"],
    delivery: "Gumroad, Hotmart, Kiwify",
    margin: "90%+"
  },
  client_services: {
    dfy_video: "R$ 500-2000/vídeo",
    channel_management: "R$ 3000-10000/mês",
    consulting: "R$ 500-1000/hora"
  }
};
```

#### 3.2 Dashboard de Receita (Frontend)
```typescript
// src/routes/monetizacao.tsx - Nova rota
interface RevenueMetrics {
  platform: "youtube" | "tiktok" | "instagram";
  views: number;
  estimated_revenue: number;
  cpm: number;
  affiliate_clicks: number;
  affiliate_sales: number;
  total_estimated: number;
}
```

#### 3.3 Agente de Otimização Contínua
```javascript
// Workforce agent: "Revenue Optimizer"
const REVENUE_OPTIMIZER = {
  role: "specialist",
  tools: ["web_search", "moneyprinter_generate", "api_analytics"],
  schedule: "0 2 * * 0", // Domingos 2h
  prompt: `Analise performance dos últimos 7 dias:
  - Quais tópicos/formatos geraram mais views/receita?
  - Quais horários de publicação performam melhor?
  - Quais CTAs convertem mais afiliados?
  - Ajuste estratégia para próxima semana.
  Gere relatório e atualize calendar do bot de produção.`
};
```

---

## 💡 Casos de Uso de Alto Valor (Ready-to-Deploy)

### 1. **Canal "Imobiliária DF Insights" (Nicho do Projeto Exemplo)**
```
Tópicos semanais automatizados:
- Segunda: "Valor do m² em {bairro} esta semana"
- Terça: "Como financiar imóvel com renda de R$ X"
- Quarta: "Melhores bairros para investir em 2025"
- Quinta: "Erros que compradores cometem"
- Sexta: "Tour virtual: {empreendimento}"
- Sábado: "Perguntas da semana respondidas"
- Domingo: "Resumo do mercado + previsão"

Estimativa: 21 vídeos/semana × 3 plataformas = 63 posts/semana
Receita projetada (6 meses): R$ 3.000-15.000/mês
```

### 2. **Canal "IA para Negócios Locais" (Meta-Nicho)**
```
Público: Donos de pequenos negócios no Brasil
Produto: "Como usar IA para economizar 20h/semana"
Afiliados: Ferramentas IA (Notion, Zapier, Make, etc.)
Curso: "Automação com JARVIS + MoneyPrinter" - R$ 497
```

### 3. **Serviço "Done-for-You" para Corretores/Imobiliárias**
```
Pacote Básico: R$ 1.500/mês
- 15 Shorts/Reels/Shorts por mês
- Roteiros personalizados para imóveis
- Publicação automática
- Relatório mensal

Pacote Premium: R$ 3.500/mês
- Tudo do Básico +
- 30 vídeos/mês
- Gestão de tráfego pago (R$ 500 crédito incluso)
- Landing pages para captação
- CRM integration
```

---

## 🔐 Considerações de Segurança e Conformidade

### Auditoria (alinhamento com JARVIS v1.11.0)
| Requisito JARVIS | Implementação MPT | Status |
|------------------|-------------------|--------|
| Local-first | ✅ Docker local, sem cloud obrigatório | ✅ |
| Isolamento multi-admin | ⚠️ MPT single-user; resolver com workspaces | 🔄 |
| Aprovação D9 | ✅ Bot autonomy="confirm" + approval tool | ✅ |
| Ownership | ✅ Tabelas ownership no JARVIS rastreiam tasks | ✅ |
| Secrets encrypted | ✅ JARVIS encrypta API keys; MPT usa config.toml | ⚠️ Sync needed |
| Rate limiting | ✅ JARVIS rate-limit.js protege chamadas MPT | ✅ |
| CSP/Headers | ✅ JARVIS proxy adiciona headers | ✅ |

### Ações Necessárias
1. **Sync de secrets:** JARVIS `global_settings.integrations.moneyprinter` → MPT `config.toml`
2. **Workspace isolation:** MPT suporta `MPT_HOME` por usuário; mapear para `data/moneyprinter/{admin_id}/`
3. **Audit trail:** Log todas as gerações/publicações em `audit` table com `resource_type: "media_task"`

---

## 📊 ROI Projetado

| Métrica | Conservador | Realista | Otimista |
|---------|-------------|----------|----------|
| **Setup inicial** | 40h | 20h | 10h |
| **Custo/mês (APIs + Infra)** | R$ 300 | R$ 500 | R$ 800 |
| **Vídeos/semana** | 21 | 42 | 84 |
| **Views/mês (acumulado 6m)** | 50k | 200k | 1M |
| **Receita Ads (6m)** | R$ 500 | R$ 3.000 | R$ 15.000 |
| **Receita Afiliados (6m)** | R$ 1.000 | R$ 5.000 | R$ 20.000 |
| **Receita Serviços (6m)** | R$ 3.000 | R$ 10.000 | R$ 30.000 |
| **TOTAL 6 MESES** | **R$ 4.500** | **R$ 18.000** | **R$ 65.000** |
| **ROI (6m)** | **1.500%** | **6.000%** | **21.000%** |

---

## 🚀 Plano de Ação Imediato (Próximos 7 Dias)

### Dia 1-2: Setup e Validação
- [ ] Clonar MoneyPrinterTurbo em `/opt/laytech-ai/MoneyPrinterTurbo`
- [ ] `docker compose -f docker-compose.release.yml up` 
- [ ] Testar API: `curl http://localhost:8081/api/v1/videos -d '{"video_subject":"teste"}'`
- [ ] Verificar WebUI em `http://localhost:8501`

### Dia 3-4: Integração Básica
- [ ] Adicionar serviço `moneyprinter` no `docker-compose.yml` do JARVIS
- [ ] Criar ferramenta `moneyprinter_generate` em `server/tools.js`
- [ ] Adicionar escopo `media:generate` em `server/auth.js`
- [ ] Testar chamada via JARVIS chat: "Gere um vídeo sobre 'como financiar imóvel'"

### Dia 5-6: Orquestração
- [ ] Adicionar role "Video Content Strategist" no `/projeto`
- [ ] Criar bot de produção diária
- [ ] Testar pipeline: Research → Topics → Scripts → Generate

### Dia 7: Monetização Básica
- [ ] Configurar contas TikTok/Instagram/YouTube no MPT
- [ ] Testar publicação automática
- [ ] Criar primeiro calendário editorial para "Imobiliária DF"

---

## 📁 Arquivos a Criar/Modificar

### Novos Arquivos
```
server/moneyprinter.js          # Cliente API MPT
server/monetization.js          # Módulo de receita
server/tools/moneyprinter.ts    # Tipos TypeScript
src/routes/monetizacao.tsx      # Dashboard receita
src/components/VideoPreview.tsx # Preview no chat
docs/MONEYPRINTER_INTEGRACAO.md # Documentação técnica
```

### Arquivos a Modificar
```
docker-compose.yml              # + serviço moneyprinter
server/tools.js                 # + moneyprinter_generate
server/auth.js                  # + escopo media:generate
server/index.js                 # + rota /api/media/generate
server/bots.js                  # + tipo video_production
server/workforce.js             # + workflow de vídeo
src/routes/projeto.tsx          # + role Video Strategist
src/lib/bridge.ts               # + tipagem moneyprinter_generate
.env.example                    # + variáveis MPT
```

---

## ⚡ Quick Wins (Implementar Esta Semana)

1. **Edge TTS Grátis** - Zero custo de voz, qualidade excelente PT-BR
2. **Pexels/Pixabay Grátis** - Footage HD sem custo, API key gratuita
3. **CLI Batch** - `python cli.py --batch-file tasks.json` para produção em lote
4. **Google Colab** - Testar sem instalar nada: [Colab Link](https://colab.research.google.com/github/harry0703/MoneyPrinterTurbo/blob/main/docs/MoneyPrinterTurbo.ipynb)
5. **WebUI para Config** - Configurar API keys visualmente antes de automatizar

---

## 🎯 Conclusão: Por Que Esta Integração É Estratégica

1. **Preenche o Gap #1 da Auditoria** - Camada de mídia + publicação social
2. **Zero Concorrência Direta** - JARVIS é o único assistente local-first com workforce + research + video generation integrado
3. **Receita Passiva Real** - Pipeline 24/7: Research → Generate → Publish → Monetize
4. **Escalável** - Um JARVIS gerencia N canais, M nichos, K clientes
5. **Defensável** - Combinação única de: RAG local + Agentes persistentes + Multi-LLM + Video AI + Publicação nativa
6. **Sinergia Técnica** - Ambos Python/Node, Docker, local-first, multi-provider

**Ação Recomendada:** Iniciar **FASE 1 imediatamente**. O MoneyPrinterTurbo roda em 5 min via Docker. A integração API é ~200 linhas de código. Em 1 semana você tem pipeline funcional gerando conteúdo.

---

**Documento gerado em:** 2026-11-08  
**Baseado em:** Auditoria JARVIS v1.11.0 + MoneyPrinterTurbo README-en.md + Análise de mercado creator economy 2026