@echo off
title AgroNova camera
cd /d "%~dp0"
if not exist go2rtc.exe (echo go2rtc.exe is missing. Extract the whole zip first. & pause & exit /b 1)

findstr /c:"CAMERA_USER" go2rtc.yaml >nul
if %errorlevel%==0 (
  echo.
  echo First time setup. Type the Camera Account you made in the Tapo app.
  echo In the Tapo app also turn ON: Advanced Settings - Third-Party Compatibility.
  echo.
  set /p CAMUSER=Camera username: 
  set /p CAMPASS=Camera password: 
  powershell -NoProfile -Command "$t = Get-Content -Raw 'go2rtc.yaml'; $u = [uri]::EscapeDataString($env:CAMUSER.Trim()); $p = [uri]::EscapeDataString($env:CAMPASS.Trim()); $t = $t.Replace('CAMERA_USER', $u).Replace('CAMERA_PASSWORD', $p); Set-Content -NoNewline -Path 'go2rtc.yaml' -Value $t"
  echo Saved. Next time it will not ask again.
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-agronova.ps1"
echo.
echo Keep this window open while you want video.
pause
