import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import {
  buildPairingFragment, cameraPlan, hmacHex, makeCommand, mixDrive, parsePairing,
  signCommand, validateCommand, verifyEnvelope, DEFAULT_BROKER,
} from "../src/robot/protocol.js";

const key = "0123456789abcdef0123456789abcdef";

test("HMAC matches the firmware scheme (key text as bytes, SHA-256, lowercase hex)", async () => {
  const payload = '{"c":"ping","seq":1,"id":"1"}';
  assert.equal(await hmacHex(key, payload), createHmac("sha256", Buffer.from(key, "ascii")).update(payload).digest("hex"));
});

test("signed envelopes verify only with the right key", async () => {
  const command = makeCommand({ c: "drive", l: 0.5, r: -0.5 });
  const envelope = await signCommand(key, command);
  assert.deepEqual(await verifyEnvelope(key, envelope), command);
  assert.equal(await verifyEnvelope("f".repeat(32), envelope), null);
  const tampered = JSON.parse(envelope);
  tampered.p = tampered.p.replace("0.5", "1");
  assert.equal(await verifyEnvelope(key, JSON.stringify(tampered)), null);
});

test("sequence numbers always increase, even within one millisecond", () => {
  const a = makeCommand({ c: "ping" }, 1000);
  const b = makeCommand({ c: "ping" }, 1000);
  assert.ok(b.seq > a.seq);
});

test("pairing links round-trip and reject bad input", () => {
  const fragment = buildPairingFragment("an7f3a9c", key);
  assert.deepEqual(parsePairing(`https://site/dashboard.html#${fragment}`), { id: "an7f3a9c", key, broker: DEFAULT_BROKER });
  const custom = parsePairing("#" + buildPairingFragment("an7f3a9c", key, "wss://x.hivemq.cloud:8884/mqtt"));
  assert.equal(custom.broker, "wss://x.hivemq.cloud:8884/mqtt");
  assert.equal(parsePairing("#pair=an7f3a9c.short"), null);
  assert.equal(parsePairing("#pair=AN7F3A9C." + key.toUpperCase()).id, "an7f3a9c");
  assert.equal(parsePairing("#pair=an7f3a9c." + key + "&broker=javascript:alert(1)").broker, DEFAULT_BROKER);
});

test("drive mixing keeps wheel speeds within -1..1", () => {
  assert.deepEqual(mixDrive(0, 1, 1), { l: 1, r: 1 });
  assert.deepEqual(mixDrive(1, 0, 0.5), { l: 0.5, r: -0.5 });
  const { l, r } = mixDrive(1, 1, 1);
  assert.ok(Math.abs(l) <= 1 && Math.abs(r) <= 1);
});

test("command validation mirrors the firmware limits", () => {
  assert.ok(validateCommand({ c: "seed", n: 3 }));
  assert.ok(!validateCommand({ c: "seed", n: 11 }));
  assert.ok(!validateCommand({ c: "drive", l: 2, r: 0 }));
  assert.ok(validateCommand({ c: "arm", j: "grip", v: 120 }));
  assert.ok(!validateCommand({ c: "arm", j: "wrist", v: 120 }));
  assert.ok(!validateCommand({ c: "selfDestruct" }));
});

test("camera plans respect mixed-content rules", () => {
  assert.equal(cameraPlan("http://192.168.1.60:1984", "https:").kind, "blocked");
  assert.equal(cameraPlan("http://192.168.1.60:1984", "http:").kind, "frame");
  assert.match(cameraPlan("https://cam.trycloudflare.com", "https:").url, /stream\.html\?src=agronova/);
  assert.equal(cameraPlan("http://192.168.1.61:81/stream", "http:").kind, "image");
  assert.equal(cameraPlan("rtsp://192.168.1.60/stream1", "https:").kind, "unsupported");
  assert.match(cameraPlan("http://192.168.0.107:1990", "http:").url, /:1990\/stream\.html\?src=agronova/);
});

test("camera address messages accept only tunnels and local addresses", async () => {
  const { cameraFromMessage, camTopic } = await import("../src/robot/protocol.js");
  assert.equal(camTopic("abc123"), "agronova/abc123/cam");
  assert.equal(cameraFromMessage("https://abc-def.trycloudflare.com/stream.html"), "https://abc-def.trycloudflare.com");
  assert.equal(cameraFromMessage('{"url":"https://x.lhr.life"}'), "https://x.lhr.life");
  assert.equal(cameraFromMessage("http://192.168.1.20:1990"), "http://192.168.1.20:1990");
  assert.equal(cameraFromMessage("https://evil.example.com"), "");
  assert.equal(cameraFromMessage("http://abc.trycloudflare.com"), "");
  assert.equal(cameraFromMessage("javascript:alert(1)"), "");
  assert.equal(cameraFromMessage("{bad json"), "");
});

test("signed camera messages are checked with the robot key", async () => {
  const { verifiedCamera } = await import("../src/robot/protocol.js");
  const key = "0123456789abcdef0123456789abcdef";
  const url = "https://abc.trycloudflare.com";
  const t = 1764620000000;
  const sig = createHmac("sha256", key).update(`${url}|${t}`).digest("hex");
  assert.equal(await verifiedCamera(JSON.stringify({ url, t, sig }), key), url);
  assert.equal(await verifiedCamera(JSON.stringify({ url, t, sig: "00" + sig.slice(2) }), key), "");
  assert.equal(await verifiedCamera(JSON.stringify({ url, t }), key), "");
  assert.equal(await verifiedCamera(url, key), "");
  assert.equal(await verifiedCamera(JSON.stringify({ url, t, sig: "x" }), ""), url);
});
