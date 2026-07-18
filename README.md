<<<<<<< HEAD
# AdaClaude-Gateway

AdaClaude-Gateway is a minimal public Gateway plus private Windows Agent architecture for ListenAI AIFlow to call a local Windows Claude Code CLI without ngrok.

## Project Layout

```text
AdaClaude-Gateway/
|-- gateway/
|   |-- server.js
|   |-- package.json
|   |-- .env.example
|   `-- README.md
|-- windows-agent/
|   |-- agent.js
|   |-- package.json
|   |-- .env.example
|   `-- README.md
|-- nginx/
|   `-- adamo-lab.xyz.conf
|-- scripts/
|   |-- generate-tokens.ps1
|   |-- generate-tokens.sh
|   |-- ubuntu-install-gateway.sh
|   |-- ubuntu-install-nginx-https.sh
|   |-- windows-prepare-agent.ps1
|   |-- windows-run-agent.ps1
|   `-- windows-register-startup-task.ps1
|-- systemd/
|   `-- adaclaude-gateway.service
|-- docs/
|   |-- architecture.md
|   |-- manual-minimum.md
|   |-- protocol.md
|   `-- deployment.md
|-- .gitignore
`-- README.md
```

## MVP Architecture

```text
AIFlow
-> HTTPS POST /tools/run_claude_code
-> Ubuntu Gateway
-> authenticated WebSocket task
-> Windows Agent
-> local Claude Code CLI
-> authenticated WebSocket result
-> Gateway HTTP response
-> AIFlow TTS
```

## Phase 1 Scope

This repository only generates the code and documentation. It does not:

- SSH into the Ubuntu server.
- Modify the server.
- Modify the Windows system.
- Modify the existing AIFlow flow.
- Modify the existing local Claude server.
- Delete any existing files.

## Read Next

- `docs/manual-minimum.md`
- `docs/architecture.md`
- `docs/protocol.md`
- `docs/deployment.md`

## Fast Path

After uploading the project to Ubuntu:

```bash
cd AdaClaude-Gateway
bash scripts/ubuntu-install-gateway.sh
bash scripts/ubuntu-install-nginx-https.sh
```

On Windows:

```powershell
cd AdaClaude-Gateway
.\scripts\windows-prepare-agent.ps1
notepad .\windows-agent\.env
.\scripts\windows-run-agent.ps1
```

Then update ListenAI AIFlow to call:

```text
https://adamo-lab.xyz/tools/run_claude_code
```

with:

```text
Authorization: Bearer <AIFLOW_API_TOKEN>
Content-Type: application/json
```
=======
# lilAda_agent
>>>>>>> ab3c5c9fe1707bdcd77b887c52750122c5c28e44
