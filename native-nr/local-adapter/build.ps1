param([Parameter(Mandatory=$true)][string]$OutputDirectory)
$ErrorActionPreference='Stop'
if(-not [IO.Path]::IsPathRooted($OutputDirectory) -or $OutputDirectory.StartsWith('\\') -or (Test-Path -LiteralPath $OutputDirectory)){throw 'Choose a new absolute LOCAL output directory; preserve prior builds.'}
$compiler=Join-Path ([Environment]::GetFolderPath('Windows')) 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if(-not (Test-Path -LiteralPath $compiler)){throw 'Windows x64 .NET Framework C# compiler not available; do not compile on another host silently.'}
New-Item -ItemType Directory -Path $OutputDirectory | Out-Null
$sources=@('LocalAdapter.cs','InputChecks.cs','ExecutionIO.cs','ResourcePolicy.cs','Resources.cs','NativeChild.cs') | ForEach-Object {Join-Path $PSScriptRoot ('src/'+$_)}
$exe=Join-Path $OutputDirectory 'jspe-ainr-local.exe'
& $compiler /nologo /target:exe /platform:x64 /reference:System.Web.Extensions.dll "/out:$exe" @sources
if($LASTEXITCODE -ne 0){throw "Compile failed: $LASTEXITCODE"}
Get-FileHash -LiteralPath $exe -Algorithm SHA256
# A rebuild is a new artifact. Do not silently reuse the previously qualified executable pin.
