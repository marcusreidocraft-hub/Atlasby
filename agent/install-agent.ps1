# Instala o agente da IGNIX CLOUD sem gravar segredo na imagem.
# Execute como Administrador na VM que vai virar a snapshot.
param(
  [string]$AgentSecret = "",
  [string]$SunshineUser = "",
  [string]$SunshinePassword = "",
  [int]$AgentPort = 7474
)
$ErrorActionPreference = "Stop"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Execute como Administrador. Nada foi instalado."
  exit 1
}
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$source = Join-Path $here "agent.ps1"
if (-not (Test-Path $source)) {
  Write-Host "Não encontrei agent.ps1. Nada foi instalado."
  exit 1
}

function Disable-IgnixAutologon {
  if (-not ("IgnixLsa.Vault" -as [type])) {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
namespace IgnixLsa {
  public static class Vault {
    [StructLayout(LayoutKind.Sequential)]
    struct LSA_UNICODE_STRING {
      public ushort Length;
      public ushort MaximumLength;
      public IntPtr Buffer;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct LSA_OBJECT_ATTRIBUTES {
      public int Length;
      public IntPtr RootDirectory;
      public IntPtr ObjectName;
      public uint Attributes;
      public IntPtr SecurityDescriptor;
      public IntPtr SecurityQualityOfService;
    }
    [DllImport("advapi32.dll")]
    static extern uint LsaOpenPolicy(IntPtr system, ref LSA_OBJECT_ATTRIBUTES attributes, uint access, out IntPtr handle);
    [DllImport("advapi32.dll", EntryPoint = "LsaStorePrivateData")]
    static extern uint LsaStorePrivateDataDelete(IntPtr handle, ref LSA_UNICODE_STRING key, IntPtr data);
    [DllImport("advapi32.dll")]
    static extern uint LsaClose(IntPtr handle);
    public static void Remove(string key) {
      LSA_OBJECT_ATTRIBUTES attributes = new LSA_OBJECT_ATTRIBUTES();
      attributes.Length = Marshal.SizeOf(typeof(LSA_OBJECT_ATTRIBUTES));
      IntPtr handle;
      if (LsaOpenPolicy(IntPtr.Zero, ref attributes, 0x00000020, out handle) != 0) return;
      LSA_UNICODE_STRING name = new LSA_UNICODE_STRING();
      name.Buffer = Marshal.StringToHGlobalUni(key);
      name.Length = (ushort)(key.Length * 2);
      name.MaximumLength = (ushort)((key.Length + 1) * 2);
      try { LsaStorePrivateDataDelete(handle, ref name, IntPtr.Zero); }
      finally {
        if (name.Buffer != IntPtr.Zero) Marshal.FreeHGlobal(name.Buffer);
        LsaClose(handle);
      }
    }
  }
}
'@
  }
  try { [IgnixLsa.Vault]::Remove("DefaultPassword") } catch {}
  $winlogon = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"
  if (Test-Path $winlogon) {
    Set-ItemProperty -Path $winlogon -Name AutoAdminLogon -Value "0" -Type String
    Remove-ItemProperty -Path $winlogon -Name ForceAutoLogon -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $winlogon -Name DefaultUserName -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $winlogon -Name DefaultDomainName -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue
  }
}

$dest = "C:\ProgramData\IgnixCloudPC"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item $source (Join-Path $dest "agent.ps1") -Force
foreach ($task in @("Ignix Cloud PC Capture", "Ignix Cloud PC Guard", "Ignix Cloud PC Sink")) {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
}
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $line = [string]$_.CommandLine
  $line -match 'IgnixCloudPC\\(capture|guard|sink|autologon)\.ps1'
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
foreach ($name in @("capture.ps1", "guard.ps1", "sink.ps1", "autologon.ps1")) {
  $old = Join-Path $dest $name
  if (Test-Path $old) { Remove-Item -Force $old }
}
$block = Join-Path $dest "block"
if (Test-Path $block) { Remove-Item -Recurse -Force $block }
Disable-IgnixAutologon
$configFile = Join-Path $dest "agent.config.json"
$current = $null
if (Test-Path $configFile) {
  try { $current = Get-Content -Raw -Path $configFile | ConvertFrom-Json } catch { $current = $null }
}
if ($AgentSecret -or $SunshineUser -or $SunshinePassword) {
  $secret = $AgentSecret
  if (-not $secret -and $current) { $secret = [string]$current.AgentSecret }
  $sunUser = $SunshineUser
  $sunPassword = $SunshinePassword
  if (-not $sunUser -and $current) { $sunUser = [string]$current.SunshineUser }
  if (-not $sunPassword -and $current) { $sunPassword = [string]$current.SunshinePassword }
  if ($secret) {
    $runtime = [pscustomobject]@{
      AgentSecret = $secret
      AgentPort = $AgentPort
      SunshinePort = 47990
      SunshineUser = $sunUser
      SunshinePassword = $sunPassword
    }
    $runtime | ConvertTo-Json -Compress | Set-Content -Path $configFile -Encoding UTF8
    Write-Host "Configuração gravada só nesta VM, para teste. Rode prepare-snapshot.ps1 antes de capturar a imagem."
  }
}
netsh advfirewall firewall delete rule name="Ignix Cloud PC Agent" | Out-Null
netsh advfirewall firewall add rule name="Ignix Cloud PC Agent" dir=in action=allow protocol=TCP localport=$AgentPort | Out-Null
netsh http delete urlacl url="http://+:$AgentPort/" | Out-Null
netsh http add urlacl url="http://+:$AgentPort/" user="NT AUTHORITY\SYSTEM" | Out-Null
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\agent.ps1`""
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName "Ignix Cloud PC Agent" -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  [string]$_.CommandLine -match 'IgnixCloudPC\\agent\.ps1'
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-ScheduledTask -TaskName "Ignix Cloud PC Agent"
Write-Host "Agente da IGNIX CLOUD instalado. Ele sobe com o Windows e reinicia se cair."
Write-Host "Print, bloqueio e logon automático antigos foram removidos."
Write-Host "A imagem ainda não deve levar segredo."
