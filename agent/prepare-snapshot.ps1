# Limpa segredo, registro e log antes de capturar a snapshot. A tarefa do Windows permanece.
$ErrorActionPreference = "Stop"
$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
  Write-Host "Execute como Administrador. Nada foi limpo."
  exit 1
}
Stop-ScheduledTask -TaskName "Ignix Cloud PC Agent" -ErrorAction SilentlyContinue
Stop-ScheduledTask -TaskName "Ignix Cloud PC Capture" -ErrorAction SilentlyContinue
$paths = @(
  "C:\ProgramData\IgnixCloudPC\agent.config.json",
  "C:\ProgramData\IgnixCloudPC\registration.json",
  "C:\ProgramData\IgnixCloudPC\agent.log",
  "C:\ProgramData\IgnixCloudPC\screenshot.request",
  "C:\ProgramData\IgnixCloudPC\screenshot.ready",
  "C:\ProgramData\IgnixCloudPC\screenshot.jpg",
  "C:\ProgramData\AtlasCloudPC\agent.config.json",
  "C:\ProgramData\AtlasCloudPC\agent.log"
)
foreach ($path in $paths) {
  if (Test-Path $path) { Remove-Item -Force $path }
}
Write-Host "Configuração, registro e log apagados. Despareie os aparelhos no Sunshine antes de capturar a imagem."
Write-Host "A tarefa Ignix Cloud PC Agent continua instalada e sobe sozinha na próxima VM."
