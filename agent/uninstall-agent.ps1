# Remove o agente da IGNIX CLOUD. Não apaga o Sunshine.
param([switch]$RemoveLegacy)
$ErrorActionPreference = "Stop"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Execute como Administrador. Nada foi removido."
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

Disable-IgnixAutologon
foreach ($task in @("Ignix Cloud PC Agent", "Ignix Cloud PC Capture", "Ignix Cloud PC Guard", "Ignix Cloud PC Sink")) {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $task -Confirm:$false -ErrorAction SilentlyContinue
}
netsh advfirewall firewall delete rule name="Ignix Cloud PC Agent" | Out-Null
netsh http delete urlacl url="http://+:7474/" | Out-Null
$dest = "C:\ProgramData\IgnixCloudPC"
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
if ($RemoveLegacy) {
  $legacy = "C:\ProgramData\AtlasCloudPC"
  if (Test-Path $legacy) { Remove-Item -Recurse -Force $legacy }
  Write-Host "Agente removido, inclusive a pasta antiga. O logon automático foi desligado."
} else {
  Write-Host "Agente removido. A pasta antiga foi mantida. Use -RemoveLegacy para apagá-la. O logon automático foi desligado."
}
