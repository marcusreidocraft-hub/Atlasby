# Limpa a config do agente, o registro, os logs e os prints. O logon automático e o segredo LSA ficam na imagem.
$ErrorActionPreference = "Stop"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Execute como Administrador. Nada foi limpo."
  exit 1
}
foreach ($task in @("Ignix Cloud PC Agent", "Ignix Cloud PC Capture", "Ignix Cloud PC Guard", "Ignix Cloud PC Sink")) {
  Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
}
$paths = @(
  "C:\ProgramData\IgnixCloudPC\agent.config.json",
  "C:\ProgramData\IgnixCloudPC\registration.json",
  "C:\ProgramData\IgnixCloudPC\agent.log",
  "C:\ProgramData\IgnixCloudPC\screenshot.request",
  "C:\ProgramData\IgnixCloudPC\screenshot.ready",
  "C:\ProgramData\IgnixCloudPC\screenshot.jpg",
  "C:\ProgramData\IgnixCloudPC\screenshot.blank",
  "C:\ProgramData\IgnixCloudPC\autologon-restart.json",
  "C:\ProgramData\AtlasCloudPC\agent.config.json",
  "C:\ProgramData\AtlasCloudPC\agent.log"
)
foreach ($path in $paths) {
  if (Test-Path $path) { Remove-Item -Force $path }
}
Write-Host "Configuração, registro, log e prints apagados. O logon automático e o segredo LSA continuam na imagem."
Write-Host "Despareie os aparelhos no Sunshine antes de capturar a imagem."
Write-Host "A tarefa Ignix Cloud PC Agent continua instalada e sobe sozinha na próxima VM."
