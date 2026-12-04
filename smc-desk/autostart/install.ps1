# Registers auto-start for the SMC bridge and server, and MT5 if found. Run as Administrator.
$ErrorActionPreference = "Stop"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole("Administrator")
if (-not $isAdmin) { Write-Host "Run this in an Administrator PowerShell." -ForegroundColor Red; exit 1 }

foreach ($cmd in "python", "npm") {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Write-Host "$cmd not found in PATH." -ForegroundColor Red; exit 1 }
}

& "$PSScriptRoot\stop.ps1"

$user = "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit 0 -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive

foreach ($name in "bridge", "server") {
  $action = New-ScheduledTaskAction -Execute "$PSScriptRoot\run-$name.bat"
  Register-ScheduledTask -TaskName "smc-$name" -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName "smc-$name"
  Write-Host "smc-$name installed and started."
}

# MT5: use the running terminal, else the default install folder.
$mt5 = (Get-Process terminal64 -ErrorAction SilentlyContinue | Select-Object -First 1).Path
if (-not $mt5) {
  $mt5 = Get-ChildItem "$env:ProgramFiles\*\terminal64.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
}
if ($mt5) {
  $link = (New-Object -ComObject WScript.Shell).CreateShortcut("$([Environment]::GetFolderPath('Startup'))\smc-mt5.lnk")
  $link.TargetPath = $mt5
  $link.WorkingDirectory = Split-Path $mt5
  $link.Save()
  Write-Host "MT5 added to startup: $mt5"
} else {
  Write-Host "MT5 not found. Open MT5 and run this script again." -ForegroundColor Yellow
}

# Never sleep while plugged in.
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0
Write-Host "Sleep disabled on AC power. Done."
