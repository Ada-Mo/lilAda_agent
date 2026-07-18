#!/usr/bin/env bash
set -euo pipefail

if ! command -v openssl >/dev/null 2>&1; then
  echo "openssl is required to generate tokens." >&2
  exit 1
fi

echo "AIFLOW_API_TOKEN=$(openssl rand -hex 32)"
echo "AGENT_TOKEN=$(openssl rand -hex 32)"
echo
echo "Use AIFLOW_API_TOKEN in ListenAI AIFlow Authorization: Bearer <token>."
echo "Use AGENT_TOKEN in both gateway/.env and windows-agent/.env."
