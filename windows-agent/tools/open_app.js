"use strict";

const { spawn } = require("child_process");

const ALLOWED_APPS = Object.freeze([
  "notepad",
  "calculator",
  "vscode",
  "edge",
  "chrome",
  "explorer",
  "terminal",
]);

const APP_MAP = Object.freeze({
  notepad: { command: "notepad.exe", args: [] },
  calculator: { command: "calc.exe", args: [] },
  vscode: { command: "code", args: [] },
  edge: { command: "msedge.exe", args: [] },
  chrome: { command: "chrome.exe", args: [] },
  explorer: { command: "explorer.exe", args: [] },
  terminal: { command: "wt.exe", args: [] },
});

const TOOL_TIMEOUT_MS = 10000;

async function execute(args) {
  const app = String(args.app || "").toLowerCase().trim();
  if (!ALLOWED_APPS.includes(app)) {
    return {
      ok: false,
      error: `App "${app}" is not allowed. Allowed: ${ALLOWED_APPS.join(", ")}`,
    };
  }

  const mapping = APP_MAP[app];
  if (!mapping) {
    return { ok: false, error: `No mapping for app "${app}".` };
  }

  return new Promise((resolve) => {
    // Use spawn with shell:true so .cmd wrappers (code, chrome, msedge) work on Windows.
    // Commands come from a hardcoded allowlist — no user input reaches the shell.
    // Use a single command string to avoid DEP0190 deprecation.
    const cmdStr = [mapping.command, ...mapping.args].join(" ");
    const child = spawn(cmdStr, {
      shell: true,
      windowsHide: false,
      stdio: "ignore",
    });

    const timeout = setTimeout(() => {
      child.kill();
      resolve({ ok: false, error: `Timed out launching ${app} after ${TOOL_TIMEOUT_MS / 1000}s.` });
    }, TOOL_TIMEOUT_MS);

    child.on("error", (err) => {
      clearTimeout(timeout);
      if (err.code === "ENOENT") {
        resolve({
          ok: false,
          error: `Application "${app}" (${mapping.command}) not found on this system. It may not be installed.`,
        });
      } else {
        resolve({ ok: false, error: `Failed to launch ${app}: ${err.message}` });
      }
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      // Many Windows GUI apps exit with non-zero but still launch fine
      resolve({ ok: true, result: `${app} opened successfully` });
    });
  });
}

module.exports = { execute, ALLOWED_APPS };
