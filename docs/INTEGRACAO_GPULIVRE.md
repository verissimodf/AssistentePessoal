# Assistente Pessoal (Jarvis) — Orquestração de GPU e VRAM (GPULivre)

## Visão Geral
Esta documentação estabelece a integração do `AssistentePessoal` com a biblioteca e servidor MCP **GPULivre** (`https://github.com/verissimodf/gpulivre`), garantindo que os modelos de síntese e reconhecimento de voz (Kokoro, Piper, Whisper VAD/Barge-In) operem com máxima prioridade de hardware sem riscos de travamento por *Out of Memory* (CUDA OOM).

---

## 1. Prioridade P1_CRITICAL e Preempção de Tarefas Secundárias
O pipeline de voz possui prioridade absoluta (**P1_CRITICAL**). Quando o usuário fala com o Jarvis por voz:
1. O `VoicePipelineAdapter` solicita um slot de VRAM dedicado.
2. Se a GPU estiver ocupada com simulações pesadas em segundo plano (como o enxame MiroFish do `Laus`), o GPULivre pausa/preempta temporariamente essas tarefas.
3. O áudio é sintetizado e transmitido em tempo real sem latência.
4. Ao final da reprodução, o slot de VRAM é liberado e o cache CUDA é limpo.

---

## 2. Mecanismo de Habilitar / Desabilitar pelo Usuário (Toggle)

O usuário do `AssistentePessoal` pode habilitar ou desabilitar o GPULivre e o Fallback Híbrido a qualquer momento:

### A. Via Interface de Chat / Comandos do Agente
O agente Antigravity / Claude pode executar a tool MCP:
```json
{
  "tool": "gpulivre_set_user_toggle",
  "arguments": {
    "gpulivre_enabled": true,
    "hybrid_fallback_enabled": true,
    "preferred_fallback": "auto"
  }
}
```

### B. Via Arquivo de Configuração
Editar `~/.antigravity/gpulivre_user_config.json`:
```json
{
  "gpulivre_enabled": true,
  "hybrid_fallback_enabled": true,
  "preferred_fallback": "auto",
  "safety_headroom_mb": 512.0
}
```

### C. Modo Bypass Legado
Quando `"gpulivre_enabled": false`, o sistema bypassa o orquestrador completamente e executa diretamente no host, garantindo retrocompatibilidade total.
