# AgroNova Camera

Puts the AgroNova rover's Tapo PTZ camera (C200 and similar) on the AgroNova website,
live and with pan/tilt arrows, from any phone or laptop. Set it up once on a Windows
laptop; after that it starts by itself.

**Download:** [AgroNova-Camera-Setup.zip](https://github.com/Pranto-404/AgroNova/releases/latest/download/AgroNova-Camera-Setup.zip)
from the [Releases page](https://github.com/Pranto-404/AgroNova/releases). It has everything,
including go2rtc and cloudflared, so nothing else is downloaded during setup.
The scripts in this folder are the same ones that are in the zip.

```
Tapo camera ──Wi-Fi──► this laptop (go2rtc + AgroNova bridge) ──Cloudflare link──► website (phone / laptop)
```

## What you need

- A Windows 10 or 11 laptop (64-bit; Windows on ARM also works). No admin rights,
  no Node, Python or Go needed. Everything is inside this zip.
- The Tapo camera and the laptop on the **same Wi-Fi**.
- Internet on that Wi-Fi.

> University or office Wi-Fi often blocks devices from seeing each other, so the laptop
> cannot find the camera there. Use a home router or a phone hotspot (2.4 GHz) instead.

## Setup (once, about 3 minutes)

1. **Tapo app** › your camera › gear icon › **Advanced Settings**:
   - **Camera Account**: make a username and password (this is *not* your Tapo cloud login).
   - **Third-Party Compatibility** (or "RTSP/ONVIF"): **ON**.
2. Connect the laptop to the same Wi-Fi as the camera, and turn the camera on.
3. Right-click the zip › **Extract All**. Open the new folder.
4. Double-click **INSTALL.bat**.
   - Type the camera username and password.
   - "Keep this laptop awake while charging?" › press Enter (yes).
   - If Windows Firewall asks, click **Allow**.
   - If Windows says "Windows protected your PC": **More info › Run anyway**.
5. When it says **SETUP DONE**, the website opens with the camera.

The installer copies everything to `%LOCALAPPDATA%\AgroNova-Camera`, makes it start
with Windows, and puts an **AgroNova Camera** icon on the desktop. You can delete the
extracted folder afterwards.

## Every day

Turn the laptop on. Turn the camera on. That is all. Open the website on any phone or
laptop and the camera shows up; hold an arrow on the video to turn it.

## The AgroNova Camera window (desktop icon)

| Part | What it does |
| --- | --- |
| Status | **Camera is LIVE**, Camera not found, Camera password changed, or Waiting for internet |
| Open website / Copy link | Opens Mission Control with this camera, or copies the camera link |
| Restart | Restarts the video. The link stays the same |
| Log | Shows what the camera program did |
| **Camera IP** + Use this IP | If the camera is not found by itself, type its IP (Tapo app › camera › gear › Device Info) |
| Find again | Looks for the camera on this Wi-Fi again |
| **Username / Password** + Save login | Checks the new login with the camera before saving it |
| **Robot ID / Robot key** + Save robot | So phones get the camera link by themselves (see below) |

## What happens by itself

- **Camera IP changes**: found again within ~15 s. The camera's hardware (MAC) address is
  remembered, so the right camera is picked even if other cameras are on the Wi-Fi.
- **Camera password changed in the Tapo app**: the window opens and asks for the new one.
  After a wrong login it checks only every 10 minutes, so the camera does not lock itself.
- **Internet drops or the link stops answering**: a new link is made and sent to the website.
- **Restart, new IP or new login**: the link does not change, so open pages keep working.
- **Laptop restarts**: everything starts again when you sign in.

## Phones: send the link to the website automatically

The camera link reaches phones through the robot's ID. Either:

- turn the AgroNova robot on once on the same Wi-Fi (it is found by itself), or
- type the **Robot ID** (starts with `an`) and **Robot key** (32 characters, on the robot
  panel) in the window and press **Save robot**.

On the phone, the website must have been connected to that robot once (Mission Control ›
Online › Robot ID + key). Until then, use **Open website** or **Copy link** on the laptop.

## Problems

| You see | Do this |
| --- | --- |
| Camera not found | Camera on? Same Wi-Fi as the laptop? Type its IP in the window. |
| "A Tapo device is at … but its video is off" | Tapo app › Advanced Settings › Third-Party Compatibility: ON |
| Camera password changed | Type the Camera Account (not the Tapo cloud login) in the window |
| Waiting for internet | Check the laptop's internet |
| Website shows an error | Refresh the page, or press Open website in the window |
| Video is 2–3 s late | Normal for this camera over the internet. On the same Wi-Fi it is faster |
| Video stops when the lid closes | Run INSTALL.bat again and answer yes to "keep awake", or keep the laptop open |

**Tip:** in the router's admin page, reserve a fixed IP for the camera's MAC address
(DHCP reservation). Then its IP never changes.

## Privacy

Anyone who has the camera link can watch the video. The link changes when the internet
drops, and stops working when the laptop is off. The camera password stays on this laptop
(`%LOCALAPPDATA%\AgroNova-Camera\go2rtc.yaml`) and is never sent to the website.

## Remove

Double-click **UNINSTALL.bat** (stops it, removes the auto-start, the desktop icon and the
installed files).

## What is in this zip

| File | Purpose |
| --- | --- |
| INSTALL.bat / install.ps1 | One-time setup |
| UNINSTALL.bat / uninstall.ps1 | Removes everything |
| agronova-camera-service.ps1 | Background program: finds the camera, keeps video and link alive |
| camera-status.ps1 | The AgroNova Camera window |
| agronova-common.ps1, agronova-mqtt.ps1 | Shared helpers (camera search, login check, MQTT) |
| go2rtc.template.yaml | Video settings template (your login is added during setup) |
| go2rtc.exe | Turns the camera's RTSP video into browser video ([go2rtc](https://github.com/AlexxIT/go2rtc), MIT) |
| cloudflared.exe | Makes the public https link ([cloudflared](https://github.com/cloudflare/cloudflared), Apache-2.0) |
| agronova-bridge.exe | Passes video through and adds pan/tilt over ONVIF; source in `source/agronova-bridge` |
| licenses/ | Licenses of the bundled programs |

Mac and Linux: this automatic setup is Windows only. On a Mac or Raspberry Pi, the
manual bridge in the AgroNova repo (`tools/camera-bridge/start-camera.sh`) still works.

---

## বাংলায় সংক্ষেপে

**একবার সেটআপ:**

1. Tapo app › ক্যামেরা › গিয়ার › Advanced Settings: **Camera Account** বানান, আর **Third-Party Compatibility** চালু করুন।
2. ল্যাপটপ আর ক্যামেরা একই Wi-Fi-তে রাখুন, ক্যামেরা চালু করুন।
3. zip-এ রাইট ক্লিক › **Extract All**, তারপর **INSTALL.bat** ডাবল ক্লিক।
4. ক্যামেরার username/password দিন, Firewall জিজ্ঞেস করলে **Allow**।

**প্রতিদিন:** ল্যাপটপ চালু করুন, ক্যামেরা চালু করুন। ফোন বা ল্যাপটপে ওয়েবসাইট খুললেই ক্যামেরা আসবে।

**সমস্যা হলে:** ডেস্কটপের **AgroNova Camera** আইকন খুলুন। ক্যামেরা না পেলে সেখানে IP লিখে **Use this IP** চাপুন। পাসওয়ার্ড বদলালে নতুনটা লিখে **Save login** চাপুন। ফোনে নিজে নিজে আনতে Robot ID আর key দিয়ে **Save robot** চাপুন।

বিশ্ববিদ্যালয় বা অফিসের Wi-Fi-তে অনেক সময় ডিভাইসগুলো একে অপরকে দেখতে পায় না। তখন বাসার রাউটার বা ফোনের হটস্পট ব্যবহার করুন।
