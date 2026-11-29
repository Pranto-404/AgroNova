import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import { createRelay } from "./robot-relay.mjs";

test("operator and device exchange real requests with isolated credentials and expiring state", async t => {
  let time = 1700000000000;
  const trustedOrigin = "https://agronova-rover.vercel.app";
  const relay = createRelay({ now: () => time, origins: [trustedOrigin] });
  relay.listen(0, "127.0.0.1");
  await once(relay, "listening");
  t.after(() => { relay.close(); });
  const url = `http://127.0.0.1:${relay.address().port}`;
  const key = randomBytes(32).toString("hex");
  const code = createHash("sha256").update("agronova operator:" + key).digest("hex").slice(0, 24);

  async function call(path, token, body, origin) {
    const res = await fetch(url + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        Authorization: "Bearer " + token,
        ...(origin && { Origin: origin }),
        ...(body !== undefined && { "Content-Type": "application/json" }),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, data: await res.json(), origin: res.headers.get("access-control-allow-origin") };
  }

  const device = { ip: "192.168.4.25", port: 8080, label: "Rover test", source: "bench-test" };
  assert.equal((await call("/health", "")).status, 200);
  assert.equal((await call("/v1/device", code, device)).status, 401);
  assert.equal((await call("/v1/status", key)).status, 404);
  assert.equal((await call("/v1/device", key, { ...device, telemetry: { soilMoisturePct: 101 } })).status, 400);
  assert.equal((await call("/v1/device", key, device)).status, 200);
  assert.equal((await call("/v1/pair", code, {}, "https://example.org")).status, 403);
  assert.equal((await call("/v1/pair", code, { ip: "192.168.4.26" }, trustedOrigin)).status, 409);
  assert.equal((await call("/v1/pair", code, { ip: device.ip, port: 80 }, trustedOrigin)).status, 409);
  const paired = await call("/v1/pair", code, { ip: device.ip, port: 8080 }, trustedOrigin);
  assert.equal(paired.origin, trustedOrigin);
  assert.equal(paired.data.online, true);
  assert.equal(paired.data.ip, device.ip);
  assert.equal(paired.data.port, 8080);
  assert.equal(paired.data.telemetry, null);
  assert.equal((await call("/v1/command", code, { action: "drive" }, trustedOrigin)).status, 400);
  const accepted = await call("/v1/command", code, { action: "refresh" }, trustedOrigin);
  assert.equal(accepted.data.command.state, "queued");
  assert.equal((await call("/v1/command", code, { action: "ping" }, trustedOrigin)).status, 409);
  time += 3000;
  const incoming = await call("/v1/device", key, device);
  assert.deepEqual(incoming.data.command, { id: accepted.data.command.id, action: "refresh" });
  const telemetry = { soilMoisturePct: 28.25, temperatureC: 29.9 };
  time += 3000;
  await call("/v1/device", key, { ...device, telemetry, ack: { id: incoming.data.command.id, status: "ok" } });
  const updated = (await call("/v1/status", code)).data;
  assert.deepEqual(updated.telemetry, telemetry);
  assert.equal(updated.command.state, "ok");
  assert.equal(updated.sampleAt, time);
  const ping = (await call("/v1/command", code, { action: "ping" }, trustedOrigin)).data.command;
  time += 22000;
  const stale = (await call("/v1/status", code)).data;
  assert.equal(stale.online, false);
  assert.equal(stale.command.id, ping.id);
  assert.equal(stale.command.state, "expired");
  assert.equal((await call("/v1/command", code, { action: "ping" }, trustedOrigin)).status, 409);
  time += 10 * 60_000;
  assert.equal((await call("/v1/status", code)).status, 404);
  assert.equal((await call("/v1/device", key, device)).status, 200);
  assert.equal((await call("/v1/status", code)).data.online, true);
});
