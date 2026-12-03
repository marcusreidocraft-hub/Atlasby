# Registra acesso a domínio bloqueado. O hosts aponta o site para 127.0.0.1.
$ErrorActionPreference = "Continue"
$queue = "C:\ProgramData\IgnixCloudPC\block\pending"
$domainsFile = "C:\ProgramData\IgnixCloudPC\block\domains.txt"
$extraFile = "C:\ProgramData\IgnixCloudPC\block\extra-domains.txt"
New-Item -ItemType Directory -Force -Path $queue | Out-Null

function Read-Names([string]$path) {
  if (-not (Test-Path $path)) { return @() }
  $names = @()
  foreach ($line in Get-Content -Path $path) {
    $clean = $line.Trim().ToLower().TrimEnd(".")
    if ($clean -and -not $clean.StartsWith("#")) { $names += $clean.Split(" ")[0] }
  }
  return $names
}

function Test-Blocked([string]$hostName) {
  $name = $hostName.Trim().TrimEnd(".").ToLower()
  if (-not $name.Contains(".")) { return $false }
  $set = @{}
  foreach ($item in @(Read-Names $domainsFile) + @(Read-Names $extraFile)) { $set[$item] = $true }
  $parts = $name.Split(".")
  for ($index = 0; $index -lt $parts.Length - 1; $index++) {
    $candidate = ($parts[$index..($parts.Length - 1)] -join ".")
    if ($set.ContainsKey($candidate)) { return $true }
  }
  return $false
}

function Read-Sni([byte[]]$bytes, [int]$count) {
  if ($count -lt 43 -or $bytes[0] -ne 22 -or $bytes[5] -ne 1) { return "" }
  $offset = 43
  if ($offset -ge $count) { return "" }
  $offset += 1 + $bytes[$offset]
  if ($offset + 2 -gt $count) { return "" }
  $offset += 2 + (($bytes[$offset] -shl 8) + $bytes[$offset + 1])
  if ($offset -ge $count) { return "" }
  $offset += 1 + $bytes[$offset]
  if ($offset + 2 -gt $count) { return "" }
  $extensions = ($bytes[$offset] -shl 8) + $bytes[$offset + 1]
  $offset += 2
  $end = [Math]::Min($count, $offset + $extensions)
  while ($offset + 4 -le $end) {
    $type = ($bytes[$offset] -shl 8) + $bytes[$offset + 1]
    $length = ($bytes[$offset + 2] -shl 8) + $bytes[$offset + 3]
    $offset += 4
    if ($offset + $length -gt $count) { return "" }
    if ($type -eq 0 -and $length -ge 5) {
      $nameType = $bytes[$offset + 2]
      $nameLength = ($bytes[$offset + 3] -shl 8) + $bytes[$offset + 4]
      $start = $offset + 5
      if ($nameType -eq 0 -and ($start + $nameLength) -le $count) {
        return [Text.Encoding]::ASCII.GetString($bytes, $start, $nameLength).ToLower()
      }
    }
    $offset += $length
  }
  return ""
}

function Save-Hit([string]$target) {
  if (-not (Test-Blocked $target)) { return }
  $file = Join-Path $queue ([guid]::NewGuid().ToString("n") + ".json")
  @{ type = "dominio"; target = $target; at = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ") } | ConvertTo-Json -Compress | Set-Content -Path $file -Encoding UTF8
}

function Read-Client($client, [bool]$tls) {
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout = 1500
    $buffer = New-Object byte[] 4096
    $count = $stream.Read($buffer, 0, $buffer.Length)
    if ($count -le 0) { return }
    if ($tls) {
      $name = Read-Sni $buffer $count
      if ($name) { Save-Hit $name }
      return
    }
    $text = [Text.Encoding]::ASCII.GetString($buffer, 0, $count)
    $match = [regex]::Match($text, "(?im)^host:\s*([^\s:]+)")
    if ($match.Success) { Save-Hit $match.Groups[1].Value }
  } catch {} finally {
    $client.Close()
  }
}

$https = New-Object System.Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 443
$http = New-Object System.Net.Sockets.TcpListener ([Net.IPAddress]::Loopback), 80
try { $https.Start() } catch { $https = $null }
try { $http.Start() } catch { $http = $null }
while ($true) {
  if ($https -and $https.Pending()) { Read-Client $https.AcceptTcpClient() $true }
  if ($http -and $http.Pending()) { Read-Client $http.AcceptTcpClient() $false }
  Start-Sleep -Milliseconds 200
}
