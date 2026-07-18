"use strict";

const os = require("os");

async function execute(args) {
  const query = String(args.query || "all").toLowerCase().trim();

  const allowedQueries = ["time", "username", "os", "cwd", "status", "all"];
  if (!allowedQueries.includes(query)) {
    return {
      ok: false,
      error: `Unknown query "${query}". Allowed: ${allowedQueries.join(", ")}`,
    };
  }

  const info = {};

  if (query === "time" || query === "all") {
    info.time = new Date().toISOString();
    info.timeLocal = new Date().toString();
  }

  if (query === "username" || query === "all") {
    info.username = os.userInfo().username;
  }

  if (query === "os" || query === "all") {
    info.platform = os.platform();
    info.osVersion = os.release();
    info.osType = os.type();
    info.hostname = os.hostname();
    info.arch = os.arch();
    info.cpus = os.cpus().length;
    info.totalMemoryMB = Math.round(os.totalmem() / (1024 * 1024));
    info.freeMemoryMB = Math.round(os.freemem() / (1024 * 1024));
  }

  if (query === "cwd" || query === "all") {
    info.cwd = process.cwd();
  }

  if (query === "status" || query === "all") {
    info.nodeVersion = process.version;
    info.pid = process.pid;
    info.uptimeSeconds = Math.round(process.uptime());
  }

  const lines = Object.entries(info).map(([k, v]) => `${k}: ${v}`);
  return {
    ok: true,
    result: lines.join("\n"),
    data: info,
  };
}

module.exports = { execute };
