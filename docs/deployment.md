# Deployment Guide

Phase 1 only generates the project. Do not run these commands until you choose to start Phase 2 deployment.

For the shortest checklist, read `docs/manual-minimum.md` first.

## Ubuntu Server

Server:

- IP: `101.33.32.79`
- Domain: `adamo-lab.xyz`

### 1. Upload Project

Upload the entire `AdaClaude-Gateway` directory to the Ubuntu server.

### 2. Install Gateway

From the uploaded project directory:

```bash
cd AdaClaude-Gateway
bash scripts/ubuntu-install-gateway.sh
```

The script installs Node.js if needed, creates `/opt/adaclaude-gateway`, generates tokens when `gateway/.env` does not exist, installs dependencies, verifies `server.js`, installs the systemd service, and starts Gateway.

Save the printed values:

- `AIFLOW_API_TOKEN`
- `AGENT_TOKEN`

Test locally on Ubuntu:

```bash
curl http://127.0.0.1:3000/health
```

### 3. Install Nginx and HTTPS

```bash
bash scripts/ubuntu-install-nginx-https.sh
```

The script installs Nginx and Certbot, requests a Let's Encrypt certificate for `adamo-lab.xyz`, installs the generated Nginx reverse proxy, checks `nginx -t`, and reloads Nginx.

### 4. Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw enable
sudo ufw status
```

Only ports 80 and 443 need to be public for this project.

### 5. Test Gateway

```bash
curl https://adamo-lab.xyz/health
```

With token:

```bash
curl https://adamo-lab.xyz/agent/status \
  -H "Authorization: Bearer <AIFLOW_API_TOKEN>"
```

Before the Windows Agent connects, `agent.online` should be `false`.

## Windows Agent

### 1. Prepare Agent

On Windows:

```powershell
cd AdaClaude-Gateway
.\scripts\windows-prepare-agent.ps1
```

The script creates `windows-agent\.env` if missing, installs dependencies, checks `agent.js`, and tries to detect `claude`.

### 2. Edit .env

```powershell
notepad .\windows-agent\.env
```

Set:

```text
GATEWAY_WS_URL=wss://adamo-lab.xyz/agent/ws
AGENT_TOKEN=<same as gateway AGENT_TOKEN>
CLAUDE_COMMAND=claude
CLAUDE_ARGS_JSON=["-p"]
CLAUDE_PROMPT_MODE=arg
```

### 3. Check Claude Code CLI

```powershell
claude --version
claude -p "HELLO"
```

If your Claude Code command differs, update `CLAUDE_COMMAND` and `CLAUDE_ARGS_JSON`.

### 4. Start Agent

```powershell
.\scripts\windows-run-agent.ps1
```

Then check from Ubuntu or any machine:

```bash
curl https://adamo-lab.xyz/agent/status \
  -H "Authorization: Bearer <AIFLOW_API_TOKEN>"
```

`agent.online` should become `true`.

### 5. End-to-End Test

```bash
curl -X POST https://adamo-lab.xyz/tools/run_claude_code \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <AIFLOW_API_TOKEN>" \
  -d '{"prompt":"HELLO"}'
```

### 6. Optional Windows Auto Start

Options:

- Windows Task Scheduler:

```powershell
.\scripts\windows-register-startup-task.ps1
```

- NSSM: install Node process as a Windows service.
- PM2 for Windows: useful for simple process restart during development.

Do this only after manual startup is verified.

## AIFlow Final Change

Replace ngrok URL with:

```text
https://adamo-lab.xyz/tools/run_claude_code
```

Headers:

```http
Content-Type: application/json
Authorization: Bearer <AIFLOW_API_TOKEN>
```

Body:

```json
{
  "prompt": "用户 ASR 文本"
}
```

Notes:

- The old custom DNS Axios Function should not be needed once `adamo-lab.xyz` resolves normally from AIFlow.
- Remove the old `ngrok-skip-browser-warning` header.
- Replace the old ngrok URL entirely.
- The Claude Response Adapter can continue to use `data.output` first and `data.stdout` second.
- TTS does not need a network-related change if it already receives `msg._output.text` and `msg._output.answer`.
