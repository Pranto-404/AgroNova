@echo off
REM AgroNova camera bridge for Windows.
REM Put go2rtc.exe and cloudflared.exe in this folder (download links in README.md).
cd /d "%~dp0"
if not exist go2rtc.exe (echo go2rtc.exe is missing. See README.md & pause & exit /b 1)
start "AgroNova camera (go2rtc)" go2rtc.exe -config go2rtc.yaml
echo.
echo Local camera:  http://localhost:1984/stream.html?src=agronova
echo Same Wi-Fi:    http://THIS-LAPTOP-IP:1984  (paste in the robot panel)
echo.
if not exist cloudflared.exe (echo cloudflared.exe not found: the camera works on this Wi-Fi only. & pause & exit /b 0)
echo Starting a free internet tunnel. Copy the https://....trycloudflare.com address below
echo into Mission Control ^> Camera and press "Save on robot".
cloudflared.exe tunnel --url http://localhost:1984
