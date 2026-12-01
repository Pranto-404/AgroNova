// AgroNova robot protocol shared by the dashboard, the simulator and the tests.
// The ESP32 firmware in firmware/AgroNova and firmware/AgroNovaSensors implements the same message shapes.

export const DEFAULT_BROKER = "wss://broker.hivemq.com:8884/mqtt";
export const TOPIC_ROOT = "agronova";

export const topics = id => ({
  state: `${TOPIC_ROOT}/${id}/state`,
  status: `${TOPIC_ROOT}/${id}/status`,
  cmd: `${TOPIC_ROOT}/${id}/cmd`,
  ack: `${TOPIC_ROOT}/${id}/ack`,
});

// Sensor fields reported in state.s. [label, unit, decimals, chart min, chart max]
export const SENSORS = {
  soilMoisture: ["Soil moisture", "%", 1, 0, 100],
  soilTemp: ["Soil temperature", "°C", 1, 0, 50],
  soilPH: ["Soil pH", "pH", 1, 3, 10],
  soilEC: ["Soil EC", "µS/cm", 0, 0, 2000],
  n: ["Nitrogen (N)", "mg/kg", 0, 0, 200],
  p: ["Phosphorus (P)", "mg/kg", 0, 0, 200],
  k: ["Potassium (K)", "mg/kg", 0, 0, 300],
  airTemp: ["Air temperature", "°C", 1, 0, 50],
  humidity: ["Air humidity", "%", 0, 0, 100],
  distance: ["Obstacle distance", "cm", 0, 0, 300],
  battery: ["Battery", "V", 2, 9, 13],
};

export const ARM_JOINTS = ["base", "shoulder", "elbow", "grip"];
export const ARM_POSES = {
  home: { base: 90, shoulder: 120, elbow: 150, grip: 40 },
  reach: { base: 90, shoulder: 60, elbow: 90, grip: 40 },
  pick: { base: 90, shoulder: 45, elbow: 70, grip: 110 },
  drop: { base: 160, shoulder: 80, elbow: 110, grip: 40 },
};

// AgroNova RC firmware (the team's RC + website rover, firmware/AgroNova).
// One control frame carries every value, in this order, with these limits.
// They match handleCtrl()/doCtrl() in the firmware.
export const RC_FIELDS = ["mode", "steer", "drive", "throttle", "height", "drill", "func", "arm1", "arm2", "arm3"];
export const RC_LIMITS = [[1, 3], [-100, 100], [-100, 100], [0, 100], [0, 100], [-100, 100], [1, 3], [0, 180], [100, 180], [100, 180]];
export const RC_SAFE = { mode: 1, steer: 0, drive: 0, throttle: 0, height: 0, drill: 0, func: 1, arm1: 100, arm2: 100, arm3: 100 };
export const RC_MODES = ["", "DRIVE", "FARM", "ARM"];
export const rcFrame = values => RC_FIELDS.map((field, index) => {
  const [min, max] = RC_LIMITS[index];
  return Math.min(max, Math.max(min, Math.round(Number(values[field]) || 0)));
});

const ID_RE = /^[a-z0-9]{6,16}$/;
const KEY_RE = /^[a-f0-9]{32}$/;

export const isRobotId = value => ID_RE.test(value);
export const isRobotKey = value => KEY_RE.test(value);

export function normalizeId(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}
export function normalizeKey(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-f0-9]/g, "");
}

// Pairing link fragment: #pair=<id>.<key>[&broker=<url>]
// The fragment never leaves the browser, so the key is not sent to the web server.
export function buildPairingFragment(id, key, broker) {
  let fragment = `pair=${id}.${key}`;
  if (broker && broker !== DEFAULT_BROKER) fragment += `&broker=${encodeURIComponent(broker)}`;
  return fragment;
}

export function parsePairing(text) {
  const raw = String(text || "").trim();
  const hash = raw.includes("#") ? raw.slice(raw.indexOf("#") + 1) : raw;
  const params = new URLSearchParams(hash);
  const pair = params.get("pair");
  if (!pair) return null;
  const [id, key] = pair.split(".").map((part, index) => index ? normalizeKey(part) : normalizeId(part));
  if (!isRobotId(id) || !isRobotKey(key)) return null;
  const broker = params.get("broker");
  return { id, key, broker: broker && /^wss?:\/\//.test(broker) ? broker : DEFAULT_BROKER };
}

const hex = buffer => [...new Uint8Array(buffer)].map(byte => byte.toString(16).padStart(2, "0")).join("");

// HMAC-SHA256 over the exact payload string. The key is the 32-character hex text itself
// (used as ASCII bytes) so the firmware can verify without converting it.
export async function hmacHex(key, payload) {
  const encoder = new TextEncoder();
  const cryptoKey = await globalThis.crypto.subtle.importKey("raw", encoder.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await globalThis.crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(payload)));
}

let lastSeq = 0;
let counter = 0;
export function nextSeq(now = Date.now()) {
  lastSeq = Math.max(now, lastSeq + 1);
  return lastSeq;
}

export function makeCommand(command, now = Date.now()) {
  return { ...command, seq: nextSeq(now), id: (++counter).toString(36) };
}

export async function signCommand(key, command) {
  const p = JSON.stringify(command);
  return JSON.stringify({ p, s: await hmacHex(key, p) });
}

export async function verifyEnvelope(key, text) {
  const { p, s } = JSON.parse(text);
  if (typeof p !== "string" || typeof s !== "string") return null;
  if (await hmacHex(key, p) !== s.toLowerCase()) return null;
  return JSON.parse(p);
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Converts a joystick position (x: turn, y: forward, both -1..1) to wheel speeds.
export function mixDrive(x, y, speed = 1) {
  let left = y + x;
  let right = y - x;
  const scale = Math.max(1, Math.abs(left), Math.abs(right));
  left = clamp(left / scale, -1, 1) * speed;
  right = clamp(right / scale, -1, 1) * speed;
  return { l: Math.round(left * 100) / 100, r: Math.round(right * 100) / 100 };
}

// Validates a command before it is sent. Mirrors the firmware's checks.
export function validateCommand(command) {
  const { c } = command;
  const inRange = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
  switch (c) {
    case "ping": case "stop": case "plant": return true;
    case "estop": return typeof command.on === "boolean";
    case "drive": return inRange(command.l, -1, 1) && inRange(command.r, -1, 1);
    case "drill": return ["down", "up", "stop"].includes(command.a);
    case "auger": case "brush": return typeof command.on === "boolean";
    case "seed": return Number.isInteger(command.n) && inRange(command.n, 1, 10);
    case "pump": return typeof command.on === "boolean" && (command.ms === undefined || inRange(command.ms, 0, 120000));
    case "arm": return ARM_JOINTS.includes(command.j) && inRange(command.v, 0, 180);
    case "armPose": return Object.hasOwn(ARM_POSES, command.pose);
    case "auto": return typeof command.irrigate === "boolean" && inRange(command.threshold, 5, 90);
    case "camera": return typeof command.url === "string" && command.url.length <= 200;
    case "rcSrc": return command.src === 0 || command.src === 1;
    case "rcArm": case "rcStop": return true;
    case "rcCtrl": return Array.isArray(command.v) && command.v.length === RC_FIELDS.length &&
      command.v.every((value, index) => Number.isInteger(value) && inRange(value, ...RC_LIMITS[index]));
    default: return false;
  }
}

// Picks how a camera URL can be shown inside a page served from `pageProtocol`.
export function cameraPlan(url, pageProtocol = "https:") {
  if (!url) return { kind: "none" };
  let parsed;
  try { parsed = new URL(url); } catch { return { kind: "invalid" }; }
  if (!["http:", "https:"].includes(parsed.protocol)) return { kind: "unsupported", url };
  const blocked = pageProtocol === "https:" && parsed.protocol === "http:";
  const path = parsed.pathname.toLowerCase();
  const isGo2rtc = path === "/" || path.endsWith("/stream.html") || parsed.port === "1984" || parsed.port === "1990";
  const isImage = /mjpe?g|stream|snapshot|\.jpg|video|capture|cgi/.test(path + parsed.search) && !isGo2rtc;
  if (blocked) return { kind: "blocked", url };
  if (isGo2rtc) {
    const base = path.endsWith("/stream.html") ? url : new URL("stream.html?src=agronova&mode=webrtc,mse,mjpeg", parsed.href.endsWith("/") ? parsed.href : parsed.href + "/").href;
    return { kind: "frame", url: base };
  }
  return { kind: isImage ? "image" : "frame", url };
}

export const camTopic = id => `${TOPIC_ROOT}/${id}/cam`;

// The camera launcher publishes its current bridge address (which changes on every
// start) as a retained MQTT message. Accept only tunnel or local-network addresses,
// so a stranger on the public broker cannot point the page at another site.
export function cameraFromMessage(payload) {
  let text = String(payload ?? "").trim();
  if (text.startsWith("{")) {
    try { text = String(JSON.parse(text).url ?? ""); } catch { return ""; }
  }
  let url;
  try { url = new URL(text); } catch { return ""; }
  const host = url.hostname.toLowerCase();
  const tunnel = /(^|\.)(trycloudflare\.com|lhr\.life|localhost\.run)$/.test(host);
  const local = host === "localhost" || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
  if (url.protocol === "https:" && (tunnel || local)) return url.origin;
  if (url.protocol === "http:" && local) return url.origin;
  return "";
}

// With the robot key saved, also require the launcher's signature:
// sig = HMAC-SHA256(key, "<url>|<t>") in lowercase hex.
export async function verifiedCamera(payload, key) {
  const origin = cameraFromMessage(payload);
  if (!origin || !key) return origin;
  let message;
  try { message = JSON.parse(String(payload)); } catch { return ""; }
  if (typeof message.sig !== "string" || message.t == null) return "";
  return (await hmacHex(key, `${message.url}|${message.t}`)) === message.sig.toLowerCase() ? origin : "";
}
