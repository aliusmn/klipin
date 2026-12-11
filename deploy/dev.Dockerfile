# Development image for docker-compose.dev.yml: one image for api, worker and web.
# Source code is synced in by `docker compose watch`; this image only holds tools and node_modules.

# ── whisper.cpp build stage (same as production) ───────────────────────
FROM debian:bookworm-slim AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends git cmake build-essential ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 https://github.com/ggml-org/whisper.cpp /src \
 && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF \
 && cmake --build /src/build -j --config Release --target whisper-cli

# ── dev runtime ─────────────────────────────────────────────────────────
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg python3 python3-pip espeak-ng ca-certificates curl fontconfig \
      libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 \
      libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
 && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default]" edge-tts "opencv-python-headless>=4.10,<5" \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /src/build/bin/whisper-cli /usr/local/bin/whisper-cli

WORKDIR /app
# Dependencies first (Linux builds of native packages; never the Windows node_modules from the host).
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci
# Initial copy of the source; afterwards `docker compose watch` keeps it in sync.
COPY apps apps

COPY deploy/whisper-model.sh /whisper-model.sh
COPY deploy/dev-entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh /whisper-model.sh
ENV NODE_ENV=development NEXT_TELEMETRY_DISABLED=1
ENTRYPOINT ["/entrypoint.sh"]
