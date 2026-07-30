"use strict";

const path = require("path");

// ── MQTT client (lazy singleton) ──────────────────────────────────────────
let mqttClient = null;
let mqttConnecting = false;
let mqttConnectPromise = null;

function getMqttConfig() {
  return {
    url: process.env.MQTT_URL || "mqtt://localhost:1883",
    username: process.env.MQTT_USERNAME || undefined,
    password: process.env.MQTT_PASSWORD || undefined,
    cmdTopic: process.env.MQTT_ROBOT_CMD_TOPIC || "lilada/robot/cmd",
    statusTopic: process.env.MQTT_ROBOT_STATUS_TOPIC || "lilada/robot/status",
  };
}

async function getMqttClient() {
  const config = getMqttConfig();

  if (mqttClient && mqttClient.connected) {
    return mqttClient;
  }

  if (mqttConnecting && mqttConnectPromise) {
    return mqttConnectPromise;
  }

  mqttConnecting = true;
  mqttConnectPromise = new Promise((resolve, reject) => {
    try {
      const mqtt = require("mqtt");
      const opts = { clean: true, reconnectPeriod: 0, connectTimeout: 10000 };
      if (config.username) opts.username = config.username;
      if (config.password) opts.password = config.password;

      console.log("[robot] connecting to MQTT broker", { url: config.url });

      const client = mqtt.connect(config.url, opts);

      client.on("connect", () => {
        console.log("[robot] MQTT connected");
        mqttClient = client;
        mqttConnecting = false;
        resolve(client);
      });

      client.on("error", (err) => {
        console.error("[robot] MQTT connection error", { message: err.message });
        mqttConnecting = false;
        mqttClient = null;
        reject(err);
      });

      client.on("close", () => {
        console.warn("[robot] MQTT disconnected");
        mqttClient = null;
        mqttConnecting = false;
      });
    } catch (err) {
      mqttConnecting = false;
      reject(err);
    }
  });

  return mqttConnectPromise;
}

// ── Publish command and wait for status ───────────────────────────────────
function publishAndWait(action, durationMs) {
  return new Promise(async (resolve) => {
    const config = getMqttConfig();
    const TIMEOUT_MS = (durationMs || 5000) + 5000; // duration + 5s buffer

    let client;
    try {
      client = await getMqttClient();
    } catch (err) {
      resolve({ ok: false, error: `MQTT broker unreachable: ${err.message}` });
      return;
    }

    const timeout = setTimeout(() => {
      resolve({ ok: false, error: `Robot did not respond within ${TIMEOUT_MS / 1000}s. ESP32 may be offline.` });
    }, TIMEOUT_MS);

    const statusHandler = (topic, payload) => {
      try {
        const msg = JSON.parse(payload.toString("utf8"));
        if (msg && msg.action === action && msg.ok !== undefined) {
          clearTimeout(timeout);
          client.removeListener("message", statusHandler);
          client.unsubscribe(config.statusTopic);
          if (msg.ok) {
            resolve({ ok: true, result: `Robot action "${action}" completed. State: ${msg.state || "idle"}` });
          } else {
            resolve({ ok: false, error: msg.error || `Robot action "${action}" failed.` });
          }
        }
      } catch {
        // ignore malformed messages
      }
    };

    client.subscribe(config.statusTopic, (err) => {
      if (err) {
        clearTimeout(timeout);
        resolve({ ok: false, error: `Failed to subscribe to status topic: ${err.message}` });
        return;
      }

      client.on("message", statusHandler);

      const cmd = JSON.stringify({ action, duration_ms: durationMs || 0 });
      client.publish(config.cmdTopic, cmd, { qos: 1 }, (err) => {
        if (err) {
          clearTimeout(timeout);
          client.removeListener("message", statusHandler);
          client.unsubscribe(config.statusTopic);
          resolve({ ok: false, error: `Failed to publish command: ${err.message}` });
        }
      });
    });
  });
}

// ── Safety limits ─────────────────────────────────────────────────────────
const DURATION_MIN_MS = 100;
const DURATION_MAX_MS = 5000;

const ALLOWED_ACTIONS = Object.freeze([
  "forward",
  "backward",
  "left",
  "right",
  "stop",
  "status",
]);

function validateDuration(durationMs, action) {
  if (action === "stop" || action === "status") {
    return 0; // duration not meaningful for stop/status
  }

  const d = Number(durationMs);
  if (!Number.isFinite(d) || d < DURATION_MIN_MS) {
    return { ok: false, error: `duration_ms must be at least ${DURATION_MIN_MS}ms, got ${durationMs}` };
  }
  if (d > DURATION_MAX_MS) {
    return { ok: false, error: `duration_ms must not exceed ${DURATION_MAX_MS}ms, got ${durationMs}. For safety, movements are limited to ${DURATION_MAX_MS / 1000}s.` };
  }
  return d;
}

// ── Tool execute functions ─────────────────────────────────────────────────
async function executeForward(args) {
  const d = validateDuration(args.duration_ms || 1000, "forward");
  if (typeof d === "object") return d;
  return publishAndWait("forward", d);
}

async function executeBackward(args) {
  const d = validateDuration(args.duration_ms || 1000, "backward");
  if (typeof d === "object") return d;
  return publishAndWait("backward", d);
}

async function executeLeft(args) {
  const d = validateDuration(args.duration_ms || 500, "left");
  if (typeof d === "object") return d;
  return publishAndWait("left", d);
}

async function executeRight(args) {
  const d = validateDuration(args.duration_ms || 500, "right");
  if (typeof d === "object") return d;
  return publishAndWait("right", d);
}

async function executeStop() {
  return publishAndWait("stop", 0);
}

async function executeStatus() {
  return publishAndWait("status", 0);
}

// ── Exports ────────────────────────────────────────────────────────────────
module.exports = {
  // Individual tool modules (each with .execute)
  robot_forward: { execute: executeForward },
  robot_backward: { execute: executeBackward },
  robot_left: { execute: executeLeft },
  robot_right: { execute: executeRight },
  robot_stop: { execute: executeStop },
  robot_status: { execute: executeStatus },

  // Constants for registry
  ALLOWED_ACTIONS,
  DURATION_MIN_MS,
  DURATION_MAX_MS,
};
