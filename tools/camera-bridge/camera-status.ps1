# AgroNova Camera window (the desktop icon). Shows whether the camera is live and lets you
# type the camera IP, the camera login and the robot ID/key by hand when finding them
# automatically is not enough. The background program (agronova-camera-service.ps1) does the work.
$dir = $PSScriptRoot
. (Join-Path $dir 'agronova-common.ps1')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Name Win -Namespace AgroNova -MemberDefinition '[DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);'
[void][AgroNova.Win]::ShowWindow([AgroNova.Win]::GetConsoleWindow(), 0)  # hide the black console

$created = $false
$mutex = [Threading.Mutex]::new($true, 'Local\AgroNovaCameraWindow', [ref]$created)
if (-not $created) { exit 0 }  # the window is already open

$yaml       = Join-Path $dir 'go2rtc.yaml'
$robotFile  = Join-Path $dir 'robot.json'
$statusFile = Join-Path $dir 'status.json'
$dash       = 'https://agronova-rover.vercel.app/dashboard.html'
$green = [Drawing.Color]::FromArgb(22, 128, 61); $red = [Drawing.Color]::FromArgb(185, 28, 28)
$amber = [Drawing.Color]::FromArgb(180, 83, 9);  $gray = [Drawing.Color]::DimGray

[Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object Windows.Forms.Form
$form.Text = 'AgroNova Camera'; $form.ClientSize = New-Object Drawing.Size(540, 600)
$form.StartPosition = 'CenterScreen'; $form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false
$form.Font = New-Object Drawing.Font('Segoe UI', 10)

function Put($ctrl, $x, $y, $w, $h, $parent) { $ctrl.Location = New-Object Drawing.Point($x, $y); $ctrl.Size = New-Object Drawing.Size($w, $h); $parent.Controls.Add($ctrl); $ctrl }
function New-Text($text, $x, $y, $w, $h, $parent) { $l = New-Object Windows.Forms.Label; $l.Text = $text; Put $l $x $y $w $h $parent }
function New-Box($x, $y, $w, $parent, [switch]$secret) { $t = New-Object Windows.Forms.TextBox; $t.UseSystemPasswordChar = [bool]$secret; Put $t $x $y $w 27 $parent }
function New-Btn($text, $x, $y, $w, $parent, [scriptblock]$onClick) { $b = New-Object Windows.Forms.Button; $b.Text = $text; $b.Add_Click($onClick); Put $b $x $y $w 31 $parent }
function Show-Msg($label, $text, $color) { $label.Text = $text; $label.ForeColor = $color; $form.Refresh() }

# ---- status ----
$stateLbl = New-Text 'Checking ...' 16 12 508 30 $form
$stateLbl.Font = New-Object Drawing.Font('Segoe UI', 14, [Drawing.FontStyle]::Bold)
$detailLbl = New-Text '' 16 46 508 66 $form
$detailLbl.ForeColor = $gray

New-Btn 'Open website' 16 116 140 $form {
  $s = Read-Status
  if ($s -and $s.url) { Start-Process "$dash`?cam=$([uri]::EscapeDataString($s.url))" } else { Start-Process $dash }
} | Out-Null
New-Btn 'Copy link' 164 116 110 $form {
  $s = Read-Status
  if ($s -and $s.url) { [Windows.Forms.Clipboard]::SetText($s.url); Show-Msg $camMsg 'Link copied.' $green }
} | Out-Null
New-Btn 'Restart' 282 116 110 $form { Request-Reload $dir; Show-Msg $camMsg 'Restarting the video (the link stays the same) ...' $amber } | Out-Null
New-Btn 'Log' 400 116 124 $form { Start-Process notepad.exe (Join-Path $dir 'service.log') } | Out-Null

# ---- camera ----
$camGroup = New-Object Windows.Forms.GroupBox; $camGroup.Text = 'Camera'
Put $camGroup 16 160 508 230 $form | Out-Null
New-Text 'Camera IP' 14 32 100 24 $camGroup | Out-Null
$ipBox = New-Box 118 29 150 $camGroup
New-Btn 'Use this IP' 276 27 110 $camGroup { Use-Ip $ipBox.Text.Trim() } | Out-Null
New-Btn 'Find again' 392 27 102 $camGroup {
  $form.Cursor = 'WaitCursor'; Show-Msg $camMsg 'Looking on this Wi-Fi ...' $amber
  $ip = Find-Camera $dir
  $form.Cursor = 'Default'
  if ($ip) { $ipBox.Text = $ip; Use-Ip $ip }
  else { Show-Msg $camMsg "No camera found on this Wi-Fi. Is it on? Is this laptop on the same Wi-Fi? You can also type its IP (Tapo app > camera > gear > Device Info) and press Use this IP." $red }
} | Out-Null
New-Text 'Tip: if the camera is not found by itself, type its IP here.' 14 62 480 22 $camGroup | ForEach-Object { $_.ForeColor = $gray } | Out-Null
New-Text 'Username' 14 96 100 24 $camGroup | Out-Null
$userBox = New-Box 118 93 180 $camGroup
New-Text 'Password' 14 132 100 24 $camGroup | Out-Null
$passBox = New-Box 118 129 180 $camGroup -secret
New-Btn 'Save login' 306 127 120 $camGroup { Save-Login } | Out-Null
$camMsg = New-Text 'The Camera Account from the Tapo app (camera > gear > Advanced Settings > Camera Account).' 14 166 480 56 $camGroup
$camMsg.ForeColor = $gray

# ---- robot ----
$robGroup = New-Object Windows.Forms.GroupBox; $robGroup.Text = 'Robot (so phones get the camera by themselves)'
Put $robGroup 16 400 508 150 $form | Out-Null
New-Text 'Robot ID' 14 32 100 24 $robGroup | Out-Null
$ridBox = New-Box 118 29 180 $robGroup
New-Text 'Robot key' 14 68 100 24 $robGroup | Out-Null
$rkeyBox = New-Box 118 65 270 $robGroup -secret
New-Btn 'Save robot' 396 63 98 $robGroup { Save-Robot } | Out-Null
$robMsg = New-Text 'Found by itself when the robot is on this Wi-Fi. Or type the ID and key shown on the robot panel.' 14 102 480 42 $robGroup
$robMsg.ForeColor = $gray

New-Text 'Day to day: turn the laptop on, turn the camera on. You can close this window.' 16 562 508 24 $form | ForEach-Object { $_.ForeColor = $gray } | Out-Null

# ---- actions ----
function Read-Status { try { Get-Content $statusFile -Raw | ConvertFrom-Json } catch { $null } }

function Use-Ip($ip) {
  $addr = $null
  if (-not [Net.IPAddress]::TryParse($ip, [ref]$addr) -or $ip -notmatch '^\d+\.\d+\.\d+\.\d+$') { Show-Msg $camMsg 'Type an address like 192.168.0.109' $red; return }
  $form.Cursor = 'WaitCursor'; Show-Msg $camMsg "Checking $ip ..." $amber
  $open = Test-Port $ip 554 2000
  $form.Cursor = 'Default'
  if (-not $open) {
    if (Test-Port $ip 8800 1500) { Show-Msg $camMsg "A Tapo device is at $ip but its video is off. Tapo app > camera > gear > Advanced Settings > Third-Party Compatibility: ON." $red }
    else { Show-Msg $camMsg "No camera video at $ip. Check the IP in the Tapo app (camera > gear > Device Info) and that this laptop is on the same Wi-Fi." $red }
    return
  }
  Set-SavedCamera $yaml $ip
  Save-CameraMac $dir $ip
  Request-Reload $dir
  $login = Get-CameraLogin $yaml
  $check = if ($login) { Test-CameraLogin $ip $login.user $login.pass $login.path } else { 'unknown' }
  if ($check -eq 'wrong') { Show-Msg $camMsg "Camera found at $ip, but it refuses the saved login. Type the username and password below and press Save login." $red; $passBox.Focus() | Out-Null }
  else { Show-Msg $camMsg "Camera set to $ip. The video comes back in about 10 seconds." $green }
}

function Save-Login {
  $u = $userBox.Text.Trim(); $p = $passBox.Text
  if (-not $u -or -not $p) { Show-Msg $camMsg 'Type both the username and the password.' $red; return }
  $now = Get-CameraLogin $yaml
  $ip = if ($ipBox.Text.Trim() -match '^\d+\.\d+\.\d+\.\d+$') { $ipBox.Text.Trim() } elseif ($now) { $now.ip } else { '' }
  $form.Cursor = 'WaitCursor'; Show-Msg $camMsg 'Checking with the camera ...' $amber
  $check = if ($ip) { Test-CameraLogin $ip $u $p $(if ($now) { $now.path } else { '/stream1' }) } else { 'unknown' }
  $form.Cursor = 'Default'
  if ($check -eq 'wrong') { Show-Msg $camMsg 'The camera says this username or password is wrong. (Use the Camera Account from the Tapo app, not your Tapo cloud login.)' $red; return }
  Set-CameraLogin $yaml $u $p
  $passBox.Text = ''
  Request-Reload $dir
  if ($check -eq 'ok') { Show-Msg $camMsg 'Camera login OK. Saved. The video comes back in about 10 seconds.' $green }
  else { Show-Msg $camMsg 'Saved. The camera is not reachable right now, so it could not be checked yet.' $amber }
}

function Save-Robot {
  $id = $ridBox.Text.Trim().ToLower(); $key = $rkeyBox.Text.Trim()
  if ($id -notmatch '^an[0-9a-z]{3,}$') { Show-Msg $robMsg 'The robot ID starts with "an", like an7f3a9c.' $red; return }
  if ($key -notmatch '^[0-9a-fA-F]{32}$') { Show-Msg $robMsg 'The robot key is 32 letters/numbers (0-9, a-f), shown on the robot panel.' $red; return }
  [pscustomobject]@{ id = $id; key = $key.ToLower(); ip = '' } | ConvertTo-Json | Set-Content $robotFile -Encoding UTF8
  $rkeyBox.Text = ''
  Request-Reload $dir
  Show-Msg $robMsg "Robot $id saved. The camera link is sent to the website in a few seconds." $green
}

$script:shownWrong = $false
function Update-View {
  $s = Read-Status
  $running = [bool](Get-ServiceProcesses)
  if (-not $running) { $stateLbl.Text = 'Camera program is stopped'; $stateLbl.ForeColor = $red; $detailLbl.Text = 'Press Restart to start it.'; return }
  if (-not $s) { $stateLbl.Text = 'Starting ...'; $stateLbl.ForeColor = $amber; $detailLbl.Text = ''; return }
  switch ($s.state) {
    'live'        { $stateLbl.Text = 'Camera is LIVE'; $stateLbl.ForeColor = $green }
    'login-wrong' { $stateLbl.Text = 'Camera password changed'; $stateLbl.ForeColor = $red }
    'camera-off'  { $stateLbl.Text = 'Camera not found'; $stateLbl.ForeColor = $amber }
    'no-internet' { $stateLbl.Text = 'Waiting for internet'; $stateLbl.ForeColor = $amber }
    default       { $stateLbl.Text = $s.state; $stateLbl.ForeColor = $gray }
  }
  $site = if ($s.sent) { 'Website: gets the camera by itself' } elseif ($s.robot) { 'Website: sending the link ...' } else { 'Website: works with Open website here. For phones, add the robot below.' }
  $detailLbl.Text = "Camera IP: $(if ($s.camera) { $s.camera } else { '-' })`nLink: $(if ($s.url) { $s.url } else { '-' })`n$site"
  # Follow the camera IP the program found, unless you are typing your own.
  if ($s.camera -and -not $ipBox.Focused -and ($ipBox.Text -eq $script:lastCam -or -not $ipBox.Text)) { $ipBox.Text = $s.camera }
  $script:lastCam = $s.camera
  if ($s.robot -and -not $ridBox.Focused -and -not $ridBox.Text) { $ridBox.Text = $s.robot }
  if ($s.state -eq 'login-wrong' -and -not $script:shownWrong) {
    $script:shownWrong = $true
    Show-Msg $camMsg 'The camera refuses the saved login (it was changed in the Tapo app). Type the new username and password, then press Save login.' $red
    $passBox.Focus() | Out-Null
  }
  if ($s.state -ne 'login-wrong') { $script:shownWrong = $false }
}

$login = Get-CameraLogin $yaml
$script:lastCam = ''
if ($login) { $userBox.Text = $login.user; $ipBox.Text = $login.ip; $script:lastCam = $login.ip }
try { $r = Get-Content $robotFile -Raw | ConvertFrom-Json; if ($r.id) { $ridBox.Text = $r.id } } catch {}

$timer = New-Object Windows.Forms.Timer; $timer.Interval = 3000; $timer.Add_Tick({ Update-View }); $timer.Start()
$form.Add_Shown({ Update-View; $form.Activate() })
[void]$form.ShowDialog()
