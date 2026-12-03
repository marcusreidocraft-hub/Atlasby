$ErrorActionPreference = "Stop"
$root = "C:\ProgramData\IgnixCloudPC"
$legacyRoot = "C:\ProgramData\AtlasCloudPC"
$logFile = Join-Path $root "agent.log"
$configPath = Join-Path $root "agent.config.json"
$registrationPath = Join-Path $root "registration.json"
$legacyConfigPath = Join-Path $legacyRoot "agent.config.json"
$script:secret = ""
$script:config = $null
$fails = @{}

function Write-AgentLog([string]$message) {
  try {
    if (-not (Test-Path $root)) { New-Item -ItemType Directory -Force -Path $root | Out-Null }
    $clean = [string]$message
    $hidden = @()
    if ($script:secret) { $hidden += [string]$script:secret }
    if ($script:config -and $script:config.AgentSecret) { $hidden += [string]$script:config.AgentSecret }
    if ($script:config -and $script:config.SunshinePassword) { $hidden += [string]$script:config.SunshinePassword }
    if ($script:config -and $script:config.SunshineUser) { $hidden += [string]$script:config.SunshineUser }
    foreach ($item in $hidden) {
      if ($item) { $clean = $clean.Replace($item, "[omitido]") }
    }
    $stamp = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ")
    Add-Content -Path $logFile -Value ($stamp + " " + $clean) -Encoding UTF8
  } catch {}
}

function Read-JsonFile([string]$path) {
  if (-not (Test-Path $path)) { return $null }
  try { return Get-Content -Raw -Path $path | ConvertFrom-Json } catch { return $null }
}

function Save-JsonFile([string]$path, $value) {
  if (-not (Test-Path $root)) { New-Item -ItemType Directory -Force -Path $root | Out-Null }
  $value | ConvertTo-Json -Compress | Set-Content -Path $path -Encoding UTF8
}

function Read-ImdsText([string]$path) {
  try {
    $request = [System.Net.HttpWebRequest]::Create("http://169.254.169.254/metadata/instance/$path")
    $request.Headers.Add("Metadata", "true")
    $request.Timeout = 2000
    $request.ReadWriteTimeout = 2000
    $response = $request.GetResponse()
    $reader = New-Object IO.StreamReader($response.GetResponseStream())
    $text = $reader.ReadToEnd()
    $reader.Close()
    $response.Close()
    return [string]$text
  } catch {
    return ""
  }
}

function Get-Instance {
  $raw = Read-ImdsText "compute?api-version=2021-02-01"
  if (-not $raw) { return $null }
  try { return $raw | ConvertFrom-Json } catch { return $null }
}

function Read-UserData {
  $encoded = (Read-ImdsText "compute/userData?api-version=2021-02-01&format=text").Trim()
  if (-not $encoded) { return $null }
  try {
    $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($encoded))
    return $json | ConvertFrom-Json
  } catch {
    Write-AgentLog "O userData da VM não é um JSON válido. Aguardando outra configuração."
    return $null
  }
}

function Read-TagValue($instance, [string]$name) {
  if (-not $instance -or -not $instance.tagsList) { return "" }
  foreach ($tag in @($instance.tagsList)) {
    if ([string]$tag.name -eq $name) { return [string]$tag.value }
  }
  return ""
}

function Convert-AgentConfig($value) {
  if (-not $value) { return $null }
  $secret = [string]$value.AgentSecret
  if (-not $secret) { return $null }
  $port = 7474
  if ($value.AgentPort) { $port = [int]$value.AgentPort }
  $sunshinePort = 47990
  if ($value.SunshinePort) { $sunshinePort = [int]$value.SunshinePort }
  return [pscustomobject]@{
    AgentSecret = $secret
    AgentPort = $port
    SunshinePort = $sunshinePort
    SunshineUser = [string]$value.SunshineUser
    SunshinePassword = [string]$value.SunshinePassword
  }
}

function Find-AgentConfig([string]$vmId) {
  $registration = Read-JsonFile $registrationPath
  $cloned = $false
  if ($registration -and $vmId -and [string]$registration.vmId -and [string]$registration.vmId -ne $vmId) {
    $cloned = $true
    Write-AgentLog "Esta VM é nova. A configuração copiada da imagem foi descartada."
    Remove-Item -Force -ErrorAction SilentlyContinue $configPath, $registrationPath
  }
  $fromUserData = Convert-AgentConfig (Read-UserData)
  if ($vmId -and -not (Read-JsonFile $registrationPath) -and $fromUserData) {
    Save-JsonFile $configPath $fromUserData
    Write-AgentLog "Primeira inicialização. Configuração lida do userData desta VM."
    return $fromUserData
  }
  if (-not $cloned) {
    $local = Convert-AgentConfig (Read-JsonFile $configPath)
    if ($local) { return $local }
    $legacy = Convert-AgentConfig (Read-JsonFile $legacyConfigPath)
    if ($legacy) {
      Save-JsonFile $configPath $legacy
      Write-AgentLog "Configuração antiga reaproveitada. O contrato do PIN não mudou."
      return $legacy
    }
  }
  if ($fromUserData) {
    Save-JsonFile $configPath $fromUserData
    Write-AgentLog "Configuração lida do userData desta VM."
    return $fromUserData
  }
  $instance = Get-Instance
  $tagged = Convert-AgentConfig ([pscustomobject]@{
    AgentSecret = Read-TagValue $instance "ignix-agent-secret"
    AgentPort = 7474
    SunshinePort = 47990
    SunshineUser = Read-TagValue $instance "ignix-sunshine-user"
    SunshinePassword = Read-TagValue $instance "ignix-sunshine-password"
  })
  if ($tagged) {
    Save-JsonFile $configPath $tagged
    Write-AgentLog "Configuração lida das tags desta VM."
    return $tagged
  }
  return $null
}

function Register-ThisVm([string]$vmId) {
  if (-not $vmId) { return }
  $current = Read-JsonFile $registrationPath
  if ($current -and [string]$current.vmId -eq $vmId) { return }
  Save-JsonFile $registrationPath ([pscustomobject]@{
    vmId = $vmId
    registeredAt = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ssZ")
  })
  Write-AgentLog "VM registrada. O identificador fica só nesta máquina."
}

function Test-Secret([string]$given, [string]$expected) {
  $left = [Text.Encoding]::UTF8.GetBytes([string]$given)
  $right = [Text.Encoding]::UTF8.GetBytes([string]$expected)
  $length = [Math]::Max($left.Length, $right.Length)
  $diff = $left.Length -bxor $right.Length
  for ($index = 0; $index -lt $length; $index++) {
    $a = 0
    $b = 0
    if ($index -lt $left.Length) { $a = $left[$index] }
    if ($index -lt $right.Length) { $b = $right[$index] }
    $diff = $diff -bor ($a -bxor $b)
  }
  return ($diff -eq 0) -and ($expected.Length -gt 0)
}

function Add-Failure([string]$ip) {
  $now = [DateTime]::UtcNow
  $recent = @()
  if ($fails.ContainsKey($ip)) {
    $recent = @($fails[$ip] | Where-Object { $_ -gt $now.AddMinutes(-1) })
  }
  $recent += $now
  $fails[$ip] = $recent
  return $recent.Count -gt 20
}

function Send-Json($response, [int]$status, $body) {
  $bytes = [Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Compress))
  $response.StatusCode = $status
  $response.ContentType = "application/json; charset=utf-8"
  $response.ContentLength64 = $bytes.Length
  $response.OutputStream.Write($bytes, 0, $bytes.Length)
  $response.Close()
}

function Send-Bytes($response, [int]$status, [string]$type, [byte[]]$bytes) {
  $response.StatusCode = $status
  $response.ContentType = $type
  $response.ContentLength64 = $bytes.Length
  $response.OutputStream.Write($bytes, 0, $bytes.Length)
  $response.Close()
}

function Request-Screenshot {
  $id = [guid]::NewGuid().ToString("n")
  $requestPath = Join-Path $root "screenshot.request"
  $readyPath = Join-Path $root "screenshot.ready"
  $imagePath = Join-Path $root "screenshot.jpg"
  Remove-Item -Force -ErrorAction SilentlyContinue $readyPath, $imagePath
  Set-Content -Path $requestPath -Value $id -Encoding ASCII
  $deadline = [DateTime]::UtcNow.AddSeconds(8)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ((Test-Path $readyPath) -and (Test-Path $imagePath)) {
      $got = (Get-Content -Raw -Path $readyPath).Trim()
      if ($got -eq $id) {
        $bytes = [IO.File]::ReadAllBytes($imagePath)
        Remove-Item -Force -ErrorAction SilentlyContinue $requestPath, $readyPath, $imagePath
        return ,$bytes
      }
    }
    Start-Sleep -Milliseconds 200
  }
  Remove-Item -Force -ErrorAction SilentlyContinue $requestPath
  return $null
}

function Invoke-Sunshine([string]$path, $payload) {
  if (-not $script:config.SunshineUser -or -not $script:config.SunshinePassword) {
    Write-AgentLog ("Falha ao chamar o Sunshine em " + $path + ": credenciais ausentes.")
    return @{ ok = $false; error = "sunshine" }
  }
  if (-not ("AtlasCloudPC.LocalTrust2" -as [type])) {
    Add-Type @"
using System.Net;
using System.Net.Security;
using System.Security.Cryptography.X509Certificates;
namespace AtlasCloudPC {
  public static class LocalTrust2 {
    public static bool Allow(object sender, X509Certificate certificate, X509Chain chain, SslPolicyErrors errors) {
      var request = sender as HttpWebRequest;
      if (request == null || request.RequestUri == null) return false;
      return request.RequestUri.Host == "127.0.0.1";
    }
    public static RemoteCertificateValidationCallback Callback { get { return new RemoteCertificateValidationCallback(Allow); } }
  }
}
"@
  }
  [System.Net.ServicePointManager]::ServerCertificateValidationCallback = [AtlasCloudPC.LocalTrust2]::Callback
  [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12
  $pair = "{0}:{1}" -f [string]$script:config.SunshineUser, [string]$script:config.SunshinePassword
  $basic = [Convert]::ToBase64String([Text.Encoding]::ASCII.GetBytes($pair))
  $sunshinePort = 47990
  if ($script:config.SunshinePort) { $sunshinePort = [int]$script:config.SunshinePort }
  $request = [System.Net.HttpWebRequest]::Create("https://127.0.0.1:$sunshinePort$path")
  $request.Method = "POST"
  $request.ContentType = "application/json"
  $request.Timeout = 10000
  $request.Headers.Add("Authorization", "Basic $basic")
  $bytes = [Text.Encoding]::UTF8.GetBytes(($payload | ConvertTo-Json -Compress))
  $request.ContentLength = $bytes.Length
  $stream = $request.GetRequestStream()
  $stream.Write($bytes, 0, $bytes.Length)
  $stream.Close()
  try {
    $response = $request.GetResponse()
    $response.Close()
    return @{ ok = $true; result = "aceito" }
  } catch {
    $detail = [string]$_.Exception.Message
    if ($payload -and $payload.pin) { $detail = $detail.Replace([string]$payload.pin, "[omitido]") }
    Write-AgentLog ("Falha ao chamar o Sunshine em " + $path + ": " + $detail)
    return @{ ok = $false; error = "sunshine" }
  }
}

function Start-AgentListener {
  $port = 7474
  if ($script:config.AgentPort) { $port = [int]$script:config.AgentPort }
  $listener = New-Object System.Net.HttpListener
  $listener.Prefixes.Add("http://+:$port/")
  $listener.Start()
  Write-AgentLog ("Agente da IGNIX CLOUD escutando na porta " + $port + ".")
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $request = $context.Request
    $response = $context.Response
    $raw = ""
    $data = $null
    $given = ""
    try {
      $ip = [string]$request.RemoteEndPoint.Address
      $header = [string]$request.Headers["Authorization"]
      if ($header.StartsWith("Bearer ")) { $given = $header.Substring(7).Trim() }
      if (-not (Test-Secret $given $script:secret)) {
        $limited = Add-Failure $ip
        if ($limited) { Send-Json $response 429 @{ ok = $false; error = "muitas tentativas" } }
        else { Send-Json $response 401 @{ ok = $false; error = "não autorizado" } }
        continue
      }
      $path = $request.Url.AbsolutePath.TrimEnd("/")
      if ($request.HttpMethod -eq "GET" -and $path -eq "/health") {
        Send-Json $response 200 @{ ok = $true; result = "online" }
        continue
      }
      if ($request.HttpMethod -eq "GET" -and $path -eq "/stats") {
        $facts = @{ cpu = ""; cpuPercent = $null; ramTotalMb = $null; ramUsedMb = $null; diskTotalGb = $null; diskFreeGb = $null; gpu = ""; os = ""; hostname = $env:COMPUTERNAME; uptimeSeconds = $null }
        try {
          $os = Get-CimInstance Win32_OperatingSystem
          $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
          $computer = Get-CimInstance Win32_ComputerSystem
          $disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
          $gpu = Get-CimInstance Win32_VideoController | Select-Object -First 1
          $total = [int64]$computer.TotalPhysicalMemory
          $free = [int64]$os.FreePhysicalMemory * 1KB
          $facts.cpu = [string]$cpu.Name
          $facts.cpuPercent = [int]$cpu.LoadPercentage
          $facts.ramTotalMb = [int]($total / 1MB)
          $facts.ramUsedMb = [int](($total - $free) / 1MB)
          $facts.diskTotalGb = [int]($disk.Size / 1GB)
          $facts.diskFreeGb = [int]($disk.FreeSpace / 1GB)
          $facts.gpu = [string]$gpu.Name
          $facts.os = [string]$os.Caption
          $facts.uptimeSeconds = [int]((Get-Date) - $os.LastBootUpTime).TotalSeconds
        } catch {}
        Send-Json $response 200 @{ ok = $true; machine = $facts }
        continue
      }
      if ($request.HttpMethod -eq "GET" -and $path -eq "/screenshot") {
        $picture = Request-Screenshot
        if (-not $picture -or $picture.Length -lt 32) { Send-Json $response 503 @{ ok = $false; error = "sem tela" } }
        else { Send-Bytes $response 200 "image/jpeg" $picture }
        continue
      }
      $reader = New-Object IO.StreamReader($request.InputStream, [Text.Encoding]::UTF8)
      $raw = $reader.ReadToEnd()
      $reader.Close()
      if ($raw.Length -gt 4096) {
        Send-Json $response 400 @{ ok = $false; error = "pedido inválido" }
        continue
      }
      if ($request.HttpMethod -eq "POST" -and $path -eq "/pin") {
        try { $data = $raw | ConvertFrom-Json } catch { $data = $null }
        if (-not $data -or [string]$data.pin -notmatch '^\d{4}$') {
          Send-Json $response 400 @{ ok = $false; error = "pedido inválido" }
          continue
        }
        $result = Invoke-Sunshine "/api/pin" @{ pin = [string]$data.pin; name = "Cliente" }
        if ($result.ok) { Send-Json $response 200 @{ ok = $true; result = "aceito" } }
        else { Send-Json $response 502 @{ ok = $false; error = "sunshine" } }
        continue
      }
      if ($request.HttpMethod -eq "POST" -and $path -eq "/unpair-all") {
        $result = Invoke-Sunshine "/api/clients/unpair-all" @{}
        if ($result.ok) { Send-Json $response 200 @{ ok = $true; result = "despareado" } }
        else { Send-Json $response 502 @{ ok = $false; error = "sunshine" } }
        continue
      }
      Send-Json $response 404 @{ ok = $false; error = "não encontrado" }
    } catch {
      $detail = [string]$_.Exception.Message
      if ($raw) { $detail = $detail.Replace([string]$raw, "[omitido]") }
      if ($data -and $data.pin) { $detail = $detail.Replace([string]$data.pin, "[omitido]") }
      if ($given) { $detail = $detail.Replace([string]$given, "[omitido]") }
      Write-AgentLog ("Erro no listener: " + $detail)
      try { Send-Json $response 500 @{ ok = $false; error = "erro interno" } } catch {}
    }
  }
}

while ($true) {
  try {
    $instance = Get-Instance
    $vmId = ""
    if ($instance) { $vmId = [string]$instance.vmId }
    $loaded = Find-AgentConfig $vmId
    if (-not $loaded) {
      Write-AgentLog "Aguardando configuração desta VM. A imagem não traz segredo, ID nem PIN."
      Start-Sleep -Seconds 20
      continue
    }
    $script:config = $loaded
    $script:secret = [string]$loaded.AgentSecret
    Register-ThisVm $vmId
    Start-AgentListener
  } catch {
    Write-AgentLog ("Falha ao iniciar o agente: " + $_.Exception.Message)
    Start-Sleep -Seconds 15
  }
}
