# Stops the SMC bridge and server (including manually started ones).
foreach ($name in "smc-bridge", "smc-server") {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Stop-ScheduledTask -TaskName $name }
}

# Restart loops first, otherwise they relaunch the process we just killed.
Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" |
  Where-Object { $_.CommandLine -match 'run-(bridge|server)\.bat' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# Then whatever still listens on the server (4000) and bridge (8765) ports.
Get-NetTCPConnection -State Listen -LocalPort 4000, 8765 -ErrorAction SilentlyContinue |
  Select-Object -ExpandProperty OwningProcess -Unique |
  ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }

Write-Host "SMC bridge and server stopped."
