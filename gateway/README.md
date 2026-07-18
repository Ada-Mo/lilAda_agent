# AdaClaude Gateway

Ubuntu Gateway exposes the stable public HTTPS API used by ListenAI AIFlow and forwards each prompt to a private Windows Agent over an authenticated WebSocket.

## Public API

- `GET /health`: unauthenticated health check.
- `GET /agent/status`: requires `Authorization: Bearer <AIFLOW_API_TOKEN>`.
- `POST /tools/run_claude_code`: requires `Authorization: Bearer <AIFLOW_API_TOKEN>`.
- `WebSocket /agent/ws`: requires `Authorization: Bearer <AGENT_TOKEN>`.

## Run Locally

```bash
cp .env.example .env
npm install
npm start
```

Generate different long random values for `AIFLOW_API_TOKEN` and `AGENT_TOKEN`.

```bash
openssl rand -hex 32
```

## AIFlow Request

```bash
curl -X POST http://127.0.0.1:3000/tools/run_claude_code \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer $AIFLOW_API_TOKEN" \
  -d '{"prompt":"HELLO"}'
```

The Gateway returns the same shape expected by the current Claude Response Adapter:

```json
{
  "requestId": "uuid",
  "ok": true,
  "output": "text",
  "stdout": "text"
}
```
