# Captura a tela da sessão em que este processo foi aberto.
# O agente SYSTEM inicia este arquivo na sessão do usuário ou no desktop Winlogon.
param(
  [ValidateSet("user", "winlogon")]
  [string]$Desktop = "user"
)
$ErrorActionPreference = "Stop"
$root = "C:\ProgramData\IgnixCloudPC"
$requestPath = Join-Path $root "screenshot.request"
$readyPath = Join-Path $root "screenshot.ready"
$blankPath = Join-Path $root "screenshot.blank"
$imagePath = Join-Path $root "screenshot.jpg"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Test-MostlyBlack($bitmap) {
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
}

function Save-ScreenJpeg([string]$path) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  if ($bounds.Width -lt 1 -or $bounds.Height -lt 1) { throw "sem área de trabalho" }
  $source = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($source)
    $graphics.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $source.Size)
    $graphics.Dispose()
    if (Test-MostlyBlack $source) { throw "tela preta" }
    $width = $source.Width
    $height = $source.Height
    $max = 1280
    if ($width -gt $max) {
      $height = [Math]::Max(1, [int]($height * ($max / $width)))
      $width = $max
    }
    $bitmap = New-Object System.Drawing.Bitmap $width, $height
    try {
      $scaled = [System.Drawing.Graphics]::FromImage($bitmap)
      $scaled.DrawImage($source, 0, 0, $width, $height)
      $scaled.Dispose()
      $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq "image/jpeg" } | Select-Object -First 1
      $parameters = New-Object System.Drawing.Imaging.EncoderParameters 1
      $parameters.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]60)
      $temp = "$path.tmp"
      $bitmap.Save($temp, $codec, $parameters)
      Move-Item -Force $temp $path
    } finally {
      $bitmap.Dispose()
    }
  } finally {
    $source.Dispose()
  }
}

while ($true) {
  $id = ""
  try {
    if (Test-Path $requestPath) {
      $raw = (Get-Content -Raw -Path $requestPath).Trim()
      $parts = $raw -split '\|', 2
      $id = $parts[0].Trim()
      $mode = "user"
      if ($parts.Length -gt 1 -and $parts[1].Trim()) { $mode = $parts[1].Trim() }
      $mine = ($Desktop -eq "winlogon" -and $mode -eq "winlogon") -or ($Desktop -eq "user" -and $mode -ne "winlogon")
      if ($id -and $mine) {
        Save-ScreenJpeg $imagePath
        Set-Content -Path $readyPath -Value $id -Encoding ASCII
        Remove-Item -Force -ErrorAction SilentlyContinue $requestPath
      }
    }
  } catch {
    if ($id) {
      Set-Content -Path $blankPath -Value $id -Encoding ASCII
      Remove-Item -Force -ErrorAction SilentlyContinue $requestPath
    }
  }
  Start-Sleep -Milliseconds 300
}
