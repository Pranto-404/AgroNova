# AgroNova camera - one-click start.
# Finds the Tapo camera on this network (even if its IP changed), starts go2rtc + the
# AgroNova bridge, opens a public https link with Cloudflare, sends the link to the website
# (signed with the robot key), copies it and opens the dashboard.
# No passwords or keys live in this file: the camera login is in go2rtc.yaml,
# the robot id/key come from the robot itself (LAN) or robot.json.
$ErrorActionPreference = 'Continue'
$root  = $PSScriptRoot
$dir   = Join-Path $root 'AgroNova-camera'
if (-not (Test-Path (Join-Path $dir 'go2rtc.exe')) -and (Test-Path (Join-Path $root 'go2rtc.exe'))) { $dir = $root }
$yaml  = Join-Path $dir 'go2rtc.yaml'
$robotFile = Join-Path $root 'robot.json'
$log   = Join-Path $env:TEMP 'agronova-tunnel.log'
$dash  = 'https://agronova-rover.vercel.app/dashboard.html'
Set-Location $dir
. (Join-Path $root 'agronova-mqtt.ps1')

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }

function Test-Port($ip, $port, $ms = 600) {
  $c = New-Object Net.Sockets.TcpClient
  try { $t = $c.ConnectAsync($ip, $port); ($t.Wait($ms) -and $c.Connected) } catch { $false } finally { $c.Dispose() }
}

function Get-LanHosts {
  # Every address on this PC's local network(s) (/22 or smaller).
  Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixLength -ge 22 } | ForEach-Object {
    $b = ([Net.IPAddress]$_.IPAddress).GetAddressBytes(); [Array]::Reverse($b); $ip = [BitConverter]::ToUInt32($b, 0)
    $mask = [uint32]([math]::Pow(2, 32) - [math]::Pow(2, 32 - $_.PrefixLength))
    $net = $ip -band $mask; $count = [math]::Pow(2, 32 - $_.PrefixLength)
    for ($i = 1; $i -lt $count - 1; $i++) { $x = [BitConverter]::GetBytes([uint32]($net + $i)); [Array]::Reverse($x); ([Net.IPAddress]$x).ToString() }
  }
}

function Find-Port($hosts, $port, $ms = 1500) {
  $jobs = foreach ($h in $hosts) { $c = New-Object Net.Sockets.TcpClient; [pscustomobject]@{ ip = $h; c = $c; t = $c.ConnectAsync($h, $port) } }
  Start-Sleep -Milliseconds $ms
  foreach ($j in $jobs) { if ($j.t.Status -eq 'RanToCompletion' -and $j.c.Connected) { $j.ip }; $j.c.Dispose() }
}

function Find-Robot($hosts) {
  # The AgroNova robot answers GET /i with {"id":"an...","key":"<32 hex>",...}
  foreach ($ip in @(Find-Port $hosts 80 1200)) {
    try {
      $o = (Invoke-WebRequest "http://$ip/i" -UseBasicParsing -TimeoutSec 2).Content | ConvertFrom-Json -ErrorAction Stop
      if ("$($o.id)" -like 'an*' -and "$($o.key)" -match '^[0-9a-fA-F]{32}$') { return [pscustomobject]@{ id = "$($o.id)"; key = "$($o.key)"; ip = $ip } }
    } catch {}
  }
  $null
}

Say "`n=== AgroNova camera ===`n" Green
if ((Get-Content $yaml -Raw) -match 'CAMERA_USER') { Say 'The camera login is not set yet. Run start-camera.bat once first.' Red; exit 1 }

# ffmpeg (optional): lets go2rtc make JPEG snapshots for Plant Doctor.
if ((Test-Path (Join-Path $dir 'ffmpeg.exe')) -and -not ((Get-Content $yaml -Raw) -match '(?m)^ffmpeg:')) {
  Add-Content -Path $yaml -Value "`nffmpeg:`n  bin: ./ffmpeg.exe"
}

# 1. Stop old copies
Stop-Process -Name go2rtc, agronova-bridge, cloudflared -ErrorAction SilentlyContinue
Start-Sleep -Milliseconds 500

# 2. Find the camera
$hosts = @(Get-LanHosts)
$text  = Get-Content $yaml -Raw
$saved = [regex]::Match($text, '(?m)^\s*-\s*rtsp://[^@\s]+@([\d\.]+):554').Groups[1].Value
Say "Looking for the camera (last known address: $saved)..."
$cam = $null
if ($saved -and (Test-Port $saved 554 800)) { $cam = $saved }
else {
  Say "  Not at $saved. Scanning $($hosts.Count) addresses on this network..."
  $found = @(Find-Port $hosts 554)
  if ($found.Count -ge 1) { $cam = $found[0]; if ($found.Count -gt 1) { Say "  Several RTSP devices: $($found -join ', '). Using $cam." Yellow } }
}
if (-not $cam) {
  Say "`nNo camera video port (RTSP 554) found on this network." Red
  $tapo = @(Find-Port $hosts 8800)
  if ($tapo.Count) {
    Say "Found a Tapo device at: $($tapo -join ', ') - but its video port is switched off." Yellow
    Say 'In the Tapo app: camera > gear > Advanced Settings >'
    Say '  1) Camera Account: make a username + password,'
    Say '  2) Third-Party Compatibility (or "RTSP/ONVIF"): turn it ON.'
    Say 'Then run this again.'
  } else { Say 'Check that the camera is powered on and connected to this router''s Wi-Fi.' }
  exit 2
}
if ($cam -ne $saved) {
  $text = [regex]::Replace($text, '(?m)(^\s*-\s*rtsp://[^@\s]+@)[\d\.]+(:554)', "`${1}$cam`${2}", 1)
  [IO.File]::WriteAllText($yaml, $text)
  Say "  Camera moved to $cam - saved." Yellow
}
Say "Camera found at $cam" Green

# 3. Find the robot (for sending the link to the website)
Say 'Looking for the AgroNova robot...'
$robot = Find-Robot $hosts
if ($robot) {
  $robot | ConvertTo-Json | Set-Content -Path $robotFile -Encoding UTF8
  Say "  Robot $($robot.id) found at $($robot.ip)" Green
} elseif (Test-Path $robotFile) {
  $robot = Get-Content $robotFile -Raw | ConvertFrom-Json
  Say "  Robot not on the network now - using saved robot $($robot.id)" Yellow
} else {
  Say 'Robot not found: turn the robot on, then run again (camera still works, paste the link by hand)' Yellow
}

# 4. Start go2rtc and the bridge
Start-Process .\go2rtc.exe -ArgumentList '-config go2rtc.yaml' -WorkingDirectory $dir -WindowStyle Minimized
$port = 1984
if (Test-Path .\agronova-bridge.exe) { Start-Process .\agronova-bridge.exe -ArgumentList '-config go2rtc.yaml' -WorkingDirectory $dir -WindowStyle Minimized; $port = 1990 }
Start-Sleep 5
if ($port -eq 1990 -and -not (Get-Process agronova-bridge -ErrorAction SilentlyContinue)) { $port = 1984 }
$frame = Join-Path $env:TEMP 'agronova-frame.jpg'
try { Invoke-WebRequest "http://localhost:1984/api/frame.jpeg?src=agronova" -OutFile $frame -TimeoutSec 20 -UseBasicParsing; Say "Camera snapshot OK ($((Get-Item $frame).Length) bytes)" Green }
catch { Say '(Snapshot test skipped - needs ffmpeg.exe next to go2rtc.exe. The live video does not need it.)' DarkGray }

# 5. Public link with Cloudflare
$url = $null
foreach ($try in 1..3) {
  Remove-Item $log -ErrorAction SilentlyContinue
  Say "Opening the public link (try $try)..."
  Start-Process .\cloudflared.exe -ArgumentList "tunnel --url http://localhost:$port --logfile `"$log`"" -WorkingDirectory $dir -WindowStyle Minimized
  for ($i = 0; $i -lt 60 -and -not $url; $i++) {
    Start-Sleep 1
    if (Test-Path $log) { $m = Select-String -Path $log -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1; if ($m) { $url = $m.Matches[0].Value } }
  }
  if ($url) { break }
  Stop-Process -Name cloudflared -ErrorAction SilentlyContinue
  Say 'Cloudflare is busy, waiting 30 s...' Yellow; Start-Sleep 30
}
if (-not $url) { Say 'Could not get a Cloudflare link. Check the internet connection and run this again.' Red; exit 3 }

$ok = $false
for ($i = 0; $i -lt 15 -and -not $ok; $i++) { try { $ok = (Invoke-WebRequest "$url/stream.html" -UseBasicParsing -TimeoutSec 10).StatusCode -eq 200 } catch { Start-Sleep 2 } }

# 6. Send the link to the website (signed with the robot key, kept on the broker)
$sent = $false
if ($robot) {
  try { [void](Publish-CameraLink $robot.id $robot.key $url); $sent = $true; Say 'Camera link sent to the website' Green }
  catch { Say "Could not send the link to the website: $($_.Exception.Message) (camera still works, paste the link by hand)" Yellow }
}

Set-Clipboard $url
Start-Process $dash
Say "`n==============================================================" Green
Say "  YOUR CAMERA LINK (already copied):" Green
Say "  $url" Cyan
if ($sent) { Say '  The website will pick it up by itself.' Green }
else { Say '  On the dashboard: click the Camera box, press Ctrl+V, press Show.' Green }
Say "  Link check: $(if ($ok) { 'working' } else { 'not answering yet - give it a minute' })"
Say '  Keep the camera running: do not shut down this PC.' Green
Say "==============================================================`n" Green
