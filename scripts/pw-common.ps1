# Shared helpers for start.ps1 and stop.ps1. Dot-sourced, never run on its own.
# Works on Windows PowerShell 5.1 and PowerShell 7.

$script:RunFileName = '.pw-run.json'

function Write-Step($index, $total, $text) {
    Write-Host ("[{0}/{1}] {2}" -f $index, $total, $text) -ForegroundColor Cyan
}

function Write-Note($text) { Write-Host ("      " + $text) }

# Ports the emulators need, read from firebase.json. The Emulator Hub and logging ports are
# not in that file unless configured, so their firebase-tools defaults are checked too.
function Get-EmulatorPorts($configPath) {
    $config = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
    $emulators = $config.emulators
    $list = @()
    foreach ($name in @('auth', 'firestore')) {
        $entry = $emulators.$name
        if ($null -ne $entry -and $null -ne $entry.port) {
            $list += [pscustomobject]@{ Name = $name; Port = [int]$entry.port }
        }
    }
    if ($null -ne $emulators.ui -and $emulators.ui.enabled -eq $true) {
        $uiPort = 4000
        if ($null -ne $emulators.ui.port) { $uiPort = [int]$emulators.ui.port }
        $list += [pscustomobject]@{ Name = 'emulator UI'; Port = $uiPort }
    }
    $hub = 4400; if ($null -ne $emulators.hub -and $null -ne $emulators.hub.port) { $hub = [int]$emulators.hub.port }
    $log = 4500; if ($null -ne $emulators.logging -and $null -ne $emulators.logging.port) { $log = [int]$emulators.logging.port }
    $list += [pscustomobject]@{ Name = 'emulator hub'; Port = $hub }
    $list += [pscustomobject]@{ Name = 'emulator logging'; Port = $log }
    return $list
}

function Get-EmulatorHost($configPath, $name) {
    $config = Get-Content -Raw -LiteralPath $configPath | ConvertFrom-Json
    $entry = $config.emulators.$name
    $hostName = '127.0.0.1'
    if ($null -ne $entry.host) { $hostName = [string]$entry.host }
    return ("{0}:{1}" -f $hostName, $entry.port)
}

# Who is listening on a port: a list of @{ Pid; Name }.
function Get-PortOwners($port) {
    $found = @()
    $connections = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
    foreach ($connection in $connections) {
        $owner = [int]$connection.OwningProcess
        if ($found | Where-Object { $_.Pid -eq $owner }) { continue }
        $proc = Get-Process -Id $owner -ErrorAction SilentlyContinue
        $procName = 'unknown'
        if ($null -ne $proc) { $procName = $proc.ProcessName }
        $found += [pscustomobject]@{ Pid = $owner; Name = $procName }
    }
    return $found
}

function Test-PortFree($port) {
    return (@(Get-PortOwners $port).Count -eq 0)
}

# Stops a process and everything it started (taskkill /T), so the emulator's Java child goes too.
function Stop-Tree($processId) {
    if ($null -eq $processId -or $processId -le 0) { return }
    & cmd.exe /d /c "taskkill /PID $processId /T /F >nul 2>&1" | Out-Null
}

function Test-Alive($processId) {
    if ($null -eq $processId -or $processId -le 0) { return $false }
    return ($null -ne (Get-Process -Id $processId -ErrorAction SilentlyContinue))
}

# Waits until every port is free. Returns the ports that are still busy (empty when all are free).
function Wait-PortsFree($ports, $timeoutSeconds) {
    $deadline = (Get-Date).AddSeconds($timeoutSeconds)
    do {
        $busy = @($ports | Where-Object { -not (Test-PortFree $_) })
        if ($busy.Count -eq 0) { return @() }
        Start-Sleep -Milliseconds 500
    } while ((Get-Date) -lt $deadline)
    return $busy
}

function Get-RunFilePath($root) { return (Join-Path $root $script:RunFileName) }

function Read-RunFile($root) {
    $path = Get-RunFilePath $root
    if (-not (Test-Path -LiteralPath $path)) { return $null }
    try { return (Get-Content -Raw -LiteralPath $path | ConvertFrom-Json) } catch { return $null }
}

function Write-RunFile($root, $state) {
    $json = $state | ConvertTo-Json
    [System.IO.File]::WriteAllText((Get-RunFilePath $root), $json, (New-Object System.Text.UTF8Encoding($false)))
}

function Remove-RunFile($root) {
    $path = Get-RunFilePath $root
    if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
}

# Stops what a previous start.ps1 recorded (and only that), then waits for its ports. Returns
# the ports that are still busy.
function Stop-Recorded($root) {
    $state = Read-RunFile $root
    if ($null -eq $state) { return @() }
    foreach ($key in @('vitePid', 'emulatorPid')) {
        $recorded = $state.$key
        if ($null -ne $recorded -and (Test-Alive $recorded)) {
            Write-Note ("stopping {0} {1} and its children" -f $key.Replace('Pid', ''), $recorded)
            Stop-Tree $recorded
        }
    }
    $ports = @()
    if ($null -ne $state.ports) { $ports = @($state.ports | ForEach-Object { [int]$_ }) }
    $busy = Wait-PortsFree $ports 15
    Remove-RunFile $root
    return $busy
}

function Show-LogTail($path, $lines) {
    if (Test-Path -LiteralPath $path) {
        Write-Host ("--- last lines of " + (Split-Path -Leaf $path) + " ---") -ForegroundColor Yellow
        Get-Content -LiteralPath $path -Tail $lines | ForEach-Object { Write-Host $_ }
        Write-Host '---' -ForegroundColor Yellow
    } else {
        Write-Host ("(no log file at " + (Split-Path -Leaf $path) + ")") -ForegroundColor Yellow
    }
}
