// End-to-end: dashboard MQTT transport <-> local broker <-> a fake robot that
// checks signatures the same way the ESP32 firmware does.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import { Aedes } from "aedes";
import mqtt from "mqtt";
import { WebSocketServer, createWebSocketStream } from "ws";
import { makeCommand, topics, verifyEnvelope } from "../src/robot/protocol.js";
import { createMqttTransport } from "../src/robot/transports.js";

test("signed commands reach the robot and state/acks come back", async t => {
  const broker = await Aedes.createBroker();
  const server = createServer();
  new WebSocketServer({ server }).on("connection", socket => broker.handle(createWebSocketStream(socket)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `ws://127.0.0.1:${server.address().port}`;
  t.after(() => { server.close(); broker.close(); });

  const id = "antest01";
  const key = "abcdefabcdefabcdefabcdefabcdef12";
  const topic = topics(id);
  const robot = mqtt.connect(url);
  await once(robot, "connect");
  await robot.subscribeAsync(topic.cmd);
  const received = [];
  robot.on("message", async (_name, payload) => {
    const command = await verifyEnvelope(key, payload.toString());
    received.push(command);
    robot.publish(topic.ack, JSON.stringify({ id: command?.id, c: command?.c, ok: Boolean(command), msg: command ? "OK" : "Wrong robot key" }));
  });

  const events = { states: [], acks: [], links: [] };
  const transport = createMqttTransport({ id, key, broker: url }, {
    onState: state => events.states.push(state),
    onAck: ack => events.acks.push(ack),
    onLink: kind => events.links.push(kind),
  });
  await transport.connect();
  t.after(() => { transport.close(); robot.end(true); });
  const wait = async check => { for (let i = 0; i < 100 && !check(); i++) await new Promise(r => setTimeout(r, 20)); assert.ok(check()); };
  await wait(() => events.links.includes("broker"));

  robot.publish(topic.state, JSON.stringify({ id, s: { soilMoisture: 31.5 } }), { retain: true });
  await wait(() => events.states.length > 0);
  assert.equal(events.states[0].s.soilMoisture, 31.5);

  await transport.send(makeCommand({ c: "pump", on: true, ms: 3000 }));
  await wait(() => events.acks.length > 0);
  assert.equal(received[0].c, "pump");
  assert.equal(events.acks[0].ok, true);

  // A message signed with the wrong key is rejected by the robot.
  const intruder = createMqttTransport({ id, key: "0".repeat(32), broker: url }, { onState() {}, onAck() {}, onLink() {} });
  await intruder.connect();
  await new Promise(r => setTimeout(r, 200));
  await intruder.send(makeCommand({ c: "drive", l: 1, r: 1 }));
  await wait(() => events.acks.length > 1);
  assert.equal(events.acks[1].ok, false);
  intruder.close();
});
