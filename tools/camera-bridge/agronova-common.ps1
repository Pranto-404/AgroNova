# Shared helpers for the AgroNova camera installer and background service.
# Windows PowerShell 5.1 compatible.

function Test-Port($ip, $port, $ms = 600) {
  $c = New-Object Net.Sockets.TcpClient
  try { $t = $c.ConnectAsync($ip, $port); ($t.Wait($ms) -and $c.Connected) } catch { $false } finally { $c.Dispose() }
}

function Get-LanHosts {
  # Every address on this PC's local network(s) (/22 or smaller).
  Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixLength -ge 22 } |
    ForEach-Object {
      $b = ([Net.IPAddress]$_.IPAddress).GetAddressBytes(); [Array]::Reverse($b); $ip = [BitConverter]::ToUInt32($b, 0)
      $mask = [uint32]([math]::Pow(2, 32) - [math]::Pow(2, 32 - $_.PrefixLength))
      $net = $ip -band $mask; $count = [math]::Pow(2, 32 - $_.PrefixLength)
      for ($i = 1; $i -lt $count - 1; $i++) { $x = [BitConverter]::GetBytes([uint32]($net + $i)); [Array]::Reverse($x); ([Net.IPAddress]$x).ToString() }
    }
}

function Find-Port($hosts, $port, $ms = 1500) {
  if (-not $hosts) { return }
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

function Get-SavedCamera($yaml) {
  [regex]::Match((Get-Content $yaml -Raw), '(?m)^\s*-\s*rtsp://[^@\s]+@([\d\.]+):554').Groups[1].Value
}

function Set-SavedCamera($yaml, $ip) {
  $text = Get-Content $yaml -Raw
  $text = [regex]::Replace($text, '(?m)(^\s*-\s*rtsp://[^@\s]+@)[\d\.]+(:554)', "`${1}$ip`${2}", 1)
  [IO.File]::WriteAllText($yaml, $text)
}

function Get-ServiceProcesses {
  Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*-File "*\agronova-camera-service.ps1"*' }
}

function Stop-AgroNovaCamera {
  Get-ServiceProcesses | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Stop-Process -Name go2rtc, agronova-bridge, cloudflared -Force -ErrorAction SilentlyContinue
}

function Start-AgroNovaCamera($dir) {
  Start-Process -FilePath "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" `
    -ArgumentList "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$dir\agronova-camera-service.ps1`"" `
    -WorkingDirectory $dir -WindowStyle Hidden
}

# ---- camera login (the Camera Account from the Tapo app) ----
function Get-CameraLogin($yaml) {
  $m = [regex]::Match((Get-Content $yaml -Raw), '(?m)^\s*-\s*rtsp://([^:@\s]+):([^@\s]*)@([\d\.]+):554(/\S*)')
  if (-not $m.Success) { return $null }
  [pscustomobject]@{ user = [uri]::UnescapeDataString($m.Groups[1].Value); pass = [uri]::UnescapeDataString($m.Groups[2].Value); ip = $m.Groups[3].Value; path = $m.Groups[4].Value }
}

function Set-CameraLogin($yaml, $user, $pass) {
  $text = Get-Content $yaml -Raw
  $cred = [uri]::EscapeDataString($user) + ':' + [uri]::EscapeDataString($pass)
  $re = [regex]'(?m)(^\s*-\s*rtsp://)[^@\s]+(@[\d\.]+:554)'
  $text = $re.Replace($text, [Text.RegularExpressions.MatchEvaluator] { param($m) $m.Groups[1].Value + $cred + $m.Groups[2].Value }, 1)
  [IO.File]::WriteAllText($yaml, $text)
}

function Get-Md5Hex([string]$s) {
  $md5 = [Security.Cryptography.MD5]::Create()
  -join ($md5.ComputeHash([Text.Encoding]::UTF8.GetBytes($s)) | ForEach-Object { $_.ToString('x2') })
}

function Send-Rtsp($ip, $request) {
  $c = New-Object Net.Sockets.TcpClient
  try {
    if (-not $c.ConnectAsync($ip, 554).Wait(3000)) { return $null }
    $s = $c.GetStream(); $s.ReadTimeout = 4000
    $b = [Text.Encoding]::ASCII.GetBytes($request); $s.Write($b, 0, $b.Length)
    $buf = New-Object byte[] 8192; $n = $s.Read($buf, 0, $buf.Length)
    [Text.Encoding]::ASCII.GetString($buf, 0, $n)
  } catch { $null } finally { $c.Dispose() }
}

# 'ok', 'wrong' (camera refused this user/password) or 'unknown' (camera did not answer)
function Test-CameraLogin($ip, $user, $pass, $path = '/stream1') {
  $uri = "rtsp://${ip}:554$path"
  $first = Send-Rtsp $ip "DESCRIBE $uri RTSP/1.0`r`nCSeq: 1`r`nAccept: application/sdp`r`n`r`n"
  if (-not $first) { return 'unknown' }
  if ($first -match '^RTSP/1\.0 200') { return 'ok' }
  if ($first -notmatch '^RTSP/1\.0 401') { return 'unknown' }
  $digest = [regex]::Match($first, 'WWW-Authenticate:\s*Digest\s+([^\r\n]+)', 'IgnoreCase')
  if ($digest.Success) {
    $realm = [regex]::Match($digest.Groups[1].Value, 'realm="([^"]*)"').Groups[1].Value
    $nonce = [regex]::Match($digest.Groups[1].Value, 'nonce="([^"]*)"').Groups[1].Value
    $resp = Get-Md5Hex ((Get-Md5Hex "${user}:${realm}:${pass}") + ":${nonce}:" + (Get-Md5Hex "DESCRIBE:$uri"))
    $auth = "Digest username=`"$user`", realm=`"$realm`", nonce=`"$nonce`", uri=`"$uri`", response=`"$resp`""
  } else {
    $auth = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${user}:${pass}"))
  }
  $second = Send-Rtsp $ip "DESCRIBE $uri RTSP/1.0`r`nCSeq: 2`r`nAccept: application/sdp`r`nAuthorization: $auth`r`n`r`n"
  if (-not $second) { return 'unknown' }
  if ($second -match '^RTSP/1\.0 200') { return 'ok' }
  if ($second -match '^RTSP/1\.0 401') { return 'wrong' }
  'unknown'
}

# Asks for the Camera Account until the camera accepts it. Returns $true when saved.
function Read-CameraLogin($yaml) {
  $now = Get-CameraLogin $yaml
  Write-Host 'Type the Camera Account from the Tapo app (camera > gear > Advanced Settings > Camera Account).' -ForegroundColor Cyan
  Write-Host 'Leave the username empty to cancel.' -ForegroundColor DarkGray
  while ($true) {
    $u = (Read-Host 'Camera username').Trim()
    if (-not $u) { return $false }
    $sp = Read-Host 'Camera password' -AsSecureString
    $p = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sp))
    $check = if ($now -and $now.ip) { Test-CameraLogin $now.ip $u $p $now.path } else { 'unknown' }
    if ($check -eq 'wrong') { Write-Host 'The camera says this username or password is wrong. Try again.' -ForegroundColor Red; continue }
    Set-CameraLogin $yaml $u $p
    if ($check -eq 'ok') { Write-Host 'Camera login OK. Saved.' -ForegroundColor Green }
    else { Write-Host 'Saved. (The camera is not reachable right now, so it could not be checked.)' -ForegroundColor Yellow }
    return $true
  }
}

# ---- finding the camera again after its IP changed ----
# The IP can change; the camera's MAC (hardware) address does not. Remember it once.
function Save-CameraMac($dir, $ip) {
  $n = Get-NetNeighbor -IPAddress $ip -ErrorAction SilentlyContinue |
    Where-Object { $_.LinkLayerAddress -and $_.LinkLayerAddress -notmatch '^(00-){5}00$' } | Select-Object -First 1
  if ($n) { [pscustomobject]@{ ip = $ip; mac = $n.LinkLayerAddress } | ConvertTo-Json | Set-Content (Join-Path $dir 'camera.json') -Encoding UTF8 }
}

# Looks on this PC's networks. If several devices have video, picks the one with the
# camera's MAC address, else the one that accepts the saved login. $null if none.
function Find-Camera($dir) {
  $found = @(Find-Port @(Get-LanHosts) 554)
  if ($found.Count -le 1) { return ($found | Select-Object -First 1) }
  $saved = $null
  try { $saved = Get-Content (Join-Path $dir 'camera.json') -Raw | ConvertFrom-Json } catch {}
  if ($saved -and $saved.mac) {
    $n = Get-NetNeighbor -LinkLayerAddress $saved.mac -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Where-Object { $found -contains $_.IPAddress } | Select-Object -First 1
    if ($n) { return $n.IPAddress }
  }
  $login = Get-CameraLogin (Join-Path $dir 'go2rtc.yaml')
  if ($login) { foreach ($ip in $found) { if ((Test-CameraLogin $ip $login.user $login.pass $login.path) -eq 'ok') { return $ip } } }
  $found[0]
}

# Tells the background program to re-read the camera IP/login (the public link stays the same).
function Request-Reload($dir) {
  New-Item -ItemType File -Force -Path (Join-Path $dir 'reload.flag') | Out-Null
  if (-not (Get-ServiceProcesses)) { Start-AgroNovaCamera $dir }
}
