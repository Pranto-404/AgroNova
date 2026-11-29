# AgroNova AI Calling

Open [AI Calling](https://agronova-rover.vercel.app/#robot-link), expand **Set up a device**, and generate a key. Save the full device key privately on the device or its bridge. Use the shorter pairing code in the website. Clock times are shown in the browser’s local timezone.

The dashboard and device both make outbound HTTPS requests to the [AgroNova relay](https://agronova-robot-relay.onrender.com/health). The device reports its Wi-Fi address, heartbeat and any valid readings. You can leave the IP field empty to show the reported address or fill it in to require a match. If you use the LAN bridge, you can check its port as well. Router port forwarding is unnecessary for this route.

## A. Rover firmware already serves JSON on the LAN

Download [the Python bridge](https://agronova-rover.vercel.app/connect/agronova-bridge.py). On a computer connected to the same Wi-Fi as the rover, run:

```powershell
py -3 .\agronova-bridge.py --ip 192.168.1.25 --port 80 --path /telemetry
```

Use the rover’s actual address, port and existing read-only JSON path. Enter the device key at the prompt. Use the printed pairing code on the dashboard. The bridge supports a flat JSON object with any subset of the fields listed below. If the firmware uses different field names or nests them, map them in the bridge or change the JSON route in the existing firmware.

The dashboard distinguishes an online bridge from a reachable robot endpoint. A ping acknowledges the bridge process. **Request sensor update** acknowledges a fresh readable sample or reports that the source had no valid reading. Leave the bridge running while connected.

## B. ESP32 will connect directly

Download [the ESP32 starter](https://agronova-rover.vercel.app/connect/AgroNovaRelay.ino). It uses ESP32 Arduino core 3.x and ArduinoJson 7. Add Wi-Fi credentials, the device key, and the correct verified root CA for the relay’s HTTPS certificate. On a spare or bench controller, open Serial Monitor at 115200 baud and look for the IP and pairing code. For an existing rover, merge the relay functions into its firmware and populate `collectTelemetry()` from its actual calibrated readings. The starter sends heartbeats even before sensor fields are wired in. Review timing and integrate network I/O outside any time-sensitive motor control loop.

## Telemetry fields

| JSON key | Unit |
| --- | --- |
| `soilMoisturePct` | % |
| `temperatureC` | °C |
| `humidityPct` | % relative humidity |
| `nitrogenMgKg` | mg/kg |
| `phosphorusMgKg` | mg/kg |
| `potassiumMgKg` | mg/kg |
| `batteryV` | V |
| `distanceCm` | cm |

Omit unavailable readings. For example, the JSON shape with moisture and temperature is `{"soilMoisturePct":27.5,"temperatureC":26.2}`. The numbers are examples. The relay keeps the last complete sample it received and timestamps it separately from the heartbeat. It holds current sessions in memory. After a relay restart the running device registers again automatically.

Available requests are ping and sensor refresh. The robot’s existing firmware owns its local motion and tools.

## Firmware protocol

Send JSON to `POST https://agronova-robot-relay.onrender.com/v1/device` with `Content-Type: application/json` and `Authorization: Bearer <device-key>`. Example body for an ESP32 heartbeat with one sensor:

```json
{"ip":"192.168.1.25","source":"esp32","telemetry":{"soilMoisturePct":27.5}}
```

Use the device’s real IP and readings. Around one request every three seconds is sufficient. The reply contains `command: null` or a command object with an `id` and an `action` of `ping` or `refresh`. To acknowledge it, send `"ack":{"id":"<command id>","status":"ok"}` in the next request. A refresh should carry a valid new sample or acknowledge with `"status":"unavailable"`. Treat repeated command IDs as the same request. Never print or publish the device key.
