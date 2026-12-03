# Worker de vídeo do Estúdio (WanGP)
#
# Dois modos:
#   - contrato/CI: WANGP_FAKE=1 — não precisa de GPU nem pesos, gera um MP4 sintético.
#   - real: requer WanGP instalado em /opt/WanGP com as dependências Python do projeto
#     (PyTorch + requirements) já resolvidas na imagem ou num virtualenv montado.
#     O MVP foi validado em modo falso; a imagem real não foi construída neste host.
FROM python:3.15-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY worker.py wangp_adapter.py ./

ENV PYTHONUNBUFFERED=1 \
    WANGP_ROOT=/opt/WanGP \
    WANGP_WORK_DIR=/work \
    PORT=8091

RUN mkdir -p /work && chown -R 1000:1000 /work /app
USER 1000:1000

EXPOSE 8091
CMD ["python", "worker.py"]
