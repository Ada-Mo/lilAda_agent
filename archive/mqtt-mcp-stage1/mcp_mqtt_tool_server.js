import mqtt from "mqtt";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const MQTT_URL = process.env.MQTT_URL || "mqtt://192.168.1.100:1883";
const MQTT_TOPIC = process.env.MQTT_TOPIC || "robot/dog/cmd";
const MQTT_USERNAME = process.env.MQTT_USERNAME || "";
const MQTT_PASSWORD = process.env.MQTT_PASSWORD || "";

const mqttClient = mqtt.connect(MQTT_URL, {
  username: MQTT_USERNAME || undefined,
  password: MQTT_PASSWORD || undefined,
  clientId: `lsplatform-mcp-robot-${Math.random().toString(16).slice(2)}`,
  clean: true,
  reconnectPeriod: 1000,
});

const server = new McpServer({
  name: "robot-dog-mqtt",
  version: "0.1.0",
});

server.registerTool(
  "robot_move",
  {
    title: "Robot Move",
    description: "Publish a robot action JSON command to MQTT. First-stage supported action: forward.",
    inputSchema: {
      action: z.enum(["forward"]).describe("Robot action to execute."),
    },
  },
  async ({ action }) => {
    const payload = JSON.stringify({ action });

    await new Promise((resolve, reject) => {
      mqttClient.publish(MQTT_TOPIC, payload, { qos: 0, retain: false }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

    return {
      content: [
        {
          type: "text",
          text: payload,
        },
      ],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
