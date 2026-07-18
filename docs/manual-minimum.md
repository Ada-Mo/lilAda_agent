# Minimum Manual Actions

Codex can generate the code, configuration, scripts, and package. The remaining manual actions are required because they involve your server account, private tokens, AIFlow UI, and a long-running Windows process.

## Must Do Manually

1. Upload the `AdaClaude-Gateway` project to the Ubuntu server.
2. SSH into the Ubuntu server and run:

```bash
cd AdaClaude-Gateway
bash scripts/ubuntu-install-gateway.sh
bash scripts/ubuntu-install-nginx-https.sh
```

3. Save the generated tokens printed by `ubuntu-install-gateway.sh`.
4. Put `AGENT_TOKEN` into `windows-agent/.env` on the Windows computer.
5. Start the Windows Agent:

```powershell
cd AdaClaude-Gateway
.\scripts\windows-prepare-agent.ps1
notepad .\windows-agent\.env
.\scripts\windows-run-agent.ps1
```

6. In ListenAI AIFlow, change the HTTP node:

```text
URL: https://adamo-lab.xyz/tools/run_claude_code
Header: Authorization: Bearer <AIFLOW_API_TOKEN>
Header: Content-Type: application/json
Body: {"prompt":"用户 ASR 文本"}
```

7. Test:

```bash
curl https://adamo-lab.xyz/health
curl https://adamo-lab.xyz/agent/status -H "Authorization: Bearer <AIFLOW_API_TOKEN>"
curl -X POST https://adamo-lab.xyz/tools/run_claude_code \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <AIFLOW_API_TOKEN>" \
  -d '{"prompt":"HELLO"}'
```

## Not Needed After This Architecture

- ngrok URL
- `ngrok-skip-browser-warning` header
- custom DNS Axios workaround for ngrok
- Windows public port
- router port mapping
- Cloudflare Tunnel
