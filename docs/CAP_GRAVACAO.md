# Cap Desktop — instalação e captura

## Instalação (sem root)

```bash
cd /tmp
curl -L -o cap.AppImage https://cap.so/download/linux-appimage
chmod +x cap.AppImage
./cap.AppImage --appimage-extract
sudo=false
mkdir -p /opt/laytech-ai/bin/cap
cp -a squashfs-root/. /opt/laytech-ai/bin/cap/
# atalho opcional
mkdir -p ~/.local/share/applications
cp /opt/laytech-ai/bin/cap/Cap.desktop ~/.local/share/applications/
```

Versão instalada em 2026-11-09: AppImage oficial (126 MB), binário GPUI em
`/opt/laytech-ai/bin/cap/usr/bin/Cap`.

## Situação real da captura neste host

- O Cap inicia e registra o app id `so.cap.Cap` no portal (`xdg-desktop-portal`), mas **não
  abre janela no X11** (`DISPLAY=:10.0`): o frontend GPUI do Cap depende de sessão
  Wayland/portal de screencast.
- Não há compositor Wayland (`weston/sway`) nem backend de screencast
  (`xdg-desktop-portal-gnome/kde` + PipeWire) instalados, e a instalação exige `sudo`
  interativo (indisponível nesta sessão).
- Consequência: a **captura real** usada no pipeline de tutorial é feita por `ffmpeg
  x11grab` na sessão Xvfb `:10.0` (já validada), não pelo Cap. O Cap fica instalado para uso
  quando houver sessão gráfica real.

## Captura real usada (equivalente)

```bash
ffmpeg -y -f x11grab -video_size 1280x720 -framerate 30 -i :10.0 \
  -t 12 -c:v libx264 -pix_fmt yuv420p /tmp/demo.mp4
```

Depois, envie o MP4 em **Tutoriais** no painel: o pipeline transcreve (Whisper local),
gera capítulos/Short/legenda e thumbnail, e a galeria serve a prévia autenticada.

## Quando houver sessão Wayland

1. `XDG_SESSION_TYPE=wayland` e portal de screencast ativo.
2. Execute `/opt/laytech-ai/bin/cap/AppRun` na sessão do usuário.
3. Grave pelo Cap (Instant/Studio) e importe o arquivo em **Tutoriais**.

Nada no JARVIS depende do Cap: o pipeline aceita qualquer MP4.
