#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  echo "Missing .env file. Copy .env.example to .env first."
  exit 1
fi

# shellcheck disable=SC1091
source .env

required_vars=(
  GCP_PROJECT_ID
  GCP_ZONE
  GCP_VM_NAME
)

for var in "${required_vars[@]}"; do
  if [[ -z "${!var:-}" ]]; then
    echo "Environment variable $var is required in .env"
    exit 1
  fi
done

GCLOUD_ACCOUNT_ARGS=()
if [[ -n "${GCP_ACCOUNT:-}" ]]; then
  GCLOUD_ACCOUNT_ARGS+=(--account="${GCP_ACCOUNT}")
fi

"${ROOT_DIR}/scripts/configure.sh"

REMOTE_TMP="/tmp/browser-signal-capture-deploy"
ARCHIVE="$(mktemp --suffix=.tar.gz)"

echo "Packaging project..."
tar -czf "${ARCHIVE}" \
  --exclude='.git' \
  --exclude='node_modules' \
  --exclude='logs' \
  --exclude='caddy_data' \
  --exclude='caddy_config' \
  --exclude='.playwright-mcp' \
  -C "${ROOT_DIR}" .

echo "Uploading to ${GCP_VM_NAME}..."
gcloud "${GCLOUD_ACCOUNT_ARGS[@]}" compute scp "${ARCHIVE}" \
  "${GCP_VM_NAME}:/tmp/browser-signal-capture.tar.gz" \
  --project="${GCP_PROJECT_ID}" \
  --zone="${GCP_ZONE}"

gcloud "${GCLOUD_ACCOUNT_ARGS[@]}" compute ssh "${GCP_VM_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --zone="${GCP_ZONE}" \
  --command="
    set -euo pipefail
    sudo rm -rf ${REMOTE_TMP}
    sudo mkdir -p ${REMOTE_TMP}
    sudo tar -xzf /tmp/browser-signal-capture.tar.gz -C ${REMOTE_TMP}
    sudo bash ${REMOTE_TMP}/scripts/install.sh
    rm -f /tmp/browser-signal-capture.tar.gz
  "

rm -f "${ARCHIVE}"

echo "Deploy finished."
echo "Health: curl -fsS https://${SERVICE_DOMAIN:-}/health || true"
echo "Service: gcloud ${GCLOUD_ACCOUNT_ARGS[*]:-} compute ssh ${GCP_VM_NAME} --project=${GCP_PROJECT_ID} --zone=${GCP_ZONE} --command='sudo systemctl status browser-signal-capture --no-pager'"
