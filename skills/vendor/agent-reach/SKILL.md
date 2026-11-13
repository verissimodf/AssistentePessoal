---
name: "agent-reach"
description: "Acesso de leitura multi-canal zero-fee para IA: busca, leitura de tópicos, comentários, transcrições e legendas no YouTube, GitHub, Reddit, V2EX, Bilibili, Xueqiu e Web fallback com envelope v1 padronizado."
category: "web"
tags:
  - "reach"
  - "search"
  - "youtube"
  - "github"
  - "reddit"
  - "v2ex"
  - "bilibili"
  - "xueqiu"
---

# Agent Reach para J.A.R.V.I.S.

O **Agent Reach** fornece uma camada unificada de inteligência e busca na internet aberta para agentes de IA, sem custos de API oficial e com proteção contra bloqueios.

## Quando Utilizar
- Quando o usuário mencionar ou fornecer links de:
  - **YouTube**: busca de vídeos, metadados, e extração de transcrições/legendas (via `yt-dlp`).
  - **GitHub**: busca de repositórios, leitura de README, issues e PRs com comentários formatados.
  - **Reddit**: busca em subreddits, leitura de posts e comentários mais votados sem chave de API.
  - **V2EX**: tópicos em alta e discussões da comunidade de desenvolvedores.
  - **Bilibili**: metadados e visualizações de vídeos.
  - **Xueqiu**: cotações financeiras em tempo real e discussões de mercado.
  - **Web (Fallback)**: busca na web e leitura de páginas com extração limpa para markdown.

## Ferramentas Disponíveis no J.A.R.V.I.S.

### 1. `reach_search`
Busca estruturada por canal:
```json
{
  "channel": "github",
  "query": "fastapi",
  "limit": 5
}
```

### 2. `reach_read`
Detecção automática de plataforma a partir da URL fornecida:
```json
{
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"
}
```
ou
```json
{
  "url": "https://github.com/torvalds/linux"
}
```

### 3. `reach_doctor`
Auto-diagnóstico de prontidão operacional de todos os canais:
```json
{}
```

## Formato do Envelope Padronizado (Schema v1)
Todo retorno segue o envelope previsível para modelos de linguagem:
```json
{
  "schema_version": 1,
  "ok": true,
  "channel": "youtube",
  "action": "transcript",
  "backend": "yt-dlp",
  "items": [
    {
      "videoId": "...",
      "title": "...",
      "lang": "en",
      "description": "..."
    }
  ],
  "meta": { "total": 1 },
  "error": null
}
```

## Tratamento de Erros
Se `ok: false`, verifique `error.code`:
- `BAD_INPUT`: Parâmetros ou URL inválidos.
- `NOT_FOUND`: Conteúdo ou ID não localizado no destino.
- `RATE_LIMITED`: Plataforma impôs limite de taxa; aguardar antes de retentar.
- `UPSTREAM_BROKEN`: Erro temporário no serviço remoto.
