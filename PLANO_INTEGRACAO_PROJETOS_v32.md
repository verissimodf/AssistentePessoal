# Plano de Integração Atualizado: Projetos Externos no AssistentePessoal (J.A.R.V.I.S.) v32

**Data:** 2026-11-08  
**Versão do Schema:** v32 (Build 1.11.0)  
**Arquitetura:** Local-first, SQLite, Node 22, React/TypeScript frontend (TanStack Router)  
**Baseado em:** Análise completa do estado atual + 9 projetos GitHub

---

## 1. Resumo Executivo Atualizado

O **AssistentePessoal (JARVIS) v32** já possui funcionalidades significativas que cobrem partes do que os 9 projetos externos oferecem. Este documento **atualizado** foca no que **ainda falta** integrar, evitando duplicação de esforço.

### ✅ Já Implementado no v32 (Build 1.11.0)

| Funcionalidade | Status | Arquivos/Componentes |
|----------------|--------|---------------------|
| **Computer Use Tool** (Fase 5) | ✅ Completo | `computer.tsx`, `computer-use.js`, `computer-use-service.py`, `computer-ui.ts` |
| **Cost Dashboard (FinOps)** | ✅ Completo | `custos.tsx`, `/api/cost/*`, migração v31 `cost_entries` |
| **Project/Business Scope** (`/projeto`) | ✅ Completo | `projeto.tsx` (59KB), 8 templates pré-configurados |
| **MoneyPrinterTurbo Integration** | ✅ Completo | `moneyprinter.js`, tools `moneyprinter_*`, role `video_strategist` |
| **Workforce Agents** | ✅ Completo | `workforce.js`, `workforce.tsx`, bridge functions |
| **Security Hardening** | ✅ Completo | 15 findings (F-001 a F-019), rate limit, CSP, audit gate v32 |
| **Service Token Expiry** | ✅ Completo | Migração v29, 90 dias default |
| **OpenTelemetry v3** | ✅ Completo | `telemetry.js`, lazy loading dual v1/v3 |
| **Browser Automation (Playwright)** | ✅ Candidata v1.9.3 | `browser.js`, broker/worker separados, aprovação D9 |
| **Video Generation Pipeline** | ✅ Parcial | MoneyPrinterTurbo + role `video_strategist` no `/projeto` |

---

## 2. Gap Analysis: O que falta dos 9 Projetos

### 2.1 YouTube Agent Skills (Jakeschincariol/youtube-agent-skill) — **FALTA 100%**
- 11 skills: yt-viral, yt-script, yt-seo, yt-retention, yt-chapters, yt-shorts, yt-audit, yt-plan, yt-package, yt-edit, yt-comment
- Metodologia "múltiplo sobre mediana do canal" + 21 fórmulas de hooks
- **Nenhuma skill YouTube existe no hub global atual**

### 2.2 Instagram Agent Skills (Jakeschincariol/instagram-agent-skill) — **FALTA 100%**
- 13 skills: ig-viral, ig-reel, ig-story, ig-carousel, ig-caption, ig-plan, ig-repurpose, ig-audit, ig-profile, ig-comment, ig-reply, ig-dm, ig-human
- Metodologia "outlier multiple" + 26 fórmulas de hooks
- Swipe file colaborativo
- **Nenhuma skill Instagram existe no hub global atual**

### 2.3 Replica Skills (Jakeschincariol/replica-skill) — **FALTA 100%**
- 11 skills: replica-recon, replica-architect, replica-design, replica-build, replica-backend, replica-test, replica-deploy, replica-diff, replica-brand, replica-entrepreneur, replica-launch
- Metodologia "clean room" + feature matrix CSV
- **Nenhuma skill Replica existe no hub global atual**

### 2.4 Cap (CapSoftware/Cap) — **PARCIAL (MoneyPrinter existe, mas Cap não)**
- Gravador de tela nativo (Rust/GPUI) + editor Studio Mode
- Instant Mode (upload durante gravação) + Studio Mode (edição local)
- Self-hosted com Docker Compose, S3-compatível
- **MoneyPrinterTurbo já integrado, mas Cap é para tutoriais/demos, não geração IA**

### 2.5 OpenHiggsfield (wide-trace/open-higgsfield) — **FALTA 100%**
- Studio de geração imagem/vídeo com 38 modelos (8 imagem, 30 vídeo)
- Catálogo declarativo por modelo, media inputs por role
- Gallery com 4 scopes, selection mode, batch generation
- **MoneyPrinterTurbo faz geração de vídeo, mas OpenHiggsfield é studio unificado multi-modelo**

### 2.6 Cal.diy (calcom/cal.diy) — **FALTA 100%**
- Agendamento self-hosted 100% MIT (fork do Cal.com)
- Next.js + tRPC + Prisma + PostgreSQL + Daily.co
- **`calendar.js` existe no server mas não usa Cal.diy como backend**

### 2.7 Chatwoot (chatwoot/chatwoot) — **FALTA 100%**
- Plataforma omnichannel (Live chat, Email, WhatsApp, Instagram, Twitter, SMS, Telegram)
- Rails + React + PostgreSQL + Redis + Sidekiq
- **`comms.js` suporta Telegram/WhatsApp/Signal mas não centraliza via Chatwoot**

### 2.8 adewaskar/jarvis — **PARCIAL (UI Holográfica + Voice Pipeline FALTAM)**
- Interface holográfica (React + Three.js + GLSL) — **NÃO EXISTE no v32**
- Voice pipeline: Wake word "Hey Jarvis" + VAD local + STT/TTS tiers — **NÃO EXISTE**
- UI control tools (`ui_theme`, `ui_reactor`, `ui_orbit`, etc.) — **NÃO EXISTEM**
- Boot sequence Iron Man com áudio — **NÃO EXISTE**
- Bridge WebSocket (porta 8787) — **NÃO EXISTE** (v32 usa HTTP polling)

### 2.9 AppFlowy (AppFlowy-IO/AppFlowy) — **FALTA 100%**
- Workspace colaborativo AI-first (Flutter + Rust)
- Kanban, databases, docs, wikis, calendários
- AGPLv3, self-hosted
- **`documents.js` + `knowledge.js` existem mas não são workspace unificado estilo Notion**

---

## 3. Arquitetura de Integração Atualizada

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         J.A.R.V.I.S. v32 CORE                                │
│  ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐              │
│  │  Workforce      │  │  Global Skills  │  │  Tools (32)     │              │
│  │  (Agents)       │  │  Hub            │  │  (TOOL_DEFS)    │              │
│  └────────┬────────┘  └────────┬────────┘  └────────┬────────┘              │
│           │                    │                    │                        │
│           ▼                    ▼                    ▼                        │
│  ┌─────────────────────────────────────────────────────────────────────┐    │
│  │                    INTEGRATION LAYER (v32 EXISTING)                  │    │
│  │  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌────────────┐  │    │
│  │  │ Computer Use │ │ Cost Dashboard│ │ Project Scope│ │ MoneyPrinter│  │    │
│  │  │ (Fase 5)     │ │ (FinOps)     │ │ (/projeto)   │ │ Turbo      │  │    │
│  │  └──────────────┘ └──────────────┘ └──────────────┘ └────────────┘  │    │
│  └─────────────────────────────────────────────────────────────────────┘    │
│                              │                                              │
│         ┌────────────────────┼────────────────────┐                        │
│         ▼                    ▼                    ▼                        │
│  ┌─────────────┐      ┌─────────────┐      ┌─────────────┐                │
│  │  SQLite     │      │  File Store │      │  Ext APIs   │                │
│  │  (v32)      │      │  (S3/Local) │      │  (MCP/HTTP) │                │
│  └─────────────┘      └─────────────┘      └─────────────┘                │
└─────────────────────────────────────────────────────────────────────────────┘
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
    ┌─────────────────┐ ┌──────────────┐ ┌──────────────┐
    │ SKILLS TO ADD   │ │ SERVICES TO  │ │ UI TO ADD    │
    │ (Global Hub)    │ │ DEPLOY       │ │ (Frontend)   │
    ├─────────────────┤ ├──────────────┤ ├──────────────┤
    │ YouTube (11)    │ │ Cap          │ │ Holographic  │
    │ Instagram (13)  │ │ OpenHiggsfield│ │ Reactor      │
    │ Replica (11)    │ │ Cal.diy      │ │ Voice Pipeline│
    │                 │ │ Chatwoot     │ │ UI Tools     │
    │                 │ │ AppFlowy     │ │ Boot Sequence│
    └─────────────────┘ └──────────────┘ └──────────────┘
```

---

## 4. Plano de Implementação Priorizado (O que REALMENTE falta)

### FASE 1: Social Media Intelligence Skills — **ALTA PRIORIDADE** (Semanas 1-4)

> **Nada disso existe no v32.** O `/projeto` tem templates para imobiliária mas **zero skills** de YouTube/Instagram.

#### 4.1 YouTube Skills Pack (11 skills)
```bash
~/.agent-skills/skills/youtube/
├── yt-viral/       # Análise viral por múltiplo/mediana + 21 formulas
├── yt-script/      # Geração de roteiros
├── yt-seo/         # SEO otimização
├── yt-retention/   # Análise retenção
├── yt-chapters/    # Capítulos automáticos
├── yt-shorts/      # Shorts strategy
├── yt-audit/       # Auditoria canal
├── yt-plan/        # Planejamento conteúdo
├── yt-package/     # Pacote completo
├── yt-edit/        # Edição assistida
└── yt-comment/     # Gestão comentários
```

**Integração:**
- Skills vão para `~/.agent-skills/skills/youtube/`
- Cada skill → `AgentDefinition` (role: specialist)
- Tools: `fetch_url`, `web_search`, `run_command` (yt-dlp), `document_search`
- Scopes: `web:read`, `shell:read`, `documents:read`
- **Integração com `video_strategist` role do `/projeto`** — o estrategista usa as skills YouTube

#### 4.2 Instagram Skills Pack (13 skills)
```bash
~/.agent-skills/skills/instagram/
├── ig-viral/       # Pesquisa viral por outlier multiple + 26 formulas
├── ig-reel/        # Criação Reels
├── ig-story/       # Stories
├── ig-carousel/    # Carousels
├── ig-caption/     # Legendas
├── ig-plan/        # Planejamento
├── ig-repurpose/   # Reaproveitamento cross-platform
├── ig-audit/       # Auditoria perfil
├── ig-profile/     # Otimização perfil
├── ig-comment/     # Comentários
├── ig-reply/       # Respostas
├── ig-dm/          # Direct messages
└── ig-human/       # Humanização
```

**Integração:**
- `ig-viral` usa `browser_action` (Playwright) para coleta supervisionada
- Swipe file em `data/instagram/swipe.md`
- Corpus secundário: YouTube Shorts via `fetch_url` + yt-dlp
- **Integração com `video_strategist` e `marketing` roles do `/projeto`**

#### 4.3 Replica Skills Pack (11 skills)
```bash
~/.agent-skills/skills/replica/
├── replica-recon/      # Reconhecimento/engineering reverso
├── replica-architect/  # Arquitetura
├── replica-design/     # Design system
├── replica-build/      # Build clean room
├── replica-backend/    # Backend
├── replica-test/       # Testes E2E
├── replica-deploy/     # Deploy
├── replica-diff/       # Diff visual (pixelmatch)
├── replica-brand/      # Brand guidelines
├── replica-entrepreneur/# Strategy
└── replica-launch/     # Launch checklist
```

**Integração:**
- Workspace isolado: `~/.jarvis/workspace/replica/`
- Pipeline: recon → architect → design → build → test → deploy
- Feature matrix CSV em `data/replica/features.csv`
- `replica-test` usa `computer_use` (já existe no v32!) para E2E
- `replica-diff` compara screenshots

---

### FASE 2: Media Generation & Recording Services — **MÉDIA PRIORIDADE** (Semanas 4-7)

#### 4.4 Cap Screen Recorder Service
> **MoneyPrinterTurbo já existe para geração IA. Cap é para GRAVAÇÃO DE TELA (tutoriais, demos, bug reports).**

```yaml
# docker-compose.cap.yml
services:
  cap-web:
    image: capsoftware/cap:latest
    ports: ["3001:3000"]
    environment:
      - CAP_URL=http://localhost:3001
      - S3_ENDPOINT=http://minio:9000
      - S3_BUCKET=cap-recordings
    depends_on: [cap-db, minio]
```

**Nova Tool `cap_record`:**
```typescript
cap_record: {
  description: "Grava tela via Cap (Instant ou Studio mode)",
  params: {
    mode: "instant | studio",
    audio: "boolean",
    camera: "boolean",
    duration_max: "number",
    output: "link | file | both",
    title: "string",
    description: "string"
  }
}
```

**Uso:** Tutoriais de como usar o JARVIS, demos de features, bug reports, onboarding.

#### 4.5 OpenHiggsfield Studio Service
> **Complementa MoneyPrinterTurbo. MoneyPrinter = vídeo completo com script/TTS/edição. OpenHiggsfield = geração pura de assets (imagem/vídeo) multi-modelo.**

```yaml
# docker-compose.higgsfield.yml
services:
  higgsfield:
    image: wide-trace/open-higgsfield:latest
    ports: ["3002:3000"]
    environment:
      - HF_API_BASE_URL=https://api.higgsfield.ai
      - OPEN_HIGGSFIELD_READ_WRITE_TOKEN=${HIGGSFIELD_BLOB_TOKEN}
```

**Novas Tools:**
```typescript
higgsfield_generate: {
  description: "Gera imagem/vídeo via OpenHiggsfield Studio (38 modelos)",
  params: {
    model_id: "string",        // do catálogo: kling-3-pro, seedance-2.5, flux, ideogram, etc.
    prompt: "string",
    settings: "object",        // aspect_ratio, resolution, duration, audio, batch_size
    media_inputs: "object",    // start_frame, end_frame, reference_images, video, audio
    batch_size: "number",
    wait_for_completion: "boolean"
  }
}

higgsfield_gallery: {
  description: "Gerencia gallery: listar, favoritar, reusar, bulk download",
  params: {
    action: "list | favorite | reuse | delete | download",
    scope: "image | video | assets | favorites",
    ids: "string[]"
  }
}
```

**Integração com MoneyPrinter:** Assets gerados no Higgsfield → usados como footage no MoneyPrinter.

---

### FASE 3: Infrastructure Services — **MÉDIA/BAIXA PRIORIDADE** (Semanas 7-10)

#### 4.6 Cal.diy Scheduling
> **`calendar.js` existe mas não usa Cal.diy. Cal.diy = backend de agendamento self-hosted completo.**

```yaml
# docker-compose.cal.yml
services:
  caldiy:
    image: calcom/cal.diy:latest
    ports: ["3003:3000"]
    environment:
      - DATABASE_URL=postgresql://postgres:postgres@caldiy-db:5432/caldiy
      - NEXTAUTH_SECRET=${NEXTAUTH_SECRET}
      - CALENDSO_ENCRYPTION_KEY=${CALENDSO_ENCRYPTION_KEY}
    depends_on: [caldiy-db]
```

**Estender `calendar.js` para usar Cal.diy API:**
- Tool `schedule_meeting` cria eventos via Cal.diy
- Webhook → `jobs.js` para notificações proativas
- Integração com `/projeto` → agentes de `support`/`sales` agendam visitas

#### 4.7 Chatwoot Support Platform
> **`comms.js` suporta canais individuais. Chatwoot = inbox unificado omnichannel.**

```yaml
# docker-compose.chatwoot.yml
services:
  chatwoot:
    image: chatwoot/chatwoot:latest
    ports: ["3004:3000"]
    environment:
      - RAILS_ENV=production
      - POSTGRES_HOST=chatwoot-db
      - REDIS_URL=redis://chatwoot-redis:6379
    depends_on: [chatwoot-db, chatwoot-redis]
```

**Nova Tool `support_triage`:**
```typescript
support_triage: {
  description: "Gerencia conversas no Chatwoot",
  params: {
    action: "list | reply | assign | label | close | search",
    conversation_id: "string",
    message: "string",
    assignee_id: "number",
    labels: "string[]"
  }
}
```

**Integração:** JARVIS como bot/agente no Chatwoot + RAG via `knowledge.js` na knowledge base.

#### 4.8 AppFlowy Workspace
> **`documents.js` + `knowledge.js` = RAG. AppFlowy = workspace colaborativo estilo Notion com UI rica.**

```yaml
# docker-compose.appflowy.yml
services:
  appflowy:
    image: appflowy/appflowy:latest
    ports: ["3005:8080"]
```

**Tools básicas + Embed iframe no painel:**
- `appflowy_create_page`, `appflowy_query_db`, `appflowy_ai_summary`
- Embed do editor no painel para edição rica
- Rust core compilado como library nativa (FFI via Node addon) — opcional

---

### FASE 4: UI Holográfica + Voice Pipeline — **ALTA PRIORIDADE UX** (Semanas 1-3, PARALELO)

> **Crítico para experiência "JARVIS real". O adewaskar/jarvis tem tudo isso pronto para adaptar.**

#### 4.9 Voice Pipeline (de adewaskar/jarvis)
```typescript
// Em voice.js + multimodal.js
// VAD local (energy-based) → barge-in nativo
// STT Tier 1: ElevenLabs Scribe (se ELEVENLABS_API_KEY)
// STT Tier 2: browser SpeechRecognition (fallback)
// TTS Tier 1: ElevenLabs voice
// TTS Tier 2: browser speechSynthesis (fallback)
// Wake word: "Hey Jarvis"
// Health endpoint: /health → {ok, tts, stt}
```

#### 4.10 Holographic UI Components
```tsx
// src/ui/Reactor.tsx      // Three.js + GLSL arc reactor
// src/ui/Boot.tsx         // 4-beat Iron Man sequence
// src/ui/HUD.tsx          // .hud-* design system + DOMPurify
// public/audio/boot-music.mp3
```

#### 4.11 UI Control Tools (adicionar ao TOOL_DEFS)
```typescript
ui_theme, ui_reactor, ui_orbit, ui_chrome, ui_effect, ui_screen, ui_reset
```

#### 4.12 Bridge WebSocket (porta 8787)
- Substitui HTTP polling por WebSocket para tempo real
- Spawna Claude Code CLI headless via Agent SDK
- Policy gate `decideTool()` para read-only vs writes

---

## 5. Especificação Técnica: Novas Tabelas (Migrações v33+)

```sql
-- Skills instaladas do hub global
CREATE TABLE installed_skills (
  id TEXT PRIMARY KEY,
  skill_id TEXT NOT NULL,        -- ex: "youtube/yt-viral"
  name TEXT NOT NULL,
  version TEXT,
  source TEXT,                   -- "github", "local", "marketplace"
  path TEXT NOT NULL,
  catalog_version TEXT,
  installed_at INTEGER NOT NULL,
  updated_at INTEGER,
  enabled INTEGER DEFAULT 1,
  metadata TEXT
);

-- Swipe files (Instagram/YouTube)
CREATE TABLE swipe_files (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL,        -- "instagram", "youtube"
  niche TEXT,
  accounts TEXT,                 -- JSON array
  entries TEXT,                  -- JSON array
  formulas TEXT,                 -- JSON: formula_id -> count
  created_at INTEGER NOT NULL,
  updated_at INTEGER
);

-- Replica projects
CREATE TABLE replica_projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  target_url TEXT,
  recon_md TEXT,
  architecture_md TEXT,
  design_dir TEXT,
  features_csv TEXT,
  build_log_md TEXT,
  status TEXT,                   -- "recon", "architect", "design", "build", "test", "deploy", "done"
  current_screen TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  owner_admin_id TEXT NOT NULL,
  FOREIGN KEY (owner_admin_id) REFERENCES admins(id)
);

-- Cap recordings
CREATE TABLE cap_recordings (
  id TEXT PRIMARY KEY,
  task_id TEXT,
  mode TEXT,                     -- "instant", "studio"
  title TEXT,
  description TEXT,
  share_url TEXT,
  file_path TEXT,
  duration_seconds INTEGER,
  transcript TEXT,
  ai_summary TEXT,
  chapters TEXT,                 -- JSON
  created_at INTEGER NOT NULL,
  owner_admin_id TEXT NOT NULL,
  FOREIGN KEY (owner_admin_id) REFERENCES admins(id)
);

-- Higgsfield generations
CREATE TABLE higgsfield_generations (
  id TEXT PRIMARY KEY,
  request_id TEXT,
  model_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  settings TEXT,
  media_inputs TEXT,
  results TEXT,
  batch_index INTEGER,
  status TEXT,                   -- "pending", "running", "completed", "failed"
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  owner_admin_id TEXT NOT NULL,
  FOREIGN KEY (owner_admin_id) REFERENCES admins(id)
);

-- Cal.diy bookings
CREATE TABLE caldiy_bookings (
  id TEXT PRIMARY KEY,
  caldiy_uid TEXT UNIQUE,
  event_type_id TEXT,
  attendee_name TEXT,
  attendee_email TEXT,
  start_time INTEGER,
  end_time INTEGER,
  time_zone TEXT,
  status TEXT,                   -- "pending", "confirmed", "cancelled", "completed"
  metadata TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  owner_admin_id TEXT NOT NULL,
  FOREIGN KEY (owner_admin_id) REFERENCES admins(id)
);

-- Chatwoot conversations
CREATE TABLE chatwoot_conversations (
  id TEXT PRIMARY KEY,
  chatwoot_id INTEGER UNIQUE,
  contact_name TEXT,
  contact_email TEXT,
  channel_type TEXT,             -- "web", "whatsapp", "instagram", etc.
  status TEXT,                   -- "open", "pending", "resolved", "snoozed"
  assignee_id INTEGER,
  labels TEXT,
  last_message_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER,
  owner_admin_id TEXT NOT NULL,
  FOREIGN KEY (owner_admin_id) REFERENCES admins(id)
);
```

---

## 6. Variáveis de Ambiente Novas (`.env.example`)

```bash
# ============ VOICE & UI (adewaskar/jarvis) ============
JARVIS_BRIDGE_PORT=8787
JARVIS_BRIDGE_HOST=127.0.0.1
JARVIS_MODEL=claude-opus-5
JARVIS_EFFORT=medium
JARVIS_ALLOW_WRITES=0
JARVIS_MCP_SERVERS=
JARVIS_ACCOUNT_CONNECTORS=0
JARVIS_DISABLE=
JARVIS_ALLOWED_ORIGINS=
JARVIS_ALLOW_NO_ORIGIN=0
JARVIS_WORKSPACE=~/.jarvis/workspace
JARVIS_FILE_ROOTS=
JARVIS_KEEP_TRANSCRIPTS=0
JARVIS_CLAUDE_EXECUTABLE=
JARVIS_CHROME_PIPE=
JARVIS_DEBUG=0
JARVIS_VOICE_ID=
ELEVENLABS_API_KEY=

# ============ CAP SCREEN RECORDER ============
CAP_SERVER_URL=http://localhost:3001
CAP_S3_ENDPOINT=http://localhost:9000
CAP_S3_BUCKET=cap-recordings
CAP_S3_ACCESS_KEY=
CAP_S3_SECRET_KEY=

# ============ OPENHIGGSFIELD ============
HIGGSFIELD_SERVER_URL=http://localhost:3002
HIGGSFIELD_API_BASE_URL=https://api.higgsfield.ai
HIGGSFIELD_BLOB_TOKEN=

# ============ CAL.DIY ============
CALDIY_SERVER_URL=http://localhost:3003
CALDIY_API_KEY=

# ============ CHATWOOT ============
CHATWOOT_SERVER_URL=http://localhost:3004
CHATWOOT_API_TOKEN=
CHATWOOT_ACCOUNT_ID=

# ============ APPFLOWY ============
APPFLOWY_SERVER_URL=http://localhost:3005

# ============ GLOBAL SKILLS HUB ============
JARVIS_GLOBAL_SKILLS_DIR=~/.agent-skills
```

---

## 7. Docker Compose Unificado (Serviços Externos)

```yaml
# docker-compose.external.yml
version: '3.8'

services:
  # Cap Screen Recorder
  cap-web:
    image: capsoftware/cap:latest
    ports: ["3001:3000"]
    environment:
      - CAP_URL=http://localhost:3001
      - DATABASE_URL=postgresql://postgres:postgres@cap-db:5432/cap
      - S3_ENDPOINT=http://minio:9000
      - S3_BUCKET=cap
      - S3_ACCESS_KEY=minioadmin
      - S3_SECRET_KEY=minioadmin
    depends_on: [cap-db, minio]
    volumes: [cap-data:/app/data]

  cap-db:
    image: postgres:16
    environment:
      - POSTGRES_PASSWORD=postgres
      - POSTGRES_DB=cap
    volumes: [cap-db-data:/var/lib/postgresql/data]

  minio:
    image: minio/minio:latest
    command: server /data --console-address ":9001"
    ports: ["9000:9000", "9001:9001"]
    environment:
      - MINIO_ROOT_USER=minioadmin
      - MINIO_ROOT_PASSWORD=minioadmin
    volumes: [minio-data:/data]

  # OpenHiggsfield
  higgsfield:
    image: wide-trace/open-higgsfield:latest
    ports: ["3002:3000"]
    environment:
      - HF_API_BASE_URL=https://api.higgsfield.ai
      - OPEN_HIGGSFIELD_READ_WRITE_TOKEN=${HIGGSFIELD_BLOB_TOKEN}

  # Cal.diy
  caldiy:
    image: calcom/cal.diy:latest
    ports: ["3003:3000"]
    environment:
      - DATABASE_URL=postgresql://postgres:postgres@caldiy-db:5432/caldiy
      - NEXTAUTH_SECRET=${NEXTAUTH_SECRET}
      - CALENDSO_ENCRYPTION_KEY=${CALENDSO_ENCRYPTION_KEY}
    depends_on: [caldiy-db]

  caldiy-db:
    image: postgres:16
    environment:
      - POSTGRES_PASSWORD=postgres
      - POSTGRES_DB=caldiy
    volumes: [caldiy-db-data:/var/lib/postgresql/data]

  # Chatwoot
  chatwoot:
    image: chatwoot/chatwoot:latest
    ports: ["3004:3000"]
    environment:
      - RAILS_ENV=production
      - POSTGRES_HOST=chatwoot-db
      - POSTGRES_PASSWORD=postgres
      - REDIS_URL=redis://chatwoot-redis:6379
      - SECRET_KEY_BASE=${CHATWOOT_SECRET}
    depends_on: [chatwoot-db, chatwoot-redis]

  chatwoot-db:
    image: postgres:16
    environment:
      - POSTGRES_PASSWORD=postgres
      - POSTGRES_DB=chatwoot
    volumes: [chatwoot-db-data:/var/lib/postgresql/data]

  chatwoot-redis:
    image: redis:7-alpine
    volumes: [chatwoot-redis-data:/data]

  # AppFlowy
  appflowy:
    image: appflowy/appflowy:latest
    ports: ["3005:8080"]
    environment:
      - DATABASE_URL=postgresql://postgres:postgres@appflowy-db:5432/appflowy
    depends_on: [appflowy-db]

  appflowy-db:
    image: postgres:16
    environment:
      - POSTGRES_PASSWORD=postgres
      - POSTGRES_DB=appflowy
    volumes: [appflowy-db-data:/var/lib/postgresql/data]

volumes:
  cap-data:
  cap-db-data:
  minio-data:
  caldiy-db-data:
  chatwoot-db-data:
  chatwoot-redis-data:
  appflowy-db-data:
```

---

## 8. Cronograma Atualizado (12 Semanas)

| Semana | Fase | Entregáveis | Nota |
|--------|------|-------------|------|
| 1-2 | 4.9-4.12 | Voice Pipeline + Holographic UI + Bridge WS | **Paralelo**, maior impacto UX |
| 3-4 | 4.1-4.2 | YouTube (11) + Instagram (13) Skills | Global Skills Hub |
| 4-5 | 4.3 | Replica (11) Skills | Workspace isolado |
| 5-6 | 4.4 | Cap Service + `cap_record` tool | Tutoriais/demos |
| 6-7 | 4.5 | OpenHiggsfield Service + tools | Assets multi-modelo |
| 7-8 | 4.6 | Cal.diy + estender `calendar.js` | Agendamento |
| 8-9 | 4.7 | Chatwoot + `support_triage` | Suporte unificado |
| 9-10 | 4.8 | AppFlowy + tools + embed | Workspace Notion-like |
| 10-11 | - | Testes E2E, migrações v33-v38 | Schema updates |
| 11-12 | - | Documentação, polimento, release | v32 → v33+ |

**Total: 12 semanas** (Fase 1 UX roda em paralelo com Fase 2 Skills)

---

## 9. Próximos Passos Imediatos (Esta Semana)

1. **Clonar os 3 repos de skills** e popular `~/.agent-skills/`:
   ```bash
   git clone https://github.com/Jakeschincariol/youtube-agent-skill ~/.agent-skills/src/youtube
   git clone https://github.com/Jakeschincariol/instagram-agent-skill ~/.agent-skills/src/instagram
   git clone https://github.com/Jakeschincariol/replica-skill ~/.agent-skills/src/replica
   # Copiar cada skill para ~/.agent-skills/skills/<categoria>/<skill>/
   # Atualizar catalog.json
   ```

2. **Implementar Voice Pipeline + Holographic UI** (maior impacto UX, base do adewaskar/jarvis)

3. **Deploy Cap + Higgsfield em staging** para testar tools

4. **Escrever testes** para cada skill/tool seguindo padrão `tests/*.test.mjs`

---

## 10. Referências

### Projetos Externos (9)
- [YouTube Agent Skills](https://github.com/Jakeschincariol/youtube-agent-skill) — 11 skills
- [Instagram Agent Skills](https://github.com/Jakeschincariol/instagram-agent-skill) — 13 skills
- [Replica Skills](https://github.com/Jakeschincariol/replica-skill) — 11 skills
- [Cap](https://github.com/CapSoftware/Cap) — Gravador tela open-source
- [OpenHiggsfield](https://github.com/wide-trace/open-higgsfield) — Studio 38 modelos
- [Cal.diy](https://github.com/calcom/cal.diy) — Agendamento self-hosted MIT
- [Chatwoot](https://github.com/chatwoot/chatwoot) — Suporte omnichannel
- [adewaskar/jarvis](https://github.com/adewaskar/jarvis) — Voice + UI holográfica
- [AppFlowy](https://github.com/AppFlowy-IO/AppFlowy) — Workspace colaborativo

### Estado Atual v32 (Build 1.11.0)
- `CHANGELOG.md` — Seção [1.11.0] completa
- `server/migrations.js` — Migrações v29-v32
- `src/routes/projeto.tsx` — Business scope (59KB)
- `src/routes/custos.tsx` — Cost Dashboard
- `src/routes/computer.tsx` — Computer Studio
- `server/moneyprinter.js` — MoneyPrinterTurbo client
- `server/computer-use.js` + `computer-use-service.py` — Computer Use
- `src/lib/bridge.ts` — API client completo

---

**Documento gerado em:** 2026-11-08  
**Para:** AssistentePessoal (J.A.R.V.I.S.) v32+  
**Base:** Análise completa do código v32 + pesquisa de 9 projetos open-source