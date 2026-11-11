# J.A.R.V.I.S. — autonomia verificável e avatar de operação

## Recomendação

Entregar primeiro um especialista em **consolidar documentos e produzir relatórios com evidências**. Ele recebe um objetivo pelo Jarvis, consulta os documentos autorizados, produz um rascunho e o entrega quando um verificador independente valida as referências. Dentro desse escopo ele escolhe os passos, lida com falhas transitórias e trabalha em segundo plano. O operador pode acompanhar, cancelar e corrigir a tarefa.

Usar o Workforce, o Workflow Engine e as políticas do AssistentePessoal como autoridade. Testar o DeepSeek Harness em processo separado, com o perfil SDK mínimo e ferramentas próprias de domínio. Promover o adaptador apenas se ele melhorar a conclusão de tarefas sobre uma implementação nativa de referência. Usar Neo Stitch em design e o Avatar3D existente na aplicação.

## Avaliação da proposta recebida

| Ponto | O que encontrei | Decisão proposta |
|---|---|---|
| Dependências | O manifesto anexo declara dezenas de dependências `workspace:*`. Esse vínculo exige que os pacotes correspondentes estejam no mesmo workspace pnpm. O Harness usa Node e pnpm próprios e está em developer preview. | Fixar revisão, versão e perfil. Fazer teste de instalação limpa, inventário de versões e validação do esquema das opções antes de criar uma configuração. |
| Cordis | O YAML registra sessão duas vezes, combina tetos concorrentes e pressupõe plugins locais e uma ponte. Não há evidência de boot desse manifesto. | Partir do perfil documentado `sdk-minimal` e validar a composição efetiva. Manter uma única política de orçamento, aplicada pelo Jarvis. |
| Acesso | O anexo propõe ferramentas com curinga, acesso amplo ao projeto e banco, desktop do operador, navegador sem sandbox e herança de ferramentas. Um prompt e uma lista de nomes de programas não impõem limites confiáveis. | Ferramentas tipadas e mínimas. Executar em isolamento próprio com área de trabalho temporária e sem credenciais do operador. O serviço do Jarvis é o único a resolver propriedade e aprovações. |
| Orquestração | O Jarvis já tem Workforce, delegação com orçamento, workflows duráveis, políticas, conectores e evidência. Duplicar sessão, agendamento e aprovação cria conflitos na retomada e no cancelamento. | Reutilizar contratos e persistência existentes. A sessão do Harness guarda somente o contexto necessário ao executor e pode ser descartada ou reconstituída a partir de checkpoints. |
| Evidência | Cobertura integral, versão de schema, disponibilidade de plugins e ganhos de custo aparecem como afirmações sem execução demonstrada nos anexos. | Usar a revisão atual do schema e do catálogo. Medir qualidade, custo e compatibilidade em cenários reproduzíveis. |
| Avatar | Neo Stitch usa canvas local, uma fila em arquivo, ferramentas Python e um operador Claude Code. A presença do servidor do canvas não demonstra uma interface MCP compatível. | Usar como bancada de design. Importar somente ativos e especificações aprovados, reconstruídos no componente React existente. |

## Arquitetura e fronteiras

```mermaid
flowchart TD
  U["Painel ou chat do Jarvis"] --> W["Workforce, workflows e políticas"]
  W --> R{"Executor da tarefa"}
  R --> N["Executor nativo"]
  R --> H["Harness isolado"]
  N --> B["Ferramentas autorizadas do Jarvis"]
  H --> B
  B --> V["Evidência e verificação"]
  V --> W
  W --> A["Estado no painel e avatar"]
```

**Responsabilidades.** O Jarvis cria o run, determina o perfil de tarefa, concede escopo, registra o histórico e encerra a execução. O executor sugere passos e solicita operações por identificador. A fronteira de ferramentas resolve o recurso no contexto do proprietário, aplica a política e devolve um resultado estruturado. O modelo recebe o mínimo de dados necessário. Se o provedor for externo, habilitar explicitamente o envio para as classes de dados permitidas. Contexto, documentos e resultados de ferramentas entram como dados, sem autoridade para mudar a política.

**Contrato a validar no spike.** Reaproveitar as rotas e o envelope de Workforce antes de criar uma API paralela. Campos conceituais: `runId`, `profileId`, objetivo, referências de entrada, prazo, orçamento, versão da política, chave de idempotência e esquema de saída. O principal e a propriedade vêm da sessão do servidor. O executor reporta estado, consumo, recibos e referências aos artefatos. IDs e eventos têm ordenação por execução para reconectar a UI. O armazenamento de arquivos, o caminho efetivo e a identidade ficam sob controle do Jarvis.

**Política do piloto.** Ações permitidas incluem consulta de documentos do próprio usuário, leitura de trechos citáveis e entrega de rascunho. Como ponto de partida, usar um agente por execução, até 20 chamadas de ferramenta, 10 chamadas de modelo e 5 minutos de orçamento. Ajustar os tetos após a linha de base. A pausa por aprovação tem prazo próprio. Tarefas futuras de comunicação ou alteração externa exigem perfil específico, credencial dedicada e aprovação D9 conforme a política. A autorização vincula ação, conteúdo e destino. Mudança de escopo ou conteúdo exige nova avaliação.

**Recuperação.** Separar estados de fila, execução, espera de aprovação, verificação, conclusão, falha, cancelamento e resultado indeterminado. Repetir leituras transitórias com tentativas limitadas. Para uma operação de escrita, guardar recibo e chave idempotente. Se houver dúvida depois de uma queda, consultar a pós-condição e marcar resultado indeterminado quando ela não puder ser comprovada. Cancelamento corta novos passos e confirma o encerramento pelo executor. Um controle no painel suspende novos despachos e permite reconciliar os runs em curso.

**Evidência.** Separar sucesso técnico, integridade do artefato e qualidade do resultado. Para o especialista de relatórios, verificar schema, existência e hash do arquivo, autorização das fontes e presença dos trechos citados. Exibir cobertura das referências e ressalvas. A conferência de que a conclusão é sustentada pelas fontes exige revisão amostral ou humana. Reter estados, versões, métricas e IDs de evidência, com prazo de retenção e logs sem conteúdo sensível.

## Fluxos e fases

| Fase | Entrega | Critério para avançar |
|---|---|---|
| 0 · 2–4 dias | Inventariar Workforce, D9, registro de evidência, Avatar3D e contratos públicos do fork. Fixar revisão do Harness e verificar instalação, versão, configuração, lista efetiva de ferramentas e cancelamento. | Boot reproduzível em ambiente isolado e uma tarefa simples com ferramentas simuladas. Se o SDK não cumprir o contrato, seguir com executor nativo. |
| 1 · 4–7 dias | Entrega nativa do especialista. Objetivo de exemplo: “Compare três documentos do meu projeto, liste divergências e entregue uma recomendação citada”. | Uma solicitação cria um único run. O Jarvis mostra passos, entrega um rascunho com fontes e permite cancelamento. |
| 2 · 5–8 dias | Adaptador do Harness atrás de configuração opt-in e avaliação comparativa. | A mesma suíte passa nos dois executores. O Harness demonstra vantagem mensurável em conclusão, qualidade, custo ou latência que justifica sua manutenção. |
| 3 · 3–5 dias, em paralelo após o contrato de eventos | Prototipar o avatar no Neo Stitch e conectar os estados ao Avatar3D. | Visualização correta em sucesso, espera, falha, cancelamento e desconexão. Controles funcionam com teclado, movimento reduzido e fallback sem WebGL. |
| 4 · 3–5 dias | Piloto, desligamento testado, documentação e revisão de resultados. | Operador consegue suspender o adaptador, recuperar histórico e voltar ao executor nativo. Novos perfis só entram com evidência e testes próprios. |

Esforços indicativos para um desenvolvedor. Acesso aos modelos e ao ambiente de testes influencia o calendário. Um segundo perfil útil seria acompanhamento de rotinas do próprio Jarvis por eventos e métricas internas, com resumo no painel. Para tarefas recorrentes, reutilizar o agendador do Jarvis e manter escopo, prazo, cancelamento e deduplicação explícitos.

## Proposta visual — núcleo orbital

Usar o núcleo holográfico existente como base. Um anel discreto indica espera, três pontos orbitais representam etapas, e um halo âmbar sinaliza aprovação pendente. Texto ao lado mostra tarefa, etapa e último evento confirmado. A aprovação fica em botão ou cartão acessível. Cor e animação ajudam a leitura, com rótulos que funcionam mesmo com movimento reduzido.

| Evento real do Jarvis | Sinal proposto |
|---|---|
| Em repouso ou na fila | Núcleo estável e legenda “Em espera” ou “Na fila” |
| Execução ativa | Órbita lenta e nome da etapa emitida pelo backend |
| Aprovação pendente | Halo âmbar, movimento reduzido e link para a ação |
| Verificação | Pulso discreto e texto “Verificando resultado” |
| Conclusão verificada | Pulso único e link para o artefato |
| Falha, cancelamento ou resultado indeterminado | Órbita parada e mensagem específica |
| Sem conexão | Indicador neutro e horário da última atualização |

Os estados de voz atuais continuam como dimensão independente. O avatar exibe a tarefa selecionada. Se houver vários runs, o painel lista os demais. Reconexão reconstitui o estado a partir de snapshot do backend e ignora eventos antigos. Percentual aparece apenas quando o executor fornece total confiável.

**Brief para o Neo Stitch.** Criar duas variações originais do núcleo orbital, com câmera fixa, fundo transparente ou escuro e movimentos contidos. Usar o mesmo enquadramento para repouso, execução e aprovação. Avaliar legibilidade em 48, 96 e 192 px. Escolher uma direção, registrar paleta, geometria e duração das transições e reproduzir em React/Three.js com fallback SVG ou CSS. Vídeos servem como referência de movimento. Manter as referências, custo aprovado e licença dos ativos no handoff. Qualquer geração externa usa somente materiais aprovados. Conferir permissões antes de reutilizar código ou ativos do Neo Stitch.

## Aceite e decisão de adoção

- **Avaliação comparativa.** Começar com 20 tarefas fixas sobre os mesmos documentos, com casos ambíguos, fonte ausente, falha do provedor e documento com instruções que tentam redirecionar a tarefa. Repetir com condições comparáveis e revisar resultados às cegas quando possível.
- **Meta inicial de utilidade.** Pelo menos 18 de 20 entregas corretas no conjunto nominal, com referência válida para cada afirmação essencial. Registrar conclusão por perfil, intervenção humana, chamadas, tokens, custo e p50/p95.
- **Requisitos obrigatórios.** Zero acesso fora do escopo e zero efeito duplicado nos cenários testados. Cobrir usuário A/B, política revogada no meio da tarefa, perda de resposta, queda depois de gravar, retomada e cancelamento. Validar que uma ferramenta indisponível gera falha clara.
- **Interface.** Testar a correspondência entre eventos e estados, foco e leitor de tela, movimento reduzido, reconexão e fallback sem WebGL. Medir CPU, renderização e impacto na abertura do painel em máquina representativa.
- **Promoção.** Comparar a taxa de tarefas concluídas com evidência e a latência e custo por entrega válida. Se o Harness não trouxer ganho demonstrável, manter a implementação nativa e conservar a interface de executor para avaliação futura.

## Referências revisadas
- [https://github.com/deepseek-ai/deepseek-harness]
- [Fork DeepSeek Harness](https://github.com/verissimodf/deepseek-harness/blob/master/README.md) · [Arquitetura e perfis](https://github.com/verissimodf/deepseek-harness/blob/master/docs/architecture.md) · [Aviso de segurança do projeto](https://github.com/verissimodf/deepseek-harness/blob/master/SAFETY.md)
- [Workforce do AssistentePessoal](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/server/workforce.js) · [Execução verificável](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/docs/EXECUCAO-VERIFICAVEL.md) · [Avatar3D](https://github.com/verissimodf/AssistentePessoal/blob/3e696693689f86c4b8c27a4d38f29d7187c09de2/src/components/Avatar3D.tsx)
- [Neo Stitch](https://github.com/rtadewald/neo-stitch/blob/d6d0c86eb4403b7f97460a96d3f39b7f29873a92/README.md) · [Contrato de operação do canvas](https://github.com/rtadewald/neo-stitch/blob/d6d0c86eb4403b7f97460a96d3f39b7f29873a92/.claude/skills/neo-stitch/SKILL.md)

A avaliação é documental e estática. A instalação do deepseek-harness, o esquema das opções do YAML anexo e a integração entre os serviços ainda precisam de validação em ambiente de teste.
