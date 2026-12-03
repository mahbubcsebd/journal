# Shows what is running.
function Show-Check($label, $ok) {
  if ($ok) { Write-Host "[OK]   $label" -ForegroundColor Green } else { Write-Host "[DOWN] $label" -ForegroundColor Red }
}

function Test-Url($url) {
  # Any HTTP answer (401 included) means the server is reachable; Cloudflare errors are 5xx.
  try { Invoke-WebRequest $url -UseBasicParsing -TimeoutSec 10 | Out-Null; return $true }
  catch { $code = [int]$_.Exception.Response.StatusCode; return ($code -gt 0 -and $code -lt 500) }
}

Show-Check "MT5 terminal" ([bool](Get-Process terminal64 -ErrorAction SilentlyContinue))
Show-Check "Bridge (port 8765)" ([bool](Get-NetTCPConnection -State Listen -LocalPort 8765 -ErrorAction SilentlyContinue))
Show-Check "SMC server (port 4000)" ([bool](Get-NetTCPConnection -State Listen -LocalPort 4000 -ErrorAction SilentlyContinue))
Show-Check "Cloudflare tunnel service" ((Get-Service cloudflared -ErrorAction SilentlyContinue).Status -eq "Running")
Show-Check "https://smc.mahbub.me" (Test-Url "https://smc.mahbub.me/health")
