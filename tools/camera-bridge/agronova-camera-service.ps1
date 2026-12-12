# AgroNova camera service. Starts hidden when you sign in to Windows (INSTALL.bat sets this up)
# and keeps the Tapo camera on the website by itself:
#   - finds the camera, and finds it again if its IP changes (by its MAC address when it can)
#   - checks the camera login; if it changed in the Tapo app, opens the AgroNova Camera window to ask
#   - keeps go2rtc + the AgroNova bridge (video + pan/tilt) running
#   - keeps one public https link open with Cloudflare, and only makes a new one if it stops answering
#   - sends every new link to the website over MQTT, signed with the robot key
# The AgroNova Camera window (camera-status.ps1) talks to this program through files in this folder:
#   status.json (state), reload.flag (re-read IP/login), robot.json (robot id/key), service.log.
$ErrorActionPreference = 'Continue'
$dir = $PSScriptRoot
Set-Location $dir
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ProgressPreference = 'SilentlyContinue'
. (Join-Path $dir 'agronova-common.ps1')
. (Join-Path $dir 'agronova-mqtt.ps1')

$created = $false
$mutex = [Threading.Mutex]::new($true, 'Local\AgroNovaCameraService', [ref]$created)
if (-not $created) { exit 0 }  # already running

$yaml       = Join-Path $dir 'go2rtc.yaml'
$robotFile  = Join-Path $dir 'robot.json'
$logFile    = Join-Path $dir 'service.log'
$statusFile = Join-Path $dir 'status.json'
$tunnelLog  = Join-Path $dir 'tunnel.log'
$reloadFlag = Join-Path $dir 'reload.flag'
$bridgePort = 1990
$ps         = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"

function Log($msg) {
  try {
    if ((Test-Path $logFile) -and (Get-Item $logFile).Length -gt 1MB) { Move-Item $logFile "$logFile.old" -Force }
    Add-Content -Path $logFile -Value ('{0:yyyy-MM-dd HH:mm:ss}  {1}' -f (Get-Date), $msg)
  } catch {}
}

function Save-Status($state) {
  try {
    [pscustomobject]@{
      state  = $state
      camera = $script:cam
      url    = $script:url
      robot  = $(if ($script:robot) { $script:robot.id } else { '' })
      sent   = [bool]($script:url -and $script:published -eq $script:url)
      time   = (Get-Date).ToString('s')
    } | ConvertTo-Json | Set-Content -Path $statusFile -Encoding UTF8
  } catch {}
}

function Start-Video {
  Stop-Process -Name go2rtc, agronova-bridge -Force -ErrorAction SilentlyContinue
  Start-Sleep -Milliseconds 500
  Start-Process -FilePath (Join-Path $dir 'go2rtc.exe') -ArgumentList '-config go2rtc.yaml' -WorkingDirectory $dir -WindowStyle Hidden
  Start-Process -FilePath (Join-Path $dir 'agronova-bridge.exe') -ArgumentList "-config go2rtc.yaml -listen 127.0.0.1:$bridgePort" -WorkingDirectory $dir -WindowStyle Hidden
  Start-Sleep 3
}

function Start-Tunnel {
  Stop-Process -Name cloudflared -Force -ErrorAction SilentlyContinue
  Remove-Item $tunnelLog -ErrorAction SilentlyContinue
  Start-Process -FilePath (Join-Path $dir 'cloudflared.exe') `
    -ArgumentList "tunnel --no-autoupdate --url http://127.0.0.1:$bridgePort --logfile `"$tunnelLog`"" `
    -WorkingDirectory $dir -WindowStyle Hidden
  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep 1
    $u = Get-TunnelUrl
    if ($u) { return $u }
  }
  Stop-Process -Name cloudflared -Force -ErrorAction SilentlyContinue
  $null
}

function Get-TunnelUrl {
  if (-not (Test-Path $tunnelLog)) { return $null }
  $m = Select-String -Path $tunnelLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -Last 1
  if ($m) { $m.Matches[0].Value } else { $null }
}

function Test-Link($u) {
  try { (Invoke-WebRequest "$u/ptz/status" -UseBasicParsing -TimeoutSec 15).StatusCode -eq 200 } catch { $false }
}

# robot.json is written by the installer, by this program when it finds the robot,
# or by hand in the AgroNova Camera window. Re-read it whenever it changes.
function Read-Robot {
  if (-not (Test-Path $robotFile)) { return }
  $t = (Get-Item $robotFile).LastWriteTimeUtc
  if ($t -eq $script:robotTime) { return }
  $script:robotTime = $t
  try {
    $r = Get-Content $robotFile -Raw | ConvertFrom-Json
    if ($r.id -and $r.key) { $script:robot = $r; $script:published = $null; Log "Robot $($r.id) ready" }
  } catch { Log 'robot.json could not be read' }
}

function Open-Window {
  if (Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like '*camera-status.ps1*' }) { return }
  Start-Process -FilePath $ps -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dir\camera-status.ps1`"" -WorkingDirectory $dir
}

# ---- start ----
Stop-Process -Name go2rtc, agronova-bridge -Force -ErrorAction SilentlyContinue
$cam = Get-SavedCamera $yaml
$robot = $null; $robotTime = $null
$url = $null; $published = $null; $fails = 0
# Keep a tunnel that is still running, so pages that are already open keep working.
if (Get-Process cloudflared -ErrorAction SilentlyContinue) { $url = Get-TunnelUrl; if ($url) { Log "Keeping the link $url" } }
$lastCheck = Get-Date; $lastRobotScan = [datetime]::MinValue
$restartVideo = $true; $macFor = $null
$lastLogin = [datetime]::MinValue; $loginWrong = $false; $askedLogin = $false
Log "Service started (camera last seen at $cam)"

while ($true) {
  $online = $false
  try {
    # 0. The window asked to re-read the camera IP / login.
    if (Test-Path $reloadFlag) {
      Remove-Item $reloadFlag -Force -ErrorAction SilentlyContinue
      $cam = Get-SavedCamera $yaml; $restartVideo = $true
      $lastLogin = [datetime]::MinValue; $loginWrong = $false; $askedLogin = $false
      Log "Reload: camera $cam"
    }
    Read-Robot

    # 1. Camera: still at its address? If not, look for it on this network.
    $online = [bool]($cam -and (Test-Port $cam 554 800))
    if (-not $online) {
      $new = Find-Camera $dir
      if ($new) {
        if ($new -ne $cam) { Log "Camera found at $new (was $cam)"; $cam = $new; Set-SavedCamera $yaml $cam; $restartVideo = $true }
        $online = $true
      }
    }
    if ($online -and $cam -ne $macFor) { Save-CameraMac $dir $cam; $macFor = $cam }

    # 1b. Camera login still right? Check less often after a refusal, so the camera does not lock us out.
    if ($online -and ((Get-Date) - $lastLogin).TotalSeconds -ge $(if ($loginWrong) { 600 } else { 60 })) {
      $lastLogin = Get-Date
      $login = Get-CameraLogin $yaml
      $check = if ($login) { Test-CameraLogin $cam $login.user $login.pass $login.path } else { 'wrong' }
      if ($check -eq 'wrong') {
        if (-not $loginWrong) { Log 'Camera refused the saved username/password'; $loginWrong = $true }
        if (-not $askedLogin) { Open-Window; $askedLogin = $true }
      } elseif ($check -eq 'ok') {
        if ($loginWrong) { Log 'Camera login OK again' }
        $loginWrong = $false
      }
    }

    # 2. Video programs. go2rtc reconnects to the camera by itself when someone watches.
    if ($restartVideo -or -not (Get-Process go2rtc -ErrorAction SilentlyContinue) -or -not (Get-Process agronova-bridge -ErrorAction SilentlyContinue)) {
      Start-Video; $restartVideo = $false; Log 'Video programs started'
    }

    # 3. Public link. Restarting video keeps the same link; only a dead tunnel needs a new one.
    if (-not $url -or -not (Get-Process cloudflared -ErrorAction SilentlyContinue)) {
      $url = Start-Tunnel
      if ($url) { Log "Public link: $url"; $fails = 0; $lastCheck = Get-Date }
      else { Log 'No Cloudflare link (no internet?). Trying again in 30 s.'; Save-Status 'no-internet'; Start-Sleep 30; continue }
    } elseif (((Get-Date) - $lastCheck).TotalSeconds -ge 60) {
      $lastCheck = Get-Date
      if (Test-Link $url) { $fails = 0 }
      else {
        $fails++; Log "Link not answering ($fails/3)"
        if ($fails -ge 3) { Stop-Process -Name cloudflared -Force -ErrorAction SilentlyContinue; $url = $null; continue }
      }
    }

    # 4. Robot id + key (needed to send the link to the website). Found once, then saved.
    if (-not $robot -and ((Get-Date) - $lastRobotScan).TotalMinutes -ge 2) {
      $lastRobotScan = Get-Date
      $r = Find-Robot @(Get-LanHosts)
      if ($r) { $r | ConvertTo-Json | Set-Content -Path $robotFile -Encoding UTF8; Read-Robot }
    }

    # 5. Send the link to the website (kept on the broker, so pages opened later get it too).
    if ($robot -and $url -and $url -ne $published) {
      try { [void](Publish-CameraLink $robot.id $robot.key $url); $published = $url; Log 'Link sent to the website' }
      catch { Log "Could not send the link: $($_.Exception.Message)" }
    }

    Save-Status $(if ($loginWrong) { 'login-wrong' } elseif ($online) { 'live' } else { 'camera-off' })
  } catch {
    Log "Error: $($_.Exception.Message)"
  }
  Start-Sleep -Seconds $(if ($online) { 10 } else { 15 })
}
