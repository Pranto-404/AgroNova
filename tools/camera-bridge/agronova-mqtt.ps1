# Tiny MQTT 3.1.1 client (plain TCP, no installs) for the AgroNova camera launcher.
function ConvertTo-MqttLen([int]$n) { $o = New-Object Collections.Generic.List[byte]; do { $b = $n % 128; $n = [math]::Floor($n / 128); if ($n -gt 0) { $b = $b -bor 128 }; $o.Add([byte]$b) } while ($n -gt 0); $o.ToArray() }
function ConvertTo-MqttStr([string]$s) { $b = [Text.Encoding]::UTF8.GetBytes($s); [byte[]](@([byte]($b.Length -shr 8), [byte]($b.Length -band 255)) + $b) }
function Read-MqttPacket($stream) {
  $h = $stream.ReadByte(); if ($h -lt 0) { throw 'broker closed the connection' }
  $len = 0; $mul = 1; do { $d = $stream.ReadByte(); $len += ($d -band 127) * $mul; $mul *= 128 } while ($d -band 128)
  $buf = New-Object byte[] $len; $got = 0; while ($got -lt $len) { $n = $stream.Read($buf, $got, $len - $got); if ($n -le 0) { throw 'short read' }; $got += $n }
  [pscustomobject]@{ type = $h -shr 4; flags = $h -band 15; body = $buf }
}
function Open-Mqtt([string]$server = 'broker.hivemq.com', [int]$port = 1883) {
  $c = New-Object Net.Sockets.TcpClient; if (-not $c.ConnectAsync($server, $port).Wait(8000)) { throw "cannot reach ${server}:$port" }
  $s = $c.GetStream(); $s.ReadTimeout = 8000
  $id = 'agronova-cam-' + -join ((1..6) | ForEach-Object { '{0:x}' -f (Get-Random -Max 16) })
  $var = [byte[]]((ConvertTo-MqttStr 'MQTT') + @(4, 2, 0, 30))
  $pl = ConvertTo-MqttStr $id
  $pkt = [byte[]](@(0x10) + (ConvertTo-MqttLen ($var.Length + $pl.Length)) + $var + $pl); $s.Write($pkt, 0, $pkt.Length)
  $ack = Read-MqttPacket $s; if ($ack.type -ne 2 -or $ack.body[1] -ne 0) { throw "broker refused (CONNACK $($ack.body -join ','))" }
  [pscustomobject]@{ client = $c; stream = $s }
}
function Close-Mqtt($m) { try { $m.stream.Write([byte[]](0xE0, 0), 0, 2) } catch {}; $m.client.Dispose() }
function Send-MqttRetained([string]$topic, [string]$payload, [string]$server = 'broker.hivemq.com') {
  $m = Open-Mqtt $server
  try {
    $var = [byte[]]((ConvertTo-MqttStr $topic) + @(0, 1)); $pl = [Text.Encoding]::UTF8.GetBytes($payload)
    $pkt = [byte[]](@(0x33) + (ConvertTo-MqttLen ($var.Length + $pl.Length)) + $var + $pl); $m.stream.Write($pkt, 0, $pkt.Length)
    $ack = Read-MqttPacket $m.stream; if ($ack.type -ne 4) { throw "no PUBACK (got type $($ack.type))" }
  } finally { Close-Mqtt $m }
}
function Read-MqttRetained([string]$topic, [string]$server = 'broker.hivemq.com') {
  $m = Open-Mqtt $server
  try {
    $var = [byte[]](0, 1); $pl = [byte[]]((ConvertTo-MqttStr $topic) + @(1))
    $pkt = [byte[]](@(0x82) + (ConvertTo-MqttLen ($var.Length + $pl.Length)) + $var + $pl); $m.stream.Write($pkt, 0, $pkt.Length)
    for ($i = 0; $i -lt 5; $i++) {
      $p = Read-MqttPacket $m.stream
      if ($p.type -eq 3) {
        $tl = $p.body[0] * 256 + $p.body[1]; $off = 2 + $tl; if (($p.flags -shr 1) -band 3) { $off += 2 }
        return [Text.Encoding]::UTF8.GetString($p.body, $off, $p.body.Length - $off)
      }
    }
    $null
  } finally { Close-Mqtt $m }
}
function Get-HmacHex([string]$key, [string]$text) {
  $h = New-Object Security.Cryptography.HMACSHA256 (,[Text.Encoding]::ASCII.GetBytes($key))
  -join ($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($text)) | ForEach-Object { $_.ToString('x2') })
}
function Publish-CameraLink([string]$robotId, [string]$robotKey, [string]$url) {
  $t = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  $sig = Get-HmacHex $robotKey "$url|$t"
  $payload = '{"url":"' + $url + '","t":' + $t + ',"sig":"' + $sig + '"}'
  Send-MqttRetained "agronova/$robotId/cam" $payload
  $payload
}
