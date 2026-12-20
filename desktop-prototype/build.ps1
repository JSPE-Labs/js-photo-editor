param([switch]$Release)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path $PSScriptRoot -Parent
if (-not $env:CARGO_HOME) { $env:CARGO_HOME = Join-Path $projectRoot '.cache/cargo-desktop' }
if (-not $env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR = Join-Path $PSScriptRoot 'src-tauri\target' }
$env:TEMP = Join-Path $env:CARGO_TARGET_DIR 'tmp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Force $env:TEMP | Out-Null
$webModelHash = 'da23efde1c5ef4e43ca7542869d4d529c6c49822037d84b9e2b10446acb43e45'
$webModelSource = @(
    $env:JSPE_WEB_NR_MODEL
    (Join-Path $projectRoot '.cache/web-nr-model/selected-modes.jspe-mixed')
) | Where-Object { $_ -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
if (-not $webModelSource -or (Get-FileHash -LiteralPath $webModelSource -Algorithm SHA256).Hash -ne $webModelHash) {
    throw 'Missing or incorrect selected-modes.jspe-mixed. Set JSPE_WEB_NR_MODEL to the pinned file.'
}
$taskNrPin = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'native-nr-pin.json') -Raw | ConvertFrom-Json
if ($taskNrPin.schemaVersion -ne 1 -or $taskNrPin.cliSha256 -cnotmatch '^[a-f0-9]{64}$') { throw 'Invalid native NR pin' }
$taskNrSource = if ($env:JSPE_NR_CLI) { $env:JSPE_NR_CLI } else { Join-Path $projectRoot '.cache/native-nr-pinned/jspe-native-nr.exe' }
if ((Test-Path -LiteralPath $taskNrSource) -and (Get-FileHash -LiteralPath $taskNrSource -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskNrPin.cliSha256) { throw 'Pinned native NR CLI hash differs' }
$taskLocalSource = $null
$taskLocalPinPath = Join-Path $PSScriptRoot 'native-ainr-local-pin.json'
if (Test-Path -LiteralPath $taskLocalPinPath) {
    $taskLocalPin = Get-Content -LiteralPath $taskLocalPinPath -Raw | ConvertFrom-Json
    if ($taskLocalPin.schemaVersion -ne 1 -or $taskLocalPin.contract -cne 'jspe-ainr-local-v1' -or $taskLocalPin.hostProtocol -cne 'jspe-ainr-local-host-v1') { throw 'Invalid LOCAL adapter contract pin' }
    foreach ($taskLocalField in @('adapterSha256', 'bundleSha256', 'registrySha256')) {
        if ($taskLocalPin.$taskLocalField -cnotmatch '^[a-f0-9]{64}$') { throw "Invalid LOCAL pin field: $taskLocalField" }
    }
    $taskLocalSource = if ($env:JSPE_AINR_LOCAL_ADAPTER) { $env:JSPE_AINR_LOCAL_ADAPTER } else { Join-Path $projectRoot '.cache/native-nr-local-pinned/jspe-ainr-local.exe' }
    if (-not (Test-Path -LiteralPath $taskLocalSource -PathType Leaf)) { throw 'Pinned LOCAL adapter binary is required for this build' }
    if ((Get-FileHash -LiteralPath $taskLocalSource -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskLocalPin.adapterSha256) { throw 'Pinned LOCAL adapter hash differs' }
}
$taskPriorExe = Join-Path $PSScriptRoot 'dist/js-photo-editor-desktop.exe'
if (Test-Path -LiteralPath $taskPriorExe) {
    $taskPriorHash = (Get-FileHash -LiteralPath $taskPriorExe -Algorithm SHA256).Hash.ToLowerInvariant()
    $taskArchive = Join-Path $PSScriptRoot "dist/archive/$taskPriorHash/js-photo-editor-desktop.exe"
    New-Item -ItemType Directory -Force (Split-Path -Parent $taskArchive) | Out-Null
    if (-not (Test-Path -LiteralPath $taskArchive)) { Copy-Item -LiteralPath $taskPriorExe -Destination $taskArchive }
    if ((Get-FileHash -LiteralPath $taskArchive -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskPriorHash) { throw 'Prior executable archive identity differs' }
}
node (Join-Path $PSScriptRoot 'prepare.mjs')
if ($LASTEXITCODE -ne 0) { throw 'Frontend preparation failed' }
$cargoArguments = @('build', '--locked', '--manifest-path', (Join-Path $PSScriptRoot 'src-tauri/Cargo.toml'))
if ($Release) { $cargoArguments += '--release' }
& cargo @cargoArguments
if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed' }
$profile = if ($Release) { 'release' } else { 'debug' }
$destination = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Force $destination | Out-Null
$webModelTarget = Join-Path $destination 'models/selected-modes.jspe-mixed'
New-Item -ItemType Directory -Force (Split-Path $webModelTarget -Parent) | Out-Null
if ((Resolve-Path -LiteralPath $webModelSource).Path -ne $webModelTarget) {
    Copy-Item -LiteralPath $webModelSource -Destination $webModelTarget -Force
}
if ((Get-FileHash -LiteralPath $webModelTarget -Algorithm SHA256).Hash -ne $webModelHash) {
    throw 'Packaged Web AINR model hash differs'
}
Copy-Item -LiteralPath (Join-Path $env:CARGO_TARGET_DIR "$profile/js-photo-editor-desktop.exe") -Destination $destination
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'notices') -Destination $destination -Recurse -Force
if (Test-Path -LiteralPath $taskNrSource) {
    $taskNrDestination = Join-Path $destination 'native-nr'
    New-Item -ItemType Directory -Force $taskNrDestination | Out-Null
    Copy-Item -LiteralPath $taskNrSource -Destination (Join-Path $taskNrDestination 'jspe-native-nr.exe') -Force
    if ((Get-FileHash -LiteralPath (Join-Path $taskNrDestination 'jspe-native-nr.exe') -Algorithm SHA256).Hash.ToLowerInvariant() -ne $taskNrPin.cliSha256) { throw 'Packaged native NR CLI hash differs' }
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'native-nr-pin.json') -Destination (Join-Path $taskNrDestination 'pin.json') -Force
    $taskNrNotices = Join-Path $destination 'notices/native-nr'
    New-Item -ItemType Directory -Force $taskNrNotices | Out-Null
    Copy-Item -LiteralPath (Join-Path $projectRoot 'native-nr/LICENSE.nonlocal-matchfilter') -Destination $taskNrNotices -Force
} else { Write-Output 'Native NR CLI is not packaged; only native NR will be unavailable.' }
if ($taskLocalSource) {
    $taskLocalDestination = Join-Path $destination 'native-nr/local'
    New-Item -ItemType Directory -Force $taskLocalDestination | Out-Null
    $taskLocalAdapter = Join-Path $taskLocalDestination 'jspe-ainr-local.exe'
    Copy-Item -LiteralPath $taskLocalSource -Destination $taskLocalAdapter -Force
    if ((Get-FileHash -LiteralPath $taskLocalAdapter -Algorithm SHA256).Hash.ToLowerInvariant() -cne $taskLocalPin.adapterSha256) { throw 'Packaged LOCAL adapter hash differs' }
    Copy-Item -LiteralPath $taskLocalPinPath -Destination (Join-Path $taskLocalDestination 'pin.json') -Force
}
Write-Output "Executable: $destination/js-photo-editor-desktop.exe ($profile)"
