#!/usr/bin/env sh
set -eu

# Read-only production topology inspection. It deliberately avoids printing
# container environment variables, secret files, or file contents.
: "${AZURE_RESOURCE_GROUP:?Set AZURE_RESOURCE_GROUP before inspecting}"
: "${AZURE_VM_NAME:?Set AZURE_VM_NAME before inspecting}"

case "${AZURE_RESOURCE_GROUP}" in *[\"\'\;\&\|]*) echo "Unsafe AZURE_RESOURCE_GROUP" >&2; exit 2;; esac
case "${AZURE_VM_NAME}" in *[\"\'\;\&\|]*) echo "Unsafe AZURE_VM_NAME" >&2; exit 2;; esac

remote_script='set +e
echo "=== host ==="
hostname
uname -a
echo "=== docker ==="
if command -v docker >/dev/null 2>&1; then
  docker version --format "server={{.Server.Version}}" 2>/dev/null || true
  echo "--- running containers ---"
  docker ps --format "{{.Names}}\t{{.Image}}\t{{.Status}}\t{{.Ports}}"
  echo "--- compose projects ---"
  docker compose ls 2>/dev/null || true
  echo "--- compose metadata and mounts (no env values) ---"
  for container in $(docker ps -q); do
    docker inspect --format "name={{.Name}} image={{.Config.Image}} project={{index .Config.Labels \"com.docker.compose.project\"}} working_dir={{index .Config.Labels \"com.docker.compose.project.working_dir\"}} config_files={{index .Config.Labels \"com.docker.compose.project.config_files\"}} mounts={{range .Mounts}}{{.Type}}:{{.Source}}->{{.Destination}};{{end}}" "$container"
  done
else
  echo "docker: not installed or unavailable"
fi
echo "=== services ==="
if command -v systemctl >/dev/null 2>&1; then
  systemctl list-units --type=service --state=running --no-legend 2>/dev/null | grep -Ei "framenex|docker|nginx|caddy|traefik" || true
fi
echo "=== listeners ==="
if command -v ss >/dev/null 2>&1; then ss -lntp 2>/dev/null || true; fi
echo "=== reverse proxy files ==="
for root in /etc/nginx /etc/caddy /etc/traefik; do
  if [ -d "$root" ]; then find "$root" -maxdepth 3 -type f \( -name "*.conf" -o -name "*.yml" -o -name "*.yaml" \) -print; fi
done
echo "=== candidate compose files ==="
for root in /opt /srv /var/www /root /home; do
  [ -d "$root" ] || continue
  find "$root" -maxdepth 4 -type f \( -name "docker-compose.yml" -o -name "docker-compose.yaml" -o -name "compose.yml" -o -name "compose.yaml" \) -print 2>/dev/null
done
'

az vm run-command invoke \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --name "$AZURE_VM_NAME" \
  --command-id RunShellScript \
  --scripts "$remote_script" \
  --query "value[0].message" \
  --output tsv
