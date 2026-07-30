#!/usr/bin/env bash
set -euo pipefail

SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
INSTALL_DIR="/opt/whisper-asr"
SERVICE_USER="whisper-asr"
ENV_FILE="/etc/whisper-asr.env"
NGINX_SITE="${NGINX_SITE:-}"
NGINX_SNIPPET="/etc/nginx/snippets/whisper-asr-location.conf"
TOKEN="${WHISPER_API_TOKEN:-}"

if [[ $EUID -ne 0 ]]; then
    echo "Run with sudo: sudo bash deploy/install.sh" >&2
    exit 1
fi

if [[ -z "$NGINX_SITE" ]]; then
    NGINX_SITE="$(grep -l 'server_name .*adamo-lab\.xyz' /etc/nginx/sites-enabled/* | head -n 1 || true)"
    if [[ -L "$NGINX_SITE" ]]; then
        NGINX_SITE="$(readlink -f "$NGINX_SITE")"
    fi
fi
if [[ -z "$NGINX_SITE" || ! -f "$NGINX_SITE" ]]; then
    echo "Existing adamo-lab.xyz Nginx site not found" >&2
    exit 1
fi

apt-get update
apt-get install -y python3 python3-venv python3-pip libgomp1 nginx

if ! id "$SERVICE_USER" >/dev/null 2>&1; then
    useradd --system --home "$INSTALL_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
fi

install -d -o "$SERVICE_USER" -g "$SERVICE_USER" "$INSTALL_DIR" /var/cache/whisper-asr
cp -a "$SOURCE_DIR/app" "$INSTALL_DIR/"
cp "$SOURCE_DIR/requirements.txt" "$INSTALL_DIR/"

python3 -m venv "$INSTALL_DIR/.venv"
"$INSTALL_DIR/.venv/bin/pip" install --upgrade pip wheel
"$INSTALL_DIR/.venv/bin/pip" install -r "$INSTALL_DIR/requirements.txt"

if [[ -z "$TOKEN" ]]; then
    TOKEN="$(openssl rand -hex 32)"
fi

cat >"$ENV_FILE" <<EOF
WHISPER_API_TOKEN=$TOKEN
WHISPER_MODEL=${WHISPER_MODEL:-base}
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
WHISPER_CPU_THREADS=${WHISPER_CPU_THREADS:-2}
WHISPER_MAX_AUDIO_BYTES=2097152
HF_HOME=/var/cache/whisper-asr
EOF
chmod 600 "$ENV_FILE"

cp "$SOURCE_DIR/deploy/whisper-asr.service" /etc/systemd/system/whisper-asr.service
cp "$SOURCE_DIR/deploy/nginx-whisper-asr.conf" "$NGINX_SNIPPET"

cp "$NGINX_SITE" "${NGINX_SITE}.before-whisper-asr"
python3 - "$NGINX_SITE" <<'PY'
import sys
from pathlib import Path

site = Path(sys.argv[1])
text = site.read_text()
include = "    include /etc/nginx/snippets/whisper-asr-location.conf;\n"

if include.strip() not in text:
    marker = "    server_name adamo-lab.xyz www.adamo-lab.xyz;\n"
    index = text.find(marker)
    if index < 0:
        raise SystemExit("Cannot locate the adamo-lab.xyz HTTPS server block")
    index += len(marker)
    text = text[:index] + "\n" + include + text[index:]
    site.write_text(text)
PY

chown -R "$SERVICE_USER:$SERVICE_USER" "$INSTALL_DIR" /var/cache/whisper-asr
systemctl daemon-reload
systemctl enable --now whisper-asr.service

nginx -t
systemctl reload nginx

echo
echo "Whisper ASR installed."
echo "Token: $TOKEN"
echo "Local health: http://127.0.0.1:8001/health"
echo "Public API: https://adamo-lab.xyz/v1/asr/transcribe"
