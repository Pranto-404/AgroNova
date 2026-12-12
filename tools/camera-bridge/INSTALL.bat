@echo off
title AgroNova camera setup
cd /d "%~dp0"
if not exist "%~dp0install.ps1" (
  echo Right-click the zip and choose "Extract All" first, then open INSTALL.bat from the new folder.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
pause
