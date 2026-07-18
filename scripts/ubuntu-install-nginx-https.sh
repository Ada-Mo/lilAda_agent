#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
NGINX_SRC="$PROJECT_ROOT/nginx/adamo-lab.xyz.conf"
DOMAIN="${DOMAIN:-adamo-lab.xyz}"

if [[ "$DOMAIN" != "adamo-lab.xyz" ]]; then
  echo "This script currently expects DOMAIN=adamo-lab.xyz." >&2
  exit 1
fi

sudo apt-get update
sudo apt-get install -y nginx certbot python3-certbot-nginx

echo "Requesting/refreshing Let's Encrypt certificate for $DOMAIN."
sudo certbot certonly --nginx -d "$DOMAIN"

sudo cp "$NGINX_SRC" /etc/nginx/sites-available/adamo-lab.xyz.conf
sudo ln -sf /etc/nginx/sites-available/adamo-lab.xyz.conf /etc/nginx/sites-enabled/adamo-lab.xyz.conf
sudo nginx -t
sudo systemctl reload nginx

if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow OpenSSH || true
  sudo ufw allow 'Nginx Full' || true
fi

echo
echo "Nginx HTTPS installed."
echo "Test:"
echo "  curl https://adamo-lab.xyz/health"
