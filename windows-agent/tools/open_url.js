"use strict";

const { execFile } = require("child_process");

const ALLOWED_SCHEMES = Object.freeze(["http:", "https:"]);

const TOOL_TIMEOUT_MS = 10000;

async function execute(args) {
  const rawUrl = String(args.url || "").trim();
  if (!rawUrl) {
    return { ok: false, error: "URL is required." };
  }

  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: `Invalid URL: "${rawUrl}". Must be a valid http:// or https:// URL.` };
  }

  if (!ALLOWED_SCHEMES.includes(parsed.protocol)) {
    return {
      ok: false,
      error: `URL scheme "${parsed.protocol}" is not allowed. Only ${ALLOWED_SCHEMES.join(", ")} are permitted.`,
    };
  }

  return new Promise((resolve) => {
    // Use explorer.exe to open URLs via the default browser
    const child = execFile("explorer.exe", [parsed.href], {
      shell: false,
      windowsHide: false,
      timeout: TOOL_TIMEOUT_MS,
    });

    child.on("error", (err) => {
      resolve({ ok: false, error: `Failed to open URL: ${err.message}` });
    });

    child.on("close", (code) => {
      // explorer.exe returns immediately after launching the browser
      resolve({ ok: true, result: `URL opened in default browser: ${parsed.href}` });
    });
  });
}

module.exports = { execute, ALLOWED_SCHEMES };
