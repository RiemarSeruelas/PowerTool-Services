# Run as a dedicated least-privilege service account. No existing service is changed.
param([Parameter(Mandatory=$true)][string]$Release,[Parameter(Mandatory=$true)][string]$PrivateEnv,[string]$NodePath,[string]$LogDirectory,[switch]$CheckOnly,[switch]$AllowLocalDatabaseWithoutTls)
$ErrorActionPreference='Stop'
if (!(Test-Path -LiteralPath $PrivateEnv -PathType Leaf)) {throw 'Private worker configuration is missing'}
if (!$NodePath) { $NodePath=(Get-Command node.exe -ErrorAction Stop).Source }
$ptVersion=& $NodePath -p 'process.versions.node'
if ($LASTEXITCODE -ne 0) {throw 'Node runtime check failed'}
try {$ptParsedVersion=[version]$ptVersion} catch {throw 'Node runtime version is invalid'}
if ($ptParsedVersion.Major -ne 24 -or $ptParsedVersion.Minor -lt 22) {throw 'Node >=24.22.0 and <25 is required. Review shared-runtime impact before installing a separate company-approved Node.'}
$ptArguments=@('--max-old-space-size=256',(Join-Path $Release 'ops\worker-entry.mjs'),'--env',$PrivateEnv)
if ($CheckOnly) {$ptArguments+='--check-config'}
if ($AllowLocalDatabaseWithoutTls) {$ptArguments+='--allow-local-db-no-tls'}
Set-Location -LiteralPath $Release
# Configure service/task restart-on-failure and BelowNormal priority separately; no DockFlow worker stop.
if ($CheckOnly) {& $NodePath @ptArguments;exit $LASTEXITCODE}
& $NodePath @ptArguments --check-config
if ($LASTEXITCODE -ne 0) {throw 'Configuration/source check failed. No worker started.'}
if (!$LogDirectory) {$LogDirectory=Join-Path ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($PrivateEnv))) 'logs'}
if (!(Test-Path -LiteralPath $LogDirectory -PathType Container)) {throw 'Create an ACL-protected private logs directory first'}
$ptStamp=[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssfffZ')+'-'+$PID
$ptQuotedArguments=@($ptArguments | ForEach-Object {if ($_ -match '["\r\n]') {throw 'Unsupported quote/newline in path'};'"'+$_+'"'})
$ptChild=Start-Process -FilePath $NodePath -ArgumentList $ptQuotedArguments -WorkingDirectory $Release -NoNewWindow -PassThru -RedirectStandardOutput (Join-Path $LogDirectory ($ptStamp+'.out.log')) -RedirectStandardError (Join-Path $LogDirectory ($ptStamp+'.err.log'))
try {$ptChild.PriorityClass='BelowNormal';$ptChild.WaitForExit();$ptChild.Refresh();$ptExitCode=$ptChild.ExitCode} finally {if (!$ptChild.HasExited) {Stop-Process -Id $ptChild.Id -ErrorAction SilentlyContinue}}
exit $ptExitCode
