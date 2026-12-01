/*
  AgroNova | ESP32 DevKit V1 | FreeRTOS version
  Arduino-ESP32 core 3.x or newer. Board: "ESP32 Dev Module".

  Control source (chosen on the web page, "Control source" panel):
    REMOTE  (default at every boot) -> RC remote (MC7RE V2) drives the rover
    WEBSITE                         -> WiFi dashboard drives the rover
  The WiFi AP is always on (IP + client count shown).
  RC is the master: if the remote signal is lost, everything stops and the
  source goes back to REMOTE. Every switch of source disarms the website, so
  press ARM WEBSITE again after selecting WEBSITE.

  Seed servo (GPIO 27): 0 -> 30 deg, wait 200 ms, back to 0, wait 200 ms.
  It fires together with the seed pulse in FARM mode.

  Live website (added in v2.2, nothing above changed):
    The AgroNova hotspot stays on at 192.168.4.1 exactly as before. Open
    http://192.168.4.1/wifi once and give the robot an internet Wi-Fi (router or
    a phone hotspot). The robot then ALSO joins that Wi-Fi and links to the live
    website (Mission Control) through a free MQTT broker. The website gets the
    same controls as the local page: control source, ARM WEBSITE, DRIVE / FARM /
    ARM, STOP ALL. Every command from the internet is signed with this robot's
    secret key, and all safety rules stay the same (RC is master, link loss stops).
    Extra libraries: PubSubClient (Nick O'Leary) and ArduinoJson (Benoit Blanchon).

  Tasks:
    controlTask  core 1, prio 5, every 5 ms : read source, farm logic,
                                              arm servos, motors, relays, stepper
    webTask      core 0, prio 2             : DNS + WebServer
    cloudTask    core 0, prio 1             : internet Wi-Fi + live website link

  LEDC channel plan (ESP32 pairs channels to timers: (ch/2)%4, group = ch/8)
    ch 0,1,2   arm servos   50 Hz 14 bit   (timers 0,1)
    ch 3       seed servo   50 Hz 14 bit   (timer 1, same settings as ch 2)
    ch 4,5,6,7 BTS7960      20 kHz 8 bit   (timers 2,3)
    ch 8       stepper      417 Hz 8 bit   (low-speed group)
*/

#include <Arduino.h>
#include <esp_arduino_version.h>
#include <esp_timer.h>
#include "hal/gpio_ll.h"

#if ESP_ARDUINO_VERSION_MAJOR < 3
#error "Install Arduino-ESP32 board package version 3.x or later."
#endif

// ======================= USER SETTINGS =======================
#define DEBUG_SERIAL 1     // 1 = print status on Serial Monitor

#include <WiFi.h>
#include <WebServer.h>
#include <DNSServer.h>
#include <WiFiClientSecure.h>
#include <Preferences.h>
#include <PubSubClient.h>   // Library Manager: "PubSubClient" by Nick O'Leary
#include <ArduinoJson.h>    // Library Manager: "ArduinoJson" by Benoit Blanchon (v7)
#include <time.h>

// Live website (Mission Control). These are only defaults: change them on
// http://192.168.4.1/wifi without uploading again.
#define FW_VERSION            "AgroNova 2.2"
#define DEFAULT_DASHBOARD_URL "https://agronova-rover.vercel.app/dashboard.html"
#define DEFAULT_MQTT_HOST     "broker.hivemq.com"
#define DEFAULT_MQTT_PORT     1883      // 8883 = TLS (HiveMQ Cloud)

#if DEBUG_SERIAL
  #define DBG(...) Serial.printf(__VA_ARGS__)
#else
  #define DBG(...) do {} while (0)
#endif

// ======================= PINS =======================
// Arm servos
const uint8_t ARM_SERVO_PIN[3] = {13, 14, 15};
const uint8_t ARM_SERVO_CH[3]  = {0, 1, 2};

// Seed servo (signal wire on GPIO 27, the old CH7 pin)
const uint8_t SEED_SERVO_PIN = 27;
const uint8_t SEED_SERVO_CH  = 3;
const int      SEED_SERVO_REST_DEG = 0;
const int      SEED_SERVO_DROP_DEG = 30;
const uint32_t SEED_SERVO_WAIT_MS  = 200;

// 2x BTS7960
const uint8_t BTS_L_RPWM = 16, BTS_L_LPWM = 17, BTS_R_RPWM = 18, BTS_R_LPWM = 19;
const uint8_t BTS_L_RPWM_CH = 4, BTS_L_LPWM_CH = 5, BTS_R_RPWM_CH = 6, BTS_R_LPWM_CH = 7;
const uint32_t MOTOR_PWM_HZ = 20000;
const uint8_t  MOTOR_PWM_BITS = 8;

// L298N
const uint8_t L298_IN1 = 21, L298_IN2 = 2, L298_IN3 = 22, L298_IN4 = 23;

// 2-channel relay
const bool    RELAY_ACTIVE_LOW = true;
const uint8_t RELAY_WATER_PIN = 4;
const uint8_t RELAY_AUX_PIN   = 5;

// Stepper driver STEP pin (hardware PWM)
const uint8_t  STEPPER_STEP_PIN = 12;
const uint8_t  STEPPER_CH = 8;
const uint32_t STEPPER_HZ = 417;        // 1200 us toggle = 2400 us period

// ======================= SETTINGS =======================
const int SERVO_MIN_US = 500;
const int SERVO_MAX_US = 2500;
const uint32_t SERVO_HZ = 50;
const uint8_t  SERVO_BITS = 14;
const uint32_t ARM_STEP_MS = 20;        // 1 degree per step

const int ARM_DEG_LOW[3]  = {0, 100, 100};
const int ARM_DEG_HIGH[3] = {180, 180, 180};

const uint32_t CONTROL_MS = 5;
const uint32_t WEB_TIMEOUT_MS = 800;
const uint32_t CLOUD_TIMEOUT_MS = 1200; // internet adds delay, so the live website gets a little longer
const uint32_t SEED_CONFIRM_MS = 500;
const uint32_t SEED_PULSE_MS = 1000;

const int POS_1 = 1, POS_2 = 2, POS_3 = 3;

struct ControlValues {
  int mode;        // 1 DRIVE, 2 FARM, 3 ARM
  int steer;       // -100..100
  int drive;       // -100..100
  int throttle;    // 0..100
  int height;      // 0..100
  int drill;       // -100..100
  int functionPos; // 1 idle, 2 seed, 3 water
  int arm1;        // degrees
  int arm2;
  int arm3;
};

struct Status {
  bool active;
  int  mode;
  bool seed;
  bool water;
  int  drillSpeed;
  int  arm[3];
};

// Internet Wi-Fi + live website settings (declared here, above every function,
// so the Arduino IDE's automatic prototypes can use it).
struct NetCfg {
  String ssid, pass;           // internet Wi-Fi
  String id, key;              // robot ID and secret key for the live website
  String host, user, mpass;    // MQTT broker
  uint16_t port;
  String dash;                 // website address used for the pairing link
};

// State of the built-in SHA-256 (used to check website commands)
struct Sha256 {
  uint32_t h[8];
  uint8_t buf[64];
  uint64_t total;
  size_t used;
};

const ControlValues SAFE = {1, 0, 0, 0, 0, 0, 1, 100, 100, 100};
ControlValues srcCmd = SAFE;   // filled by readSource() (no custom types in function signatures)

portMUX_TYPE dataMux = portMUX_INITIALIZER_UNLOCKED;
Status gStatus = {false, 1, false, false, 0, {100, 100, 100}};

// Control source. Remote is always the default.
volatile bool webWantsWifi = false;   // set by the web page (/m)
volatile bool gSrcWifi = false;       // true when the WiFi dashboard currently has command authority
volatile bool gRcAlive = false;       // true while the remote signal is valid

// ---- state owned by controlTask only ----
ControlValues sel = SAFE;
bool active = false;
bool seedActive = false, seedDone = false, waterActive = false;
uint32_t seedMiddleMs = 0, seedStartMs = 0;
int prevMode = 0, prevFunc = 0;
int armCur[3] = {100, 100, 100};
int armTgt[3] = {100, 100, 100};
uint32_t lastArmMs = 0;
int lastLeft = 999, lastRight = 999;
bool lastStep = false;

// seed servo sequence
bool seedServoTrigger = false;
int seedServoState = 0;               // 0 idle, 1 at drop angle, 2 returning
uint32_t seedServoMs = 0;

// ======================= HELPERS =======================
void writeRelay(uint8_t pin, bool on) {
  digitalWrite(pin, RELAY_ACTIVE_LOW ? (on ? LOW : HIGH) : (on ? HIGH : LOW));
}

int drillMotorSpeed(int input) {
  int mag = abs(input);
  return mag <= 60 ? 0 : constrain((int)map(mag, 60, 100, 0, 100), 0, 100);
}

void stopFarm() {
  seedActive = false;
  seedDone = false;
  waterActive = false;
}

void servoWritePin(uint8_t pin, int deg) {
  deg = constrain(deg, 0, 180);
  int us = (int)map(deg, 0, 180, SERVO_MIN_US, SERVO_MAX_US);
  uint32_t duty = ((uint32_t)us * (1UL << SERVO_BITS) + 10000UL) / 20000UL;
  ledcWrite(pin, duty);
}

void armServoWrite(int i, int deg) {
  servoWritePin(ARM_SERVO_PIN[i], deg);
}

void setBts(uint8_t rCh, uint8_t lCh, int cmd) {
  cmd = constrain(cmd, -100, 100);
  if (abs(cmd) <= 3) {
    ledcWriteChannel(rCh, 0);
    ledcWriteChannel(lCh, 0);
    return;
  }
  uint32_t duty = (uint32_t)map(abs(cmd), 0, 100, 0, 255);
  if (cmd > 0) {
    ledcWriteChannel(rCh, duty);
    ledcWriteChannel(lCh, 0);
  } else {
    ledcWriteChannel(rCh, 0);
    ledcWriteChannel(lCh, duty);
  }
}

// ======================= SOURCE: RC REMOTE =======================
const uint8_t NUM_CH = 6;         // CH1..CH6 (CH7 wire is left disconnected)

// DRAM_ATTR: the ISR must never touch flash memory
DRAM_ATTR uint8_t RX_PINS[NUM_CH] = {
  34, // CH1 steer / arm DOF2
  35, // CH2 drive / arm DOF3
  32, // CH3 throttle / lift / arm DOF1
  33, // CH4 drill
  25, // CH5 mode switch
  26  // CH6 seed/water switch
};

const uint16_t chZero[NUM_CH] = {1505, 1432, 1003, 1566, 1000, 1000};
const uint16_t chMin[NUM_CH]  = {1264, 1183, 1003, 1312, 1000, 1000};
const uint16_t chMax[NUM_CH]  = {1761, 1685, 2000, 1810, 2000, 2000};

// Arm mapping: index 0 = arm1 (CH3), 1 = arm2 (CH1), 2 = arm3 (CH2)
const uint8_t ARM_RX_INDEX[3] = {2, 0, 1};
const int ARM_IN_LOW[3]  = {1003, 1505, 1432};
const int ARM_IN_HIGH[3] = {2000, 1761, 1685};

const uint32_t PWM_TIMEOUT_US = 200000;
const uint32_t RC_SWITCH_DEBOUNCE_MS = 70;
const uint16_t PULSE_DEADBAND_US = 30;
const uint16_t MIN_MOVE_US = 10;
const float    SMOOTH_ALPHA = 0.45f;

volatile uint32_t risingUs[NUM_CH] = {0};
volatile uint32_t widthUs[NUM_CH] = {0};
volatile uint32_t lastValidUs[NUM_CH] = {0};
portMUX_TYPE rxMux = portMUX_INITIALIZER_UNLOCKED;

uint16_t activePulseUs[NUM_CH]   = {1505, 1432, 1003, 1566, 1000, 1000};
float    filteredPulseUs[NUM_CH] = {1505, 1432, 1003, 1566, 1000, 1000};

bool remoteWasValid = false;
int rcModeStable = POS_1, rcModeCand = POS_1;
int rcFuncStable = POS_1, rcFuncCand = POS_1;
uint32_t rcModeSince = 0, rcFuncSince = 0;

void IRAM_ATTR rxIsr(void *arg) {
  uint8_t i = (uint8_t)(uintptr_t)arg;
  uint32_t now = (uint32_t)esp_timer_get_time();
  int level = gpio_ll_get_level(&GPIO, RX_PINS[i]);
  portENTER_CRITICAL_ISR(&rxMux);
  if (level) {
    risingUs[i] = now;
  } else if (risingUs[i] != 0) {
    uint32_t width = now - risingUs[i];
    if (width >= 700 && width <= 2500) {
      widthUs[i] = width;
      lastValidUs[i] = now;
    }
  }
  portEXIT_CRITICAL_ISR(&rxMux);
}

int decodeSwitch(uint32_t us) {
  if (us < 1300) return POS_1;
  if (us > 1700) return POS_3;
  return POS_2;
}

void debounce(int raw, int &stable, int &cand, uint32_t &since, uint32_t now) {
  if (raw != cand) {
    cand = raw;
    since = now;
  }
  if (cand != stable && (uint32_t)(now - since) >= RC_SWITCH_DEBOUNCE_MS) stable = cand;
}

uint16_t filterPulse(uint8_t ch, uint32_t rawUs) {
  if (rawUs == 0) return activePulseUs[ch];
  int delta = abs((int)rawUs - (int)activePulseUs[ch]);
  if (delta >= (int)MIN_MOVE_US) activePulseUs[ch] = (uint16_t)rawUs;
  float target = (float)activePulseUs[ch];
  float diff = target - filteredPulseUs[ch];
  if (fabsf(diff) > 100.0f) filteredPulseUs[ch] = target;
  else filteredPulseUs[ch] += SMOOTH_ALPHA * diff;
  return (uint16_t)(filteredPulseUs[ch] + 0.5f);
}

int throttle0To100(uint32_t us, int index) {
  int startEdge = (int)chZero[index] + (int)PULSE_DEADBAND_US;
  if ((int)us <= startEdge) return 0;
  if ((int)chMax[index] <= startEdge) return 100;
  int v = constrain((int)us, startEdge, (int)chMax[index]);
  return constrain((int)map(v, startEdge, (int)chMax[index], 0, 100), 0, 100);
}

int signedCalibrated(uint32_t us, int index) {
  int zeroPt = (int)chZero[index];
  int lo = (int)chMin[index];
  int hi = (int)chMax[index];
  int val = (int)us;
  if (abs(val - zeroPt) <= (int)PULSE_DEADBAND_US) return 0;
  if (val < zeroPt) {
    int lowEdge = zeroPt - (int)PULSE_DEADBAND_US;
    if (lowEdge <= lo) return -100;
    val = constrain(val, lo, lowEdge);
    return constrain((int)map(val, lo, lowEdge, -100, 0), -100, 0);
  }
  int highEdge = zeroPt + (int)PULSE_DEADBAND_US;
  if (hi <= highEdge) return 100;
  val = constrain(val, highEdge, hi);
  return constrain((int)map(val, highEdge, hi, 0, 100), 0, 100);
}

int armAngleFromPwm(int i, uint32_t us) {
  int v = constrain((int)us, ARM_IN_LOW[i], ARM_IN_HIGH[i]);
  int deg = (int)map((long)v, ARM_IN_LOW[i], ARM_IN_HIGH[i], ARM_DEG_LOW[i], ARM_DEG_HIGH[i]);
  return constrain(deg, ARM_DEG_LOW[i], ARM_DEG_HIGH[i]);
}

bool readRemote(uint32_t nowUs, uint32_t nowMs) {
  ControlValues &out = srcCmd;
  uint32_t raw[NUM_CH];
  uint32_t upd[NUM_CH];

  portENTER_CRITICAL(&rxMux);
  for (int i = 0; i < NUM_CH; i++) {
    raw[i] = widthUs[i];
    upd[i] = lastValidUs[i];
  }
  portEXIT_CRITICAL(&rxMux);

  for (int i = 0; i < NUM_CH; i++) {
    // signed compare: an ISR that fired just after nowUs was read is NOT "old"
    if (upd[i] == 0 || raw[i] == 0 || (int32_t)(nowUs - upd[i]) > (int32_t)PWM_TIMEOUT_US) {
      remoteWasValid = false;
      return false;
    }
  }

  uint16_t pw[NUM_CH];
  for (int i = 0; i < NUM_CH; i++) pw[i] = filterPulse((uint8_t)i, raw[i]);

  int rawMode = decodeSwitch(pw[4]);
  int rawFunc = decodeSwitch(pw[5]);

  if (!remoteWasValid) {
    remoteWasValid = true;
    rcModeStable = rcModeCand = rawMode;
    rcFuncStable = rcFuncCand = rawFunc;
    rcModeSince = rcFuncSince = nowMs;
  }
  debounce(rawMode, rcModeStable, rcModeCand, rcModeSince, nowMs);
  debounce(rawFunc, rcFuncStable, rcFuncCand, rcFuncSince, nowMs);

  out.mode = rcModeStable;
  out.functionPos = rcFuncStable;
  out.steer = signedCalibrated(pw[0], 0);
  out.drive = signedCalibrated(pw[1], 1);
  out.throttle = throttle0To100(pw[2], 2);
  out.height = out.throttle;
  out.drill = signedCalibrated(pw[3], 3);
  out.arm1 = armAngleFromPwm(0, pw[ARM_RX_INDEX[0]]);
  out.arm2 = armAngleFromPwm(1, pw[ARM_RX_INDEX[1]]);
  out.arm3 = armAngleFromPwm(2, pw[ARM_RX_INDEX[2]]);
  return true;
}

#if DEBUG_SERIAL
// Prints raw pulse width (us) and age (ms) of every channel. age -1 = never received.
void debugReceiver(uint32_t nowUs) {
  for (int i = 0; i < NUM_CH; i++) {
    uint32_t w, u;
    portENTER_CRITICAL(&rxMux);
    w = widthUs[i];
    u = lastValidUs[i];
    portEXIT_CRITICAL(&rxMux);
    Serial.printf("CH%d=%u(age %d) ", i + 1, (unsigned)w, u ? (int)((int32_t)(nowUs - u) / 1000) : -1);
  }
  Serial.println();
}
#endif

// ======================= SOURCE: WIFI =======================
const char *AP_SSID = "AgroNova";
const char *AP_PASSWORD = "12345678";
const IPAddress AP_IP(192, 168, 4, 1);
const IPAddress AP_GATEWAY(192, 168, 4, 1);
const IPAddress AP_SUBNET(255, 255, 255, 0);

WebServer server(80);
DNSServer dnsServer;

bool webArmed = false;
ControlValues webCmd = SAFE;
uint32_t lastWebMs = 0;
uint32_t webTimeoutMs = WEB_TIMEOUT_MS;   // set when the website is armed (local page or live website)

bool readWeb(uint32_t nowMs) {
  ControlValues &out = srcCmd;
  bool ok;
  portENTER_CRITICAL(&dataMux);
  ok = webArmed && (uint32_t)(nowMs - lastWebMs) <= webTimeoutMs;
  if (webArmed && !ok) webArmed = false;   // heartbeat lost: stay stopped, no auto re-arm
  out = webCmd;
  portEXIT_CRITICAL(&dataMux);
  return ok;
}

void webDisarm() {
  portENTER_CRITICAL(&dataMux);
  webArmed = false;
  webCmd = SAFE;
  portEXIT_CRITICAL(&dataMux);
}

const char DASH[] PROGMEM = R"AGROHTML(<!DOCTYPE html><html lang=en><head><meta charset=UTF-8><meta name=viewport content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name=theme-color content=#091a1c><title>AgroNova</title><style>
:root{--e:#294044;--t:#eff6ed;--m:#94a9a5;--l:#cdf578;--r:#ff8b83}
*{box-sizing:border-box}body{margin:0;color:var(--t);background:radial-gradient(ellipse 80% 42% at 70% -12%,#264a3b,transparent),#081719;font:14px Inter,"Segoe UI",Arial,sans-serif;min-height:100vh}
button,input{font:inherit}button{cursor:pointer}:disabled{opacity:.45;cursor:not-allowed}
.w{max-width:1200px;margin:auto;padding:20px 24px 36px}.l{color:var(--l)}small{color:var(--m);font-size:11px;line-height:1.5}
.top{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center;padding-bottom:18px;border-bottom:1px solid var(--e)}
.br{display:flex;gap:12px;align-items:center}.lg{width:44px;height:44px;display:grid;place-items:center;border:1px solid #536b42;border-radius:14px;background:#1c3329;color:var(--l)}
.bt{display:block;font-size:22px;letter-spacing:-.8px}
.ap{display:flex;gap:8px;align-items:center;border:1px solid var(--e);background:#0b2021;border-radius:99px;padding:9px 14px;font-size:12px;color:var(--m)}
.d{width:8px;height:8px;border-radius:9px;background:var(--l);box-shadow:0 0 10px #cdf57866}.d.x{background:var(--r);box-shadow:0 0 10px #ff8b8366}
.hero{margin:26px 0 20px}.hero h1{font-size:clamp(30px,4.2vw,52px);line-height:1.1;letter-spacing:-2px;margin:8px 0}.hero p{color:var(--m);max-width:560px;line-height:1.6;margin:0}
.sts{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:16px}
.st,.p,.cc{border:1px solid var(--e);border-radius:20px;background:linear-gradient(150deg,#142829,#0e2023)}
.st{padding:18px}.st b{display:block;margin-top:8px;font-size:20px}
.lay{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(260px,1fr);gap:16px}
.p{padding:20px;margin-bottom:14px}.ph{font-size:19px;font-weight:800;margin-bottom:4px}
.au{display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}.au b{display:block;margin-bottom:4px}
.ac{border:0;border-radius:12px;padding:12px 16px;background:var(--l);color:#10221a;font-weight:900;font-size:12px}.ac.rd{background:#4d2b2b;color:#ffb7a8;border:1px solid #8d4c4c;width:100%;margin-top:14px}
.sr{display:flex;gap:8px}.sr .tab{padding:12px 16px}
.tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:16px 0}
.tab{background:#0b1c20;border:1px solid #294043;border-radius:12px;color:var(--m);padding:13px 6px;font-weight:800;font-size:12px}.tab.on{background:var(--l);color:#17261d;border-color:var(--l)}
.v{display:none}.v.on{display:block}
.dg{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:center}.ct{text-align:center}
.js{touch-action:none;user-select:none;width:min(100%,280px);aspect-ratio:1;margin:12px auto;border:1px solid #3b5953;border-radius:26px;background:radial-gradient(circle,#1f3a34 0 13%,transparent 14%),linear-gradient(90deg,transparent calc(50% - .5px),#4b685350 50%,transparent calc(50% + .5px)),linear-gradient(0deg,transparent calc(50% - .5px),#4b685350 50%,transparent calc(50% + .5px)),#0c1d20;display:grid;place-items:center;overflow:hidden}
.kb{width:70px;height:70px;border-radius:50%;background:linear-gradient(140deg,#e5ff9e,#9bca60);box-shadow:0 8px 30px #bff68a44;pointer-events:none;transition:transform .06s}
.cc{padding:18px;background:#0e2021}.big{font-size:40px;font-weight:800;color:var(--l);margin:10px 0 0}
input[type=range]{width:100%;accent-color:var(--l);margin:14px 0 6px}.rl{display:flex;justify-content:space-between}
.mv{font-size:20px;font-weight:800;margin:16px 0 4px}
.fg,.ag{display:grid;gap:12px;margin-bottom:12px}.fg{grid-template-columns:1fr 1fr}.ag{grid-template-columns:repeat(3,1fr)}
.sg{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:14px 0}
.sg button{border-radius:12px;border:1px solid #375046;background:#0e2021;color:var(--m);padding:13px 4px;font-weight:700;font-size:11px}.sg button.on{background:#2e4b39;color:var(--l);border-color:#88ae60}
.sl{display:flex;justify-content:space-between;border-top:1px solid #2c4440;padding-top:12px;margin-top:12px;color:var(--m);font-size:12px}.sl b{color:var(--t)}
.fl{border:1px solid var(--e);border-radius:14px;background:#0e2021;padding:12px;margin-top:10px}.fl b{font-size:12px}.fl small{display:block}
.sf{background:#3f2d27;border:1px solid #805545;color:#f2be98;border-radius:12px;padding:11px 13px;font-size:11px;line-height:1.5;margin-top:14px}
@media(max-width:860px){.lay,.dg,.fg,.ag{grid-template-columns:1fr}.sts{grid-template-columns:1fr 1fr}.w{padding:16px 14px 30px}}
</style></head><body><div class=w>
<header class=top><div class=br><div class=lg><svg width=24 height=24 viewBox="0 0 32 32" fill=none stroke=currentColor stroke-width=2.1><path d="M9 24c-3-9 4-16 17-17-1 13-9 20-17 17Z"/><path d="M5 28c4-7 11-13 19-18"/></svg></div><div><b class=bt>AgroNova<span class=l>.</span></b><small>ROVER COMMAND SYSTEM</small></div></div><div class=br><a class=ap href=/wifi style="text-decoration:none">&#127760; Internet / website</a><div class=ap><i id=dot class="d x"></i><span id=nt>CHECKING</span></div></div></header>
<section class=hero><small class=l>FIELD OPERATIONS / CONTROL HUB</small><h1>Precision in <span class=l>every move.</span></h1><p>Navigate your rover, operate agricultural mechanisms, and articulate the robotic arm from one interface.</p></section>
<section class=sts><div class=st><small>Command authority</small><b id=au class=l>CHECKING...</b></div><div class=st><small>Rover IP address</small><b id=lk>-</b></div><div class=st><small>Active operation</small><b id=md>-</b></div><div class=st><small>Connected clients</small><b id=cl>-</b></div></section>
<div class=lay><main>
<div class="p au"><div><b>Control source</b><small id=si>Remote is the default. Choose WEBSITE to drive from this page.</small></div><div class=sr><button id=sR class="tab on">REMOTE</button><button id=sW class=tab>WEBSITE</button></div></div>
<div class="p au"><div><b id=at>Website idle</b><small id=ai></small></div><button id=arm class=ac>ARM WEBSITE</button></div>
<section class=p><div class=ph>Operations console</div><small>Select a mode, then use the virtual controls.</small>
<nav class=tabs><button class="tab on c" data-m=1>01 DRIVE</button><button class="tab c" data-m=2>02 FARM</button><button class="tab c" data-m=3>03 ARM</button></nav>
<div class="v on" id=v1><div class=dg><div class=ct><b>Directional joystick</b><br><small>Drag to steer and drive; release to center.</small><div class=js id=js><div class=kb id=kb></div></div><small>STEER <b id=so>0%</b> &nbsp; DRIVE <b id=dr>0%</b></small></div>
<div><div class=cc><small>DRIVE THROTTLE</small><div class=big id=throttleO>0%</div><input class=c id=throttle type=range min=0 max=100 value=0><div class=rl><small>STOP</small><small>FULL POWER</small></div></div><div class=mv id=mv>STOPPED</div><small>Desktop: arrow keys or W/A/S/D while armed.</small></div></div></div>
<div class=v id=v2><div class=fg><div class=cc><b>Drill lift</b><br><small>0% raised &middot; 100% lowered</small><div class=big id=heightO>0%</div><input class=c id=height type=range min=0 max=100 value=0></div><div class=cc><b>Drill motor</b><br><small>OFF through 60%, then scaled</small><div class=big id=drillO>0%</div><input class=c id=drill type=range min=0 max=100 value=0></div></div>
<div class=cc><b>Seed / water selector</b><br><small>Seed: hold 0.5 s for one 1-second pulse. Select IDLE before the next drop.</small><div class=sg><button class="c on" data-f=1>IDLE</button><button class=c data-f=2>SEED</button><button class=c data-f=3>WATER</button></div><div class=sl><span>Seed mechanism</span><b id=sd>REST</b></div><div class=sl><span>Water pump</span><b id=wa>OFF</b></div><div class=sl><span>Drill motor speed</span><b id=ds>0%</b></div></div></div>
<div class=v id=v3><div class=ag><div class=cc><b>DOF 01</b><div class=big id=arm1O>100&deg;</div><input class=c id=arm1 type=range min=0 max=180 value=100><div class=rl><small>0&deg;</small><small>180&deg;</small></div></div><div class=cc><b>DOF 02</b><div class=big id=arm2O>100&deg;</div><input class=c id=arm2 type=range min=100 max=180 value=100><div class=rl><small>100&deg;</small><small>180&deg;</small></div></div><div class=cc><b>DOF 03</b><div class=big id=arm3O>100&deg;</div><input class=c id=arm3 type=range min=100 max=180 value=100><div class=rl><small>100&deg;</small><small>180&deg;</small></div></div></div><small>Servos move 1&deg; per 20 ms and hold position when not in ARM mode or when the link is lost.</small></div>
</section></main>
<aside><section class=p><div class=ph>Manual control</div><small>Pick WEBSITE as control source, then ARM WEBSITE. STOP ALL disarms it at once.</small><div class=fl><b>ARM WEBSITE</b><small>Rover stays stopped until you arm.</small></div><div class=fl><b>STOP ALL</b><small>Disarms and stops all outputs. Arm servos hold position.</small></div><button id=stop class="ac rd">STOP ALL CONTROLS</button><div class=sf>If the page is closed, hidden or the link drops for 0.8 s the rover stops and stays stopped. If the remote signal is lost, the control source returns to REMOTE. Always keep a physical emergency stop on the power line.</div></section></aside></div></div>
<script>
const $=i=>document.getElementById(i),S={mode:1,steer:0,drive:0,throttle:0,height:0,drill:0,func:1,arm1:100,arm2:100,arm3:100},M=['','DRIVE','FARM','ARM'],J=$('js'),KB=$('kb'),H=new Set();
let up=0,armed=0,busy=0,drag=0,n=0,sw=0,rc=1;
const W=()=>armed&&Date.now()-up<1500;
const post=(u,d)=>fetch(u,{method:'POST',body:new URLSearchParams(d||{}),cache:'no-store'}).then(r=>r.ok?r.json():Promise.reject(r.status));
function R(){document.querySelectorAll('[data-m]').forEach(b=>b.classList.toggle('on',+b.dataset.m===S.mode));[1,2,3].forEach(i=>$('v'+i).classList.toggle('on',S.mode===i));document.querySelectorAll('[data-f]').forEach(b=>b.classList.toggle('on',+b.dataset.f===S.func));['throttle','height','drill'].forEach(k=>$(k+'O').textContent=S[k]+'%');['arm1','arm2','arm3'].forEach(k=>$(k+'O').textContent=S[k]+'\u00b0');$('so').textContent=S.steer+'%';$('dr').textContent=S.drive+'%';let m=S.drive>7?'FORWARD':S.drive<-7?'REVERSE':'STOP';if(S.steer<-7)m+=' + LEFT';else if(S.steer>7)m+=' + RIGHT';$('mv').textContent=S.throttle<3?'STOPPED':m}
function K(){const w=W();document.querySelectorAll('.c').forEach(b=>b.disabled=!w);J.style.opacity=w?1:.5;$('arm').disabled=!up||!!w||!sw;$('arm').textContent=w?'WEBSITE ARMED':'ARM WEBSITE';$('at').textContent=w?'Website has control':(sw?'Website idle':'Remote has control');$('ai').textContent=w?'Commands are active. Closing or hiding this page stops the rover.':(sw?'Press ARM WEBSITE to take control.':'Choose WEBSITE under Control source, then press ARM WEBSITE.');$('sR').classList.toggle('on',!sw);$('sW').classList.toggle('on',!!sw);$('sR').disabled=!up;$('sW').disabled=!up||(!sw&&!rc);$('si').textContent=!rc&&!sw?'No remote signal. Turn on the remote to enable WEBSITE control.':(sw?'WEBSITE selected. Press ARM WEBSITE to start.':'REMOTE selected (default).')}
function RS(){Object.assign(S,{mode:1,steer:0,drive:0,throttle:0,height:0,drill:0,func:1,arm1:100,arm2:100,arm3:100});['throttle','height','drill','arm1','arm2','arm3'].forEach(k=>$(k).value=S[k]);H.clear();KB.style.transform='';R()}
function st(j){up=Date.now();armed=j.ar;sw=j.sw;rc=j.rc;$('au').textContent=!j.rc?'NO REMOTE SIGNAL':(!j.sw?'RC REMOTE':(j.on?'WEB ACTIVE':'SAFE IDLE'));$('lk').textContent=j.ip;$('md').textContent=j.on?M[j.m]:'-';$('cl').textContent=j.cl;$('sd').textContent=j.sd?'ACTIVE':'REST';$('wa').textContent=j.w?'ON':'OFF';$('ds').textContent=j.ds+'%';$('dot').className='d';$('nt').textContent='CONNECTED';K()}
function src(v){armed=0;RS();post('/m',{src:v}).catch(()=>{}).finally(()=>setTimeout(()=>fetch('/s',{cache:'no-store'}).then(r=>r.json()).then(st).catch(()=>{}),60))}
function jm(e){if(!W())return;const r=J.getBoundingClientRect(),mx=r.width*.35;let x=e.clientX-r.left-r.width/2,y=e.clientY-r.top-r.height/2;const l=Math.hypot(x,y);if(l>mx){x*=mx/l;y*=mx/l}S.steer=Math.round(x/mx*100);S.drive=Math.round(-y/mx*100);KB.style.transform=`translate(${x}px,${y}px)`;R()}
function rj(){drag=0;S.steer=S.drive=0;KB.style.transform='';R()}
J.onpointerdown=e=>{if(!W())return;drag=1;J.setPointerCapture(e.pointerId);jm(e)};J.onpointermove=e=>{if(drag)jm(e)};J.onpointerup=J.onpointercancel=rj;
function ky(){if(!W()||S.mode!==1)return;S.steer=(H.has('ArrowRight')||H.has('d')?100:0)-(H.has('ArrowLeft')||H.has('a')?100:0);S.drive=(H.has('ArrowUp')||H.has('w')?100:0)-(H.has('ArrowDown')||H.has('s')?100:0);KB.style.transform=`translate(${S.steer*.7}px,${-S.drive*.7}px)`;R()}
onkeydown=e=>{if(e.target.tagName=='INPUT'||!W())return;if(['w','a','s','d','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();H.add(e.key);ky()}};
onkeyup=e=>{if(H.delete(e.key))ky()};onblur=()=>{H.clear();rj()};
document.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{if(!W())return;S.mode=+b.dataset.m;S.func=1;S.steer=S.drive=S.throttle=0;$('throttle').value=0;KB.style.transform='';R()});
document.querySelectorAll('[data-f]').forEach(b=>b.onclick=()=>{if(!W())return;S.func=+b.dataset.f;R()});
document.querySelectorAll('input[type=range]').forEach(i=>i.oninput=()=>{S[i.id]=+i.value;R()});
$('sR').onclick=()=>src(0);$('sW').onclick=()=>src(1);
$('arm').onclick=()=>{RS();post('/a').then(st).catch(()=>{})};
$('stop').onclick=()=>{armed=0;RS();post('/x').then(st).catch(()=>{});K()};
document.addEventListener('visibilitychange',()=>{if(document.hidden&&armed){navigator.sendBeacon('/x',new Blob(['s=1'],{type:'application/x-www-form-urlencoded'}));armed=0;K()}});
function tick(){if(busy||(!armed&&n++%5))return;busy=1;(armed?post('/c',S):fetch('/s',{cache:'no-store'}).then(r=>r.json())).then(st).catch(()=>{armed=0;if(Date.now()-up>1500){$('dot').className='d x';$('nt').textContent='NO LINK';$('au').textContent='LINK LOST';$('lk').textContent='-'}K()}).finally(()=>busy=0)}
R();K();setInterval(tick,100);
</script></body></html>)AGROHTML";

void sendStatus(int code) {
  Status s;
  bool armed;
  portENTER_CRITICAL(&dataMux);
  s = gStatus;
  armed = webArmed;
  portEXIT_CRITICAL(&dataMux);
  char buf[256];
  snprintf(buf, sizeof(buf),
    "{\"ar\":%d,\"sw\":%d,\"rc\":%d,\"on\":%d,\"m\":%d,\"sd\":%d,\"w\":%d,\"ds\":%d,\"cl\":%d,\"ip\":\"%s\",\"a\":[%d,%d,%d]}",
    armed ? 1 : 0, gSrcWifi ? 1 : 0, gRcAlive ? 1 : 0, s.active ? 1 : 0, s.mode, s.seed ? 1 : 0, s.water ? 1 : 0,
    s.drillSpeed, (int)WiFi.softAPgetStationNum(), WiFi.softAPIP().toString().c_str(),
    s.arm[0], s.arm[1], s.arm[2]);
  server.sendHeader("Cache-Control", "no-store");
  server.send(code, "application/json", buf);
}

void handleStatus() { sendStatus(200); }

// ---- Shared actions: the local page (/m /a /x /c) and the live website use the
// ---- same functions, so both follow exactly the same safety rules.

// Control source: src=0 remote, src=1 website. Returns an HTTP-style code.
int applySrc(int src) {
  if (src == 1) {
    if (!gRcAlive) return 409;  // remote is the master: no remote signal, no website control
    webWantsWifi = true;
  } else {
    webWantsWifi = false;
  }
  return 200;
}

int doArm(uint32_t timeoutMs) {
  if (!gSrcWifi) return 409;    // remote currently has authority: refuse to arm
  portENTER_CRITICAL(&dataMux);
  webCmd = SAFE;
  webArmed = true;
  lastWebMs = millis();
  webTimeoutMs = timeoutMs;
  portEXIT_CRITICAL(&dataMux);
  return 200;
}

void doStop() {
  portENTER_CRITICAL(&dataMux);
  webCmd = SAFE;
  webArmed = false;
  portEXIT_CRITICAL(&dataMux);
}

// v = mode, steer, drive, throttle, height, drill, func, arm1, arm2, arm3
int doCtrl(const int v[10]) {
  bool armed;
  portENTER_CRITICAL(&dataMux);
  armed = webArmed;
  portEXIT_CRITICAL(&dataMux);
  if (!armed || !gSrcWifi) return 409;

  ControlValues c;
  c.mode        = constrain(v[0], 1, 3);
  c.steer       = constrain(v[1], -100, 100);
  c.drive       = constrain(v[2], -100, 100);
  c.throttle    = constrain(v[3], 0, 100);
  c.height      = constrain(v[4], 0, 100);
  c.drill       = constrain(v[5], -100, 100);
  c.functionPos = constrain(v[6], 1, 3);
  c.arm1        = constrain(v[7], ARM_DEG_LOW[0], ARM_DEG_HIGH[0]);
  c.arm2        = constrain(v[8], ARM_DEG_LOW[1], ARM_DEG_HIGH[1]);
  c.arm3        = constrain(v[9], ARM_DEG_LOW[2], ARM_DEG_HIGH[2]);

  portENTER_CRITICAL(&dataMux);
  webCmd = c;
  lastWebMs = millis();
  portEXIT_CRITICAL(&dataMux);
  return 200;
}

// Web page chooses the control source: src=0 remote, src=1 website
void handleMode() {
  if (!server.hasArg("src")) {
    server.send(400, "text/plain", "bad frame");
    return;
  }
  sendStatus(applySrc((int)server.arg("src").toInt()));
}

void handleArm() {
  sendStatus(doArm(WEB_TIMEOUT_MS));
}

void handleStop() {
  doStop();
  sendStatus(200);
}

void handleCtrl() {
  static const char *keys[10] = {"mode", "steer", "drive", "throttle", "height",
                                 "drill", "func", "arm1", "arm2", "arm3"};
  int v[10];
  for (int i = 0; i < 10; i++) {
    if (!server.hasArg(keys[i])) {
      server.send(400, "text/plain", "bad frame");
      return;
    }
    v[i] = (int)server.arg(keys[i]).toInt();
  }
  sendStatus(doCtrl(v));
}

void handleRoot() {
  server.send_P(200, "text/html", DASH);
}

void handleNotFound() {
  server.sendHeader("Location", "http://192.168.4.1/", true);
  server.send(302, "text/plain", "");
}

void webTask(void *arg) {
  (void)arg;
  int lastClients = -1;
  for (;;) {
    dnsServer.processNextRequest();
    server.handleClient();

    // Show IP + number of connected clients whenever it changes
    int n = (int)WiFi.softAPgetStationNum();
    if (n != lastClients) {
      lastClients = n;
      DBG("[WiFi] SSID %s | IP %s | clients connected: %d\n",
          AP_SSID, WiFi.softAPIP().toString().c_str(), n);
    }
    vTaskDelay(pdMS_TO_TICKS(2));
  }
}

// ======================= INTERNET + LIVE WEBSITE =======================
// The hotspot above never changes. If an internet Wi-Fi is saved on
// http://192.168.4.1/wifi the robot also joins it (AP + STA) and links to the
// live website through MQTT. Note: while joined, the hotspot moves to the same
// radio channel as that Wi-Fi, so phones on the hotspot may reconnect once.

NetCfg cfg;                            // shared: always lock cfgLock to touch it
SemaphoreHandle_t cfgLock = nullptr;
volatile bool netReload = true;        // cloudTask (re)applies cfg when set
volatile bool gCloud = false;          // true while linked to the live website
volatile int gStaReason = 0;           // why the last internet Wi-Fi try failed (ESP-IDF reason code)
volatile bool gScanBusy = false;       // a Wi-Fi search is running: do not start a join
volatile bool gStaKick = false;        // join again right away (after a search)

// Records why joining the internet Wi-Fi failed, so /wifi can tell the user.
void onWifiEvent(arduino_event_id_t event, arduino_event_info_t info) {
  if (event == ARDUINO_EVENT_WIFI_STA_DISCONNECTED) gStaReason = info.wifi_sta_disconnected.reason;
  else if (event == ARDUINO_EVENT_WIFI_STA_GOT_IP) gStaReason = 0;
}

const char *staReasonText(int reason) {
  switch (reason) {
    case 0: return "";
    case 201: return "Wi-Fi name not found. The robot only sees 2.4 GHz Wi-Fi: use the 2.4 GHz network, or set the phone hotspot band to 2.4 GHz. Also check the name spelling.";
    case 2: case 14: case 15: case 202: case 204:
      return "Wrong Wi-Fi password (check capital and small letters).";
    case 210: case 211:
      return "This Wi-Fi's security is not supported. Set the hotspot security to WPA2 (not WPA3 only).";
    case 212: return "Signal too weak. Bring the robot closer to the Wi-Fi.";
    default: return "Could not join yet. Retrying.";
  }
}
volatile uint32_t gPublishAt = 0;      // ask cloudTask to send status soon

String randomHex(size_t bytes) {
  String out;
  char part[3];
  for (size_t i = 0; i < bytes; i++) {
    snprintf(part, sizeof(part), "%02x", (unsigned)(esp_random() & 0xff));
    out += part;
  }
  return out;
}

void loadCfg() {
  Preferences p;
  p.begin("agronova", false);
  NetCfg c;
  c.ssid = p.getString("ssid", "");
  c.pass = p.getString("pass", "");
  c.id = p.getString("id", "");
  c.key = p.getString("key", "");
  if (c.id.length() < 6 || c.key.length() != 32) {
    c.id = "an" + randomHex(3);        // e.g. an7f3a9c
    c.key = randomHex(16);             // 32 hex characters
    p.putString("id", c.id);
    p.putString("key", c.key);
  }
  c.host = p.getString("host", DEFAULT_MQTT_HOST);
  c.port = p.getUShort("port", DEFAULT_MQTT_PORT);
  c.user = p.getString("user", "");
  c.mpass = p.getString("mpass", "");
  c.dash = p.getString("dash", DEFAULT_DASHBOARD_URL);
  p.end();
  xSemaphoreTake(cfgLock, portMAX_DELAY);
  cfg = c;
  xSemaphoreGive(cfgLock);
}

NetCfg copyCfg() {
  xSemaphoreTake(cfgLock, portMAX_DELAY);
  NetCfg c = cfg;
  xSemaphoreGive(cfgLock);
  return c;
}

String urlEncode(const String &in) {
  String out;
  char part[4];
  for (size_t i = 0; i < in.length(); i++) {
    char ch = in[i];
    if (isalnum((unsigned char)ch) || ch == '-' || ch == '.' || ch == '_') out += ch;
    else { snprintf(part, sizeof(part), "%%%02X", (unsigned char)ch); out += part; }
  }
  return out;
}

String pairingLink(const NetCfg &c) {
  String link = c.dash + "#pair=" + c.id + "." + c.key;
  if (c.host != DEFAULT_MQTT_HOST) {
    // Browsers need the broker's WebSocket address (HiveMQ Cloud: wss://<host>:8884/mqtt)
    link += "&broker=" + urlEncode("wss://" + c.host + ":8884/mqtt");
  }
  return link;
}

// ---- /wifi page (served by the robot on the hotspot) ----
const char WIFI_PAGE[] PROGMEM = R"AGROHTML(<!DOCTYPE html><html lang=en><head><meta charset=UTF-8><meta name=viewport content="width=device-width,initial-scale=1"><title>AgroNova internet</title><style>
:root{--e:#294044;--t:#eff6ed;--m:#94a9a5;--l:#cdf578;--r:#ff8b83}*{box-sizing:border-box}
body{margin:0;color:var(--t);background:#081719;font:14px Inter,"Segoe UI",Arial,sans-serif}.w{max-width:640px;margin:auto;padding:18px 16px 40px}
a{color:var(--l)}h1{font-size:26px;margin:6px 0 4px}p,small{color:var(--m);line-height:1.5}small{font-size:12px}
.p{border:1px solid var(--e);border-radius:18px;background:#10262a;padding:16px;margin:14px 0}.p h2{font-size:16px;margin:0 0 8px}
.row{display:flex;justify-content:space-between;gap:10px;border-top:1px solid #23393c;padding:9px 0}.row:first-of-type{border:0}.row b{text-align:right;word-break:break-all}
label{display:block;margin:10px 0 4px;color:var(--m);font-size:12px}input{width:100%;padding:12px;border-radius:12px;border:1px solid #375046;background:#0b1c20;color:var(--t);font:inherit}
button{font:inherit;font-weight:800;border:0;border-radius:12px;padding:12px 16px;background:var(--l);color:#10221a;margin-top:12px;cursor:pointer}button.g{background:#1d3532;color:var(--t);border:1px solid #375046}button.r{background:#4d2b2b;color:#ffb7a8;border:1px solid #8d4c4c}
.k{font-family:ui-monospace,Consolas,monospace;background:#0b1c20;border:1px solid #375046;border-radius:12px;padding:10px;word-break:break-all;font-size:12px;margin-top:6px}
.on{color:var(--l)}.off{color:var(--r)}#msg{min-height:20px;color:var(--l);font-weight:700}details summary{cursor:pointer;color:var(--m);margin-top:10px}
#nets{display:grid;gap:6px;margin-top:10px}#nets button{margin:0;text-align:left;display:flex;justify-content:space-between;background:#0b1c20;color:var(--t);border:1px solid #375046;font-weight:600}#nets button small{color:var(--m)}.why{display:block;color:#ffc897;font-weight:600;font-size:12px;margin-top:4px;word-break:normal;text-align:left}
</style></head><body><div class=w>
<a href=/>&larr; Back to control panel</a>
<h1>Internet &amp; live website</h1>
<p>Keep using this hotspot as before. To control the robot from the live website too, give the robot an internet Wi-Fi below (a router, or a second phone's hotspot).</p>
<section class=p><h2>Status</h2>
<div class=row><span>Internet Wi-Fi</span><b id=st>-</b></div>
<div class=row><span>Live website link</span><b id=cl>-</b></div>
<div class=row><span>Robot ID</span><b id=id>-</b></div>
</section>
<form class=p id=f><h2>1. Internet Wi-Fi</h2>
<button type=button class=g id=scan>Find Wi-Fi networks</button>
<div id=nets></div>
<label for=ssid>Wi-Fi name</label><input id=ssid name=ssid autocomplete=off required maxlength=32>
<label for=pass>Password</label><input id=pass name=pass type=password maxlength=64 placeholder="leave empty to keep the saved one">
<details><summary>Advanced: own MQTT broker or website</summary>
<label for=host>MQTT broker</label><input id=host name=host maxlength=64>
<label for=port>Port (1883, or 8883 for TLS)</label><input id=port name=port inputmode=numeric maxlength=5>
<label for=user>Username (optional)</label><input id=user name=user maxlength=48 autocomplete=off>
<label for=mpass>Password (optional)</label><input id=mpass name=mpass type=password maxlength=64 placeholder="leave empty to keep the saved one">
<label for=dash>Website address</label><input id=dash name=dash maxlength=120>
</details>
<button>Save and connect</button>
<p id=msg></p></form>
<section class=p><h2>2. Open the live website</h2>
<p>When the status above says <b class=on>Online</b>, copy this link, switch your phone back to internet (mobile data or your Wi-Fi) and open it. It pairs the website with this robot. Bookmark it.</p>
<div class=k id=lk>-</div><button type=button id=cp>Copy link</button>
<p>Or type these on the website (Online tab):</p><div class=k>ID: <b id=id2>-</b><br>Key: <b id=ky>-</b></div>
</section>
<section class=p><h2>Reset</h2><small>Forget the internet Wi-Fi (the hotspot stays on), or make a new key so old links stop working.</small><br>
<button type=button class=r id=fg>Forget internet Wi-Fi</button> <button type=button class=g id=nk>Make a new robot key</button></section>
</div><script>
const $=i=>document.getElementById(i);let filled=0;
const post=(u,d)=>fetch(u,{method:'POST',body:new URLSearchParams(d||{})}).then(r=>r.text());
function load(){fetch('/i',{cache:'no-store'}).then(r=>r.json()).then(j=>{
$('st').innerHTML=j.sta?'<span class=on>Connected to '+esc(j.ssid)+'</span> ('+j.rssi+' dBm)':(j.ssid?'<span class=off>Trying '+esc(j.ssid)+'...</span>'+(j.why?'<span class=why>'+esc(j.why)+'</span>':''):'<span class=off>Not set</span>');
$('cl').innerHTML=j.cloud?'<span class=on>Online</span>':'<span class=off>Offline</span>';
$('id').textContent=$('id2').textContent=j.id;$('ky').textContent=j.key;$('lk').textContent=j.link;
if(!filled){filled=1;$('ssid').value=j.ssid;$('host').value=j.host;$('port').value=j.port;$('user').value=j.user;$('dash').value=j.dash}}).catch(()=>{})}
function esc(t){const d=document.createElement('i');d.textContent=t;return d.innerHTML}
$('f').onsubmit=e=>{e.preventDefault();$('msg').textContent='Saving...';post('/wifi/save',Object.fromEntries(new FormData($('f')))).then(t=>{$('msg').textContent=t;$('pass').value='';$('mpass').value=''}).catch(()=>$('msg').textContent='Saved. If this page stops, rejoin the AgroNova hotspot.')};
$('scan').onclick=()=>{$('msg').textContent='';$('nets').innerHTML='<small>Searching, about 5 s...</small>';fetch('/wifi/scan',{cache:'no-store'}).then(r=>r.json()).then(d=>{$('nets').innerHTML='';if(!d.ok||!d.list.length){$('nets').innerHTML='<small>No Wi-Fi found. Press Find again, or type the name below.</small>';return}d.list.forEach(n=>{const b=document.createElement('button');b.type='button';b.innerHTML=esc(n.s)+' <small>'+(n.r>-60?'strong':n.r>-75?'good':'weak')+'</small>';b.onclick=()=>{$('ssid').value=n.s;$('nets').innerHTML='';$('pass').focus()};$('nets').append(b)});$('nets').insertAdjacentHTML('beforeend','<small>Tap your Wi-Fi. Only 2.4 GHz Wi-Fi is shown: if yours is missing it is 5 GHz or too far.</small>')}).catch(()=>{$('nets').innerHTML='<small>Search failed (the page may have reconnected). Press Find again.</small>'})};
$('cp').onclick=()=>{const t=$('lk').textContent;(navigator.clipboard?navigator.clipboard.writeText(t):Promise.reject()).then(()=>$('cp').textContent='Copied!').catch(()=>{const r=document.createRange();r.selectNode($('lk'));getSelection().removeAllRanges();getSelection().addRange(r);$('cp').textContent='Selected: press Copy'})};
$('fg').onclick=()=>{if(confirm('Forget the internet Wi-Fi?'))post('/wifi/forget').then(t=>{$('msg').textContent=t;filled=0;load()})};
$('nk').onclick=()=>{if(confirm('Make a new key? Old website links will stop working.'))post('/wifi/newkey').then(t=>{$('msg').textContent=t;load()})};
load();setInterval(load,2000);
</script></body></html>)AGROHTML";

void handleWifiPage() {
  server.sendHeader("Cache-Control", "no-store");
  server.send_P(200, "text/html", WIFI_PAGE);
}

void handleInfo() {
  NetCfg c = copyCfg();
  bool sta = WiFi.status() == WL_CONNECTED;
  JsonDocument doc;
  doc["fw"] = FW_VERSION;
  doc["id"] = c.id;
  doc["key"] = c.key;
  doc["link"] = pairingLink(c);
  doc["ssid"] = c.ssid;
  doc["sta"] = sta;
  doc["rssi"] = sta ? WiFi.RSSI() : 0;
  doc["staIp"] = sta ? WiFi.localIP().toString() : String("");
  doc["cloud"] = (bool)gCloud;
  doc["why"] = sta ? "" : staReasonText(gStaReason);
  doc["host"] = c.host;
  doc["port"] = c.port;
  doc["user"] = c.user;
  doc["dash"] = c.dash;
  String out;
  serializeJson(doc, out);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", out);
}

void handleScan() {
  // A search cannot run while the robot is busy trying to join a Wi-Fi, so pause that first.
  gScanBusy = true;
  if (WiFi.status() != WL_CONNECTED) {
    WiFi.disconnect(false, false);
    delay(150);
  }
  int n = WiFi.scanNetworks();          // about 2-3 s; the hotspot keeps running
  if (n < 0) {
    delay(600);
    n = WiFi.scanNetworks();
  }
  JsonDocument doc;
  doc["ok"] = n >= 0;
  JsonArray list = doc["list"].to<JsonArray>();
  for (int i = 0; i < n && list.size() < 25; i++) {
    String name = WiFi.SSID(i);
    if (!name.length()) continue;
    bool dup = false;
    for (JsonVariant v : list) if (name == (v["s"] | "")) dup = true;
    if (dup) continue;
    JsonObject item = list.add<JsonObject>();
    item["s"] = name;
    item["r"] = WiFi.RSSI(i);
  }
  WiFi.scanDelete();
  gScanBusy = false;
  gStaKick = true;                      // go back to joining the saved Wi-Fi
  String out;
  serializeJson(doc, out);
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "application/json", out);
}

void handleWifiSave() {
  String ssid = server.arg("ssid");
  ssid.trim();
  if (!ssid.length() || ssid.length() > 32) {
    server.send(400, "text/plain", "Type the Wi-Fi name.");
    return;
  }
  Preferences p;
  p.begin("agronova", false);
  // Empty password = keep the saved one (only for the same Wi-Fi name)
  if (server.arg("pass").length() || ssid != p.getString("ssid", "")) p.putString("pass", server.arg("pass"));
  p.putString("ssid", ssid);
  if (server.hasArg("host") && server.arg("host").length()) {
    String host = server.arg("host");
    host.trim();
    p.putString("host", host);
    uint16_t port = (uint16_t)server.arg("port").toInt();
    p.putUShort("port", port ? port : DEFAULT_MQTT_PORT);
    p.putString("user", server.arg("user"));
    if (server.arg("mpass").length()) p.putString("mpass", server.arg("mpass"));
  }
  if (server.arg("dash").startsWith("http")) p.putString("dash", server.arg("dash"));
  p.end();
  loadCfg();
  netReload = true;
  server.send(200, "text/plain", "Saved. Joining " + ssid + " now. Watch the status above (10-20 s). The hotspot may drop for a moment: rejoin AgroNova if it does.");
}

void handleWifiForget() {
  Preferences p;
  p.begin("agronova", false);
  p.remove("ssid");
  p.remove("pass");
  p.end();
  loadCfg();
  netReload = true;
  server.send(200, "text/plain", "Internet Wi-Fi forgotten. The hotspot stays on.");
}

void handleNewKey() {
  Preferences p;
  p.begin("agronova", false);
  p.putString("key", randomHex(16));
  p.end();
  loadCfg();
  netReload = true;
  server.send(200, "text/plain", "New key made. Open the new link on your phone to pair again.");
}

// ---- live website link (MQTT). Everything below runs in cloudTask only. ----
WiFiClient plainClient;
WiFiClientSecure tlsClient;
PubSubClient mqtt;
NetCfg net;                             // cloudTask's own copy of cfg
String tState, tStatus, tCmd, tAck;
uint64_t lastSeq = 0;

// Small built-in SHA-256 + HMAC, so the sketch works with every ESP32 board
// package version (the crypto library's API changes between versions).
static const uint32_t SHA_K[64] = {
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};

static inline uint32_t shaRot(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

void shaBlock(Sha256 &c, const uint8_t *p) {
  uint32_t w[64];
  for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[i * 4] << 24 | (uint32_t)p[i * 4 + 1] << 16 | (uint32_t)p[i * 4 + 2] << 8 | p[i * 4 + 3];
  for (int i = 16; i < 64; i++) {
    uint32_t s0 = shaRot(w[i - 15], 7) ^ shaRot(w[i - 15], 18) ^ (w[i - 15] >> 3);
    uint32_t s1 = shaRot(w[i - 2], 17) ^ shaRot(w[i - 2], 19) ^ (w[i - 2] >> 10);
    w[i] = w[i - 16] + s0 + w[i - 7] + s1;
  }
  uint32_t a = c.h[0], b = c.h[1], cc = c.h[2], d = c.h[3], e = c.h[4], f = c.h[5], g = c.h[6], hh = c.h[7];
  for (int i = 0; i < 64; i++) {
    uint32_t t1 = hh + (shaRot(e, 6) ^ shaRot(e, 11) ^ shaRot(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[i] + w[i];
    uint32_t t2 = (shaRot(a, 2) ^ shaRot(a, 13) ^ shaRot(a, 22)) + ((a & b) ^ (a & cc) ^ (b & cc));
    hh = g; g = f; f = e; e = d + t1; d = cc; cc = b; b = a; a = t1 + t2;
  }
  c.h[0] += a; c.h[1] += b; c.h[2] += cc; c.h[3] += d; c.h[4] += e; c.h[5] += f; c.h[6] += g; c.h[7] += hh;
}

void shaStart(Sha256 &c) {
  static const uint32_t init[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  memcpy(c.h, init, sizeof(init));
  c.total = 0;
  c.used = 0;
}

void shaAdd(Sha256 &c, const uint8_t *p, size_t n) {
  c.total += n;
  while (n--) {
    c.buf[c.used++] = *p++;
    if (c.used == 64) { shaBlock(c, c.buf); c.used = 0; }
  }
}

void shaFinish(Sha256 &c, uint8_t out[32]) {
  uint64_t bits = c.total * 8;
  uint8_t pad = 0x80;
  shaAdd(c, &pad, 1);
  pad = 0;
  while (c.used != 56) shaAdd(c, &pad, 1);
  for (int i = 7; i >= 0; i--) { uint8_t b = (uint8_t)(bits >> (i * 8)); shaAdd(c, &b, 1); }
  for (int i = 0; i < 8; i++) {
    out[i * 4] = c.h[i] >> 24; out[i * 4 + 1] = c.h[i] >> 16; out[i * 4 + 2] = c.h[i] >> 8; out[i * 4 + 3] = c.h[i];
  }
}

// HMAC-SHA256 with the robot key text (32 hex characters) as the key bytes
void hmacSha256(const uint8_t *key, size_t keyLen, const uint8_t *msg, size_t len, uint8_t out[32]) {
  uint8_t k[64] = {0}, pad[64], inner[32];
  if (keyLen > 64) { Sha256 c; shaStart(c); shaAdd(c, key, keyLen); shaFinish(c, k); }
  else memcpy(k, key, keyLen);
  Sha256 c;
  for (int i = 0; i < 64; i++) pad[i] = k[i] ^ 0x36;
  shaStart(c); shaAdd(c, pad, 64); shaAdd(c, msg, len); shaFinish(c, inner);
  for (int i = 0; i < 64; i++) pad[i] = k[i] ^ 0x5c;
  shaStart(c); shaAdd(c, pad, 64); shaAdd(c, inner, 32); shaFinish(c, out);
}

bool hmacValid(const char *payload, size_t len, const char *sig) {
  if (!sig || strlen(sig) != 64) return false;
  uint8_t mac[32];
  hmacSha256((const uint8_t *)net.key.c_str(), net.key.length(), (const uint8_t *)payload, len, mac);
  uint8_t diff = 0;
  char part[3];
  for (int i = 0; i < 32; i++) {
    snprintf(part, sizeof(part), "%02x", mac[i]);
    diff |= (part[0] ^ tolower(sig[i * 2])) | (part[1] ^ tolower(sig[i * 2 + 1]));
  }
  return diff == 0;
}

String cloudState() {
  Status s;
  bool armed;
  portENTER_CRITICAL(&dataMux);
  s = gStatus;
  armed = webArmed;
  portEXIT_CRITICAL(&dataMux);
  JsonDocument doc;
  doc["kind"] = "agronova-rc";
  doc["id"] = net.id;
  doc["fw"] = FW_VERSION;
  doc["ar"] = armed ? 1 : 0;
  doc["sw"] = gSrcWifi ? 1 : 0;
  doc["rc"] = gRcAlive ? 1 : 0;
  doc["on"] = s.active ? 1 : 0;
  doc["m"] = s.mode;
  doc["sd"] = s.seed ? 1 : 0;
  doc["w"] = s.water ? 1 : 0;
  doc["ds"] = s.drillSpeed;
  doc["cl"] = (int)WiFi.softAPgetStationNum();
  JsonArray a = doc["a"].to<JsonArray>();
  for (int i = 0; i < 3; i++) a.add(s.arm[i]);
  doc["ip"] = WiFi.localIP().toString();
  doc["host"] = "192.168.4.1";
  doc["ssid"] = net.ssid;
  doc["rssi"] = WiFi.RSSI();
  doc["up"] = millis() / 1000;
  String out;
  serializeJson(doc, out);
  return out;
}

// Runs one command from the live website. Returns an error text, or nullptr.
const char *runCloudCommand(JsonDocument &cmd) {
  const char *c = cmd["c"] | "";
  if (!strcmp(c, "ping")) return nullptr;
  if (!strcmp(c, "rcStop") || !strcmp(c, "stop") || !strcmp(c, "estop")) { doStop(); return nullptr; }
  if (!strcmp(c, "rcSrc")) {
    return applySrc(cmd["src"] | 0) == 200 ? nullptr : "Turn on the RC remote first (the remote is the master)";
  }
  if (!strcmp(c, "rcArm")) {
    return doArm(CLOUD_TIMEOUT_MS) == 200 ? nullptr : "Choose WEBSITE as control source first";
  }
  if (!strcmp(c, "rcCtrl")) {
    JsonArray v = cmd["v"];
    if (v.isNull() || v.size() != 10) return "Bad control frame";
    int vals[10];
    for (int i = 0; i < 10; i++) vals[i] = v[i] | 0;
    return doCtrl(vals) == 200 ? nullptr : "Website is not armed";
  }
  return "This robot does not know that command";
}

void onMqtt(char *topic, uint8_t *payload, unsigned int length) {
  if (tCmd != topic) return;
  JsonDocument outer, cmd, ack;
  const char *error = nullptr;
  if (deserializeJson(outer, (const char *)payload, length)) {
    error = "Bad JSON";
  } else {
    const char *p = outer["p"] | "";
    if (!hmacValid(p, strlen(p), outer["s"] | "")) error = "Wrong robot key";
    else if (deserializeJson(cmd, p)) error = "Bad command";
    else {
      uint64_t seq = cmd["seq"] | (uint64_t)0;
      time_t now = time(nullptr);
      if (seq <= lastSeq) error = "Old command ignored";
      else if (now > 1700000000 && llabs((long long)(seq / 1000) - (long long)now) > 120) error = "Clock mismatch: check the phone's time";
      else {
        lastSeq = seq;
        ack["id"] = cmd["id"] | "";
        ack["c"] = cmd["c"] | "";
        error = runCloudCommand(cmd);
        gPublishAt = millis() + 30;     // let controlTask apply it, then report back
      }
    }
  }
  // Fast control frames are only acknowledged when something is wrong
  if (!error && !strcmp(cmd["c"] | "", "rcCtrl")) return;
  ack["ok"] = error == nullptr;
  ack["msg"] = error ? error : "OK";
  String out;
  serializeJson(ack, out);
  mqtt.publish(tAck.c_str(), out.c_str());
}

void cloudTask(void *arg) {
  (void)arg;
  uint32_t staTryMs = 0, mqttTryMs = 0, pubMs = 0;
  bool clockSet = false, staWas = false;
  mqtt.setCallback(onMqtt);
  mqtt.setBufferSize(1024);
  mqtt.setKeepAlive(20);
  mqtt.setSocketTimeout(5);
  for (;;) {
    uint32_t now = millis();
    if (netReload) {
      netReload = false;
      if (mqtt.connected()) mqtt.disconnect();
      gCloud = false;
      net = copyCfg();
      tState = "agronova/" + net.id + "/state";
      tStatus = "agronova/" + net.id + "/status";
      tCmd = "agronova/" + net.id + "/cmd";
      tAck = "agronova/" + net.id + "/ack";
      WiFi.disconnect(false, false);
      gStaReason = 0;
      staTryMs = now - 3600000UL;        // try to join right away
      mqttTryMs = 0;
    }

    bool sta = WiFi.status() == WL_CONNECTED;
    if (sta != staWas) {
      staWas = sta;
      if (sta) DBG("[Internet] joined %s | IP %s | hotspot still at %s\n", net.ssid.c_str(),
                   WiFi.localIP().toString().c_str(), WiFi.softAPIP().toString().c_str());
      else DBG("[Internet] not connected\n");
    }

    // Join the internet Wi-Fi. Each try makes the radio search all channels, which
    // briefly disturbs the hotspot, so retry less often while someone uses it.
    uint32_t retry = WiFi.softAPgetStationNum() ? 30000UL : 15000UL;
    if (gStaKick) {
      gStaKick = false;
      staTryMs = now - retry;
    }
    if (!sta && !gScanBusy && net.ssid.length() && (uint32_t)(now - staTryMs) >= retry) {
      staTryMs = now;
      WiFi.disconnect(false, false);    // end any half-finished try first
      delay(100);
      DBG("[Internet] joining %s...\n", net.ssid.c_str());
      WiFi.begin(net.ssid.c_str(), net.pass.c_str());
    }

    if (sta && !clockSet) {
      configTime(0, 0, "pool.ntp.org", "time.google.com");
      clockSet = true;
    }

    if (sta && !mqtt.connected() && (uint32_t)(now - mqttTryMs) >= 5000) {
      mqttTryMs = now;
      if (net.port == 8883) {
        tlsClient.setInsecure();         // encrypted; commands are still checked with the robot key
        mqtt.setClient(tlsClient);
      } else {
        mqtt.setClient(plainClient);
      }
      mqtt.setServer(net.host.c_str(), net.port);
      String clientId = "agronova-" + net.id + "-" + randomHex(2);
      bool ok = net.user.length()
        ? mqtt.connect(clientId.c_str(), net.user.c_str(), net.mpass.c_str(), tStatus.c_str(), 0, true, "{\"online\":false}")
        : mqtt.connect(clientId.c_str(), tStatus.c_str(), 0, true, "{\"online\":false}");
      if (ok) {
        mqtt.publish(tStatus.c_str(), "{\"online\":true}", true);
        mqtt.subscribe(tCmd.c_str());
        DBG("[Website] linked via %s:%u | robot ID %s\n", net.host.c_str(), net.port, net.id.c_str());
        pubMs = 0;
      } else {
        DBG("[Website] broker connect failed, state %d\n", mqtt.state());
      }
    }

    if (mqtt.connected()) {
      gCloud = true;
      mqtt.loop();
      bool armed;
      portENTER_CRITICAL(&dataMux);
      armed = webArmed;
      portEXIT_CRITICAL(&dataMux);
      uint32_t every = armed ? 300 : 1000;     // faster updates while the website drives
      uint32_t at = gPublishAt;
      if ((uint32_t)(now - pubMs) >= every || (at && (int32_t)(now - at) >= 0)) {
        pubMs = now;
        gPublishAt = 0;
        String state = cloudState();
        mqtt.publish(tState.c_str(), state.c_str());
      }
    } else {
      gCloud = false;
    }
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

// ======================= CONTROL LOGIC =======================
bool readSource(uint32_t nowUs, uint32_t nowMs) {
  static bool lastWifi = false;

  // RC is the master. No remote signal = full stop, source goes back to REMOTE.
  if (!readRemote(nowUs, nowMs)) {
    gRcAlive = false;
    webDisarm();
    webWantsWifi = false;
    gSrcWifi = false;
    lastWifi = false;
    return false;
  }
  gRcAlive = true;

  bool wantWifi = webWantsWifi;         // chosen on the web page
  if (wantWifi != lastWifi) {           // source changed: clean hand-over
    lastWifi = wantWifi;
    stopFarm();
    prevMode = 0;
    prevFunc = 0;
    webDisarm();                        // website must be armed again by hand
  }
  gSrcWifi = wantWifi;

  if (!wantWifi) {
    webDisarm();                        // website can never pre-arm while RC drives
    return true;                        // srcCmd already filled by readRemote()
  }
  return readWeb(nowMs);                // WiFi drives (false until ARM WEBSITE pressed)
}

void runFarm(uint32_t nowMs) {
  if (sel.mode != prevMode) {
    stopFarm();
    prevMode = sel.mode;
    prevFunc = sel.functionPos;
    seedMiddleMs = nowMs;
  }
  if (sel.functionPos != prevFunc) {
    prevFunc = sel.functionPos;
    seedDone = false;
    if (sel.functionPos == POS_2) seedMiddleMs = nowMs;
  }

  if (!active || sel.mode != POS_2) {
    if (seedActive || waterActive) stopFarm();
    return;
  }

  if (seedActive && (uint32_t)(nowMs - seedStartMs) >= SEED_PULSE_MS) seedActive = false;

  if (sel.functionPos == POS_2 && !seedActive && !seedDone &&
      (uint32_t)(nowMs - seedMiddleMs) >= SEED_CONFIRM_MS) {
    seedActive = true;
    seedDone = true;
    seedStartMs = nowMs;
    seedServoTrigger = true;            // fire the seed servo once
  }
  waterActive = (sel.functionPos == POS_3);
}

// Seed servo: 0 -> 30 deg, wait 200 ms, back to 0, wait 200 ms
void runSeedServo(uint32_t nowMs) {
  if (seedServoState == 0) {
    if (seedServoTrigger) {
      seedServoTrigger = false;
      servoWritePin(SEED_SERVO_PIN, SEED_SERVO_DROP_DEG);
      seedServoState = 1;
      seedServoMs = nowMs;
    }
  } else if (seedServoState == 1) {
    if ((uint32_t)(nowMs - seedServoMs) >= SEED_SERVO_WAIT_MS) {
      servoWritePin(SEED_SERVO_PIN, SEED_SERVO_REST_DEG);
      seedServoState = 2;
      seedServoMs = nowMs;
    }
  } else {
    if ((uint32_t)(nowMs - seedServoMs) >= SEED_SERVO_WAIT_MS) {
      seedServoState = 0;
    }
  }
}

void runArm(uint32_t nowMs) {
  // Follow commands only in ARM mode. Otherwise (other mode, stop, link lost) hold position.
  if (active && sel.mode == POS_3) {
    int want[3] = {sel.arm1, sel.arm2, sel.arm3};
    for (int i = 0; i < 3; i++) {
      armTgt[i] = constrain(want[i], ARM_DEG_LOW[i], ARM_DEG_HIGH[i]);
    }
  }
  if ((uint32_t)(nowMs - lastArmMs) >= ARM_STEP_MS) {
    lastArmMs = nowMs;
    for (int i = 0; i < 3; i++) {
      if (armCur[i] == armTgt[i]) continue;
      if (armCur[i] < armTgt[i]) armCur[i]++;
      else armCur[i]--;
      armServoWrite(i, armCur[i]);
    }
  }
}

void runOutputs() {
  int left = 0, right = 0;
  bool in1 = false, in2 = false, in3 = false, in4 = false;
  bool relayWater = false, relayAux = false, stepRun = false;

  if (active) {
    if (sel.mode == POS_1 && sel.throttle > 2) {
      float scale = sel.throttle / 100.0f;
      left  = (int)((sel.drive + sel.steer) * scale);
      right = (int)((sel.drive - sel.steer) * scale);
    }
    if (sel.mode == POS_2) {
      if (sel.height > 65) in1 = true;
      else if (sel.height < 25) in2 = true;
      if (drillMotorSpeed(sel.drill) > 0) in3 = true;
      relayWater = waterActive;
      relayAux = seedActive;
      stepRun = seedActive;
    }
  }

  left = constrain(left, -100, 100);
  right = constrain(right, -100, 100);
  if (left != lastLeft) {
    setBts(BTS_L_RPWM_CH, BTS_L_LPWM_CH, left);
    lastLeft = left;
  }
  if (right != lastRight) {
    setBts(BTS_R_RPWM_CH, BTS_R_LPWM_CH, right);
    lastRight = right;
  }

  digitalWrite(L298_IN1, in1 ? HIGH : LOW);
  digitalWrite(L298_IN2, in2 ? HIGH : LOW);
  digitalWrite(L298_IN3, in3 ? HIGH : LOW);
  digitalWrite(L298_IN4, in4 ? HIGH : LOW);
  writeRelay(RELAY_WATER_PIN, relayWater);
  writeRelay(RELAY_AUX_PIN, relayAux);

  if (stepRun != lastStep) {
    ledcWriteChannel(STEPPER_CH, stepRun ? 128 : 0);
    lastStep = stepRun;
  }
}

void publishStatus() {
  Status s;
  s.active = active;
  s.mode = sel.mode;
  s.seed = seedActive;
  s.water = waterActive;
  s.drillSpeed = (active && sel.mode == POS_2) ? drillMotorSpeed(sel.drill) : 0;
  for (int i = 0; i < 3; i++) s.arm[i] = armCur[i];
  portENTER_CRITICAL(&dataMux);
  gStatus = s;
  portEXIT_CRITICAL(&dataMux);
}

void controlTask(void *arg) {
  (void)arg;
  TickType_t wake = xTaskGetTickCount();
#if DEBUG_SERIAL
  uint32_t lastDbg = 0;
#endif
  for (;;) {
    uint32_t nowMs = millis();
    uint32_t nowUs = micros();

    bool ok = readSource(nowUs, nowMs);
    if (ok != active) {
      stopFarm();
      active = ok;
      prevMode = 0;
      prevFunc = 0;
    }
    sel = ok ? srcCmd : SAFE;

    runFarm(nowMs);
    runSeedServo(nowMs);
    runArm(nowMs);
    runOutputs();
    publishStatus();

#if DEBUG_SERIAL
    if ((uint32_t)(nowMs - lastDbg) >= 500) {
      lastDbg = nowMs;
      DBG("[%s|%s] mode %d st %+d dr %+d th %d h %d dl %+d f %d arm %d/%d/%d seed %d water %d | IP %s clients %d\n",
          active ? "ON" : "OFF", gSrcWifi ? "WIFI" : "RC", sel.mode, sel.steer, sel.drive,
          sel.throttle, sel.height, sel.drill, sel.functionPos, armCur[0], armCur[1], armCur[2],
          seedActive, waterActive, WiFi.softAPIP().toString().c_str(), (int)WiFi.softAPgetStationNum());
      debugReceiver(nowUs);
    }
#endif
    vTaskDelayUntil(&wake, pdMS_TO_TICKS(CONTROL_MS));
  }
}

// ======================= SETUP =======================
void setup() {
#if DEBUG_SERIAL
  Serial.begin(115200);
#endif

  // Safe output levels first
  digitalWrite(RELAY_WATER_PIN, RELAY_ACTIVE_LOW ? HIGH : LOW);
  digitalWrite(RELAY_AUX_PIN, RELAY_ACTIVE_LOW ? HIGH : LOW);
  pinMode(RELAY_WATER_PIN, OUTPUT);
  pinMode(RELAY_AUX_PIN, OUTPUT);
  writeRelay(RELAY_WATER_PIN, false);
  writeRelay(RELAY_AUX_PIN, false);

  const uint8_t l298[4] = {L298_IN1, L298_IN2, L298_IN3, L298_IN4};
  for (int i = 0; i < 4; i++) {
    digitalWrite(l298[i], LOW);
    pinMode(l298[i], OUTPUT);
  }

  for (int i = 0; i < 3; i++) {
    ledcAttachChannel(ARM_SERVO_PIN[i], SERVO_HZ, SERVO_BITS, ARM_SERVO_CH[i]);
    armServoWrite(i, armCur[i]);
  }

  // Seed servo on GPIO 27, starts at rest angle
  ledcAttachChannel(SEED_SERVO_PIN, SERVO_HZ, SERVO_BITS, SEED_SERVO_CH);
  servoWritePin(SEED_SERVO_PIN, SEED_SERVO_REST_DEG);

  ledcAttachChannel(BTS_L_RPWM, MOTOR_PWM_HZ, MOTOR_PWM_BITS, BTS_L_RPWM_CH);
  ledcAttachChannel(BTS_L_LPWM, MOTOR_PWM_HZ, MOTOR_PWM_BITS, BTS_L_LPWM_CH);
  ledcAttachChannel(BTS_R_RPWM, MOTOR_PWM_HZ, MOTOR_PWM_BITS, BTS_R_RPWM_CH);
  ledcAttachChannel(BTS_R_LPWM, MOTOR_PWM_HZ, MOTOR_PWM_BITS, BTS_R_LPWM_CH);
  setBts(BTS_L_RPWM_CH, BTS_L_LPWM_CH, 0);
  setBts(BTS_R_RPWM_CH, BTS_R_LPWM_CH, 0);

  ledcAttachChannel(STEPPER_STEP_PIN, STEPPER_HZ, 8, STEPPER_CH);
  ledcWriteChannel(STEPPER_CH, 0);

  for (int i = 0; i < NUM_CH; i++) {
    pinMode(RX_PINS[i], INPUT);
    attachInterruptArg(RX_PINS[i], rxIsr, (void *)(uintptr_t)i, CHANGE);
  }

  // Settings for the internet Wi-Fi and the live website (saved on /wifi)
  cfgLock = xSemaphoreCreateMutex();
  loadCfg();

  // WiFi AP is always on; it only gets control when WEBSITE is chosen on the page.
  // AP + STA: the robot can also join an internet Wi-Fi for the live website.
  WiFi.persistent(false);
  WiFi.mode(WIFI_AP_STA);
  WiFi.setAutoReconnect(false);   // cloudTask retries gently so the hotspot stays steady
  WiFi.onEvent(onWifiEvent);
  WiFi.setSleep(false);
  WiFi.softAPConfig(AP_IP, AP_GATEWAY, AP_SUBNET);
  WiFi.softAP(AP_SSID, AP_PASSWORD, 6, 0, 4);
  dnsServer.start(53, "*", WiFi.softAPIP());

  server.on("/", HTTP_GET, handleRoot);
  server.on("/s", HTTP_GET, handleStatus);
  server.on("/m", HTTP_POST, handleMode);
  server.on("/a", HTTP_POST, handleArm);
  server.on("/x", HTTP_POST, handleStop);
  server.on("/c", HTTP_POST, handleCtrl);
  server.on("/wifi", HTTP_GET, handleWifiPage);
  server.on("/i", HTTP_GET, handleInfo);
  server.on("/wifi/scan", HTTP_GET, handleScan);
  server.on("/wifi/save", HTTP_POST, handleWifiSave);
  server.on("/wifi/forget", HTTP_POST, handleWifiForget);
  server.on("/wifi/newkey", HTTP_POST, handleNewKey);
  server.onNotFound(handleNotFound);
  server.begin();

  DBG("\n[WiFi] AP started | SSID %s | password %s | open http://%s/\n",
      AP_SSID, AP_PASSWORD, WiFi.softAPIP().toString().c_str());
  {
    NetCfg c = copyCfg();
    DBG("[Website] robot ID %s | internet Wi-Fi: %s | setup page http://%s/wifi\n",
        c.id.c_str(), c.ssid.length() ? c.ssid.c_str() : "(not set)", WiFi.softAPIP().toString().c_str());
  }

  xTaskCreatePinnedToCore(webTask, "web", 8192, NULL, 2, NULL, 0);
  xTaskCreatePinnedToCore(controlTask, "ctrl", 6144, NULL, 5, NULL, 1);
  xTaskCreatePinnedToCore(cloudTask, "cloud", 12288, NULL, 1, NULL, 0);

  // Arduino loopTask is not needed any more: free its stack
  vTaskDelete(NULL);
}

void loop() {
  vTaskDelay(pdMS_TO_TICKS(1000));
}
