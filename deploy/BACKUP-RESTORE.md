# Backup e restauração — J.A.R.V.I.S. (Docker)

## O que é feito

`deploy/backup-data.sh` produz uma cópia **consistente** do estado do assistente:

| Item | Como | Por quê |
|---|---|---|
| `jarvis.db` | `VACUUM INTO` sobre o SQLite **ativo** (`mode=ro`) | Cópia íntegra e WAL-safe, sem bloquear o escritor e sem copiar `-wal`/`-shm` inconsistentes |
| `master.key` | `cp -p` | Sem ela o banco não é utilizável (segredos das settings são AES-256-GCM) |
| `voices/` | `cp -a` | Vozes clonadas |
| `mail-archive/` | `cp -a` (se existir) | Arquivo local de e-mail (PR-M1): MIME bruto e anexos cifrados por conta. Sem a `master.key` é inútil; com ela, é o arquivo completo — restaure sempre junto do banco e da chave |
| `SHA256SUMS.txt` | `sha256sum` | Verificação posterior |

- Destino padrão: `/opt/laytech-ai/jarvis-data-backups/<AAAAmmddTHHMMSS>/`
- Permissões: `umask 077` (diretório e arquivos acessíveis só ao dono).
- Retenção: mantém os **7** mais recentes (`JARVIS_BACKUP_KEEP`).
- O diretório de dados vivo **nunca** é modificado.
- Nenhum conteúdo de arquivo ou segredo é impresso nos logs.

## Automação (systemd de usuário)

```
jarvis-data-backup.timer   -> dispara diariamente (Persistent=true)
jarvis-data-backup.service -> ExecStart=deploy/backup-data.sh
```

Operação:

```bash
systemctl --user list-timers jarvis-data-backup.timer   # próximo disparo
systemctl --user start jarvis-data-backup.service       # execução manual
journalctl --user -u jarvis-data-backup.service -n 20   # resultado
```

Variáveis aceitas: `JARVIS_DATA_DIR`, `JARVIS_BACKUP_DIR`, `JARVIS_BACKUP_KEEP`.

## Verificar um backup

```bash
BK=/opt/laytech-ai/jarvis-data-backups/<stamp>
( cd "$BK" && sha256sum -c SHA256SUMS.txt )
sqlite3 "file:$BK/jarvis.db?mode=ro" "PRAGMA user_version; PRAGMA integrity_check;"
```

## Ensaio automatizado de restauração (restore drill — Fase 0, item 0.7/D6)

Backup que nunca foi restaurado é hipótese. O ensaio restaura um backup em
diretório **isolado** e verifica o conjunto, sem tocar nos dados vivos e sem
parar o container:

```bash
cd /opt/laytech-ai/AssistentePessoal
BK=$(ls -1dt /opt/laytech-ai/jarvis-data-backups/*/ | head -1)
node scripts/restore-drill.mjs --backup "$BK"
```

O que ele verifica, com relatório em pt-BR e exit code (`0` aprovado, `1`
reprovado, `2` recusa de segurança):

- hashes de todos os arquivos do manifesto `SHA256SUMS.txt` (ausente = aviso,
  típico de backup antigo);
- `PRAGMA integrity_check` e `foreign_key_check` do banco restaurado;
- schema (`user_version`) igual ao esperado, lido de `server/migrations.js`
  (maior `version`) — backup de outra release reprova até você confirmar a
  compatibilidade/migração;
- `master.key` presente e não vazia (só o tamanho é conferido; o conteúdo
  nunca é impresso nem decifrado);
- `mail-archive/` e `voices/` restaurados com a mesma contagem de arquivos
  do backup, quando existem nele;
- **tempo de recuperação medido** (cópia + verificações) — é o seu RTO
  observado para esse backup.

Segurança do ensaio: a origem é somente leitura; o destino padrão é um
diretório temporário apagado ao final (`--keep` mantém para depuração);
destino dentro do DATA_DIR de produção, sobreposto ao backup ou existente
não-vazio sem `--force` é **recusado antes de qualquer escrita**; destino
informado por você nunca é apagado pelo script.

Etapa opcional — subir o conjunto restaurado num container isolado (rede
nenhuma, health sondado de dentro) antes de confiar nele:

```bash
node scripts/restore-drill.mjs --backup "$BK" --keep \
  --container-image assistente-pessoal:1.16.0
```

Sem `--container-image`, o relatório marca a etapa como **não executada** —
nunca como aprovada. No CI, o mesmo ensaio roda em modo sintético
(`tests/restore-drill.test.mjs`: backup gerado em memória de teste, incluindo
casos negativos de hash divergente, schema divergente e destino inseguro).

### Frequência e agendamento (ação do operador)

Sugerido: **mensal** e **após toda mudança de schema/release**. Nada é
agendado automaticamente por este repositório — para agendar no host, por
exemplo com systemd de usuário (ajuste caminhos e crie as units você mesmo):

```
# ~/.config/systemd/user/jarvis-restore-drill.service
[Unit]
Description=Ensaio de restauração do J.A.R.V.I.S.
[Service]
Type=oneshot
WorkingDirectory=/opt/laytech-ai/AssistentePessoal
ExecStart=/bin/bash -c 'BK=$(ls -1dt /opt/laytech-ai/jarvis-data-backups/*/ | head -1); node scripts/restore-drill.mjs --backup "$BK"'

# ~/.config/systemd/user/jarvis-restore-drill.timer
[Unit]
Description=Ensaio mensal de restauração
[Timer]
OnCalendar=monthly
Persistent=true
[Install]
WantedBy=timers.target
```

```bash
systemctl --user daemon-reload
systemctl --user enable --now jarvis-restore-drill.timer
journalctl --user -u jarvis-restore-drill.service -n 30   # último relatório
```

Equivalente em cron: `0 4 1 * *` com o mesmo comando do `ExecStart`.

## Restaurar (procedimento completo)

> O container é o **único escritor** do banco. Sempre pare-o antes de substituir arquivos.

1. **Parar o escritor** (o container):
   ```bash
   cd /opt/laytech-ai/AssistentePessoal
   docker compose -f docker-compose.yml down
   ```
2. **Preservar o estado atual** (nunca sobrescrever sem cópia):
   ```bash
   mv data data.pre-restore.$(date +%Y%m%dT%H%M%S)
   mkdir -p data
   ```
3. **Copiar o backup**:
   ```bash
   BK=/opt/laytech-ai/jarvis-data-backups/<stamp>
   cp -p "$BK/jarvis.db" "$BK/master.key" data/
   cp -a "$BK/voices" data/ 2>/dev/null || mkdir -p data/voices
   cp -a "$BK/mail-archive" data/ 2>/dev/null || true
   chmod 600 data/jarvis.db data/master.key
   ```
4. **Conferir antes de subir**:
   ```bash
   sqlite3 "file:data/jarvis.db?mode=ro" "PRAGMA user_version; PRAGMA integrity_check;"
   ```
   Esperado: `integrity_check` = `ok` e `user_version` igual ao schema da versão que gerou o
   backup. Confira o schema da sua versão em `server/migrations.js` (maior `version` das
   migrações; na release 1.16.0 é **47**). Um backup de release anterior terá valor menor —
   nesse caso, confirme a compatibilidade/migração antes de subir o container.
5. **Subir o container**:
   ```bash
   docker compose -f docker-compose.yml up -d --no-build
   docker compose -f docker-compose.yml ps
   curl -s http://<ip-interno>:7777/api/health
   ```
6. **Rollback da restauração** (se algo falhar): parar o container e renomear `data` de volta para `data.pre-restore.<stamp>`.

## Limitações conhecidas

- Este runbook é operacional; a política completa (RPO/RTO, cifragem, off-host, retenção e restore drill) está em [`docs/RECUPERACAO.md`](../docs/RECUPERACAO.md) (a versão 1.8.2 foi arquivada em [`docs/historico/`](../docs/historico/README.md)). O timer systemd **está instalado/habilitado**; em 2026-10-25 ele falhava porque o script não tinha bit de execução (`203/EXEC`), corrigido localmente com `chmod 755` e validado em 2026-10-26.

- O destino fica no **mesmo disco** (`/opt`). Protege contra erro humano e corrupção lógica, **não** contra falha do disco — replicar para outro host/volume quando houver.
- Não há backup do `-wal` em tempo real: `VACUUM INTO` já consolida o conteúdo confirmado.
- O backup não inclui a imagem Docker (reconstruível via `Dockerfile`) nem `.env` (sem segredos hoje).
