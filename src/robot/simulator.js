import { ARM_POSES, validateCommand } from "./protocol.js";

// A small in-browser model of the rover. It follows the same rules as the firmware:
// a drive command expires after 700 ms, the e-stop blocks every actuator, and the
// planting sequence runs drill down → seed → drill up.
export function createSimulatedRobot(handlers) {
  const state = {
    id: "demo", fw: "sim-1.0", ip: "192.168.1.77", host: "agronova.local", rssi: -58, up: 0,
    s: { soilMoisture: 31, soilTemp: 24.6, soilPH: 6.6, soilEC: 410, n: 42, p: 18, k: 96, airTemp: 29.1, humidity: 71, distance: 120, battery: 12.4 },
    a: { l: 0, r: 0, drill: "idle", drillPos: 0, auger: false, pump: false, brush: false, seedCount: 0, arm: { ...ARM_POSES.home }, estop: false, auto: { irrigate: false, threshold: 35 }, busy: null },
    cam: { local: "", public: "" },
  };
  let driveUntil = 0;
  let pumpUntil = 0;
  let drillTarget = 0;
  let sequence = null;
  let tick;
  const start = Date.now();
  const noise = (value, amount, min, max) => Math.min(max, Math.max(min, value + (Math.random() - .5) * amount));
  const ack = (command, ok, msg) => handlers.onAck({ id: command.id, c: command.c, ok, msg });

  function stopAll() {
    Object.assign(state.a, { l: 0, r: 0, auger: false, pump: false, brush: false, busy: null });
    if (state.a.drill === "down") state.a.drill = "idle";
    sequence = null;
  }

  function step() {
    const now = Date.now();
    const a = state.a;
    state.up = Math.round((now - start) / 1000);
    state.t = now;
    if (now > driveUntil) { a.l = 0; a.r = 0; }
    if (pumpUntil && now > pumpUntil) { a.pump = false; pumpUntil = 0; }
    if (a.drill === "down" || a.drill === "up") {
      a.drillPos += a.drill === "down" ? 10 : -12;
      a.drillPos = Math.min(100, Math.max(0, a.drillPos));
      if ((a.drill === "down" && a.drillPos >= drillTarget) || (a.drill === "up" && a.drillPos <= 0)) a.drill = "idle";
    }
    if (sequence) sequence();
    const moving = Math.abs(a.l) + Math.abs(a.r);
    const s = state.s;
    s.soilMoisture = noise(s.soilMoisture + (a.pump ? 0.9 : -0.03), 0.4, 5, 95);
    s.soilTemp = noise(s.soilTemp, 0.1, 15, 40);
    s.soilPH = noise(s.soilPH, 0.04, 5, 8);
    s.soilEC = noise(s.soilEC, 6, 100, 1500);
    s.n = noise(s.n, 1, 5, 150); s.p = noise(s.p, .6, 3, 90); s.k = noise(s.k, 1.2, 20, 250);
    s.airTemp = noise(s.airTemp, 0.15, 20, 40);
    s.humidity = noise(s.humidity, 0.6, 30, 95);
    s.distance = noise(moving ? s.distance - moving * 3 + (s.distance < 30 ? 90 : 0) : s.distance, 3, 8, 280);
    s.battery = noise(s.battery - moving * 0.0004 - (a.pump ? 0.0003 : 0), 0.01, 10.5, 12.6);
    state.rssi = Math.round(noise(state.rssi, 2, -75, -45));
    if (a.auto.irrigate && !a.estop && !a.pump && s.soilMoisture < a.auto.threshold) {
      a.pump = true;
      pumpUntil = now + 4000;
    }
    handlers.onState(structuredClone(state));
  }

  function plant() {
    const stages = [
      () => { drillTarget = 100; state.a.drill = "down"; state.a.auger = true; },
      () => state.a.drill === "idle",
      () => { state.a.auger = false; state.a.seedCount += 1; },
      () => { state.a.drill = "up"; },
      () => state.a.drill === "idle",
    ];
    let index = 0;
    state.a.busy = "plant";
    sequence = () => {
      const result = stages[index]();
      if (result !== false) index++;
      if (index >= stages.length) { state.a.busy = null; sequence = null; }
    };
  }

  return {
    start() { tick = setInterval(step, 250); step(); },
    stop() { clearInterval(tick); },
    receive(command) {
      if (!validateCommand(command)) return ack(command, false, "Invalid command");
      const a = state.a;
      if (a.estop && !["estop", "ping", "stop", "camera"].includes(command.c)) return ack(command, false, "E-stop is active");
      switch (command.c) {
        case "ping": break;
        case "stop": stopAll(); break;
        case "estop": a.estop = command.on; if (command.on) stopAll(); break;
        case "drive":
          if (a.busy) return ack(command, false, "Busy planting");
          a.l = command.l; a.r = command.r; driveUntil = Date.now() + 700; return;
        case "drill": drillTarget = 100; a.drill = command.a === "stop" ? "idle" : command.a; break;
        case "auger": a.auger = command.on; break;
        case "brush": a.brush = command.on; break;
        case "seed": a.seedCount += command.n; break;
        case "pump": a.pump = command.on; pumpUntil = command.on && command.ms ? Date.now() + command.ms : 0; break;
        case "arm": a.arm[command.j] = command.v; break;
        case "armPose": Object.assign(a.arm, ARM_POSES[command.pose]); break;
        case "auto": a.auto = { irrigate: command.irrigate, threshold: command.threshold }; break;
        case "plant": if (a.busy) return ack(command, false, "Already planting"); plant(); break;
        case "camera": state.cam.public = command.url; break;
      }
      ack(command, true, "OK");
    },
  };
}

// A model of the AgroMonitor firmware (firmware/AgroMonitor), same rules:
// the RC remote is the master, WEBSITE must be chosen and then armed, every
// source switch disarms, and the robot stops if control frames stop arriving.
export function createAgroMonitorSim(handlers, { timeoutMs = 1200 } = {}) {
  const start = Date.now();
  const SAFE = { mode: 1, steer: 0, drive: 0, throttle: 0, height: 0, drill: 0, func: 1, arm1: 100, arm2: 100, arm3: 100 };
  const sim = {
    rc: true, wantWeb: false, srcWeb: false, armed: false, lastWeb: 0, web: { ...SAFE },
    active: false, sel: { ...SAFE }, prevMode: 0, prevFunc: 0, seedMiddle: 0, seedStart: 0,
    seed: false, seedDone: false, water: false, arm: [100, 100, 100], target: [100, 100, 100],
  };
  let tick, lastPublish = 0;
  const drillSpeed = value => Math.abs(value) <= 60 ? 0 : Math.round((Math.abs(value) - 60) / 40 * 100);
  const ack = (command, ok, msg) => handlers.onAck({ id: command.id, c: command.c, ok, msg });
  const disarm = () => { sim.armed = false; sim.web = { ...SAFE }; };

  function state() {
    return {
      kind: "agromonitor", id: "demo", fw: "AgroMonitor 2.2 (demo)", ip: "192.168.1.77", host: "192.168.4.1", ssid: "Demo Wi-Fi",
      rssi: -55 - Math.round(Math.random() * 6), up: Math.round((Date.now() - start) / 1000),
      ar: sim.armed ? 1 : 0, sw: sim.srcWeb ? 1 : 0, rc: sim.rc ? 1 : 0, on: sim.active ? 1 : 0, m: sim.sel.mode,
      sd: sim.seed ? 1 : 0, w: sim.water ? 1 : 0, ds: sim.active && sim.sel.mode === 2 ? drillSpeed(sim.sel.drill) : 0,
      cl: 1, a: [...sim.arm],
    };
  }

  function step() {
    const now = Date.now();
    // readSource()
    let ok;
    if (!sim.rc) { disarm(); sim.wantWeb = false; sim.srcWeb = false; ok = false; }
    else {
      if (sim.wantWeb !== sim.srcWeb) { sim.seed = sim.water = sim.seedDone = false; sim.prevMode = sim.prevFunc = 0; disarm(); }
      sim.srcWeb = sim.wantWeb;
      if (!sim.srcWeb) { disarm(); ok = true; }
      else {
        ok = sim.armed && now - sim.lastWeb <= timeoutMs;
        if (sim.armed && !ok) sim.armed = false;
      }
    }
    if (ok !== sim.active) { sim.seed = sim.water = sim.seedDone = false; sim.active = ok; sim.prevMode = sim.prevFunc = 0; }
    sim.sel = ok && sim.srcWeb ? { ...sim.web } : { ...SAFE };
    // runFarm()
    const sel = sim.sel;
    if (sel.mode !== sim.prevMode) { sim.seed = sim.water = sim.seedDone = false; sim.prevMode = sel.mode; sim.prevFunc = sel.func; sim.seedMiddle = now; }
    if (sel.func !== sim.prevFunc) { sim.prevFunc = sel.func; sim.seedDone = false; if (sel.func === 2) sim.seedMiddle = now; }
    if (!sim.active || sel.mode !== 2) { sim.seed = sim.water = false; }
    else {
      if (sim.seed && now - sim.seedStart >= 1000) sim.seed = false;
      if (sel.func === 2 && !sim.seed && !sim.seedDone && now - sim.seedMiddle >= 500) { sim.seed = sim.seedDone = true; sim.seedStart = now; }
      sim.water = sel.func === 3;
    }
    // runArm(): 1 degree per 20 ms
    if (sim.active && sel.mode === 3) sim.target = [sel.arm1, sel.arm2, sel.arm3];
    sim.arm = sim.arm.map((value, index) => value + Math.max(-3, Math.min(3, sim.target[index] - value)));
    if (now - lastPublish >= (sim.armed ? 300 : 1000)) { lastPublish = now; handlers.onState(state()); }
  }

  return {
    start() { tick = setInterval(step, 60); step(); handlers.onState(state()); },
    stop() { clearInterval(tick); },
    receive(command) {
      if (!validateCommand(command)) return ack(command, false, "Invalid command");
      const later = () => setTimeout(() => handlers.onState(state()), 80);
      switch (command.c) {
        case "ping": break;
        case "stop": case "estop": case "amStop": disarm(); break;
        case "amSrc":
          if (command.src === 1 && !sim.rc) return ack(command, false, "Turn on the RC remote first (the remote is the master)");
          sim.wantWeb = command.src === 1; break;
        case "amArm":
          if (!sim.srcWeb) return ack(command, false, "Choose WEBSITE as control source first");
          sim.web = { ...SAFE }; sim.armed = true; sim.lastWeb = Date.now(); break;
        case "amCtrl": {
          if (!sim.armed || !sim.srcWeb) return ack(command, false, "Website is not armed");
          const [mode, steer, drive, throttle, height, drill, func, arm1, arm2, arm3] = command.v;
          sim.web = { mode, steer, drive, throttle, height, drill, func, arm1, arm2, arm3 };
          sim.lastWeb = Date.now();
          return;
        }
        default: return ack(command, false, "This robot does not know that command");
      }
      later();
      ack(command, true, "OK");
    },
  };
}
