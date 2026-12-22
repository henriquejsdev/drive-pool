# language: PowerShell, file: drive-pool.ps1
# *Abre a janela imediatamente: se o daemon ainda não está no ar, ela mostra splash.html
#  (nome, ícone e barra), que consulta /health e se substitui pela UI quando o servidor
#  responde. Se já está no ar, abre a UI direto, em janela de app (Edge/Chrome --app).*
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
$splash = Join-Path $root "splash.html"

function Test-Daemon {
  try {
    $r = Invoke-WebRequest -UseBasicParsing -Uri "$url/health" -TimeoutSec 2
    return $r.StatusCode -eq 200
  } catch {
    return $false
  }
}

$daemonUp = Test-Daemon
if (-not $daemonUp) {
  $log = Join-Path $logDir "daemon.log"
  Start-Process -WindowStyle Hidden -FilePath "cmd.exe" `
    -ArgumentList "/c", "npm run serve >> `"$log`" 2>&1" `
    -WorkingDirectory $root
}

$candidates = @(
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe"
)
$browser = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1

# the splash is a local file, so it opens even with the daemon still booting
$target = if ($daemonUp) { $url } else { "file:///" + ($splash -replace '\\', '/') }
if ($browser) {
  Start-Process -FilePath $browser -ArgumentList "--app=$target", "--window-size=1280,860"
} else {
  Start-Process $target
}
