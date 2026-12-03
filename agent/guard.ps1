# Bloqueio da IGNIX CLOUD. Roda como SYSTEM e reaplica a lista se o usuário alterar.
$ErrorActionPreference = "Continue"
$root = "C:\ProgramData\IgnixCloudPC"
$block = Join-Path $root "block"
$shipped = Join-Path $block "shipped"
$queue = Join-Path $block "pending"
$hostsFile = Join-Path $env:SystemRoot "System32\drivers\etc\hosts"
$markerStart = "# IGNIX CLOUD BLOCK START"
$markerEnd = "# IGNIX CLOUD BLOCK END"
$cooldown = @{}

function Write-GuardLog([string]$message) {
  try {
    if (-not (Test-Path $block)) { New-Item -ItemType Directory -Force -Path $block | Out-Null }
    $stamp = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ")
    Add-Content -Path (Join-Path $block "events.log") -Value ($stamp + " " + $message) -Encoding UTF8
  } catch {}
}

function Protect-BlockDir {
  if (-not (Test-Path $block)) { New-Item -ItemType Directory -Force -Path $block | Out-Null }
  icacls $block /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX" | Out-Null
}

function Read-Names([string]$path) {
  if (-not (Test-Path $path)) { return @() }
  $names = @()
  foreach ($line in Get-Content -Path $path) {
    $clean = $line.Trim().ToLower().TrimEnd(".")
    if ($clean -and -not $clean.StartsWith("#")) { $names += $clean.Split(" ")[0] }
  }
  return $names
}

function Restore-Shipped {
  foreach ($name in @("domains.txt", "processes.txt")) {
    $source = Join-Path $shipped $name
    $dest = Join-Path $block $name
    if ((Test-Path $source) -and ((-not (Test-Path $dest)) -or (Get-FileHash $source).Hash -ne (Get-FileHash $dest).Hash)) {
      Copy-Item $source $dest -Force
      Write-GuardLog ("Lista reaplicada: " + $name)
    }
  }
}

function Get-List([string]$base, [string]$extra) {
  $names = @()
  $names += Read-Names (Join-Path $block $base)
  $names += Read-Names (Join-Path $block $extra)
  return @($names | Select-Object -Unique)
}

function Set-HostsBlock($domains) {
  $lines = @($markerStart)
  foreach ($name in $domains) {
    $lines += "127.0.0.1 $name"
    $lines += "::1 $name"
  }
  $lines += $markerEnd
  $blockText = ($lines -join "`r`n") + "`r`n"
  $current = ""
  if (Test-Path $hostsFile) { $current = [IO.File]::ReadAllText($hostsFile) }
  if ($current.Contains($blockText.TrimEnd())) { return }
  $stripped = [regex]::Replace($current, "(?s)\r?\n?# IGNIX CLOUD BLOCK START.*?# IGNIX CLOUD BLOCK END\r?\n?", "")
  $next = $stripped.TrimEnd() + "`r`n" + $blockText
  [IO.File]::WriteAllText($hostsFile, $next)
  Write-GuardLog "Hosts reaplicado."
}

function Read-Config {
  $path = Join-Path $root "agent.config.json"
  if (-not (Test-Path $path)) { return $null }
  try { return Get-Content -Raw -Path $path | ConvertFrom-Json } catch { return $null }
}

function Send-Violation([string]$type, [string]$target) {
  $key = $type + ":" + $target
  $now = [DateTime]::UtcNow
  if ($cooldown.ContainsKey($key) -and $now - $cooldown[$key] -lt [TimeSpan]::FromMinutes(2)) { return }
  $cooldown[$key] = $now
  Write-GuardLog ($type + " " + $target)
  $config = Read-Config
  if (-not $config -or -not $config.BotUrl -or -not $config.AgentSecret) { return }
  $payload = @{ type = $type; target = $target; at = $now.ToString("yyyy-MM-ddTHH:mm:ssZ"); vmName = $env:COMPUTERNAME }
  $image = Join-Path $root "screenshot.jpg"
  $request = Join-Path $root "screenshot.request"
  $ready = Join-Path $root "screenshot.ready"
  $id = [guid]::NewGuid().ToString("n")
  try {
    Set-Content -Path $request -Value $id -Encoding ASCII
    $deadline = [DateTime]::UtcNow.AddSeconds(4)
    while ([DateTime]::UtcNow -lt $deadline) {
      if ((Test-Path $ready) -and (Test-Path $image) -and (Get-Content -Raw $ready).Trim() -eq $id) {
        $payload.screenshot = [Convert]::ToBase64String([IO.File]::ReadAllBytes($image))
        break
      }
      Start-Sleep -Milliseconds 200
    }
  } catch {}
  Remove-Item -Force -ErrorAction SilentlyContinue $request, $ready, $image
  try {
    $uri = ([string]$config.BotUrl).TrimEnd("/") + "/agent/v1/violation"
    Invoke-RestMethod -Method POST -Uri $uri -Headers @{ Authorization = "Bearer " + [string]$config.AgentSecret } -ContentType "application/json" -Body ($payload | ConvertTo-Json -Compress) -TimeoutSec 12 | Out-Null
  } catch {
    Write-GuardLog "Falha ao avisar o bot."
  }
}

function Stop-Forbidden($processes) {
  $set = @{}
  foreach ($name in $processes) { $set[$name] = $true }
  foreach ($proc in Get-Process) {
    $name = [string]$proc.ProcessName
    if (-not $name) { continue }
    $base = $name.ToLower()
    if ($set.ContainsKey($base)) {
      Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
      Send-Violation "processo" $base
    }
  }
}

Protect-BlockDir
New-Item -ItemType Directory -Force -Path $queue | Out-Null
Write-GuardLog "Guarda da IGNIX CLOUD iniciada."
while ($true) {
  try {
    Restore-Shipped
    Protect-BlockDir
    $domains = Get-List "domains.txt" "extra-domains.txt"
    $processes = Get-List "processes.txt" "extra-processes.txt"
    Set-HostsBlock $domains
    Stop-Forbidden $processes
    foreach ($file in @(Get-ChildItem -Path $queue -Filter *.json -ErrorAction SilentlyContinue)) {
      try {
        $item = Get-Content -Raw -Path $file.FullName | ConvertFrom-Json
        Remove-Item -Force $file.FullName
        if ($item.type -and $item.target) { Send-Violation ([string]$item.type) ([string]$item.target) }
      } catch {
        Remove-Item -Force -ErrorAction SilentlyContinue $file.FullName
      }
    }
  } catch {
    Write-GuardLog "Falha no ciclo da guarda."
  }
  Start-Sleep -Seconds 15
}
