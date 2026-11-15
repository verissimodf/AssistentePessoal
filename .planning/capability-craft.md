---
type: plan
status: draft
tags: [craft-anything, capability-matrix, engineering-lab, phase-1]
relatedTo: [jarvis-engenharia, trail-code, rea]
---

# Craft Anything — Matriz de Capacidades no JARVIS

**Upstream:** https://github.com/storytold/craft-anything
**Commit de referência:** `52f1daa668021a84e8c72f2564cf3dfe36ccec67`
**Versão:** Early alpha (ver `docs/STATUS.md`, `docs/tool-status.md`, `docs/ROADMAP.md`)
**Licença:** MIT OR Apache-2.0 (dual)

---

## Legenda de Estados
- **Suportado**: Paridade comprovada via caso real executado
- **Parcial**: Funciona com limitações conhecidas/documentadas
- **Pendente**: Aguardando validação ou implementação
- **Bloqueado**: Limitação upstream documentada (alpha)

---

## Interface CLI (`craft-anything-cli`)

| Operação | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|----------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `craft-anything-cli rebuild <target>` | Pendente | CLI → Worker isolado | Wrapper CLI + worker sandbox | Rust 1.97+, Ghidra (opcional) | Alpha; apenas sites/apps/games com Claude Code | `staging-craft.log`: rebuild test.asar → JSON inventory |
| `craft-anything-cli commands` | Pendente | Lista direta | Expor via tool `engineering:craft:commands` | — | 320+ subcomandos | Listar e validar output JSON |
| `craft-anything-cli mcp` | Pendente | MCP server nativo | Conectar via MCP client JARVIS | MCP transport | Requer daemon MCP ativo | `tools/list` retorna 320 tools |
| `craft-anything-cli doctor` | Pendente | Health check | Integrar no diagnóstico JARVIS | — | Verifica Rust, Ghidra, AI backends | Executa e valida saída |
| `craft-anything-cli setup` | Pendente | Setup guiado | Adaptar para worker JARVIS | — | Instala dependências de sistema | Executa em staging |

---

## Interface MCP (320 tools — cada subcomando CLI = tool MCP)

### Categoria: Study (Investigação)

| Operação MCP | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|--------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `craft_study_website` | Pendente | MCP → Worker | Worker isolado + artifact mount RO | Playwright/Chrome | Clean room only (sem deep) | Analisar site de referência |
| `craft_study_electron` | Pendente | MCP → Worker | Worker isolado + ASAR mount RO | Node/Electron, ASAR tool | Deep mode requer Ghidra | Analisar test.asar |
| `craft_study_unity` | Bloqueado | — | — | Unity, Ghidra | Alpha; não validado | — |
| `craft_study_unreal` | Bloqueado | — | — | Unreal, Ghidra | Alpha; não validado | — |
| `craft_study_godot` | Bloqueado | — | — | Godot, Ghidra | Alpha; não validado | — |
| `craft_study_firmware` | Bloqueado | — | — | Binwalk, Ghidra | Alpha; não validado | — |
| `craft_study_pcap` | Bloqueado | — | — | Wireshark/tshark | Alpha; não validado | — |
| `craft_study_database` | Bloqueado | — | — | SQLite/Postgres | Alpha; não validado | — |

### Categoria: Spec (Especificação)

| Operação MCP | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|--------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `craft_spec_generate` | Pendente | MCP → Worker | Worker usa coding agent local | Claude Code/Codex CLI | Apenas Claude Code testado ao vivo | Gerar spec de test.asar |
| `craft_spec_refine` | Pendente | MCP → Worker | Iteração com feedback humano | — | Requer aprovação operador | Refinar spec com input |

### Categoria: Build (Reconstrução)

| Operação MCP | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|--------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `craft_build_workspace` | Pendente | MCP → Worker | Workspace separado, isolado | Coding agent, build tools | Não executa binário alvo | Build de projeto spec |
| `craft_build_run_tests` | Pendente | MCP → Worker | Test runner no workspace | Vitest/Jest/outros | Testes do projeto gerado | Executar testes gerados |

### Categoria: Check (Comparação)

| Operação MCP | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|--------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `craft_check_visual` | Pendente | MCP → Worker | Screenshot diff (3 larguras) | Playwright, pixelmatch | Apenas websites hoje | Comparar site alvo vs build |
| `craft_check_behavior` | Parcial | MCP → Worker | Behavior checks limitados | — | Apps/games: parcial | Validar checks disponíveis |
| `craft_check_functional` | Pendente | MCP → Worker | Testes funcionais do build | — | Requer spec completa | Executar test suite |

### Categoria: Refine (Refinamento)

| Operação MCP | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|--------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| `craft_refine_iterate` | Pendente | MCP → Worker | Loop especificar→construir→comparar | — | Manual/human-in-the-loop | 1 iteração completa |

---

## Interface Desktop (egui)

| Funcionalidade | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|----------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Simple mode (guiado) | Pendente | Desktop → Web UI | Página Engenharia substitui | — | Não exposto no worker | N/A — JARVIS tem UI própria |
| Advanced workbench | Pendente | Desktop → Web UI | Página Engenharia + tools | — | Ctrl/Cmd+K → command palette | N/A |

---

## Interface WASM

| Funcionalidade | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|----------------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Web viewer | Pendente | WASM → Static hosting | Hospedar viewer estático | WASM build | Partes rodam no browser | Verificar build WASM |

---

## AI Backends (configuráveis em Settings → AI)

| Backend | Estado no JARVIS | Equivalência | Adaptação Necessária | Dependência | Limitação Conhecida | Teste de Validação |
|---------|------------------|--------------|----------------------|-------------|---------------------|-------------------|
| Anthropic (Claude) | Suportado | Nativo JARVIS | Usar `llm.js` routing | API key | Já integrado | — |
| OpenAI | Suportado | Nativo JARVIS | Usar `llm.js` routing | API key | Já integrado | — |
| OpenRouter | Suportado | Nativo JARVIS | Usar `llm.js` routing | API key | Já integrado | — |
| xAI (Grok) | Pendente | Nativo JARVIS | Adicionar provider em `llm.js` | API key | Não testado | Adicionar e testar |
| Local OpenAI-compat | Pendente | Nativo JARVIS | Adicionar provider em `llm.js` | Local endpoint | Não testado | Adicionar e testar |

---

## Dependências de Sistema (Linux)

| Dependência | Estado | Notas |
|-------------|--------|-------|
| Rust 1.97+ | Obrigatório | `rustup update` |
| `libxkbcommon-dev` | Obrigatório | Desktop app |
| `libwayland-dev` | Obrigatório | Desktop app |
| `libx11-dev` | Obrigatório | Desktop app |
| `libxrandr-dev` | Obrigatório | Desktop app |
| `libxi-dev` | Obrigatório | Desktop app |
| `libgl1-mesa-dev` | Obrigatório | Desktop app |
| `libgtk-3-dev` | Obrigatório | Desktop app |
| Ghidra | Opcional | Deep mode (REA já tem) |
| fal.ai key | Opcional | Imagens/3D gerados (opt-in) |

---

## Modos de Operação

| Modo | Descrição | Estado no JARVIS | Notas |
|------|-----------|------------------|-------|
| **Clean room** (default) | Observa apenas output visível (screenshots, layout, cores, fontes) | Suportado | Recusa inspeção interna — alinhado com política defensiva |
| **Deep** | Lê código, arquivos, JS, binários via decoders + Ghidra | Parcial | Requer Ghidra; REA já provê análise nativa |

---

## Plugins / Extensibilidade

| Tipo | Estado no JARVIS | Equivalência | Adaptação Necessária |
|------|------------------|--------------|----------------------|
| MCP servers | Pendente | MCP nativo | Carregar via config JARVIS |
| WASM components | Pendente | WASM | Carregar via worker isolado |

---

## Instalação e Distribuição

| Método | Estado | Notas |
|--------|--------|-------|
| Source (cargo) | Suportado | Build isolado no worker |
| GitHub Releases (AppImage, Flatpak, .deb, .rpm, tarball) | Suportado | Verificar digest sha256 |
| AppImageUpdate (.zsync) | Suportado | Auto-update em staging |
| Windows (signed) | N/A | Não alvo |
| macOS (universal DMG) | N/A | Não alvo |
| FreeBSD | N/A | Não alvo |

---

## Comunidade e Suporte

| Canal | Estado |
|-------|--------|
| Discord `discord.gg/artcraft` | Ativo |
| Site `getartcraft.com` | Ativo |
| GitHub Issues | Ativo |

---

## Matriz de Decisão por Operação (Resumo)

| Prioridade | Operações | Ação |
|------------|-----------|------|
| **P0 (Tracer Slice)** | `craft_study_electron`, `craft_spec_generate`, `craft_build_workspace`, `craft_check_visual` | Implementar + validar caso real |
| **P1 (Core)** | `craft_study_website`, `craft_check_functional`, `craft_refine_iterate` | Implementar após P0 |
| **P2 (Extensão)** | `craft_study_unity`, `craft_study_firmware`, `craft_study_pcap` | Aguardar upstream beta + validação |
| **P3 (Infra)** | `craft-anything-cli mcp`, `craft-anything-cli doctor` | Integrar diagnóstico JARVIS |

---

## Limitações Upstream Documentadas (Alpha)

1. **Outros coding agents**: Construídos, não rodados ao vivo (apenas Claude Code testado)
2. **Behavior checks**: Parciais para apps/games
3. **Engine tools**: Alguns testados apenas contra stand-ins
4. **Game rebuilds**: Unity/Unreal/Godot — alpha
5. **Deep mode**: Requer Ghidra instalado separadamente

---

*Última atualização: 2026-11-12 — Baseado em commit `52f1daa668021a84e8c72f2564cf3dfe36ccec67`*