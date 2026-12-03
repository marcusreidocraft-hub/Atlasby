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
$capture = Join-Path $here "capture.ps1"
if (-not (Test-Path $source) -or -not (Test-Path $capture)) {
  Write-Host "Não encontrei agent.ps1 e capture.ps1 nesta pasta. Nada foi instalado."
  exit 1
}
$dest = "C:\ProgramData\IgnixCloudPC"
New-Item -ItemType Directory -Force -Path $dest | Out-Null
Copy-Item $source (Join-Path $dest "agent.ps1") -Force
Copy-Item $capture (Join-Path $dest "capture.ps1") -Force
if ($AgentSecret) {
  $runtime = [pscustomobject]@{
    AgentSecret = $AgentSecret
    AgentPort = $AgentPort
    SunshinePort = 47990
    SunshineUser = $SunshineUser
    SunshinePassword = $SunshinePassword
  }
  $runtime | ConvertTo-Json -Compress | Set-Content -Path (Join-Path $dest "agent.config.json") -Encoding UTF8
  Write-Host "Configuração gravada só nesta VM, para teste. Rode prepare-snapshot.ps1 antes de capturar a imagem."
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
Start-ScheduledTask -TaskName "Ignix Cloud PC Agent"
$captureAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\capture.ps1`""
$captureTrigger = New-ScheduledTaskTrigger -AtLogOn
$users = (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-545")).Translate([System.Security.Principal.NTAccount]).Value
$capturePrincipal = New-ScheduledTaskPrincipal -GroupId $users -RunLevel Limited
Register-ScheduledTask -TaskName "Ignix Cloud PC Capture" -Action $captureAction -Trigger $captureTrigger -Principal $capturePrincipal -Settings $settings -Force | Out-Null
Write-Host "Agente da IGNIX CLOUD instalado. Ele sobe com o Windows e reinicia se cair. O print sobe no logon do usuário, porque a sessão do serviço não vê a área de trabalho."
Write-Host "A imagem ainda não deve levar segredo."
