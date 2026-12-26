#!/usr/bin/env sh
set -eu

app_dir="${FRAMENEX_APP_DIR:-/opt/framenex}"
source_dir="${FRAMENEX_SOURCE_DIR:?FRAMENEX_SOURCE_DIR is required}"
release_ref="${FRAMENEX_RELEASE_REF:-main}"
expected_sha="${FRAMENEX_EXPECTED_RELEASE_SHA:-}"
public_url="${FRAMENEX_PUBLIC_URL:-https://framenex-student-pilot.eastasia.cloudapp.azure.com}"
owner_user="${FRAMENEX_OWNER:-framenex}"
operator_user="${FRAMENEX_OPERATOR:-framenexops}"
service_units="${FRAMENEX_SERVICE_UNITS:-framenex-web.service framenex-api.service framenex-worker.service}"
min_free_mb="${FRAMENEX_MIN_FREE_MB:-4096}"

fail() { echo "FrameNex native deployment failed: $*" >&2; exit 1; }

[ -d "$app_dir" ] || fail "application directory $app_dir does not exist"
[ -d "$source_dir" ] || fail "source directory $source_dir does not exist"
[ -f "$app_dir/.env" ] || fail "refusing deployment because $app_dir/.env is missing"
for command in node npm rsync systemctl curl df awk git; do
  command -v "$command" >/dev/null 2>&1 || fail "required command not found: $command"
done

case "$app_dir$source_dir$release_ref$expected_sha$public_url$owner_user$operator_user$service_units" in
  *[\"\'\;\&\|]*) fail "unsafe deployment argument";;
esac
case "$public_url" in http://*|https://*) ;; *) fail "public URL must be a plain http(s) URL";; esac

available_kb="$(df -Pk "$app_dir" | awk 'NR==2 {print $4}')"
available_mb=$((available_kb / 1024))
[ "$available_mb" -ge "$min_free_mb" ] || fail "only ${available_mb}MB free; need at least ${min_free_mb}MB"

release_sha="$(git -C "$source_dir" rev-parse --verify HEAD)"
release_short="$(git -C "$source_dir" rev-parse --short HEAD)"
case "$release_sha" in [0-9a-f]*) ;; *) fail "source is not a verified Git checkout";; esac
[ -z "$expected_sha" ] || [ "$release_sha" = "$expected_sha" ] || fail "source revision $release_sha does not match expected revision $expected_sha"

stage_dir="$app_dir/.framenex-stage-$release_sha-$$"
backup_dir="$app_dir/.framenex-backups/$release_sha-$(date +%Y%m%d%H%M%S)"
activated=0

mkdir -p "$backup_dir"
cleanup() { rm -rf "$stage_dir"; }
trap cleanup EXIT

echo "Preparing FrameNex $release_short for $(uname -m) with Node $(node --version)"
mkdir -p "$stage_dir"
rsync -a "$source_dir/" "$stage_dir/"
ln -s ../.env "$stage_dir/.env"
chown -R "$owner_user:$owner_user" "$stage_dir" 2>/dev/null || fail "could not assign staged release to $owner_user"

run_as_owner() {
  if [ "$(id -u)" -eq 0 ]; then
    command -v runuser >/dev/null 2>&1 || fail "runuser is required for root-triggered builds"
    runuser -u "$owner_user" -- "$@"
  else
    "$@"
  fi
}

echo "Installing dependencies and building sequentially"
run_as_owner env npm_config_jobs=1 npm_config_audit=false npm_config_fund=false NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=512}" sh -c "cd '$stage_dir' && npm ci --include=dev --no-audit --no-fund && npm run build"

echo "Backing up application code and service definitions to $backup_dir"
rsync -a --delete \
  --exclude=.env --exclude=.framenex-backups/ --exclude=.framenex-stage-*/ \
  --exclude=storage/ --exclude=data/ --exclude=media/ --exclude=uploads/ \
  --exclude=exports/ --exclude=logs/ --exclude=public/uploads/ \
  --exclude=Caddyfile --exclude=caddy/ \
  "$app_dir/" "$backup_dir/application/"
for unit in $service_units; do
  systemctl cat "$unit" > "$backup_dir/$unit.txt"
done
printf '%s\n' "$service_units" > "$backup_dir/services.list"
printf '%s\n' "$release_sha" > "$backup_dir/previous-release.txt"

rollback() {
  echo "Deployment failed; restoring previous application release" >&2
  if [ "$activated" -eq 1 ]; then
    rsync -a --delete \
      --exclude=.env --exclude=.framenex-backups/ --exclude=.framenex-stage-*/ \
      --exclude=storage/ --exclude=data/ --exclude=media/ --exclude=uploads/ \
      --exclude=exports/ --exclude=logs/ --exclude=public/uploads/ \
      --exclude=Caddyfile --exclude=caddy/ \
      "$backup_dir/application/" "$app_dir/"
    systemctl daemon-reload || true
    for unit in $service_units; do systemctl restart "$unit" || true; done
  fi
  echo "Rollback attempted from $backup_dir" >&2
}
echo "Activating native release $release_short"
if ! rsync -a --delete \
  --exclude=.env --exclude=.framenex-backups/ --exclude=.framenex-stage-*/ \
  --exclude=storage/ --exclude=data/ --exclude=media/ --exclude=uploads/ \
  --exclude=exports/ --exclude=logs/ --exclude=public/uploads/ \
  --exclude=Caddyfile --exclude=caddy/ \
  "$stage_dir/" "$app_dir/"; then
  rollback
  exit 1
fi
activated=1
printf 'release=%s\nref=%s\narch=%s\n' "$release_sha" "$release_ref" "$(uname -m)" > "$app_dir/.framenex-release"
chown "$owner_user:$owner_user" "$app_dir/.framenex-release" 2>/dev/null || true

if ! systemctl daemon-reload; then rollback; exit 1; fi
for unit in $service_units; do
  if ! systemctl restart "$unit"; then rollback; exit 1; fi
done
sleep 3

for unit in $service_units; do
  systemctl is-active --quiet "$unit" || { rollback; exit 1; }
done
curl --fail --silent --show-error --max-time 15 http://127.0.0.1:4000/livez >/dev/null || { rollback; exit 1; }
curl --fail --silent --show-error --max-time 15 http://127.0.0.1:4000/readyz >/dev/null || { rollback; exit 1; }
curl --fail --silent --show-error --max-time 15 http://127.0.0.1:3000/auth >/dev/null || { rollback; exit 1; }
if command -v redis-cli >/dev/null 2>&1; then redis-cli ping | grep -qx PONG || { rollback; exit 1; }; fi
curl --fail --silent --show-error --max-time 30 "$public_url/auth" >/dev/null || { rollback; exit 1; }

echo "FRAMENEX_NATIVE_DEPLOYMENT_SUCCESS release=$release_sha services=$service_units backup=$backup_dir"
