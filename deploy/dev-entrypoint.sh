#!/bin/sh
set -e
mkdir -p /data/storage /data/models
# Only the worker transcribes, so only it downloads the whisper model (NEEDS_WHISPER=1).
if [ "${NEEDS_WHISPER:-0}" = "1" ]; then sh /whisper-model.sh; fi
exec "$@"
