# Connect the AgroNova robot (step by step)

When this is done, you turn the robot on and everything connects by itself: sensors, camera, wheels, drill, seeder, pump, brushes and arm, on the website and on your phone.

```
                 same Wi-Fi (no internet needed)
  Phone/laptop ────────────────────────────────► http://agronova.local  (robot's own panel)
       │
       │ internet (anywhere, mobile data OK)
       ▼
  Website Mission Control ──► MQTT broker (HiveMQ, free) ◄── ESP32 robot
                                                            ▲
  Laptop on robot Wi-Fi: go2rtc + cloudflared ──► camera ───┘ (address saved on the robot)
```

- **Robot IP:** on Mission Control, choose **Robot IP**, type `192.168.4.1` (on the agromonitor hotspot) or the IP on the LCD, and press **Connect**. The robot's own control panel opens. It is the fastest way and needs no internet, like the old "Enter your IP" page. Shortcut: `/dashboard.html#ip`.
- **Online:** the robot and the website both connect to a free cloud MQTT broker. Commands are signed with a secret **robot key**, so nobody else can drive your robot even though the broker is public.
- **Compared with the earlier AgroRover:** its workflow chart sends sensor data ESP32 → Firebase Realtime Database → web dashboard, drives the arm and wheels with an FS-i6 RC remote, and sends the camera to a Raspberry Pi. AgroNova keeps the same idea (ESP32 → cloud → website) but uses a free MQTT broker, so it needs no Firebase project or keys and carries control commands as well as data. The FS-i6 remote can stay as a manual backup.
- **Demo:** Mission Control has a simulated robot, so you can practise before the hardware is ready (`/dashboard.html#demo`).

---

## 1. What you need

| Part | Notes |
| --- | --- |
| ESP32 DevKit (38-pin) | main controller |
| Dual H-bridge (L298N, BTS7960 ×2 or TB6612) | left wheels on side A, right wheels on side B |
| Stepper driver (A4988 / DRV8825 / TB6600) | vertical drill travel (belt module) |
| 3 relay or MOSFET channels | auger motor, pump, brush motor |
| PCA9685 16-channel servo board | arm (base, shoulder, elbow, gripper) and seed gate servo |
| MAX485 module | for the 3-probe RS485 soil sensor (moisture, temp, EC, pH, N, P, K) |
| DHT22 | air temperature and humidity |
| HC-SR04 | obstacle distance (echo through a 1k/2k divider) |
| 16×2 LCD with I²C backpack | shows Wi-Fi, IP and robot ID |
| Voltage divider to GPIO34 | battery voltage (e.g. 30 kΩ / 10 kΩ for a 3S pack) |

Power the motors and servos from their own supply (the servo board needs 5–6 V, 3 A or more). **Connect all grounds together.**

## 2. Wiring (default pins)

All pins are in [`firmware/AgroNova/config.h`](../firmware/AgroNova/config.h). Change them there if your wiring is different.

| Function | ESP32 pin | Goes to |
| --- | --- | --- |
| Left wheels IN1 / IN2 / EN | 26 / 27 / 14 | H-bridge IN1 / IN2 / ENA |
| Right wheels IN1 / IN2 / EN | 25 / 33 / 32 | H-bridge IN3 / IN4 / ENB |
| Drill STEP / DIR / EN | 18 / 19 / 23 | stepper driver |
| Auger relay | 5 | relay IN1 |
| Pump relay | 13 | relay IN2 |
| Brush relay | 2 | relay IN3 |
| I²C SDA / SCL | 21 / 22 | LCD + PCA9685 (shared) |
| Soil sensor RX / TX / DE+RE | 16 / 17 / 4 | MAX485 RO / DI / DE+RE, A/B to sensor |
| DHT22 data | 15 | DHT22 |
| Ultrasonic TRIG / ECHO | 12 / 35 | HC-SR04 (ECHO via divider) |
| Battery sense | 34 | divider midpoint |
| PCA9685 channels 0–4 | – | base, shoulder, elbow, grip, seed gate servos |

No PCA9685? Set `ARM_USE_PCA9685 false` and put five free GPIO numbers in the `SERVO_*_CH` lines.

## 3. Flash the firmware (once)

1. Install [Arduino IDE 2](https://www.arduino.cc/en/software).
2. **File › Preferences › Additional boards URLs:** `https://espressif.github.io/arduino-esp32/package_esp32_index.json`. Then **Tools › Board › Boards Manager**, install **esp32 by Espressif** (3.x).
3. **Tools › Manage Libraries**, install: `WiFiManager` (tzapu), `PubSubClient`, `ArduinoJson` (7.x), `WebSockets` (Markus Sattler), `Adafruit PWM Servo Driver Library`, `DHT sensor library` (Adafruit), `LiquidCrystal I2C` (Frank de Brabander). Add `ESP32Servo` only if you do not use a PCA9685.
4. Open `firmware/AgroNova/AgroNova.ino`. Board: **ESP32 Dev Module**. Choose the COM port and press **Upload**.
5. Open **Serial Monitor** at 115200 baud to see what the robot is doing.

## 4. Wi-Fi: the robot's hotspot and the internet

The robot always makes its own Wi-Fi hotspot, **`agromonitor`** (password **`12345678`**), the same name as before.

**Without internet (field use):** join `agromonitor` from your phone and open **`http://192.168.4.1`**. Tap **Robot control panel**. Everything works from there: sensors, wheels, drill, seeder, pump, brushes, arm and camera.

**To connect the website (once):** a hotspot on its own has no internet, so the robot also needs an internet Wi-Fi to reach the website. This can be your router or a second phone's hotspot.

1. Join `agromonitor` and open `http://192.168.4.1`.
2. Tap **Configure WiFi**, choose the internet Wi-Fi, type its password and **Save**. Leave the broker fields as they are.
3. The robot joins that Wi-Fi and stays connected to it every time it powers on. The `agromonitor` hotspot stays on too. The LCD shows the internet IP, `agronova.local`, the robot ID and `Cloud: online`.

If a phone or router hotspot is itself named `agromonitor` (password `12345678`), the robot finds it on first boot and uses it for internet automatically. Its own hotspot is then called `agromonitor-robot`.

To change the internet Wi-Fi, hold the **BOOT** button for 5 seconds or press **Forget internet Wi-Fi** on the panel.

## 5. Open the robot's panel and pair the website

1. With your phone on the same Wi-Fi, open `http://agronova.local`. On Android, if `.local` does not open, use the IP shown on the LCD, like `http://192.168.1.50`.
2. The panel already works. Try the drive buttons, the pump and the sensors.
3. Tap **Online dashboard link**. It opens the website's Mission Control already paired (robot ID and key are in the link and stay in your browser). **Bookmark it.** From now on it connects from anywhere, even on mobile data.

To pair another phone, open the panel again and send it the link, or type the robot ID and key into Mission Control by hand.

## 6. Camera

The PTZ camera speaks RTSP, which browsers cannot play. Follow [`tools/camera-bridge/README.md`](../tools/camera-bridge/README.md):

1. Put your camera's RTSP address in `go2rtc.yaml`.
2. Run `start-camera.bat` on a laptop that is on the robot's Wi-Fi.
3. Copy the `https://….trycloudflare.com` address into Mission Control › Camera, press **Show**, then **Save on robot**.

The robot stores the address and shares it with every dashboard, so the camera appears automatically next time. If you use an **ESP32-CAM** instead, save its `http://<ip>:81/stream` address. It shows in the robot panel directly, and online through the bridge.

## 7. Safety built into the firmware

- Wheels stop **0.7 s** after the last drive command, or if Wi-Fi drops.
- Forward driving stops when the ultrasonic sensor sees something closer than **20 cm**.
- **Emergency stop** cuts wheels, drill, auger, pump and brushes and blocks new commands until released.
- Auto-watering runs on the robot itself and waits 60 s between checks, so it never floods the soil.
- Online commands must carry a valid signature from the robot key and a fresh timestamp. Old or copied commands are ignored.

## 8. Troubleshooting

| Problem | Fix |
| --- | --- |
| Website says "Waiting for robot" but the panel works | The robot has no internet. Open `http://192.168.4.1` on the `agromonitor` hotspot and set an internet Wi-Fi. |
| `agronova.local` does not open | Use the IP on the LCD. Some Android phones do not support `.local`. |
| Dashboard says "Waiting for robot" | Check the LCD page that says `Cloud: online`. The Wi-Fi needs internet for Online mode. Some school/office networks block port 1883: use a phone hotspot or set port 8883 with HiveMQ Cloud. |
| "Wrong robot key" in the log | Open the panel again and use its link. The key is made on the robot's first boot. |
| "Clock mismatch" | Set your phone's date and time to automatic. |
| A wheel side runs backwards | Set `WHEEL_L_INVERT` or `WHEEL_R_INVERT` to `true`. |
| Motors hum but do not turn | Raise `WHEEL_MIN_DUTY`. |
| "Drill down" moves up | Change `DRILL_DOWN_DIR` to `LOW`. |
| Relays are on when they should be off | Set `RELAY_ACTIVE_LOW` to `false`. |
| Soil values show "—" | Check A/B wires, the 12 V supply of the sensor, and `SOIL_BAUD` (4800 or 9600). |
| Camera box says "Local only" | You pasted an `http://` address on the https website. Use the tunnel's https address. |

## 9. Own private broker (optional)

The public HiveMQ broker is shared. Commands are protected by the robot key, but anyone who knows your robot ID could read its sensor values. For a private setup, create a free [HiveMQ Cloud](https://www.hivemq.com/products/mqtt-cloud-broker/) cluster, then:

- In the robot's setup portal: host = your cluster host, port = `8883`, username and password.
- In Mission Control › Online › Advanced: `wss://<your-cluster-host>:8884/mqtt` with the same username and password. The robot's **Online dashboard link** fills in the broker for you.

## Message format (for developers)

Topics: `agronova/<robotId>/state` (robot → web, every second, retained), `…/status` (`{"online":true|false}`, retained, last-will), `…/cmd` (web → robot) and `…/ack` (robot → web).

A command is `{"p":"<json>","s":"<hmac>"}` where `<json>` is for example `{"c":"pump","on":true,"ms":3000,"seq":1764583000000,"id":"7"}` and `s` is HMAC-SHA256 of that exact text, using the 32-character robot key text as the key. The same JSON (unsigned) works on the robot's local WebSocket, `ws://agronova.local:81`. The full command list is in [`src/robot/protocol.js`](../src/robot/protocol.js) (`validateCommand`).

The robot also serves `/telemetry` in the flat format used by the older AI Calling LAN bridge (`public/connect/agronova-bridge.py`), so that path keeps working.

---

## বাংলায় সংক্ষেপে

1. **ফার্মওয়্যার আপলোড:** Arduino IDE দিয়ে `firmware/AgroNova/AgroNova.ino` ESP32-এ আপলোড করুন। পিন আলাদা হলে `config.h` ঠিক করে নিন।
2. **Wi-Fi সেটআপ:** রোবট সবসময় নিজের হটস্পট **agromonitor** চালু রাখে (পাসওয়ার্ড `12345678`)। ফোনে এটাতে কানেক্ট করে `http://192.168.4.1` খুলুন। ইন্টারনেট ছাড়াই **Robot control panel** থেকে সব চালানো যাবে। ওয়েবসাইটের জন্য রোবটের ইন্টারনেট লাগবে। তাই একই পেজে **Configure WiFi** চেপে রাউটার বা আরেকটা ফোনের হটস্পট সিলেক্ট করে পাসওয়ার্ড দিন। এটা একবারই করতে হবে।
3. **রোবটের প্যানেল:** একই Wi-Fi-তে থেকে `http://agronova.local` (বা LCD-তে দেখানো IP) খুলুন। ইন্টারনেট ছাড়াই এখান থেকে সব কন্ট্রোল করা যায়।
4. **ওয়েবসাইটের সাথে কানেক্ট:** প্যানেলে **Online dashboard link**-এ চাপ দিন। ওয়েবসাইটের Mission Control খুলে নিজে থেকেই রোবটের সাথে জোড়া লেগে যাবে। লিংকটা বুকমার্ক করে রাখুন, এরপর যেকোনো জায়গা থেকে (মোবাইল ডাটা দিয়েও) রোবট চালাতে পারবেন।
5. **ক্যামেরা:** ল্যাপটপে `tools/camera-bridge/start-camera.bat` চালান। যে `https://…trycloudflare.com` লিংক আসবে সেটা Mission Control-এর Camera ঘরে দিয়ে **Save on robot** চাপুন। এরপর ক্যামেরা নিজে থেকেই আসবে।
6. **নিরাপত্তা:** বাটন ছেড়ে দিলে বা Wi-Fi চলে গেলে ০.৭ সেকেন্ডে চাকা থেমে যায়। সামনে ২০ সেমির মধ্যে বাধা থাকলে সামনে যাবে না। **EMERGENCY STOP** চাপলে সব মোটর বন্ধ হয়ে যায়।
