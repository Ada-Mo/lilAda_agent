require("dotenv").config();

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const util = require("util");
const { WebSocket } = require("ws");

const { getSystemPrompt, validateToolCall, executeTool } = require("./tools/registry");

installFileLogging();

const SYSTEM_PROMPT = getSystemPrompt();
const MAX_TOOL_ITERATIONS = 5;

const config = {
  gatewayWsUrl: requiredEnv("GATEWAY_WS_URL"),
  agentToken: requiredEnv("AGENT_TOKEN"),
  claudeCommand: process.env.CLAUDE_COMMAND || "claude",
  claudeArgs: readJsonArray("CLAUDE_ARGS_JSON", ["-p"]),
  claudePromptMode: (process.env.CLAUDE_PROMPT_MODE || "arg").toLowerCase(),
  claudeWorkdir: process.env.CLAUDE_WORKDIR || undefined,
  claudeTimeoutMs: readInt("CLAUDE_TIMEOUT_MS", 120000),
  maxToolIterations: readInt("MAX_TOOL_ITERATIONS", 5),
  maxConcurrentTasks: readInt("MAX_CONCURRENT_TASKS", 1),
  maxOutputChars: readInt("MAX_OUTPUT_CHARS", 30000),
  reconnectMinMs: readInt("RECONNECT_MIN_MS", 1000),
  reconnectMaxMs: readInt("RECONNECT_MAX_MS", 30000),
};

let ws = null;
let reconnectAttempt = 0;
let reconnectTimer = null;
let heartbeatTimer = null;
let closing = false;
let inFlight = 0;

const keepAliveTimer = setInterval(() => {}, 60000);

connect();

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
process.on("uncaughtException", (error) => {
  console.error("[agent] uncaught exception", formatError(error));
  setTimeout(() => process.exit(1), 100);
});
process.on("unhandledRejection", (reason) => {
  console.error("[agent] unhandled rejection", formatError(reason));
  setTimeout(() => process.exit(1), 100);
});

function connect() {
  if (closing) {
    return;
  }

  console.log("[agent] connecting", { url: config.gatewayWsUrl });
  ws = new WebSocket(config.gatewayWsUrl, {
    headers: {
      Authorization: `Bearer ${config.agentToken}`,
    },
  });

  ws.on("open", () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    reconnectAttempt = 0;

    // Enable TCP keepalive to detect silently dropped connections.
    if (ws._socket) {
      ws._socket.setKeepAlive(true, 30000);
    }

    console.log("[agent] connected");
    startHeartbeat();
    sendStatus();
  });

  ws.on("pong", () => {
    ws.isAlive = true;
    ws.heartbeatMissed = 0;
  });

  ws.on("message", (data) => {
    handleGatewayMessage(data);
  });

  ws.on("close", (code, reason) => {
    console.warn("[agent] disconnected", { code, reason: reason.toString() });
    stopHeartbeat();
    ws = null;
    scheduleReconnect();
  });

  ws.on("error", (error) => {
    console.error("[agent] websocket error", {
      name: error.name,
      message: error.message,
      code: error.code,
    });
  });
}

function startHeartbeat() {
  stopHeartbeat();
  if (!ws) {
    return;
  }

  ws.isAlive = true;
  ws.heartbeatMissed = 0;
  heartbeatTimer = setInterval(() => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return;
    }

    if (ws.isAlive === false) {
      ws.heartbeatMissed = (ws.heartbeatMissed || 0) + 1;
      if (ws.heartbeatMissed >= 3) {
        console.warn("[agent] heartbeat timed out; reconnecting", {
          missed: ws.heartbeatMissed,
        });
        ws.terminate();
        return;
      }
      console.log("[agent] heartbeat missed", {
        missed: ws.heartbeatMissed,
      });
    }

    ws.isAlive = false;
    ws.ping();
  }, 20000);
}

function stopHeartbeat() {
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function scheduleReconnect() {
  if (closing) {
    return;
  }

  reconnectAttempt += 1;
  const baseDelay = Math.min(
    config.reconnectMaxMs,
    config.reconnectMinMs * 2 ** Math.min(reconnectAttempt - 1, 8)
  );
  const jitter = Math.floor(Math.random() * 500);
  const delay = baseDelay + jitter;

  console.log("[agent] reconnect scheduled", { delayMs: delay });
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
  }
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connect();
  }, delay);
}

async function handleGatewayMessage(data) {
  let message;
  try {
    message = JSON.parse(data.toString("utf8"));
  } catch (error) {
    console.warn("[agent] ignored invalid JSON message");
    return;
  }

  if (message.type === "hello") {
    console.log("[agent] gateway hello", { time: message.time });
    return;
  }

  if (message.type !== "task") {
    console.warn("[agent] ignored unknown message", { type: message.type });
    return;
  }

  const requestId = String(message.requestId || "");
  const prompt = typeof message.prompt === "string" ? message.prompt : "";

  if (!requestId || !prompt) {
    sendResult({
      requestId,
      ok: false,
      error: "BAD_TASK",
      stdout: "",
      stderr: "Task must include requestId and prompt.",
      output: "",
    });
    return;
  }

  if (inFlight >= config.maxConcurrentTasks) {
    sendResult({
      requestId,
      ok: false,
      error: "AGENT_BUSY",
      stdout: "",
      stderr: "Windows Agent is busy.",
      output: "",
    });
    return;
  }

  inFlight += 1;
  sendStatus();

  try {
    console.log("[agent] task started", { requestId, promptChars: prompt.length });
    const result = await runAgentLoop(prompt);
    sendResult({ requestId, ...result });
    console.log("[agent] task finished", { requestId, ok: result.ok, exitCode: result.exitCode });
  } catch (error) {
    sendResult({
      requestId,
      ok: false,
      error: "AGENT_EXEC_ERROR",
      stdout: "",
      stderr: error.message,
      output: "",
    });
  } finally {
    inFlight -= 1;
    sendStatus();
  }
}

async function runAgentLoop(userPrompt) {
  let finalOutput = "";
  let finalOk = true;
  let finalExitCode = null;

  // Round 1: Send system prompt + user request
  const r1 = await runClaude(`${SYSTEM_PROMPT}\n\nUser request: ${userPrompt}`);
  if (!r1.ok) return r1;

  const parsed = parseToolCall(r1.output);

  if (!parsed) {
    // No tool call — Claude answered directly with natural language
    return { ok: r1.ok, output: r1.output, stdout: r1.output, stderr: "", exitCode: r1.exitCode, timedOut: false };
  }

  // Execute the tool
  const toolResult = await executeTool(parsed.toolName, parsed.args);

  // Round 2: Generate natural reply based on the tool result
  const toolSummary = toolResult.ok
    ? `executed successfully: ${toolResult.result}`
    : `failed: ${toolResult.error}`;

  const r2 = await runClaude(
    `${SYSTEM_PROMPT}\n\n` +
    `The user sent this request: "${userPrompt}"\n\n` +
    `To handle this, an automated system ran the tool "${parsed.toolName}" which ${toolSummary}.\n\n` +
    `Based on this outcome, write a short, natural Chinese reply (1-3 sentences) to the user. ` +
    `If it succeeded, confirm what was done. If it failed, explain the issue.`
  );
  if (!r2.ok) return r2;

  finalOutput = r2.output;
  finalOk = r2.ok;
  finalExitCode = r2.exitCode;

  return { ok: finalOk, output: finalOutput, stdout: finalOutput, stderr: "", exitCode: finalExitCode, timedOut: false };
}

function parseToolCall(output) {
  if (!output) return null;

  // Try to find a JSON tool_call block in the output
  // Claude may output the JSON directly or wrap it in markdown
  const lines = output.split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("{") && trimmed.includes('"tool_call"')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && parsed.tool_call) {
          const validation = validateToolCall(parsed);
          if (validation.ok) {
            return { toolName: validation.toolName, args: validation.args };
          } else {
            console.warn("[agent] invalid tool call in Claude output", {
              error: validation.error,
              raw: trimmed.substring(0, 200),
            });
            return null;
          }
        }
      } catch {
        // Not valid JSON, continue searching
      }
    }
  }

  return null;
}

function runClaude(prompt) {
  return new Promise((resolve) => {
    const args = [...config.claudeArgs];
    const useStdin = config.claudePromptMode === "stdin";
    if (!useStdin) {
      args.push(prompt);
    }

    const child = spawn(config.claudeCommand, args, {
      cwd: config.claudeWorkdir,
      shell: false,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      setTimeout(() => {
        if (!child.killed) {
          child.kill("SIGKILL");
        }
      }, 3000).unref();
    }, config.claudeTimeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout = appendCapped(stdout, chunk.toString("utf8"));
    });

    child.stderr.on("data", (chunk) => {
      stderr = appendCapped(stderr, chunk.toString("utf8"));
    });

    child.on("error", (error) => {
      clearTimeout(timeout);
      console.error("[agent] claude spawn failed", {
        name: error.name,
        code: error.code,
        errno: error.errno,
        syscall: error.syscall,
        path: error.path,
        spawnargsCount: Array.isArray(error.spawnargs) ? error.spawnargs.length : args.length,
        message: error.message,
      });
      resolve({
        ok: false,
        output: "",
        stdout,
        stderr: appendCapped(stderr, error.message),
        error: "CLAUDE_SPAWN_ERROR",
        exitCode: null,
        timedOut,
      });
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      const cleanStdout = stdout.trim();
      const cleanStderr = stderr.trim();
      resolve({
        ok: code === 0 && !timedOut,
        output: cleanStdout,
        stdout: cleanStdout,
        stderr: cleanStderr,
        error: timedOut ? "CLAUDE_TIMEOUT" : (code === 0 ? undefined : "CLAUDE_EXIT_NON_ZERO"),
        exitCode: code,
        timedOut,
      });
    });

    if (useStdin) {
      child.stdin.write(prompt);
      child.stdin.end();
    } else {
      child.stdin.end();
    }
  });
}

function sendResult(payload) {
  sendJson({
    type: "result",
    requestId: payload.requestId,
    ok: Boolean(payload.ok),
    output: typeof payload.output === "string" ? payload.output : "",
    stdout: typeof payload.stdout === "string" ? payload.stdout : "",
    stderr: typeof payload.stderr === "string" ? payload.stderr : "",
    error: payload.error,
    exitCode: payload.exitCode,
    timedOut: Boolean(payload.timedOut),
  });
}

function sendStatus() {
  sendJson({
    type: "status",
    busy: inFlight >= config.maxConcurrentTasks,
    inFlight,
    maxConcurrentTasks: config.maxConcurrentTasks,
    time: new Date().toISOString(),
  });
}

function sendJson(payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return false;
  }

  ws.send(JSON.stringify(payload));
  return true;
}

function appendCapped(current, addition) {
  const next = current + addition;
  if (next.length <= config.maxOutputChars) {
    return next;
  }
  return next.slice(next.length - config.maxOutputChars);
}

function readInt(name, fallback) {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function readJsonArray(name, fallback) {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  try {
    const value = JSON.parse(raw);
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      return value;
    }
  } catch (error) {
    console.warn("[agent] invalid JSON array env, using fallback", { name });
  }

  return fallback;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`[agent] missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

function installFileLogging() {
  const logsDir = path.join(__dirname, "logs");
  const logPath = path.join(logsDir, "agent-runtime.log");
  fs.mkdirSync(logsDir, { recursive: true });

  for (const level of ["log", "warn", "error"]) {
    const original = console[level].bind(console);
    console[level] = (...args) => {
      const line = `${new Date().toISOString()} ${level.toUpperCase()} ${args
        .map((value) => typeof value === "string" ? value : util.inspect(value, { depth: 5, breakLength: Infinity }))
        .join(" ")}\n`;
      try {
        fs.appendFileSync(logPath, line, "utf8");
      } catch (error) {
        original("[agent] failed to write runtime log", error.message);
      }
      original(...args);
    };
  }
}

function formatError(value) {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
      code: value.code,
      stack: value.stack,
    };
  }
  return value;
}

function shutdown() {
  closing = true;
  clearInterval(keepAliveTimer);
  stopHeartbeat();
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  console.log("[agent] shutting down");
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.close(1001, "agent_shutdown");
  }
  process.exit(0);
}
