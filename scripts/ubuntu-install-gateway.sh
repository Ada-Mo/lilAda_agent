#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GATEWAY_SRC="$PROJECT_ROOT/gateway"
SYSTEMD_SRC="$PROJECT_ROOT/systemd/adaclaude-gateway.service"
INSTALL_DIR="/opt/adaclaude-gateway"

if [[ ! -f "$GATEWAY_SRC/server.js" ]]; then
  echo "Cannot find gateway/server.js. Run this script from the AdaClaude-Gateway project." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Installing Node.js 20.x through NodeSource."
  curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "npm is not installed. Please install Node.js/npm first." >&2
  exit 1
fi

if ! command -v openssl >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y openssl
fi

if [[ ! -f "$GATEWAY_SRC/.env" ]]; then
  cp "$GATEWAY_SRC/.env.example" "$GATEWAY_SRC/.env"
  AIFLOW_API_TOKEN="$(openssl rand -hex 32)"
  AGENT_TOKEN="$(openssl rand -hex 32)"
  sed -i "s/^AIFLOW_API_TOKEN=.*/AIFLOW_API_TOKEN=$AIFLOW_API_TOKEN/" "$GATEWAY_SRC/.env"
  sed -i "s/^AGENT_TOKEN=.*/AGENT_TOKEN=$AGENT_TOKEN/" "$GATEWAY_SRC/.env"
  echo "Generated gateway/.env tokens:"
  echo "AIFLOW_API_TOKEN=$AIFLOW_API_TOKEN"
  echo "AGENT_TOKEN=$AGENT_TOKEN"
  echo
  echo "Save these now. You need them for AIFlow and the Windows Agent."
else
  echo "gateway/.env already exists. Keeping existing tokens."
fi

sudo mkdir -p "$INSTALL_DIR"
sudo cp "$GATEWAY_SRC/server.js" "$INSTALL_DIR/server.js"
sudo cp "$GATEWAY_SRC/package.json" "$INSTALL_DIR/package.json"
sudo cp "$GATEWAY_SRC/package-lock.json" "$INSTALL_DIR/package-lock.json" 2>/dev/null || true
sudo cp "$GATEWAY_SRC/.env" "$INSTALL_DIR/.env"
sudo chown -R "$USER":"$USER" "$INSTALL_DIR"

cd "$INSTALL_DIR"
npm install --omit=dev
node --check server.js

sudo cp "$SYSTEMD_SRC" /etc/systemd/system/adaclaude-gateway.service
sudo systemctl daemon-reload
sudo systemctl enable adaclaude-gateway
sudo systemctl restart adaclaude-gateway

echo
echo "Gateway installed and started."
echo "Check status:"
echo "  sudo systemctl status adaclaude-gateway"
echo "  curl http://127.0.0.1:3000/health"
