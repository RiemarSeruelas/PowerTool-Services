# Creates ONLY a PowerTool5Worker task; default is a preview. Run on the company workstation.
param([Parameter(Mandatory=$true)][string]$Release,[Parameter(Mandatory=$true)][string]$PrivateEnv,[string]$NodePath,[string]$ApprovalFile,[switch]$AllowLocalDatabaseWithoutTls,[switch]$Apply)
$ErrorActionPreference='Stop'
$name='PowerTool5Worker'
if(Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue){throw 'Task already exists; review its independent upgrade procedure'}
$script=Join-Path $Release 'ops\worker-run.ps1'
if (!$NodePath) {$NodePath=(Get-Command node.exe -ErrorAction Stop).Source}
foreach ($ptPath in @($Release,$PrivateEnv,$NodePath)) {if ($ptPath -match '["\r\n]') {throw 'Unsupported quote/newline in path'}}
$ptCheck=@('-NoProfile','-ExecutionPolicy','RemoteSigned','-File',$script,'-Release',$Release,'-PrivateEnv',$PrivateEnv,'-NodePath',$NodePath,'-CheckOnly')
if ($AllowLocalDatabaseWithoutTls) {$ptCheck+='-AllowLocalDatabaseWithoutTls'}
& powershell.exe @ptCheck
if ($LASTEXITCODE -ne 0) {throw 'Configuration/source/runtime check failed. No task registered.'}
$ptTaskArguments='-NoProfile -ExecutionPolicy RemoteSigned -File "'+$script+'" -Release "'+$Release+'" -PrivateEnv "'+$PrivateEnv+'" -NodePath "'+$NodePath+'"'
if ($AllowLocalDatabaseWithoutTls) {$ptTaskArguments+=' -AllowLocalDatabaseWithoutTls'}
if(!$Apply){Write-Output 'Preview: would register only PowerTool5Worker; no task created or started.';exit 0}
if (!$ApprovalFile) {throw 'Private reviewed workstation approval file required for -Apply'}
& $NodePath (Join-Path $Release 'ops\workstation-approval.mjs') $ApprovalFile
if ($LASTEXITCODE -ne 0) {throw 'Workstation review gates incomplete; no task registered'}
# Use an explicitly chosen service identity. Never ask for credentials in source or logs.
$credential=Get-Credential -Message 'Dedicated Power Tool worker identity (not the DockFlow service identity)'
$action=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $ptTaskArguments -WorkingDirectory $Release
$trigger=New-ScheduledTaskTrigger -AtStartup
$settings=New-ScheduledTaskSettingsSet -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -Priority 7
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -User $credential.UserName -Password $credential.GetNetworkCredential().Password | Out-Null
Write-Output 'Registered PowerTool5Worker only. Task was not started. Review configuration and backups before Start-ScheduledTask.'
