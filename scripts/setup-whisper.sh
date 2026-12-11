#!/usr/bin/env bash
# Builds whisper.cpp (offline speech-to-text) and downloads a multilingual model.
# Usage: scripts/setup-whisper.sh [model]   model: base | small (default) | medium | large-v3-turbo
set -euo pipefail
MODEL="${1:-small}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
mkdir -p "$ROOT/models"

if ! command -v whisper-cli >/dev/null 2>&1; then
  echo "▶ Building whisper.cpp…"
  TMP="$(mktemp -d)"
  git clone --depth 1 https://github.com/ggml-org/whisper.cpp "$TMP/whisper.cpp"
  cmake -S "$TMP/whisper.cpp" -B "$TMP/whisper.cpp/build" -DCMAKE_BUILD_TYPE=Release -DWHISPER_BUILD_TESTS=OFF
  cmake --build "$TMP/whisper.cpp/build" -j --config Release --target whisper-cli
  sudo install -m 755 "$TMP/whisper.cpp/build/bin/whisper-cli" /usr/local/bin/whisper-cli || install -m 755 "$TMP/whisper.cpp/build/bin/whisper-cli" "$ROOT/models/whisper-cli"
  rm -rf "$TMP"
fi

FILE="$ROOT/models/ggml-$MODEL.bin"
if [ ! -f "$FILE" ]; then
  echo "▶ Downloading model ggml-$MODEL.bin…"
  curl -L --fail -o "$FILE" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-$MODEL.bin"
fi
echo "✔ whisper ready. Set WHISPER_MODEL=$FILE"
