import "@fontsource/barlow-condensed/latin-700.css";
import "@fontsource-variable/inter/wght.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./site-controls.js";
import "./style.css";
import "./pages.css";
import "./dashboard.css";
import "./theme.css";
import "./motion.js";
import "./pilot.css";
import "./pilot.js";
import { watchCameraAddress } from "./camera-feed.js";
import {
  RC_MODES, RC_SAFE, ARM_JOINTS, DEFAULT_BROKER, SENSORS, rcFrame, cameraPlan, cameraFromMessage, makeCommand, mixDrive,
  normalizeId, normalizeKey, isRobotId, isRobotKey, parsePairing, validateCommand,
} from "./robot/protocol.js";
import { createDemoTransport, createLocalTransport, createMqttTransport } from "./robot/transports.js";

const $ = id => document.getElementById(id);
const store = {
  get(name) { try { return JSON.parse(localStorage.getItem(`agronova.${name}`)); } catch { return null; } },
  set(name, value) { try { localStorage.setItem(`agronova.${name}`, JSON.stringify(value)); } catch { /* private mode */ } },
};

let transport = null;
let mode = "online";
let lastState = null;
let lastStateAt = 0;
let linkKind = "idle";
const samples = [];
const pendingAcks = new Map();

// ---------- connection ----------
const tabs = [...document.querySelectorAll("[data-mode]")];
function chooseMode(next) {
  mode = next;
  for (const tab of tabs) tab.setAttribute("aria-selected", String(tab.dataset.mode === next));
  for (const panel of document.querySelectorAll("[data-panel]")) panel.hidden = panel.dataset.panel !== next;
}
for (const tab of tabs) tab.addEventListener("click", () => chooseMode(tab.dataset.mode));

const pillText = {
  idle: "Not connected", connecting: "Connecting", broker: "Waiting for robot", robot: "Robot online",
  "robot-offline": "Robot offline", offline: "No internet", error: "Error", stale: "Robot not responding",
};
function setLink(kind, detail) {
  linkKind = kind;
  const pill = $("link-pill");
  pill.dataset.state = kind;
  pill.textContent = pillText[kind] || kind;
  if (detail) $("link-detail").textContent = detail;
  document.getElementById("console").dataset.connected = String(kind === "robot");
}

const handlers = {
  onState(state) {
    lastState = state;
    lastStateAt = Date.now();
    if (linkKind !== "robot") setLink("robot", `Receiving live data from ${state.id || "robot"}.`);
    setRobotKind(state.kind === "agronova-rc" ? "rc" : "sensors");
    if (state.kind === "agronova-rc") renderRc(state);
    else render(state);
  },
  onAck(ack) {
    const sent = pendingAcks.get(ack.id);
    pendingAcks.delete(ack.id);
    const c = ack.c || sent?.c;
    if (c === "rcArm" && ack.ok) rcSetArmed(true);
    if (c === "rcCtrl" && !ack.ok) {
      rcSetArmed(false);
      if (Date.now() - rcCtrlWarnAt < 3000) return;   // control frames repeat 5 times a second
      rcCtrlWarnAt = Date.now();
    }
    log(ack.ok ? "ok" : "warn", `${label(c)}: ${ack.ok ? "done" : ack.msg || "refused"}`);
  },
  onLink: setLink,
};

async function start(next) {
  stop(false);
  transport = next;
  $("disconnect").disabled = false;
  try {
    await transport.connect();
  } catch (error) {
    setLink("error", error.message);
    transport = null;
    $("disconnect").disabled = true;
  }
}
function stop(announce = true) {
  rcSetArmed(false);
  transport?.close();
  transport = null;
  lastState = null;
  $("disconnect").disabled = true;
  if (announce) setLink("idle", "Disconnected.");
}
$("disconnect").addEventListener("click", () => { store.set("auto", false); stop(); });

$("form-online").addEventListener("submit", event => {
  event.preventDefault();
  const id = normalizeId($("robot-id").value);
  const key = normalizeKey($("robot-key").value);
  if (!isRobotId(id)) return setLink("error", "Robot ID should be 6–16 letters/numbers, as shown on the robot panel.");
  if (!isRobotKey(key)) return setLink("error", "Robot key should be 32 characters (0–9, a–f), as shown on the robot panel.");
  const broker = $("robot-broker").value.trim() || DEFAULT_BROKER;
  const username = $("robot-user").value.trim();
  const password = $("robot-pass").value;
  store.set("online", { id, key, broker, username });
  followCameraFeed();
  store.set("auto", "online");
  start(createMqttTransport({ id, key, broker, username, password }, handlers));
});

// Robot IP mode. Browsers do not let an https:// page talk to a local http://
// address, so on the live site "Connect" opens the robot's own panel (served by
// the robot itself, like the old "Enter your IP" page). On an http:// page the
// dashboard connects in place.
$("form-local").addEventListener("submit", event => {
  event.preventDefault();
  const host = $("robot-host").value.trim().replace(/\/+$/, "") || "192.168.4.1";
  store.set("local", { host });
  if (location.protocol === "http:") {
    start(createLocalTransport({ host, key: store.get("online")?.key }, handlers));
    return;
  }
  const url = /^https?:\/\//.test(host) ? host : `http://${host}`;
  setLink("idle", `Opened the robot panel at ${url} in a new tab.`);
  if (!window.open(url, "_blank")) location.href = url;
});
$("demo-start").addEventListener("click", () => start(createDemoTransport({}, handlers)));
$("demo-rc").addEventListener("click", () => start(createDemoTransport({ robot: "rc" }, handlers)));


// ---------- commands ----------
const names = {
  drive: "Drive", stop: "Stop all", estop: "Emergency stop", drill: "Drill", auger: "Auger", seed: "Seed drop",
  pump: "Pump", brush: "Brushes", arm: "Arm", armPose: "Arm pose", auto: "Auto-watering", plant: "Plant sequence",
  camera: "Camera address", ping: "Ping",
  rcSrc: "Control source", rcArm: "Arm website", rcStop: "Stop all", rcCtrl: "Control",
};
const label = c => names[c] || c || "Command";

async function send(command, { quiet = false } = {}) {
  if (!transport) { log("warn", "Connect to a robot first."); return; }
  if (!validateCommand(command)) { log("warn", `${label(command.c)}: invalid values`); return; }
  const full = makeCommand(command);
  try {
    await transport.send(full);
    if (!quiet) {
      pendingAcks.set(full.id, full);
      log("info", `${label(command.c)} sent`);
    }
  } catch (error) {
    if (!quiet) log("warn", `${label(command.c)}: ${error.message}`);
  }
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-cmd]");
  if (button) send(JSON.parse(button.dataset.cmd));
  const toggle = event.target.closest("[data-toggle]");
  if (toggle) {
    const key = toggle.dataset.toggle;
    send({ c: key, on: !(lastState?.a?.[key]) });
  }
});

$("estop").addEventListener("click", () => {
  const active = $("estop").getAttribute("aria-pressed") === "true";
  send({ c: "estop", on: !active });
});

const threshold = $("threshold");
threshold.addEventListener("input", () => { $("threshold-out").textContent = `${threshold.value}%`; });
const sendAuto = () => send({ c: "auto", irrigate: $("auto-irrigate").checked, threshold: Number(threshold.value) });
threshold.addEventListener("change", sendAuto);
$("auto-irrigate").addEventListener("change", sendAuto);

// Arm sliders
const armHost = $("arm-sliders");
const armInputs = Object.fromEntries(ARM_JOINTS.map(joint => {
  const wrap = document.createElement("label");
  wrap.className = "slider";
  const out = document.createElement("output");
  const input = Object.assign(document.createElement("input"), { type: "range", min: 0, max: 180, value: 90 });
  wrap.append(joint[0].toUpperCase() + joint.slice(1) + " ", out, input);
  out.textContent = "90°";
  let timer;
  input.addEventListener("input", () => {
    out.textContent = `${input.value}°`;
    input.dataset.dragging = "1";
    clearTimeout(timer);
    timer = setTimeout(() => send({ c: "arm", j: joint, v: Number(input.value) }, { quiet: true }), 60);
  });
  input.addEventListener("change", () => { delete input.dataset.dragging; send({ c: "arm", j: joint, v: Number(input.value) }); });
  armHost.append(wrap);
  return [joint, { input, out }];
}));

// ---------- driving ----------
const speed = $("speed");
speed.addEventListener("input", () => { $("speed-out").textContent = `${speed.value}%`; });
let driveVector = { x: 0, y: 0 };
let driveTimer = 0;
function driveTick() {
  const { l, r } = mixDrive(driveVector.x, driveVector.y, Number(speed.value) / 100);
  send({ c: "drive", l, r }, { quiet: true });
}
function setDrive(x, y) {
  if (robotKind === "rc") { rcStick(x, y); return; }
  driveVector = { x, y };
  const moving = x !== 0 || y !== 0;
  if (moving && !driveTimer) { driveTick(); driveTimer = setInterval(driveTick, 200); }
  if (!moving && driveTimer) { clearInterval(driveTimer); driveTimer = 0; driveTick(); }
  else if (moving) driveTick();
}
for (const button of document.querySelectorAll("[data-drive]")) {
  const [x, y] = button.dataset.drive.split(",").map(Number);
  button.addEventListener("pointerdown", event => { button.setPointerCapture(event.pointerId); setDrive(x, y); });
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) button.addEventListener(type, () => setDrive(0, 0));
}
const joystick = $("joystick");
const knob = $("joy-knob");
function joyMove(event) {
  const box = joystick.getBoundingClientRect();
  const radius = box.width / 2;
  let x = (event.clientX - box.left - radius) / radius;
  let y = (event.clientY - box.top - radius) / radius;
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  knob.style.transform = `translate(${x * radius * .6}px, ${y * radius * .6}px)`;
  setDrive(Math.round(x * 100) / 100, Math.round(-y * 100) / 100);
}
joystick.addEventListener("pointerdown", event => { joystick.setPointerCapture(event.pointerId); joyMove(event); });
joystick.addEventListener("pointermove", event => { if (joystick.hasPointerCapture(event.pointerId)) joyMove(event); });
for (const type of ["pointerup", "pointercancel"]) joystick.addEventListener(type, () => { knob.style.transform = ""; setDrive(0, 0); });
const keys = new Set();
const keyMap = { w: [0, 1], arrowup: [0, 1], s: [0, -1], arrowdown: [0, -1], a: [-1, 0], arrowleft: [-1, 0], d: [1, 0], arrowright: [1, 0] };
function keyDrive() {
  let x = 0, y = 0;
  for (const key of keys) { x += keyMap[key][0]; y += keyMap[key][1]; }
  setDrive(Math.max(-1, Math.min(1, x)), Math.max(-1, Math.min(1, y)));
}
window.addEventListener("keydown", event => {
  const key = event.key.toLowerCase();
  if (event.target.closest("input, select, textarea") || !keyMap[key] || event.repeat) return;
  event.preventDefault();
  keys.add(key);
  keyDrive();
});
window.addEventListener("keyup", event => {
  if (keys.delete(event.key.toLowerCase())) keyDrive();
});
window.addEventListener("blur", () => { keys.clear(); setDrive(0, 0); });

// ---------- camera ----------
// The camera launcher can open dashboard.html?cam=<tunnel link>; remember that link.
const camParam = cameraFromMessage(new URLSearchParams(location.search).get("cam"));
if (camParam) {
  store.set("camera", camParam);
  store.set("cameraLive", camParam);
}
let cameraUrl = store.get("camera") || "";
let cameraFromUser = Boolean(cameraUrl);
function showCamera(url) {
  const view = $("camera-view");
  const plan = cameraPlan(url, location.protocol);
  view.querySelector("img, iframe")?.remove();
  $("camera-empty").hidden = plan.kind === "image" || plan.kind === "frame";
  const open = $("camera-open");
  open.hidden = !url || plan.kind === "invalid";
  if (url) open.href = url;
  const tag = $("cam-tag");
  if (plan.kind === "image") {
    const img = Object.assign(document.createElement("img"), { src: plan.url, alt: "Live robot camera" });
    img.addEventListener("error", () => { tag.textContent = "Stream error"; });
    view.prepend(img);
    tag.textContent = "Live";
  } else if (plan.kind === "frame") {
    const frame = Object.assign(document.createElement("iframe"), { src: plan.url, title: "Live robot camera", allow: "autoplay; fullscreen" });
    view.prepend(frame);
    tag.textContent = "Live";
  } else if (plan.kind === "blocked") {
    $("camera-empty").textContent = "This is a local http:// address. Browsers block it inside an https:// page. Open it in a new tab, use the robot's own panel, or use the https address from the camera bridge.";
    tag.textContent = "Local only";
  } else if (plan.kind === "invalid" || plan.kind === "unsupported") {
    $("camera-empty").textContent = "Use an http(s) address. RTSP (rtsp://) needs the camera bridge first.";
    tag.textContent = "Check address";
  } else {
    tag.textContent = "No stream";
  }
}
$("camera-url").value = cameraUrl;
showCamera(cameraUrl);
// The camera launcher publishes its new tunnel address on every start; follow it.
let stopCameraFeed = () => {};
function followCameraFeed() {
  stopCameraFeed();
  stopCameraFeed = watchCameraAddress(origin => {
    cameraFromUser = true; // newer than the address the robot remembers
    if (origin === cameraUrl) return;
    cameraUrl = origin;
    store.set("camera", origin);
    $("camera-url").value = origin;
    showCamera(origin);
  });
}
followCameraFeed();
$("camera-form").addEventListener("submit", event => {
  event.preventDefault();
  cameraUrl = $("camera-url").value.trim();
  cameraFromUser = Boolean(cameraUrl);
  store.set("camera", cameraUrl);
  showCamera(cameraUrl);
});
$("camera-save").addEventListener("click", () => send({ c: "camera", url: $("camera-url").value.trim() }));

// ---------- sensors & rendering ----------
const sensorCards = Object.entries(SENSORS).map(([key, [title, unit, decimals]]) => {
  const card = document.createElement("div");
  card.className = "sensor";
  card.innerHTML = `<span></span><strong>—</strong><canvas width="120" height="28" aria-hidden="true"></canvas>`;
  card.querySelector("span").textContent = title;
  $("sensor-grid").append(card);
  return { key, unit, decimals, value: card.querySelector("strong"), spark: card.querySelector("canvas"), card };
});
const chartSelect = $("chart-field");
for (const [key, [title]] of Object.entries(SENSORS)) chartSelect.append(new Option(title, key));
chartSelect.addEventListener("change", drawChart);

function fmt(value, decimals, unit) {
  if (!Number.isFinite(value)) return "—";
  return `${value.toFixed(decimals)}${unit === "%" ? "%" : ` ${unit}`}`;
}
function spark(canvas, key) {
  const ctx = canvas.getContext("2d");
  const [, , , min, max] = SENSORS[key];
  const points = samples.slice(-60).map(row => row[key]).filter(Number.isFinite);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (points.length < 2) return;
  ctx.strokeStyle = "#d7fa57";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  points.forEach((value, index) => {
    const x = index / (points.length - 1) * canvas.width;
    const y = canvas.height - (Math.min(max, Math.max(min, value)) - min) / (max - min) * (canvas.height - 4) - 2;
    index ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
}
function drawChart() {
  const canvas = $("chart");
  const width = canvas.clientWidth * devicePixelRatio;
  const height = canvas.clientHeight * devicePixelRatio;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext("2d");
  const key = chartSelect.value;
  const [, unit, decimals] = SENSORS[key];
  const rows = samples.filter(row => Number.isFinite(row[key]));
  ctx.clearRect(0, 0, width, height);
  ctx.font = `${11 * devicePixelRatio}px "IBM Plex Mono", monospace`;
  ctx.fillStyle = "#9fb39d";
  if (rows.length < 2) { ctx.fillText("Waiting for data…", 12, 22 * devicePixelRatio); return; }
  const values = rows.map(row => row[key]);
  let min = Math.min(...values), max = Math.max(...values);
  if (max - min < 1e-6) { min -= 1; max += 1; }
  const pad = 28 * devicePixelRatio;
  ctx.strokeStyle = "#3b4f3e";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 3; i++) {
    const y = pad / 2 + (height - pad) * i / 3;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    ctx.fillText((max - (max - min) * i / 3).toFixed(decimals) + " " + unit, 6, y - 4);
  }
  const t0 = rows[0].t, t1 = rows.at(-1).t;
  ctx.strokeStyle = "#d7fa57";
  ctx.lineWidth = 2 * devicePixelRatio;
  ctx.beginPath();
  rows.forEach((row, index) => {
    const x = (row.t - t0) / Math.max(1, t1 - t0) * width;
    const y = pad / 2 + (height - pad) * (1 - (row[key] - min) / (max - min));
    index ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
  });
  ctx.stroke();
}
window.addEventListener("resize", drawChart);

function setFact(name, value) { document.querySelector(`[data-fact="${name}"]`).textContent = value; }
const duration = seconds => {
  if (!Number.isFinite(seconds)) return "—";
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60), s = seconds % 60;
  return h ? `${h}h ${m}m` : m ? `${m}m ${s}s` : `${s}s`;
};
const signal = rssi => !Number.isFinite(rssi) ? "—" : `${rssi} dBm · ${rssi > -60 ? "strong" : rssi > -72 ? "good" : "weak"}`;

let lastHistoryAt = 0;
function render(state) {
  const s = state.s || {};
  const a = state.a || {};
  setFact("id", state.id || "—");
  setFact("ip", state.ip ? `${state.ip}${state.host ? ` · ${state.host}` : ""}` : "—");
  setFact("rssi", signal(state.rssi));
  setFact("up", duration(state.up));
  setFact("fw", state.fw || "—");
  setFact("seen", new Date().toLocaleTimeString());

  const now = Date.now();
  if (now - lastHistoryAt >= 1000) {
    lastHistoryAt = now;
    samples.push({ t: now, ...s });
    if (samples.length > 3600) samples.shift();
    for (const card of sensorCards) spark(card.spark, card.key);
    drawChart();
  }
  for (const card of sensorCards) {
    card.value.textContent = fmt(s[card.key], card.decimals, card.unit);
    card.card.dataset.missing = String(!Number.isFinite(s[card.key]));
  }
  const lowSoil = Number.isFinite(s.soilMoisture) && a.auto && s.soilMoisture < a.auto.threshold;
  sensorCards[0].card.dataset.alert = String(Boolean(lowSoil));
  const nearObstacle = Number.isFinite(s.distance) && s.distance < 25;
  sensorCards.find(card => card.key === "distance").card.dataset.alert = String(nearObstacle);

  const moving = Math.abs(a.l || 0) + Math.abs(a.r || 0) > 0;
  $("drive-tag").textContent = a.estop ? "E-STOP" : nearObstacle ? "Obstacle!" : moving ? `L ${Math.round(a.l * 100)}% · R ${Math.round(a.r * 100)}%` : "Stopped";
  $("drill-tag").textContent = a.busy === "plant" ? "Planting…" : a.drill === "down" ? "Going down" : a.drill === "up" ? "Going up" : "Idle";
  $("drill-bar").style.width = `${a.drillPos || 0}%`;
  $("drill-text").textContent = `Depth ${Math.round(a.drillPos || 0)}% · Seeds planted ${a.seedCount || 0}`;
  $("pump-tag").textContent = a.pump ? "Pump ON" : "Pump off";
  $("brush-tag").textContent = a.brush ? "Spinning" : "Off";
  for (const button of document.querySelectorAll("[data-toggle]")) button.setAttribute("aria-pressed", String(Boolean(a[button.dataset.toggle])));
  const estop = $("estop");
  estop.setAttribute("aria-pressed", String(Boolean(a.estop)));
  estop.textContent = a.estop ? "E-STOP ACTIVE · tap to release" : "EMERGENCY STOP";
  if (a.auto && document.activeElement !== threshold) {
    $("auto-irrigate").checked = a.auto.irrigate;
    threshold.value = a.auto.threshold;
    $("threshold-out").textContent = `${a.auto.threshold}%`;
  }
  if (a.arm) {
    for (const joint of ARM_JOINTS) {
      const { input, out } = armInputs[joint];
      if (!input.dataset.dragging && Number.isFinite(a.arm[joint])) { input.value = a.arm[joint]; out.textContent = `${a.arm[joint]}°`; }
    }
    $("arm-tag").textContent = `Base ${a.arm.base}° · Grip ${a.arm.grip}°`;
  }
  // The robot shares the camera address saved on it, so a new phone gets the camera automatically.
  const robotCam = location.protocol === "https:" ? state.cam?.public || state.cam?.local : state.cam?.local || state.cam?.public;
  if (robotCam && !cameraFromUser && robotCam !== cameraUrl) {
    cameraUrl = robotCam;
    $("camera-url").value = robotCam;
    showCamera(robotCam);
  }
}

setInterval(() => {
  if (transport && linkKind === "robot" && Date.now() - lastStateAt > 6000) {
    setLink("stale", "No data from the robot for 6 s. Check its power and Wi-Fi.");
  }
}, 1000);

// ---------- AgroNova RC console (firmware/AgroNova) ----------
// Same flow as the robot's own page: choose WEBSITE, press ARM WEBSITE, then a
// control frame with every value goes out 5 times a second while armed.
let robotKind = "sensors";
let rcArmed = false;
let rcArmedAt = 0;
let rcCtrlWarnAt = 0;
let rcTimer = 0;
const rc = { ...RC_SAFE };
const rcCtl = () => document.querySelectorAll("#rc-console .rc-ctl");

function setRobotKind(kind) {
  if (kind === robotKind) return;
  robotKind = kind;
  document.body.dataset.robot = kind;
  $("rc-console").hidden = kind !== "rc";
  if (kind !== "rc") rcSetArmed(false);
}

function rcRefresh() {
  for (const button of document.querySelectorAll("[data-rc-mode]")) button.setAttribute("aria-pressed", String(Number(button.dataset.rcMode) === rc.mode));
  for (const view of document.querySelectorAll("[data-rc-view]")) view.hidden = Number(view.dataset.rcView) !== rc.mode;
  for (const button of document.querySelectorAll("[data-rc-func]")) button.setAttribute("aria-pressed", String(Number(button.dataset.rcFunc) === rc.func));
  for (const field of ["throttle", "height", "drill"]) { $(`rc-${field}`).value = rc[field]; $(`rc-${field}-out`).textContent = `${rc[field]}%`; }
  for (const field of ["arm1", "arm2", "arm3"]) { $(`rc-${field}`).value = rc[field]; $(`rc-${field}-out`).textContent = `${rc[field]}°`; }
  let move = rc.drive > 7 ? "FORWARD" : rc.drive < -7 ? "REVERSE" : "STOP";
  if (rc.steer < -7) move += " + LEFT"; else if (rc.steer > 7) move += " + RIGHT";
  $("rc-move").textContent = rc.throttle < 3 ? "STOPPED" : move;
  for (const control of rcCtl()) control.disabled = !rcArmed;
  $("rc-joy").dataset.locked = String(!rcArmed);
  $("rc-mode-tag").textContent = rcArmed ? RC_MODES[rc.mode] : "Locked";
}

function rcReset() {
  Object.assign(rc, RC_SAFE);
  // Start the arm sliders where the arm really is, so it does not jump.
  const angles = lastState?.a;
  if (Array.isArray(angles)) ["arm1", "arm2", "arm3"].forEach((field, index) => { rc[field] = Number(angles[index]) || rc[field]; });
  $("rc-knob").style.transform = "";
  rcRefresh();
}

function rcSendFrame() {
  if (rcArmed) send({ c: "rcCtrl", v: rcFrame(rc) }, { quiet: true });
}

function rcSetArmed(on) {
  if (on && !rcArmed) { rcReset(); rcArmedAt = Date.now(); }
  rcArmed = on;
  clearInterval(rcTimer);
  rcTimer = on ? setInterval(rcSendFrame, 200) : 0;
  if (on) rcSendFrame();
  if (!on) { keys.clear(); $("rc-knob").style.transform = ""; rc.steer = rc.drive = 0; }
  rcRefresh();
}

function rcStick(x, y) {
  if (!rcArmed || rc.mode !== 1) return;
  rc.steer = Math.round(x * 100);
  rc.drive = Math.round(y * 100);
  const radius = $("rc-joy").getBoundingClientRect().width / 2;
  $("rc-knob").style.transform = `translate(${x * radius * .6}px, ${-y * radius * .6}px)`;
  rcRefresh();
}

const rcJoy = $("rc-joy");
function rcJoyMove(event) {
  const box = rcJoy.getBoundingClientRect();
  const radius = box.width / 2;
  let x = (event.clientX - box.left - radius) / radius;
  let y = (event.clientY - box.top - radius) / radius;
  const length = Math.hypot(x, y);
  if (length > 1) { x /= length; y /= length; }
  rcStick(Math.round(x * 100) / 100, Math.round(-y * 100) / 100);
}
rcJoy.addEventListener("pointerdown", event => { if (!rcArmed) return; rcJoy.setPointerCapture(event.pointerId); rcJoyMove(event); });
rcJoy.addEventListener("pointermove", event => { if (rcJoy.hasPointerCapture(event.pointerId)) rcJoyMove(event); });
for (const type of ["pointerup", "pointercancel"]) rcJoy.addEventListener(type, () => rcStick(0, 0));

for (const button of document.querySelectorAll("[data-rc-mode]")) button.addEventListener("click", () => {
  if (!rcArmed) return;
  Object.assign(rc, { mode: Number(button.dataset.rcMode), func: 1, steer: 0, drive: 0, throttle: 0 });
  $("rc-knob").style.transform = "";
  rcRefresh();
});
for (const button of document.querySelectorAll("[data-rc-func]")) button.addEventListener("click", () => {
  if (!rcArmed) return;
  rc.func = Number(button.dataset.rcFunc);
  rcRefresh();
});
for (const input of document.querySelectorAll("#rc-console input[data-rc]")) input.addEventListener("input", () => {
  rc[input.dataset.rc] = Number(input.value);
  rcRefresh();
});

function rcSource(src) {
  rcSetArmed(false);
  send({ c: "rcSrc", src });
}
$("rc-src-rc").addEventListener("click", () => rcSource(0));
$("rc-src-web").addEventListener("click", () => rcSource(1));
$("rc-arm").addEventListener("click", () => send({ c: "rcArm" }));
$("rc-stop").addEventListener("click", () => { rcSetArmed(false); send({ c: "rcStop" }); });
document.addEventListener("visibilitychange", () => {
  if (document.hidden && rcArmed) { rcSetArmed(false); send({ c: "rcStop" }, { quiet: true }); }
});
window.addEventListener("pagehide", () => { if (rcArmed) send({ c: "rcStop" }, { quiet: true }); });

function renderRc(state) {
  setFact("id", state.id || "—");
  setFact("ip", [state.ip, state.host && `hotspot ${state.host}`].filter(Boolean).join(" · ") || "—");
  setFact("rssi", signal(state.rssi));
  setFact("up", duration(state.up));
  setFact("fw", state.fw || "—");
  setFact("seen", new Date().toLocaleTimeString());

  const rc = Boolean(state.rc), web = Boolean(state.sw), armedThere = Boolean(state.ar && state.sw);
  // The robot is the source of truth. Allow a moment after arming for its report to catch up.
  if (rcArmed && !armedThere && Date.now() - rcArmedAt > 1500) {
    rcSetArmed(false);
    log("warn", web ? "Website disarmed by the robot (link was too slow or STOP was pressed)." : "Control went back to the RC remote.");
  }
  $("rc-auth").textContent = !rc ? "NO REMOTE SIGNAL" : !web ? "RC REMOTE" : state.on ? "WEBSITE ACTIVE" : "SAFE IDLE";
  $("rc-rc").textContent = rc ? "Signal OK" : "No signal";
  $("rc-op").textContent = state.on ? RC_MODES[state.m] || "—" : "—";
  $("rc-cl").textContent = Number.isFinite(state.cl) ? String(state.cl) : "—";
  $("rc-src-tag").textContent = web ? "Website" : "Remote";
  $("rc-src-rc").setAttribute("aria-pressed", String(!web));
  $("rc-src-web").setAttribute("aria-pressed", String(web));
  $("rc-src-web").disabled = !rc && !web;
  $("rc-arm").disabled = !web || rcArmed;
  $("rc-arm").textContent = rcArmed ? "WEBSITE ARMED" : "ARM WEBSITE";
  $("rc-src-hint").textContent = !rc
    ? "No remote signal. Turn on the RC remote: it must be on before the website can take control."
    : !web ? "REMOTE has control. Choose WEBSITE to drive from here."
    : rcArmed ? "Website has control. Closing or hiding this page stops the rover."
    : "WEBSITE selected. Press ARM WEBSITE to start.";
  $("rc-seed").textContent = state.sd ? "DROPPING" : "REST";
  $("rc-water").textContent = state.w ? "ON" : "OFF";
  $("rc-ds").textContent = `${state.ds || 0}%`;
  const angles = Array.isArray(state.a) ? state.a : [];
  $("rc-arm-now").textContent = `Arm now: ${angles.map(value => `${value}°`).join(" / ") || "— / — / —"}`;
}
rcRefresh();

// ---------- log ----------
function log(kind, text) {
  const item = document.createElement("li");
  item.dataset.kind = kind;
  const time = document.createElement("time");
  time.textContent = new Date().toLocaleTimeString();
  item.append(time, " ", text);
  const list = $("log");
  list.prepend(item);
  while (list.children.length > 120) list.lastChild.remove();
}
$("log-clear").addEventListener("click", () => { $("log").replaceChildren(); });
$("log-csv").addEventListener("click", () => {
  const keys = Object.keys(SENSORS);
  const lines = [["time", ...keys].join(",")];
  for (const row of samples) lines.push([new Date(row.t).toISOString(), ...keys.map(key => row[key] ?? "")].join(","));
  const link = Object.assign(document.createElement("a"), {
    href: URL.createObjectURL(new Blob([lines.join("\n")], { type: "text/csv" })),
    download: `agronova-sensors-${new Date().toISOString().slice(0, 19).replace(/:/g, "")}.csv`,
  });
  link.click();
  URL.revokeObjectURL(link.href);
});

// ---------- startup: pairing link, saved settings, auto-connect ----------
const savedOnline = store.get("online");
if (savedOnline) {
  $("robot-id").value = savedOnline.id;
  $("robot-key").value = savedOnline.key;
  if (savedOnline.broker !== DEFAULT_BROKER) $("robot-broker").value = savedOnline.broker;
  if (savedOnline.username) $("robot-user").value = savedOnline.username;
}
const savedLocal = store.get("local");
if (savedLocal?.host) $("robot-host").value = savedLocal.host;

const pairing = parsePairing(location.hash);
if (pairing) {
  window.history.replaceState(null, "", location.pathname + location.search);
  $("robot-id").value = pairing.id;
  $("robot-key").value = pairing.key;
  if (pairing.broker !== DEFAULT_BROKER) $("robot-broker").value = pairing.broker;
  log("ok", `Pairing link received for robot ${pairing.id}. Saved in this browser.`);
  $("form-online").requestSubmit();
} else if (location.hash === "#ip") {
  chooseMode("local");
} else if (location.hash === "#demo" || location.hash === "#demo-rc") {
  chooseMode("demo");
  $(location.hash === "#demo" ? "demo-start" : "demo-rc").click();
} else if (store.get("auto") === "online" && savedOnline && isRobotId(savedOnline.id)) {
  $("form-online").requestSubmit();
}

// Camera pan/tilt arrows on the live video (needs agronova-bridge on the camera laptop).
import "./ptz.js";
