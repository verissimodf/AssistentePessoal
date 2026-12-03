# Estúdio (stable-diffusion.cpp sd-server) com backend CUDA compilado na imagem.
# `runtime/` (build Vulkan pré-compilado) NÃO é copiado: o binário CUDA é construído
# aqui a partir do commit fixo, com o submódulo ggml.
FROM nvidia/cuda:13.5.0-devel-ubuntu24.04 AS build
ARG SD_COMMIT=fc350be2ceeeb859bcc201ac435591ed7d46821d
ARG CUDA_ARCH=86
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates cmake build-essential git \
 && ln -sf /usr/local/cuda/lib64/stubs/libcuda.so /usr/local/cuda/lib64/stubs/libcuda.so.1 \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /src
RUN git init && git remote add origin https://github.com/leejet/stable-diffusion.cpp.git \
 && git fetch --depth 1 origin "$SD_COMMIT" && git checkout FETCH_HEAD \
 && git submodule update --init --depth 1 ggml thirdparty/cutlass
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release \
      -DSD_CUDA=ON -DSD_BUILD_EXAMPLES=ON \
      -DSD_SERVER_BUILD_FRONTEND=OFF -DSD_WEBP=OFF -DSD_WEBM=OFF \
      -DGGML_NATIVE=OFF -DCMAKE_CUDA_ARCHITECTURES="$CUDA_ARCH" \
      -DCMAKE_EXE_LINKER_FLAGS="-L/usr/local/cuda/lib64/stubs -Wl,-rpath-link,/usr/local/cuda/lib64/stubs" \
 && cmake --build build --config Release --target sd-server --target sd-cli -j4

FROM nvidia/cuda:13.5.0-runtime-ubuntu24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
       libgomp1 ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

# Copia binários e backends compartilhados (libggml-*), quando existirem.
COPY --from=build /src/build/bin/ /opt/sd/
COPY entrypoint.sh /opt/entrypoint.sh
RUN chmod +x /opt/sd/sd-server /opt/sd/sd-cli /opt/entrypoint.sh

ENV LD_LIBRARY_PATH=/opt/sd
EXPOSE 7870
ENTRYPOINT ["/opt/entrypoint.sh"]
