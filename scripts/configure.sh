#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f .env ]]; then
  echo "Missing .env file. Copy .env.example to .env and fill in the values."
  exit 1
fi

# shellcheck disable=SC1091
source .env

required_vars=(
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

sed \
  -e "s|__SERVICE_DOMAIN__|${SERVICE_DOMAIN}|g" \
  -e "s|__PORT__|${PORT}|g" \
  -e "s|__ACME_EMAIL__|${ACME_EMAIL}|g" \
  config/Caddyfile.template > Caddyfile

echo "Generated Caddyfile for https://${SERVICE_DOMAIN} -> 127.0.0.1:${PORT}"
