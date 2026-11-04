# Assistente Pessoal (Jarvis) — Integração LayTech & GPULivre

Este documento registra as integrações do sistema `AssistentePessoal` com a stack local LayTech e o novo orquestrador de aceleração de hardware `GPULivre`.

---

## 12. Orquestração de Hardware e VRAM (`GPULivre`)

### 12.1 Papel do GPULivre no Assistente
O GPULivre atua como o árbitro central de recursos de GPU e VRAM entre o `AssistentePessoal` (voz Full-Duplex e RAG) e o `Laus` (enxames quantitativos MiroFish).

### 12.2 Política de Prioridade de Voz
- **Prioridade:** `P1_CRITICAL` (Prioridade 1).
- **Preempção Ativa:** Garante que qualquer tarefa concorrente em lote seja pausada para que a resposta de voz do Jarvis tenha latência instantânea e zero buffer underflow.
- **Expurgo Automático:** Chamada imediata a `torch.cuda.empty_cache()` após a reprodução de áudio.

### 12.3 Mecanismo de Habilitar / Desabilitar pelo Usuário
- **Configuração:** `~/.antigravity/gpulivre_user_config.json`.
- **Toggle em Runtime:** Ferramentas MCP `gpulivre_get_user_config` e `gpulivre_set_user_toggle`.
- **Bypass Legado:** Permite reversão imediata ao comportamento direto sem GPULivre caso o usuário deseje.
