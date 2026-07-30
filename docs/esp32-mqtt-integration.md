# ESP32 MQTT Robot Integration Guide

## Overview

The Windows Agent publishes robot commands to MQTT topic `lilada/robot/cmd`. The ESP32 subscribes to this topic, executes the corresponding motor function, then publishes the result to `lilada/robot/status`.

## MQTT Topics

| Direction | Topic | QoS |
|-----------|-------|-----|
| Agent → ESP32 | `lilada/robot/cmd` | 1 |
| ESP32 → Agent | `lilada/robot/status` | 1 |

## Command Format (Agent → ESP32)

```json
{
  "action": "forward",
  "duration_ms": 1000
}
```

### Action values

| action | Description | duration_ms |
|--------|-------------|-------------|
| `forward` | Move forward | 100–5000 |
| `backward` | Move backward | 100–5000 |
| `left` | Turn left | 100–5000 |
| `right` | Turn right | 100–5000 |
| `stop` | Emergency stop | ignored (always 0) |
| `status` | Query status | ignored (always 0) |

## Status Response Format (ESP32 → Agent)

```json
{
  "ok": true,
  "action": "forward",
  "state": "idle"
}
```

- `ok`: `true` if the action completed successfully, `false` if an error occurred.
- `action`: echo of the command action that was executed.
- `state`: `"idle"` when the robot is stopped, `"moving"` while executing a movement. For error responses, include `"error"` instead with a human-readable message.

### Error example

```json
{
  "ok": false,
  "action": "forward",
  "error": "Motor driver overcurrent"
}
```

## Minimum ESP32 Code (Arduino / PlatformIO)

This is the MINIMUM code you need to add to your existing ESP32 firmware. It assumes these motor functions already exist:

- `forward()` — move robot forward
- `backward()` — move robot backward
- `turnLeft()` — turn robot left
- `turnRight()` — turn robot right
- `stopMotor()` — stop all motors

### Step 1: Add required libraries

```cpp
#include <WiFi.h>
#include <PubSubClient.h>
```

### Step 2: WiFi and MQTT configuration

```cpp
// Replace with your WiFi credentials
const char* WIFI_SSID = "your_wifi_ssid";
const char* WIFI_PASSWORD = "your_wifi_password";

// Replace with your MQTT broker address
const char* MQTT_BROKER = "192.168.1.100";  // IP of the MQTT broker
const int MQTT_PORT = 1883;

// Topics (must match Windows Agent .env)
const char* CMD_TOPIC = "lilada/robot/cmd";
const char* STATUS_TOPIC = "lilada/robot/status";

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);
```

### Step 3: MQTT callback (handles incoming commands)

```cpp
void mqttCallback(char* topic, byte* payload, unsigned int length) {
  // Parse JSON
  StaticJsonDocument<200> doc;
  DeserializationError err = deserializeJson(doc, payload, length);
  if (err) {
    publishStatus(false, "", "Invalid JSON");
    return;
  }

  const char* action = doc["action"];
  int durationMs = doc["duration_ms"] | 0;

  if (!action) {
    publishStatus(false, "", "Missing action");
    return;
  }

  // Clamp duration for safety
  if (durationMs > 5000) durationMs = 5000;
  if (durationMs < 100 && strcmp(action, "stop") != 0 && strcmp(action, "status") != 0) {
    durationMs = 500; // default for turns
  }

  // Execute action
  if (strcmp(action, "forward") == 0) {
    forward();
    delay(durationMs);
    stopMotor();

  } else if (strcmp(action, "backward") == 0) {
    backward();
    delay(durationMs);
    stopMotor();

  } else if (strcmp(action, "left") == 0) {
    turnLeft();
    delay(durationMs);
    stopMotor();

  } else if (strcmp(action, "right") == 0) {
    turnRight();
    delay(durationMs);
    stopMotor();

  } else if (strcmp(action, "stop") == 0) {
    stopMotor();

  } else if (strcmp(action, "status") == 0) {
    // Fall through to publish status below
  } else {
    publishStatus(false, action, "Unknown action");
    return;
  }

  // Publish success
  publishStatus(true, action, "idle");
}
```

### Step 4: Status publishing helper

```cpp
void publishStatus(bool ok, const char* action, const char* state) {
  StaticJsonDocument<200> doc;
  doc["ok"] = ok;
  doc["action"] = action;
  if (ok) {
    doc["state"] = state;
  } else {
    doc["error"] = state; // state contains error message
  }

  char buffer[256];
  serializeJson(doc, buffer);
  mqtt.publish(STATUS_TOPIC, buffer);
}
```

### Step 5: Setup and loop

```cpp
void setup() {
  Serial.begin(115200);

  // ... your existing motor driver setup ...

  // Connect WiFi
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
  }

  // Connect MQTT
  mqtt.setServer(MQTT_BROKER, MQTT_PORT);
  mqtt.setCallback(mqttCallback);
}

void loop() {
  // Reconnect MQTT if disconnected
  if (!mqtt.connected()) {
    while (!mqtt.connected()) {
      if (mqtt.connect("lilada_esp32")) {
        mqtt.subscribe(CMD_TOPIC, 1);
      } else {
        delay(2000);
      }
    }
  }
  mqtt.loop();

  // ... your existing loop code (sensors, etc.) ...
}
```

### Important: Non-blocking version (recommended)

The code above uses `delay()` for motor timing, which blocks the MQTT loop. For a production robot, use a non-blocking timer:

```cpp
unsigned long motorStopTime = 0;
bool motorRunning = false;

void mqttCallback(char* topic, byte* payload, unsigned int length) {
  // ... parse JSON ...

  if (strcmp(action, "forward") == 0) {
    stopMotor(); // stop any previous movement
    forward();
    motorRunning = true;
    motorStopTime = millis() + durationMs;

  } else if (strcmp(action, "stop") == 0) {
    stopMotor();
    motorRunning = false;
  }
  // ... etc ...

  publishStatus(true, action, motorRunning ? "moving" : "idle");
}

void loop() {
  if (!mqtt.connected()) { /* reconnect */ }
  mqtt.loop();

  // Non-blocking motor stop
  if (motorRunning && millis() >= motorStopTime) {
    stopMotor();
    motorRunning = false;
  }
}
```

## MQTT Connection Recovery

The ESP32 must handle WiFi and MQTT disconnections gracefully:

1. On WiFi disconnect → auto-reconnect
2. On MQTT disconnect → auto-reconnect + re-subscribe to `lilada/robot/cmd`
3. On MQTT connect → always re-subscribe to `lilada/robot/cmd`

The Windows Agent has its own timeout (duration + 5s buffer). If the ESP32 fails to respond within that window, the Agent returns an error to the user.

## Testing Without ESP32

You can test the MQTT pipeline without physical hardware:

1. Install Mosquitto broker: `mosquitto -v`
2. Use `mosquitto_sub` to simulate the ESP32:
   ```
   mosquitto_sub -t lilada/robot/cmd -h localhost
   ```
3. Use `mosquitto_pub` to simulate ESP32 responses:
   ```
   mosquitto_pub -t lilada/robot/status -h localhost -m '{"ok":true,"action":"forward","state":"idle"}'
   ```

## Security Notes

- MQTT broker should be on a local network, NOT exposed to the internet
- Use MQTT username/password if your broker supports it (configure in Windows Agent .env)
- For production, consider TLS (mqtts://) between the Agent and broker
- The robot topic names are hardcoded in the Agent — the model cannot change them
- duration_ms is clamped to 100–5000ms by both the Windows Agent and ESP32 (defense in depth)
