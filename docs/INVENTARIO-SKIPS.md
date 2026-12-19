# Inventário de testes pulados (skip)

Fase 1, item 1.10. Levantado em 18/12/2026 sobre a `main` pós-#167 buscando
`.skip`, `t.skip` e `{ skip: ... }` em `tests/` e `src/`.

**Conclusão: nenhum skip incondicional.** Todos são condicionais de ambiente
(plataforma, binário ausente, permissão do host) e o caso roda onde o ambiente
suporta — em especial no CI Linux, que é onde a suíte vale como trava. Nenhum
skip foi removido: remover sem evidência só trocaria skip honesto por falha
espúria no host do operador.

| Arquivo | Condição | Motivo evidenciado | Ação/prazo |
|---|---|---|---|
| `tests/browser-tool.test.mjs` | Windows | Integração do navegador gerenciado exige Unix sockets (Linux) | Manter; revisar se o navegador ganhar transporte Windows |
| `tests/computer.test.mjs` | Windows | Idem (Unix sockets) | Manter; idem |
| `tests/browser-egress-proxy.test.mjs` | Windows | Proxy de egresso POSIX | Manter |
| `tests/approval-cancel.test.mjs` | não-Linux | Requer `setsid` do Linux | Manter |
| `tests/run-limits.test.mjs` | Windows | Kill de grupo de processos é POSIX | Manter |
| `tests/execution-evidence.test.mjs` | Windows (2 casos) | Comando Unix longo / utilitários Unix (`yes`, `head`) | Manter |
| `tests/studio-social.test.mjs` | Windows | `execFile` de script só no POSIX; produção usa HTTP | Manter |
| `tests/tutorials.test.mjs` | sem `ffmpeg` | Pipeline de tutorial depende do binário | Manter; CI instala ffmpeg |
| `tests/tutorials-http.test.mjs` | sem `ffmpeg` | Idem | Manter; CI instala ffmpeg |
| `tests/studio-upload.test.mjs` | sem `ffmpeg`/PNG | Validação de ativo de imagem depende do binário | Manter; CI instala ffmpeg |
| `tests/entrypoint-exit-reporter.test.mjs` | sem bash funcional | Reporter de saída do entrypoint é shell | Manter |
| `tests/compose-provider-policy.test.mjs` | sem Docker Compose | Política de provider é validada contra o compose real | Manter |
| `tests/gigabrain.test.mjs` | store não inicializada no ambiente | Skip com motivo dinâmico (`init.status` + stderr), não silêncio | Manter; se passar a pular no CI, investigar a inicialização |
| `tests/skills-agent-skills-integration.test.mjs` | `EPERM`/`EACCES` ao criar symlink | Host sem permissão para symlink | Manter |
| `tests/check-server-types.test.mjs` | `typescript` não instalado | Trava de tipos (1.1) precisa das devDependencies da raiz; CI instala com `npm ci` | Manter; localmente, `npm ci` na raiz ativa a trava |

Não são skips de teste (falsos positivos da busca): a fixture de contagem em
`tests/check-docs-consistency.test.mjs` (string com `test.skip` de exemplo),
`res.skipped` em `tests/proactive.test.mjs` e
`tests/security-hardening-2026-11.test.mjs` (campo de resultado), e o padrão
`.todo` citado em `scripts/check-docs-consistency.mjs`.

Regra daqui em diante: skip novo entra nesta tabela no mesmo PR, com condição,
motivo e ação. Skip incondicional (`test.skip` sem condição de ambiente) não
entra — caso quebrado se corrige ou se remove com justificativa no PR.
