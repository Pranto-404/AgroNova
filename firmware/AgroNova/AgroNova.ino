// =====================================================================
//  AgroNova main controller firmware (ESP32)
//
//  The robot always makes its own hotspot "agromonitor" (password 12345678):
//    * Join it from a phone and open http://192.168.4.1 -> full control, no internet.
//  Give it an internet Wi-Fi once (router or phone hotspot) on that page and it
//  also links itself to the website:
//    * Same Wi-Fi:  http://agronova.local
//    * Anywhere:    the AgroNova website's Mission Control, over MQTT
//
//  Board:   ESP32 Dev Module (Arduino core 3.x, "esp32" by Espressif)
//  Partition scheme: "Default 4MB with spiffs" (or any with >= 1.2 MB app)
//
//  Libraries (Arduino IDE > Tools > Manage Libraries):
//    WiFiManager            by tzapu            (2.0.17 or newer)
//    PubSubClient           by Nick O'Leary     (2.8)
//    ArduinoJson            by Benoit Blanchon  (7.x)
//    WebSockets             by Markus Sattler   (2.6.x)
//    ESP32Servo             by Kevin Harrington (3.x)    - only if ARM_USE_PCA9685 is false
//    Adafruit PWM Servo Driver Library                    - only if ARM_USE_PCA9685 is true
//    DHT sensor library     by Adafruit  (+ Adafruit Unified Sensor)
//    LiquidCrystal I2C      by Frank de Brabander
//
//  All pins and options live in config.h.
// =====================================================================
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <Wire.h>
#include <time.h>
#include <WiFiManager.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <WebSocketsServer.h>
#include <mbedtls/md.h>
#include "config.h"
#include "web_ui.h"

#if ARM_USE_PCA9685
#include <Adafruit_PWMServoDriver.h>
Adafruit_PWMServoDriver pca(PCA9685_ADDR);
#else
#include <ESP32Servo.h>
Servo servos[5];
#endif
#if DHT_ENABLED
#include <DHT.h>
DHT dht(DHT_PIN, DHT_TYPE);
#endif
#if LCD_ENABLED
#include <LiquidCrystal_I2C.h>
LiquidCrystal_I2C lcd(LCD_ADDR, 16, 2);
#endif

// ---------------------------------------------------------------------
//  Settings kept in flash
// ---------------------------------------------------------------------
Preferences prefs;
String robotId, robotKey;
String mqttHost = DEFAULT_MQTT_HOST, mqttUser, mqttPass;
uint16_t mqttPort = DEFAULT_MQTT_PORT;
String camLocal, camPublic;
String dashboardUrl = DEFAULT_DASHBOARD_URL;

String randomHex(size_t bytes) {
  String out;
  for (size_t i = 0; i < bytes; i++) {
    char part[3];
    snprintf(part, sizeof part, "%02x", (unsigned)(esp_random() & 0xff));
    out += part;
  }
  return out;
}

void loadSettings() {
  prefs.begin("agronova", false);
  robotId = prefs.getString("id", "");
  robotKey = prefs.getString("key", "");
  if (robotId.length() < 6 || robotKey.length() != 32) {
    robotId = "an" + randomHex(3);   // e.g. an7f3a9c
    robotKey = randomHex(16);         // 32 hex characters
    prefs.putString("id", robotId);
    prefs.putString("key", robotKey);
  }
  mqttHost = prefs.getString("mqttHost", DEFAULT_MQTT_HOST);
  mqttPort = prefs.getUShort("mqttPort", DEFAULT_MQTT_PORT);
  mqttUser = prefs.getString("mqttUser", "");
  mqttPass = prefs.getString("mqttPass", "");
  camLocal = prefs.getString("camLocal", "");
  camPublic = prefs.getString("camPublic", "");
  dashboardUrl = prefs.getString("dashUrl", DEFAULT_DASHBOARD_URL);
}

// ---------------------------------------------------------------------
//  Live state
// ---------------------------------------------------------------------
struct Sensors {
  float soilMoisture = NAN, soilTemp = NAN, soilPH = NAN, soilEC = NAN;
  float n = NAN, p = NAN, k = NAN;
  float airTemp = NAN, humidity = NAN, distance = NAN, battery = NAN;
} sensors;

struct Actuators {
  float l = 0, r = 0;
  bool auger = false, pump = false, brush = false, estop = false;
  int seedCount = 0;
  int arm[4] = {90, 120, 150, 40};    // base, shoulder, elbow, grip
  bool autoIrrigate = false;
  int threshold = 35;
} act;

const char* ARM_NAMES[4] = {"base", "shoulder", "elbow", "grip"};
const int ARM_CH[4] = {SERVO_BASE_CH, SERVO_SHOULDER_CH, SERVO_ELBOW_CH, SERVO_GRIP_CH};
const int POSES[4][4] = {{90, 120, 150, 40}, {90, 60, 90, 40}, {90, 45, 70, 110}, {160, 80, 110, 40}};
const char* POSE_NAMES[4] = {"home", "reach", "pick", "drop"};

unsigned long driveUntil = 0, pumpUntil = 0, autoNextCheck = 0, seedCloseAt = 0;
uint64_t lastSeq = 0;

// ---------------------------------------------------------------------
//  Outputs
// ---------------------------------------------------------------------
void relay(int pin, bool on) {
  if (pin < 0) return;
  digitalWrite(pin, (on ^ RELAY_ACTIVE_LOW) ? HIGH : LOW);
}

void writeServo(int channel, int degrees) {
  degrees = constrain(degrees, 0, 180);
#if ARM_USE_PCA9685
  int us = map(degrees, 0, 180, SERVO_MIN_US, SERVO_MAX_US);
  pca.writeMicroseconds(channel, us);
#else
  for (int i = 0; i < 4; i++) if (ARM_CH[i] == channel) servos[i].write(degrees);
  if (channel == SERVO_SEED_CH) servos[4].write(degrees);
#endif
}

void wheel(int in1, int in2, int pwmPin, float speed, bool invert) {
  if (invert) speed = -speed;
  int duty = speed == 0 ? 0 : map((int)(fabsf(speed) * 100), 0, 100, WHEEL_MIN_DUTY, 255);
  digitalWrite(in1, speed > 0 ? HIGH : LOW);
  digitalWrite(in2, speed < 0 ? HIGH : LOW);
  if (pwmPin >= 0) ledcWrite(pwmPin, duty);
}

void applyWheels() {
  wheel(WHEEL_L_IN1, WHEEL_L_IN2, WHEEL_L_PWM, act.l, WHEEL_L_INVERT);
  wheel(WHEEL_R_IN1, WHEEL_R_IN2, WHEEL_R_PWM, act.r, WHEEL_R_INVERT);
}

// ---------- Drill stepper (non-blocking) ----------
enum DrillMode { DRILL_IDLE, DRILL_DOWN, DRILL_UP };
DrillMode drillMode = DRILL_IDLE;
long drillPos = 0;        // 0 = top, DRILL_STEPS_FULL = full depth
long drillTarget = 0;
unsigned long lastStepUs = 0;

void drillGo(DrillMode mode) {
  drillMode = mode;
  drillTarget = mode == DRILL_DOWN ? DRILL_STEPS_FULL : 0;
  if (DRILL_EN_PIN >= 0) digitalWrite(DRILL_EN_PIN, mode == DRILL_IDLE ? HIGH : LOW);  // EN is active LOW
  digitalWrite(DRILL_DIR_PIN, mode == DRILL_DOWN ? DRILL_DOWN_DIR : !DRILL_DOWN_DIR);
}

void drillTick() {
  if (drillMode == DRILL_IDLE) return;
  bool topHit = DRILL_TOP_SWITCH >= 0 && drillMode == DRILL_UP && digitalRead(DRILL_TOP_SWITCH) == LOW;
  if (topHit) drillPos = 0;
  bool runaway = drillPos < -DRILL_STEPS_FULL / 4;   // switch missing or broken: give up
  if (topHit || runaway || (drillMode == DRILL_DOWN && drillPos >= drillTarget) || (drillMode == DRILL_UP && drillPos <= 0 && DRILL_TOP_SWITCH < 0)) {
    drillGo(DRILL_IDLE);
    return;
  }
  unsigned long now = micros();
  if (now - lastStepUs < DRILL_STEP_US) return;
  lastStepUs = now;
  digitalWrite(DRILL_STEP_PIN, HIGH);
  delayMicroseconds(3);
  digitalWrite(DRILL_STEP_PIN, LOW);
  drillPos += drillMode == DRILL_DOWN ? 1 : -1;
}

// ---------- Seeder ----------
int seedsQueued = 0;
void seedTick() {
  static unsigned long nextDose = 0;
  unsigned long now = millis();
  if (seedCloseAt) {
    if (now < seedCloseAt) return;
    writeServo(SERVO_SEED_CH, SEED_CLOSED_DEG);   // close the gate: one dose done
    seedCloseAt = 0;
    act.seedCount++;
    if (seedsQueued > 0) seedsQueued--;
    nextDose = now + SEED_OPEN_MS + 150;
    return;
  }
  if (seedsQueued > 0 && now >= nextDose) {
    writeServo(SERVO_SEED_CH, SEED_OPEN_DEG);
    seedCloseAt = now + SEED_OPEN_MS;
  }
}

// ---------- Planting sequence: drill down + auger -> seed -> drill up ----------
int plantStage = 0;   // 0 = not running
void plantTick() {
  switch (plantStage) {
    case 1: act.auger = true; relay(AUGER_PIN, true); drillGo(DRILL_DOWN); plantStage = 2; break;
    case 2: if (drillMode == DRILL_IDLE) { act.auger = false; relay(AUGER_PIN, false); seedsQueued++; plantStage = 3; } break;
    case 3: if (seedsQueued == 0 && !seedCloseAt) { drillGo(DRILL_UP); plantStage = 4; } break;
    case 4: if (drillMode == DRILL_IDLE) plantStage = 0; break;
  }
}

void stopAll() {
  act.l = act.r = 0;
  applyWheels();
  act.auger = act.pump = act.brush = false;
  relay(AUGER_PIN, false); relay(PUMP_PIN, false); relay(BRUSH_PIN, false);
  pumpUntil = 0;
  if (drillMode == DRILL_DOWN) drillGo(DRILL_IDLE);
  plantStage = 0;
  seedsQueued = 0;
}

// ---------------------------------------------------------------------
//  Sensors
// ---------------------------------------------------------------------
#if SOIL_RS485_ENABLED
uint16_t modbusCrc(const uint8_t* data, size_t length) {
  uint16_t crc = 0xFFFF;
  for (size_t i = 0; i < length; i++) {
    crc ^= data[i];
    for (int bit = 0; bit < 8; bit++) crc = (crc & 1) ? (crc >> 1) ^ 0xA001 : crc >> 1;
  }
  return crc;
}

bool readSoil() {
  const uint8_t count = 7;
  uint8_t request[8] = {SOIL_ADDRESS, 0x03, (uint8_t)(SOIL_FIRST_REG >> 8), (uint8_t)(SOIL_FIRST_REG & 0xff), 0x00, count};
  uint16_t crc = modbusCrc(request, 6);
  request[6] = crc & 0xff;
  request[7] = crc >> 8;
  while (Serial2.available()) Serial2.read();
  digitalWrite(SOIL_DE_PIN, HIGH);
  Serial2.write(request, sizeof request);
  Serial2.flush();
  digitalWrite(SOIL_DE_PIN, LOW);
  uint8_t reply[5 + count * 2];
  size_t got = Serial2.readBytes(reply, sizeof reply);   // Serial2 timeout set in setup
  if (got != sizeof reply || reply[0] != SOIL_ADDRESS || reply[1] != 0x03 || reply[2] != count * 2) return false;
  uint16_t check = modbusCrc(reply, sizeof reply - 2);
  if ((check & 0xff) != reply[sizeof reply - 2] || (check >> 8) != reply[sizeof reply - 1]) return false;
  auto reg = [&](int i) { return (int16_t)((reply[3 + i * 2] << 8) | reply[4 + i * 2]); };
  sensors.soilMoisture = reg(0) / 10.0f;
  sensors.soilTemp = reg(1) / 10.0f;
  sensors.soilEC = reg(2);
  sensors.soilPH = reg(3) / 10.0f;
  sensors.n = reg(4);
  sensors.p = reg(5);
  sensors.k = reg(6);
  return true;
}
#endif

void readUltrasonic() {
#if ULTRASONIC_ENABLED
  digitalWrite(ULTRA_TRIG_PIN, LOW);
  delayMicroseconds(2);
  digitalWrite(ULTRA_TRIG_PIN, HIGH);
  delayMicroseconds(10);
  digitalWrite(ULTRA_TRIG_PIN, LOW);
  unsigned long echo = pulseIn(ULTRA_ECHO_PIN, HIGH, 20000);   // max ~3.4 m, 20 ms
  sensors.distance = echo ? echo / 58.0f : NAN;
#endif
}

void readSlowSensors() {
#if SOIL_RS485_ENABLED
  if (!readSoil()) {
    sensors.soilMoisture = sensors.soilTemp = sensors.soilEC = sensors.soilPH = NAN;
    sensors.n = sensors.p = sensors.k = NAN;
  }
#endif
#if DHT_ENABLED
  float t = dht.readTemperature(), h = dht.readHumidity();
  if (!isnan(t)) sensors.airTemp = t;
  if (!isnan(h)) sensors.humidity = h;
#endif
  if (BATTERY_ADC_PIN >= 0) {
    uint32_t mv = 0;
    for (int i = 0; i < 8; i++) mv += analogReadMilliVolts(BATTERY_ADC_PIN);
    sensors.battery = mv / 8.0f / 1000.0f * BATTERY_DIVIDER * BATTERY_CALIBRATE;
  }
}

// ---------------------------------------------------------------------
//  State JSON (same shape for the website, the local panel and MQTT)
// ---------------------------------------------------------------------
void putNum(JsonObject obj, const char* key, float value, int decimals) {
  if (isnan(value)) return;
  float scale = powf(10, decimals);
  obj[key] = roundf(value * scale) / scale;
}

String stateJson() {
  JsonDocument doc;
  doc["id"] = robotId;
  doc["fw"] = FIRMWARE_VERSION;
  doc["ip"] = WiFi.localIP().toString();
  doc["host"] = String(MDNS_NAME) + ".local";
  doc["rssi"] = WiFi.RSSI();
  doc["up"] = millis() / 1000;
  time_t now = time(nullptr);
  if (now > 1700000000) doc["t"] = (uint64_t)now * 1000;
  JsonObject s = doc["s"].to<JsonObject>();
  putNum(s, "soilMoisture", sensors.soilMoisture, 1);
  putNum(s, "soilTemp", sensors.soilTemp, 1);
  putNum(s, "soilPH", sensors.soilPH, 1);
  putNum(s, "soilEC", sensors.soilEC, 0);
  putNum(s, "n", sensors.n, 0);
  putNum(s, "p", sensors.p, 0);
  putNum(s, "k", sensors.k, 0);
  putNum(s, "airTemp", sensors.airTemp, 1);
  putNum(s, "humidity", sensors.humidity, 0);
  putNum(s, "distance", sensors.distance, 0);
  putNum(s, "battery", sensors.battery, 2);
  JsonObject a = doc["a"].to<JsonObject>();
  a["l"] = act.l;
  a["r"] = act.r;
  a["drill"] = drillMode == DRILL_DOWN ? "down" : drillMode == DRILL_UP ? "up" : "idle";
  a["drillPos"] = (int)(drillPos * 100 / DRILL_STEPS_FULL);
  a["auger"] = act.auger;
  a["pump"] = act.pump;
  a["brush"] = act.brush;
  a["seedCount"] = act.seedCount;
  a["estop"] = act.estop;
  JsonObject arm = a["arm"].to<JsonObject>();
  for (int i = 0; i < 4; i++) arm[ARM_NAMES[i]] = act.arm[i];
  JsonObject autoObj = a["auto"].to<JsonObject>();
  autoObj["irrigate"] = act.autoIrrigate;
  autoObj["threshold"] = act.threshold;
  if (plantStage) a["busy"] = "plant"; else a["busy"] = nullptr;
  JsonObject cam = doc["cam"].to<JsonObject>();
  cam["local"] = camLocal;
  cam["public"] = camPublic;
  String out;
  serializeJson(doc, out);
  return out;
}

// Flat JSON used by the older "AI Calling" LAN bridge (public/connect/agronova-bridge.py).
String bridgeTelemetryJson() {
  JsonDocument doc;
  JsonObject o = doc.to<JsonObject>();
  putNum(o, "soilMoisturePct", sensors.soilMoisture, 1);
  putNum(o, "temperatureC", sensors.airTemp, 1);
  putNum(o, "humidityPct", sensors.humidity, 0);
  putNum(o, "nitrogenMgKg", sensors.n, 0);
  putNum(o, "phosphorusMgKg", sensors.p, 0);
  putNum(o, "potassiumMgKg", sensors.k, 0);
  putNum(o, "batteryV", sensors.battery, 2);
  putNum(o, "distanceCm", sensors.distance, 0);
  String out;
  serializeJson(doc, out);
  return out;
}

// ---------------------------------------------------------------------
//  Commands
// ---------------------------------------------------------------------
bool hmacValid(const String& payload, const char* signature) {
  uint8_t mac[32];
  const mbedtls_md_info_t* info = mbedtls_md_info_from_type(MBEDTLS_MD_SHA256);
  if (mbedtls_md_hmac(info, (const uint8_t*)robotKey.c_str(), robotKey.length(),
                      (const uint8_t*)payload.c_str(), payload.length(), mac) != 0) return false;
  if (!signature || strlen(signature) != 64) return false;
  uint8_t diff = 0;
  for (int i = 0; i < 32; i++) {
    char part[3];
    snprintf(part, sizeof part, "%02x", mac[i]);
    diff |= (part[0] ^ tolower(signature[i * 2])) | (part[1] ^ tolower(signature[i * 2 + 1]));
  }
  return diff == 0;
}

// Returns an error text, or nullptr when the command was carried out.
const char* runCommand(JsonDocument& cmd) {
  const char* c = cmd["c"] | "";
  bool safe = !strcmp(c, "estop") || !strcmp(c, "stop") || !strcmp(c, "ping") || !strcmp(c, "camera");
  if (act.estop && !safe) return "E-stop is active";

  if (!strcmp(c, "ping")) return nullptr;
  if (!strcmp(c, "stop")) { stopAll(); return nullptr; }
  if (!strcmp(c, "estop")) {
    act.estop = cmd["on"] | false;
    if (act.estop) stopAll();
    return nullptr;
  }
  if (!strcmp(c, "drive")) {
    if (plantStage) return "Busy planting";
    float l = constrain(cmd["l"] | 0.0f, -1.0f, 1.0f);
    float r = constrain(cmd["r"] | 0.0f, -1.0f, 1.0f);
    if (OBSTACLE_STOP_CM > 0 && !isnan(sensors.distance) && sensors.distance < OBSTACLE_STOP_CM && l + r > 0) {
      l = r = 0;
    }
    act.l = l; act.r = r;
    driveUntil = millis() + DRIVE_TIMEOUT_MS;
    applyWheels();
    return nullptr;
  }
  if (!strcmp(c, "drill")) {
    const char* a = cmd["a"] | "stop";
    drillGo(!strcmp(a, "down") ? DRILL_DOWN : !strcmp(a, "up") ? DRILL_UP : DRILL_IDLE);
    return nullptr;
  }
  if (!strcmp(c, "auger")) { act.auger = cmd["on"] | false; relay(AUGER_PIN, act.auger); return nullptr; }
  if (!strcmp(c, "brush")) { act.brush = cmd["on"] | false; relay(BRUSH_PIN, act.brush); return nullptr; }
  if (!strcmp(c, "seed")) { seedsQueued += constrain(cmd["n"] | 1, 1, 10); return nullptr; }
  if (!strcmp(c, "pump")) {
    act.pump = cmd["on"] | false;
    relay(PUMP_PIN, act.pump);
    unsigned long ms = cmd["ms"] | 0UL;
    pumpUntil = act.pump && ms ? millis() + min(ms, 120000UL) : 0;
    return nullptr;
  }
  if (!strcmp(c, "arm")) {
    const char* joint = cmd["j"] | "";
    for (int i = 0; i < 4; i++) if (!strcmp(joint, ARM_NAMES[i])) {
      act.arm[i] = constrain(cmd["v"] | 90, 0, 180);
      writeServo(ARM_CH[i], act.arm[i]);
      return nullptr;
    }
    return "Unknown joint";
  }
  if (!strcmp(c, "armPose")) {
    const char* pose = cmd["pose"] | "";
    for (int p = 0; p < 4; p++) if (!strcmp(pose, POSE_NAMES[p])) {
      for (int i = 0; i < 4; i++) { act.arm[i] = POSES[p][i]; writeServo(ARM_CH[i], act.arm[i]); }
      return nullptr;
    }
    return "Unknown pose";
  }
  if (!strcmp(c, "auto")) {
    act.autoIrrigate = cmd["irrigate"] | false;
    act.threshold = constrain(cmd["threshold"] | 35, 5, 90);
    prefs.putBool("autoOn", act.autoIrrigate);
    prefs.putInt("autoTh", act.threshold);
    autoNextCheck = 0;
    return nullptr;
  }
  if (!strcmp(c, "plant")) {
    if (plantStage) return "Already planting";
    plantStage = 1;
    return nullptr;
  }
  if (!strcmp(c, "camera")) {
    String url = cmd["url"] | "";
    if (url.length() > 200) return "Address too long";
    if (url.startsWith("https://")) { camPublic = url; prefs.putString("camPublic", url); }
    else { camLocal = url; prefs.putString("camLocal", url); }
    return nullptr;
  }
  return "Unknown command";
}

// Parses a message from MQTT or the local WebSocket. Signed envelopes look like
// {"p":"<command json>","s":"<hmac hex>"}. Fills `ack` with the result.
void handleMessage(const char* text, size_t length, bool trusted, JsonDocument& ack) {
  JsonDocument outer;
  if (deserializeJson(outer, text, length)) { ack["ok"] = false; ack["msg"] = "Bad JSON"; return; }
  JsonDocument cmd;
  if (outer["p"].is<const char*>()) {
    String payload = outer["p"].as<String>();
    if (!hmacValid(payload, outer["s"] | "")) { ack["ok"] = false; ack["msg"] = "Wrong robot key"; return; }
    if (deserializeJson(cmd, payload)) { ack["ok"] = false; ack["msg"] = "Bad command"; return; }
    uint64_t seq = cmd["seq"] | (uint64_t)0;
    time_t now = time(nullptr);
    if (seq <= lastSeq) { ack["ok"] = false; ack["msg"] = "Old command ignored"; return; }
    if (now > 1700000000 && llabs((long long)(seq / 1000) - (long long)now) > 120) {
      ack["ok"] = false; ack["msg"] = "Clock mismatch: check phone time"; return;
    }
    lastSeq = seq;
  } else if (trusted) {
    cmd = outer;
  } else {
    ack["ok"] = false; ack["msg"] = "Unsigned command"; return;
  }
  ack["id"] = cmd["id"] | "";
  ack["c"] = cmd["c"] | "";
  const char* error = runCommand(cmd);
  ack["ok"] = error == nullptr;
  ack["msg"] = error ? error : "OK";
}

// ---------------------------------------------------------------------
//  Networking: local web panel + WebSocket, MQTT, Wi-Fi portal
// ---------------------------------------------------------------------
WiFiManager wm;
WiFiManagerParameter pMqttHost("mqtthost", "MQTT broker host", DEFAULT_MQTT_HOST, 64);
WiFiManagerParameter pMqttPort("mqttport", "MQTT port (1883, or 8883 TLS)", "1883", 6);
WiFiManagerParameter pMqttUser("mqttuser", "MQTT username (optional)", "", 48);
WiFiManagerParameter pMqttPass("mqttpass", "MQTT password (optional)", "", 64);
WiFiManagerParameter pCam("cam", "Camera stream address (optional)", "", 200);
WiFiManagerParameter pDash("dash", "Dashboard address", DEFAULT_DASHBOARD_URL, 120);

WebServer web(80);
WebSocketsServer ws(WEBSOCKET_PORT);
WiFiClient plainClient;
WiFiClientSecure tlsClient;
PubSubClient mqtt;
String topicState, topicStatus, topicCmd, topicAck;
unsigned long nextMqttTry = 0;
bool networkStarted = false;
bool webStarted = false;
String apName = ROBOT_AP_NAME;

void saveParams() {
  mqttHost = pMqttHost.getValue();
  mqttPort = atoi(pMqttPort.getValue());
  if (mqttPort == 0) mqttPort = DEFAULT_MQTT_PORT;
  mqttUser = pMqttUser.getValue();
  mqttPass = pMqttPass.getValue();
  dashboardUrl = pDash.getValue();
  prefs.putString("mqttHost", mqttHost);
  prefs.putUShort("mqttPort", mqttPort);
  prefs.putString("mqttUser", mqttUser);
  prefs.putString("mqttPass", mqttPass);
  prefs.putString("dashUrl", dashboardUrl);
  String cam = pCam.getValue();
  if (cam.length()) {
    if (cam.startsWith("https://")) { camPublic = cam; prefs.putString("camPublic", cam); }
    else { camLocal = cam; prefs.putString("camLocal", cam); }
  }
  nextMqttTry = 0;
}

void onWs(uint8_t client, WStype_t type, uint8_t* payload, size_t length) {
  if (type == WStype_CONNECTED) {
    String s = stateJson();
    ws.sendTXT(client, s);
  } else if (type == WStype_TEXT) {
    JsonDocument ack;
    handleMessage((const char*)payload, length, LOCAL_ALLOW_UNSIGNED, ack);
    JsonDocument wrap;
    wrap["ack"] = ack;
    String out;
    serializeJson(wrap, out);
    ws.sendTXT(client, out);
  }
}

void onMqtt(char* topic, uint8_t* payload, unsigned int length) {
  if (topicCmd != topic) return;
  JsonDocument ack;
  handleMessage((const char*)payload, length, false, ack);
  String out;
  serializeJson(ack, out);
  mqtt.publish(topicAck.c_str(), out.c_str());
}

void connectMqtt() {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED || millis() < nextMqttTry) return;
  nextMqttTry = millis() + 5000;
  if (mqttPort == 8883) {
    tlsClient.setInsecure();   // encrypted; commands are still verified with the robot key
    mqtt.setClient(tlsClient);
  } else {
    mqtt.setClient(plainClient);
  }
  mqtt.setServer(mqttHost.c_str(), mqttPort);
  String clientId = "agronova-" + robotId;
  bool ok = mqttUser.length()
    ? mqtt.connect(clientId.c_str(), mqttUser.c_str(), mqttPass.c_str(), topicStatus.c_str(), 0, true, "{\"online\":false}")
    : mqtt.connect(clientId.c_str(), topicStatus.c_str(), 0, true, "{\"online\":false}");
  if (ok) {
    mqtt.publish(topicStatus.c_str(), "{\"online\":true}", true);
    mqtt.subscribe(topicCmd.c_str());
    Serial.printf("[mqtt] connected to %s:%u\n", mqttHost.c_str(), mqttPort);
  } else {
    Serial.printf("[mqtt] failed, state %d\n", mqtt.state());
  }
}

String pairingLink() {
  String link = dashboardUrl + "#pair=" + robotId + "." + robotKey;
  if (mqttHost != DEFAULT_MQTT_HOST || mqttPort != DEFAULT_MQTT_PORT) {
    // Browsers need the broker's WebSocket address; HiveMQ Cloud uses wss://<host>:8884/mqtt
    link += "&broker=wss%3A%2F%2F" + mqttHost + "%3A8884%2Fmqtt";
  }
  return link;
}

// Registers the panel and API routes on a web server. Used for the robot's own
// server and for the setup portal's server, so the panel works with or without
// an internet Wi-Fi.
void addRoutes(WebServer& s, bool portal) {
  WebServer* srv = &s;
  if (!portal) srv->on("/", [srv] { srv->send_P(200, "text/html", PANEL_HTML); });
  srv->on("/panel", [srv] { srv->send_P(200, "text/html", PANEL_HTML); });
  srv->on("/api/state", [srv] { srv->sendHeader("Access-Control-Allow-Origin", "*"); srv->send(200, "application/json", stateJson()); });
  srv->on("/telemetry", [srv] { srv->sendHeader("Access-Control-Allow-Origin", "*"); srv->send(200, "application/json", bridgeTelemetryJson()); });
  srv->on("/api/info", [srv] {
    JsonDocument doc;
    doc["id"] = robotId;
    doc["key"] = robotKey;
    doc["link"] = pairingLink();
    doc["broker"] = mqttHost + ":" + String(mqttPort);
    doc["mqtt"] = mqtt.connected();
    doc["internet"] = WiFi.status() == WL_CONNECTED;
    doc["wifi"] = WiFi.status() == WL_CONNECTED ? WiFi.SSID() : String("");
    doc["hotspot"] = apName;
    String out;
    serializeJson(doc, out);
    srv->send(200, "application/json", out);
  });
  srv->on("/api/wifi-reset", HTTP_POST, [srv] {
    srv->send(200, "text/plain", "Internet Wi-Fi forgotten. Restarting.");
    stopAll();
    delay(300);
    wm.resetSettings();
    ESP.restart();
  });
}

// Runs once the robot has joined an internet Wi-Fi: local name, clock, own web
// server, cloud link. The robot's own hotspot stays on as well.
void startNetwork() {
  networkStarted = true;
  if (MDNS.begin(MDNS_NAME)) {
    MDNS.addService("http", "tcp", 80);
    MDNS.addService("agronova", "tcp", WEBSOCKET_PORT);
  }
  configTime(0, 0, "pool.ntp.org", "time.google.com");
  Serial.println();
  Serial.println("==== AgroNova online ====");
  Serial.printf("Internet Wi-Fi: %s\n", WiFi.SSID().c_str());
  Serial.printf("Panel:     http://%s.local  or  http://%s\n", MDNS_NAME, WiFi.localIP().toString().c_str());
  Serial.printf("Robot ID:  %s\n", robotId.c_str());
  Serial.printf("Dashboard: %s\n", pairingLink().c_str());
}

void startOwnWebServer() {
  webStarted = true;
  addRoutes(web, false);
  web.onNotFound([] { web.send(404, "text/plain", "Not found"); });
  web.begin();
}

void keepHotspotOn() {
#if ROBOT_AP_ALWAYS_ON
  static bool started = false;
  if (started) return;
  WiFi.mode(WIFI_AP_STA);
  started = WiFi.softAP(apName.c_str(), ROBOT_AP_PASSWORD);
  if (started) Serial.printf("Robot hotspot \"%s\" on, panel at http://%s\n", apName.c_str(), WiFi.softAPIP().toString().c_str());
#endif
}

// ---------------------------------------------------------------------
//  LCD
// ---------------------------------------------------------------------
void lcdShow(const String& a, const String& b) {
#if LCD_ENABLED
  static String lastA, lastB;
  if (a == lastA && b == lastB) return;
  lastA = a; lastB = b;
  lcd.clear();
  lcd.setCursor(0, 0); lcd.print(a.substring(0, 16));
  lcd.setCursor(0, 1); lcd.print(b.substring(0, 16));
#endif
}

void lcdTick() {
  static unsigned long next = 0;
  static int page = 0;
  if (millis() < next) return;
  next = millis() + 2500;
  page = (page + 1) % 3;
  if (WiFi.status() != WL_CONNECTED) {
    // No internet Wi-Fi: show how to reach the robot over its own hotspot.
    if (page == 0) lcdShow("WiFi " + apName, "Pass " ROBOT_AP_PASSWORD);
    else if (page == 1) lcdShow("Open 192.168.4.1", "for robot panel");
    else lcdShow("No internet WiFi", "Set it in panel");
    return;
  }
  if (act.estop) lcdShow("!! E-STOP ON !!", "Release in app");
  else if (page == 0) lcdShow(WiFi.localIP().toString(), String(MDNS_NAME) + ".local");
  else if (page == 1) lcdShow("ID " + robotId, mqtt.connected() ? "Cloud: online" : "Cloud: offline");
  else lcdShow("Soil " + (isnan(sensors.soilMoisture) ? String("--") : String(sensors.soilMoisture, 0)) + "%",
               "Bat " + (isnan(sensors.battery) ? String("--") : String(sensors.battery, 1)) + "V");
}

// ---------------------------------------------------------------------
//  Setup & loop
// ---------------------------------------------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\nAgroNova booting…");
  loadSettings();
  act.autoIrrigate = prefs.getBool("autoOn", false);
  act.threshold = prefs.getInt("autoTh", 35);

  for (int pin : {WHEEL_L_IN1, WHEEL_L_IN2, WHEEL_R_IN1, WHEEL_R_IN2, DRILL_STEP_PIN, DRILL_DIR_PIN}) pinMode(pin, OUTPUT);
  if (WHEEL_L_PWM >= 0) ledcAttach(WHEEL_L_PWM, 20000, 8);
  if (WHEEL_R_PWM >= 0) ledcAttach(WHEEL_R_PWM, 20000, 8);
  if (DRILL_EN_PIN >= 0) { pinMode(DRILL_EN_PIN, OUTPUT); digitalWrite(DRILL_EN_PIN, HIGH); }
  if (DRILL_TOP_SWITCH >= 0) pinMode(DRILL_TOP_SWITCH, INPUT_PULLUP);
  for (int pin : {AUGER_PIN, PUMP_PIN, BRUSH_PIN}) if (pin >= 0) { pinMode(pin, OUTPUT); relay(pin, false); }
  pinMode(WIFI_RESET_PIN, INPUT_PULLUP);
  applyWheels();

  Wire.begin(I2C_SDA, I2C_SCL);
#if LCD_ENABLED
  lcd.init();
  lcd.backlight();
  lcdShow("AgroNova " FIRMWARE_VERSION, "Starting...");
#endif
#if ARM_USE_PCA9685
  pca.begin();
  pca.setOscillatorFrequency(27000000);
  pca.setPWMFreq(50);
#else
  int servoPins[5] = {SERVO_BASE_CH, SERVO_SHOULDER_CH, SERVO_ELBOW_CH, SERVO_GRIP_CH, SERVO_SEED_CH};
  for (int i = 0; i < 5; i++) { servos[i].setPeriodHertz(50); servos[i].attach(servoPins[i], SERVO_MIN_US, SERVO_MAX_US); }
#endif
  for (int i = 0; i < 4; i++) writeServo(ARM_CH[i], act.arm[i]);
  writeServo(SERVO_SEED_CH, SEED_CLOSED_DEG);

#if SOIL_RS485_ENABLED
  pinMode(SOIL_DE_PIN, OUTPUT);
  digitalWrite(SOIL_DE_PIN, LOW);
  Serial2.begin(SOIL_BAUD, SERIAL_8N1, SOIL_RX_PIN, SOIL_TX_PIN);
  Serial2.setTimeout(150);
#endif
#if DHT_ENABLED
  dht.begin();
#endif
#if ULTRASONIC_ENABLED
  pinMode(ULTRA_TRIG_PIN, OUTPUT);
  pinMode(ULTRA_ECHO_PIN, INPUT);
#endif

  // Cloud topics (used once internet is available).
  topicState = "agronova/" + robotId + "/state";
  topicStatus = "agronova/" + robotId + "/status";
  topicCmd = "agronova/" + robotId + "/cmd";
  topicAck = "agronova/" + robotId + "/ack";
  mqtt.setCallback(onMqtt);
  mqtt.setBufferSize(1536);
  mqtt.setKeepAlive(20);

  // Local control over WebSocket works on the hotspot and on the internet Wi-Fi.
  ws.begin();
  ws.onEvent(onWs);

  // Wi-Fi. The robot always runs its own hotspot (ROBOT_AP_NAME). For the
  // website it also needs an internet Wi-Fi (router or phone hotspot), which is
  // chosen once on the setup page at http://192.168.4.1. Non-blocking, so the
  // robot stays safe and controllable while you set it up.
  WiFi.mode(WIFI_AP_STA);
  WiFi.setSleep(false);   // lower latency for driving
  if (!wm.getWiFiIsSaved()) {
    // If a phone/router hotspot already uses our name, join it for internet
    // and rename the robot's own hotspot so the two do not clash.
    int found = WiFi.scanNetworks();
    for (int i = 0; i < found; i++) {
      if (WiFi.SSID(i) == ROBOT_AP_NAME) {
        Serial.println("Found a hotspot called " ROBOT_AP_NAME ", joining it for internet");
        WiFi.begin(ROBOT_AP_NAME, ROBOT_AP_PASSWORD);   // saved by the ESP32 for next boot
        for (int t = 0; t < 60 && WiFi.status() != WL_CONNECTED; t++) delay(250);
        apName = String(ROBOT_AP_NAME) + "-robot";
        break;
      }
    }
    WiFi.scanDelete();
  }
  pMqttHost.setValue(mqttHost.c_str(), 64);
  pMqttPort.setValue(String(mqttPort).c_str(), 6);
  pMqttUser.setValue(mqttUser.c_str(), 48);
  pCam.setValue((camPublic.length() ? camPublic : camLocal).c_str(), 200);
  pDash.setValue(dashboardUrl.c_str(), 120);
  for (auto* param : {&pMqttHost, &pMqttPort, &pMqttUser, &pMqttPass, &pCam, &pDash}) wm.addParameter(param);
  wm.setSaveParamsCallback(saveParams);
  wm.setWebServerCallback([] { addRoutes(*wm.server, true); });
  wm.setCustomMenuHTML("<form action='/panel' method='get'><button>Robot control panel</button></form><br>");
  const char* menu[] = {"custom", "wifi", "param", "info", "restart"};
  wm.setMenu(menu, 5);
  wm.setConfigPortalBlocking(false);
  wm.setConfigPortalTimeout(SETUP_PORTAL_SECONDS);
  wm.setHostname(MDNS_NAME);
  wm.setTitle("AgroNova");
  if (WiFi.status() == WL_CONNECTED || wm.autoConnect(apName.c_str(), ROBOT_AP_PASSWORD)) {
    Serial.println("Joined internet Wi-Fi");
  } else {
    Serial.printf("No internet Wi-Fi yet. Join \"%s\" (password %s) and open http://192.168.4.1\n", apName.c_str(), ROBOT_AP_PASSWORD);
  }
}

void loop() {
  unsigned long now = millis();
  wm.process();

  ws.loop();
  const bool online = WiFi.status() == WL_CONNECTED;
  const bool portal = wm.getConfigPortalActive() || wm.getWebPortalActive();
  if (online && !networkStarted) startNetwork();
  if (!portal) {
    keepHotspotOn();                       // own hotspot + panel stay available
    if (!webStarted) startOwnWebServer();  // port 80 is free once the setup page closes
  }
  if (webStarted) web.handleClient();
  if (online) {
    connectMqtt();
    mqtt.loop();
  }
  static bool wasOnline = false;
  if (wasOnline && !online && !ws.connectedClients() && (act.l || act.r)) {
    act.l = act.r = 0;                     // lost every link: never keep driving blind
    applyWheels();
  }
  wasOnline = online;

  // Safety timers
  if ((act.l || act.r) && now > driveUntil) { act.l = act.r = 0; applyWheels(); }
  if (OBSTACLE_STOP_CM > 0 && act.l + act.r > 0 && !isnan(sensors.distance) && sensors.distance < OBSTACLE_STOP_CM) {
    act.l = act.r = 0; applyWheels();
  }
  if (pumpUntil && now > pumpUntil) { act.pump = false; relay(PUMP_PIN, false); pumpUntil = 0; }

  drillTick();
  seedTick();
  plantTick();

  // Automatic watering runs on the robot, even with no dashboard open.
  if (act.autoIrrigate && !act.estop && !act.pump && now >= autoNextCheck && !isnan(sensors.soilMoisture)) {
    autoNextCheck = now + AUTO_COOLDOWN_MS;
    if (sensors.soilMoisture < act.threshold) {
      act.pump = true; relay(PUMP_PIN, true); pumpUntil = now + AUTO_PUMP_MS;
    }
  }

  static unsigned long nextFast = 0, nextSlow = 0, nextState = 0;
  if (now >= nextFast) { nextFast = now + 200; readUltrasonic(); }
  if (now >= nextSlow) { nextSlow = now + 2000; readSlowSensors(); }
  if (now >= nextState) {
    nextState = now + STATE_INTERVAL_MS;
    String state = stateJson();
    ws.broadcastTXT(state);
    if (online && mqtt.connected()) mqtt.publish(topicState.c_str(), state.c_str(), true);
  }
  lcdTick();

  // Hold BOOT for 5 s to forget the internet Wi-Fi.
  static unsigned long pressedAt = 0;
  if (digitalRead(WIFI_RESET_PIN) == LOW) {
    if (!pressedAt) pressedAt = now;
    if (now - pressedAt > 5000) {
      lcdShow("Forgetting WiFi", "Restarting...");
      stopAll();
      wm.resetSettings();
      delay(500);
      ESP.restart();
    }
  } else {
    pressedAt = 0;
  }
}
