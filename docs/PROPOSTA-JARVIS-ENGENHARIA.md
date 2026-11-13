# Laboratório de Engenharia do JARVIS

## Objetivo

Integrar [Craft Anything](https://github.com/storytold/craft-anything) e [Trail-Code](https://github.com/trailhq/Trail-Code) ao AssistentePessoal. A página **Engenharia**, o chat e os agentes delegados compartilham fila, histórico, permissões e evidências. A interface, as aprovações e os relatórios seguem PT-BR, ES e EN. Evidências brutas e símbolos preservam seu conteúdo original.

## Escopo

- **REA:** preservar `/rea` e `rea_analyze`, incluindo as aprovações atuais e o armazenamento de evidências. Consultar e comparar resultados dos motores onde houver cobertura sobreposta.
- **Craft Anything:** integrar por CLI ou MCP versionado, em worker isolado. Investigar artefatos, inventariar componentes e executar o ciclo estudar, especificar, construir, comparar e refinar em projetos próprios de referência. Começar por sites e JavaScript/Electron. Homologar formatos nativos, .NET, Java, Android, Apple, firmware e jogos individualmente. Registrar limitações do upstream alpha.
- **Trail-Code:** indexar incrementalmente por repositório e revisão, consultar símbolos, dependências e impacto, e recuperar decisões com autoria e procedência. Aprendizados aprovados do repositório podem acompanhar o código via Git. Dados pessoais mantêm seu escopo.
- **JARVIS e agentes:** expor ferramentas tipadas de análise, arquitetura, impacto, comparação, reconstrução funcional e registro de decisões. Permitir que um agente retome a tarefa de outro com acesso restrito às evidências necessárias. Procedimentos revisados e validados podem virar habilidades versionadas. O GBrain pode referenciar decisões aprovadas quando configurado.
- **Operação:** mostrar projetos, investigações, mapa de código, reconstruções e aprendizados. Expor progresso, falhas, cancelamento e retomada. Registrar versão do motor, hash do alvo, cobertura, limitações e proveniência. Preservar o modelo local-first, a autorização e a auditoria existentes.
- **Limites:** análise estática e defensiva, manutenção e reconstrução funcional autorizada. A integração não disponibiliza desenvolvimento de exploits, intrusão, automação ofensiva nem descoberta de vulnerabilidades para exploração. Conteúdo de alvos e memórias é tratado como dado. Sem shell genérico, ferramentas irrestritas, execução de binários do alvo ou credenciais do host no worker.

## Fases

1. Inventariar operações, fixar versões e licenças e provar CLI/MCP no ambiente de staging. Manter matriz por operação com equivalência, adaptação, dependência, limitação e teste.
2. Entregar página Engenharia, traduções, fila e evidências. Validar uma análise Electron/ASAR real na página, chat e delegação.
3. Integrar o Trail, verificar atualização incremental, revisão de aprendizados e recuperação real em nova sessão. Medir custo, latência e qualidade.
4. Integrar o Craft e validar especificação, reconstrução funcional e comparação em um site próprio de referência. Ampliar cobertura conforme a matriz.
5. Validar agente externo real, reinício, backup, restauração, desativação e rollback. Sincronizar documentação de instalação, configuração e operação.

## Aceite

Executar casos reais e rastreáveis por capacidade e idioma, com regressão do REA e isolamento entre projetos. Comprovar que uma segunda sessão recupera uma decisão aprovada e que falhas, cancelamentos e retomadas são visíveis sem duplicar efeitos. Reconstruções passam por testes funcionais e, quando aplicável, comparação visual. Disponibilidade e paridade só são declaradas após homologação, com as limitações registradas na matriz.

## Referências para a prova de integração

Revisões remotas observadas em 2026-11-12 para iniciar a avaliação. A fixação de versões para distribuição depende da prova de compatibilidade e da revisão das licenças.

- Craft Anything: `52f1daa668021a84e8c72f2564cf3dfe36ccec67`
- Trail-Code: `b22055dce3c3ff22722793ed0a5a3be4491a9140`

A primeira execução do Claude Code no host recebeu HTTP 401 antes de editar o código. Uma tentativa curta com a sessão OAuth, sem as variáveis do provedor configurado, expirou sem resposta. A implementação e a homologação operacional permanecem pendentes.
