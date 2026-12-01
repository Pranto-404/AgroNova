import assert from "node:assert/strict";
import test from "node:test";
import { RC_SAFE, rcFrame, makeCommand, validateCommand } from "../src/robot/protocol.js";
import { createRcRobotSim } from "../src/robot/simulator.js";

test("RC control frames are clamped to the firmware limits", () => {
  assert.deepEqual(rcFrame(RC_SAFE), [1, 0, 0, 0, 0, 0, 1, 100, 100, 100]);
  assert.deepEqual(rcFrame({ ...RC_SAFE, mode: 9, steer: -150, throttle: 55.6, arm2: 20 }), [3, -100, 0, 56, 0, 0, 1, 100, 100, 100]);
  assert.ok(validateCommand({ c: "rcCtrl", v: rcFrame(RC_SAFE) }));
  assert.ok(!validateCommand({ c: "rcCtrl", v: [1, 0, 0, 0, 0, 0, 1, 100, 100] }));
  assert.ok(!validateCommand({ c: "rcCtrl", v: [1, 0, 0, 0, 0, 0, 1, 100, 99, 100] }));
  assert.ok(validateCommand({ c: "rcSrc", src: 1 }));
  assert.ok(!validateCommand({ c: "rcSrc", src: 2 }));
  assert.ok(validateCommand({ c: "rcArm" }) && validateCommand({ c: "rcStop" }));
});

function harness() {
  const acks = [];
  let state = null;
  const robot = createRcRobotSim({ onState: s => { state = s; }, onAck: a => acks.push(a), onLink() {} }, { timeoutMs: 300 });
  const run = command => robot.receive(makeCommand(command));
  return { robot, run, acks, get state() { return state; } };
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

test("RC robot sim follows the firmware's arming rules", async () => {
  const h = harness();
  h.robot.start();
  try {
    h.run({ c: "rcArm" });
    assert.equal(h.acks.at(-1).ok, false, "cannot arm while REMOTE has control");
    h.run({ c: "rcSrc", src: 1 });
    await wait(120);
    h.run({ c: "rcArm" });
    assert.equal(h.acks.at(-1).ok, true);
    h.run({ c: "rcCtrl", v: rcFrame({ ...RC_SAFE, throttle: 50, drive: 80 }) });
    await wait(120);
    assert.equal(h.state.ar, 1);
    assert.equal(h.state.on, 1);
    await wait(450);   // no control frames for longer than the timeout
    h.run({ c: "rcCtrl", v: rcFrame(RC_SAFE) });
    assert.equal(h.acks.at(-1).ok, false, "link loss disarms and stays disarmed");
  } finally {
    h.robot.stop();
  }
});
