"use strict";

const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const ALLOWED_ROOTS = Object.freeze([
  "C:/Users/Ada Mo/Documents",
  "C:/Users/Ada Mo/Desktop",
]);

const FORBIDDEN_PREFIXES = Object.freeze([
  "C:/Windows",
  "C:/Windows/System32",
  "C:/Program Files",
  "C:/Program Files (x86)",
]);

const TOOL_TIMEOUT_MS = 10000;

async function execute(args) {
  const rawPath = String(args.path || "").trim();
  if (!rawPath) {
    return { ok: false, error: "Path is required." };
  }

  // Resolve and normalize
  const resolved = path.resolve(rawPath);
  const normalized = resolved.replace(/\\/g, "/");

  // Check forbidden prefixes
  for (const prefix of FORBIDDEN_PREFIXES) {
    const normalizedPrefix = prefix.replace(/\\/g, "/").toLowerCase();
    if (normalized.toLowerCase().startsWith(normalizedPrefix)) {
      return {
        ok: false,
        error: `Access denied: "${prefix}" and its subdirectories are not accessible for security reasons.`,
      };
    }
  }

  // Check allowed roots
  let allowed = false;
  for (const root of ALLOWED_ROOTS) {
    const normalizedRoot = root.replace(/\\/g, "/").toLowerCase();
    if (normalized.toLowerCase().startsWith(normalizedRoot)) {
      allowed = true;
      break;
    }
  }

  if (!allowed) {
    return {
      ok: false,
      error: `Path "${normalized}" is not within allowed directories: ${ALLOWED_ROOTS.join(", ")}`,
    };
  }

  // Check path exists and is a directory
  try {
    const stat = fs.statSync(resolved);
    if (!stat.isDirectory()) {
      return { ok: false, error: `"${normalized}" is not a directory. Use a folder path.` };
    }
  } catch {
    return { ok: false, error: `Directory "${normalized}" does not exist.` };
  }

  return new Promise((resolve) => {
    const child = execFile("explorer.exe", [resolved], {
      shell: false,
      windowsHide: false,
      timeout: TOOL_TIMEOUT_MS,
    });

    child.on("error", (err) => {
      resolve({ ok: false, error: `Failed to open folder: ${err.message}` });
    });

    child.on("close", () => {
      resolve({ ok: true, result: `Folder opened: ${normalized}` });
    });
  });
}

module.exports = { execute, ALLOWED_ROOTS };
