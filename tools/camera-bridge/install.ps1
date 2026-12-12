# AgroNova camera - one-time setup (run INSTALL.bat).
# After this, the camera reaches the website by itself every time this PC is on.
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
$src  = $PSScriptRoot
$dest = Join-Path $env:LOCALAPPDATA 'AgroNova-Camera'
$dash = 'https://agronova-rover.vercel.app/dashboard.html'
. (Join-Path $src 'agronova-common.ps1')

function Say($msg, $color = 'Gray') { Write-Host $msg -ForegroundColor $color }
function Ask($q) { (Read-Host $q).Trim() }

Say "`n=== AgroNova camera setup ===`n" Green

# 1. Stop any old copy and put the program files in place.
Stop-AgroNovaCamera
New-Item -ItemType Directory -Force -Path $dest | Out-Null
foreach ($f in 'agronova-camera-service.ps1', 'agronova-common.ps1', 'agronova-mqtt.ps1', 'camera-status.ps1', 'uninstall.ps1', 'agronova-bridge.exe') {
  $from = @((Join-Path $src $f), (Join-Path $src "agronova-bridge\$f"), (Join-Path $src "AgroNova-camera\$f")) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $from) {
    Say "$f is missing. Use AgroNova-Camera-Setup.zip from tools/camera-bridge on GitHub (it has everything) and run INSTALL.bat from there." Red
    exit 1
  }
  Copy-Item $from $dest -Force
}

# 2. go2rtc (video) and cloudflared (public link): use a copy next to this file, else download.
function Get-Tool($name, $url, [switch]$zip) {
  $target = Join-Path $dest $name
  foreach ($p in (Join-Path $src $name), (Join-Path $src "AgroNova-camera\$name")) {
    if (Test-Path $p) { Copy-Item $p $target -Force; return }
  }
  if (Test-Path $target) { return }
  Say "Downloading $name ..."
  if ($zip) {
    $tmp = Join-Path $env:TEMP 'agronova-go2rtc.zip'; $out = Join-Path $env:TEMP 'agronova-go2rtc'
    Invoke-WebRequest $url -OutFile $tmp -UseBasicParsing
    Remove-Item $out -Recurse -Force -ErrorAction SilentlyContinue
    Expand-Archive $tmp -DestinationPath $out -Force
    $exe = Get-ChildItem $out -Recurse -Filter '*.exe' | Select-Object -First 1  # e.g. go2rtc_windows_amd64.exe
    Copy-Item $exe.FullName $target -Force
  } else {
    Invoke-WebRequest $url -OutFile $target -UseBasicParsing
  }
}
try {
  Get-Tool 'go2rtc.exe' 'https://github.com/AlexxIT/go2rtc/releases/latest/download/go2rtc_win64.zip' -zip
  Get-Tool 'cloudflared.exe' 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
} catch {
  Say "Download failed: $($_.Exception.Message)" Red
  Say 'Check the internet and run INSTALL.bat again.' Red
  exit 1
}
Get-ChildItem $dest | Unblock-File -ErrorAction SilentlyContinue

# 3. Camera login (the Camera Account made in the Tapo app, not the Tapo cloud login).
$yaml = Join-Path $dest 'go2rtc.yaml'
$keep = $false
$old = @($yaml, (Join-Path $src 'go2rtc.yaml'), (Join-Path $src 'AgroNova-camera\go2rtc.yaml')) |
  Where-Object { (Test-Path $_) -and -not ((Get-Content $_ -Raw) -match 'CAMERA_USER') } | Select-Object -First 1
if ($old) {
  $keep = (Ask 'A camera login is already saved. Keep it? (Y/n)') -notmatch '^[nN]'
  if ($keep -and $old -ne $yaml) { Copy-Item $old $yaml -Force }
}
if (-not $keep) {
  Say 'In the Tapo app: camera > gear > Advanced Settings' Cyan
  Say '  1) Camera Account: make a username + password' Cyan
  Say '  2) Third-Party Compatibility (RTSP/ONVIF): ON' Cyan
  $u = Ask 'Camera username'
  $sp = Read-Host 'Camera password' -AsSecureString
  $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sp))
  $tpl = Join-Path $src 'go2rtc.template.yaml'; if (-not (Test-Path $tpl)) { $tpl = Join-Path $src 'go2rtc.yaml' }
  $t = Get-Content $tpl -Raw
  $t = $t.Replace('CAMERA_USER', [uri]::EscapeDataString($u)).Replace('CAMERA_PASSWORD', [uri]::EscapeDataString($p))
  [IO.File]::WriteAllText($yaml, $t)
}

# 4. Find the camera now (so the first start is quick).
Say "`nLooking for the camera on this Wi-Fi ..."
$hosts = @(Get-LanHosts)
$cam = Get-SavedCamera $yaml
if (-not ($cam -and (Test-Port $cam 554 800))) {
  $found = @(Find-Port $hosts 554)
  if ($found.Count) { $cam = $found[0]; Set-SavedCamera $yaml $cam } else { $cam = $null }
}
if ($cam) {
  Say "  Camera found at $cam" Green
  $login = Get-CameraLogin $yaml
  if ($login -and (Test-CameraLogin $cam $login.user $login.pass $login.path) -eq 'wrong') {
    Say '  The camera says this username/password is wrong.' Red
    [void](Read-CameraLogin $yaml)
  }
}
else {
  Say '  Camera not found right now. That is OK: it will connect by itself when it is on this Wi-Fi.' Yellow
  if (@(Find-Port $hosts 8800).Count) { Say '  A Tapo device answers, but its video is off: turn ON Third-Party Compatibility in the Tapo app.' Yellow }
}

# 5. Robot id + key, so the link reaches the website by itself.
$robotFile = Join-Path $dest 'robot.json'
if (-not (Test-Path $robotFile)) {
  foreach ($p in (Join-Path $src 'robot.json'), (Join-Path (Split-Path $src) 'robot.json')) { if (Test-Path $p) { Copy-Item $p $robotFile; break } }
}
if (Test-Path $robotFile) { Say "  Robot: $((Get-Content $robotFile -Raw | ConvertFrom-Json).id)" Green }
else {
  Say 'Looking for the AgroNova robot ...'
  $r = Find-Robot $hosts
  if ($r) { $r | ConvertTo-Json | Set-Content $robotFile -Encoding UTF8; Say "  Robot $($r.id) found" Green }
  else { Say '  Robot not found now. Turn it on once on this Wi-Fi; the camera program finds it by itself.' Yellow }
}

# 6. Keep the laptop awake while plugged in (optional).
if ((Ask "`nKeep this laptop awake while charging, even with the lid closed? (Y/n)") -notmatch '^[nN]') {
  powercfg /change standby-timeout-ac 0 | Out-Null
  powercfg /change hibernate-timeout-ac 0 | Out-Null
  powercfg /setacvalueindex SCHEME_CURRENT SUB_BUTTONS LIDACTION 0 2>$null | Out-Null
  powercfg /setactive SCHEME_CURRENT 2>$null | Out-Null
  Say '  Done.' Green
}

# 7. Start with Windows + desktop icon.
$ps = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
$ws = New-Object -ComObject WScript.Shell
$lnk = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'AgroNova Camera.lnk'))
$lnk.TargetPath = $ps
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dest\agronova-camera-service.ps1`""
$lnk.WorkingDirectory = $dest; $lnk.WindowStyle = 7; $lnk.Save()
$icon = $ws.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'AgroNova Camera.lnk'))
$icon.TargetPath = $ps
$icon.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dest\camera-status.ps1`""
$icon.WorkingDirectory = $dest; $icon.IconLocation = "$env:WINDIR\System32\shell32.dll,204"; $icon.Save()

# 8. Start now and wait for the link.
Start-AgroNovaCamera $dest
Say "`nStarting (allow it if Windows Firewall asks) ..."
$status = $null
for ($i = 0; $i -lt 90; $i++) {
  Start-Sleep 2
  try { $status = Get-Content (Join-Path $dest 'status.json') -Raw | ConvertFrom-Json } catch {}
  if ($status -and $status.url) { break }
}
if (-not ($status -and $status.url)) {
  Say 'No public link yet (slow internet?). It keeps trying in the background. Check later with the "AgroNova Camera" desktop icon.' Yellow
  exit 0
}

$ptz = $null
try { $ptz = Invoke-RestMethod "$($status.url)/ptz/status" -TimeoutSec 20 } catch {}
Say "`n==============================================================" Green
Say '  SETUP DONE' Green
Say "  Link: $($status.url)" Cyan
if ($status.sent) { Say '  The website gets the camera by itself.' Green }
else { Say '  Turn the robot on once (same Wi-Fi) so phones get the link by themselves.' Yellow }
if ($ptz -and $ptz.ptz) { Say '  Camera login OK, pan/tilt ready.' Green }
elseif ($cam) { Say "  Pan/tilt check: $(if ($ptz) { $ptz.msg } else { 'no answer yet' }). If the password is wrong, run INSTALL.bat again." Yellow }
Say '  From now on: turn this laptop on, turn the camera on. Nothing else.' Green
Say "==============================================================`n" Green
Start-Process "$dash`?cam=$([uri]::EscapeDataString($status.url))"
