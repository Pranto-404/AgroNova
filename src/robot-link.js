const relay = import.meta.env.VITE_ROBOT_RELAY_URL || "https://agronova-robot-relay.onrender.com";
const element = id => document.getElementById(id);
const fields = {
  soilMoisturePct: ["Soil moisture", "%"], temperatureC: ["Air temperature", "°C"],
  humidityPct: ["Relative humidity", "%"], nitrogenMgKg: ["Nitrogen", "mg/kg"],
  phosphorusMgKg: ["Phosphorus", "mg/kg"], potassiumMgKg: ["Potassium", "mg/kg"],
  batteryV: ["Battery", "V"], distanceCm: ["Obstacle distance", "cm"],
};
const sources = { esp32: "ESP32", "lan-bridge": "LAN bridge", "bench-test": "Test client" };
const diagnosticText = {
  awaiting_sensor_data: "The connector is online and awaiting valid sensor readings.",
  local_http_unreachable: "The bridge is online. Its connection to the rover’s LAN endpoint is unavailable.",
  invalid_telemetry: "The connector detected a sensor response that did not match the supported fields.",
};

const form = element("robot-pair");
const codeInput = element("robot-code");
const ipInput = element("robot-ip");
const portInput = element("robot-port");
const connect = element("robot-connect");
const disconnect = element("robot-disconnect");
const status = element("robot-status");
const statusDetail = element("robot-status-detail");
const report = element("robot-command-result");
const ping = element("robot-ping");
const refresh = element("robot-refresh");
const keyInput = element("robot-device-key");
const copy = element("robot-copy");
const reveal = element("robot-reveal");
let pairedCode = "";
let epoch = 0;
let busy = false;
let reachable = false;
let visible = false;
let deferredAction;
const cards = Object.entries(fields).map(([id, [title, unit]]) => {
  const card = document.createElement("div");
  const name = document.createElement("span");
  const value = document.createElement("strong");
  name.textContent = title;
  value.textContent = "—";
  card.append(name, value);
  element("robot-readings").append(card);
  return { id, unit, value };
});

function setText(target, value) {
  if (target.textContent !== value) target.textContent = value;
}
const clock = new Intl.DateTimeFormat(undefined, { timeStyle: "medium" });
const formatTime = time => time ? clock.format(time) : "—";
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
function showMode(kind, title, detail) {
  status.dataset.state = kind;
  setText(status, title);
  setText(statusDetail, detail);
}
function controls(command) {
  ping.disabled = refresh.disabled = busy || !reachable || command?.state === "queued";
}

function showData(snapshot) {
  const { online, ip, port, source, diagnostic, lastSeenAt, sampleAt, telemetry, command } = snapshot;
  const fresh = Boolean(sampleAt && online && Date.now() - sampleAt < 15000 && !diagnostic);
  reachable = online;
  setText(element("robot-reported-ip"), port ? `${ip}:${port}` : ip);
  setText(element("robot-source"), sources[source]);
  setText(element("robot-seen"), formatTime(lastSeenAt));
  setText(element("robot-sampled"), formatTime(sampleAt));
  const linkState = !online ? "offline" : diagnostic === "local_http_unreachable" ? "offline" : "online";
  const label = !online ? "Device offline" : source === "bench-test" ? "Test client online"
    : diagnostic === "local_http_unreachable" ? "Bridge only" : fresh ? "Receiving data" : "Heartbeat online";
  const detail = !online ? "Waiting for the next device heartbeat. Any displayed readings are from the last received sample."
    : diagnosticText[diagnostic] || (fresh ? "Showing the latest sample received from the device."
      : sampleAt ? "The latest reading is stale. Request an update." : "Waiting for the first sensor sample.");
  showMode(linkState, label, detail);
  for (const { id, unit, value } of cards) {
    const reading = telemetry?.[id];
    value.dataset.fresh = String(fresh);
    setText(value, Number.isFinite(reading) ? `${number.format(reading)}${unit === "%" ? "" : " "}${unit}` : "—");
  }
  if (command) {
    const title = command.action === "ping" ? "Ping" : "Sensor update";
    const result = {
      queued: `${title} sent. Waiting for the device.`,
      ok: `${title} acknowledged in ${((command.finishedAt - command.createdAt) / 1000).toFixed(1)} s.`,
      unavailable: `${title} acknowledged. The device had no valid sensor data to send.`,
      expired: `${title} timed out before the device acknowledged it.`,
    }[command.state];
    setText(report, result);
  } else {
    setText(report, "No device response requested yet.");
  }
  controls(command);
}

function clearData() {
  reachable = false;
  for (const id of ["robot-reported-ip", "robot-source", "robot-seen", "robot-sampled"]) setText(element(id), "—");
  for (const { value } of cards) setText(value, "—");
  setText(report, "No device response yet.");
  controls();
}
async function request(path, token, payload, timeout = 10000) {
  const response = await fetch(relay + path, {
    method: payload ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, ...(payload && { "Content-Type": "application/json" }) },
    body: payload ? JSON.stringify(payload) : undefined,
    signal: AbortSignal.timeout(timeout),
    cache: "no-store",
  });
  if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("The relay is starting. Try again shortly.");
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "The relay could not process the request.");
  return data;
}

function relaxedError(error) {
  return error instanceof TypeError || error.name === "TimeoutError"
    ? "Relay connection unavailable. Check your internet connection or wait for the service to wake up."
    : error.message;
}

form.addEventListener("submit", async event => {
  event.preventDefault();
  const code = codeInput.value.replace(/[\s-]/g, "").toLowerCase();
  const ip = ipInput.value.trim();
  const port = portInput.valueAsNumber;
  if (!/^[a-f0-9]{24}$/.test(code)) {
    showMode("error", "Check pairing code", "Enter the 24-character hexadecimal pairing code.");
    return;
  }
  if (ip && (!/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(ip) || ip.split(".").some(octet => Number(octet) > 255))) {
    showMode("error", "Check IP", "Enter a valid IPv4 address or leave the IP blank.");
    return;
  }
  const attempt = ++epoch;
  pairedCode = "";
  deferredAction = undefined;
  busy = true;
  connect.disabled = true;
  disconnect.disabled = false;
  clearData();
  showMode("waiting", "Connecting", "Contacting the relay and checking the device. First connection may take a moment.");
  try {
    const snapshot = await request("/v1/pair", code, { ...(ip && { ip }), ...(port && { port }) }, 75000);
    if (attempt !== epoch) return;
    pairedCode = code;
    codeInput.value = "";
    busy = false;
    showData(snapshot);
  } catch (error) {
    if (attempt !== epoch) return;
    busy = false;
    showMode("error", "Pairing unavailable", relaxedError(error));
  } finally {
    if (attempt === epoch) {
      connect.disabled = false;
      disconnect.disabled = !pairedCode;
    }
  }
});

disconnect.addEventListener("click", () => {
  epoch++;
  pairedCode = "";
  deferredAction = undefined;
  busy = false;
  connect.disabled = false;
  disconnect.disabled = true;
  clearData();
  showMode("idle", "Not paired", "Start the device connector, then enter its pairing code.");
});

async function sync(action) {
  if (!pairedCode) return;
  if (busy) {
    if (action) deferredAction = action;
    return;
  }
  const attempt = epoch;
  busy = true;
  if (action) controls();
  try {
    const snapshot = await request(action ? "/v1/command" : "/v1/status", pairedCode, action ? { action } : undefined);
    if (attempt !== epoch) return;
    busy = false;
    showData(snapshot);
  } catch (error) {
    if (attempt !== epoch) return;
    busy = false;
    reachable = false;
    controls();
    for (const { value } of cards) value.dataset.fresh = "false";
    if (action) setText(report, relaxedError(error));
    else showMode("offline", "Connection interrupted", relaxedError(error));
  } finally {
    if (attempt === epoch && deferredAction) {
      const next = deferredAction;
      deferredAction = undefined;
      if (reachable && !ping.disabled) sync(next);
    }
  }
}
ping.addEventListener("click", () => sync("ping"));
refresh.addEventListener("click", () => sync("refresh"));
const observer = new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  if (visible && !document.hidden) sync();
});
observer.observe(element("robot-link"));
window.setInterval(() => {
  if (visible && !document.hidden) sync();
}, 3000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && visible) sync();
});

const spaced = code => code.match(/.{6}/g).join("-");
const hex = bytes => [...bytes].map(value => value.toString(16).padStart(2, "0")).join("");
element("robot-generate").addEventListener("click", async () => {
  try {
    const key = hex(crypto.getRandomValues(new Uint8Array(32)));
    const payload = new TextEncoder().encode("agronova operator:" + key);
    const code = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", payload))).slice(0, 24).toUpperCase();
    keyInput.value = key;
    keyInput.type = "password";
    reveal.textContent = "Show key";
    reveal.setAttribute("aria-pressed", "false");
    element("robot-generated").hidden = false;
    element("robot-generated-code").textContent = spaced(code);
    codeInput.value = code;
    element("robot-copy-status").textContent = "Save the key on the device to complete setup.";
  } catch {
    element("robot-copy-status").textContent = "Open the HTTPS site to generate a device key.";
  }
});
reveal.addEventListener("click", () => {
  const shown = keyInput.type === "password";
  keyInput.type = shown ? "text" : "password";
  reveal.setAttribute("aria-pressed", String(shown));
  reveal.textContent = shown ? "Hide key" : "Show key";
});
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(keyInput.value);
    element("robot-copy-status").textContent = "Device key copied.";
  } catch {
    element("robot-copy-status").textContent = "Select Show key to copy it manually.";
  }
});

connect.disabled = false;
