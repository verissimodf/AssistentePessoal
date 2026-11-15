# Lessons Learned & Engineering Playbook

## 1. Node.js HTTP Keep-Alive Timeout & Undici Connection Pooling on Windows
- **Sintoma:** `TypeError: fetch failed` em requisições HTTP locais (`fetch(base + path, { method: "POST" })`) em testes longos no Windows.
- **Causa Raiz:** O `http.Server` do Node possui por padrão `keepAliveTimeout = 5000` (5 segundos). Quando testes realizam processamento local ou pausas entre requisições que excedem 5 segundos, o servidor fecha o socket TCP inativo. No Windows (Winsock), o pool de conexões do Undici tenta reutilizar o socket fechado, sofrendo `ECONNRESET`. Como o método era `POST` (não-idempotente), o Undici não realiza retry automático e lança `TypeError: fetch failed`.
- **Regra de Prevenção:**
  1. Configurar explicitamente `keepAliveTimeout = 60_000` e `headersTimeout = 65_000` no servidor HTTP retornado por `createApp()`.
  2. Em testes com suites longas e múltiplos nós/passos, utilizar `connection: "close"` no cliente de teste ou implementar retry transparente em erros de socket transitórios.

## 2. Finalização de investigação REA: evidência e estados terminais

- **Sintoma:** o teste de REA aguardava 4 minutos, a investigação continuava `running` e a reexecução idempotente falhava porque esperava `completed`.
- **Causa raiz:** três bloqueios encadeados. `resolveApproval` devolvia apenas `{ output, status }`, então `index.js` nunca via `reaEvidence` e não chamava `finalizeReaInvestigation`. O finalizador validava `action.projectId`, campo que `queueReaApproval` nunca gravava. Por fim, `updateInvestigationStatus` tentava atualizar `investigations.evidence_id`, coluna inexistente no schema v37; a relação correta é `evidence.investigation_id`.
- **Regra de prevenção:** propagar o resultado estruturado da ferramenta até o finalizador; derivar o projeto da investigação, não do payload de aprovação; e nunca gravar colunas que não existem no schema. Inserir evidência e concluir a investigação na mesma transação.
- **Verificação que prova a correção:** `tests/engineering-phase1.test.mjs` conclui em menos de 1 s com `completed`, `evidence_id` derivado e exatamente uma evidência; o teste de falha controlada confirma rollback e estado `failed`.
- **Guarda de recorrência:** o teste cobre segunda solicitação durante `running`, reexecução após `completed`, vínculo `evidence.investigation_id` e falha de persistência sem evidência órfã.

## 3. REA real: PATH do host não é o PATH do container

- **Sintoma:** `command -v rea` retorna vazio no host, mas a integração funciona no container.
- **Causa raiz:** o binário global do npm está em `~/.local/node-v22.22.2-linux-x64/bin/rea`
  (fora do `PATH` padrão do host); a imagem instala o mesmo pacote em `/usr/local/bin/rea`.
- **Regra de prevenção:** antes de testar REA no host, confirme `command -v rea` e
  `readlink -f "$(command -v rea)"` com o mesmo `PATH` do serviço. Se necessário, prefixe
  `~/.local/node-v22.22.2-linux-x64/bin` ao `PATH`; sem isso, o spawn falha com `ENOENT`.
- **Verificação que prova a correção:** teste Engineering com REA real passou 15/15 em banco
  temporário; `/rea` real passou 10/10; artefatos de 206.828 e 139.118 bytes, respectivamente.
- **Guarda de recorrência:** a documentação de configuração registra o caminho do host e do
  container, e o teste real é executado com o binário resolvido explicitamente.

## 4. Comandos Shell e Compatibilidade Multiplataforma (Windows vs POSIX)
- **Sintoma:** Falha em `run_command` com `'touch' não é reconhecido como um comando interno ou externo` em ambientes Windows onde ferramentas POSIX não estão no `PATH`.
- **Causa Raiz:** `touch` e utilitários Unix não são comandos nativos do `cmd.exe` do Windows.
- **Regra de Prevenção:**
  1. Testes de ponta a ponta que executam comandos do host através de `run_command` devem prover shims seguros de plataforma (ex.: `touch.cmd` delegando para script `node -e fs` em diretório temporário no `PATH`) para garantir paridade 100% verde tanto no Linux quanto no Windows sem depender de binários externos pré-instalados.
