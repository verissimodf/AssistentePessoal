# Operação de containers — restauração e auditoria de eventos

## O que aconteceu (2026-11-07)

Todos os containers do host foram parados por um `docker stop` explícito via API às
08:34:30 (horário local). A evidência no journal do daemon é `hasBeenManuallyStopped=true`
e `error="restart canceled"`, seguida de `Container failed to exit within 10s of kill` para
quem ignorou o SIGTERM. Não houve OOM (`OOMKilled=false`, nenhuma linha de OOM no kernel) e
não houve reboot. Vinte minutos depois o `docker.service` foi reiniciado.

Como `restart: unless-stopped` **não** religa um container parado manualmente, tudo ficou
fora do ar por ~10h — inclusive o nginx, que não sobe se um upstream não resolver o DNS.

## Regras operacionais

- **`restart: always`** nos stacks de infraestrutura. Diferente de `unless-stopped`, ele
  religa o container mesmo depois de um stop manual seguido de restart do daemon.
- **Nginx é o último a subir.** Ele resolve os upstreams por DNS no start; a ordem está em
  `scripts/restore-containers.sh`.
- **`docker.sock` nunca é montado cru** em agente autônomo. O OpenHands usa um
  `docker-socket-proxy` com allowlist (`CONTAINERS`, `EXEC`, `IMAGES`, `NETWORKS`,
  `VOLUMES`, `BUILD`, `POST`, `INFO`) e `SYSTEM`/`SWARM`/`SECRETS`/`CONFIGS`/`EVENTS`
  negados. O `assistente-pessoal` não monta o socket.

## Restaurar tudo

```bash
./scripts/restore-containers.sh --status   # só mostra o estado
./scripts/restore-containers.sh            # sobe na ordem de dependência
```

O script é idempotente (`compose up -d`) e registra em `/opt/laytech-ai/logs/restore-containers.log`.

## Auditoria de eventos do Docker

`scripts/docker-events-logger.sh` registra `create/start/stop/die/exec` com timestamp em
`/opt/laytech-ai/logs/docker-events.log` (rotação em 50 MB). Roda como serviço systemd **de
usuário** (o usuário está no grupo `docker`; não precisa de root), com linger já habilitado:

```bash
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/docker-events-logger.service <<'UNIT'
[Unit]
Description=Docker events logger
After=default.target

[Service]
Type=simple
ExecStart=/bin/bash /opt/laytech-ai/scripts/docker-events-logger.sh
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now docker-events-logger.service
```

### Atribuição de autoria (exige root)

O logger cobre **quando** e **o quê**. Para saber **quem** chamou o socket, o auditd precisa
ser habilitado por um administrador com sudo:

```bash
sudo apt install -y auditd
sudo tee /etc/audit/rules.d/docker.rules >/dev/null <<'EOF'
-w /var/run/docker.sock -p rwxa -k docker_sock
EOF
sudo augenrules --load
sudo systemctl enable --now auditd
```

Consulta: `sudo ausearch -k docker_sock -ts recent`.

## Pós-deploy

Cookie de sessão `Secure` (item 0.6/D5): deixe `JARVIS_COOKIE_SECURE` vazio (auto) e
defina `JARVIS_TRUSTED_PROXIES` no `.env` com o IP/CIDR do Nginx na rede Docker, com o
`map $jarvis_forwarded_proto` do bloco Nginx aplicado. Confira no pós-deploy: login pelo
HTTPS externo emite `Secure`; login HTTP na LAN/tailnet continua funcionando sem a flag.
Não defina `JARVIS_COOKIE_SECURE=1` enquanto houver acesso HTTP autenticado (o tailnet
deixaria de autenticar).
