$ErrorActionPreference = 'Stop'
$exe = Join-Path $PSScriptRoot 'dist/js-photo-editor-desktop.exe'
if (!(Test-Path -LiteralPath $exe)) { throw 'Run build.ps1 first.' }
$env:JSPE_DATA_DIR = Join-Path $PSScriptRoot '.runtime/user'
Remove-Item Env:JSPE_SELF_TEST -ErrorAction SilentlyContinue
Start-Process -FilePath $exe -WorkingDirectory $PSScriptRoot -WindowStyle Hidden
