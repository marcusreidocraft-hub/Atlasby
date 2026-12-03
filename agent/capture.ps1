# Captura a tela na sessão do usuário logado. Não rode isto como SYSTEM.
$ErrorActionPreference = "Stop"
$root = "C:\ProgramData\IgnixCloudPC"
$requestPath = Join-Path $root "screenshot.request"
$readyPath = Join-Path $root "screenshot.ready"
$imagePath = Join-Path $root "screenshot.jpg"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Save-ScreenJpeg([string]$path) {
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  if ($bounds.Width -lt 1 -or $bounds.Height -lt 1) { throw "sem área de trabalho" }
  $source = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
  try {
    $graphics = [System.Drawing.Graphics]::FromImage($source)
    $graphics.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $source.Size)
    $graphics.Dispose()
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
  try {
    if (Test-Path $requestPath) {
      $id = (Get-Content -Raw -Path $requestPath).Trim()
      if ($id) {
        Save-ScreenJpeg $imagePath
        Set-Content -Path $readyPath -Value $id -Encoding ASCII
        Remove-Item -Force -ErrorAction SilentlyContinue $requestPath
      }
    }
  } catch {}
  Start-Sleep -Milliseconds 300
}
