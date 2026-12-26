#!/usr/bin/env sh
set -eu

# Run from the checked-out repository on the target VM. This is intentionally
# conservative: a dirty checkout aborts instead of overwriting operator work.
app_dir="${FRAMENEX_APP_DIR:-/opt/framenex-ai}"
release_ref="${FRAMENEX_RELEASE_REF:-main}"
health_url="${FRAMENEX_HEALTH_URL:-http://127.0.0.1}"
compose_file="${FRAMENEX_COMPOSE_FILE:-infrastructure/docker-compose.yml}"

cd "$app_dir"
git diff --quiet && git diff --cached --quiet || {
  echo "Refusing deployment: $app_dir has uncommitted changes" >&2
  exit 20
}

previous_ref="$(git rev-parse HEAD)"
rollback() {
  echo "Deployment failed; restoring $previous_ref" >&2
  git checkout --detach "$previous_ref"
  docker compose -f "$compose_file" up -d --build
  FRAMENEX_HEALTH_URL="$health_url" sh infrastructure/framenex-healthcheck.sh
}
trap rollback ERR

git fetch --prune origin main
git checkout --detach "$release_ref"
docker compose -f "$compose_file" up -d --build
FRAMENEX_HEALTH_URL="$health_url" sh infrastructure/framenex-healthcheck.sh

trap - ERR
echo "FrameNex release $(git rev-parse --short HEAD) deployed and healthy"
