#!/usr/bin/env bash
set -euo pipefail

if [[ "${EUID}" -ne 0 ]]; then
  echo "Run as root: sudo $0"
  exit 1
fi

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="/opt/browser-signal-capture"

echo "Installing Docker..."
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  sh /tmp/get-docker.sh
  systemctl enable docker
  systemctl start docker
fi

if ! docker compose version >/dev/null 2>&1; then
  echo "Docker Compose plugin is required. Re-run get.docker.com or install docker-compose-plugin."
  exit 1
fi

if [[ ! -f "${ROOT_DIR}/Caddyfile" ]]; then
  echo "Missing rendered Caddyfile. Run ./scripts/configure.sh before install."
  exit 1
fi

if [[ ! -f "${ROOT_DIR}/.env" ]]; then
  echo "Missing .env in ${ROOT_DIR}"
  exit 1
fi

echo "Copying files to ${INSTALL_DIR}..."
mkdir -p "${INSTALL_DIR}/logs" "${INSTALL_DIR}/caddy_data" "${INSTALL_DIR}/caddy_config"
rsync -a \
  --exclude '.git' \
  --exclude 'node_modules' \
  --exclude 'logs' \
  --exclude 'caddy_data' \
  --exclude 'caddy_config' \
  "${ROOT_DIR}/" "${INSTALL_DIR}/"

install -m 644 "${ROOT_DIR}/systemd/browser-signal-capture.service" \
  /etc/systemd/system/browser-signal-capture.service

systemctl daemon-reload
systemctl enable browser-signal-capture
systemctl restart browser-signal-capture

echo "Installed. Check status with: systemctl status browser-signal-capture"
echo "Logs: docker compose -f ${INSTALL_DIR}/docker-compose.gcp.yaml logs -f"
