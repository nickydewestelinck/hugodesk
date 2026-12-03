<#
  Starts HugoDesk (Windows) and opens it in its own app window ("HugoDesk | Your local CMS", with the HugoDesk icon).

  Run it from PowerShell:
    .\start-hugodesk.ps1                                   the website from last time (or hugodesk.json); none yet: HugoDesk lets you choose
    .\start-hugodesk.ps1 -Site "C:\path\to\my-hugo-site"   this site, this time
    .\start-hugodesk.ps1 -Site ..\my-site -Remember        this site, and save it in hugodesk.json for next time
    .\start-hugodesk.ps1 -Browser                          in a normal browser tab instead of an app window
  or right-click this file > "Run with PowerShell".

  The app window is Microsoft Edge (or Google Chrome) without tabs and address bar, with its own profile.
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
  [switch]$Browser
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

# ---------------------------------------------------------------- app window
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
function Open-HugoDeskWindow([string]$u) {
  # Returns the window's process, or $null when it was opened as a normal browser tab
  $exe = if ($Browser) { $null } else { Find-AppBrowser }
  if (-not $exe) { Start-Process $u; return $null }
  New-Item -ItemType Directory -Force -Path $windowProfile | Out-Null
  return Start-Process -FilePath $exe -PassThru -ArgumentList @(
    "--app=$u", "--user-data-dir=`"$windowProfile`"", '--window-size=1440,920', '--no-first-run', '--no-default-browser-check')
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
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host 'Node.js was not found. Install version 20 or newer from https://nodejs.org/ and try again.' -ForegroundColor Red
  Read-Host 'Press Enter to close'
  exit 1
}
$major = [int](((node --version) -replace '^v', '') -split '\.')[0]
if ($major -lt 20) {
  Write-Host "HugoDesk needs Node.js 20 or newer; this PC has $(node --version). Update it from https://nodejs.org/." -ForegroundColor Red
  Read-Host 'Press Enter to close'
  exit 1
}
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
  if ($window) {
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
  } else {
    Write-Host "Opened in your browser. Press Ctrl+C here to stop HugoDesk." -ForegroundColor Green
    $server.WaitForExit()
  }
  if ($server.HasExited -and $server.ExitCode -ne 0) { Read-Host "HugoDesk stopped with an error (exit code $($server.ExitCode)). Press Enter to close" }
} finally {
  Stop-Server $server
}
