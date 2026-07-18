# AdaClaude Windows Agent

The Windows Agent keeps an outbound WebSocket connection to the Ubuntu Gateway. It never opens a public local port.

## Run Locally

```powershell
Copy-Item .env.example .env
npm install
npm start
```

Set `AGENT_TOKEN` to the same value as the Gateway `.env`.

## Claude CLI Command

Default execution:

```text
claude -p "<prompt>"
```

You can change this in `.env`:

- `CLAUDE_COMMAND`: executable name or absolute path.
- `CLAUDE_ARGS_JSON`: JSON array of fixed CLI args.
- `CLAUDE_PROMPT_MODE`: `arg` appends the prompt as the last argv item; `stdin` writes the prompt to stdin.
- `CLAUDE_WORKDIR`: optional local project directory.

The agent uses `spawn(..., { shell: false })`, so the public prompt is not executed as a shell command.
