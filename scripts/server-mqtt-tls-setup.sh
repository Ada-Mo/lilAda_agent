#!/usr/bin/env bash
# ===========================================================================
# AdaClaude-Gateway: Mosquitto TLS + ACL Setup
# Run this on the Ubuntu server (adamo-lab.xyz / 101.33.32.79)
#
# Usage:
#   scp mosquitto-tls.conf mosquitto-acl server-mqtt-tls-setup.sh ubuntu@101.33.32.79:~/
#   ssh ubuntu@101.33.32.79
#   chmod +x server-mqtt-tls-setup.sh
#   sudo bash server-mqtt-tls-setup.sh
# ===========================================================================
set -euo pipefail

echo "=== AdaClaude-Gateway: Mosquitto TLS + ACL Setup ==="
echo ""

# ── Verify Let's Encrypt certs exist ───────────────────────────────────────
if [[ ! -f /etc/letsencrypt/live/adamo-lab.xyz/fullchain.pem ]]; then
  echo "ERROR: Let's Encrypt certs not found at /etc/letsencrypt/live/adamo-lab.xyz/"
  echo "Run the nginx HTTPS setup first."
  exit 1
fi
echo "[OK] Let's Encrypt certs found"

# ── Verify cert expiry ─────────────────────────────────────────────────────
CERT_END=$(openssl x509 -in /etc/letsencrypt/live/adamo-lab.xyz/fullchain.pem -noout -enddate 2>/dev/null | cut -d= -f2)
echo "     Cert expires: $CERT_END"

# ── Ensure mosquitto can read certs ────────────────────────────────────────
echo "[*] Setting up cert access for mosquitto user..."
# Add mosquitto to the ssl-cert group if it exists
if getent group ssl-cert >/dev/null 2>&1; then
  usermod -a -G ssl-cert mosquitto 2>/dev/null || true
fi
# Make the live directory readable
chmod 755 /etc/letsencrypt/live 2>/dev/null || true
chmod 755 /etc/letsencrypt/archive 2>/dev/null || true
echo "[OK] Cert permissions updated"

# ── Backup existing config ─────────────────────────────────────────────────
if [[ -f /etc/mosquitto/mosquitto.conf ]]; then
  cp /etc/mosquitto/mosquitto.conf "/etc/mosquitto/mosquitto.conf.bak.$(date +%Y%m%d-%H%M%S)"
  echo "[OK] Backed up existing mosquitto.conf"
fi

# ── Install TLS config ─────────────────────────────────────────────────────
if [[ -f ~/mosquitto-tls.conf ]]; then
  cp ~/mosquitto-tls.conf /etc/mosquitto/mosquitto.conf
  echo "[OK] Installed TLS config"
else
  echo "ERROR: ~/mosquitto-tls.conf not found. scp it to the server first."
  exit 1
fi

# ── Install ACL ────────────────────────────────────────────────────────────
if [[ -f ~/mosquitto-acl ]]; then
  cp ~/mosquitto-acl /etc/mosquitto/acl
  chmod 640 /etc/mosquitto/acl
  chown mosquitto:mosquitto /etc/mosquitto/acl
  echo "[OK] Installed ACL file"
else
  echo "ERROR: ~/mosquitto-acl not found. scp it to the server first."
  exit 1
fi

# ── Create MQTT users ──────────────────────────────────────────────────────
echo "[*] Creating MQTT users..."

# Clear old password file and create fresh
rm -f /etc/mosquitto/passwd

# lilada_agent: Windows Agent (publish cmd, subscribe status)
# IMPORTANT: Replace with the actual passwords (do not commit real passwords)
AGENT_PW="__SET_AGENT_PW__"
ROBOT_PW="__SET_ROBOT_PW__"

if [[ "$AGENT_PW" == "__SET_AGENT_PW__" ]]; then
  echo "ERROR: You must set AGENT_PW and ROBOT_PW in this script before running."
  echo "Edit server-mqtt-tls-setup.sh and replace __SET_AGENT_PW__ and __SET_ROBOT_PW__."
  exit 1
fi

mosquitto_passwd -b /etc/mosquitto/passwd lilada_agent "$AGENT_PW"
mosquitto_passwd -b /etc/mosquitto/passwd lilada_robot "$ROBOT_PW"
chmod 640 /etc/mosquitto/passwd
chown mosquitto:mosquitto /etc/mosquitto/passwd
echo "[OK] Users created: lilada_agent, lilada_robot"

# ── Validate config syntax ─────────────────────────────────────────────────
echo "[*] Validating mosquitto config..."
if mosquitto -c /etc/mosquitto/mosquitto.conf --daemon 2>&1; then
  echo "[OK] Config syntax valid"
  # Kill the test daemon
  pkill -f "mosquitto -c /etc/mosquitto/mosquitto.conf --daemon" 2>/dev/null || true
  sleep 1
else
  echo "ERROR: Config validation failed. Check /var/log/mosquitto/mosquitto.log"
  exit 1
fi

# ── Restart mosquitto ──────────────────────────────────────────────────────
echo "[*] Restarting mosquitto..."
systemctl restart mosquitto
sleep 2

# ── Verify ─────────────────────────────────────────────────────────────────
echo ""
echo "=== Verification ==="
systemctl status mosquitto --no-pager | head -8
echo ""
echo "=== Listening ports ==="
ss -tulpn | grep mosquitto || netstat -tulpn 2>/dev/null | grep mosquitto
echo ""
echo "=== Config check ==="
mosquitto -c /etc/mosquitto/mosquitto.conf --daemon 2>&1 && pkill -f "mosquitto -c /etc/mosquitto/mosquitto.conf --daemon" 2>/dev/null && echo "Config syntax: OK" || echo "Config syntax: CHECK LOGS"
echo ""
echo "=== ACL ==="
cat /etc/mosquitto/acl
echo ""
echo "=== Setup complete ==="
echo "TLS listener: mqtts://adamo-lab.xyz:8883"
echo "Local listener: mqtt://127.0.0.1:1883 (internal only)"
echo "Users: lilada_agent / lilada_robot"
echo ""
echo "Next: open TCP port 8883 in Tencent Cloud security group."
