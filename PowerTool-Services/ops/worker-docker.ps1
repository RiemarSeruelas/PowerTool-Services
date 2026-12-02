# Windows PowerShell 5.1+. Only this dedicated Compose project may be mutated.
[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('Build','Config','Preflight','Start','Verify','Stop','Snapshot','AssertUnchanged','SaveRollback','Rollback')][string]$Action,
  [string]$PrivateDirectory='C:\PowerTool\private',
  [string]$ImageTag,
  [string]$Report,
  [string]$Approval,
  [string]$RollbackFile
)
$ErrorActionPreference='Stop'
Set-StrictMode -Version 1
$ptRoot=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$ptPrivate=[IO.Path]::GetFullPath($PrivateDirectory)
$ptCompose=Join-Path $ptRoot 'compose.worker.yml'
$ptPrivateCompose=Join-Path $ptPrivate 'docker.env'
$ptOldTag=$env:PT_WORKER_IMAGE_TAG

function Pt-Outside([string]$File) {
  $p=[IO.Path]::GetFullPath($File)
  return !($p.Equals($ptRoot,[StringComparison]::OrdinalIgnoreCase) -or $p.StartsWith($ptRoot.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase))
}
function Pt-Hash([string]$Text) {
  $h=[Security.Cryptography.SHA256]::Create()
  try {return ([BitConverter]::ToString($h.ComputeHash([Text.Encoding]::UTF8.GetBytes($Text)))).Replace('-','').ToLowerInvariant()} finally {$h.Dispose()}
}
function Pt-PrivateAcl([string]$File) {
  if (!(Pt-Outside $File)) {throw 'PRIVATE_PATH_MUST_BE_OUTSIDE_SOURCE'}
  $acl=Get-Acl -LiteralPath $File
  $me=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  foreach ($rule in $acl.Access) {
    if ($rule.AccessControlType -eq 'Allow') {
      $sid=$rule.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value
      if ($sid -notin @($me,'S-1-5-18','S-1-5-32-544')) {throw 'PRIVATE_ACL_REVIEW_REQUIRED'}
    }
  }
}
function Pt-Run([string[]]$Arguments) {
  # PS 5.1 can turn native stderr into error records even on a successful build.
  $priorPreference=$ErrorActionPreference
  try {$ErrorActionPreference='Continue';$result=@(& docker.exe @Arguments 2>$null);$ptExit=$LASTEXITCODE}
  finally {$ErrorActionPreference=$priorPreference}
  if ($ptExit -ne 0) {throw 'DOCKER_COMMAND_FAILED_REVIEW_LOCALLY_WITHOUT_SHARING_PRIVATE_CONFIG'}
  return ($result -join "`n")
}
function Pt-Compose([string[]]$Arguments) {
  return Pt-Run (@('compose','--project-name','powertool-services','--env-file',$ptPrivateCompose,'-f',$ptCompose)+$Arguments)
}
function Pt-Source {
  $manifest=Get-Content -LiteralPath (Join-Path $ptRoot 'FILE-MANIFEST.json') -Raw | ConvertFrom-Json
  foreach ($f in $manifest.files) {
    $p=[IO.Path]::GetFullPath((Join-Path $ptRoot $f.path))
    if (!$p.StartsWith($ptRoot+'\',[StringComparison]::OrdinalIgnoreCase) -or ((Get-Item -LiteralPath $p).Attributes -band [IO.FileAttributes]::ReparsePoint)) {throw 'SOURCE_PATH_REJECTED'}
    if ((Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() -ne $f.sha256) {throw 'SOURCE_HASH_MISMATCH'}
  }
  if (Test-Path -LiteralPath (Join-Path $ptRoot '.env')) {throw 'PROJECT_ENV_REJECTED'}
}
function Pt-Containers {
  $ids=(Pt-Run @('ps','-aq')) -split '\s+' | Where-Object {$_}
  if (!$ids) {return @()}
  $raw=Pt-Run (@('inspect')+@($ids))
  # All inspect data stays in memory. Only hashes and selected lifecycle fields leave it.
  return @($raw | ConvertFrom-Json)
}
function Pt-OtherSnapshot {
  return @(Pt-Containers | Where-Object {$_.Config.Labels.'com.docker.compose.project' -ne 'powertool-services'} | Sort-Object Id | ForEach-Object {
    [ordered]@{id=$_.Id;image=$_.Image;status=$_.State.Status;startedAt=$_.State.StartedAt;pid=$_.State.Pid;restarts=$_.RestartCount;configHash=(Pt-Hash ($_.Config | ConvertTo-Json -Depth 40 -Compress));hostHash=(Pt-Hash ($_.HostConfig | ConvertTo-Json -Depth 40 -Compress));mountHash=(Pt-Hash ($_.Mounts | ConvertTo-Json -Depth 20 -Compress));networks=@($_.NetworkSettings.Networks.PSObject.Properties.Name | Sort-Object)}
  })
}
function Pt-ImageId {
  return (Pt-Run @('image','inspect',('powertool-services-worker:'+$env:PT_WORKER_IMAGE_TAG),'--format','{{.Id}}')).Trim()
}
function Pt-CaHashes {
  return @(Get-ChildItem -LiteralPath $settings['PT_WORKER_CA_DIR'] -File | Sort-Object Name | ForEach-Object {[ordered]@{name=$_.Name;sha256=(Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}})
}
function Pt-Approval([string]$File,[string]$ExpectedImage) {
  if (!$File) {throw 'REVIEWED_PRIVATE_APPROVAL_REQUIRED'}
  Pt-PrivateAcl $File
  $a=Get-Content -LiteralPath $File -Raw | ConvertFrom-Json
  $sha=(Get-FileHash -LiteralPath (Join-Path $ptRoot 'FILE-MANIFEST.json') -Algorithm SHA256).Hash.ToLowerInvariant()
  $age=([DateTime]::UtcNow-([DateTime]::Parse($a.reviewedAtUtc).ToUniversalTime())).TotalHours
  if ($a.status -ne 'GO' -or $a.sourceManifestSha256 -ne $sha -or $a.imageId -ne $ExpectedImage -or $age -lt 0 -or $age -ge 24 -or @($a.evidenceReferences).Count -eq 0) {throw 'REVIEW_APPROVAL_INVALID_OR_STALE'}
  foreach ($g in @('actualSourceAndOtherServicesBaselineSaved','noDuplicatePowerToolWorker','approvedDatabaseAddressAndSecurityModeMatched','databaseTransportPolicyApproved','schemaAndLeastPrivilegeGrantsReviewed','backupAndIsolatedRestoreVerified','pendingAndUncertainOperationsReconciled','dockerStagingAndReplayPassed','approvedBridgeAndKeyReviewed','resourceLimitsAndCaMountVerified','operatorAuthorizedActivation')) {
    if ($a.$g -ne $true) {throw 'ACTIVATION_GATE_INCOMPLETE'}
  }
}
function Pt-WritePrivate([string]$File,$Value) {
  if (!$File -or !(Pt-Outside $File) -or (Test-Path -LiteralPath $File)) {throw 'NEW_PRIVATE_REPORT_PATH_REQUIRED'}
  Pt-PrivateAcl ([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($File)))
  [IO.File]::WriteAllText([IO.Path]::GetFullPath($File),($Value | ConvertTo-Json -Depth 30),(New-Object Text.UTF8Encoding($false)))
  Pt-PrivateAcl $File
}
function Pt-OnlyWorker {
  $own=@(Pt-Containers | Where-Object {$_.Config.Labels.'com.docker.compose.project' -eq 'powertool-services'})
  if (@($own | Where-Object {$_.Config.Labels.'com.docker.compose.service' -ne 'worker'}).Count -gt 0) {throw 'COMPOSE_PROJECT_COLLISION'}
  return $own
}
try {
  $null=Get-Command docker.exe -ErrorAction Stop
  foreach ($n in @('COMPOSE_FILE','COMPOSE_PROFILES','COMPOSE_PROJECT_NAME','DOCKER_HOST','DOCKER_CONTEXT','DOCKER_TLS_VERIFY','DOCKER_CERT_PATH','PT_WORKER_ENV_FILE','PT_WORKER_CA_DIR','PT_WORKER_IMAGE_TAG')) {
    if ([Environment]::GetEnvironmentVariable($n,'Process')) {throw 'INHERITED_COMPOSE_OVERRIDE_REVIEW_REQUIRED'}
  }
  Pt-PrivateAcl $ptPrivate;Pt-PrivateAcl $ptPrivateCompose
  $settings=@{}
  foreach ($line in [IO.File]::ReadAllLines($ptPrivateCompose)) {
    if (!$line.Trim() -or $line.TrimStart().StartsWith('#')) {continue}
    if ($line -notmatch '^(PT_WORKER_ENV_FILE|PT_WORKER_CA_DIR|PT_WORKER_IMAGE_TAG)=([^\r\n]+)$' -or $settings.ContainsKey($Matches[1])) {throw 'PRIVATE_COMPOSE_FORMAT_INVALID'}
    $settings[$Matches[1]]=$Matches[2].Trim()
  }
  if ($settings.Count -ne 3) {throw 'PRIVATE_COMPOSE_SETTINGS_REQUIRED'}
  Pt-PrivateAcl $settings['PT_WORKER_ENV_FILE'];Pt-PrivateAcl $settings['PT_WORKER_CA_DIR']
  foreach ($f in Get-ChildItem -LiteralPath $settings['PT_WORKER_CA_DIR'] -File) {Pt-PrivateAcl $f.FullName}
  if (!$ImageTag) {$ImageTag=$settings['PT_WORKER_IMAGE_TAG']}
  if ($ImageTag -notmatch '^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,100}$') {throw 'IMAGE_TAG_INVALID'}
  $env:PT_WORKER_IMAGE_TAG=$ImageTag
  $endpoint=(Pt-Run @('context','inspect','--format','{{.Endpoints.docker.Host}}')).Trim()
  if (!$endpoint.StartsWith('npipe://',[StringComparison]::OrdinalIgnoreCase)) {throw 'LOCAL_WINDOWS_DOCKER_NAMED_PIPE_REQUIRED_NO_REMOTE_DAEMON_ALLOWED'}
  if ((Pt-Run @('info','--format','{{.OSType}}')).Trim() -ne 'linux') {throw 'EXISTING_LINUX_DOCKER_ENGINE_REQUIRED_DO_NOT_SWITCH_OR_RESTART_ENGINE'}
  Pt-Source
  $cfg=(Pt-Compose @('config','--format','json')) | ConvertFrom-Json
  if ($cfg.name -ne 'powertool-services' -or @($cfg.services.PSObject.Properties).Count -ne 1 -or !$cfg.services.worker) {throw 'WORKER_ONLY_PROJECT_REQUIRED'}
  switch ($Action) {
    'Build' {
      $existing=Pt-Run @('image','ls','--quiet','--filter',('reference=powertool-services-worker:'+$ImageTag))
      if ($existing.Trim()) {throw 'IMMUTABLE_IMAGE_TAG_ALREADY_EXISTS_USE_CONFIG_OR_A_NEW_REVIEWED_TAG'}
      Write-Output (Pt-Compose @('build','worker'));Write-Output ('Built worker image: '+(Pt-ImageId));break
    }
    'Config' {$null=Pt-ImageId;Write-Output (Pt-Compose @('run','--rm','--no-deps','--pull','never','worker','node','docker-worker/entry.mjs','--check-config'));break}
    'Preflight' {$null=Pt-ImageId;Write-Output (Pt-Compose @('run','--rm','--no-deps','--pull','never','worker','node','docker-worker/check.mjs','--network','--database'));break}
    'Snapshot' {Pt-WritePrivate $Report ([ordered]@{format=1;otherContainers=@(Pt-OtherSnapshot)});Write-Output 'Private baseline saved; no other project changed.';break}
    'AssertUnchanged' {
      Pt-PrivateAcl $Report;$before=Get-Content -LiteralPath $Report -Raw | ConvertFrom-Json
      $after=@(Pt-OtherSnapshot)
      if ((@($before.otherContainers) | ConvertTo-Json -Depth 30 -Compress) -ne ($after | ConvertTo-Json -Depth 30 -Compress)) {throw 'OTHER_CONTAINER_BASELINE_CHANGED_REVIEW_WITHOUT_RESTARTING_ANYTHING'}
      Write-Output 'Other Docker containers match their saved baseline.';break
    }
    'Start' {
      $id=Pt-ImageId;Pt-Approval $Approval $id;$null=Pt-OnlyWorker
      Write-Output (Pt-Compose @('up','-d','--no-deps','--no-build','--pull','never','worker'));break
    }
    'Stop' {$null=Pt-OnlyWorker;Write-Output (Pt-Compose @('stop','-t','45','worker'));break}
    'Verify' {
      $rows=@(Pt-OnlyWorker | Where-Object {$_.State.Status -eq 'running'})
      if ($rows.Count -ne 1) {throw 'EXACTLY_ONE_RUNNING_WORKER_REQUIRED'}
      $w=$rows[0];$h=$w.HostConfig
      $portCount=0;if ($null -ne $h.PortBindings) {$portCount=@($h.PortBindings.PSObject.Properties).Count}
      $safe=[ordered]@{project='powertool-services';image=$w.Image;matchesSelectedImage=($w.Image -eq (Pt-ImageId));status=$w.State.Status;health=$w.State.Health.Status;restarts=$w.RestartCount;oomKilled=$w.State.OOMKilled;memoryBytes=$h.Memory;swapTotalBytes=$h.MemorySwap;nanoCpus=$h.NanoCpus;readOnly=$h.ReadonlyRootfs;user=$w.Config.User;restart=$h.RestartPolicy.Name;publishedPorts=$portCount}
      $safe | ConvertTo-Json
      if (!$safe.matchesSelectedImage -or $safe.health -ne 'healthy' -or $safe.oomKilled -or $safe.memoryBytes -ne 536870912 -or $safe.swapTotalBytes -ne 536870912 -or $safe.nanoCpus -ne 500000000 -or !$safe.readOnly -or $safe.user -ne '1000:1000' -or $safe.restart -ne 'unless-stopped' -or $safe.publishedPorts -ne 0) {throw 'WORKER_RUNTIME_VERIFICATION_FAILED'}
      break
    }
    'SaveRollback' {
      $rows=@(Pt-OnlyWorker | Where-Object {$_.State.Status -eq 'running'})
      if ($rows.Count -ne 1 -or $rows[0].State.Health.Status -ne 'healthy') {throw 'HEALTHY_CURRENT_DOCKER_WORKER_REQUIRED'}
      $tag='rollback-'+[DateTime]::UtcNow.ToString('yyyyMMddTHHmmssZ')
      $null=Pt-Run @('image','tag',$rows[0].Image,('powertool-services-worker:'+$tag))
      Pt-WritePrivate $RollbackFile ([ordered]@{format=1;imageId=$rows[0].Image;imageTag=$tag;sourceManifestSha256=(Get-FileHash -LiteralPath (Join-Path $ptRoot 'FILE-MANIFEST.json') -Algorithm SHA256).Hash.ToLowerInvariant();workerEnvSha256=(Get-FileHash -LiteralPath $settings['PT_WORKER_ENV_FILE'] -Algorithm SHA256).Hash.ToLowerInvariant();caFiles=@(Pt-CaHashes);sourceDirectory=$ptRoot})
      Write-Output 'Rollback image retained; private rollback record saved. Preserve this source directory and private settings.';break
    }
    'Rollback' {
      Pt-PrivateAcl $RollbackFile;$saved=Get-Content -LiteralPath $RollbackFile -Raw | ConvertFrom-Json
      if ($saved.imageTag -notmatch '^rollback-[0-9]{8}T[0-9]{6}Z$') {throw 'ROLLBACK_RECORD_INVALID'}
      $env:PT_WORKER_IMAGE_TAG=$saved.imageTag
      if ((@($saved.caFiles) | ConvertTo-Json -Depth 8 -Compress) -ne (@(Pt-CaHashes) | ConvertTo-Json -Depth 8 -Compress)) {throw 'EXACT_ROLLBACK_CA_FILES_REQUIRED'}
      if ((Pt-ImageId) -ne $saved.imageId -or (Get-FileHash -LiteralPath (Join-Path $ptRoot 'FILE-MANIFEST.json') -Algorithm SHA256).Hash.ToLowerInvariant() -ne $saved.sourceManifestSha256 -or (Get-FileHash -LiteralPath $settings['PT_WORKER_ENV_FILE'] -Algorithm SHA256).Hash.ToLowerInvariant() -ne $saved.workerEnvSha256) {throw 'EXACT_ROLLBACK_SOURCE_IMAGE_AND_PRIVATE_CONFIG_REQUIRED'}
      Pt-Approval $Approval $saved.imageId;$null=Pt-OnlyWorker
      Write-Output (Pt-Compose @('up','-d','--no-deps','--no-build','--pull','never','worker'));break
    }
  }
} catch {
  # Errors from commands/config are intentionally not echoed with private values.
  $code=[string]$_.Exception.Message
  if ($code -notmatch '^[A-Z0-9_]{3,150}$') {$code='WORKER_DOCKER_CHECK_FAILED_REVIEW_PRIVATELY'}
  Write-Error $code
  exit 1
} finally {$env:PT_WORKER_IMAGE_TAG=$ptOldTag}
