---
name: "lemo-opuscar"
description: "Cinema e animação orientados a código (Canvas/WebGL/SVG): direção artística, Q-Map de sincronização audiovisual, mixagem de áudio em 3 camadas (-14 LUFS, ducking), legendas SRT e biblioteca de estilos cinematográficos."
category: "video"
tags:
  - "video"
  - "film"
  - "canvas"
  - "webgl"
  - "opuscar"
  - "animation"
---

# Lemo-Opuscar: Cinema em Código para J.A.R.V.I.S.

O **Lemo-Opuscar** é um motor de criação cinematográfica determinística onde agentes de IA atuam como diretores, animadores e compositores, gerando filmes completos através de código em vez de depender de difusão de vídeo instável ou cara.

---

## 🎬 Metodologia de Direção (DIRECTOR)

Um filme em código é avaliado nesta ordem estrita:
1. **Som**: Ambientes imersivos, foley tátil alinhado aos materiais físicos, música contextual.
2. **Ritmo**: Grid de compasso e tempo; variações de ritmo (aceleração, pausas, silêncios dramáticos).
3. **Câmera**: Movimentos intencionais (push, pull, pan, track, zoom, paralaxe).
4. **Direção**: Performance dos elementos/atores, encenação (staging) e arco emocional.
5. **Visual**: Apenas o ponto de partida; estética fiel ao estilo selecionado.

### Regras Cardeais de Direção
- **Duração Padrão**: 30 a 60 segundos (ritmo apertado e conciso supera vídeos arrastados).
- **Três Camadas de Áudio**:
  1. *Ambience*: Camada de fundo (sala, vento, chuva, ruído de fita).
  2. *Foley*: Sons físicos imediatos para toda ação visível (cliques, papel dobrando, metais).
  3. *Música*: Trilha sonora equalizada e com *ducking* automático sob a fala e momentos chave.
- **Normalização de Volume**: Sempre −14 LUFS (padrão de transmissão e streaming).
- **Legendas**: Mínimo de 1.8 segundos por linha, com quebra limpa e exportação `.srt`.

---

## 🗺️ Mapa de Sincronização (Q-Map)

O Q-Map é o contrato que une a narrativa, o áudio e a renderização determinística:

```json
{
  "meta": {
    "title": "A Jornada do Código",
    "duration": 30,
    "fps": 30,
    "width": 1920,
    "height": 1080,
    "style": "dark-documentary"
  },
  "audio": {
    "narration": [
      { "time": 1.0, "duration": 4.5, "text": "Em um mundo puramente discreto..." }
    ],
    "foley": [
      { "time": 0.5, "sound": "shutter_click", "volume": 0.8 }
    ],
    "music": {
      "track": "ambient_pulse.mp3",
      "volume": 0.3,
      "duck_level": 0.1
    }
  },
  "cues": [
    { "time": 0.0, "scene": "intro", "camera": { "zoom": 1.0, "pan": [0, 0] } },
    { "time": 5.5, "scene": "revelation", "camera": { "zoom": 1.3, "pan": [0.1, -0.05] } }
  ],
  "subtitles": [
    { "start": 1.0, "end": 5.5, "text": "Em um mundo puramente discreto..." }
  ]
}
```

---

## 🎨 Biblioteca de Estilos Disponíveis

1. **`dark-documentary`**: Arquivo histórico sombrio, granulação de película, letterbox cinematográfico, pausas deliberadas (24 fps).
2. **`blueprint`**: Desenho técnico e arquitetônico em ciano (#002040 / #0074d9), linhas de grade, compassos, calígrafos (30 fps).
3. **`ascii-crt`**: Monitor de fósforo verde clássico, scanlines, barrel distortion, telemetria em terminal (30 fps).
4. **`bauhaus-shapes`**: Modernismo cinético com geometrias primárias, cortes diagonais a 45 graus, cores vivas (30 fps).
5. **`dataviz`**: HUD de alta tecnologia, dashboards dinâmicos, gráficos de radar e trajetórias de partículas (60 fps).
6. **`circuit-board`**: Trilhas de silício iluminadas, fluxo de lógica digital e esquemáticos eletrônicos (30 fps).
7. **`whiteboard`**: Traços animados estilo quadro branco, explicações visuais minimalistas e limpas (30 fps).
8. **`papercut-red`**: Camadas de recorte em papel com sombras projetadas reais e folclore animado (24 fps).

---

## 🛠️ Ferramentas no J.A.R.V.I.S.

- `opuscar_list_styles`: Retorna a lista completa de estilos e suas propriedades estéticas.
- `opuscar_render_film`: Recebe o `qmap` e o código do filme (implementando `window.renderAt(t)`), renderizando o MP4 em entrega broadcast.
