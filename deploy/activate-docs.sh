#!/usr/bin/env bash
set -Eeuo pipefail
DEPLOY_SHA="${1:?missing sha}"
ARCHIVE="${2:?missing archive}"
APP_ROOT="/opt/campus-relay/docs-site"
RELEASES="${APP_ROOT}/releases"
CURRENT="${APP_ROOT}/current"
SERVICE="/etc/systemd/system/campusrelay-docs.service"
ENV_FILE="/etc/campus-relay/docs-site.env"
CLOUDFLARED_CONFIG="/etc/cloudflared/config.yml"
[[ "${DEPLOY_SHA}" =~ ^[0-9a-f]{40}$ ]] || { echo "invalid sha" >&2; exit 2; }
[[ -f "${ARCHIVE}" && -f "${ENV_FILE}" ]] || { echo "missing archive or env" >&2; exit 1; }
NODE_BIN=""
if command -v node >/dev/null 2>&1 && node -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)' >/dev/null 2>&1; then NODE_BIN="$(command -v node)"; fi
if [[ -z "${NODE_BIN}" ]]; then
  echo "installing Node.js 22"
  sudo install -d -m 755 "${APP_ROOT}/node"
  curl -fsSL --max-time 300 https://nodejs.org/dist/v22.14.0/node-v22.14.0-linux-x64.tar.xz -o /tmp/campusrelay-node.tar.xz
  sudo tar -xJf /tmp/campusrelay-node.tar.xz --strip-components=1 -C "${APP_ROOT}/node"
  NODE_BIN="${APP_ROOT}/node/bin/node"
fi
WORK="$(mktemp -d)"; trap 'rm -rf -- "${WORK}"' EXIT
tar -xzf "${ARCHIVE}" -C "${WORK}"
[[ -f "${WORK}/server.js" ]] || { echo "standalone server.js missing" >&2; exit 1; }
sudo install -d -o "${USER}" -g "${USER}" -m 755 "${APP_ROOT}" "${RELEASES}"
NEW="${RELEASES}/${DEPLOY_SHA}"
sudo rm -rf -- "${NEW}"; sudo install -d -o "${USER}" -g "${USER}" -m 755 "${NEW}"
sudo cp -a "${WORK}/." "${NEW}/"; sudo chown -R "${USER}:${USER}" "${NEW}"
NEXT="${CURRENT}.next"; sudo rm -f "${NEXT}"; sudo ln -s "${NEW}" "${NEXT}"; sudo mv -Tf "${NEXT}" "${CURRENT}"
sudo tee "${SERVICE}" >/dev/null <<EOF
[Unit]
Description=CampusRelay Docs (Next.js Fumadocs)
After=network.target

[Service]
Type=simple
User=${USER}
Group=${USER}
WorkingDirectory=${CURRENT}
EnvironmentFile=${ENV_FILE}
Environment=NODE_ENV=production
Environment=HOSTNAME=127.0.0.1
Environment=PORT=3210
Environment=NEXT_TELEMETRY_DISABLED=1
ExecStart=${NODE_BIN} ${CURRENT}/server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable campusrelay-docs.service >/dev/null
sudo systemctl restart campusrelay-docs.service
HEALTH=0
for i in $(seq 1 30); do if curl -fsS http://127.0.0.1:3210/api/health >/dev/null 2>&1; then HEALTH=1; break; fi; sleep 1; done
if [[ "${HEALTH}" -ne 1 ]]; then echo "docs local health check failed" >&2; sudo journalctl -u campusrelay-docs.service -n 30 --no-pager >&2 || true; exit 1; fi
echo "docs service healthy"
if ! sudo grep -q '^  - hostname: docs.orlyn.top$' "${CLOUDFLARED_CONFIG}"; then
  sudo cp -a "${CLOUDFLARED_CONFIG}" "${CLOUDFLARED_CONFIG}.bak-$(date -u +%Y%m%dT%H%M%SZ)"
  sudo python3 - "${CLOUDFLARED_CONFIG}" <<'PY'
import sys
from pathlib import Path
p = Path(sys.argv[1]); text = p.read_text()
block = "  - hostname: docs.orlyn.top\n    service: http://localhost:3210\n"
marker = "  - service: http_status:404"
if "hostname: docs.orlyn.top" not in text:
    if marker not in text: raise SystemExit("catch-all ingress missing")
    p.write_text(text.replace(marker, block + marker, 1))
PY
  echo "scheduling cloudflared restart"
  sudo systemd-run --quiet --collect --unit="campusrelay-docs-tunnel-${DEPLOY_SHA:0:12}" --on-active=4s /bin/systemctl restart cloudflared.service
fi
mapfile -t releases < <(find "${RELEASES}" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' | sort -rn | cut -d' ' -f2-)
if (( ${#releases[@]} > 3 )); then for old in "${releases[@]:3}"; do [[ "${old}" != "${NEW}" ]] && sudo rm -rf -- "${old}"; done; fi
echo "docs deployment complete: ${DEPLOY_SHA}"
