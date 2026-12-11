#!/bin/sh
# Download the whisper model on first start (persisted in the /data volume).
# The api and worker containers share /data and both run this script, so an exclusive lock makes the second
# one wait for the first download instead of writing the same file at the same time. The download goes to a
# per-process temp file and is renamed into place only when complete, so a crash never leaves a half model.
set -e
: "${WHISPER_MODEL:?WHISPER_MODEL is not set}"
mkdir -p "$(dirname "$WHISPER_MODEL")"
(
  flock 9
  # Leftovers from a container that was stopped mid-download. Safe to delete: only the lock holder downloads.
  rm -f "$WHISPER_MODEL".part.*
  if [ ! -f "$WHISPER_MODEL" ]; then
    name=$(basename "$WHISPER_MODEL")
    tmp="$WHISPER_MODEL.part.$$"
    echo "Downloading whisper model $name …"
    if curl -L --fail --retry 3 -o "$tmp" "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/$name"; then
      mv "$tmp" "$WHISPER_MODEL"
    else
      rm -f "$tmp"
      echo "Failed to download whisper model $name" >&2
      exit 1
    fi
  fi
) 9>"$WHISPER_MODEL.lock"
