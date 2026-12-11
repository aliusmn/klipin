#!/bin/sh
set -e
mkdir -p /data/storage /data/models
sh /whisper-model.sh
# Keep yt-dlp (and its YouTube challenge solver, yt-dlp-ejs) current — YouTube changes often.
pip3 install -q --break-system-packages -U "yt-dlp[default]" >/dev/null 2>&1 || true
if [ "$1" = "node" ] && [ "$2" = "dist/server.js" ]; then node dist/db/migrate.js; fi
exec "$@"
