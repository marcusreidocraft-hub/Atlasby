# Instala o agente da IGNIX CLOUD sem gravar segredo na imagem.
# Execute como Administrador na VM que vai virar a snapshot.
param(
  [string]$AgentSecret = "",
  [string]$SunshineUser = "",
  [string]$SunshinePassword = "",
  [string]$WindowsUser = "",
  [string]$WindowsPassword = "",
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
$guard = Join-Path $here "guard.ps1"
$sink = Join-Path $here "sink.ps1"
$lists = Join-Path $here "blocklists"
$autologon = Join-Path $here "autologon.ps1"
if (-not (Test-Path $source) -or -not (Test-Path $capture) -or -not (Test-Path $guard) -or -not (Test-Path $sink) -or -not (Test-Path $lists) -or -not (Test-Path $autologon)) {
  Write-Host "Não encontrei agent.ps1, capture.ps1, guard.ps1 ou a pasta blocklists. Nada foi instalado."
  exit 1
}
$dest = "C:\ProgramData\IgnixCloudPC"
$block = Join-Path $dest "block"
$shipped = Join-Path $block "shipped"
New-Item -ItemType Directory -Force -Path $shipped | Out-Null
Copy-Item $source (Join-Path $dest "agent.ps1") -Force
Copy-Item $capture (Join-Path $dest "capture.ps1") -Force
Copy-Item $guard (Join-Path $dest "guard.ps1") -Force
Copy-Item $sink (Join-Path $dest "sink.ps1") -Force
Copy-Item $autologon (Join-Path $dest "autologon.ps1") -Force
Copy-Item (Join-Path $lists "domains.txt") (Join-Path $shipped "domains.txt") -Force
Copy-Item (Join-Path $lists "processes.txt") (Join-Path $shipped "processes.txt") -Force
Copy-Item (Join-Path $shipped "domains.txt") (Join-Path $block "domains.txt") -Force
Copy-Item (Join-Path $shipped "processes.txt") (Join-Path $block "processes.txt") -Force
foreach ($extra in @("extra-domains.txt", "extra-processes.txt")) {
  $target = Join-Path $block $extra
  if (-not (Test-Path $target)) { Copy-Item (Join-Path $lists $extra) $target }
}
icacls $block /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX" | Out-Null
$configFile = Join-Path $dest "agent.config.json"
$current = $null
if (Test-Path $configFile) {
  try { $current = Get-Content -Raw -Path $configFile | ConvertFrom-Json } catch { $current = $null }
}
if ($AgentSecret -or ($WindowsUser -and $WindowsPassword)) {
  $secret = $AgentSecret
  if (-not $secret -and $current) { $secret = [string]$current.AgentSecret }
  $account = ""
  $accountPassword = ""
  if ($WindowsUser -and $WindowsPassword) {
    $account = $WindowsUser
    $accountPassword = $WindowsPassword
  } elseif ($current) {
    $account = [string]$current.WindowsUser
    $accountPassword = [string]$current.WindowsPassword
  }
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
      WindowsUser = $account
      WindowsPassword = $accountPassword
    }
    $runtime | ConvertTo-Json -Compress | Set-Content -Path $configFile -Encoding UTF8
    Write-Host "Configuração gravada só nesta VM, para teste. Rode prepare-snapshot.ps1 antes de capturar a imagem."
  }
}
if ($WindowsUser -and $WindowsPassword) {
  . (Join-Path $dest "autologon.ps1")
  $opened = Enable-IgnixAutologon $WindowsUser $WindowsPassword
  if ($opened) { Write-Host "Logon automático da conta local configurado. A senha fica no segredo LSA e entra na snapshot. prepare-snapshot.ps1 não apaga esse segredo." }
  else { Write-Host "A conta local não foi encontrada. O logon automático não foi ligado." }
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
$captureAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\capture.ps1`" -Desktop user"
$captureTrigger = New-ScheduledTaskTrigger -AtLogOn
$users = (New-Object System.Security.Principal.SecurityIdentifier("S-1-5-32-545")).Translate([System.Security.Principal.NTAccount]).Value
$capturePrincipal = New-ScheduledTaskPrincipal -GroupId $users -RunLevel Limited
Register-ScheduledTask -TaskName "Ignix Cloud PC Capture" -Action $captureAction -Trigger $captureTrigger -Principal $capturePrincipal -Settings $settings -Force | Out-Null
foreach ($pair in @(
  @{ Name = "Ignix Cloud PC Guard"; File = "guard.ps1" },
  @{ Name = "Ignix Cloud PC Sink"; File = "sink.ps1" }
)) {
  $taskAction = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$dest\$($pair.File)`""
  Register-ScheduledTask -TaskName $pair.Name -Action $taskAction -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName $pair.Name
}
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
  $line = [string]$_.CommandLine
  $line -match 'IgnixCloudPC\\agent\.ps1' -or $line -match 'IgnixCloudPC\\capture\.ps1'
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-ScheduledTask -TaskName "Ignix Cloud PC Agent"
Write-Host "Agente da IGNIX CLOUD instalado. Ele sobe com o Windows e reinicia se cair."
Write-Host "O print começa agora nas sessões já abertas. Não precisa sair da conta e entrar de novo."
Write-Host "O bloqueio de sites e programas proibidos já entra na imagem. A lista não fica editável pelo usuário comum."
Write-Host "A imagem ainda não deve levar segredo."
