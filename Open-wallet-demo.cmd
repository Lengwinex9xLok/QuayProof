@echo off
setlocal
cd /d "%~dp0"
set "QUAY_PORT=8766"
powershell.exe -NoProfile -Command "$url='http://127.0.0.1:8766'; $root=(Get-Location).Path; function Ready { try { $s=Invoke-RestMethod ($url+'/status') -TimeoutSec 3; return $s.contract -eq '0x578bf404a1f1d7ba2993456d71387358cf6c500a' } catch { return $false } }; if (!(Ready)) { $logDir=Join-Path $root 'tmp'; [System.IO.Directory]::CreateDirectory($logDir) | Out-Null; Start-Process -FilePath (Get-Command node.exe).Source -ArgumentList 'scripts/run-three-cases.mjs' -WorkingDirectory $root -WindowStyle Hidden -RedirectStandardError (Join-Path $logDir 'wallet-host-error.log') -RedirectStandardOutput (Join-Path $logDir 'wallet-host.log') }; for ($i=0; $i -lt 25; $i++) { if (Ready) { Start-Process ('microsoft-edge:'+$url); exit 0 }; Start-Sleep -Seconds 1 }; Write-Host 'Open tmp\wallet-host-error.log for the startup error.'; exit 1"
if errorlevel 1 pause
