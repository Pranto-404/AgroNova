import assert from "node:assert/strict";
import test from "node:test";
import { AM_SAFE, amFrame, makeCommand, validateCommand } from "../src/robot/protocol.js";
import { createAgroMonitorSim } from "../src/robot/simulator.js";

test("AgroMonitor control frames are clamped to the firmware limits", () => {
  assert.deepEqual(amFrame(AM_SAFE), [1, 0, 0, 0, 0, 0, 1, 100, 100, 100]);
  assert.deepEqual(amFrame({ ...AM_SAFE, mode: 9, steer: -150, throttle: 55.6, arm2: 20 }), [3, -100, 0, 56, 0, 0, 1, 100, 100, 100]);
  assert.ok(validateCommand({ c: "amCtrl", v: amFrame(AM_SAFE) }));
  assert.ok(!validateCommand({ c: "amCtrl", v: [1, 0, 0, 0, 0, 0, 1, 100, 100] }));
  assert.ok(!validateCommand({ c: "amCtrl", v: [1, 0, 0, 0, 0, 0, 1, 100, 99, 100] }));
  assert.ok(validateCommand({ c: "amSrc", src: 1 }));
  assert.ok(!validateCommand({ c: "amSrc", src: 2 }));
  assert.ok(validateCommand({ c: "amArm" }) && validateCommand({ c: "amStop" }));
});

function harness() {
  const acks = [];
  let state = null;
  const robot = createAgroMonitorSim({ onState: s => { state = s; }, onAck: a => acks.push(a), onLink() {} }, { timeoutMs: 300 });
  const run = command => robot.receive(makeCommand(command));
  return { robot, run, acks, get state() { return state; } };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test("AgroMonitor sim follows the firmware's arming rules", async () => {
  const h = harness();
  h.robot.start();
  try {
    h.run({ c: "amArm" });
    assert.equal(h.acks.at(-1).ok, false, "cannot arm while REMOTE has control");
    h.run({ c: "amSrc", src: 1 });
    await wait(120);
    h.run({ c: "amArm" });
    assert.equal(h.acks.at(-1).ok, true);
    h.run({ c: "amCtrl", v: amFrame({ ...AM_SAFE, throttle: 50, drive: 80 }) });
    await wait(120);
    assert.equal(h.state.ar, 1);
    assert.equal(h.state.on, 1);
    await wait(450);   // no control frames for longer than the timeout
    h.run({ c: "amCtrl", v: amFrame(AM_SAFE) });
    assert.equal(h.acks.at(-1).ok, false, "link loss disarms and stays disarmed");
  } finally {
    h.robot.stop();
  }
});
