<#
  Builds HugoDesk.exe (in the HugoDesk folder) from launcher\HugoDesk.cs, with the HugoDesk logo as its icon.
  Uses the C# compiler that is part of Windows (.NET Framework 4), so nothing has to be installed:
    .\launcher\build-launcher.ps1
#>
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot
$png  = Join-Path $root 'public\img\hugodesk-app-icon.png'
$ico  = Join-Path $PSScriptRoot 'hugodesk.ico'
$exe  = Join-Path $root 'HugoDesk.exe'

# The icon: the logo at the sizes Windows uses (taskbar, Explorer, desktop), each stored as PNG inside the .ico
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile($png)
$images = foreach ($size in 16, 24, 32, 48, 64, 128, 256) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.DrawImage($src, 0, 0, $size, $size)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  [pscustomobject]@{ Size = $size; Bytes = $ms.ToArray() }
}
$src.Dispose()
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $out
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$images.Count)   # header: icon, number of images
$offset = 6 + 16 * $images.Count
foreach ($i in $images) {
  $dim = if ($i.Size -ge 256) { 0 } else { $i.Size }                         # 0 means 256
  $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$i.Bytes.Length); $w.Write([uint32]$offset)
  $offset += $i.Bytes.Length
}
foreach ($i in $images) { $w.Write($i.Bytes) }
$w.Flush()
[System.IO.File]::WriteAllBytes($ico, $out.ToArray())

# The exe: a console program, like start-hugodesk.cmd (the server's messages show in its window)
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
& $csc /nologo /target:exe /optimize+ /platform:anycpu "/win32icon:$ico" "/out:$exe" (Join-Path $PSScriptRoot 'HugoDesk.cs')
if ($LASTEXITCODE -ne 0) { throw 'The C# compiler reported errors (see above).' }
Write-Host "Built $exe" -ForegroundColor Green
