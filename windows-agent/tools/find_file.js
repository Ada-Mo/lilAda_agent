"use strict";

const fs = require("fs");
const path = require("path");

const ALLOWED_ROOTS = Object.freeze([
  "C:/Users/Ada Mo/Documents",
  "C:/Users/Ada Mo/Desktop",
]);

const TOOL_TIMEOUT_MS = 30000;
const MAX_DEPTH = 5;
const MAX_RESULTS = 20;

async function execute(args) {
  const name = String(args.name || "").toLowerCase().trim();
  if (!name) {
    return { ok: false, error: "Search name is required." };
  }

  const rootArg = args.root ? String(args.root).trim() : null;
  let roots = ALLOWED_ROOTS;

  if (rootArg) {
    const resolved = path.resolve(rootArg).replace(/\\/g, "/");
    let allowed = false;
    for (const r of ALLOWED_ROOTS) {
      if (resolved.toLowerCase().startsWith(r.toLowerCase())) {
        allowed = true;
        break;
      }
    }
    if (!allowed) {
      return {
        ok: false,
        error: `Search root "${resolved}" is not within allowed directories: ${ALLOWED_ROOTS.join(", ")}`,
      };
    }
    roots = [resolved];
  }

  const results = [];
  const startTime = Date.now();

  for (const root of roots) {
    if (results.length >= MAX_RESULTS) break;

    try {
      searchRecursive(root, name, results, 0);
    } catch {
      // Skip inaccessible directories
    }

    if (Date.now() - startTime > TOOL_TIMEOUT_MS) break;
  }

  if (results.length === 0) {
    return {
      ok: true,
      result: `No files or folders matching "${name}" found in ${roots.join(", ")}.`,
      matches: [],
    };
  }

  return {
    ok: true,
    result: `Found ${results.length} match(es) for "${name}":\n${results.map((r) => `  - ${r}`).join("\n")}`,
    matches: results,
  };
}

function searchRecursive(dir, name, results, depth) {
  if (depth > MAX_DEPTH || results.length >= MAX_RESULTS) return;

  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return; // Skip inaccessible directories
  }

  for (const entry of entries) {
    if (results.length >= MAX_RESULTS) return;

    // Skip hidden/system directories for speed
    if (entry.name.startsWith(".")) continue;
    if (entry.name === "node_modules" || entry.name === ".git") continue;

    if (entry.name.toLowerCase().includes(name)) {
      const fullPath = path.join(dir, entry.name).replace(/\\/g, "/");
      results.push(fullPath);
    }

    if (entry.isDirectory()) {
      searchRecursive(path.join(dir, entry.name), name, results, depth + 1);
    }
  }
}

module.exports = { execute, ALLOWED_ROOTS };
