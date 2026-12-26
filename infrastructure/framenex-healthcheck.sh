#!/usr/bin/env sh
set -eu

base_url="${FRAMENEX_HEALTH_URL:-http://127.0.0.1}"

curl --fail --silent --show-error --max-time 10 "$base_url/livez" >/dev/null
curl --fail --silent --show-error --max-time 10 "$base_url/readyz" >/dev/null

echo "FrameNex edge and API health checks passed"
