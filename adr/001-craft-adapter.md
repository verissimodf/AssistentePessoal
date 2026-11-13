---
type: adr
status: accepted
tags: [craft-anything, adapter, engineering-lab, phase-1]
relatedTo: [jarvis-engenharia, trail-code, rea]
---

# ADR 001: Craft Anything Adapter Pattern

## Context

O Craft Anything (commit `52f1daa668021a84e8c72f2564cf3dfe36ccec67`) fornece 320+ operações via CLI e MCP para análise estática de Electron, websites, Unity, Unreal, Godot, firmware, pcap, databases. O JARVIS precisa integrar essas operações preservando:

- Isolamento entre administradores (ownership por `principal_admin_id`)
- Revalidação de escopo em `callTool` no momento da execução
- Rotas com acesso declarado (`public` | `session` | `engineering`)
- Worker isolado sem shell genérico, sem credenciais do host
- Evidências brutas preservadas com proveniência

## Decision

### CLI vs MCP

**Escolha: CLI como primary, MCP como secondary**

| Aspecto | CLI | MCP |
|---------|-----|-----|
| Isolamento | Processo separado, tmp dir próprio | Requer daemon MCP ativo |
| Controle de versão | Wrapper versionado no JARVIS | Versão do daemon MCP |
| Observabilidade | Stdout/stderr + JSON structured | Logs do daemon |
| Retry/Resume | Idempotency keys por operação | Session MCP |
| Degradação | Cache local / fallback stub | Daemon indisponível → erro |

A CLI permite spawn isolado por operação, mount read-only do artifact, e controle total do ciclo de vida. O MCP será exposto quando o daemon estiver estável (upstream alpha).

### Worker Isolation Boundary

```typescript
interface CraftWorkerConfig {
  tmpDir: string;           // /tmp/jarvis-craft-<uuid>
  artifactMount: string;    // RO bind mount ou cópia local
  env: Record<string, string>; // Apenas JARVIS_* vars, sem secrets
  timeoutMs: number;        // 300000 default
  memoryLimitMb: number;    // 2048 default
}
```

- Artifact (`.asar`, site URL, etc.) montado **read-only** via `mount --bind -o ro` ou copiado para `tmpDir/input/`
- Worker roda como usuário não-root (container ou `runuser`)
- Nenhuma variável de ambiente do host propagada exceto `JARVIS_CRAFT_*`
- Output escrito em `tmpDir/output/` → ingerido pelo JARVIS como Evidence

### Artifact Mount Strategy

| Tipo de Alvo | Estratégia |
|--------------|------------|
| `.asar` (Electron) | Cópia para `tmpDir/input/app.asar` |
| Diretório (site local) | Bind mount RO `tmpDir/input/` |
| URL remota | Playwright no worker → screenshots/HTML em `tmpDir/output/` |
| Firmware/PCAP/DB | Cópia para `tmpDir/input/` |

### Error Mapping

| Upstream Error | JARVIS Error | Recovery |
|----------------|--------------|----------|
| Timeout | `ENGINEERING_CRAFT_TIMEOUT` | Retry com backoff (max 3) |
| OOM | `ENGINEERING_CRAFT_OOM` | Aumentar `memoryLimitMb` ou dividir |
| Ghidra missing | `ENGINEERING_CRAFT_DEEP_UNAVAILABLE` | Degradar para clean-room |
| Artifact corrupt | `ENGINEERING_CRAFT_INVALID_INPUT` | Validar digest antes |
| CLI not found | `ENGINEERING_CRAFT_NOT_INSTALLED` | Auto-install ou instruir |

### Retry / Resume / Cancel Semantics

- **Idempotency Key**: `craft:<op>:<artifact_sha256>:<config_hash>` — re-run com mesma key = cached result
- **Resume**: Operações longas (`craft_build_workspace`) emitem progresso via SSE; resumem do último checkpoint
- **Cancel**: `SIGTERM` no worker → `ENGINEERING_CRAFT_CANCELLED` → partial evidence preservada com `status: "partial"`

### Degradation Mode

```
Engine unavailable (CLI crash, missing deps) 
  → Return cached evidence if exists (same idempotency key)
  → Else return fallback stub: { status: "degraded", reason, fallback: true }
  → Queue retry when engine health restored
```

## Consequences

**Positivo:**
- Isolamento forte por operação
- Evidências rastreáveis com digest
- Compatível com auth model existente (scope `engineering`)

**Negativo:**
- Overhead de spawn por operação (~200ms)
- CLI alpha pode mudar flags — wrapper versionado mitiga

## Alternatives Considered

1. **MCP only** — Rejeitado: daemon MCP instável no upstream alpha, single point of failure
2. **Shared worker pool** — Rejeitado: vazamento cross-admin, difícil limpeza de estado
3. **In-process (WASM)** — Rejeitado: WASM build não cobre deep mode (Ghidra), binários grandes

---

*Decidido em 2026-11-12 — Baseado no PLAN.md Phase 1 task 1.6*