# Imagem do Estúdio (stable-diffusion.cpp sd-server) com Vulkan/NVIDIA via CDI.
# `runtime/` NÃO é versionado: rode `deploy/studio-sd/prepare.sh` antes do build.
FROM ubuntu:26.04

RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       libvulkan1 libglvnd0 libnvidia-gl-595 mesa-vulkan-drivers vulkan-tools libgomp1 libx11-6 libxext6 ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

COPY runtime/ /opt/sd/
COPY entrypoint.sh /opt/entrypoint.sh
RUN chmod +x /opt/sd/sd-server /opt/entrypoint.sh

ENV LD_LIBRARY_PATH=/opt/sd
EXPOSE 7870
ENTRYPOINT ["/opt/entrypoint.sh"]
