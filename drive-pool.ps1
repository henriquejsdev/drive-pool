# language: PowerShell, file: drive-pool.ps1
# *Sobe o daemon escondido se ainda não estiver no ar e abre a UI em janela de app
#  (Edge/Chrome --app), que se comporta como um aplicativo de verdade.*
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$logDir = Join-Path $root "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

trap {
  $_ | Out-String | Add-Content (Join-Path $logDir "launcher.log")
  exit 1
}

$port = 7331
$url = "http://127.0.0.1:$port"

function Test-Daemon {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "$url/health" -TimeoutSec 2
    return $r.StatusCode -eq 200
  } catch {
    return $false
  }
}

if (-not (Test-Daemon)) {
  $log = Join-Path $logDir "daemon.log"
  Start-Process -WindowStyle Hidden -FilePath "cmd.exe" `
    -ArgumentList "/c", "npm run serve >> `"$log`" 2>&1" `
    -WorkingDirectory $root
  $deadline = (Get-Date).AddSeconds(45)
  while (-not (Test-Daemon)) {
    if ((Get-Date) -gt $deadline) { throw "o daemon não respondeu em 45s - veja $log" }
    Start-Sleep -Milliseconds 500
  }
}

$candidates = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$browser = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($browser) {
  Start-Process -FilePath $browser -ArgumentList "--app=$url", "--window-size=1280,860"
} else {
  Start-Process $url
}
