# Cleans up a start.ps1 run that was left behind (for example when the terminal was closed).
# It stops only the processes recorded in .pw-run.json, with their children, and checks the ports.
#   .\stop.ps1
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
. (Join-Path $root 'scripts\pw-common.ps1')

$state = Read-RunFile $root
if ($null -eq $state) {
    Write-Host 'Nothing recorded to stop (no .pw-run.json). If a port is still busy, use .\start.ps1 -KillStale.'
    exit 0
}

Write-Host 'Stopping the recorded PartWitness run...' -ForegroundColor Cyan
$busy = @(Stop-Recorded $root)
if ($busy.Count -eq 0) {
    Write-Host 'All stopped' -ForegroundColor Green
    exit 0
}
foreach ($port in $busy) {
    foreach ($owner in @(Get-PortOwners $port)) {
        Write-Host ("Port {0} is still held by {1} (PID {2}). It was not started by start.ps1, so it was left alone." -f $port, $owner.Name, $owner.Pid) -ForegroundColor Yellow
    }
}
exit 1
