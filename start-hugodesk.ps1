<#
  Starts HugoDesk (Windows) and opens it in its own app window ("HugoDesk | Your local CMS", with the HugoDesk icon).

  Run it from PowerShell:
    .\start-hugodesk.ps1                                   the website from last time (or hugodesk.json); none yet: HugoDesk lets you choose
    .\start-hugodesk.ps1 -Site "C:\path\to\my-hugo-site"   this site, this time
    .\start-hugodesk.ps1 -Site ..\my-site -Remember        this site, and save it in hugodesk.json for next time
    .\start-hugodesk.ps1 -Browser                          in a normal browser tab instead of an app window
    .\start-hugodesk.ps1 -EdgeWindow                       in an Edge/Chrome app window instead of the WebView2 window
  or right-click this file > "Run with PowerShell".

  The app window is a desktop window with Microsoft Edge WebView2 inside (hugodesk-window.ps1): no browser, tabs or
  address bar. The first start downloads the WebView2 SDK DLLs (about 10 MB, Microsoft's NuGet package) into
  %LOCALAPPDATA%\HugoDesk\webview2-sdk. If WebView2 can't be used, an Edge/Chrome window in app mode opens instead.
  Closing the app window stops HugoDesk (and its Hugo preview). Ctrl+C in this console window does the same.

  Without a website (first start), HugoDesk opens with a welcome screen to choose the website folder in File Explorer.
  If HugoDesk is already running, it only opens its window.
  Ports: "port" / "hugoPort" in hugodesk.json, or $env:CMS_PORT / $env:HUGO_PORT, else 4321 / 1313. When another
  program uses one of them, the next free port is used (4322, 1314…).
#>
param(
  # Folder of the Hugo website to edit (absolute, or relative to the current folder)
  [string]$Site,
  # Save -Site in hugodesk.json, so the next start uses it without asking
  [switch]$Remember,
  # Open HugoDesk in a normal browser tab instead of an app window
  [switch]$Browser,
  # Use an Edge/Chrome app window instead of the WebView2 window
  [switch]$EdgeWindow
)
$ErrorActionPreference = 'Stop'
$startDir = (Get-Location).Path
Set-Location -LiteralPath $PSScriptRoot
$Host.UI.RawUI.WindowTitle = 'HugoDesk | Your local CMS (server)'
$settingsFile = Join-Path $PSScriptRoot 'hugodesk.json'

# Settings (optional): hugodesk.json, or the older site.json
$settings = $null; $settingsName = $null
foreach ($name in 'hugodesk.json', 'site.json') {
  $file = Join-Path $PSScriptRoot $name
  if (Test-Path -LiteralPath $file) {
    try { $settings = Get-Content -LiteralPath $file -Raw | ConvertFrom-Json; $settingsName = $name } catch { Write-Host "  Could not read ${name}: $($_.Exception.Message)" -ForegroundColor Yellow }
    break
  }
}

# ---------------------------------------------------------------- ports
# HugoDesk uses 4321 and its Hugo preview 1313 (or "port" / "hugoPort" in hugodesk.json). When another program
# already uses one, the next free port is used instead. If HugoDesk itself already runs on one, it is opened.
$preferred     = if ($env:CMS_PORT)  { [int]$env:CMS_PORT }  elseif ($settings -and $settings.port)     { [int]$settings.port }     else { 4321 }
$hugoPreferred = if ($env:HUGO_PORT) { [int]$env:HUGO_PORT } elseif ($settings -and $settings.hugoPort) { [int]$settings.hugoPort } else { 1313 }

function Test-PortFree([int]$p) {
  # Same check as the server: can 127.0.0.1:<port> be opened?
  try { $l = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $p); $l.Start(); $l.Stop(); return $true } catch { return $false }
}
function Test-ThisApp([int]$p) {
  # Is it HugoDesk (and not some other program) that answers on that port? (127.0.0.1: "localhost" may try IPv6 first and time out)
  try { return (Invoke-WebRequest -Uri "http://127.0.0.1:$p/" -UseBasicParsing -TimeoutSec 2).Content -match '<meta name="hugodesk-app" content="hugodesk">' } catch { return $false }
}
function Get-FreePort([int]$from) {
  for ($p = $from; $p -lt $from + 50; $p++) { if (Test-PortFree $p) { return $p } }
  throw "No free port found between $from and $($from + 49)."
}

# ---------------------------------------------------------------- app window: WebView2
# A desktop window with WebView2 inside (hugodesk-window.ps1). It needs the WebView2 SDK's DLLs: downloaded once from
# Microsoft's NuGet package (pinned version, checked against its SHA-256) into %LOCALAPPDATA%\HugoDesk\webview2-sdk.
# The WebView2 Runtime itself is part of Windows 11 and up-to-date Windows 10.
$webView2Version = '1.0.4370.26'
$webView2Sha256  = '1C0DACAC84B70109B3FD42F90C53A0BA942ABC3A87590D7A4E0CCD86E4A06CF4'
$webView2Lib     = Join-Path $env:LOCALAPPDATA "HugoDesk\webview2-sdk\$webView2Version"
$webView2Error   = Join-Path $env:LOCALAPPDATA 'HugoDesk\webview2-error.txt'
function Get-WebView2Lib {
  if (Test-Path -LiteralPath (Join-Path $webView2Lib 'ok')) { return $webView2Lib }
  $tmp = Join-Path $env:TEMP "hugodesk-webview2-$PID.zip"
  try {
    Write-Host '  First start in its own window: downloading Microsoft WebView2 (about 10 MB, only once)...' -ForegroundColor Cyan
    $ProgressPreference = 'SilentlyContinue'   # the progress bar makes Invoke-WebRequest very slow in PowerShell 5.1
    Invoke-WebRequest -UseBasicParsing -OutFile $tmp -Uri "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$webView2Version/microsoft.web.webview2.$webView2Version.nupkg"
    if ((Get-FileHash -LiteralPath $tmp -Algorithm SHA256).Hash -ne $webView2Sha256) { throw 'the downloaded file is not the expected one' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [System.IO.Compression.ZipFile]::OpenRead($tmp)
    try {
      foreach ($entry in $zip.Entries) {
        $dest = if ($entry.FullName -match '^lib/net462/(Microsoft\.Web\.WebView2\.(Core|WinForms)\.dll)$') { Join-Path $webView2Lib $Matches[1] }
                elseif ($entry.FullName -match '^runtimes/win-(x64|x86|arm64)/native/WebView2Loader\.dll$') { Join-Path $webView2Lib "$($Matches[1])\WebView2Loader.dll" }
        if (-not $dest) { continue }
        New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $dest, $true)
      }
    } finally { $zip.Dispose() }
    Set-Content -LiteralPath (Join-Path $webView2Lib 'ok') -Value $webView2Version
    return $webView2Lib
  } catch {
    Write-Host "  Could not set up WebView2 ($($_.Exception.Message)): using an Edge/Chrome app window instead." -ForegroundColor Yellow
    return $null
  } finally {
    Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue
  }
}
function Write-WebView2Failure($p) {
  $why = if (Test-Path -LiteralPath $webView2Error) { (Get-Content -LiteralPath $webView2Error -Raw).Trim() } else { "exit code $($p.ExitCode)" }
  Write-Host "  The WebView2 window could not open ($why): using an Edge/Chrome app window instead." -ForegroundColor Yellow
}
function Open-WebView2Window([string]$u) {
  # Returns the window's process, or $null when WebView2 can't be used here
  $lib = Get-WebView2Lib
  if (-not $lib) { return $null }
  # Always Windows PowerShell 5.1 (also when this script runs in PowerShell 7): it loads the SDK's .NET Framework DLLs
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $p = Start-Process -FilePath $ps -PassThru -WindowStyle Hidden -ArgumentList @(
    '-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
    '-File', "`"$PSScriptRoot\hugodesk-window.ps1`"", '-Url', $u, '-Lib', "`"$lib`"", '-Icon', "`"$PSScriptRoot\public\img\hugodesk-app-icon.png`"")
  $null = $p.Handle   # to read its exit code later
  # Wait until the window shows (up to 15 s), or until it gives up (exit code 3: no WebView2 here)
  for ($i = 0; $i -lt 60 -and -not $p.HasExited; $i++) {
    $p.Refresh()
    if ($p.MainWindowHandle -ne [IntPtr]::Zero) { return $p }
    Start-Sleep -Milliseconds 250
  }
  if (-not $p.HasExited) { return $p }
  Write-WebView2Failure $p
  return $null
}

# ---------------------------------------------------------------- app window: Edge/Chrome (when WebView2 can't be used)
# Its own Edge/Chrome profile: the window is a separate process (so we notice when it closes), and its size
# and HugoDesk's own settings (light/dark, autosave…) are remembered between starts.
$windowProfile = Join-Path $env:LOCALAPPDATA 'HugoDesk\app-window'
function Find-AppBrowser {
  @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") |
    Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
}
function Open-BrowserAppWindow([string]$u) {
  # Returns @{ Kind = 'app' }, or $null when it was opened as a normal browser tab (no Edge or Chrome found)
  $exe = Find-AppBrowser
  if (-not $exe) { Start-Process $u; return $null }
  New-Item -ItemType Directory -Force -Path $windowProfile | Out-Null
  $null = Start-Process -FilePath $exe -PassThru -ArgumentList @(
    "--app=$u", "--user-data-dir=`"$windowProfile`"", '--window-size=1440,920', '--no-first-run', '--no-default-browser-check')
  return [pscustomobject]@{ Kind = 'app'; Process = $null }
}
function Open-HugoDeskWindow([string]$u) {
  # Returns @{ Kind = 'webview2' | 'app'; Process }, or $null when it was opened as a normal browser tab
  if ($Browser) { Start-Process $u; return $null }
  if (-not $EdgeWindow) {
    $p = Open-WebView2Window $u
    if ($p) { return [pscustomobject]@{ Kind = 'webview2'; Process = $p } }
  }
  return Open-BrowserAppWindow $u
}
function Test-HugoDeskWindowOpen {
  # Edge's first process hands the window to another one and exits, so look for any browser process using
  # the window's own profile folder
  [bool](Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($windowProfile) } | Select-Object -First 1)
}
function Stop-Server($proc) {
  # The whole tree: node and the Hugo preview it may have started
  if ($proc -and -not $proc.HasExited) { & taskkill.exe /PID $proc.Id /T /F 2>&1 | Out-Null }
}

# ---------------------------------------------------------------- finding the website
# Hugo's config file names, in the site folder or in config/_default/ (the same list HugoDesk uses)
$configNames = 'hugo.toml', 'hugo.yaml', 'hugo.yml', 'hugo.json', 'config.toml', 'config.yaml', 'config.yml', 'config.json'
function Test-HugoSite([string]$dir) {
  if (-not $dir -or -not (Test-Path -LiteralPath $dir -PathType Container)) { return $false }
  foreach ($base in $dir, (Join-Path $dir 'config\_default')) {
    foreach ($n in $configNames) { if (Test-Path -LiteralPath (Join-Path $base $n)) { return $true } }
  }
  return $false
}
function Resolve-Folder([string]$path, [string]$relativeTo) {
  $p = $path.Trim().Trim('"').Trim("'")          # drag & drop / "Copy as path" add quotes
  if (-not $p) { return $null }
  if (-not [System.IO.Path]::IsPathRooted($p)) { $p = Join-Path $relativeTo $p }
  try { return [System.IO.Path]::GetFullPath($p).TrimEnd('\') } catch { return $null }
}
function Save-SitePath([string]$dir) {
  $obj = [ordered]@{}
  if (Test-Path -LiteralPath $settingsFile) {
    try { (Get-Content -LiteralPath $settingsFile -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $obj[$_.Name] = $_.Value } } catch { }
  }
  $obj['site'] = $dir
  # UTF-8 without BOM: Windows PowerShell 5.1 would add one, and Node's JSON.parse refuses it
  [System.IO.File]::WriteAllText($settingsFile, ($obj | ConvertTo-Json -Depth 10) + "`n", (New-Object System.Text.UTF8Encoding($false)))
  Write-Host "  Saved in hugodesk.json: the next start opens this site automatically." -ForegroundColor Green
}

# The website: only -Site is handled here. Everything else (hugodesk.json, the website opened last time, the folder
# above HugoDesk) is worked out by HugoDesk itself; when it finds none, it opens with a welcome screen where you
# choose the website folder in File Explorer.
if ($Site) {
  $siteDir = Resolve-Folder $Site $startDir
  if (Test-HugoSite $siteDir) {
    $env:HUGO_SITE = $siteDir    # server.js uses HUGO_SITE first
    Write-Host "  Website: $siteDir"
    if ($Remember) { Save-SitePath $siteDir }
  } else {
    Write-Host "  '$Site' is not a Hugo website (no hugo.toml, hugo.yaml, config.toml… in it): choose one in HugoDesk." -ForegroundColor Yellow
  }
}

# ---------------------------------------------------------------- Node.js, Hugo, packages
# Node.js 20 or newer is the one thing HugoDesk can't run without. Missing or too old: offer to install the LTS
# version with winget (part of Windows 10 and 11), then pick up the new PATH so this start can go on.
function Get-NodeMajor {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return 0 }
  try { return [int](((node --version) -replace '^v', '') -split '\.')[0] } catch { return 0 }
}
if ((Get-NodeMajor) -lt 20) {
  $what = if (Get-Command node -ErrorAction SilentlyContinue) { "HugoDesk needs Node.js 20 or newer; this PC has $(node --version)." } else { 'HugoDesk needs Node.js, and it was not found on this PC.' }
  Write-Host $what -ForegroundColor Yellow
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    $answer = Read-Host 'Install Node.js (LTS) now? Windows may ask for permission. [Y/n]'
    if ($answer -notmatch '^(n|no)$') {
      winget install --id OpenJS.NodeJS.LTS --exact --accept-source-agreements --accept-package-agreements
      $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    }
  }
  if ((Get-NodeMajor) -lt 20) {
    Write-Host 'Install Node.js (the LTS version) from https://nodejs.org/, then start HugoDesk again.' -ForegroundColor Red
    Read-Host 'Press Enter to close'
    exit 1
  }
  Write-Host "Node.js $(node --version) is ready." -ForegroundColor Green
}
$node = Get-Command node
if (-not (Get-Command hugo -ErrorAction SilentlyContinue)) {
  Write-Host '  Hugo was not found: editing works, but the preview, build and add-ons need Hugo on your PATH.' -ForegroundColor Yellow
}

# Already running (on the usual port, or one it moved to earlier): just open it (it keeps the site it was started with)
foreach ($p in $preferred..($preferred + 20)) {
  if (-not (Test-PortFree $p) -and (Test-ThisApp $p)) {
    Write-Host "HugoDesk is already running: opening http://localhost:$p/  (to switch websites, close its window first)"
    Open-HugoDeskWindow "http://localhost:$p/" | Out-Null
    exit 0
  }
}

# A free port for HugoDesk and one for its Hugo preview
$port = Get-FreePort $preferred
if ($port -ne $preferred) { Write-Host "  Port $preferred is used by another program: HugoDesk uses port $port instead." -ForegroundColor Yellow }
$env:CMS_PORT = $port
$hugoPort = Get-FreePort $hugoPreferred
if ($hugoPort -ne $hugoPreferred) { Write-Host "  Port $hugoPreferred is in use: the Hugo preview uses port $hugoPort instead." -ForegroundColor Yellow }
$env:HUGO_PORT = $hugoPort
$url = "http://localhost:$port/"

if (-not (Test-Path -LiteralPath (Join-Path $PSScriptRoot 'node_modules'))) {
  Write-Host 'Installing HugoDesk dependencies...' -ForegroundColor Cyan
  npm install --no-fund --no-audit
  if ($LASTEXITCODE -ne 0) { Write-Host 'npm install failed.' -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
}

# ---------------------------------------------------------------- start
Write-Host "Starting HugoDesk on $url" -ForegroundColor Green
# The server runs in this console window (its messages stay visible here)
$window = $null
$server = Start-Process -FilePath $node.Source -ArgumentList 'server.js' -NoNewWindow -PassThru
$null = $server.Handle   # without this, PowerShell can't read the exit code later
try {
  # Wait until it answers (checked on 127.0.0.1: "localhost" may try IPv6 first, where the server doesn't listen)
  $ready = $false
  for ($i = 0; $i -lt 120 -and -not $server.HasExited; $i++) {
    try { Invoke-WebRequest -Uri "http://127.0.0.1:$port/" -UseBasicParsing -TimeoutSec 2 | Out-Null; $ready = $true; break } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $ready) {
    if ($server.HasExited) { Read-Host "HugoDesk stopped with an error (exit code $($server.ExitCode)). Press Enter to close"; exit 1 }
    Write-Host '  HugoDesk takes long to start; opening it anyway.' -ForegroundColor Yellow
  }

  $window = Open-HugoDeskWindow $url
  if ($window -and $window.Kind -eq 'webview2') {
    Write-Host 'HugoDesk is open in its own window. Close that window (or press Ctrl+C here) to stop HugoDesk.' -ForegroundColor Green
    while (-not $server.HasExited -and -not $window.Process.HasExited) { Start-Sleep -Milliseconds 500 }
    if (-not $server.HasExited -and $window.Process.ExitCode -eq 3) {
      # WebView2 failed after the window appeared: carry on in an Edge/Chrome app window
      Write-WebView2Failure $window.Process
      $window = Open-BrowserAppWindow $url
    } elseif (-not $server.HasExited) {
      Write-Host 'The HugoDesk window was closed: stopping HugoDesk.'
    }
  }
  if ($window -and $window.Kind -eq 'app') {
    # Wait for the window to appear (up to 15 s), then until it is closed
    for ($i = 0; $i -lt 30 -and -not (Test-HugoDeskWindowOpen); $i++) { Start-Sleep -Milliseconds 500 }
    if (Test-HugoDeskWindowOpen) {
      Write-Host 'HugoDesk is open in its own window. Close that window (or press Ctrl+C here) to stop HugoDesk.' -ForegroundColor Green
      while (-not $server.HasExited -and (Test-HugoDeskWindowOpen)) { Start-Sleep -Seconds 1 }
      if (-not $server.HasExited) { Write-Host 'The HugoDesk window was closed: stopping HugoDesk.' }
    } else {
      Write-Host 'Could not follow the HugoDesk window. Press Ctrl+C here to stop HugoDesk.' -ForegroundColor Yellow
      $server.WaitForExit()
    }
  } elseif (-not $window) {
    Write-Host "Opened in your browser. Press Ctrl+C here to stop HugoDesk." -ForegroundColor Green
    $server.WaitForExit()
  }
  if ($server.HasExited -and $server.ExitCode -ne 0) { Read-Host "HugoDesk stopped with an error (exit code $($server.ExitCode)). Press Enter to close" }
} finally {
  Stop-Server $server
  # Ctrl+C: close the WebView2 window too
  if ($window -and $window.Kind -eq 'webview2' -and -not $window.Process.HasExited) { $window.Process.Kill() }
}
