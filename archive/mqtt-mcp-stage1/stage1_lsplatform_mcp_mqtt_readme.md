# ListenAI AI Agent + MCP + MQTT 第一阶段验证

目标只验证链路：

```text
自然语言“前进”
-> 大模型识别
-> MCP Tool 调用
-> MQTT publish {"action":"forward"}
-> ESP32 subscribe
-> 串口打印 Forward
```

本阶段不要接入视觉、步态、舵机、复杂运动学。

## 1. 架构判断

当前流程应该进入“AI Agent / 智能体 / 支持工具调用”的应用类型，而不是普通聊天应用。

必须具备：

- 大模型节点可以调用工具。
- 应用里可以添加 MCP Tools 节点，或可以把自定义工具注册为 MCP Tool。
- 工具执行后能触发 MQTT publish，或工具本身直接发布 MQTT。

不建议把第一阶段做成“HTTP In -> MQTT Out”主链路，因为用户的入口是自然语言，不是外部 HTTP 请求。HTTP In 只适合作为调试入口或当 LSPlatform 只能通过 HTTP 接入自定义工具时使用。

## 2. 推荐 LSPlatform 流程

推荐流程：

```text
用户输入/语音识别文本
-> LLM / Agent 节点
-> MCP Tools 节点
-> robot_move 工具
-> MQTT Out
-> ESP32
```

如果平台内置 MQTT Out 节点：

1. 新建支持工具调用的 Agent 应用。
2. 添加 MCP Tools 或自定义 Tool。
3. Tool 名称：`robot_move`。
4. Tool 入参 schema：

```json
{
  "type": "object",
  "properties": {
    "action": {
      "type": "string",
      "enum": ["forward"],
      "description": "机器人动作，第一阶段只允许 forward"
    }
  },
  "required": ["action"]
}
```

5. 工具描述：

```text
当用户要求机器人前进时调用。只发送 {"action":"forward"} 到 MQTT，不要生成其他动作。
```

6. MQTT Out 配置：

```text
Broker: 你的 MQTT broker 地址
Port: 1883
Topic: robot/dog/cmd
QoS: 0
Retain: false
Payload: {"action":"forward"}
Content-Type: application/json
```

7. Agent 系统提示词：

```text
你是机器人控制智能体。用户说“前进”“往前走”“向前”时，必须调用 robot_move 工具，参数为 {"action":"forward"}。不要输出解释文本。第一阶段只支持 forward，其他动作回复“暂不支持”。
```

## 3. 如果平台要求自定义 MCP Server

使用本目录的 `mcp_mqtt_tool_server.js`。

运行方式：

```bash
npm install
MQTT_URL=mqtt://192.168.1.100:1883 MQTT_TOPIC=robot/dog/cmd npm run start:mcp
```

Windows PowerShell：

```powershell
$env:MQTT_URL="mqtt://192.168.1.100:1883"
$env:MQTT_TOPIC="robot/dog/cmd"
npm run start:mcp
```

在 LSPlatform 的 MCP Server 配置里注册这个 stdio MCP server，并把工具 `robot_move` 暴露给 Agent。

调用结果应该返回：

```json
{"action":"forward"}
```

并发布到 MQTT topic：

```text
robot/dog/cmd
```

## 4. ESP32 烧录

使用 `esp32_forward_mqtt.ino`。

需要 Arduino 库：

- PubSubClient
- ArduinoJson

修改：

```cpp
const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* MQTT_HOST = "192.168.1.100";
const char* MQTT_TOPIC_CMD = "robot/dog/cmd";
```

串口波特率：

```text
115200
```

## 5. 独立 MQTT 验证

在没有 LSPlatform 的情况下，先用 MQTT 客户端直接发布：

```bash
mosquitto_pub -h 192.168.1.100 -t robot/dog/cmd -m "{\"action\":\"forward\"}"
```

ESP32 串口应看到：

```text
action: forward
Forward
```

如果这一步不通，问题在 MQTT broker、网络、topic、ESP32 代码或 Wi-Fi，不要先排查 MCP。

## 6. 第一阶段验收

用户说：

```text
前进
```

平台工具调用参数：

```json
{
  "action": "forward"
}
```

MQTT payload：

```json
{
  "action": "forward"
}
```

ESP32 串口：

```text
Forward
```

达到以上结果后，第一阶段链路成立。

## 7. 常见错误

- 应用类型选成普通聊天：模型只会回复文字，不会调用 MCP Tool。
- 没有添加 MCP Tools 节点：Agent 没有可调用工具。
- Tool schema 太宽：模型可能输出中文动作名，第一阶段必须限制 enum 为 `forward`。
- MQTT topic 不一致：平台发布和 ESP32 订阅必须完全一致。
- MQTT retain 打开：ESP32 重连后可能收到旧命令，第一阶段建议关闭。
- ESP32 和 MQTT broker 不在同一网络：先用 PC MQTT 客户端确认 broker 可访问。
- JSON 不是对象：ESP32 代码期待 `{"action":"forward"}`，不是字符串 `forward`。
