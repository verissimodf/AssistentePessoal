# Observabilidade local (Fase 1, item 1.5 — Pacote D)

Decisão F2: **métricas somente locais**. Nada é exportado para fora por
padrão — sem Prometheus, sem telemetria externa. O OpenTelemetry existente
(`server/telemetry.js`) continua opt-in por `OTEL_EXPORTER_OTLP_ENDPOINT` e
não é alimentado por este pacote.

## O que existe

| Superfície | Acesso | Conteúdo |
| --- | --- | --- |
| `GET /api/health` | público | mínimo operacional (inalterado) |
| `GET /api/readiness` | sessão admin | banco/schema, filas do dono, provedores configurados, arquivo de e-mail do dono |
| `GET /api/metrics?window=60\|1440` | sessão admin | latência/erro por padrão de rota e por ferramenta, janela 1 h ou 24 h |
| Painel → Configurações → Diagnóstico | sessão admin | seção "Observabilidade local": lento · falhando · preso |

## Privacidade das métricas

- Só contadores e durações. Rota é o **padrão registrado**
  (`GET /api/memories/:id`), nunca a URL com IDs; ferramenta é o nome do
  catálogo. Sem corpo, query string, cabeçalhos, endereços ou segredos.
- Nomes fora do formato esperado são descartados e contados
  (`droppedInvalid`).
- Cardinalidade limitada a 512 séries; série nova acima do teto é descartada
  e contada (`droppedSeries`) — descarte visível no painel, nunca silencioso.
- Buckets de 1 minuto esparsos, retenção de 24 h, tudo em memória: reiniciar
  o serviço zera as métricas (nada é persistido).
- `GET /api/health` não é medida (sondagem em loop poluiria as listas).
- Readiness filtra filas/aprovações/e-mail pelo dono (ownership); provedores
  mostram só `enabled/configured/hasKey/model`, nunca chave nem endpoint.
- Log estruturado (JSON, uma linha) só para erro 5xx, requisição lenta
  (>2 s) e ferramenta com erro/unknown/lenta (>5 s): `correlationId`
  (também no cabeçalho `x-correlation-id`), método, padrão de rota ou nome da
  ferramenta, status/desfecho, duração e classe do erro. Chaves sensíveis são
  removidas na origem (`structuredLog` em `server/observability.js`).

## Como ler

- **Lento:** listas ordenadas por p95 aproximado (histograma de buckets
  10 ms–10 s; p95 é o teto do bucket, não percentil exato).
- **Falhando:** rotas com status ≥500; ferramentas com desfecho
  `error`/`denied`/`unknown` (unknown = efeito externo não confirmado, ex.:
  envio de e-mail sem evidência — reconciliar, nunca repetir às cegas).
- **Preso:** readiness mostra profundidade e idade do item mais antigo das
  filas de jobs e aprovações, `needs_reconciliation`, contas de e-mail em
  `reconnect`/`error`, sync em erro e envios `unknown`. Status geral
  `ok | degraded | down` com lista `attention` de códigos estáveis.

## Custo

Coleta fail-open: registrar métrica/log nunca quebra requisição nem
ferramenta. Medido localmente (Node 24, réplica): ~0,6 µs por registro de
rota; snapshot de 24 h ~0,01 ms com poucas séries. Memória limitada pelo
teto de séries × buckets esparsos de 24 h.

## Validação pós-deploy (operador)

1. Abrir Configurações → Diagnóstico: seção de observabilidade presente,
   status coerente com o host.
2. Usar o painel/chat por alguns minutos e atualizar: rotas/ferramentas
   aparecem com contagens; alternar janela 1 h/24 h.
3. Conferir que nenhuma lista mostra URL com ID, e-mail ou conteúdo.
4. `curl` sem sessão em `/api/readiness` e `/api/metrics` deve dar 401;
   `/api/health` continua público e mínimo.
