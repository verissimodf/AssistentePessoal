# Manual do Usuário — Mecanismo de Toggle do GPULivre (AssistentePessoal)

O **AssistentePessoal** (Jarvis) conta com um mecanismo transparente que permite a você, usuário, **habilitar, desabilitar ou customizar** a orquestração de GPU e o transbordo para nuvem a qualquer momento, sem necessidade de editar código ou reiniciar serviços.

---

## 1. Modos de Operação

- **Modo Orquestrado (`gpulivre_enabled: true` — Recomendado):**
  - Garante que quando você falar com o Jarvis por voz, simulações pesadas em segundo plano (como o enxame MiroFish do `LAUS`) sejam pausadas instantaneamente, proporcionando resposta de voz em tempo real (sub-segundo) e sem falhas de *Out Of Memory*.
  - Desvia simulações pesadas para GPUs gratuitas do **Google Colab** caso a sua placa de vídeo local atinja 100% de uso.
- **Modo Bypass Legado (`gpulivre_enabled: false`):**
  - Desativa o GPULivre e executa as chamadas diretamente no computador, sem fila de prioridade nem reservas de VRAM.

---

## 2. Como Alterar as Configurações

### Opção A: Conversando com o Jarvis / Assistente (Via Tool Call MCP)
Você pode simplesmente pedir ao assistente no chat:
- *"Jarvis, desative o GPULivre temporariamente."*
- *"Jarvis, ative o GPULivre com fallback preferencial para o Google Colab."*
- *"Jarvis, qual é o status da minha VRAM e do GPULivre?"*

O assistente acionará as ferramentas `gpulivre_set_user_toggle` ou `gpulivre_get_user_config` automaticamente.

### Opção B: Editando o Arquivo de Configuração
Abra o arquivo `~/.antigravity/gpulivre_user_config.json` no seu editor favorito:

```json
{
  "gpulivre_enabled": true,
  "hybrid_fallback_enabled": true,
  "preferred_fallback": "auto",
  "safety_headroom_mb": 512.0,
  "notify_on_preemption": true
}
```

#### Descrição dos Campos:
- **`gpulivre_enabled`:** `true` (ativo) ou `false` (desativado).
- **`hybrid_fallback_enabled`:** `true` para permitir que tarefas pesadas usem Google Colab / Gemini se a GPU local estiver lotada; `false` para restringir tudo ao computador local.
- **`preferred_fallback`:**
  - `"auto"`: Simulações em lote vão para o Google Colab; perguntas de chat e análise vão para a API Gemini.
  - `"colab"`: Força o uso do Google Colab GPU.
  - `"gemini"`: Força o uso do Google AI Studio.
  - `"cpu"`: Força execução na CPU do próprio computador.
- **`safety_headroom_mb`:** Quantidade mínima de memória de vídeo livre (em Megabytes) reservada para estabilidade do Windows e outros aplicativos (padrão: 512 MB).

### Opção C: Via Variáveis de Ambiente (Sessão Rápida)
No terminal PowerShell antes de iniciar o assistente:
```powershell
# Desativar o GPULivre:
$env:GPULIVRE_ENABLED="0"

# Reativar o GPULivre:
$env:GPULIVRE_ENABLED="1"
```
