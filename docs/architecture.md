# Architecture

## Goal

Replace the unstable AIFlow to ngrok to Windows path with a stable public Gateway and a private outbound Windows Agent.

## Final Path

```text
ListenAI device
-> ListenAI AIFlow
-> HTTPS https://adamo-lab.xyz/tools/run_claude_code
-> Ubuntu Gateway
-> authenticated WebSocket /agent/ws
-> Windows Agent
-> local Claude Code CLI
-> Windows Agent
-> Ubuntu Gateway
-> AIFlow
-> TTS
-> ListenAI device
```

## Why This Shape

- AIFlow gets a stable domain and HTTPS endpoint.
- Windows does not need a public IP, open port, router mapping, ngrok, or Cloudflare Tunnel.
- Claude Code remains on Windows and keeps local file, project, device, Arduino, ESP32, and AdaMarket-lab access.
- Ubuntu only brokers requests and does not receive a shell API.

## Components

### Gateway

Runs on Ubuntu, bound to `127.0.0.1:3000` behind Nginx.

Responsibilities:

- Authenticate AIFlow HTTP requests.
- Authenticate Windows Agent WebSocket connections.
- Generate `requestId`.
- Match HTTP pending requests with WebSocket results.
- Enforce prompt size, pending request, and timeout limits.
- Clear pending requests when the Agent disconnects.

### Windows Agent

Runs on the local Windows development PC.

Responsibilities:

- Create outbound `wss://adamo-lab.xyz/agent/ws` connection.
- Reconnect automatically.
- Receive `task` messages.
- Run configured local Claude Code CLI with `shell: false`.
- Return stdout, stderr, exit code, timeout status, and output.

### Nginx

Responsibilities:

- Terminate HTTPS.
- Redirect HTTP to HTTPS.
- Reverse proxy `/tools/`, `/health`, `/agent/status`, and `/agent/ws`.
- Preserve WebSocket Upgrade headers.
- Forward `Authorization` headers.
