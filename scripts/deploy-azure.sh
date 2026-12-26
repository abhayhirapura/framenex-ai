#!/usr/bin/env sh
set -eu

# Native systemd deployment for the existing ARM VM. Docker and Nginx are not used.
: "${AZURE_RESOURCE_GROUP:?Set AZURE_RESOURCE_GROUP before deploying}"
: "${AZURE_VM_NAME:?Set AZURE_VM_NAME before deploying}"

app_dir="${FRAMENEX_APP_DIR:-/opt/framenex}"
release_ref="${FRAMENEX_RELEASE_REF:-main}"
expected_sha="${FRAMENEX_EXPECTED_RELEASE_SHA:-$(git rev-parse --verify "$release_ref" 2>/dev/null || true)}"
public_url="${FRAMENEX_PUBLIC_URL:-https://framenex-student-pilot.eastasia.cloudapp.azure.com}"
owner_user="${FRAMENEX_OWNER:-framenex}"
operator_user="${FRAMENEX_OPERATOR:-framenexops}"
service_units="${FRAMENEX_SERVICE_UNITS:-framenex-web.service framenex-api.service framenex-worker.service}"

case "$app_dir$release_ref$expected_sha$public_url$owner_user$operator_user$service_units" in
  *[\"\'\;\&\|]*) echo "Unsafe deployment argument" >&2; exit 2;;
esac
case "$public_url" in http://*|https://*) ;; *) echo "FRAMENEX_PUBLIC_URL must be a plain http(s) URL" >&2; exit 2;; esac

remote_script="set -eu
source_dir=\"\$(mktemp -d /tmp/framenex-native-source.XXXXXX)\"
cleanup() { rm -rf \"\$source_dir\"; }
trap cleanup EXIT
command -v git >/dev/null 2>&1 || { echo 'git is required on the ARM VM for commit verification' >&2; exit 30; }
git clone --depth 1 --branch '$release_ref' https://github.com/abhayhirapura/framenex-ai.git \"\$source_dir\"
export FRAMENEX_EXPECTED_RELEASE_SHA='$expected_sha'
FRAMENEX_APP_DIR='$app_dir' FRAMENEX_SOURCE_DIR=\"\$source_dir\" FRAMENEX_RELEASE_REF='$release_ref' FRAMENEX_PUBLIC_URL='$public_url' FRAMENEX_OWNER='$owner_user' FRAMENEX_OPERATOR='$operator_user' FRAMENEX_SERVICE_UNITS='$service_units' sh \"\$source_dir/infrastructure/deploy-native-on-vm.sh\""

run_output="$(az vm run-command invoke \
  --resource-group "$AZURE_RESOURCE_GROUP" \
  --name "$AZURE_VM_NAME" \
  --command-id RunShellScript \
  --scripts "$remote_script" \
  --query "value[0].message" \
  --output tsv)"

printf '%s\n' "$run_output"
case "$run_output" in
  *FRAMENEX_NATIVE_DEPLOYMENT_SUCCESS*) ;;
  *) echo "Azure Run Command did not report a health-verified native deployment; treating it as failed." >&2; exit 1;;
esac
