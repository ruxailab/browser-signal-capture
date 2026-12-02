#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT_DIR"

SYSTEMD_UNIT="$(cat systemd/browser-signal-capture.service)"

cat <<EOF
#cloud-config
package_update: true
package_upgrade: true

packages:
  - rsync
  - curl

write_files:
  - path: /etc/systemd/system/browser-signal-capture.service
    permissions: '0644'
    content: |
$(echo "$SYSTEMD_UNIT" | sed 's/^/      /')

runcmd:
  - mkdir -p /opt/browser-signal-capture/logs /opt/browser-signal-capture/caddy_data /opt/browser-signal-capture/caddy_config
  - curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
  - sh /tmp/get-docker.sh
  - systemctl enable docker
  - systemctl start docker
  - systemctl daemon-reload
EOF
