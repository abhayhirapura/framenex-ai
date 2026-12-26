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

az vm run-command invoke \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --name "$AZURE_VM_NAME" \
  --command-id RunShellScript \
  --scripts "cd '$app_dir' && FRAMENEX_APP_DIR='$app_dir' FRAMENEX_RELEASE_REF='$release_ref' FRAMENEX_HEALTH_URL='$health_url' sh infrastructure/deploy-on-vm.sh"
