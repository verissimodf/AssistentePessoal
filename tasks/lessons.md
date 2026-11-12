# Lessons Learned & Engineering Playbook

## 1. Node.js HTTP Keep-Alive Timeout & Undici Connection Pooling on Windows
- **Sintoma:** `TypeError: fetch failed` em requisições HTTP locais (`fetch(base + path, { method: "POST" })`) em testes longos no Windows.
- **Causa Raiz:** O `http.Server` do Node possui por padrão `keepAliveTimeout = 5000` (5 segundos). Quando testes realizam processamento local ou pausas entre requisições que excedem 5 segundos, o servidor fecha o socket TCP inativo. No Windows (Winsock), o pool de conexões do Undici tenta reutilizar o socket fechado, sofrendo `ECONNRESET`. Como o método era `POST` (não-idempotente), o Undici não realiza retry automático e lança `TypeError: fetch failed`.
- **Regra de Prevenção:**
  1. Configurar explicitamente `keepAliveTimeout = 60_000` e `headersTimeout = 65_000` no servidor HTTP retornado por `createApp()`.
  2. Em testes com suites longas e múltiplos nós/passos, utilizar `connection: "close"` no cliente de teste ou implementar retry transparente em erros de socket transitórios.

## 2. Comandos Shell e Compatibilidade Multiplataforma (Windows vs POSIX)
- **Sintoma:** Falha em `run_command` com `'touch' não é reconhecido como um comando interno ou externo` em ambientes Windows onde ferramentas POSIX não estão no `PATH`.
- **Causa Raiz:** `touch` e utilitários Unix não são comandos nativos do `cmd.exe` do Windows.
- **Regra de Prevenção:**
  1. Testes de ponta a ponta que executam comandos do host através de `run_command` devem prover shims seguros de plataforma (ex.: `touch.cmd` delegando para script `node -e fs` em diretório temporário no `PATH`) para garantir paridade 100% verde tanto no Linux quanto no Windows sem depender de binários externos pré-instalados.
