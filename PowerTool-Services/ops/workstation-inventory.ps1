# Read-only Windows PowerShell 5.1. No raw commands, env values, SQL rows or logs.
param([Parameter(Mandatory=$true)][string]$Output,[string]$DockFlowSource,[string]$SenderSearchRoot)
$ErrorActionPreference='Stop'
function Get-PtHash([string]$Value) {
  $ptHasher=[Security.Cryptography.SHA256]::Create()
  try {return ([BitConverter]::ToString($ptHasher.ComputeHash([Text.Encoding]::UTF8.GetBytes($Value)))).Replace('-','').ToLowerInvariant()} finally {$ptHasher.Dispose()}
}
function Get-PtEntry([string]$Value) {
  $ptMatch=[regex]::Match($Value,'(?i)(?:[\\/])([a-z0-9_.-]+\.(?:ps1|mjs|js))\b')
  if ($ptMatch.Success) {return $ptMatch.Groups[1].Value};return $null
}
$ptReport=[ordered]@{schemaVersion=1;recordedAtUtc=[DateTime]::UtcNow.ToString('o');readOnly=$true;servicesChanged=$false;rawCommandLinesIncluded=$false;environmentValuesIncluded=$false;warnings=@()}
try {$ptReport.nodeVersion=(& node.exe -p 'process.versions.node' 2>$null)} catch {$ptReport.nodeVersion=$null}
try {
  $ptReport.services=@(Get-CimInstance Win32_Service | Where-Object {($_.Name+' '+$_.DisplayName+' '+$_.PathName) -match '(?i)dockflow|power.?tool|agile|node'} | ForEach-Object {
    [ordered]@{name=$_.Name;state=$_.State;startMode=$_.StartMode;commandSha256=(Get-PtHash $_.PathName);entryScript=(Get-PtEntry $_.PathName)}
  })
  $ptReport.nodeProcesses=@(Get-CimInstance Win32_Process | Where-Object {$_.Name -match '^(node|powershell|pwsh)\.exe$'} | ForEach-Object {
    [ordered]@{pid=$_.ProcessId;parentPid=$_.ParentProcessId;executable=$_.Name;commandSha256=(Get-PtHash $_.CommandLine);entryScript=(Get-PtEntry $_.CommandLine);mentionsDockFlow=($_.CommandLine -match '(?i)dockflow');mentionsPowerTool=($_.CommandLine -match '(?i)power.?tool');mentionsAgile=($_.CommandLine -match '(?i)agile|wifi')}
  })
} catch {$ptReport.warnings+='WINDOWS_PROCESS_SERVICE_DISCOVERY_UNAVAILABLE'}
try {
  $ptReport.tasks=@(Get-ScheduledTask | Where-Object {($_.TaskName+' '+($_.Actions | ForEach-Object {$_.Execute+' '+$_.Arguments})) -match '(?i)dockflow|power.?tool|agile|wifi'} | ForEach-Object {
    $ptTask=$_;$ptInfo=Get-ScheduledTaskInfo -TaskName $ptTask.TaskName -TaskPath $ptTask.TaskPath
    [ordered]@{name=$ptTask.TaskName;taskPathSha256=(Get-PtHash $ptTask.TaskPath);state=[string]$ptTask.State;lastRunTimeUtc=$ptInfo.LastRunTime.ToUniversalTime().ToString('o');lastTaskResult=$ptInfo.LastTaskResult;actions=@($ptTask.Actions | ForEach-Object {[ordered]@{executable=[IO.Path]::GetFileName($_.Execute);argumentsSha256=(Get-PtHash $_.Arguments);entryScript=(Get-PtEntry $_.Arguments)}})}
  })
} catch {$ptReport.warnings+='SCHEDULED_TASK_DISCOVERY_UNAVAILABLE'}
try {
  $ptReport.local5432Listeners=@(Get-NetTCPConnection -LocalPort 5432 -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
    $ptOwner=Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
    [ordered]@{port=5432;ownerPid=$_.OwningProcess;ownerProcess=$ptOwner.ProcessName;addressKind=$(if ($_.LocalAddress -in @('127.0.0.1','::1')) {'loopback'} else {'other'})}
  })
} catch {$ptReport.warnings+='TCP_OWNER_DISCOVERY_UNAVAILABLE'}
try {
  $ptIds=@(& docker.exe ps -aq 2>$null)
  if ($LASTEXITCODE -ne 0) {throw 'Unavailable'}
  $ptReport.containers=@()
  if ($ptIds.Count -gt 0) {
    $ptRaw=& docker.exe inspect @ptIds 2>$null
    if ($LASTEXITCODE -ne 0) {throw 'Unavailable'}
    $ptRows=($ptRaw -join "`n") | ConvertFrom-Json
    $ptReport.containers=@($ptRows | ForEach-Object {
      $ptContainer=$_
      [ordered]@{name=$ptContainer.Name;id=$ptContainer.Id;image=$ptContainer.Image;status=$ptContainer.State.Status;startedAt=$ptContainer.State.StartedAt;pid=$ptContainer.State.Pid;restarts=$ptContainer.RestartCount;oomKilled=$ptContainer.State.OOMKilled;health=$ptContainer.State.Health.Status;composeProject=$ptContainer.Config.Labels.'com.docker.compose.project';composeService=$ptContainer.Config.Labels.'com.docker.compose.service';composeFilesSha256=(Get-PtHash $ptContainer.Config.Labels.'com.docker.compose.project.config_files');environmentNames=@($ptContainer.Config.Env | ForEach-Object {($_ -split '=',2)[0]} | Sort-Object);mounts=@($ptContainer.Mounts | ForEach-Object {[ordered]@{sourceSha256=(Get-PtHash $_.Source);destination=$_.Destination;readWrite=$_.RW}});networkNames=@($ptContainer.NetworkSettings.Networks.PSObject.Properties.Name)}
    })
  }
} catch {$ptReport.containers=@();$ptReport.warnings+='DOCKER_INVENTORY_UNAVAILABLE'}
if ($DockFlowSource) {
  try {
    $ptNames=@('package.json','package-lock.json','src\config.js','src\outbound-worker.js','docker-compose.yml','index.js')
    $ptReport.suppliedDockFlowSource=[ordered]@{rootSha256=(Get-PtHash ([IO.Path]::GetFullPath($DockFlowSource)));files=@($ptNames | ForEach-Object {$ptFile=Join-Path $DockFlowSource $_;if (Test-Path -LiteralPath $ptFile -PathType Leaf) {[ordered]@{path=$_;sha256=(Get-FileHash -LiteralPath $ptFile -Algorithm SHA256).Hash.ToLowerInvariant()}}});runningSourceMatch='UNVERIFIED: operator must privately match actual service/task/container paths and image/source provenance'}
    $ptEnv=Join-Path $DockFlowSource '.env'
    if (Test-Path -LiteralPath $ptEnv -PathType Leaf) {$ptReport.dockflowEnvironmentNames=@([IO.File]::ReadAllLines($ptEnv) | ForEach-Object {if ($_ -match '^\s*([A-Z][A-Z0-9_]*)\s*=') {$Matches[1]}} | Sort-Object -Unique)}
  } catch {$ptReport.warnings+='EXPLICIT_SOURCE_PATH_UNAVAILABLE'}
}
if ($SenderSearchRoot) {
  try {
    $ptQueue=New-Object 'System.Collections.Generic.Queue[object]';$ptQueue.Enqueue(@{path=$SenderSearchRoot;depth=0});$ptCandidates=@();$ptScanned=0;$ptFoldersScanned=0
    while ($ptQueue.Count -gt 0 -and $ptScanned -lt 500 -and $ptFoldersScanned -lt 100) {
      $ptFolder=$ptQueue.Dequeue()
      $ptFoldersScanned++
      foreach ($ptFile in @(Get-ChildItem -LiteralPath $ptFolder.path -Force -ErrorAction SilentlyContinue | Select-Object -First 1000)) {
        if ($ptFile.Attributes -band [IO.FileAttributes]::ReparsePoint) {continue}
        if ($ptFile.PSIsContainer) {if ($ptFolder.depth -lt 3 -and $ptFile.Name -notin @('node_modules','.git','data','uploads')) {$ptQueue.Enqueue(@{path=$ptFile.FullName;depth=$ptFolder.depth+1})};continue}
        if ($ptFile.Extension -notin @('.ps1','.js','.mjs','.cmd','.bat') -or $ptFile.Length -gt 1048576) {continue}
        $ptScanned++;$ptText=[IO.File]::ReadAllText($ptFile.FullName)
        if ($ptText -match '(?i)agile.?wifi|agile_wifi_reports') {$ptCandidates += [ordered]@{name=$ptFile.Name;pathSha256=(Get-PtHash $ptFile.FullName);sha256=(Get-FileHash -LiteralPath $ptFile.FullName -Algorithm SHA256).Hash.ToLowerInvariant();isActive='UNKNOWN: match to task/service/event subscription privately'}}
        if ($ptScanned -ge 500) {break}
      }
    }
    $ptReport.agileSenderSearch=[ordered]@{filesScanned=$ptScanned;maximumDepth=3;fileLimit=500;candidates=$ptCandidates;absenceProven=$false}
  } catch {$ptReport.warnings+='BOUNDED_SENDER_SEARCH_UNAVAILABLE'}
}
try {$ptReport.eventSubscriptions=@(Get-CimInstance -Namespace root/subscription -ClassName __EventFilter -ErrorAction Stop | ForEach-Object {[ordered]@{name=$_.Name;querySha256=(Get-PtHash $_.Query)}})} catch {$ptReport.warnings+='EVENT_SUBSCRIPTIONS_UNAVAILABLE_OR_NOT_PERMITTED'}
$ptReport.remainingChecks=@('Actual installed source/image/service match','Approved company DB address/version/grants and isolated restore','Existing Agile sender and forwarding route','Actual Windows worker HTTPS/authentication and resource observation','Protected Ubuntu no-op baseline and receipts/uncertain writes')
if (Test-Path -LiteralPath $Output) {throw 'Output exists. Choose a new private report path.'}
$ptDirectory=[IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Output));if (!(Test-Path -LiteralPath $ptDirectory -PathType Container)) {throw 'Create an ACL-protected private report directory first.'}
$ptJson=$ptReport | ConvertTo-Json -Depth 12
[IO.File]::WriteAllText([IO.Path]::GetFullPath($Output),$ptJson,(New-Object Text.UTF8Encoding($false)))
Write-Output 'Read-only redacted inventory saved. No services/tasks/containers changed. No match does not prove absence.'
