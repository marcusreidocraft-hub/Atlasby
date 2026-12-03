$ErrorActionPreference = "Stop"
$root = "C:\ProgramData\IgnixCloudPC"
$legacyRoot = "C:\ProgramData\AtlasCloudPC"
$logFile = Join-Path $root "agent.log"
$configPath = Join-Path $root "agent.config.json"
$registrationPath = Join-Path $root "registration.json"
$legacyConfigPath = Join-Path $legacyRoot "agent.config.json"
$script:secret = ""
$script:config = $null
$script:missedLogons = 0
$fails = @{}
$autologonFile = Join-Path $PSScriptRoot "autologon.ps1"
if (Test-Path $autologonFile) { . $autologonFile }

function Write-AgentLog([string]$message) {
  try {
    if (-not (Test-Path $root)) { New-Item -ItemType Directory -Force -Path $root | Out-Null }
    $clean = [string]$message
    $hidden = @()
    if ($script:secret) { $hidden += [string]$script:secret }
    if ($script:config -and $script:config.AgentSecret) { $hidden += [string]$script:config.AgentSecret }
    if ($script:config -and $script:config.SunshinePassword) { $hidden += [string]$script:config.SunshinePassword }
    if ($script:config -and $script:config.SunshineUser) { $hidden += [string]$script:config.SunshineUser }
    if ($script:config -and $script:config.WindowsPassword) { $hidden += [string]$script:config.WindowsPassword }
    if ($script:config -and $script:config.WindowsUser) { $hidden += [string]$script:config.WindowsUser }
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
    WindowsUser = [string]$value.WindowsUser
    WindowsPassword = [string]$value.WindowsPassword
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

function Send-Bytes($response, [int]$status, [string]$type, [byte[]]$bytes, [string]$screen = "") {
  $response.StatusCode = $status
  $response.ContentType = $type
  if ($screen) { $response.Headers.Add("X-Ignix-Screen", $screen) }
  $response.ContentLength64 = $bytes.Length
  $response.OutputStream.Write($bytes, 0, $bytes.Length)
  $response.Close()
}

function Ensure-CaptureNative {
  if ("IgnixCapture.Native" -as [type]) { return $true }
  try {
    Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
namespace IgnixCapture {
  public class SessionRow {
    public int Id;
    public int State;
    public string User;
    public string Station;
  }
  public static class Native {
    [StructLayout(LayoutKind.Sequential)]
    public struct WTS_SESSION_INFO {
      public int SessionId;
      public IntPtr WinStationName;
      public int State;
    }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct STARTUPINFO {
      public int cb;
      public string lpReserved;
      public string lpDesktop;
      public string lpTitle;
      public int dwX;
      public int dwY;
      public int dwXSize;
      public int dwYSize;
      public int dwXCountChars;
      public int dwYCountChars;
      public int dwFillAttribute;
      public int dwFlags;
      public short wShowWindow;
      public short cbReserved2;
      public IntPtr lpReserved2;
      public IntPtr hStdInput;
      public IntPtr hStdOutput;
      public IntPtr hStdError;
    }
    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_INFORMATION {
      public IntPtr hProcess;
      public IntPtr hThread;
      public int dwProcessId;
      public int dwThreadId;
    }
    [DllImport("wtsapi32.dll", SetLastError = true)]
    static extern bool WTSEnumerateSessions(IntPtr server, int reserved, int version, out IntPtr info, out int count);
    [DllImport("wtsapi32.dll")]
    static extern void WTSFreeMemory(IntPtr memory);
    [DllImport("wtsapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool WTSQuerySessionInformation(IntPtr server, int sessionId, int infoClass, out IntPtr buffer, out int bytes);
    [DllImport("wtsapi32.dll", SetLastError = true)]
    static extern bool WTSQueryUserToken(int sessionId, out IntPtr token);
    [DllImport("kernel32.dll")]
    static extern uint WTSGetActiveConsoleSessionId();
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool DuplicateTokenEx(IntPtr existing, uint access, IntPtr attributes, int impersonation, int tokenType, out IntPtr primary);
    [DllImport("advapi32.dll", SetLastError = true)]
    static extern bool SetTokenInformation(IntPtr token, int infoClass, ref int sessionId, int length);
    [DllImport("kernel32.dll")]
    static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr handle);
    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern bool CreateProcessAsUser(IntPtr token, string application, string command, IntPtr processAttributes, IntPtr threadAttributes, bool inherit, uint flags, IntPtr environment, string directory, ref STARTUPINFO startup, out PROCESS_INFORMATION process);
    static string Query(int sessionId, int infoClass) {
      IntPtr buffer;
      int bytes;
      if (!WTSQuerySessionInformation(IntPtr.Zero, sessionId, infoClass, out buffer, out bytes) || buffer == IntPtr.Zero) return "";
      try { return Marshal.PtrToStringUni(buffer) ?? ""; }
      finally { WTSFreeMemory(buffer); }
    }
    public static SessionRow[] Sessions() {
      IntPtr info;
      int count;
      if (!WTSEnumerateSessions(IntPtr.Zero, 0, 1, out info, out count)) return new SessionRow[0];
      try {
        int size = Marshal.SizeOf(typeof(WTS_SESSION_INFO));
        var list = new List<SessionRow>();
        for (int i = 0; i < count; i++) {
          var raw = (WTS_SESSION_INFO)Marshal.PtrToStructure(IntPtr.Add(info, i * size), typeof(WTS_SESSION_INFO));
          var row = new SessionRow();
          row.Id = raw.SessionId;
          row.State = raw.State;
          row.User = Query(raw.SessionId, 5);
          row.Station = Query(raw.SessionId, 6);
          list.Add(row);
        }
        return list.ToArray();
      } finally { WTSFreeMemory(info); }
    }
    public static int ConsoleSession() {
      uint id = WTSGetActiveConsoleSessionId();
      if (id == 0xFFFFFFFFu) return -1;
      return (int)id;
    }
    public static bool QueryUserToken(int sessionId, out IntPtr token) {
      token = IntPtr.Zero;
      return WTSQueryUserToken(sessionId, out token);
    }
    public static IntPtr SystemTokenForSession(int sessionId) {
      IntPtr current;
      if (!OpenProcessToken(GetCurrentProcess(), 0x000B, out current)) return IntPtr.Zero;
      IntPtr primary;
      if (!DuplicateTokenEx(current, 0xF01FF, IntPtr.Zero, 2, 1, out primary)) {
        CloseHandle(current);
        return IntPtr.Zero;
      }
      CloseHandle(current);
      if (!SetTokenInformation(primary, 12, ref sessionId, 4)) {
        CloseHandle(primary);
        return IntPtr.Zero;
      }
      return primary;
    }
    public static bool Launch(IntPtr token, string desktop, string command) {
      STARTUPINFO startup = new STARTUPINFO();
      startup.cb = Marshal.SizeOf(typeof(STARTUPINFO));
      startup.lpDesktop = desktop;
      PROCESS_INFORMATION process;
      bool ok = CreateProcessAsUser(token, null, command, IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, null, ref startup, out process);
      if (ok) {
        if (process.hProcess != IntPtr.Zero) CloseHandle(process.hProcess);
        if (process.hThread != IntPtr.Zero) CloseHandle(process.hThread);
      }
      return ok;
    }
  }
}
'@
    return $true
  } catch {
    Write-AgentLog ("Captura na sessão indisponível: " + $_.Exception.Message)
    return $false
  }
}

function Find-LoggedSession {
  $chosen = $null
  foreach ($session in [IgnixCapture.Native]::Sessions()) {
    if ($session.Id -le 0) { continue }
    if ([string]::IsNullOrWhiteSpace([string]$session.User)) { continue }
    if ($session.State -ne 0 -and $session.State -ne 4) { continue }
    if ($null -eq $chosen -or ($session.State -eq 0 -and $chosen.State -ne 0)) { $chosen = $session }
  }
  return $chosen
}

function Test-CaptureRunning([int]$sessionId, [string]$mode) {
  try {
    $procs = Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue
    foreach ($proc in @($procs)) {
      $line = [string]$proc.CommandLine
      if ([int]$proc.SessionId -eq $sessionId -and $line -match 'capture\.ps1' -and $line -match ("-Desktop " + $mode)) { return $true }
    }
  } catch {}
  return $false
}

function Start-SessionCapture([int]$sessionId, [string]$mode, [string]$desktop) {
  if ($sessionId -le 0) { return $false }
  if (Test-CaptureRunning $sessionId $mode) { return $true }
  try {
    Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue | Where-Object {
      [int]$_.SessionId -eq $sessionId -and [string]$_.CommandLine -match 'capture\.ps1' -and [string]$_.CommandLine -notmatch ("-Desktop " + $mode)
    } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  } catch {}
  $powershell = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $capture = Join-Path $root "capture.ps1"
  $command = "`"$powershell`" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$capture`" -Desktop $mode"
  $token = [IntPtr]::Zero
  if ($mode -eq "winlogon") {
    $token = [IgnixCapture.Native]::SystemTokenForSession($sessionId)
  } else {
    $opened = [IgnixCapture.Native]::QueryUserToken($sessionId, [ref]$token)
    if (-not $opened) { return $false }
  }
  if ($token -eq [IntPtr]::Zero) { return $false }
  try { return [IgnixCapture.Native]::Launch($token, $desktop, $command) }
  finally { [IgnixCapture.Native]::CloseHandle($token) | Out-Null }
}

function Start-CaptureInOpenSessions {
  if (-not (Ensure-CaptureNative)) { return }
  $session = Find-LoggedSession
  if ($session) {
    Start-SessionCapture $session.Id "user" "winsta0\default" | Out-Null
    return
  }
  $console = [IgnixCapture.Native]::ConsoleSession()
  if ($console -le 0) {
    foreach ($row in [IgnixCapture.Native]::Sessions()) {
      if ($row.Id -gt 0) { $console = $row.Id; break }
    }
  }
  if ($console -gt 0) { Start-SessionCapture $console "winlogon" "winsta0\Winlogon" | Out-Null }
}

# Estado 4 é WTSDisconnected. Estado 0 é a sessão ativa no RDP. Só a desconectada vai para o console, sem encerrar a conta.
function Move-DisconnectedSessionToConsole([int]$sessionId, [int]$state, [string]$station) {
  if ($state -ne 4) { return $false }
  if ($station -eq "Console") { return $false }
  $exe = Join-Path $env:SystemRoot "System32\tscon.exe"
  if (-not (Test-Path $exe)) { return $false }
  try { & $exe "$sessionId" "/dest:console" | Out-Null } catch { return $false }
  return $true
}

function Test-JpegMostlyBlack([byte[]]$bytes) {
  try {
    Add-Type -AssemblyName System.Drawing
    $stream = New-Object IO.MemoryStream(,$bytes)
    $bitmap = [System.Drawing.Bitmap]::FromStream($stream)
    try {
      $hits = 0
      $dark = 0
      $stepX = [Math]::Max(1, [int]($bitmap.Width / 16))
      $stepY = [Math]::Max(1, [int]($bitmap.Height / 16))
      for ($y = 0; $y -lt $bitmap.Height; $y += $stepY) {
        for ($x = 0; $x -lt $bitmap.Width; $x += $stepX) {
          $hits++
          $pixel = $bitmap.GetPixel($x, $y)
          if ($pixel.R -lt 8 -and $pixel.G -lt 8 -and $pixel.B -lt 8) { $dark++ }
        }
      }
      return ($hits -gt 0 -and $dark -ge ($hits * 0.98))
    } finally { $bitmap.Dispose(); $stream.Dispose() }
  } catch { return $false }
}

function New-StatusJpeg([string]$reason) {
  try {
    Add-Type -AssemblyName System.Drawing
    $bitmap = New-Object System.Drawing.Bitmap 1280, 720
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.Clear([System.Drawing.Color]::FromArgb(124, 58, 237))
    $title = New-Object System.Drawing.Font "Segoe UI", 42, ([System.Drawing.FontStyle]::Bold)
    $font = New-Object System.Drawing.Font "Segoe UI", 24
    $brush = [System.Drawing.Brushes]::White
    $cpuText = "não informado"
    $ramText = "não informado"
    try {
      $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
      $os = Get-CimInstance Win32_OperatingSystem
      $computer = Get-CimInstance Win32_ComputerSystem
      if ($null -ne $cpu.LoadPercentage) { $cpuText = ([string]$cpu.LoadPercentage) + "%" }
      $total = [int64]$computer.TotalPhysicalMemory
      $free = [int64]$os.FreePhysicalMemory * 1KB
      $ramText = ([string][int](($total - $free) / 1MB)) + " MB de " + ([string][int]($total / 1MB)) + " MB"
    } catch {}
    $graphics.DrawString("IGNIX CLOUD", $title, $brush, 72, 80)
    $graphics.DrawString([string]$env:COMPUTERNAME, $font, $brush, 72, 190)
    $graphics.DrawString($reason, $font, $brush, 72, 250)
    $graphics.DrawString((Get-Date).ToString("yyyy-MM-dd HH:mm:ss"), $font, $brush, 72, 310)
    $graphics.DrawString("CPU: $cpuText", $font, $brush, 72, 390)
    $graphics.DrawString("RAM: $ramText", $font, $brush, 72, 450)
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
    $parameters = New-Object System.Drawing.Imaging.EncoderParameters 1
    $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]60)
    $stream = New-Object IO.MemoryStream
    $bitmap.Save($stream, $codec, $parameters)
    $bytes = $stream.ToArray()
    $graphics.Dispose()
    $bitmap.Dispose()
    $stream.Dispose()
    return ,$bytes
  } catch {
    Write-AgentLog ("Imagem de estado falhou: " + $_.Exception.Message)
    return $null
  }
}

function Wait-Capture([string]$mode, [string]$desktop, [int]$sessionId, [int]$timeoutMs) {
  $id = [guid]::NewGuid().ToString("n")
  $requestPath = Join-Path $root "screenshot.request"
  $readyPath = Join-Path $root "screenshot.ready"
  $blankPath = Join-Path $root "screenshot.blank"
  $imagePath = Join-Path $root "screenshot.jpg"
  Remove-Item -Force -ErrorAction SilentlyContinue $readyPath, $blankPath, $imagePath
  Set-Content -Path $requestPath -Value ($id + "|" + $mode) -Encoding ASCII
  if (-not (Test-CaptureRunning $sessionId $mode)) { Start-SessionCapture $sessionId $mode $desktop | Out-Null }
  $deadline = [DateTime]::UtcNow.AddMilliseconds($timeoutMs)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ((Test-Path $blankPath) -and ((Get-Content -Raw -Path $blankPath).Trim() -eq $id)) { break }
    if ((Test-Path $readyPath) -and (Test-Path $imagePath) -and ((Get-Content -Raw -Path $readyPath).Trim() -eq $id)) {
      $bytes = [IO.File]::ReadAllBytes($imagePath)
      Remove-Item -Force -ErrorAction SilentlyContinue $requestPath, $readyPath, $blankPath, $imagePath
      if (-not (Test-JpegMostlyBlack $bytes)) { return ,$bytes }
      break
    }
    Start-Sleep -Milliseconds 200
  }
  Remove-Item -Force -ErrorAction SilentlyContinue $requestPath, $readyPath, $blankPath, $imagePath
  return $null
}

function Request-Screenshot {
  $script:screenKind = "status"
  $script:captureHadUser = $false
  try {
    if (Ensure-CaptureNative) {
      if ($script:config -and $script:config.WindowsUser -and $script:config.WindowsPassword -and -not (Find-LoggedSession)) {
        if (Get-Command Enable-IgnixAutologon -ErrorAction SilentlyContinue) {
          Enable-IgnixAutologon ([string]$script:config.WindowsUser) ([string]$script:config.WindowsPassword) | Out-Null
        }
        $until = [DateTime]::UtcNow.AddSeconds(4)
        while ([DateTime]::UtcNow -lt $until -and -not (Find-LoggedSession)) { Start-Sleep -Milliseconds 400 }
      }
      $session = Find-LoggedSession
      $mode = "winlogon"
      $desktop = "winsta0\Winlogon"
      $sessionId = [IgnixCapture.Native]::ConsoleSession()
      $state = -1
      $station = ""
      if ($session) {
        $script:captureHadUser = $true
        $mode = "user"
        $desktop = "winsta0\default"
        $sessionId = [int]$session.Id
        $state = [int]$session.State
        $station = [string]$session.Station
      } elseif ($sessionId -le 0) {
        foreach ($row in [IgnixCapture.Native]::Sessions()) {
          if ($row.Id -gt 0) { $sessionId = [int]$row.Id; break }
        }
      }
      $bytes = Wait-Capture $mode $desktop $sessionId 5000
      if (-not $bytes -and $script:captureHadUser -and (Move-DisconnectedSessionToConsole $sessionId $state $station)) {
        Start-Sleep -Milliseconds 700
        Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" -ErrorAction SilentlyContinue | Where-Object {
          [int]$_.SessionId -eq $sessionId -and [string]$_.CommandLine -match 'capture\.ps1'
        } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
        $bytes = Wait-Capture $mode $desktop $sessionId 4000
      }
      if ($bytes -and $bytes.Length -ge 32) {
        $script:screenKind = "desktop"
        return ,$bytes
      }
    }
  } catch {
    Write-AgentLog ("Print da sessão falhou: " + $_.Exception.Message)
  }
  $reason = "Nenhum usuário logado"
  if ($script:captureHadUser) { $reason = "Tela bloqueada" }
  $card = New-StatusJpeg $reason
  $script:screenKind = "status"
  if ($card -and $card.Length -ge 32) { return ,$card }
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

function Test-AnyoneConnected {
  try {
    if (-not (Ensure-CaptureNative)) { return $false }
    foreach ($session in [IgnixCapture.Native]::Sessions()) {
      if ($session.Id -le 0) { continue }
      if (-not [string]::IsNullOrWhiteSpace([string]$session.User)) { return $true }
      if ([int]$session.State -eq 0) { return $true }
    }
  } catch {}
  return $false
}

function Request-WindowsRestartForLogon {
  $path = Join-Path $root "autologon-restart.json"
  $now = [DateTime]::UtcNow
  $count = 0
  $window = $now
  $pending = [DateTime]::MinValue
  $state = Read-JsonFile $path
  if ($state -and $state.windowStart) {
    try { $window = [DateTime]::Parse([string]$state.windowStart).ToUniversalTime() } catch { $window = $now }
    $count = [int]$state.count
    if (($now - $window).TotalHours -ge 6) { $count = 0; $window = $now }
  }
  if ($state -and $state.pendingSince) {
    try { $pending = [DateTime]::Parse([string]$state.pendingSince).ToUniversalTime() } catch { $pending = [DateTime]::MinValue }
  }
  if ($count -ge 2) {
    Write-AgentLog "Autologon sem sessão. O limite de reinício do Windows nesta janela já foi usado. O print segue com a imagem de estado."
    return
  }
  if ($pending -gt [DateTime]::MinValue -and ($now - $pending).TotalMinutes -lt 15) { return }
  $count++
  Save-JsonFile $path ([pscustomobject]@{
    count = $count
    windowStart = $window.ToString("o")
    pendingSince = $now.ToString("o")
  })
  Write-AgentLog "Ninguém está conectado. O Windows vai reiniciar para o logon automático. A VM na Azure não é desligada."
  $shutdown = Join-Path $env:SystemRoot "System32\shutdown.exe"
  & $shutdown /r /t 30 /f /c "Ignix Cloud PC abre a área de trabalho."
}

function Watch-ConsoleLogon {
  try {
    $ready = $false
    if ($script:config -and $script:config.WindowsUser -and $script:config.WindowsPassword -and (Get-Command Enable-IgnixAutologon -ErrorAction SilentlyContinue)) {
      $ready = [bool](Enable-IgnixAutologon ([string]$script:config.WindowsUser) ([string]$script:config.WindowsPassword))
    }
    if (-not $ready -and (Get-Command Test-IgnixAutologonConfigured -ErrorAction SilentlyContinue)) {
      $ready = [bool](Test-IgnixAutologonConfigured)
    }
    if (-not $ready) { return }
    if (Find-LoggedSession) { $script:missedLogons = 0; return }
    if (Test-AnyoneConnected) { return }
    $script:missedLogons++
    if ($script:missedLogons -ge 3) {
      $script:missedLogons = 0
      Request-WindowsRestartForLogon
    }
  } catch {
    Write-AgentLog ("Autologon falhou: " + $_.Exception.Message)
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
    $async = $listener.BeginGetContext($null, $null)
    if (-not $async.AsyncWaitHandle.WaitOne(30000)) {
      Watch-ConsoleLogon
      continue
    }
    $context = $listener.EndGetContext($async)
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
        else { Send-Bytes $response 200 "image/jpeg" $picture $script:screenKind }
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
    try {
      if ($loaded.WindowsUser -and $loaded.WindowsPassword -and (Get-Command Enable-IgnixAutologon -ErrorAction SilentlyContinue)) {
        Enable-IgnixAutologon ([string]$loaded.WindowsUser) ([string]$loaded.WindowsPassword) | Out-Null
      }
    } catch { Write-AgentLog ("Autologon não foi aplicado: " + $_.Exception.Message) }
    try { Start-CaptureInOpenSessions } catch { Write-AgentLog ("Não foi possível abrir o helper de print: " + $_.Exception.Message) }
    Start-AgentListener
  } catch {
    Write-AgentLog ("Falha ao iniciar o agente: " + $_.Exception.Message)
    Start-Sleep -Seconds 15
  }
}
