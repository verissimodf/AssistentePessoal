# Avaliação de recuperação (RAG) — Fase 1, item 1.6

Mede a qualidade de **recuperação** de documentos para que mudança de
chunking, busca ou ranking mostre delta numérico antes do merge, em vez de
impressão. Decisão F3: dataset sintético no repositório + amostras reais
anonimizadas **somente no host**, fora do repo.

## O que é avaliado (caminho real)

O eval usa `saveDocument`/`searchDocuments` de `server/documents.js`, o
mesmo caminho do produto:

- chunking de 800 caracteres com overlap de 150, preservando parágrafos;
- candidatos lexicais via FTS5/BM25 (`documents_fts`) + overlap de termos;
- quando há embedding, ranking híbrido **70% semântico (cosseno) + 30%
  lexical**; sem embedding, só lexical, com `fallback_reason` explícito.

O Knowledge Hub (`server/knowledge.js`) reutiliza `searchDocuments`, então o
núcleo compartilhado está coberto. Filtros de notebook/entidades do KH e a
geração da resposta (LLM) **não** são avaliados aqui: isto mede recuperar o
documento certo, não responder bem.

## Camadas

### 1. Offline (padrão, CI)

```bash
npm run eval:rag
```

Banco temporário vazio, `embedFn` nulo, dataset sintético
`tests/evals/rag-dataset.json` (22 documentos, 27 perguntas em pt-BR:
documento longo, notas curtas, sinônimos/paráfrase, números/datas,
distratores parecidos, perguntas multi-documento e sem resposta). Nenhum
dado real ou pessoal: nomes, valores e datas são fictícios.

**Prova:** chunking, FTS5/BM25, overlap e ranking lexical, de forma
determinística e sem rede. **Não prova:** qualidade semântica de embeddings
nem comportamento com o acervo real do operador.

A trava roda na suíte backend (`tests/rag-eval.test.mjs`, executada pelo CI
via `node --test tests/*.test.mjs`, sem tocar em `.github/workflows/*`):
regressão além da tolerância em relação a `tests/evals/rag-baseline.json`
falha o teste.

### 2. Host, com embeddings reais

```bash
npm run eval:rag -- --embeddings \
  --host-data-dir "$JARVIS_DATA_DIR" --admin-id <id-do-admin>
# opcional: dataset real anonimizado, fora do repo
npm run eval:rag -- --embeddings \
  --host-data-dir "$JARVIS_DATA_DIR" --admin-id <id-do-admin> \
  --dataset "$JARVIS_DATA_DIR/rag-eval/real-anonimizado.json"
```

O script faz um **snapshot consistente** (`VACUUM INTO`) do `jarvis.db` real
para um diretório temporário, copia a `master.key` para o snapshot e grava o
corpus **só no snapshot** — o banco de produção nunca é escrito. O
`embed()` real usa as configurações do admin informado (Ollama local ou
OpenAI, conforme o painel). Se nenhum provedor responder, o script sai com
código 2 e avisa que nada foi medido: indisponibilidade não vira passe.

**Prova:** o ranking híbrido com o provedor e o modelo configurados no
host. **Não prova:** outros provedores/modelos, nem latência sob carga.

Dataset externo também pode rodar na camada offline, sem `--embeddings`.
Caminho de dataset externo **dentro do repositório é recusado** pelo script:
dado real não entra no repo nem por engano. Recomendado guardar o arquivo
real em `$JARVIS_DATA_DIR/rag-eval/` (o `data/` já está no `.gitignore`).

## Métricas

Calculadas por documento (resultados deduplicados por documento, na ordem
do ranking), sobre as perguntas com resposta esperada:

- **recall@1/3/5/10** — fração dos documentos esperados presente no topo k;
- **MRR** — média do inverso da posição do primeiro documento esperado;
- **precisão@5** — fração dos 5 primeiros que são esperados.

Perguntas **sem resposta** no corpus ficam fora dessas médias e são medidas
à parte: `noAnswerEmptyRate` (fração sem nenhum resultado) e score médio do
topo. O produto hoje não tem limiar de corte, então a camada lexical tende a
devolver algo mesmo sem resposta — na linha de base atual, 0% vazias com
score médio do topo ≈ 0,53. É um sinal registrado, não um defeito escondido:
se um limiar for introduzido, esta métrica é quem prova o efeito.

O relatório lista cada pergunta que falhou (esperado fora do top 10, ou sem
resposta com resultado), com esperado, recuperado e score do topo.
`--json` emite o relatório em JSON, no padrão do `eval:agents`.

## Linha de base e trava

`tests/evals/rag-baseline.json` guarda as métricas **medidas** da camada
offline e as tolerâncias (0,02 absoluto nas métricas principais; 0,05 em
`noAnswerEmptyRate`). Baseline atual (dataset v1): recall@1 0,9167,
recall@3/5/10 1, MRR 0,9792, precisão@5 0,2167.

Atualizar a baseline é mudança explícita, no mesmo PR que altera a
recuperação, com o delta explicado:

```bash
npm run eval:rag -- --write-baseline   # só camada offline + dataset do repo
git diff tests/evals/rag-baseline.json # revisar o delta antes de commitar
```

`--write-baseline` é recusado com `--embeddings` ou dataset externo: a
trava do CI é da camada determinística.

## Adicionar casos ao dataset sintético

Em `tests/evals/rag-dataset.json`:

- documento: `{ "id", "title", "text" }` — id estável, texto fictício;
- pergunta: `{ "id", "question", "expected": [ids], "tags": [...] }` —
  `expected: []` para pergunta sem resposta no corpus;
- prefira casos que discriminem: distrator parecido, paráfrase sem as
  palavras do documento, número/data que só um documento tem, trecho no
  meio de documento longo (exercita chunking);
- suba `version` do dataset quando o corpus/perguntas mudarem de forma
  relevante e regrave a baseline no mesmo PR.

Para o dataset real do host, mesmo formato. Anonimize antes: troque nomes,
valores e datas por equivalentes fictícios mantendo a estrutura da pergunta;
o objetivo é medir recuperação, não arquivar o acervo.

## Limites conhecidos

- Corpus sintético pequeno (22 documentos): mede regressão de mecanismo,
  não qualidade absoluta no acervo real.
- Métrica por documento, não por chunk: recuperar o documento certo com o
  chunk errado ainda conta como acerto.
- Sem limiar de corte no produto, pergunta sem resposta quase sempre
  devolve resultado lexical; a métrica registra, não corrige.
- A camada host depende do provedor configurado; trocar modelo de
  embedding exige remediar e comparar fora da trava do CI.
