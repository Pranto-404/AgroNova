#!/usr/bin/env bash
# AgroNova camera bridge for macOS / Linux / Raspberry Pi.
# Needs go2rtc and (optionally) cloudflared on PATH or in this folder.
set -euo pipefail
cd "$(dirname "$0")"
GO2RTC=$(command -v go2rtc || echo ./go2rtc)
[ -x "$GO2RTC" ] || { echo "go2rtc not found. See README.md"; exit 1; }
"$GO2RTC" -config go2rtc.yaml &
trap 'kill $!' EXIT
echo "Local camera: http://localhost:1984/stream.html?src=agronova"
CLOUDFLARED=$(command -v cloudflared || echo ./cloudflared)
if [ -x "$CLOUDFLARED" ]; then
  echo 'Copy the https://....trycloudflare.com address into Mission Control > Camera and press "Save on robot".'
  "$CLOUDFLARED" tunnel --url http://localhost:1984
else
  echo "cloudflared not found: camera works on this Wi-Fi only (http://<this-computer-ip>:1984)."
  wait
fi
