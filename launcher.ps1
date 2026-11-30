# Sawarni launcher for Windows.
# Starts the local server (if not already running), waits until it answers, then opens the
# app in its own desktop window (Edge/Chrome "app mode": no tabs, no address bar) instead of
# a normal browser tab. Closing the window stops the server it started.
#   launcher.ps1 [-Port 5000] [-DiagramsDir <folder>]   open Sawarni (drawings in <folder>, default: diagrams\ here)
#   launcher.ps1 -CreateShortcut [-ShortcutDir <dir>] [-DiagramsDir <folder>]
#                                                       put a "Sawarni" shortcut on the Desktop
# Tip: -DiagramsDir "$HOME\Documents\Sawarni" uses the same folder as Sawarni in Claude Desktop / Claude Code.
param(
  [int]$Port = 5000,
  [string]$DiagramsDir = $env:SAWARNI_DIAGRAMS_DIR,
  [switch]$CreateShortcut,
  [string]$ShortcutDir = [Environment]::GetFolderPath("Desktop")
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

if ($CreateShortcut) {
  $lnk = Join-Path $ShortcutDir "Sawarni.lnk"
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($lnk)
  $s.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
  $s.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Root\launcher.ps1`""
  if ($DiagramsDir) { $s.Arguments += " -DiagramsDir `"$DiagramsDir`"" }
  $s.WorkingDirectory = $Root
  $s.WindowStyle = 7  # minimized, so no console flashes up
  $icon = Join-Path $Root "sawarni.ico"
  $edge = "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe"
  if (Test-Path $icon) { $s.IconLocation = "$icon,0" }
  elseif (Test-Path $edge) { $s.IconLocation = "$edge,0" }
  $s.Description = "Sawarni"
  $s.Save()
  Write-Host "Created shortcut: $lnk"
  exit 0
}
$Url = "http://localhost:$Port/"
$LogFile = Join-Path $Root "server.log"

function Show-Error([string]$msg) {
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show($msg, "Sawarni", "OK", "Error") | Out-Null
}

function Test-Sawarni {
  try {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/api/status" -TimeoutSec 1
    return [bool]$r.ok
  } catch { return $false }
}

# 1. Server: reuse a running Sawarni, otherwise start one (hidden, logs to server.log).
$server = $null
if (-not (Test-Sawarni)) {
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { Show-Error "Node.js was not found. Install it from https://nodejs.org and try again."; exit 1 }
  if ($DiagramsDir) { $env:DIAGRAMS_DIR = $DiagramsDir }  # inherited by the server
  $server = Start-Process -FilePath $node.Source -ArgumentList "`"$Root\server.js`"", $Port `
    -WorkingDirectory $Root -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $LogFile -RedirectStandardError "$LogFile.err"
  $deadline = (Get-Date).AddSeconds(15)
  while (-not (Test-Sawarni)) {
    if ($server.HasExited -or (Get-Date) -gt $deadline) {
      $err = ""
      try { $err = (Get-Content "$LogFile.err" -Raw) } catch {}
      if (-not $server.HasExited) { Stop-Process -Id $server.Id -Force }
      Show-Error "The Sawarni server did not start on port $Port.`n`n$err"
      exit 1
    }
    Start-Sleep -Milliseconds 200
  }
}

# 2. Window: Edge or Chrome in app mode with a dedicated profile, so it is a separate
#    window/process (not a tab in your normal browser) and we can wait for it to close.
$browsers = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$browser = $browsers | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
$profileDir = Join-Path $env:LOCALAPPDATA "Sawarni\window-profile"

if ($browser) {
  # Drop the window's HTTP cache when no Sawarni window is open, so app updates always show.
  $running = Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profileDir) }
  if (-not $running) {
    foreach ($c in "Cache", "Code Cache") {
      $d = Join-Path $profileDir "Default\$c"
      if (Test-Path $d) { try { Remove-Item $d -Recurse -Force } catch {} }
    }
  }
  $winArgs = @(
    "--app=$Url",
    "--user-data-dir=`"$profileDir`"",
    "--no-first-run",
    "--no-default-browser-check",
    # Keep this window private: no automatic browser sign-in, sync or sign-in prompts.
    "--disable-sync",
    "--disable-features=msImplicitSignin,msEdgeSyncConsent,msSigninPromo",
    "--window-size=1400,900"
  )
  $win = Start-Process -FilePath $browser -ArgumentList $winArgs -PassThru
  $win.WaitForExit()
  # The first process can hand off to a child; wait until no window uses our profile anymore.
  do {
    Start-Sleep -Seconds 1
    $alive = Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe'" |
      Where-Object { $_.CommandLine -and $_.CommandLine.Contains($profileDir) }
  } while ($alive)
} else {
  # No Chromium browser found: fall back to the default browser and keep the server running.
  Start-Process $Url
  if ($server) { $server.WaitForExit() }
}

# 3. Window closed: stop the server we started (leave one started by someone else alone).
if ($server -and -not $server.HasExited) { Stop-Process -Id $server.Id -Force }
