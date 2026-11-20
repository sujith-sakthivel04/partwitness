# One command to run the PartWitness demo locally.
#   .\start.ps1                 emulators, seed, web app (Vite), then opens the landing page
#   .\start.ps1 -Real           web app only, against the real project in web/.env.local (WRITES to it)
#   .\start.ps1 -NoSeed         emulators and web app, without seeding
#   .\start.ps1 -Reset          stop a previous run, start fresh emulators and seed from scratch
#   .\start.ps1 -KillStale      stop leftover Java/firebase emulator processes first (lists them)
#   .\start.ps1 -NoBrowser      do not open the browser
# Ctrl+C stops the web app, the emulators and their Java child. .\stop.ps1 cleans up after a closed terminal.
# Works from any directory, on Windows PowerShell 5.1 and PowerShell 7.
[CmdletBinding()]
param(
    [switch]$Real,
    [switch]$NoSeed,
    [switch]$Reset,
    [switch]$KillStale,
    [switch]$NoBrowser,
    [string]$ConfigPath,          # another firebase.json (used by checks to run on spare ports)
    [int]$VitePort = 5173
)

$ErrorActionPreference = 'Stop'
$customConfig = $PSBoundParameters.ContainsKey('ConfigPath')
$root = $PSScriptRoot
$webDir = Join-Path $root 'web'
$logDir = Join-Path $root 'logs'
. (Join-Path $root 'scripts\pw-common.ps1')

if ([string]::IsNullOrWhiteSpace($ConfigPath)) { $ConfigPath = Join-Path $root 'firebase.json' }
elseif (-not [System.IO.Path]::IsPathRooted($ConfigPath)) { $ConfigPath = Join-Path (Get-Location).Path $ConfigPath }

$script:emulator = $null
$script:vite = $null
$script:allPorts = @()
$script:savedEnv = @{}
$script:started = $false

class StartFailure : System.Exception {
    StartFailure([string]$message) : base($message) {}
}

function Fail($message) { throw [StartFailure]::new($message) }

function Set-ChildEnv($name, $value) {
    if (-not $script:savedEnv.ContainsKey($name)) {
        $script:savedEnv[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
    }
    [Environment]::SetEnvironmentVariable($name, $value, 'Process')
}

function Restore-Env {
    foreach ($name in @($script:savedEnv.Keys)) {
        [Environment]::SetEnvironmentVariable($name, $script:savedEnv[$name], 'Process')
    }
    $script:savedEnv = @{}
}

# Runs a command line in the background through cmd.exe so its output goes to a log file.
function Start-Logged($commandLine, $workDir, $logFile) {
    $arguments = '/d /s /c "' + $commandLine + ' > "' + $logFile + '" 2>&1"'
    return (Start-Process -FilePath 'cmd.exe' -ArgumentList $arguments -WorkingDirectory $workDir -WindowStyle Hidden -PassThru)
}

function Wait-Http($url, $timeoutSeconds, $proc) {
    $deadline = (Get-Date).AddSeconds($timeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if ($proc.HasExited) { return 'exited' }
        try {
            Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 3 | Out-Null
            return 'up'
        } catch {
            # Any HTTP answer (even an error status) means the server is listening.
            if ($null -ne $_.Exception.Response) { return 'up' }
        }
        Start-Sleep -Milliseconds 700
    }
    return 'timeout'
}

function Test-Prerequisites {
    $missing = $false
    $checks = @(
        @{ Name = 'node'; Fix = 'Install Node.js LTS from https://nodejs.org and reopen the terminal.' },
        @{ Name = 'npm'; Fix = 'npm comes with Node.js: install Node.js LTS from https://nodejs.org and reopen the terminal.' }
    )
    if (-not $Real) {
        $checks += @{ Name = 'java'; Fix = 'Install a JDK, 21 or newer (for example: winget install EclipseAdoptium.Temurin.21.JDK) and reopen the terminal.' }
    }
    foreach ($check in $checks) {
        if ($null -eq (Get-Command $check.Name -ErrorAction SilentlyContinue)) {
            Write-Host ("Missing {0}. {1}" -f $check.Name, $check.Fix) -ForegroundColor Red
            $missing = $true
        }
    }
    if ($missing) { Fail 'Prerequisites are missing (see above).' }
    if (-not (Test-Path -LiteralPath (Join-Path $webDir 'node_modules'))) {
        Write-Note 'web/node_modules is missing: running npm install (log: logs/npm-install.log)'
        $install = Start-Logged 'npm install' $webDir (Join-Path $logDir 'npm-install.log')
        $install.WaitForExit()
        if ($install.ExitCode -ne 0) {
            Show-LogTail (Join-Path $logDir 'npm-install.log') 20
            Fail 'npm install failed.'
        }
    }
}

# Leftover emulator processes: Java emulators and firebase-tools, by command line, never our own run.
function Get-StaleEmulatorProcesses {
    $own = @()
    foreach ($proc in @($script:emulator, $script:vite)) { if ($null -ne $proc) { $own += $proc.Id } }
    $found = @()
    $all = @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.Name -match '^(java|node)(\.exe)?$' })
    foreach ($proc in $all) {
        $line = [string]$proc.CommandLine
        if ($line -match 'cloud-firestore-emulator|emulators:start|firebase-tools.*emulators') {
            if ($own -notcontains [int]$proc.ProcessId) {
                $found += [pscustomobject]@{ Pid = [int]$proc.ProcessId; Name = $proc.Name }
            }
        }
    }
    return $found
}

function Assert-PortsFree($ports) {
    $blocked = @()
    foreach ($entry in $ports) {
        foreach ($owner in @(Get-PortOwners $entry.Port)) {
            $blocked += [pscustomobject]@{ Name = $entry.Name; Port = $entry.Port; Pid = $owner.Pid; Process = $owner.Name }
        }
    }
    if ($blocked.Count -eq 0) { return }

    if ($KillStale) {
        $stale = @(Get-StaleEmulatorProcesses)
        $stalePids = @($stale | ForEach-Object { $_.Pid })
        $unknown = @($blocked | Where-Object { $stalePids -notcontains $_.Pid })
        if ($stale.Count -gt 0) {
            Write-Host 'The -KillStale switch will stop these leftover emulator processes:' -ForegroundColor Yellow
            foreach ($item in $stale) { Write-Host ("      {0} (PID {1})" -f $item.Name, $item.Pid) -ForegroundColor Yellow }
            foreach ($item in $stale) { Stop-Tree $item.Pid }
        }
        if ($unknown.Count -eq 0) {
            $still = @(Wait-PortsFree @($ports | ForEach-Object { $_.Port }) 15)
            if ($still.Count -eq 0) { return }
        }
        $blocked = @()
        foreach ($entry in $ports) {
            foreach ($owner in @(Get-PortOwners $entry.Port)) {
                $blocked += [pscustomobject]@{ Name = $entry.Name; Port = $entry.Port; Pid = $owner.Pid; Process = $owner.Name }
            }
        }
        if ($blocked.Count -eq 0) { return }
        Write-Host '-KillStale only stops Java and firebase emulator processes. These are held by something else:' -ForegroundColor Red
    } else {
        Write-Host 'These ports are already in use:' -ForegroundColor Red
    }
    foreach ($item in $blocked) {
        Write-Host ("      port {0} ({1}) is held by {2} (PID {3})" -f $item.Port, $item.Name, $item.Process, $item.Pid) -ForegroundColor Red
    }
    if (-not $KillStale) {
        Write-Host '      Nothing was stopped. If it is a leftover emulator, run .\start.ps1 -KillStale (or .\stop.ps1 for a run this script started).' -ForegroundColor Red
    }
    Fail 'A port is busy, so nothing was started.'
}

function Invoke-Start {
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null

    $total = 3
    if (-not $Real) { $total = 4; if ($Reset -or -not $NoSeed) { $total = 5 } }
    $step = 0

    if ($Real) {
        if ($NoSeed -or $Reset) { Write-Host '-NoSeed and -Reset do nothing with -Real (there are no emulators).' -ForegroundColor Yellow }
        Write-Host '!! REAL MODE: this run writes to the real partwitness-dev project, not to emulators.' -ForegroundColor Yellow
        Write-Host '!! Observations and decisions you make are saved there. Press Ctrl+C now to stop.' -ForegroundColor Yellow
        if (-not (Test-Path -LiteralPath (Join-Path $webDir '.env.local'))) {
            Fail 'web/.env.local is missing. Copy web/.env.example to web/.env.local and fill in the project values.'
        }
    }

    $step++; Write-Step $step $total 'Checking prerequisites...'
    Test-Prerequisites

    # A run that this script started and left behind is ours to clean up.
    $previous = Read-RunFile $root
    if ($null -ne $previous) {
        Write-Note 'a previous run recorded in .pw-run.json is still around: stopping it first'
        $left = @(Stop-Recorded $root)
        if ($left.Count -gt 0) { Write-Note ("ports still busy after that: " + ($left -join ', ')) }
    }

    $step++; Write-Step $step $total 'Checking ports...'
    $ports = @()
    if (-not $Real) { $ports += @(Get-EmulatorPorts $ConfigPath) }
    $ports += [pscustomobject]@{ Name = 'web app'; Port = $VitePort }
    $script:allPorts = @($ports | ForEach-Object { $_.Port })
    Assert-PortsFree $ports
    Write-Note ('free: ' + ($script:allPorts -join ', '))

    $state = [ordered]@{ startedAt = (Get-Date).ToString('o'); emulatorPid = $null; vitePid = $null; ports = $script:allPorts }

    if (-not $Real) {
        $step++; Write-Step $step $total 'Starting emulators (log: logs/emulators.log)...'
        $emulatorLog = Join-Path $logDir 'emulators.log'
        $command = 'npm run emulators'
        if ($customConfig) {
            # npm swallows --config, so a custom config goes straight to firebase-tools (same flags as the npm script).
            $command = 'npx firebase emulators:start --only auth,firestore --project demo-partwitness --config "' + $ConfigPath + '"'
        }
        $script:emulator = Start-Logged $command $webDir $emulatorLog
        $state.emulatorPid = $script:emulator.Id
        Write-RunFile $root $state
        $script:started = $true

        $firestoreHost = Get-EmulatorHost $ConfigPath 'firestore'
        $authHost = Get-EmulatorHost $ConfigPath 'auth'
        foreach ($target in @(@('Firestore', $firestoreHost), @('Auth', $authHost))) {
            $result = Wait-Http ("http://" + $target[1] + "/") 90 $script:emulator
            if ($result -ne 'up') {
                Show-LogTail $emulatorLog 30
                if ($result -eq 'exited') { Fail ("The emulator process ended before " + $target[0] + " answered.") }
                Fail ("" + $target[0] + " did not answer within 90 seconds.")
            }
            Write-Note ($target[0] + ' answers on ' + $target[1])
        }

        if ($Reset -or -not $NoSeed) {
            $step++; Write-Step $step $total 'Seeding the emulators (npm run seed)...'
            Set-ChildEnv 'FIRESTORE_EMULATOR_HOST' $firestoreHost
            Set-ChildEnv 'FIREBASE_AUTH_EMULATOR_HOST' $authHost
            $seed = Start-Logged 'npm run seed' $webDir (Join-Path $logDir 'seed.log')
            $seed.WaitForExit()
            $seedCode = $seed.ExitCode
            # The hosts were for the seed step only.
            Set-ChildEnv 'FIRESTORE_EMULATOR_HOST' $null
            Set-ChildEnv 'FIREBASE_AUTH_EMULATOR_HOST' $null
            if ($seedCode -ne 0) {
                Show-LogTail (Join-Path $logDir 'seed.log') 30
                Fail ("Seeding failed (exit code $seedCode). Full output: logs/seed.log")
            }
            Write-Note 'seeded: workspace demo, technician and reviewer'
        } else {
            Write-Note 'seeding skipped (-NoSeed)'
        }
    }

    $step++
    if ($Real) { Write-Step $step $total 'Starting the web app against the REAL project (log: logs/web.log)...' }
    else { Write-Step $step $total 'Starting the web app (log: logs/web.log)...' }
    if ($Real) { Set-ChildEnv 'VITE_USE_EMULATORS' $null } else { Set-ChildEnv 'VITE_USE_EMULATORS' '1' }
    $webLog = Join-Path $logDir 'web.log'
    $command = 'npm start'
    if ($VitePort -ne 5173) { $command += ' -- --port ' + $VitePort }
    $script:vite = Start-Logged $command $webDir $webLog
    $state.vitePid = $script:vite.Id
    Write-RunFile $root $state
    $script:started = $true

    $baseUrl = "http://localhost:$VitePort"
    $result = Wait-Http ($baseUrl + '/') 90 $script:vite
    if ($result -ne 'up') {
        Show-LogTail $webLog 30
        if ($result -eq 'exited') { Fail 'The web app process ended before it answered.' }
        Fail 'The web app did not answer within 90 seconds.'
    }

    Write-Host ''
    Write-Host 'PartWitness is running' -ForegroundColor Green
    Write-Host ("  Landing  {0}/" -f $baseUrl)
    Write-Host ("  Capture  {0}/capture.html" -f $baseUrl)
    Write-Host ("  Review   {0}/review.html" -f $baseUrl)
    if ($Real) { Write-Host '  Mode     REAL project (writes are real)' -ForegroundColor Yellow }
    else { Write-Host '  Mode     local emulators (data is in memory and ends with this run)' }
    Write-Host '  Logs     logs/ (emulators.log, seed.log, web.log)'
    Write-Host '  Stop     press Ctrl+C in this window'
    Write-Host ''

    if (-not $NoBrowser) { Start-Process ($baseUrl + '/') }

    while ($true) {
        Start-Sleep -Seconds 1
        if ($script:vite.HasExited) { Show-LogTail $webLog 20; Fail 'The web app stopped.' }
        if ($null -ne $script:emulator -and $script:emulator.HasExited) {
            Show-LogTail (Join-Path $logDir 'emulators.log') 20
            Fail 'The emulators stopped.'
        }
    }
}

$exitCode = 0
try {
    Invoke-Start
} catch [StartFailure] {
    Write-Host ''
    Write-Host ("ERROR: " + $_.Exception.Message) -ForegroundColor Red
    $exitCode = 1
} catch [System.Management.Automation.PipelineStoppedException] {
    $exitCode = 0   # Ctrl+C: the finally block below does the cleanup
} catch {
    Write-Host ''
    Write-Host ("ERROR: " + $_.Exception.Message) -ForegroundColor Red
    $exitCode = 1
} finally {
    Restore-Env
    if ($script:started) {
        Write-Host ''
        Write-Host 'Shutting down...' -ForegroundColor Cyan
        if ($null -ne $script:vite) { Stop-Tree $script:vite.Id }
        if ($null -ne $script:emulator) { Stop-Tree $script:emulator.Id }
        $busy = @(Wait-PortsFree $script:allPorts 15)
        if ($busy.Count -eq 0) {
            Remove-RunFile $root
            Write-Host 'All stopped' -ForegroundColor Green
        } else {
            Write-Host ("Ports still busy: " + ($busy -join ', ') + '. Run .\stop.ps1, or .\start.ps1 -KillStale.') -ForegroundColor Yellow
            $exitCode = 1
        }
    }
}
exit $exitCode
