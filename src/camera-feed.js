// Follow the camera address that the camera launcher publishes over MQTT
// (agronova/<robotId>/cam, retained), so nobody has to paste the new tunnel link.
import { DEFAULT_BROKER, camTopic, verifiedCamera } from "./robot/protocol.js";

function read(name) {
  try { return JSON.parse(localStorage.getItem(`agronova.${name}`)); } catch { return null; }
}

/** Calls onCamera(origin) with each valid address. Returns a stop() function. */
export function watchCameraAddress(onCamera) {
  const online = read("online");
  if (!online?.id) return () => {};
  let client = null;
  let stopped = false;
  (async () => {
    try {
      const { default: mqtt } = await import("mqtt");
      if (stopped) return;
      client = mqtt.connect(online.broker || DEFAULT_BROKER, {
        clientId: `agronova-cam-${Math.random().toString(16).slice(2, 10)}`,
        clean: true,
        connectTimeout: 10_000,
        reconnectPeriod: 5_000,
        ...(online.username && { username: online.username }),
      });
      client.on("connect", () => client.subscribe(camTopic(online.id), { qos: 1 }));
      client.on("message", async (_topic, payload) => {
        const origin = await verifiedCamera(payload.toString(), online.key).catch(() => "");
        if (!origin) return;
        try {
          localStorage.setItem("agronova.camera", JSON.stringify(origin));
          localStorage.setItem("agronova.cameraLive", JSON.stringify(origin));
        } catch { /* private mode */ }
        onCamera(origin);
      });
      client.on("error", () => {});
    } catch (error) {
      console.info("AgroNova camera address feed unavailable", error.message);
    }
  })();
  return () => { stopped = true; client?.end(true); };
}
