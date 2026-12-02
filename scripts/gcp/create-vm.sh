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
  SERVICE_DOMAIN
  PORT
  ACME_EMAIL
)

for var in "${required_vars[@]}"; do
  if [[ -z "${!var:-}" ]]; then
    echo "Environment variable $var is required in .env"
    exit 1
  fi
done

if ! command -v gcloud >/dev/null; then
  echo "gcloud CLI is required: https://cloud.google.com/sdk/docs/install"
  exit 1
fi

FIREWALL_TAG="${GCP_FIREWALL_TAG:-browser-signal-capture}"
# Chromium + ffmpeg need more than e2-micro.
MACHINE_TYPE="${GCP_MACHINE_TYPE:-e2-standard-2}"
DISK_SIZE="${GCP_DISK_SIZE_GB:-40}"
STATIC_IP_NAME="${GCP_STATIC_IP_NAME:-${GCP_VM_NAME}-ip}"
GCLOUD_ACCOUNT_ARGS=()
if [[ -n "${GCP_ACCOUNT:-}" ]]; then
  GCLOUD_ACCOUNT_ARGS+=(--account="${GCP_ACCOUNT}")
fi

echo "Creating firewall rules (idempotent)..."
"${ROOT_DIR}/scripts/gcp/create-firewall-rules.sh"

echo "Reserving static external IP: ${STATIC_IP_NAME}"
gcloud "${GCLOUD_ACCOUNT_ARGS[@]}" compute addresses create "${STATIC_IP_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_ZONE%-*}" \
  2>/dev/null || true

STATIC_IP="$(gcloud "${GCLOUD_ACCOUNT_ARGS[@]}" compute addresses describe "${STATIC_IP_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_ZONE%-*}" \
  --format='get(address)')"

echo "Static IP: ${STATIC_IP}"
echo "Point DNS A record before starting Caddy:"
echo "  ${SERVICE_DOMAIN} -> ${STATIC_IP}"

# Advertise public IP as host candidate for WebRTC behind GCP NAT.
if ! grep -q '^ICE_ADDITIONAL_HOST_ADDRESSES=' .env; then
  echo "ICE_ADDITIONAL_HOST_ADDRESSES=${STATIC_IP}" >> .env
elif grep -q '^ICE_ADDITIONAL_HOST_ADDRESSES=$' .env; then
  sed -i "s|^ICE_ADDITIONAL_HOST_ADDRESSES=.*|ICE_ADDITIONAL_HOST_ADDRESSES=${STATIC_IP}|" .env
fi

"${ROOT_DIR}/scripts/configure.sh"

CLOUD_INIT_FILE="$(mktemp)"
"${ROOT_DIR}/scripts/gcp/render-cloud-init.sh" > "${CLOUD_INIT_FILE}"

echo "Creating VM ${GCP_VM_NAME}..."
gcloud "${GCLOUD_ACCOUNT_ARGS[@]}" compute instances create "${GCP_VM_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --zone="${GCP_ZONE}" \
  --machine-type="${MACHINE_TYPE}" \
  --boot-disk-size="${DISK_SIZE}GB" \
  --image-family=ubuntu-2204-lts \
  --image-project=ubuntu-os-cloud \
  --tags="${FIREWALL_TAG}" \
  --address="${STATIC_IP}" \
  --metadata-from-file=user-data="${CLOUD_INIT_FILE}" \
  --scopes=cloud-platform

rm -f "${CLOUD_INIT_FILE}"

echo ""
echo "VM created. Waiting for SSH..."
for _ in $(seq 1 30); do
  if gcloud "${GCLOUD_ACCOUNT_ARGS[@]}" compute ssh "${GCP_VM_NAME}" \
    --project="${GCP_PROJECT_ID}" \
    --zone="${GCP_ZONE}" \
    --command='cloud-init status --wait >/dev/null 2>&1 || true; command -v docker >/dev/null' \
    >/dev/null 2>&1; then
    break
  fi
  sleep 10
done

echo "Syncing project to VM and installing..."
"${ROOT_DIR}/scripts/gcp/deploy.sh"

echo ""
echo "Done."
echo "SSH: gcloud ${GCLOUD_ACCOUNT_ARGS[*]:-} compute ssh ${GCP_VM_NAME} --project=${GCP_PROJECT_ID} --zone=${GCP_ZONE}"
echo "URL: https://${SERVICE_DOMAIN}/?url=https://example.com"
echo "Frontend: VUE_APP_BROWSER_SIGNAL_CAPTURE_URL=https://${SERVICE_DOMAIN}"
