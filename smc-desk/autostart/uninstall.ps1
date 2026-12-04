# Removes auto-start and stops everything. Run as Administrator.
& "$PSScriptRoot\stop.ps1"
foreach ($name in "smc-bridge", "smc-server") {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $name -Confirm:$false }
}
Remove-Item "$([Environment]::GetFolderPath('Startup'))\smc-mt5.lnk" -ErrorAction SilentlyContinue
Write-Host "Auto-start removed. Sleep settings are unchanged; set them in Windows Settings if needed."
