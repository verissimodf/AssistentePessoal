# 🎙️ Assistente Pessoal (Jarvis) — Módulo de Integrações & Governança de Hardware

[![Protocol: Laytech](https://img.shields.io/badge/Protocol-Laytech-green.svg)](INTEGRACOES-LAYTECH.md)
[![GPULivre: Integrated](https://img.shields.io/badge/GPULivre-VRAM%20P1%20Orchestrated-blue.svg)](docs/INTEGRACAO_GPULIVRE.md)
[![User Toggle: Enabled](https://img.shields.io/badge/User%20Toggle-Bypass%20Ready-purple.svg)](docs/MANUAL_TOGGLE_USUARIO.md)

Este repositório documenta as camadas de integração, governança de aceleração computacional e conformidade da stack do **Assistente Pessoal (Jarvis)**.

---

## 🏛️ Principais Documentações Disponíveis

1. **[Manual do Usuário — Mecanismo de Toggle](docs/MANUAL_TOGGLE_USUARIO.md):**
   - Instruções práticas para ativar ou desativar o GPULivre via comandos de chat, arquivo de configuração JSON (`~/.antigravity/gpulivre_user_config.json`) ou variáveis de ambiente.
   - Explicação dos modos de operação: **Modo Orquestrado** (com preempção de simulações pesadas e latência de voz instantânea) vs **Modo Bypass Legado** (execução direta sem controle).

2. **[Manual de Integração Técnica com GPULivre](docs/INTEGRACAO_GPULIVRE.md):**
   - Detalhamento de como os modelos de voz (Kokoro, Piper, XTTS, Whisper VAD/Barge-In) solicitam slots de VRAM com prioridade **`P1_CRITICAL`**.
   - Funcionamento da preempção graciosa sobre processos de lote do `LAUS` e limpeza imediata de tensores residuais.

3. **[Integrações com a Stack Local LayTech](INTEGRACOES-LAYTECH.md):**
   - Registro geral das integrações da stack, serviços em contêineres, túneis seguros Tailscale e Seção 12 referente à orquestração de hardware.
