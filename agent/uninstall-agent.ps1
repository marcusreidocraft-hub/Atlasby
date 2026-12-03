# Remove o agente da IGNIX CLOUD. Não apaga o Sunshine.
param([switch]$RemoveLegacy)
$ErrorActionPreference = "Stop"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Execute como Administrador. Nada foi removido."
  exit 1
}
Stop-ScheduledTask -TaskName "Ignix Cloud PC Agent" -ErrorAction SilentlyContinue
Stop-ScheduledTask -TaskName "Ignix Cloud PC Capture" -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "Ignix Cloud PC Agent" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName "Ignix Cloud PC Capture" -Confirm:$false -ErrorAction SilentlyContinue
netsh advfirewall firewall delete rule name="Ignix Cloud PC Agent" | Out-Null
netsh http delete urlacl url="http://+:7474/" | Out-Null
$dest = "C:\ProgramData\IgnixCloudPC"
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
if ($RemoveLegacy) {
  $legacy = "C:\ProgramData\AtlasCloudPC"
  if (Test-Path $legacy) { Remove-Item -Recurse -Force $legacy }
  Write-Host "Agente removido, inclusive a pasta antiga."
} else {
  Write-Host "Agente removido. A pasta antiga foi mantida. Use -RemoveLegacy para apagá-la."
}
