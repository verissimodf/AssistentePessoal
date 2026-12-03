---
name: "openfilm-film"
description: "Criação e validação segura de projetos de filme OpenFilm."
category: "video"
tags:
  - "video"
  - "film"
  - "openfilm"
  - "animation"
---

# OpenFilm: projetos de filme

Um projeto é uma pasta com `film.html`, cenas `*.html` em `scenes/` e recursos em `assets/`. Cada cena implementa `window.film.frame(t)` de forma determinística: o mesmo `t` produz a mesma imagem, independentemente da ordem das chamadas.

## Fluxo no AssistentePessoal

Esta skill não se provisiona nem é descoberta automaticamente por si só. O teste local usou cópia manual em um hub temporário e carregamento explícito por caminho relativo; isso não instala nem habilita a skill em produção.

1. Trate roteiros, WAVs e projetos como potencialmente não confiáveis. Não execute o gerador ou validador no host com entradas não confiáveis. Use somente um ambiente isolado apropriado e verificado, sem segredos ou rede e com acesso limitado aos arquivos necessários; se não puder verificar o isolamento, não execute. Nesse ambiente de teste, prepare um roteiro JSON e WAVs locais `01.wav`, `02.wav` etc., um por segmento. A partir de `scripts/openfilm-poc/`, gere e valide:

   ```sh
   node src/cli.ts --roteiro roteiro.json --out <dir> --audio-dir <wavs>
   node validar.ts <dir>
   ```

   Use caminhos reais no lugar dos marcadores; o destino não pode existir. O gerador exige WAV local, não obtém TTS por URL e requer Node >= 22.18, ffprobe, Python 3 e Linux com `renameat2` suportado.
2. Antes de qualquer inspeção visual com `look` ou renderização, exija **sandbox verificado**, sem acesso a segredos ou rede, apropriado para executar código de navegador. Rode apenas projetos seus. Se o isolamento não estiver disponível ou não puder ser comprovado, bloqueie a operação e informe sua indisponibilidade; não execute diretamente no host.
3. Somente nesse sandbox, confira visualmente com o `look` do OpenFilm 0.5.2. Não execute render, mesmo com worker configurado, sem sandbox validado. A autorização explícita do operador e o fluxo de ações aprovado, incluindo D9, são requisitos de orientação; a imposição técnica de D9 em `openfilm_render` não foi demonstrada e não deve ser presumida. Não renderize autonomamente. D9 é aprovação, não isolamento de Chromium ou do HTML.

## Regras de ouro

- Preserve os overrides do Studio ao editar o projeto.
- `frame(t)` deve ser função pura de `t`; não dependa de relógio, estado acumulado ou aleatoriedade não determinística.
- Áudio somente em `film.html`, nunca nas cenas. Legendas WebVTT ficam ao lado do áudio; nunca desenhe a transcrição na cena.
- Use parsing estrito: atributos desconhecidos são erro, não os ignore.

## Segurança e limites

Páginas de filme são código executável: tanto preview quanto render executam seu conteúdo no navegador. O repositório contém um runtime de renderização em sandbox, mas sua presença não comprova que esteja disponível ou isolado no ambiente atual; verifique antes de usar. O `look` foi usado para validar determinismo e mixagem; o render completo ainda não foi homologado no runtime do Assistente.
