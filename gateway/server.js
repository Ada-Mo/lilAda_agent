require("dotenv").config();

const crypto = require("crypto");
const http = require("http");
const express = require("express");
const { WebSocketServer, WebSocket } = require("ws");

const config = {
  port: readInt("PORT", 3000),
  aiFlowApiToken: requiredEnv("AIFLOW_API_TOKEN"),
  agentToken: requiredEnv("AGENT_TOKEN"),
  deviceToken: process.env.DEVICE_TOKEN || "ada-listenai-2026-secret",
  bodyLimit: process.env.BODY_LIMIT || "16kb",
  maxPromptChars: readInt("MAX_PROMPT_CHARS", 8000),
  maxPendingRequests: readInt("MAX_PENDING_REQUESTS", 2),
  requestTimeoutMs: readInt("REQUEST_TIMEOUT_MS", 120000),
  agentPingIntervalMs: readInt("AGENT_PING_INTERVAL_MS", 20000),
  agentHeartbeatMaxMissed: readInt("AGENT_HEARTBEAT_MAX_MISSED", 3),
  voiceReplyMaxChars: readInt("VOICE_REPLY_MAX_CHARS", 1000),
};

const app = express();
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

let agentSocket = null;
let agentState = {
  online: false,
  connectedAt: null,
  lastSeenAt: null,
  remoteAddress: null,
};

const pendingRequests = new Map();

app.disable("x-powered-by");
app.use(express.json({ limit: config.bodyLimit, strict: true }));

app.get("/health", (req, res) => {
  res.json({
    ok: true,
    service: "adaclaude-gateway",
    agentOnline: isAgentOnline(),
    pendingRequests: pendingRequests.size,
    time: new Date().toISOString(),
  });
});

app.get("/agent/status", requireApiToken, (req, res) => {
  res.json({
    ok: true,
    agent: {
      online: isAgentOnline(),
      connectedAt: agentState.connectedAt,
      lastSeenAt: agentState.lastSeenAt,
      remoteAddress: agentState.remoteAddress,
    },
    pendingRequests: pendingRequests.size,
    maxPendingRequests: config.maxPendingRequests,
  });
});

app.post("/tools/run_claude_code", requireApiToken, async (req, res) => {
  const prompt = req.body && typeof req.body.prompt === "string"
    ? req.body.prompt.trim()
    : "";

  if (!prompt) {
    res.status(400).json(errorBody(null, "BAD_REQUEST", "Body must be JSON with a non-empty string prompt."));
    return;
  }

  if (prompt.length > config.maxPromptChars) {
    res.status(413).json(errorBody(null, "PROMPT_TOO_LARGE", `Prompt exceeds ${config.maxPromptChars} characters.`));
    return;
  }

  try {
    const result = await dispatchTask(prompt);
    res.status(result.ok ? 200 : 502).json(result);
  } catch (error) {
    res.status(error.httpStatus || 500).json(errorBody(error.requestId, error.code || "GATEWAY_ERROR", error.message));
  }
});

// Voice endpoint for the ARCS-Mini "claude_bridge" firmware.
// Auth: X-Device-Token header (not Bearer). Reuses the same dispatchTask()
// pipeline as /tools/run_claude_code so behavior stays identical.
// Success -> {"reply":"..."} ; failure -> {"ok":false,"error":"..."}.
app.post("/api/voice/chat", requireDeviceToken, async (req, res) => {
  const prompt = req.body && typeof req.body.prompt === "string"
    ? req.body.prompt.trim()
    : "";

  if (!prompt) {
    res.status(400).json({ ok: false, error: "Body must be JSON with a non-empty string prompt." });
    return;
  }

  if (prompt.length > config.maxPromptChars) {
    res.status(413).json({ ok: false, error: `Prompt exceeds ${config.maxPromptChars} characters.` });
    return;
  }

  try {
    const result = await dispatchTask(prompt);

    if (result.ok && typeof result.output === "string" && result.output.trim()) {
      const reply = truncateForVoice(result.output.trim(), config.voiceReplyMaxChars);
      res.status(200).json({ reply });
      console.log("[gateway] voice reply sent", {
        requestId: result.requestId,
        promptChars: prompt.length,
        replyChars: reply.length,
      });
      return;
    }

    const message = (result.error && String(result.error))
      || (typeof result.stderr === "string" && result.stderr.trim())
      || "Claude returned no output.";
    res.status(502).json({ ok: false, error: message });
    console.warn("[gateway] voice task failed", {
      requestId: result.requestId,
      ok: Boolean(result.ok),
      error: message,
      exitCode: result.exitCode,
    });
  } catch (error) {
    const status = error.httpStatus || 500;
    res.status(status).json({ ok: false, error: error.message || "Gateway error." });
    console.error("[gateway] voice dispatch error", sanitizeLog(error));
  }
});

app.use((error, req, res, next) => {
  if (error && error.type === "entity.too.large") {
    res.status(413).json(errorBody(null, "BODY_TOO_LARGE", "Request body is too large."));
    return;
  }

  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json(errorBody(null, "BAD_JSON", "Request body must be valid JSON."));
    return;
  }

  console.error("[gateway] unexpected error", sanitizeLog(error));
  res.status(500).json(errorBody(null, "INTERNAL_ERROR", "Gateway internal error."));
});

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname !== "/agent/ws") {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
    socket.destroy();
    return;
  }

  if (!isBearerAuthorized(req.headers.authorization, config.agentToken)) {
    socket.write("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws, req) => {
  if (agentSocket && agentSocket.readyState === WebSocket.OPEN) {
    agentSocket.close(4000, "replaced_by_new_agent_connection");
  }

  agentSocket = ws;
  agentSocket.isAlive = true;
  agentSocket.heartbeatMissed = 0;
  agentState = {
    online: true,
    connectedAt: new Date().toISOString(),
    lastSeenAt: new Date().toISOString(),
    remoteAddress: req.socket.remoteAddress,
  };

  // Enable TCP keepalive to detect silently dropped connections.
  if (ws._socket) {
    ws._socket.setKeepAlive(true, 30000);
  }

  console.log("[gateway] agent connected", { remoteAddress: agentState.remoteAddress });
  sendJson(ws, { type: "hello", ok: true, time: new Date().toISOString() });

  ws.on("pong", () => {
    ws.isAlive = true;
    ws.heartbeatMissed = 0;
    agentState.lastSeenAt = new Date().toISOString();
  });

  ws.on("message", (data) => {
    handleAgentMessage(ws, data);
  });

  ws.on("close", (code, reason) => {
    console.warn("[gateway] agent disconnected", { code, reason: reason.toString() });
    if (agentSocket === ws) {
      agentSocket = null;
      agentState.online = false;
      rejectAllPending("AGENT_DISCONNECTED", "Windows Agent disconnected before completing the task.", 503);
    }
  });

  ws.on("error", (error) => {
    console.error("[gateway] agent websocket error", sanitizeLog(error));
  });
});

setInterval(() => {
  if (!agentSocket || agentSocket.readyState !== WebSocket.OPEN) {
    return;
  }

  if (agentSocket.isAlive === false) {
    agentSocket.heartbeatMissed = (agentSocket.heartbeatMissed || 0) + 1;
    if (agentSocket.heartbeatMissed >= config.agentHeartbeatMaxMissed) {
      console.warn("[gateway] agent heartbeat lost; terminating", {
        missed: agentSocket.heartbeatMissed,
        maxMissed: config.agentHeartbeatMaxMissed,
      });
      agentSocket.terminate();
      return;
    }
    console.log("[gateway] agent heartbeat missed", {
      missed: agentSocket.heartbeatMissed,
      maxMissed: config.agentHeartbeatMaxMissed,
    });
  }

  agentSocket.isAlive = false;
  agentSocket.ping();
}, config.agentPingIntervalMs).unref();

server.listen(config.port, () => {
  console.log("[gateway] listening", {
    port: config.port,
    bodyLimit: config.bodyLimit,
    maxPromptChars: config.maxPromptChars,
    maxPendingRequests: config.maxPendingRequests,
    requestTimeoutMs: config.requestTimeoutMs,
  });
});

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

function dispatchTask(prompt) {
  if (!isAgentOnline()) {
    const error = new Error("Windows Agent is offline.");
    error.code = "AGENT_OFFLINE";
    error.httpStatus = 503;
    throw error;
  }

  if (pendingRequests.size >= config.maxPendingRequests) {
    const error = new Error("Gateway is busy. Too many pending Claude tasks.");
    error.code = "TOO_MANY_PENDING_REQUESTS";
    error.httpStatus = 429;
    throw error;
  }

  const requestId = crypto.randomUUID();
  const task = {
    type: "task",
    requestId,
    prompt,
    createdAt: new Date().toISOString(),
  };

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      pendingRequests.delete(requestId);
      const error = new Error("Timed out waiting for Windows Agent result.");
      error.code = "TASK_TIMEOUT";
      error.httpStatus = 504;
      error.requestId = requestId;
      reject(error);
    }, config.requestTimeoutMs);

    pendingRequests.set(requestId, {
      resolve,
      reject,
      timeout,
      createdAt: Date.now(),
    });

    if (!sendJson(agentSocket, task)) {
      clearTimeout(timeout);
      pendingRequests.delete(requestId);
      const error = new Error("Failed to send task to Windows Agent.");
      error.code = "AGENT_SEND_FAILED";
      error.httpStatus = 502;
      error.requestId = requestId;
      reject(error);
      return;
    }

    console.log("[gateway] task dispatched", { requestId, promptChars: prompt.length });
  });
}

function handleAgentMessage(ws, data) {
  let message;
  try {
    message = JSON.parse(data.toString("utf8"));
  } catch (error) {
    console.warn("[gateway] ignored invalid agent JSON");
    return;
  }

  agentState.lastSeenAt = new Date().toISOString();

  if (message.type === "result") {
    const pending = pendingRequests.get(message.requestId);
    if (!pending) {
      console.warn("[gateway] result without pending request", { requestId: message.requestId });
      return;
    }

    clearTimeout(pending.timeout);
    pendingRequests.delete(message.requestId);
    pending.resolve(normalizeAgentResult(message));
    console.log("[gateway] result resolved", { requestId: message.requestId, ok: Boolean(message.ok) });
    return;
  }

  if (message.type === "status") {
    console.log("[gateway] agent status", {
      busy: Boolean(message.busy),
      inFlight: Number(message.inFlight || 0),
    });
    return;
  }

  console.warn("[gateway] ignored unknown agent message", { type: message.type });
}

function normalizeAgentResult(message) {
  return {
    requestId: String(message.requestId || ""),
    ok: Boolean(message.ok),
    output: typeof message.output === "string" ? message.output : "",
    stdout: typeof message.stdout === "string" ? message.stdout : "",
    stderr: typeof message.stderr === "string" ? message.stderr : "",
    error: typeof message.error === "string" ? message.error : undefined,
    exitCode: Number.isInteger(message.exitCode) ? message.exitCode : undefined,
    timedOut: Boolean(message.timedOut),
  };
}

function requireApiToken(req, res, next) {
  if (!isBearerAuthorized(req.headers.authorization, config.aiFlowApiToken)) {
    res.status(401).json(errorBody(null, "UNAUTHORIZED", "Missing or invalid API token."));
    return;
  }
  next();
}

function requireDeviceToken(req, res, next) {
  const token = req.headers["x-device-token"];
  if (typeof token !== "string" || !timingSafeEqual(token, config.deviceToken)) {
    res.status(401).json({ ok: false, error: "Missing or invalid device token." });
    return;
  }
  next();
}

// Cap a Claude reply for the voice channel and never split a multi-byte
// (UTF-8) character, so the device receives valid UTF-8 for TTS.
function truncateForVoice(text, maxChars) {
  if (!maxChars || maxChars <= 0 || text.length <= maxChars) {
    return text;
  }

  let cut = maxChars;
  while (cut > 0 && (text.charCodeAt(cut) & 0xC0) === 0x80) {
    cut -= 1;
  }
  return text.slice(0, cut);
}

function isBearerAuthorized(header, expectedToken) {
  if (!header || typeof header !== "string") {
    return false;
  }

  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return false;
  }

  return timingSafeEqual(match[1], expectedToken);
}

function timingSafeEqual(actual, expected) {
  const actualBuffer = Buffer.from(String(actual));
  const expectedBuffer = Buffer.from(String(expected));
  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuffer, expectedBuffer);
}

function isAgentOnline() {
  return Boolean(agentSocket && agentSocket.readyState === WebSocket.OPEN);
}

function sendJson(ws, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return false;
  }

  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch (error) {
    console.error("[gateway] send failed", sanitizeLog(error));
    return false;
  }
}

function rejectAllPending(code, message, httpStatus) {
  for (const [requestId, pending] of pendingRequests.entries()) {
    clearTimeout(pending.timeout);
    pendingRequests.delete(requestId);
    const error = new Error(message);
    error.code = code;
    error.httpStatus = httpStatus;
    error.requestId = requestId;
    pending.reject(error);
  }
}

function errorBody(requestId, code, message) {
  return {
    requestId,
    ok: false,
    error: code,
    output: "",
    stdout: "",
    message,
  };
}

function sanitizeLog(value) {
  if (!value) {
    return value;
  }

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

function readInt(name, fallback) {
  const value = Number.parseInt(process.env[name] || "", 10);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`[gateway] missing required environment variable: ${name}`);
    process.exit(1);
  }
  return value;
}

function shutdown() {
  console.log("[gateway] shutting down");
  rejectAllPending("GATEWAY_SHUTDOWN", "Gateway is shutting down.", 503);

  if (agentSocket && agentSocket.readyState === WebSocket.OPEN) {
    agentSocket.close(1001, "gateway_shutdown");
  }

  server.close(() => {
    process.exit(0);
  });
}
