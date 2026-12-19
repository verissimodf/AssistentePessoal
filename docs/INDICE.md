# Índice documental

Atualizado em 2026-12-19 (release **1.16.0**; schema **48**). Relatórios de
entrega, especificações superadas e fotografias de releases anteriores estão em
[`historico/`](historico/README.md).

## Comece por aqui

| Documento                         | Para quê                                             |
| --------------------------------- | ---------------------------------------------------- |
| [`README.md`](../README.md)       | visão geral, arquitetura, instalação, testes e links |
| [`CHANGELOG.md`](../CHANGELOG.md) | mudanças por release e hardening                     |
| [`roadmap.md`](../roadmap.md)     | pendências operacionais e decisões de evolução       |

## Arquitetura e configuração

| Documento                                                                    | Para quê                                                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [`ARQUITETURA.md`](ARQUITETURA.md)                                           | topologia, componentes, topologia e confiança; trechos de schema são históricos |
| [`CONFIGURACAO.md`](CONFIGURACAO.md)                                         | variáveis, provedores, integrações, canais e voz (inclui AgentMail)             |
| [`OPERACAO-FILA-STT-OAUTH-RETENCAO.md`](OPERACAO-FILA-STT-OAUTH-RETENCAO.md) | operação da fila, retenção, OAuth e STT local                                   |
| [`PAINEL.md`](PAINEL.md)                                                     | áreas administrativas do painel (ledger de execução)                            |
| [`NAVEGADOR.md`](NAVEGADOR.md)                                               | ferramenta de navegador, worker isolado e política de rede                      |
| [`COLETA-WEB-NATIVA.md`](COLETA-WEB-NATIVA.md)                               | coleta web nativa (Crawl4AI): contrato, política, orçamentos, operação e rollback |

## Operação e segurança

| Documento                                                        | Para quê                                                                  |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------- |
| [`SECURITY.md`](../SECURITY.md)                                  | política de segurança e reporte de vulnerabilidades                       |
| [`OPERACAO-SLO-E-INCIDENTES.md`](OPERACAO-SLO-E-INCIDENTES.md)   | SLOs propostos, alertas e runbook de incidentes                           |
| [`RECUPERACAO.md`](RECUPERACAO.md)                               | backup, migrações, rollback e restore (conteúdo descreve até o schema v41; schema atual 48)    |
| [`deploy/BACKUP-RESTORE.md`](../deploy/BACKUP-RESTORE.md)        | runbook operacional de backup/restore                                     |
| [`EMAIL-ARQUIVO.md`](EMAIL-ARQUIVO.md)                           | arquivo local de e-mail (PR-M1): Gmail IMAP somente leitura, acervo cifrado e busca local |
| [`INVENTARIO-SKIPS.md`](INVENTARIO-SKIPS.md) | inventário de testes pulados: condição, motivo e ação (Fase 1, item 1.10) |
| [`OBSERVABILIDADE.md`](OBSERVABILIDADE.md) | observabilidade local: readiness, métricas em memória e log estruturado (Fase 1, item 1.5) |
| [`AVALIACAO-RAG.md`](AVALIACAO-RAG.md) | avaliação de recuperação RAG: dataset sintético, baseline com trava e camada host com embeddings (Fase 1, item 1.6) |
| [`INTEGRACOES.md`](INTEGRACOES.md) | estado verdadeiro das integrações: OpenClaw removido da declaração, Telegram consertado e roteiro de teste real (Fase 1, item 1.9) |
| [`CLIENTE-MCP.md`](CLIENTE-MCP.md) | cliente MCP genérico governado: registro pelo admin, quarentena, classificação escopo+D9, fixture local (Fase 1, item 1.8) |
| [`VOZ-LATENCIA.md`](VOZ-LATENCIA.md) | latência de voz por etapa: mapa do caminho, instrumentação sem conteúdo, roteiro de medição no host e critérios de streaming (Fase 1, item 1.7) |
| [`RUNBOOK-RELEASE-2026-10-18.md`](RUNBOOK-RELEASE-2026-10-18.md) | runbook de release histórico (1.13.0/schema 41) |
| [`D_REC.md`](D_REC.md)                                           | recuperação de acesso, titularidade e expurgo                             |

## Integrações

| Documento                                             | Para quê                                                       |
| ----------------------------------------------------- | -------------------------------------------------------------- |
| [`INTEGRACOES-LAYTECH.md`](../INTEGRACOES-LAYTECH.md) | estado operacional conhecido de provedores, AgentMail e canais |
| [`MANUAL_TOGGLE_USUARIO.md`](MANUAL_TOGGLE_USUARIO.md) | manual do mecanismo de toggle do GPULivre (modos orquestrado e bypass) |
| [`INTEGRACAO_GPULIVRE.md`](INTEGRACAO_GPULIVRE.md)   | integração técnica com o GPULivre: VRAM, prioridade e preempção |

## Homologação e relatórios

| Documento                                                                                           | Para quê                              |
| --------------------------------------------------------------------------------------------------- | ------------------------------------- |
| [`reports/JARVIS-AGENT-SKILLS-INTEGRATION-01.md`](../reports/JARVIS-AGENT-SKILLS-INTEGRATION-01.md) | integração inicial (histórico)        |
| [`reports/JARVIS-AGENT-SKILLS-INTEGRATION-02.md`](../reports/JARVIS-AGENT-SKILLS-INTEGRATION-02.md) | homologação definitiva 1.7.8          |
| [`reports/JARVIS-RELEASE-CLOSURE-178.md`](../reports/JARVIS-RELEASE-CLOSURE-178.md)                 | auditoria de encerramento 1.7.8       |
| [`reports/VULNERABILIDADES-2026-10-26.md`](../reports/VULNERABILIDADES-2026-10-26.md)               | Dependabot e correção de dependências |

## Desenvolvimento e testes

| Documento                                                                                                  | Para quê                                      |
| ---------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| [`VALIDACAO.md`](VALIDACAO.md)                                                                             | validação e evidências por release            |
| [`ADR-001-primeiro-acesso-e-identidade-de-sistema.md`](ADR-001-primeiro-acesso-e-identidade-de-sistema.md) | decisão registrada sobre setup e identidade   |
| [`SOLUCAO-DE-PROBLEMAS.md`](SOLUCAO-DE-PROBLEMAS.md)                                                       | problemas comuns                              |
| [`AJUSTES.md`](AJUSTES.md)                                                                                 | ajustes finos (palmas, embeddings)            |
| [`EXECUCAO-VERIFICAVEL.md`](EXECUCAO-VERIFICAVEL.md)                                                       | contrato de execução verificável e evidências |
| [`CONTRIBUTING.md`](../CONTRIBUTING.md)                                                                    | fluxo de contribuição e política por risco    |
| [`AGENTS.md`](../AGENTS.md)                                                                                | regras do repositório para agentes            |

## Evolução (programa multi-fase)

| Documento                                                    | Para quê                                                                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| [`evolution/phase-0/README.md`](evolution/phase-0/README.md) | Fase 0 — arquitetura e segurança da evolução: inventário, alvo, contratos, ameaças, ADRs, backlog                           |
| [`evolution/phase-1/README.md`](evolution/phase-1/README.md) | Fase 1 — Agent Workforce: definições, runs, orçamento hierárquico, delegação e reconciliação                                |
| [`evolution/phase-2/README.md`](evolution/phase-2/README.md) | Fase 2 — Personal Knowledge Hub: bibliotecas/notebooks/fontes, ingestão durável, pesquisa híbrida e respostas fundamentadas |
| [`evolution/phase-3/README.md`](evolution/phase-3/README.md) | Fase 3 — Workflow & Behavior Studio: motor durável, aprovações D9, policy engine e studios                                  |
| [`evolution/phase-4/README.md`](evolution/phase-4/README.md) | Fase 4 — Deep Research & Learning: investigação com evidências verbatim, relatórios e jornadas de aprendizagem              |
| [`evolution/phase-5/README.md`](evolution/phase-5/README.md) | Fase 5 — Computer Intelligence: sessões de navegador, planos com D9, verificação e memória procedural                       |

## Mídia, Estúdio e serviços externos

| Documento                                      | Para quê                                                                                      |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [`ESTUDIO_E_SOCIAL.md`](ESTUDIO_E_SOCIAL.md)   | Estúdio local (sd-server), publicação D9 YouTube/Instagram, OAuth, métricas e falhas fechadas |
| [`HOMOLOGACAO-WANGP.md`](HOMOLOGACAO-WANGP.md) | homologação real do vídeo local (WanGP): medições de GPU/RAM/voz, riscos e reprodução |
| [`TUTORIAL_LOCAL.md`](TUTORIAL_LOCAL.md)       | pipeline de tutorial (MP4 → transcrição → pacote editorial → galeria)                         |
| [`SECURITY_MEDIA.md`](SECURITY_MEDIA.md)       | limites de segurança da frente de mídia                                                       |
| [`CAP_GRAVACAO.md`](CAP_GRAVACAO.md)           | instalação do Cap Desktop e situação real da captura no host                                  |
| [`SERVICOS_EXTERNOS.md`](SERVICOS_EXTERNOS.md) | stacks isolados de Chatwoot, Cal.diy e AppFlowy (portas, segredos e operação)                 |

## Histórico

| Documento                                    | Para quê                                                    |
| -------------------------------------------- | ----------------------------------------------------------- |
| [`historico/README.md`](historico/README.md) | índice dos documentos arquivados e por que foram arquivados |
