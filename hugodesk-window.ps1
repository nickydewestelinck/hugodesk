<#
  HugoDesk's own window on Windows: a normal desktop window with Microsoft Edge WebView2 inside, showing HugoDesk.
  No browser tabs, no address bar, and no Edge or Chrome profile involved.

  Started by start-hugodesk.ps1 (you don't need to run it yourself). Runs in Windows PowerShell 5.1, which can load
  the WebView2 SDK DLLs that the start script downloads once into %LOCALAPPDATA%\HugoDesk\webview2-sdk.

  - Links to other websites (and "View on site", the Hugo preview…) open in your default browser.
  - The window's size and position, and HugoDesk's own settings (light/dark, accent colour…), are kept in
    %LOCALAPPDATA%\HugoDesk (window.json and webview2-data\).

  Exit codes: 0 = the window was closed; 3 = WebView2 can't be used on this PC (the start script then opens an
  Edge/Chrome app window instead). The reason is written to %LOCALAPPDATA%\HugoDesk\webview2-error.txt.
#>
param(
  # HugoDesk's address, e.g. http://localhost:4321/
  [Parameter(Mandatory)][string]$Url,
  # Folder with Microsoft.Web.WebView2.Core.dll, Microsoft.Web.WebView2.WinForms.dll and <arch>\WebView2Loader.dll
  [Parameter(Mandatory)][string]$Lib,
  # The window's icon (a PNG)
  [string]$Icon
)
$ErrorActionPreference = 'Stop'
$dataDir    = Join-Path $env:LOCALAPPDATA 'HugoDesk'
$errorFile  = Join-Path $dataDir 'webview2-error.txt'
$boundsFile = Join-Path $dataDir 'window.json'
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
Remove-Item -LiteralPath $errorFile -ErrorAction SilentlyContinue

function Exit-NoWebView2([string]$why) {
  Set-Content -LiteralPath $errorFile -Value $why -Encoding UTF8
  [Environment]::Exit(3)
}

# ---------------------------------------------------------------- loading WebView2
try {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  Add-Type -LiteralPath (Join-Path $Lib 'Microsoft.Web.WebView2.Core.dll')
  Add-Type -LiteralPath (Join-Path $Lib 'Microsoft.Web.WebView2.WinForms.dll')
  $arch = switch ($env:PROCESSOR_ARCHITECTURE) { 'ARM64' { 'arm64' } 'x86' { 'x86' } default { 'x64' } }
  [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::SetLoaderDllFolderPath((Join-Path $Lib $arch))
  # Throws (or returns nothing) when the WebView2 Runtime is not installed (it is on Windows 11 and up-to-date Windows 10)
  if (-not [Microsoft.Web.WebView2.Core.CoreWebView2Environment]::GetAvailableBrowserVersionString()) { throw 'The WebView2 Runtime is not installed.' }
} catch {
  Exit-NoWebView2 $_.Exception.Message
}

# Sharp text on high-DPI screens, and a taskbar button of its own (not grouped with other PowerShell windows)
try {
  Add-Type -Namespace HugoDesk -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
'@
  [void][HugoDesk.Native]::SetProcessDPIAware()
  [void][HugoDesk.Native]::SetCurrentProcessExplicitAppUserModelID('HugoDesk.LocalCMS')
} catch { }

[System.Windows.Forms.Application]::EnableVisualStyles()

# ---------------------------------------------------------------- the window
$form = New-Object System.Windows.Forms.Form
$form.Text = 'HugoDesk | Your local CMS'
$form.BackColor = [System.Drawing.Color]::White
if ($Icon -and (Test-Path -LiteralPath $Icon)) {
  try {
    $png = [System.Drawing.Bitmap]::FromFile($Icon)
    $form.Icon = [System.Drawing.Icon]::FromHandle((New-Object System.Drawing.Bitmap($png, 64, 64)).GetHicon())
  } catch { }
}

# Size and place: as last time (when that spot is still on a screen), else 1440 × 920 (scaled for the screen's DPI)
$work = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
$g = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero); $scale = $g.DpiX / 96; $g.Dispose()
$w = [Math]::Min([int](1440 * $scale), [int]($work.Width * 0.95))
$h = [Math]::Min([int](920 * $scale), [int]($work.Height * 0.95))
$form.StartPosition = 'Manual'
$form.Bounds = New-Object System.Drawing.Rectangle(($work.X + ($work.Width - $w) / 2), ($work.Y + ($work.Height - $h) / 2), $w, $h)
$form.MinimumSize = New-Object System.Drawing.Size([int](640 * $scale), [int](480 * $scale))
try {
  $saved = Get-Content -LiteralPath $boundsFile -Raw | ConvertFrom-Json
  $rect = New-Object System.Drawing.Rectangle([int]$saved.x, [int]$saved.y, [int]$saved.width, [int]$saved.height)
  if ([System.Windows.Forms.Screen]::AllScreens | Where-Object { $_.WorkingArea.IntersectsWith($rect) }) {
    $form.Bounds = $rect
    if ($saved.maximized) { $form.WindowState = 'Maximized' }
  }
} catch { }
$form.add_FormClosing({
  $b = if ($form.WindowState -eq 'Normal') { $form.Bounds } else { $form.RestoreBounds }
  try {
    [ordered]@{ x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; maximized = ($form.WindowState -eq 'Maximized') } |
      ConvertTo-Json | Set-Content -LiteralPath $boundsFile -Encoding UTF8
  } catch { }
})

# ---------------------------------------------------------------- WebView2 inside it
$appUri = [Uri]$Url
$script:exitCode = 0
$view = New-Object Microsoft.Web.WebView2.WinForms.WebView2
$view.Dock = 'Fill'
$props = New-Object Microsoft.Web.WebView2.WinForms.CoreWebView2CreationProperties
$props.UserDataFolder = Join-Path $dataDir 'webview2-data'   # HugoDesk's own settings (light/dark, autosave…) live here
$view.CreationProperties = $props
$form.Controls.Add($view)

# HugoDesk itself stays in the window; everything else (other websites, the Hugo preview) opens in the default browser
function Test-HugoDeskAddress([Uri]$u) {
  $u.Scheme -in 'http', 'https' -and $u.Port -eq $appUri.Port -and $u.Host -in 'localhost', '127.0.0.1'
}
function Open-Outside([string]$address) {
  try {
    $u = [Uri]$address
    if ($u.Scheme -in 'http', 'https', 'mailto') { Start-Process $u.AbsoluteUri }
  } catch { }
}

$view.add_CoreWebView2InitializationCompleted({
  param($s, $e)
  if (-not $e.IsSuccess) {
    Set-Content -LiteralPath $errorFile -Value $e.InitializationException.Message -Encoding UTF8
    $script:exitCode = 3; $form.Close(); return
  }
  $core = $view.CoreWebView2
  $core.Settings.IsStatusBarEnabled = $false
  $core.add_DocumentTitleChanged({ $form.Text = $view.CoreWebView2.DocumentTitle })
  # target="_blank" links and window.open(): never a second WebView2 window
  $core.add_NewWindowRequested({
    param($s, $e)
    $e.Handled = $true
    Open-Outside $e.Uri
  })
  # A plain link to another website: open it outside, keep HugoDesk here
  $core.add_NavigationStarting({
    param($s, $e)
    $u = $null
    if (-not [Uri]::TryCreate($e.Uri, 'Absolute', [ref]$u)) { return }
    if ($u.Scheme -in 'about', 'data', 'blob' -or (Test-HugoDeskAddress $u)) { return }
    $e.Cancel = $true
    Open-Outside $e.Uri
  })
})
$form.add_Shown({ $view.Source = $appUri })

[System.Windows.Forms.Application]::Run($form)
$view.Dispose()
exit $script:exitCode
