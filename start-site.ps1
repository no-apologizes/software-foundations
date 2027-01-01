# Starts the site and the Cloudflare tunnel, each only if it is not running yet.
# Windows runs this at sign-in once "start-site.ps1 -Install" has been used;
# "-Uninstall" undoes that.
param([switch]$Install, [switch]$Uninstall)

$ErrorActionPreference = 'Stop'
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Startup')) 'Software Foundations site.lnk'

if ($Uninstall) {
  if (Test-Path $shortcutPath) { Remove-Item $shortcutPath }
  return
}

if ($Install) {
  $shortcut = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcutPath)
  # conhost's headless mode keeps a console window from flashing up.
  $shortcut.TargetPath = "$env:SystemRoot\System32\conhost.exe"
  $shortcut.Arguments = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
  $shortcut.WorkingDirectory = $PSScriptRoot
  $shortcut.Save()
  return
}

function Start-Hidden($program, $arguments, $log) {
  Start-Process $program -ArgumentList $arguments -WorkingDirectory $PSScriptRoot -WindowStyle Hidden `
    -RedirectStandardOutput "$PSScriptRoot\$log.log" -RedirectStandardError "$PSScriptRoot\$log.err"
}

function Test-Site {
  $client = New-Object Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', 3000); $true } catch { $false } finally { $client.Dispose() }
}

if (-not (Test-Site)) {
  Start-Hidden 'node.exe' '--env-file-if-exists=.env server.mjs' 'server'
}

# Its installer does not always put it on the PATH.
$cloudflared = Get-Command cloudflared.exe, "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe" -ErrorAction SilentlyContinue |
  Select-Object -First 1 -ExpandProperty Source

# Which tunnel to run is in .cloudflared\config.yml.
if ($cloudflared -and -not (Get-Process cloudflared -ErrorAction SilentlyContinue)) {
  # Right after sign-in the network may not be up yet, and cloudflared gives up.
  foreach ($attempt in 1..60) {
    try { [void][Net.Dns]::GetHostAddresses('region1.v2.argotunnel.com'); break } catch { Start-Sleep 2 }
  }
  Start-Hidden $cloudflared 'tunnel run' 'tunnel'
}
