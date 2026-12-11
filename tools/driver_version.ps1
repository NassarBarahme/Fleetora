<#
.SYNOPSIS
  Prints the next Android build number (versionCode) of the Fleetora driver app (OD-223).

.DESCRIPTION
  The build number is a positive whole number that only goes up. Google Play
  refuses a value it has seen before and anything above 2100000000.
  Pass the last released build number; the script prints that number plus one.
  The version name (semver, for example 1.2.0) stays in apps/driver_app/pubspec.yaml.

.EXAMPLE
  ./tools/driver_version.ps1 41            # prints 42
  flutter build apk --flavor prod --build-number (./tools/driver_version.ps1 41)
#>
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Current
)

$ErrorActionPreference = 'Stop'
$max = 2100000000
if ($Current -notmatch '^(0|[1-9][0-9]{0,9})$') {
    [Console]::Error.WriteLine("Build number must be a whole number from 0, got '$Current'.")
    exit 2
}
$next = [long]$Current + 1
if ($next -gt $max) {
    [Console]::Error.WriteLine("The next build number $next is above the Google Play limit $max.")
    exit 2
}
Write-Output $next
