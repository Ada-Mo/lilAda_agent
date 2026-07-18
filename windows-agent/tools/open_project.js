"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const TOOL_TIMEOUT_MS = 15000;

// Auto-detect project paths on startup
function detectProjects() {
  const projects = {};

  // Exact path candidates (checked first)
  const exactCandidates = [
    {
      alias: "adaclaude",
      paths: [
        "C:/Users/Ada Mo/Documents/Codex/2026-07-15/node-red-listenai-aiflow-flows0714-json/AdaClaude-Gateway",
        "C:/Users/Ada Mo/Documents/AdaClaude-Gateway",
      ],
    },
    {
      alias: "adamarket",
      paths: [
        "C:/Users/Ada Mo/Documents/AdaMarket-lab",
        "C:/Users/Ada Mo/Documents/Codex/2026-07-15/AdaMarket-lab",
      ],
    },
  ];

  for (const { alias, paths } of exactCandidates) {
    for (const p of paths) {
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
        projects[alias] = p;
        break;
      }
    }
  }

  // Fuzzy scan: search Codex subdirectories for project patterns
  const fuzzyPatterns = [
    { alias: "adamarket", patterns: ["adamarket", "adamarketlab"] },
  ];

  const codexBase = "C:/Users/Ada Mo/Documents/Codex";
  if (fs.existsSync(codexBase)) {
    for (const { alias, patterns } of fuzzyPatterns) {
      if (projects[alias]) continue; // already found

      const entries = fs.readdirSync(codexBase, { withFileTypes: true });
      const matches = [];

      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const nameLower = entry.name.toLowerCase();
        for (const pat of patterns) {
          if (nameLower.includes(pat)) {
            const fullPath = path.join(codexBase, entry.name);
            try {
              const stat = fs.statSync(fullPath);
              matches.push({ path: fullPath, mtime: stat.mtimeMs });
            } catch {}
            break;
          }
        }
      }

      // Also scan one level deeper (e.g., Codex/2026-07-11/AdaMarket-lab)
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        try {
          const subEntries = fs.readdirSync(path.join(codexBase, entry.name), { withFileTypes: true });
          for (const sub of subEntries) {
            if (!sub.isDirectory()) continue;
            const nameLower = sub.name.toLowerCase();
            for (const pat of patterns) {
              if (nameLower.includes(pat)) {
                const fullPath = path.join(codexBase, entry.name, sub.name);
                try {
                  const stat = fs.statSync(fullPath);
                  matches.push({ path: fullPath, mtime: stat.mtimeMs });
                } catch {}
                break;
              }
            }
          }
        } catch {}
      }

      if (matches.length > 0) {
        matches.sort((a, b) => b.mtime - a.mtime);
        projects[alias] = matches[0].path;
      }
    }
  }

  return projects;
}

const PROJECTS = detectProjects();

async function execute(args) {
  const project = String(args.project || "").toLowerCase().trim();
  if (!project) {
    return { ok: false, error: "Project alias is required." };
  }

  const projectPath = PROJECTS[project];
  if (!projectPath) {
    return {
      ok: false,
      error: `Unknown project "${project}". Available: ${Object.keys(PROJECTS).join(", ") || "(none detected)"}`,
    };
  }

  if (!fs.existsSync(projectPath)) {
    return { ok: false, error: `Project path "${projectPath}" no longer exists.` };
  }

  return new Promise((resolve) => {
    // Use spawn with shell:true because "code" is a .cmd wrapper on Windows.
    // Use a single command string to avoid DEP0190 deprecation.
    const child = spawn(`code "${projectPath}"`, {
      shell: true,
      windowsHide: false,
      stdio: "ignore",
    });

    const timeout = setTimeout(() => {
      child.kill();
      resolve({ ok: false, error: `Timed out opening project after ${TOOL_TIMEOUT_MS / 1000}s.` });
    }, TOOL_TIMEOUT_MS);

    child.on("error", (err) => {
      clearTimeout(timeout);
      if (err.code === "ENOENT") {
        resolve({
          ok: false,
          error: "VS Code (code) command not found. Please install VS Code and add it to PATH.",
        });
      } else {
        resolve({ ok: false, error: `Failed to open project: ${err.message}` });
      }
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      resolve({ ok: true, result: `Project "${project}" opened in VS Code: ${projectPath}` });
    });
  });
}

module.exports = { execute, PROJECTS };
