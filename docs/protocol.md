# Protocol

## HTTP API

### POST /tools/run_claude_code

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

Success:

```json
{
  "requestId": "uuid",
  "ok": true,
  "output": "Claude reply",
  "stdout": "Claude reply",
  "stderr": "",
  "timedOut": false
}
```

Gateway error:

```json
{
  "requestId": "uuid-or-null",
  "ok": false,
  "error": "TASK_TIMEOUT",
  "output": "",
  "stdout": "",
  "message": "Timed out waiting for Windows Agent result."
}
```

### GET /health

No token required. Returns service liveness and basic pending count.

### GET /agent/status

Requires `Authorization: Bearer <AIFLOW_API_TOKEN>`.

## WebSocket API

Endpoint:

```text
wss://adamo-lab.xyz/agent/ws
```

Headers:

```http
Authorization: Bearer <AGENT_TOKEN>
```

### Gateway to Agent: task

```json
{
  "type": "task",
  "requestId": "uuid",
  "prompt": "用户 ASR 文本",
  "createdAt": "2026-07-15T00:00:00.000Z"
}
```

### Agent to Gateway: result

```json
{
  "type": "result",
  "requestId": "uuid",
  "ok": true,
  "output": "Claude reply",
  "stdout": "Claude reply",
  "stderr": "",
  "exitCode": 0,
  "timedOut": false
}
```

### Agent to Gateway: status

```json
{
  "type": "status",
  "busy": false,
  "inFlight": 0,
  "maxConcurrentTasks": 1,
  "time": "2026-07-15T00:00:00.000Z"
}
```

## Request Matching

Gateway stores each pending HTTP request in a `Map` keyed by `requestId`.

When an Agent `result` arrives:

1. Gateway reads `result.requestId`.
2. Gateway finds the pending HTTP response callback.
3. Gateway clears the timeout.
4. Gateway returns JSON to AIFlow.
5. Gateway removes the pending entry.

If the Agent disconnects, all pending entries are rejected with `AGENT_DISCONNECTED`.
