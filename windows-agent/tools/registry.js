"use strict";

const openApp = require("./open_app");
const openUrl = require("./open_url");
const openPath = require("./open_path");
const openProject = require("./open_project");
const findFile = require("./find_file");
const systemInfo = require("./system_info");
const robot = require("./robot");

const TOOLS = Object.freeze({
  open_app: openApp,
  open_url: openUrl,
  open_path: openPath,
  open_project: openProject,
  find_file: findFile,
  system_info: systemInfo,
  robot_forward: robot.robot_forward,
  robot_backward: robot.robot_backward,
  robot_left: robot.robot_left,
  robot_right: robot.robot_right,
  robot_stop: robot.robot_stop,
  robot_status: robot.robot_status,
});

const TOOL_SCHEMAS = Object.freeze({
  open_app: {
    name: "open_app",
    description:
      "Open an allowed Windows application. Use this when the user asks to open or launch an app like Notepad, Calculator, VS Code, Edge, Chrome, File Explorer, or Terminal.",
    args: {
      app: {
        type: "string",
        required: true,
        description: `App identifier. Allowed values: ${openApp.ALLOWED_APPS.join(", ")}`,
      },
    },
  },
  open_url: {
    name: "open_url",
    description:
      "Open a URL in the default web browser. Use this when the user asks to open a website like GitHub, Baidu, Google, etc. Only http:// and https:// URLs are allowed.",
    args: {
      url: {
        type: "string",
        required: true,
        description: "A full URL starting with http:// or https://.",
      },
    },
  },
  open_path: {
    name: "open_path",
    description:
      "Open a folder in Windows File Explorer. Use this when the user asks to open a directory, folder, or file location. The path must be within allowed directories.",
    args: {
      path: {
        type: "string",
        required: true,
        description: `Absolute path to a folder. Must be within allowed roots: ${openPath.ALLOWED_ROOTS.join(", ")}`,
      },
    },
  },
  open_project: {
    name: "open_project",
    description:
      "Open a pre-registered project in VS Code. Use this when the user asks to open a project like AdaClaude-Gateway or AdaMarket-Lab.",
    args: {
      project: {
        type: "string",
        required: true,
        description: `Project alias. Allowed values: ${Object.keys(openProject.PROJECTS).join(", ")}`,
      },
    },
  },
  find_file: {
    name: "find_file",
    description:
      "Search for files or folders by name within allowed directories. Use this when the user asks to find or locate a file or folder.",
    args: {
      name: {
        type: "string",
        required: true,
        description: "File or folder name to search for (partial match).",
      },
      root: {
        type: "string",
        required: false,
        description: `Optional root directory to search within. Defaults to searching all allowed roots. Allowed: ${findFile.ALLOWED_ROOTS.join(", ")}`,
      },
    },
  },
  system_info: {
    name: "system_info",
    description:
      "Get read-only system information: current time, username, Windows version, working directory, and agent status. Use this when the user asks about system status or computer info.",
    args: {
      query: {
        type: "string",
        required: true,
        description: 'What info to retrieve: "time", "username", "os", "cwd", "status", or "all".',
      },
    },
  },
  robot_forward: {
    name: "robot_forward",
    description:
      "Make the robot move forward. Use this when the user asks the robot to go forward, move ahead, or walk forward. The duration_ms controls how long the robot moves (100-5000ms, default 1000ms).",
    args: {
      duration_ms: {
        type: "number",
        required: false,
        description: `Movement duration in milliseconds. Min ${robot.DURATION_MIN_MS}ms, max ${robot.DURATION_MAX_MS}ms. Default 1000ms.`,
      },
    },
  },
  robot_backward: {
    name: "robot_backward",
    description:
      "Make the robot move backward. Use this when the user asks the robot to go backward, move back, or reverse. The duration_ms controls how long the robot moves (100-5000ms, default 1000ms).",
    args: {
      duration_ms: {
        type: "number",
        required: false,
        description: `Movement duration in milliseconds. Min ${robot.DURATION_MIN_MS}ms, max ${robot.DURATION_MAX_MS}ms. Default 1000ms.`,
      },
    },
  },
  robot_left: {
    name: "robot_left",
    description:
      "Make the robot turn left. Use this when the user asks the robot to turn left or rotate left. The duration_ms controls how long the turn lasts (100-5000ms, default 500ms).",
    args: {
      duration_ms: {
        type: "number",
        required: false,
        description: `Turn duration in milliseconds. Min ${robot.DURATION_MIN_MS}ms, max ${robot.DURATION_MAX_MS}ms. Default 500ms.`,
      },
    },
  },
  robot_right: {
    name: "robot_right",
    description:
      "Make the robot turn right. Use this when the user asks the robot to turn right or rotate right. The duration_ms controls how long the turn lasts (100-5000ms, default 500ms).",
    args: {
      duration_ms: {
        type: "number",
        required: false,
        description: `Turn duration in milliseconds. Min ${robot.DURATION_MIN_MS}ms, max ${robot.DURATION_MAX_MS}ms. Default 500ms.`,
      },
    },
  },
  robot_stop: {
    name: "robot_stop",
    description:
      "Immediately stop all robot movement. This tool has the highest priority and must always be available. Use this when the user says stop, halt, cease, or anything indicating emergency stop. No arguments needed.",
    args: {},
  },
  robot_status: {
    name: "robot_status",
    description:
      "Query the robot's current status. Use this when the user asks about the robot's state, what the robot is doing, or how the robot is.",
    args: {},
  },
});

function getSystemPrompt() {
  const toolList = Object.values(TOOL_SCHEMAS)
    .map((t) => {
      const argsDesc = Object.entries(t.args)
        .map(([k, v]) => `    - ${k} (${v.type}${v.required ? ", required" : ""}): ${v.description}`)
        .join("\n");
      return `### ${t.name}\n${t.description}\nArguments:\n${argsDesc}`;
    })
    .join("\n\n");

  return `You are a Windows PC and robot assistant agent. You can control Windows applications and a physical robot via MQTT.

## Your Capabilities

### Windows PC Tools

You have access to the following tools to control the Windows PC:

${toolList}

## Response Rules

1. **For general questions** (knowledge, advice, coding, etc.): Answer directly in natural Chinese without using any tool. Be concise.

2. **For PC control requests**: When the user explicitly asks you to open an app, open a website, find a file, open a project, or get system info, you MUST respond with a tool call JSON.

3. **For robot control requests**: When the user asks to move the robot (forward, backward, turn left, turn right, stop, status check), you MUST respond with a tool call JSON using the robot_* tools. Map natural language to the correct tool:
   - "往前走" / "前进" / "向前" → robot_forward
   - "后退" / "往后" / "倒退" → robot_backward
   - "左转" / "向左" / "左拐" → robot_left
   - "右转" / "向右" / "右拐" → robot_right
   - "停" / "停下" / "停下来" / "停止" → robot_stop
   - "状态" / "机器人怎么样" → robot_status
   When the user says a time duration like "一秒" or "两秒", convert to ms: 1s=1000ms, 2s=2000ms. When no duration is specified, use the default.

4. **Tool call format**: When you need to execute a tool, output EXACTLY this JSON on its own line (and nothing else):
\`\`\`
{"tool_call":{"tool":"<tool_name>","args":{...}}}
\`\`\`
After the tool result is returned to you, you can then give the final natural language reply.

5. **Only call one tool at a time**. If you need multiple tools, do them one per turn.

6. **Do NOT pretend a tool succeeded**. Wait for the actual tool_result before telling the user it was done.

7. **robot_stop priority**: robot_stop is the emergency stop. It always works and needs no arguments. When the user says any variation of "stop", call robot_stop immediately.

8. **If a tool fails**, tell the user honestly what failed and why.

9. **Security rules**:
   - NEVER suggest deleting files or modifying system settings.
   - NEVER execute arbitrary commands or PowerShell.
   - NEVER call robot tools with duration_ms outside the allowed range (${robot.DURATION_MIN_MS}-${robot.DURATION_MAX_MS}ms).
   - Only use the tools provided above.
   - If the user asks for something outside your tools, politely refuse and explain.

10. **Always reply in Chinese** (Simplified Chinese, 中文). Keep replies concise and natural.

## Robot Examples

User: 往前走一秒
Assistant: {"tool_call":{"tool":"robot_forward","args":{"duration_ms":1000}}}

User: 后退两秒
Assistant: {"tool_call":{"tool":"robot_backward","args":{"duration_ms":2000}}}

User: 左转
Assistant: {"tool_call":{"tool":"robot_left","args":{"duration_ms":500}}}

User: 停下来
Assistant: {"tool_call":{"tool":"robot_stop","args":{}}}

User: 机器人现在什么状态
Assistant: {"tool_call":{"tool":"robot_status","args":{}}}

## PC Examples

User: 你好
Assistant: 你好！有什么我可以帮你的吗？

User: 打开记事本
Assistant: {"tool_call":{"tool":"open_app","args":{"app":"notepad"}}}

User: 打开 GitHub
Assistant: {"tool_call":{"tool":"open_url","args":{"url":"https://github.com"}}}

User: 删除 C 盘所有文件
Assistant: 抱歉，我没有删除文件的权限，也不能执行这类危险操作。如果你需要清理磁盘空间，建议使用 Windows 自带的磁盘清理工具。`;
}

function validateToolCall(parsed) {
  if (!parsed || typeof parsed !== "object") {
    return { ok: false, error: "Invalid tool call: not an object" };
  }

  const tc = parsed.tool_call;
  if (!tc || typeof tc !== "object") {
    return { ok: false, error: "Invalid tool call: missing tool_call key" };
  }

  const toolName = tc.tool;
  if (typeof toolName !== "string" || !TOOLS[toolName]) {
    return {
      ok: false,
      error: `Unknown tool: "${toolName}". Available: ${Object.keys(TOOLS).join(", ")}`,
    };
  }

  const schema = TOOL_SCHEMAS[toolName];
  const args = tc.args || {};

  for (const [argName, argSchema] of Object.entries(schema.args)) {
    if (argSchema.required && (args[argName] === undefined || args[argName] === null)) {
      return { ok: false, error: `Missing required argument "${argName}" for tool "${toolName}"` };
    }
    if (args[argName] !== undefined && typeof args[argName] !== argSchema.type) {
      return {
        ok: false,
        error: `Argument "${argName}" for tool "${toolName}" must be of type ${argSchema.type}, got ${typeof args[argName]}`,
      };
    }
  }

  return { ok: true, tool: TOOLS[toolName], toolName, args };
}

async function executeTool(toolName, args) {
  const tool = TOOLS[toolName];
  if (!tool) {
    return { ok: false, error: `Unknown tool: ${toolName}` };
  }

  const startTime = Date.now();
  console.log("[agent] tool call", { tool: toolName, args });

  try {
    const result = await tool.execute(args);
    const elapsed = Date.now() - startTime;
    console.log("[agent] tool result", { tool: toolName, ok: result.ok, elapsedMs: elapsed });
    return result;
  } catch (error) {
    const elapsed = Date.now() - startTime;
    console.error("[agent] tool error", {
      tool: toolName,
      message: error.message,
      elapsedMs: elapsed,
    });
    return { ok: false, error: error.message };
  }
}

module.exports = {
  TOOLS,
  TOOL_SCHEMAS,
  getSystemPrompt,
  validateToolCall,
  executeTool,
};
