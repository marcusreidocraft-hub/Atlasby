# Logon automático da conta local. A senha vai para o segredo LSA DefaultPassword,
# o mesmo lugar usado pelo Autologon da Sysinternals. O registro não recebe DefaultPassword.

function Enable-IgnixLsa {
  if ("IgnixLsa.Vault" -as [type]) { return $true }
  Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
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
    static extern uint LsaStorePrivateDataSet(IntPtr handle, ref LSA_UNICODE_STRING key, ref LSA_UNICODE_STRING data);
    [DllImport("advapi32.dll", EntryPoint = "LsaStorePrivateData")]
    static extern uint LsaStorePrivateDataDelete(IntPtr handle, ref LSA_UNICODE_STRING key, IntPtr data);
    [DllImport("advapi32.dll")]
    static extern uint LsaClose(IntPtr handle);
    [DllImport("advapi32.dll")]
    static extern uint LsaNtStatusToWinError(uint status);
    static LSA_UNICODE_STRING Text(string value) {
      LSA_UNICODE_STRING item = new LSA_UNICODE_STRING();
      item.Buffer = Marshal.StringToHGlobalUni(value);
      item.Length = (ushort)(value.Length * 2);
      item.MaximumLength = (ushort)((value.Length + 1) * 2);
      return item;
    }
    static void Check(uint status) {
      if (status == 0) return;
      throw new Win32Exception((int)LsaNtStatusToWinError(status));
    }
    static IntPtr Open() {
      LSA_OBJECT_ATTRIBUTES attributes = new LSA_OBJECT_ATTRIBUTES();
      attributes.Length = Marshal.SizeOf(typeof(LSA_OBJECT_ATTRIBUTES));
      IntPtr handle;
      Check(LsaOpenPolicy(IntPtr.Zero, ref attributes, 0x00000020, out handle));
      return handle;
    }
    public static void Save(string key, string secret) {
      IntPtr handle = Open();
      LSA_UNICODE_STRING name = Text(key);
      LSA_UNICODE_STRING data = Text(secret);
      try { Check(LsaStorePrivateDataSet(handle, ref name, ref data)); }
      finally {
        if (name.Buffer != IntPtr.Zero) Marshal.FreeHGlobal(name.Buffer);
        if (data.Buffer != IntPtr.Zero) Marshal.FreeHGlobal(data.Buffer);
        LsaClose(handle);
      }
    }
    public static void Remove(string key) {
      IntPtr handle = Open();
      LSA_UNICODE_STRING name = Text(key);
      try { Check(LsaStorePrivateDataDelete(handle, ref name, IntPtr.Zero)); }
      finally {
        if (name.Buffer != IntPtr.Zero) Marshal.FreeHGlobal(name.Buffer);
        LsaClose(handle);
      }
    }
  }
}
'@
  return $true
}

function Resolve-LocalAccount([string]$user) {
  $account = [string]$user
  $account = $account.Trim()
  if ($account.StartsWith(".\")) { $account = $account.Substring(2) }
  if ($account.Contains('\')) {
    $parts = $account.Split('\')
    $domain = [string]$parts[0]
    if ($domain -ne "." -and $domain -ne $env:COMPUTERNAME) { return "" }
    $account = [string]$parts[$parts.Length - 1]
  }
  if ($account -notmatch '^[A-Za-z0-9._-]{1,20}$') { return "" }
  return $account
}

function Enable-IgnixAutologon([string]$user, [string]$password) {
  $account = Resolve-LocalAccount $user
  if (-not $account -or -not $password) { return $false }
  $exists = Get-LocalUser -Name $account -ErrorAction SilentlyContinue
  if (-not $exists) { return $false }
  Enable-IgnixLsa | Out-Null
  [IgnixLsa.Vault]::Save("DefaultPassword", [string]$password)
  $winlogon = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"
  New-Item -Path $winlogon -Force | Out-Null
  Set-ItemProperty -Path $winlogon -Name AutoAdminLogon -Value "1" -Type String
  Set-ItemProperty -Path $winlogon -Name DefaultUserName -Value $account -Type String
  Set-ItemProperty -Path $winlogon -Name DefaultDomainName -Value $env:COMPUTERNAME -Type String
  Set-ItemProperty -Path $winlogon -Name ForceAutoLogon -Value "1" -Type String
  Remove-ItemProperty -Path $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue
  return $true
}

function Test-IgnixAutologonConfigured {
  $winlogon = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"
  if (-not (Test-Path $winlogon)) { return $false }
  $values = Get-ItemProperty -Path $winlogon -ErrorAction SilentlyContinue
  return ([string]$values.AutoAdminLogon -eq "1" -and [string]$values.DefaultUserName)
}

function Disable-IgnixAutologon {
  try { Enable-IgnixLsa | Out-Null; [IgnixLsa.Vault]::Remove("DefaultPassword") } catch {}
  $winlogon = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon"
  if (Test-Path $winlogon) {
    Set-ItemProperty -Path $winlogon -Name AutoAdminLogon -Value "0" -Type String
    Remove-ItemProperty -Path $winlogon -Name ForceAutoLogon -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $winlogon -Name DefaultUserName -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $winlogon -Name DefaultDomainName -ErrorAction SilentlyContinue
    Remove-ItemProperty -Path $winlogon -Name DefaultPassword -ErrorAction SilentlyContinue
  }
}
