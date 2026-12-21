@echo off
powershell -NoProfile -ExecutionPolicy Bypass -Command "$c = Get-NetTCPConnection -LocalPort 7331 -State Listen -ErrorAction SilentlyContinue; if ($c) { Stop-Process -Id ($c | Select-Object -First 1).OwningProcess -Force; Write-Host 'daemon parado' } else { Write-Host 'daemon nao esta rodando' }"
