#!/usr/bin/env sh
set -eu

# One-command Azure VM deployment after `az login`.
# Required environment: AZURE_RESOURCE_GROUP, AZURE_VM_NAME.
# Optional: FRAMENEX_APP_DIR, FRAMENEX_HEALTH_URL, FRAMENEX_RELEASE_REF.
: "${AZURE_RESOURCE_GROUP:?Set AZURE_RESOURCE_GROUP before deploying}"
: "${AZURE_VM_NAME:?Set AZURE_VM_NAME before deploying}"

app_dir="${FRAMENEX_APP_DIR:-/opt/framenex-ai}"
release_ref="${FRAMENEX_RELEASE_REF:-main}"
health_url="${FRAMENEX_HEALTH_URL:-http://127.0.0.1}"

case "$app_dir" in *[\"\'\;\&\|]*) echo "Unsafe FRAMENEX_APP_DIR" >&2; exit 2;; esac
case "$release_ref" in *[\"\'\;\&\|]*) echo "Unsafe FRAMENEX_RELEASE_REF" >&2; exit 2;; esac
case "$health_url" in *[\"\'\;\&\|]*) echo "Unsafe FRAMENEX_HEALTH_URL" >&2; exit 2;; esac
case "$health_url" in http://*|https://*) ;; *) echo "FRAMENEX_HEALTH_URL must be a plain http(s) URL, without Markdown brackets" >&2; exit 2;; esac

# Azure Run Command runs on the VM as root, but existing installations may
# have been checked out under /srv, /var/www, or an operator home directory.
# Prefer the requested path, then discover an existing checkout without
# creating or overwriting anything.
remote_script="set -eu
app_dir='$app_dir'
if [ ! -d \"\$app_dir/.git\" ]; then
  for candidate in /srv/framenex-ai /var/www/framenex-ai /root/framenex-ai /home/*/framenex-ai; do
    if [ -d \"\$candidate/.git\" ]; then app_dir=\"\$candidate\"; break; fi
  done
fi
if [ ! -d \"\$app_dir/.git\" ]; then
  echo \"FrameNex repository checkout not found. Requested: $app_dir. Checked: /srv/framenex-ai, /var/www/framenex-ai, /root/framenex-ai, and /home/*/framenex-ai. Set FRAMENEX_APP_DIR to the existing checkout path.\" >&2
  exit 21
fi
cd \"\$app_dir\"
FRAMENEX_APP_DIR=\"\$app_dir\" FRAMENEX_RELEASE_REF='$release_ref' FRAMENEX_HEALTH_URL='$health_url' sh infrastructure/deploy-on-vm.sh"

run_output="$(az vm run-command invoke \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --name "$AZURE_VM_NAME" \
  --command-id RunShellScript \
  --scripts "$remote_script" \
  --query "value[0].message" \
  --output tsv)"

printf '%s\n' "$run_output"
case "$run_output" in
  *FRAMENEX_DEPLOYMENT_SUCCESS*) ;;
  *)
    echo "Azure Run Command completed without the FrameNex success marker; treating deployment as failed." >&2
    exit 1
    ;;
esac
