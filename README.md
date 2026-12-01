# AgroNova

AgroNova is a modular precision agriculture rover prototype. The public showcase includes an interactive 3D model, a five-step example field workflow, and original prototype photography.

## Pages

| Page | What it does |
| --- | --- |
| `/` | Showcase: 3D model, field lab, systems, measurements, AI Calling relay |
| `/dashboard.html` | **Mission Control**: live sensors, camera, drive joystick, drill, seeder, pump, brushes, arm, e-stop, trends and CSV export. `#demo` runs a simulated robot |
| `/technology.html`, `/team.html`, `/achievements.html` | Technology stack, team and awards (from the earlier AgroRover site) |

## Connect the real robot

Upload [`firmware/AgroNova`](firmware/AgroNova) to the ESP32, join the robot's **AgroNova** hotspot (password `12345678`) and open `http://192.168.4.1` for the offline control page. Open `http://192.168.4.1/wifi` once to give the robot an internet Wi-Fi; it then links itself to Mission Control through a free MQTT broker. [`firmware/AgroNovaSensors`](firmware/AgroNovaSensors) is a separate version with soil, air and distance sensors. Full guide with wiring, camera bridge and troubleshooting (English + বাংলা): [`docs/ROBOT-SETUP.md`](docs/ROBOT-SETUP.md).

## Run locally

Requires Node.js 22.12 or later.

```sh
npm ci
npm run dev
```

Use `npm run build` to generate the static site in `dist/` and `npm test` to run the relay, protocol and MQTT link tests. The Vercel configuration uses Vite and serves the build without a backend or authentication.

The 3D model is a visual interpretation of the supplied prototype photos and concept materials. The showcase labels the existing physical hardware, the documented system design, and features pending field validation. The full showcase script is bundled in `public/AgroNova_Showcase_Script.pdf`.
