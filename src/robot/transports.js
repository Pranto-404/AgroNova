import { topics, signCommand, DEFAULT_BROKER } from "./protocol.js";
import { createAgroMonitorSim, createSimulatedRobot } from "./simulator.js";

// Every transport exposes: connect(), send(command), close() and calls
// handlers.onState(state), handlers.onAck(ack), handlers.onLink(kind, detail).

// Online mode: robot and dashboard both talk to an MQTT broker over the internet.
// Works from the HTTPS website, from a phone on mobile data, anywhere.
export function createMqttTransport({ id, key, broker = DEFAULT_BROKER, username, password }, handlers) {
  const topic = topics(id);
  let client;
  let closed = false;
  return {
    kind: "online",
    async connect() {
      handlers.onLink("connecting", "Connecting to the cloud broker…");
      const { default: mqtt } = await import("mqtt");
      if (closed) return;
      client = mqtt.connect(broker, {
        clientId: `agronova-web-${Math.random().toString(16).slice(2, 10)}`,
        clean: true,
        connectTimeout: 10_000,
        reconnectPeriod: 3_000,
        keepalive: 30,
        ...(username && { username }),
        ...(password && { password }),
      });
      client.on("connect", () => {
        client.subscribe([topic.state, topic.status, topic.ack], { qos: 0 });
        handlers.onLink("broker", "Connected to the broker. Waiting for the robot…");
      });
      client.on("reconnect", () => handlers.onLink("connecting", "Reconnecting to the broker…"));
      client.on("offline", () => handlers.onLink("offline", "Internet connection to the broker lost. Retrying…"));
      client.on("error", error => handlers.onLink("error", error.message || "Broker error"));
      client.on("message", (name, payload) => {
        let data;
        try { data = JSON.parse(payload.toString()); } catch { return; }
        if (name === topic.state) handlers.onState(data);
        else if (name === topic.ack) handlers.onAck(data);
        else if (name === topic.status) handlers.onLink(data.online ? "robot" : "robot-offline", data.online ? "Robot online" : "Robot is offline (last will received).");
      });
    },
    async send(command) {
      if (!client?.connected) throw new Error("Not connected to the broker.");
      client.publish(topic.cmd, await signCommand(key, command), { qos: 0 });
    },
    close() {
      closed = true;
      client?.end(true);
    },
  };
}

// Same Wi-Fi mode: direct WebSocket to the robot (ws://agronova.local:81).
// Fastest, works without internet, but browsers only allow it from an http:// page
// (for example the panel the robot serves itself, or `npm run dev` on a laptop).
export function createLocalTransport({ host, key }, handlers) {
  let socket;
  let timer;
  let closed = false;
  const address = host.replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const open = () => {
    handlers.onLink("connecting", `Opening ws://${address}:81 …`);
    try {
      socket = new WebSocket(`ws://${address.replace(/:\d+$/, "")}:81/`);
    } catch (error) {
      handlers.onLink("error", error.message);
      return;
    }
    socket.onopen = () => handlers.onLink("robot", `Connected directly to ${address}`);
    socket.onmessage = event => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.ack) handlers.onAck(data.ack);
      else handlers.onState(data);
    };
    socket.onclose = () => {
      if (closed) return;
      handlers.onLink("robot-offline", "Robot connection closed. Retrying in 3 s…");
      timer = setTimeout(open, 3000);
    };
  };
  return {
    kind: "local",
    async connect() {
      if (location.protocol === "https:") {
        throw new Error("Browsers block ws:// from an https:// page. Use Online mode, or open the robot's own panel.");
      }
      open();
    },
    async send(command) {
      if (socket?.readyState !== WebSocket.OPEN) throw new Error("Robot socket is not open.");
      // crypto.subtle only exists on https/localhost pages, so sign when we can.
      socket.send(key && globalThis.crypto?.subtle ? await signCommand(key, command) : JSON.stringify(command));
    },
    close() {
      closed = true;
      clearTimeout(timer);
      socket?.close();
    },
  };
}

// Demo mode: an in-browser simulated rover, so every control can be tried without hardware.
export function createDemoTransport({ robot: model } = {}, handlers) {
  const robot = model === "agromonitor" ? createAgroMonitorSim(handlers) : createSimulatedRobot(handlers);
  return {
    kind: "demo",
    async connect() {
      handlers.onLink("robot", "Demo robot running in your browser");
      robot.start();
    },
    async send(command) { robot.receive(command); },
    close() { robot.stop(); },
  };
}
