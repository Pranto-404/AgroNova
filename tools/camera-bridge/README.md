# Camera bridge

**Easiest (Windows): automatic setup.** Download [AgroNova-Camera-Setup.zip](https://github.com/Pranto-404/AgroNova/releases/latest/download/AgroNova-Camera-Setup.zip), extract it and double-click `INSTALL.bat`. It starts with Windows, finds the camera again when its IP changes, asks for the new login when the Tapo password changes, keeps one link alive and sends it to the website. Guide: [AUTO-SETUP.md](AUTO-SETUP.md). The manual steps below still work.

PTZ Wi-Fi cameras (Tapo, Imou, EZVIZ, Xiaomi…) send video as RTSP. Browsers cannot play RTSP, so a small free program, [go2rtc](https://github.com/AlexxIT/go2rtc), converts it to WebRTC on a laptop or Raspberry Pi that is on the same Wi-Fi as the robot. [cloudflared](https://github.com/cloudflare/cloudflared) then gives it a free `https://…trycloudflare.com` address, so the camera also works inside the online dashboard and on mobile data.

## Windows, step by step

1. Download `go2rtc_win64.zip` from the [go2rtc releases](https://github.com/AlexxIT/go2rtc/releases) and put `go2rtc.exe` in this folder.
2. Download `cloudflared-windows-amd64.exe` from the [cloudflared releases](https://github.com/cloudflare/cloudflared/releases), rename it to `cloudflared.exe` and put it in this folder.
3. Open `go2rtc.yaml` in Notepad and change the `rtsp://` line to your camera's user, password and IP address.
4. Double-click `start-camera.bat`. Allow it through Windows Firewall when asked.
5. Copy the `https://….trycloudflare.com` address it prints. In Mission Control, paste it in the **Camera** box, press **Show**, then **Save on robot**. Every phone that opens the dashboard now gets the camera automatically.

The tunnel address changes each time you restart cloudflared. Paste the new one and press **Save on robot** again. For a permanent address, create a free named Cloudflare Tunnel.

On the same Wi-Fi you can also skip the tunnel and save `http://<laptop-ip>:1984` on the robot. The robot's own panel (`http://agronova.local`) shows it.

## Privacy

Anyone who has the `trycloudflare.com` link can watch the camera. `allow_paths` in `go2rtc.yaml` keeps the admin API closed. Close the window to stop sharing.

## Pan and tilt

Pan/tilt still works from the camera maker's app. go2rtc only carries the video.
