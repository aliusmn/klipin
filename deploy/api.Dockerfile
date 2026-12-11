# ── whisper.cpp build stage ─────────────────────────────────────────────
FROM debian:bookworm-slim AS whisper
RUN apt-get update && apt-get install -y --no-install-recommends git cmake build-essential ca-certificates && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 https://github.com/ggml-org/whisper.cpp /src \
 && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF -DBUILD_SHARED_LIBS=OFF \
 && cmake --build /src/build -j --config Release --target whisper-cli

# ── app build stage ─────────────────────────────────────────────────────
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
RUN npm ci --workspace apps/api --include-workspace-root
COPY apps/api apps/api
RUN npm run build -w apps/api && npm prune --omit=dev --workspace apps/api

# ── runtime ─────────────────────────────────────────────────────────────
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      ffmpeg python3 python3-pip espeak-ng ca-certificates curl fontconfig \
      libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 \
      libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
 && pip3 install --no-cache-dir --break-system-packages "yt-dlp[default]" edge-tts "opencv-python-headless>=4.10,<5" \
 && rm -rf /var/lib/apt/lists/*
COPY --from=whisper /src/build/bin/whisper-cli /usr/local/bin/whisper-cli
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/package.json ./apps/api/package.json
COPY apps/api/drizzle ./apps/api/drizzle
COPY apps/api/fonts ./apps/api/fonts
COPY apps/api/py ./apps/api/py
COPY deploy/api-entrypoint.sh /entrypoint.sh
COPY deploy/whisper-model.sh /whisper-model.sh
RUN chmod +x /entrypoint.sh /whisper-model.sh
WORKDIR /app/apps/api
ENV NODE_ENV=production STORAGE_DIR=/data/storage FONTS_DIR=/app/apps/api/fonts WHISPER_MODEL=/data/models/ggml-small.bin
ENTRYPOINT ["/entrypoint.sh"]
CMD ["node", "dist/server.js"]
