<#
  Builds the portable HugoDesk for Windows: a folder with HugoDesk.exe that runs without installing anything
  (no Node.js, no npm install), plus a .zip of it.

    .\build-portable.ps1                    → dist\HugoDesk-portable-v<version>\ and dist\HugoDesk-portable-v<version>.zip
                                              (version from package.json: 1.0.0 is shown as v1.0)
    .\build-portable.ps1 -Out D:\builds     → somewhere else
    .\build-portable.ps1 -NoZip             → only the folder

  Needs, on the PC that builds it: Node.js (its node.exe is copied in, so the portable version runs on the same
  version), the packages (npm install) and Windows' own C# compiler (.NET Framework 4.x, part of Windows).
  The WebView2 SDK files are taken from the HugoDesk window's download (%LOCALAPPDATA%\HugoDesk\webview2-sdk), or
  downloaded from Microsoft's NuGet package (fixed version, checked against its SHA-256).

  The result:
    HugoDesk.exe, HugoDesk.exe.config, README.txt
    app\        HugoDesk (server, public\, addons\, node_modules\)
    runtime\    node.exe
    webview2\   Microsoft.Web.WebView2.*.dll + x64\ x86\ arm64\ WebView2Loader.dll
    data\       made on the first start: settings, backups, trash, logs (keep it when updating)
#>
param(
  [string]$Out = (Join-Path $PSScriptRoot 'dist'),
  [switch]$NoZip
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$fullVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version   # e.g. 1.0.0
$version = $fullVersion -replace '\.0$', ''                                   # shown as 1.0 (1.2.3 stays 1.2.3)
$name = "HugoDesk-portable-v$version"
$dest = Join-Path $Out $name
Write-Host "Building portable HugoDesk $version in $dest" -ForegroundColor Cyan

# ---------------------------------------------------------------- checks
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { throw 'Node.js was not found: install it (it is copied into the portable version).' }
if (-not (Test-Path node_modules)) { throw 'Run "npm install" first: the packages are copied into the portable version.' }
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) { $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe' }
if (-not (Test-Path $csc)) { throw 'The C# compiler of .NET Framework 4 was not found (csc.exe in Windows\Microsoft.NET).' }

# ---------------------------------------------------------------- a clean folder (data\ of an earlier build is kept out)
if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
New-Item -ItemType Directory -Force -Path "$dest\app", "$dest\runtime", "$dest\webview2" | Out-Null

# ---------------------------------------------------------------- app\: the program files only (no settings, secrets, backups…)
$appFiles = Get-ChildItem -File | Where-Object { $_.Extension -in '.js', '.mjs' } | Select-Object -ExpandProperty Name
$appFiles += 'package.json', 'package-lock.json', 'hugodesk.example.json', 'README.md', 'InstallInstructions.md', 'CHANGELOG.md', 'LICENSE'
foreach ($f in $appFiles) { if (Test-Path $f) { Copy-Item $f "$dest\app\" } }
foreach ($d in 'public', 'addons', 'node_modules') { Copy-Item $d "$dest\app\$d" -Recurse }
Write-Host "  app\: $($appFiles.Count) files + public\, addons\, node_modules\"

# ---------------------------------------------------------------- runtime\: Node.js
Copy-Item $node "$dest\runtime\node.exe"
Write-Host "  runtime\node.exe: Node.js $((& $node --version))"

# ---------------------------------------------------------------- webview2\: the SDK files for the window
$wvVersion = '1.0.4370.26'
$wvSha256 = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$wvCache = Join-Path $env:LOCALAPPDATA "HugoDesk\webview2-sdk\$wvVersion"
if (-not (Test-Path (Join-Path $wvCache 'ok'))) {
  Write-Host "  Downloading the WebView2 SDK $wvVersion…"
  $tmp = Join-Path $env:TEMP "hugodesk-webview2-$PID.zip"
  $ProgressPreference = 'SilentlyContinue'
  Invoke-WebRequest -UseBasicParsing -OutFile $tmp -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$wvVersion/microsoft.web.webview2.$wvVersion.nupkg"
  if ((Get-FileHash $tmp -Algorithm SHA256).Hash -ne $wvSha256) { throw 'The WebView2 SDK download is not the expected file.' }
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($tmp)
  try {
    foreach ($e in $zip.Entries) {
      $to = if ($e.FullName -match '^lib/net462/(Microsoft\.Web\.WebView2\.(Core|WinForms)\.dll)$') { Join-Path $wvCache $Matches[1] }
            elseif ($e.FullName -match '^runtimes/win-(x64|x86|arm64)/native/WebView2Loader\.dll$') { Join-Path $wvCache "$($Matches[1])\WebView2Loader.dll" }
      if ($to) { New-Item -ItemType Directory -Force (Split-Path $to) | Out-Null; [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, $to, $true) }
    }
  } finally { $zip.Dispose(); Remove-Item $tmp -ErrorAction SilentlyContinue }
  Set-Content (Join-Path $wvCache 'ok') $wvVersion
}
Copy-Item "$wvCache\*" "$dest\webview2\" -Recurse -Exclude 'ok'
Write-Host "  webview2\: SDK $wvVersion"

# ---------------------------------------------------------------- the icon (PNG inside an .ico: sharp at every size)
# The app icon: the HugoDesk mark on a white rounded square, so it shows on light and dark taskbars alike
Add-Type -AssemblyName System.Drawing
$ico = Join-Path $env:TEMP "hugodesk-$PID.ico"
$src = [System.Drawing.Image]::FromFile((Join-Path $PSScriptRoot 'public\img\hugodesk-app-icon.png'))
$sizes = 256, 48, 32, 16
$pngs = foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s, $s
  $g = [System.Drawing.Graphics]::FromImage($bmp); $g.InterpolationMode = 'HighQualityBicubic'; $g.DrawImage($src, 0, 0, $s, $s); $g.Dispose()
  $ms = New-Object System.IO.MemoryStream; $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  , $ms.ToArray()
}
$src.Dispose()
$fs = [System.IO.File]::Create($ico); $w = New-Object System.IO.BinaryWriter $fs
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $b = if ($s -ge 256) { 0 } else { $s }
  $w.Write([byte]$b); $w.Write([byte]$b); $w.Write([byte]0); $w.Write([byte]0); $w.Write([uint16]1); $w.Write([uint16]32)
  $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$offset); $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write($p) }
$w.Dispose()

# ---------------------------------------------------------------- HugoDesk.exe
$refs = 'System.dll', 'System.Drawing.dll', 'System.Windows.Forms.dll', "$dest\webview2\Microsoft.Web.WebView2.Core.dll", "$dest\webview2\Microsoft.Web.WebView2.WinForms.dll"
# The version in the exe's Properties → Details
$v4 = ((($fullVersion -split '\.') + @('0', '0', '0'))[0..3]) -join '.'
$info = Join-Path $env:TEMP "hugodesk-info-$PID.cs"
@"
using System.Reflection;
[assembly: AssemblyTitle("HugoDesk")]
[assembly: AssemblyDescription("HugoDesk: a local CMS for Hugo websites (portable)")]
[assembly: AssemblyProduct("HugoDesk")]
[assembly: AssemblyVersion("$v4")]
[assembly: AssemblyFileVersion("$v4")]
[assembly: AssemblyInformationalVersion("$version")]
"@ | Set-Content $info -Encoding UTF8
$cscArgs = @('/nologo', '/target:winexe', '/optimize+', '/platform:anycpu', "/out:$dest\HugoDesk.exe", "/win32icon:$ico", "/win32manifest:$PSScriptRoot\portable\app.manifest") +
  ($refs | ForEach-Object { "/reference:$_" }) + "$PSScriptRoot\portable\HugoDesk.cs" + $info
$r = & $csc @cscArgs 2>&1
Remove-Item $ico, $info -ErrorAction SilentlyContinue
if ($LASTEXITCODE -ne 0) { $r | Write-Host; throw 'Compiling HugoDesk.exe failed.' }
Copy-Item "$PSScriptRoot\portable\HugoDesk.exe.config" "$dest\HugoDesk.exe.config"
Copy-Item "$PSScriptRoot\LICENSE" "$dest\LICENSE.txt"   # the MIT license, next to the exe
Write-Host "  HugoDesk.exe built"

@"
HugoDesk $version (portable)
============================

Start: double-click HugoDesk.exe. Nothing to install: Node.js comes with it.

- Keep the whole folder together (HugoDesk.exe needs app\, runtime\ and webview2\ next to it).
- Your settings, backups and trash are kept in data\ in this folder, so the folder can move to another PC,
  a USB stick or OneDrive. To update HugoDesk, replace everything except data\.
- Hugo itself is not included: the first screen (System check) shows whether it is installed and can install it.
- Open a website straight away: HugoDesk.exe "C:\path\to\my-hugo-site"
- If HugoDesk does not start, data\hugodesk-server.log says why.
"@ | Set-Content "$dest\README.txt" -Encoding UTF8

# ---------------------------------------------------------------- zip
$size = [math]::Round((Get-ChildItem $dest -Recurse -File | Measure-Object Length -Sum).Sum / 1MB)
Write-Host "Folder ready: $dest ($size MB)" -ForegroundColor Green
if (-not $NoZip) {
  $zipFile = Join-Path $Out "$name.zip"
  Remove-Item $zipFile -ErrorAction SilentlyContinue
  Compress-Archive -Path $dest -DestinationPath $zipFile -CompressionLevel Optimal
  Write-Host "Zip ready: $zipFile ($([math]::Round((Get-Item $zipFile).Length / 1MB)) MB)" -ForegroundColor Green
}
