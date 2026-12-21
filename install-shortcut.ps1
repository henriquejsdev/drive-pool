# language: PowerShell, file: install-shortcut.ps1
# *Cria o atalho "drive-pool" na área de trabalho apontando para o launcher, com ícone próprio.
#  Rode uma vez: powershell -ExecutionPolicy Bypass -File install-shortcut.ps1*
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$desktop = [Environment]::GetFolderPath("Desktop")
$ws = New-Object -ComObject WScript.Shell
$lnkPath = Join-Path $desktop "drive-pool.lnk"
$lnk = $ws.CreateShortcut($lnkPath)
$lnk.TargetPath = "powershell.exe"
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$root\drive-pool.ps1`""
$lnk.WorkingDirectory = $root
$ico = Join-Path $root "assets\drive-pool.ico"
if (Test-Path $ico) { $lnk.IconLocation = $ico }
$lnk.Description = "drive-pool - seu Drive unificado"
$lnk.Save()
Write-Host "atalho criado: $lnkPath"
