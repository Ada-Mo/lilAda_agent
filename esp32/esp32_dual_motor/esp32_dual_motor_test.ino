#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_task_wdt.h>

#include "MotionController.h"
#include "MotorDriver.h"

const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";

const char* MQTT_BROKER = "adamo-lab.xyz";
const uint16_t MQTT_PORT = 8883;
const char* MQTT_USERNAME = "YOUR_MQTT_USERNAME";
const char* MQTT_PASSWORD = "YOUR_MQTT_PASSWORD";
const char* MQTT_CLIENT_ID = "lilada_esp32";

const char* TOPIC_CMD = "lilada/robot/cmd";
const char* TOPIC_STATUS = "lilada/robot/status";

constexpr unsigned long DURATION_MIN_MS = 100;
constexpr unsigned long DURATION_MAX_MS = 5000;
constexpr unsigned long WIFI_RETRY_INTERVAL_MS = 10000;
constexpr unsigned long MQTT_RETRY_INTERVAL_MS = 3000;
constexpr unsigned long STATUS_INTERVAL_MS = 10000;
constexpr unsigned long WATCHDOG_TIMEOUT_SECONDS = 15;
constexpr int DEFAULT_MOVE_SPEED = 180;
constexpr int SPEED_MIN = 1;
constexpr int SPEED_MAX = 255;

WiFiClientSecure wifiClient;
PubSubClient mqtt(wifiClient);

unsigned long lastWiFiAttemptMs = 0;
unsigned long lastMqttAttemptMs = 0;
unsigned long lastStatusMs = 0;

bool wifiWasConnected = false;
bool mqttWasConnected = false;
const char* lastStopReason = "boot";

void beginWiFi();
void maintainConnections(unsigned long now);
void tryConnectMQTT(unsigned long now);
void handleMqttCommand(char* topic, byte* payload, unsigned int length);
void executeAction(const char* action, unsigned long durationMs);
void enterSafeStop(const char* reason);
void publishStatus(
  bool ok,
  const char* action,
  const char* stateOrError,
  bool retained = false
);
void publishProgress(const char* status, const char* action);
const char* actionForState(RobotState state);
bool deadlineReached(unsigned long now, unsigned long deadline);
bool robotIsMoving();
const char* motorStateName();

void setup() {
  Serial.begin(115200);
  delay(500);

  MotorDriver::begin();
  MotionController::begin();
  MotionController::setState(STOP);
  enterSafeStop("boot");
  Serial.println("[ROBOT] Motors initialized and stopped.");

  esp_task_wdt_init(WATCHDOG_TIMEOUT_SECONDS, true);
  esp_task_wdt_add(NULL);

  wifiClient.setInsecure();
  mqtt.setServer(MQTT_BROKER, MQTT_PORT);
  mqtt.setCallback(handleMqttCommand);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(15);
  mqtt.setSocketTimeout(3);

  beginWiFi();
  Serial.println("[ROBOT] Ready in safe STOP state.");
}

void loop() {
  const unsigned long now = millis();
  esp_task_wdt_reset();

  maintainConnections(now);

  if (mqtt.connected()) {
    MotionController::update();

    RobotState finishedState;
    if (MotionController::consumeFinished(&finishedState)) {
      lastStopReason = "duration_reached";
      const char* action = actionForState(finishedState);
      Serial.print("[MOTION] Finished: ");
      Serial.println(action);
      publishStatus(true, action, "finished", true);
    }

    if (now - lastStatusMs >= STATUS_INTERVAL_MS) {
      lastStatusMs = now;
      publishStatus(true, "heartbeat", motorStateName(), true);
    }
  } else {
    MotionController::stopRobot();
  }

  delay(5);
}

void beginWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  lastWiFiAttemptMs = millis();
  Serial.print("[WiFi] Connection started: ");
  Serial.println(WIFI_SSID);
}

void maintainConnections(unsigned long now) {
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;

  if (!wifiConnected) {
    if (wifiWasConnected) {
      Serial.println("[SAFETY] WiFi disconnected.");
    }
    wifiWasConnected = false;

    if (mqtt.connected()) {
      mqtt.disconnect();
    }
    if (robotIsMoving()) {
      enterSafeStop("wifi_disconnected");
    }
    mqttWasConnected = false;

    if (now - lastWiFiAttemptMs >= WIFI_RETRY_INTERVAL_MS) {
      beginWiFi();
    }
    return;
  }

  if (!wifiWasConnected) {
    Serial.print("[WiFi] Connected. IP: ");
    Serial.println(WiFi.localIP());
  }
  wifiWasConnected = true;

  if (!mqtt.connected()) {
    if (mqttWasConnected || robotIsMoving()) {
      enterSafeStop("mqtt_disconnected");
      Serial.println("[SAFETY] MQTT disconnected; motors stopped.");
    }
    mqttWasConnected = false;

    if (now - lastMqttAttemptMs >= MQTT_RETRY_INTERVAL_MS) {
      tryConnectMQTT(now);
    }
    return;
  }

  mqttWasConnected = true;
  mqtt.loop();

  if (!mqtt.connected()) {
    enterSafeStop("mqtt_disconnected");
    mqttWasConnected = false;
    Serial.println("[SAFETY] MQTT keepalive failed; motors stopped.");
  }
}

void tryConnectMQTT(unsigned long now) {
  static const char OFFLINE_STATUS[] =
    "{\"ok\":false,\"online\":false,\"motor\":\"idle\","
    "\"wifi\":\"unknown\",\"mqtt\":\"disconnected\"}";

  lastMqttAttemptMs = now;
  Serial.print("[MQTT] Connecting to ");
  Serial.print(MQTT_BROKER);
  Serial.print("...");

  const bool connected = mqtt.connect(
    MQTT_CLIENT_ID,
    MQTT_USERNAME,
    MQTT_PASSWORD,
    TOPIC_STATUS,
    1,
    true,
    OFFLINE_STATUS
  );

  if (!connected) {
    Serial.print(" failed (rc=");
    Serial.print(mqtt.state());
    Serial.println(").");
    return;
  }

  Serial.println(" connected");
  mqttWasConnected = true;
  mqtt.subscribe(TOPIC_CMD, 1);
  Serial.print("[MQTT] Subscribed: ");
  Serial.println(TOPIC_CMD);
  publishStatus(true, "connected", "idle", true);
}

void handleMqttCommand(char* topic, byte* payload, unsigned int length) {
  Serial.print("[MQTT] RX topic=");
  Serial.print(topic);
  Serial.print(" len=");
  Serial.println(length);

  if (strcmp(topic, TOPIC_CMD) != 0) {
    return;
  }

  StaticJsonDocument<256> doc;
  const DeserializationError error = deserializeJson(doc, payload, length);
  if (error) {
    enterSafeStop("invalid_json");
    Serial.print("[MQTT] JSON parse error: ");
    Serial.println(error.c_str());
    publishStatus(false, "", "Invalid JSON", true);
    return;
  }

  const char* action = doc["action"] | "";
  if (strlen(action) == 0) {
    enterSafeStop("missing_action");
    publishStatus(false, "", "Missing action field", true);
    return;
  }

  const unsigned long durationMs = doc["duration_ms"] | 0UL;
  const int speed = doc["speed"] | DEFAULT_MOVE_SPEED;

  Serial.print("[MQTT] action=");
  Serial.print(action);
  Serial.print(" duration_ms=");
  Serial.print(durationMs);
  Serial.print(" speed=");
  Serial.println(speed);

  if (strcmp(action, "stop") != 0 && strcmp(action, "status") != 0) {
    if (speed < SPEED_MIN || speed > SPEED_MAX) {
      enterSafeStop("invalid_speed");
      publishStatus(false, action, "Invalid speed", true);
      return;
    }
  }

  executeAction(action, durationMs, speed);
}

void executeAction(const char* action, unsigned long durationMs, int speed) {
  if (strcmp(action, "stop") == 0) {
    enterSafeStop("command");
    publishStatus(true, "stop", "finished", true);
    return;
  }

  if (strcmp(action, "status") == 0) {
    publishStatus(true, "status", motorStateName(), true);
    return;
  }

  if (durationMs < DURATION_MIN_MS) {
    durationMs = DURATION_MIN_MS;
  }

  if (durationMs > DURATION_MAX_MS) {
    enterSafeStop("duration_too_long");
    publishStatus(false, action, "Duration too long", true);
    return;
  }

  bool started = false;
  publishProgress("accepted", action);

  if (strcmp(action, "forward") == 0) {
    started = MotionController::moveForward(speed, durationMs);
  } else if (strcmp(action, "backward") == 0) {
    started = MotionController::moveBackward(speed, durationMs);
  } else if (strcmp(action, "left") == 0) {
    started = MotionController::rotateLeft(speed, durationMs);
  } else if (strcmp(action, "right") == 0) {
    started = MotionController::rotateRight(speed, durationMs);
  } else {
    enterSafeStop("unknown_action");
    publishStatus(false, action, "Unknown action", true);
    return;
  }

  if (!started) {
    enterSafeStop("motion_start_failed");
    publishStatus(false, action, "Motion start failed", true);
    return;
  }

  lastStopReason = "none";
  publishProgress("running", action);
}

void enterSafeStop(const char* reason) {
  MotionController::stopRobot();
  MotionController::stop();
  lastStopReason = reason;
}

void publishProgress(const char* status, const char* action) {
  if (!mqtt.connected()) {
    return;
  }

  StaticJsonDocument<256> doc;
  doc["status"] = status;
  doc["action"] = action;
  doc["state"] = motorStateName();
  doc["online"] = true;

  char buffer[256];
  serializeJson(doc, buffer, sizeof(buffer));
  mqtt.publish(TOPIC_STATUS, buffer, true);
  Serial.print("[MQTT] TX progress: ");
  Serial.println(buffer);
}

const char* actionForState(RobotState state) {
  switch (state) {
    case FORWARD:
      return "forward";
    case BACKWARD:
      return "backward";
    case LEFT:
      return "left";
    case RIGHT:
      return "right";
    default:
      return "stop";
  }
}

void publishStatus(
  bool ok,
  const char* action,
  const char* stateOrError,
  bool retained
) {
  if (!mqtt.connected()) {
    return;
  }

  StaticJsonDocument<384> doc;
  doc["ok"] = ok;
  doc["action"] = action;
  if (ok) {
    doc["state"] = stateOrError;
  } else {
    doc["error"] = stateOrError;
    doc["state"] = motorStateName();
  }

  doc["online"] = true;
  doc["battery"] = nullptr;
  doc["motor"] = motorStateName();
  doc["wifi"] = WiFi.status() == WL_CONNECTED ? "connected" : "disconnected";
  doc["mqtt"] = "connected";
  doc["uptime_ms"] = millis();
  doc["rssi_dbm"] = WiFi.RSSI();
  doc["stop_reason"] = lastStopReason;

  char buffer[384];
  serializeJson(doc, buffer, sizeof(buffer));
  const bool published = mqtt.publish(TOPIC_STATUS, buffer, retained);

  Serial.print(published ? "[MQTT] TX: " : "[MQTT] TX failed: ");
  Serial.println(buffer);
}

bool deadlineReached(unsigned long now, unsigned long deadline) {
  return static_cast<long>(now - deadline) >= 0;
}

bool robotIsMoving() {
  return MotionController::getState() != STOP;
}

const char* motorStateName() {
  switch (MotionController::getState()) {
    case FORWARD:
      return "forward";
    case BACKWARD:
      return "backward";
    case LEFT:
      return "left";
    case RIGHT:
      return "right";
    case IDLE_EXPLORE:
      return "idle_explore";
    case STOP:
    default:
      return "idle";
  }
}
