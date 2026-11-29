import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { isIPv4 } from "node:net";

const sessionLifetime = 10 * 60_000;
const recentHeartbeat = 15_000;
const commandLifetime = 22_000;
const maxSessions = 64;
const acceptedCommands = new Set(["ping", "refresh"]);
const acceptedSources = new Set(["esp32", "lan-bridge", "bench-test"]);
const diagnostics = new Set(["awaiting_sensor_data", "local_http_unreachable", "invalid_telemetry"]);
const ranges = {
  soilMoisturePct: [0, 100], temperatureC: [-80, 150], humidityPct: [0, 100],
  nitrogenMgKg: [0, 1_000_000], phosphorusMgKg: [0, 1_000_000], potassiumMgKg: [0, 1_000_000],
  batteryV: [0, 1000], distanceCm: [0, 100_000],
};
const digest = value => createHash("sha256").update(value).digest("hex");
const operatorCode = secret => digest(`agronova operator:${secret}`).slice(0, 24);
const isPort = value => Number.isInteger(value) && value >= 1 && value <= 65535;
const isObject = value => value && typeof value === "object" && !Array.isArray(value);
const bearer = request => request.headers.authorization?.match(/^Bearer ([a-f0-9]+)$/i)?.[1].toLowerCase() ?? "";

function send(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new Error("Expected JSON.");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 4096) throw new Error("Message exceeds 4 KB.");
    chunks.push(chunk);
  }
  const json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!isObject(json)) throw new Error("Expected a JSON object.");
  return json;
}

function readTelemetry(value) {
  if (value === undefined) return null;
  if (!isObject(value)) throw new Error("Telemetry must be an object.");
  const entries = Object.entries(value);
  if (!entries.length) return null;
  for (const [key, reading] of entries) {
    const limits = Object.hasOwn(ranges, key) && ranges[key];
    if (!limits || !Number.isFinite(reading) || reading < limits[0] || reading > limits[1]) {
      throw new Error("Telemetry contains an unknown field or out-of-range value.");
    }
  }
  return Object.fromEntries(entries);
}

function pendingCommand(session, now) {
  const command = session.command;
  if (command?.state === "queued" && command.expiresAt <= now) command.state = "expired";
  return command?.state === "queued" ? command : null;
}

function snapshot(session, now) {
  pendingCommand(session, now);
  return {
    online: now - session.lastSeenAt < recentHeartbeat,
    ip: session.ip, port: session.port, label: session.label, source: session.source, diagnostic: session.diagnostic,
    lastSeenAt: session.lastSeenAt, sampleAt: session.sampleAt, telemetry: session.telemetry, command: session.command,
  };
}

export function createRelay({ now = Date.now, origins = ["https://agronova-rover.vercel.app"] } = {}) {
  const sessions = new Map();
  let windowStart = now();
  let requestsInWindow = 0;
  const relay = createServer(async (request, response) => {
    const origin = request.headers.origin;
    const time = now();
    const { url, method } = request;
    if (url === "/health" && method === "GET") return send(response, 200, { service: "agronova-robot-relay", protocol: 1 });
    if (origin && !origins.includes(origin)) return send(response, 403, { error: "Origin is not allowed." });
    if (origin) {
      response.setHeader("Access-Control-Allow-Origin", origin);
      response.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      response.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      response.setHeader("Access-Control-Max-Age", "600");
      response.setHeader("Vary", "Origin");
    }
    if (origin && method === "OPTIONS" && ["/v1/pair", "/v1/status", "/v1/command"].includes(url)) {
      response.writeHead(204);
      return response.end();
    }
    if (time - windowStart >= 10_000) {
      windowStart = time;
      requestsInWindow = 0;
    }
    if (++requestsInWindow > 400) return send(response, 429, { error: "Relay is busy. Try again shortly." });
    for (const [key, session] of sessions) {
      if (time - session.lastSeenAt >= sessionLifetime) sessions.delete(key);
    }
    const token = bearer(request);
    if (url === "/v1/device" && method === "POST") {
      if (origin || token.length !== 64) return send(response, 401, { error: "A device key is required." });
      const key = digest(operatorCode(token));
      const existing = sessions.get(key);
      if (existing && time - existing.lastSeenAt < 700) return send(response, 429, { error: "Device is syncing too quickly." });
      if (!existing && sessions.size >= maxSessions) return send(response, 503, { error: "Relay is at capacity." });
      try {
        const data = await readJson(request);
        if (!isIPv4(data.ip) || !acceptedSources.has(data.source)) throw new Error("A valid local IPv4 address and source are required.");
        if (data.port !== undefined && !isPort(data.port)) throw new Error("Use a valid LAN port.");
        if (data.diagnostic !== undefined && !diagnostics.has(data.diagnostic)) throw new Error("Unknown device diagnostic.");
        const telemetry = readTelemetry(data.telemetry);
        const current = now();
        const last = sessions.get(key);
        if (last && current - last.lastSeenAt < 700) return send(response, 429, { error: "Device is syncing too quickly." });
        if (!last && sessions.size >= maxSessions) return send(response, 503, { error: "Relay is at capacity." });
        const session = last ?? { telemetry: null, sampleAt: null, command: null };
        const pending = pendingCommand(session, current);
        if (pending && isObject(data.ack) && data.ack.id === pending.id && ["ok", "unavailable"].includes(data.ack.status)) {
          pending.state = data.ack.status;
          pending.finishedAt = current;
        }
        session.ip = data.ip;
        session.port = data.port ?? null;
        session.label = typeof data.label === "string" ? data.label.trim().slice(0, 48) : "AgroNova rover";
        session.source = data.source;
        session.diagnostic = data.diagnostic ?? null;
        session.lastSeenAt = current;
        if (telemetry) {
          session.telemetry = telemetry;
          session.sampleAt = current;
        }
        sessions.set(key, session);
        const next = pendingCommand(session, current);
        return send(response, 200, { command: next ? { id: next.id, action: next.action } : null });
      } catch (error) {
        const message = error instanceof SyntaxError ? "Invalid JSON." : error.message;
        return send(response, 400, { error: message });
      }
    }
    const operatorRoute = (url === "/v1/status" && method === "GET") ||
      (["/v1/pair", "/v1/command"].includes(url) && method === "POST");
    if (!operatorRoute) return send(response, 404, { error: "Route not found." });
    const session = token.length === 24 ? sessions.get(digest(token)) : null;
    if (!session) return send(response, 404, { error: "Device not found. Check the pairing code and run the device connector." });
    try {
      if (url === "/v1/pair") {
        const { ip, port } = await readJson(request);
        if (ip !== undefined && (!isIPv4(ip) || session.ip !== ip)) {
          return send(response, 409, { error: "That IP does not match the device. Check the router address or leave the IP blank for automatic matching." });
        }
        if (port !== undefined && (!isPort(port) || session.port !== port)) {
          return send(response, 409, { error: "That port does not match the device. Leave it blank if the device connects directly." });
        }
      }
      if (url === "/v1/command") {
        const { action } = await readJson(request);
        if (!acceptedCommands.has(action)) return send(response, 400, { error: "Available actions are ping and refresh." });
        const requestedAt = now();
        if (requestedAt - session.lastSeenAt >= recentHeartbeat) return send(response, 409, { error: "The device is offline." });
        if (pendingCommand(session, requestedAt)) return send(response, 409, { error: "Wait for the previous command to finish." });
        session.command = { id: randomUUID(), action, state: "queued", createdAt: requestedAt, expiresAt: requestedAt + commandLifetime };
      }
      return send(response, 200, snapshot(session, now()));
    } catch (error) {
      return send(response, 400, { error: error instanceof SyntaxError ? "Invalid JSON." : error.message });
    }
  });
  relay.requestTimeout = 15_000;
  relay.headersTimeout = 10_000;
  return relay;
}

if (process.argv[1] && new URL(import.meta.url).pathname === process.argv[1]) {
  const origins = (process.env.ROBOT_WEB_ORIGINS || "https://agronova-rover.vercel.app").split(",").map(item => item.trim());
  const relay = createRelay({ origins });
  const port = Number(process.env.PORT || 10000);
  relay.listen(port, "0.0.0.0", () => console.log(`AgroNova robot relay listening on ${port}`));
  process.on("SIGTERM", () => relay.close());
}
