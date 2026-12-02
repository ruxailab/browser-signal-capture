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

if [[ -z "${GCP_PROJECT_ID:-}" ]]; then
  echo "GCP_PROJECT_ID is required in .env"
  exit 1
fi

NETWORK="${GCP_NETWORK:-default}"
FIREWALL_TAG="${GCP_FIREWALL_TAG:-browser-signal-capture}"
RULE_PREFIX="${GCP_FIREWALL_PREFIX:-browser-signal}"
ICE_PORT_MIN="${ICE_PORT_MIN:-50000}"
ICE_PORT_MAX="${ICE_PORT_MAX:-50100}"
APP_PORT="${PORT:-4040}"

create_rule() {
  local name="$1"
  shift
  gcloud compute firewall-rules create "${name}" \
    --project="${GCP_PROJECT_ID}" \
    --network="${NETWORK}" \
    --target-tags="${FIREWALL_TAG}" \
    --direction=INGRESS \
    "$@" \
    2>/dev/null || echo "Rule ${name} already exists or could not be created."
}

create_rule "${RULE_PREFIX}-https" \
  --action=ALLOW \
  --priority=1000 \
  --rules=tcp:80,tcp:443 \
  --source-ranges=0.0.0.0/0

create_rule "${RULE_PREFIX}-app" \
  --action=ALLOW \
  --priority=1001 \
  --rules="tcp:${APP_PORT}" \
  --source-ranges=0.0.0.0/0

create_rule "${RULE_PREFIX}-rtc-udp" \
  --action=ALLOW \
  --priority=1002 \
  --rules="udp:${ICE_PORT_MIN}-${ICE_PORT_MAX}" \
  --source-ranges=0.0.0.0/0

echo "Firewall rules configured for tag: ${FIREWALL_TAG}"
echo "  TCP 80/443 (Caddy/ACME), TCP ${APP_PORT} (app direct), UDP ${ICE_PORT_MIN}-${ICE_PORT_MAX} (WebRTC ICE)"
