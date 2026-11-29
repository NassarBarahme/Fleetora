param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('start', 'stop')]
    [string] $Action,
    [switch] $Neon,
    [switch] $Rebuild
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    Write-Host 'Docker Desktop is required. Install it, start it, and try again.'
    exit 1
}
function Test-DockerEngine {
    # Windows PowerShell treats native stderr as errors; retain the exit status here.
    $ErrorActionPreference = 'Continue'
    & docker info *> $null
    return $LASTEXITCODE -eq 0
}
if (-not (Test-DockerEngine)) {
    $desktop = Join-Path $env:ProgramFiles 'Docker\Docker\Docker Desktop.exe'
    if ($Action -ne 'start' -or -not (Test-Path -LiteralPath $desktop -PathType Leaf)) {
        Write-Host 'Docker Desktop is not running or is unavailable. Start Docker Desktop, wait until its engine is ready, and try again.'
        exit 1
    }
    Write-Host 'Starting Docker Desktop and waiting up to 180 seconds for its engine' -NoNewline
    Start-Process -FilePath $desktop
    $engineReady = $false
    for ($attempt = 0; $attempt -lt 60 -and -not $engineReady; $attempt++) {
        Start-Sleep -Seconds 3
        $engineReady = Test-DockerEngine
        if (-not $engineReady) { Write-Host '.' -NoNewline }
    }
    if (-not $engineReady) {
        Write-Host "`nDocker Desktop did not become ready within 180 seconds. Check Docker Desktop and try again."
        exit 1
    }
    Write-Host "`nDocker engine is ready."
}
if (-not (Test-Path -LiteralPath '.env' -PathType Leaf)) {
    Write-Host 'Missing root .env. Copy .env.example to .env and set the required secrets first.'
    exit 1
}
if ($Neon -and -not (Test-Path -LiteralPath 'backend/.env' -PathType Leaf)) {
    Write-Host 'Neon mode requires DATABASE_URL in backend/.env.'
    exit 1
}

$composeFiles = @('-f', 'docker-compose.yml')
if ($Neon) { $composeFiles += @('-f', 'docker-compose.neon.yml') }

# Resolve privately so redaction uses Docker's exact values (including quoted env
# files and interpolation). Never print or write the resolved configuration.
$ErrorActionPreference = 'Continue'
$configurationJson = & docker compose @composeFiles config --format json 2>$null
$configurationStatus = $LASTEXITCODE
$ErrorActionPreference = 'Stop'
if ($configurationStatus -ne 0) {
    Write-Host 'Compose configuration is invalid. Check the required values in .env and, for Neon, backend/.env.'
    exit 1
}
try { $configuration = ($configurationJson -join "`n") | ConvertFrom-Json } catch {
    Write-Host 'Could not read the Compose configuration safely.'
    exit 1
}
if ($Neon -and [string]::IsNullOrWhiteSpace($configuration.services.backend.environment.DATABASE_URL)) {
    Write-Host 'Neon mode requires a nonempty DATABASE_URL in backend/.env.'
    exit 1
}

# Docker publishes IPv4 only. A localhost activation link can otherwise open a
# separate IPv6 dev stack. Override only the local development origin, privately
# for this launcher process; public HTTPS and other ports remain configured.
if ($Action -eq 'start' -and $configuration.services.backend.environment.NODE_ENV -ne 'production') {
    $activationUri = $null
    if ([uri]::TryCreate($configuration.services.backend.environment.FRONTEND_URL, [System.UriKind]::Absolute, [ref] $activationUri) -and
        $activationUri.Scheme -eq 'http' -and $activationUri.Port -eq 3000 -and
        $activationUri.Host -in @('localhost', '127.0.0.1', '::1', '[::1]', '[0000:0000:0000:0000:0000:0000:0000:0001]') -and
        -not $activationUri.UserInfo -and -not $activationUri.Query -and -not $activationUri.Fragment -and
        $activationUri.AbsolutePath -eq '/') {
        $env:FRONTEND_URL = 'http://127.0.0.1:3000'
    }
}

# Never echo environment values, including when showing application diagnostics.
$secretValues = @(
    foreach ($service in $configuration.services.PSObject.Properties.Value) {
        foreach ($item in $service.environment.PSObject.Properties) {
            if ($item.Name -match '(?i)PASSWORD|SECRET|TOKEN|DATABASE_URL|MAIL_USER|KEY' -and $item.Value) {
                [string] $item.Value
                if ($item.Name -eq 'DATABASE_URL') {
                    $databaseUri = $null
                    if ([uri]::TryCreate($item.Value, [System.UriKind]::Absolute, [ref] $databaseUri)) {
                        foreach ($credential in ($databaseUri.UserInfo -split ':', 2)) {
                            if ($credential) { [uri]::UnescapeDataString($credential) }
                        }
                    }
                }
            }
        }
    }
    foreach ($item in Get-ChildItem Env:) {
        if ($item.Name -match '(?i)PASSWORD|SECRET|TOKEN|DATABASE_URL|MAIL_USER|KEY' -and $item.Value) {
            $item.Value
        }
    }
) | Sort-Object -Property Length -Descending | Select-Object -Unique

function Protect-FleetoraOutput([string] $Line) {
    $safe = $Line -replace '(?i)postgres(?:ql)?://[^\s"''<>]+', '[REDACTED_URL]'
    foreach ($secret in $secretValues) { $safe = $safe.Replace($secret, '[REDACTED]') }
    return $safe
}

function Invoke-FleetoraCompose([string[]] $ComposeArguments) {
    $ErrorActionPreference = 'Continue'
    & docker compose @composeFiles @ComposeArguments 2>&1 | ForEach-Object {
        Write-Host (Protect-FleetoraOutput $_.ToString())
    }
    return $LASTEXITCODE
}

if ($Action -eq 'stop') {
    # No --volumes: local PostgreSQL data remains available on the next start.
    $status = Invoke-FleetoraCompose -ComposeArguments @('down')
    exit $status
}

# Build only images whose inputs changed since their last successful start. A
# stamp is per service, so a Neon start (no migrate) never marks migrate current.
$buildContexts = [ordered] @{ frontend = 'frontend'; backend = 'backend'; migrate = 'backend' }
$services = if ($Neon) { @('frontend', 'backend') } else { @('frontend', 'backend', 'migrate') }
$stampFile = '.fleetora/build-stamps.json'

function Get-FleetoraSourceHash([string] $Context) {
    $ErrorActionPreference = 'Continue'
    $tree = & git rev-parse "HEAD:$Context" 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    $status = & git -c core.quotepath=off status --porcelain=v1 -z --untracked-files=all -- $Context 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    $parts = [System.Collections.Generic.List[string]]::new()
    $parts.Add("tree $tree")
    $present = [System.Collections.Generic.List[string]]::new()
    $entries = @(($status -join '') -split "`0" | Where-Object { $_ })
    for ($index = 0; $index -lt $entries.Count; $index++) {
        $entry = $entries[$index]
        $parts.Add("status $entry")
        # Renames and copies carry their source path as the following entry.
        if ($entry[0] -in @('R', 'C')) { $index++ }
        $file = $entry.Substring(3)
        if ([System.IO.File]::Exists((Join-Path (Get-Location) $file))) { $present.Add($file) }
    }
    foreach ($file in @('docker-compose.yml', 'docker-compose.neon.yml')) {
        if ([System.IO.File]::Exists((Join-Path (Get-Location) $file))) { $present.Add($file) }
    }
    # Paths go as arguments, not stdin: a profile's $OutputEncoding may add a BOM.
    for ($offset = 0; $offset -lt $present.Count; $offset += 100) {
        $batch = @($present)[$offset..([Math]::Min($offset + 100, $present.Count) - 1)]
        $hashes = & git hash-object -- @batch 2>$null
        if ($LASTEXITCODE -ne 0) { return $null }
        foreach ($hash in $hashes) { $parts.Add("blob $hash") }
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes(($parts -join "`n"))
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return ([System.BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').ToLowerInvariant() }
    finally { $sha.Dispose() }
}

function Test-FleetoraImage([string] $Service) {
    $image = $configuration.services.$Service.image
    if (-not $image) {
        $project = if ($configuration.name) { $configuration.name } else { 'fleetora' }
        $image = "$project-$Service"
    }
    $ErrorActionPreference = 'Continue'
    & docker image inspect $image *> $null
    return $LASTEXITCODE -eq 0
}

$savedStamps = @{}
if ([System.IO.File]::Exists((Join-Path (Get-Location) $stampFile))) {
    try {
        $stored = [System.IO.File]::ReadAllText((Join-Path (Get-Location) $stampFile)) | ConvertFrom-Json
        foreach ($item in $stored.PSObject.Properties) { $savedStamps[$item.Name] = [string] $item.Value }
    } catch {
        $savedStamps = @{}
    }
}
$sourceHashes = @{}
foreach ($context in @($buildContexts.Values | Select-Object -Unique)) {
    $sourceHashes[$context] = Get-FleetoraSourceHash $context
}
$currentStamps = @{}
$servicesToBuild = @(
    foreach ($service in $services) {
        $hash = $sourceHashes[$buildContexts[$service]]
        $currentStamps[$service] = $hash
        if ($Rebuild -or -not $hash -or $savedStamps[$service] -ne $hash -or -not (Test-FleetoraImage $service)) {
            $service
        }
    }
)

if ($Neon) {
    Write-Host 'Starting Fleetora with Neon (backend and frontend only; no migrations).'
} else {
    Write-Host 'Starting Fleetora locally (PostgreSQL, migrations, backend and frontend).'
}
if ($servicesToBuild.Count -gt 0) {
    Write-Host ('Building changed images: ' + ($servicesToBuild -join ', '))
    $env:DOCKER_BUILDKIT = '1'
    $status = Invoke-FleetoraCompose -ComposeArguments (@('build') + $servicesToBuild)
    if ($status -ne 0) {
        Write-Host 'Fleetora images could not be built. The previous images were kept.'
        exit $status
    }
} else {
    Write-Host 'No source changes since the last successful start; reusing existing images.'
}

$upArguments = @('up', '-d')
if ($Neon) { $upArguments += @('backend', 'frontend') }
$status = Invoke-FleetoraCompose -ComposeArguments $upArguments
if ($status -ne 0) {
    Write-Host 'Fleetora could not start. Recent backend and frontend logs:'
    $null = Invoke-FleetoraCompose -ComposeArguments @('logs', '--no-color', '--tail', '30', 'backend', 'frontend')
    exit $status
}

# Compose publishes IPv4 loopback. Open that exact endpoint: localhost may resolve
# to a separate IPv6 development server even after the Docker probe succeeds.
$url = 'http://127.0.0.1:3000'
$probeUrl = $url
$clock = [System.Diagnostics.Stopwatch]::StartNew()
Write-Host "Waiting up to 180 seconds for $url" -NoNewline
while ($clock.Elapsed.TotalSeconds -lt 180) {
    $attemptStart = $clock.Elapsed.TotalMilliseconds
    $ready = $false
    try {
        $response = Invoke-WebRequest -UseBasicParsing -Uri $probeUrl -TimeoutSec 2
        $ready = $response.StatusCode -ge 200 -and $response.StatusCode -lt 400
    } catch {
        # A connection refusal or an unfinished startup is retried until the deadline.
    }
    if ($ready) {
        # Record only verified starts; a missing hash (no git) always rebuilds.
        foreach ($service in $services) {
            if ($currentStamps[$service]) { $savedStamps[$service] = $currentStamps[$service] }
            else { $savedStamps.Remove($service) }
        }
        $null = New-Item -ItemType Directory -Force -Path (Split-Path -Parent $stampFile)
        [System.IO.File]::WriteAllText((Join-Path (Get-Location) $stampFile), ($savedStamps | ConvertTo-Json))
        Write-Host "`nFleetora is ready: $url"
        Start-Process -FilePath $url
        exit 0
    }
    Write-Host '.' -NoNewline
    $pause = [Math]::Min(2000 - ($clock.Elapsed.TotalMilliseconds - $attemptStart), 180000 - $clock.Elapsed.TotalMilliseconds)
    if ($pause -gt 0) { Start-Sleep -Milliseconds ([int] $pause) }
}
Write-Host "`nFleetora did not respond within 180 seconds. Last 30 lines per service:"
$null = Invoke-FleetoraCompose -ComposeArguments @('logs', '--no-color', '--tail', '30', 'backend', 'frontend')
exit 1
