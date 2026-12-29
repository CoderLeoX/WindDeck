#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][ValidateSet('Final')][string]$Mode,
 [Parameter(Mandatory=$true)][string]$SourceCommit,
 [Parameter(Mandatory=$true)][string]$SourceTree,
 [Parameter(Mandatory=$true)][string]$SourceProjection,
 [Parameter(Mandatory=$true)][int]$SshCount
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or !$env:GH_ACTIONS_READ_TOKEN){throw 'Require disposable GitHub runner with read-only token'}
$root='https://api.github.com/repos/CoderLeoX/WindDeck'
$headers=@{Authorization=('Bearer '+$env:GH_ACTIONS_READ_TOKEN);Accept='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28'}
$run=[long]52430239986;$commit='315d21760e9a46ca5a3970142b40ad26ec790038'
$out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
$evidence=Join-Path $env:RUNNER_TEMP 'windterm-build-evidence'
$buildEvidence=Join-Path $env:RUNNER_TEMP 'winddeck-prior-build-evidence'
New-Item -ItemType Directory -Path $out,$evidence,$buildEvidence | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Download-Exact([string]$Id,[string]$Digest,[string]$ExpectedName,[string]$Destination){
 if($Id -notmatch '^[0-9]+$' -or $Digest -notmatch '^(sha256:)?[0-9a-fA-F]{64}$'){throw "Missing immutable artifact: $ExpectedName"}
 $digestValue=$Digest.ToLowerInvariant().Replace('sha256:','')
 $m=Invoke-RestMethod -Uri "$root/actions/artifacts/$Id" -Headers $headers
 if($m.id -ne [long]$Id -or $m.name -ne $ExpectedName -or $m.expired -or $m.digest -ne ('sha256:'+$digestValue) -or $m.workflow_run.id -ne $run -or $m.workflow_run.head_sha -ne $commit){throw "Artifact identity mismatch: $ExpectedName"}
 $zipPath=Join-Path $env:RUNNER_TEMP ("winddeck-exact-"+$Id+".zip")
 & curl.exe --fail --location --silent --show-error --retry 2 --header ("Authorization: Bearer "+$env:GH_ACTIONS_READ_TOKEN) --header 'Accept: application/vnd.github+json' --output $zipPath "$root/actions/artifacts/$Id/zip"
 if($LASTEXITCODE -ne 0){throw "Artifact download failed: $ExpectedName"}
 if((Get-Item -LiteralPath $zipPath).Length -ne $m.size_in_bytes -or (Get-FileHash -LiteralPath $zipPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $digestValue){throw 'Exact archive bytes mismatch'}
 $archive=[IO.Compression.ZipFile]::OpenRead($zipPath)
 try{
  foreach($entry in $archive.Entries){
   if($entry.FullName.Replace('\','/') -match '(^/|^[A-Za-z]:|(^|/)\.\.(/|$))'){throw 'Unsafe exact artifact entry'}
  }
 }finally{$archive.Dispose()}
 [IO.Compression.ZipFile]::ExtractToDirectory($zipPath,$Destination)
 Write-Host "Exact artifact $ExpectedName ID=$Id sha256=$digestValue bytes=$($m.size_in_bytes)"
}
$remoteSource=Invoke-RestMethod -Uri "$root/git/commits/$SourceCommit" -Headers $headers
if($remoteSource.sha -ne $SourceCommit -or $remoteSource.tree.sha -ne $SourceTree){throw 'Unexpected exact source tree'}
Download-Exact $env:CANDIDATE_ID $env:CANDIDATE_DIGEST 'winddeck-windows-v0.1-rc7-integrated-candidate-unverified' $out
Download-Exact $env:SOURCE_EVIDENCE_ID $env:SOURCE_EVIDENCE_DIGEST 'winddeck-rc7-source-build-evidence' $buildEvidence
$src=Get-Content -LiteralPath "$buildEvidence\source.txt" -Raw
foreach($fragment in "SOURCE_COMMIT=$SourceCommit","TREE=$SourceTree","FUNCTIONAL_SOURCE_PROJECTION=$SourceProjection","CI_COMMIT=$commit"){
 if(!$src.Contains($fragment)){throw "Exact source evidence mismatch: $fragment"}
}
$testCounts=[ordered]@{'payload-test.log'=11;'ssh-unit.log'=$SshCount;'candidate-tests.log'=164;'next-enhancements.log'=79;'split-layout-lifecycle.log'=4;'template-compiler.log'=10;'workspace-connection.log'=7;'rc7-new-feature-tests.log'=38;'independent-identity.log'=12}
foreach($name in $testCounts.Keys){
 $tap=Get-Content -LiteralPath (Join-Path $buildEvidence $name) -Raw
 foreach($line in "# tests $($testCounts[$name])","# pass $($testCounts[$name])",'# fail 0','# skipped 0'){
  if($tap -notmatch ('(?m)^'+[regex]::Escape($line)+'\r?$')){throw "Exact TAP evidence missing: $name $line"}
 }
}
if((Get-Content -LiteralPath "$buildEvidence\exact-package-version.log" -Raw) -notmatch 'WINDDECK_PACKAGE_VERSION=0\.1\.0-rc\.7'){throw 'Candidate version mismatch'}
$expected=@('winddeck-0.1.0-rc.7-setup-x64.exe','winddeck-0.1.0-rc.7-portable-x64-with-crt.zip','LICENSE-Tabby.txt','LICENSE-Clink-GPLv3.txt','CHANGES-Clink.txt','NOTICE.txt')
$manifest=@(Get-Content -LiteralPath "$out\SHA256SUMS")
if($manifest.Count -ne $expected.Count -or @(Get-ChildItem -LiteralPath $out -Recurse -File).Count -ne ($expected.Count+1)){throw 'Unexpected exact package files'}
foreach($name in $expected){
 $file=Get-Item -LiteralPath (Join-Path $out $name)
 $sha=(Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
 if($file.Length -le 0 -or $manifest -notcontains "$sha  $name"){throw "Package member mismatch: $name"}
 Write-Host "$sha  $name bytes=$($file.Length)"
}
Copy-Item -LiteralPath "$buildEvidence\source.txt" -Destination "$evidence\source.txt"
@("PACKAGE_ARTIFACT=$env:CANDIDATE_ID","PACKAGE_ARCHIVE_SHA256=$env:CANDIDATE_DIGEST","SOURCE_COMMIT=$SourceCommit","SOURCE_TREE=$SourceTree","SOURCE_TEST_COUNT=$((($testCounts.Values | Measure-Object -Sum).Sum))") | Set-Content -LiteralPath "$evidence\exact-build-binding.txt" -Encoding ASCII
# Every acceptance job is independently bound to exact immutable package.
# The manifest is fixed by the final-only workflow, never by package content.
$accepted=$env:RC7_ACCEPTANCE_MANIFEST | ConvertFrom-Json
$roles=[ordered]@{
 'gui'='winddeck-rc7-real-gui-evidence'
 'install'='winddeck-rc7-real-install-evidence'
 'sftp'='winddeck-rc7-real-sftp-evidence'
 'session-tree'='winddeck-rc7-real-session-tree-evidence'
 'sftp-completion'='winddeck-rc7-real-sftp-completion-evidence'
 'rsa-key'='winddeck-rc7-real-rsa-key-evidence'
 'rsa-fallback'='winddeck-rc7-real-rsa-fallback-evidence'
 'rsa-cancel'='winddeck-rc7-real-rsa-cancel-evidence'
 'rsa-agent-unavailable'='winddeck-rc7-real-rsa-agent-unavailable-evidence'
 'rsa-reject'='winddeck-rc7-real-rsa-reject-evidence'
 'rsa-verify-disabled'='winddeck-rc7-real-rsa-verify-disabled-evidence'
 'paste'='winddeck-rc7-real-paste-evidence'
 'xmodem-gui'='winddeck-rc7-real-xmodem-gui-evidence'
}
if(@($accepted.PSObject.Properties).Count -ne $roles.Count){throw 'Unexpected final acceptance role count'}
$dirs=@{}
foreach($role in $roles.Keys){
  $meta=$accepted.PSObject.Properties[$role].Value
  if(!$meta -or [string]$meta.run -notmatch '^[0-9]+$' -or [string]$meta.commit -notmatch '^[0-9a-f]{40}$'){throw "Invalid acceptance role metadata: $role"}
  $run=[long]$meta.run
  $commit=[string]$meta.commit
  $dir=Join-Path $env:RUNNER_TEMP ("winddeck-final-"+$role)
  New-Item -ItemType Directory -Path $dir | Out-Null
  Download-Exact ([string]$meta.id) ([string]$meta.digest) ($roles[$role]) $dir
  $dirs[$role]=$dir
  $lines=(Get-Content -LiteralPath "$dir\exact-build-binding.txt" -Raw) -split '\r?\n'
  $wantedDigest=$env:CANDIDATE_DIGEST.ToLowerInvariant().Replace('sha256:','')
  $actual=@($lines | Where-Object {$_ -cmatch '^PACKAGE_ARCHIVE_SHA256=(?:sha256:)?[a-f0-9]{64}$'})
  if($actual.Count -ne 1 -or ($actual[0] -creplace '^PACKAGE_ARCHIVE_SHA256=(?:sha256:)?','') -cne $wantedDigest){throw "Acceptance package digest mismatch: $role"}
  foreach($fragment in "PACKAGE_ARTIFACT=$env:CANDIDATE_ID","SOURCE_COMMIT=$SourceCommit","SOURCE_TREE=$SourceTree",'SOURCE_TEST_COUNT=407'){
   if($lines -cnotcontains $fragment){throw "Exact evidence binding mismatch: $role $fragment"}
  }
}
$gui=$dirs['gui'];$install=$dirs['install'];$sftp=$dirs['sftp'];$sessionTree=$dirs['session-tree'];$completion=$dirs['sftp-completion']
 $workbench=Get-Content -LiteralPath "$gui\workbench-gui.json" -Raw | ConvertFrom-Json
 $restart=Get-Content -LiteralPath "$gui\quickbar-restart.json" -Raw | ConvertFrom-Json
 $r=Get-Content -LiteralPath "$gui\package-connectivity.json" -Raw | ConvertFrom-Json
 if($workbench.pass -ne $true -or !$workbench.quickbarEdit.groupAndCommandSaved -or !$workbench.quickbarEdit.cancelPreserved -or !$workbench.quickbarEdit.disabledWithoutSession -or !$workbench.quickbarEdit.foldPersisted -or !$workbench.quickbarEdit.unfoldPersisted -or $restart.pass -ne $true -or !$restart.quickbarRestarted -or $workbench.narrow.width -ne 800 -or $workbench.narrow.sidebar -ne $false -or $workbench.restored.sidebar -ne $true){throw 'Actual persistent QuickBar/workbench evidence missing'}
 if($r.pass -ne $true -or $r.gui.layoutErrors -ne 0 -or !$r.gui.renderedEchoVerified -or !$r.gui.serialGuiEnumerationPassed -or $r.native.physicalCOMTested -ne $false -or !$r.gui.quickbarDirect.cancelledWithoutSending -or !$r.gui.quickbarDirect.confirmedSendExactlyOnce -or !$r.gui.quickbarDirect.nativeCancel.defaultCancel -or !$r.gui.receivedLog.autoStarted -or !$r.gui.receivedLog.rxExact -or !$r.gui.receivedLog.actualTabCloseDrained -or !$r.gui.receivedLog.txOnlyAbsent -or !$r.gui.receivedLog.passwordAbsent){throw 'Actual direct command/SSH logging/transport evidence missing'}
 if((Get-Content -LiteralPath "$install\installed-result.txt" -Raw).Trim() -cne 'INSTALLED_IDENTITY_COEXISTENCE_PASS'){throw 'Actual clean installer evidence missing'}
 foreach($name in 'workbench-initial.png','workbench-narrow-800.png','workbench-connected-ssh.png','quickbar-editor-saved.png','quickbar-persisted-after-restart.png','workbench-gui.json','quickbar-restart.json','package-connectivity.json'){
  Copy-Item -LiteralPath (Join-Path $gui $name) -Destination (Join-Path $evidence $name)
 }
 $s=Get-Content -LiteralPath "$sftp\sftp-connectivity.json" -Raw | ConvertFrom-Json
 if(!$s.gui.sftp.reconnectHostKeyVerified -or !$s.pass -or $s.gui.layoutErrors -ne 0 -or !$s.gui.sftp.pass -or !$s.gui.sftp.actualTwoShells -or !$s.gui.sftp.cancelNoWrites -or !$s.gui.sftp.remoteCollisionPreserved -or !$s.gui.sftp.localCollisionPreserved -or $s.gui.sftp.uploadedBytes -ne 135789 -or $s.gui.sftp.downloadedBytes -ne 301031 -or $s.gui.sftp.disconnected.disconnectEnabled -ne $false -or $s.gui.sftp.reconnected.disconnectEnabled -ne $true){throw 'Actual SFTP/connection evidence missing'}
 if(($s.gui.sftp.transferEvents -join ',') -ne 'sftp-write:remote-collision.bin:exclusive=true,sftp-write:upload-copy.bin:exclusive=true,sftp-read:remote-source.bin' -or $s.gui.sftp.uploadSha256 -ne '5b2e907048ea2dfaaafdee8733b792ce1613c090f3c5bbc058fb9f7002d03928' -or $s.gui.sftp.downloadSha256 -ne '49b85825b94c3a1aa8a8c49f34cfccb46db1b517cee91ef35df8cb9a2f5a39db'){throw 'Exact SFTP data/peer evidence mismatch'}


$serial=Get-Content -LiteralPath "$gui\serial-profile-gui.json" -Raw | ConvertFrom-Json
if(!$serial.pass -or !$serial.syntheticNativeBoundary -or $serial.physicalSerialOpenTested -ne $false -or $serial.physicalSerialRxTxTested -ne $false -or !$serial.delayedEnumerationManualInput -or !$serial.cancelledEditorNotSaved -or !$serial.cancelAfterPortNoOpen -or !$serial.syntheticNativeErrorsRendered -or !$serial.savedAskFieldsUnchanged -or !$serial.emptyEnumerationManualInput -or !$serial.explicitEmptyVsFailedEnumeration -or !$serial.portSelectionNotPersisted){throw 'Actual serial configuration guards not verified'}
foreach($n in 'uploadCancel','uploadCollision','upload','downloadCancel','downloadCollision','download') {if(!$s.gui.sftp.controls.$n.pass -or !$s.gui.sftp.controls.$n.defaultCancel){throw "Missing native SFTP confirmation evidence: $n"}}
$normal=Get-Content -LiteralPath "$sessionTree\session-tree-gui.json" -Raw | ConvertFrom-Json
$restartTree=Get-Content -LiteralPath "$sessionTree\session-tree-restart.json" -Raw | ConvertFrom-Json
if(!$normal.checks.trustedKeyboardNavigationNoLaunch -or !$normal.checks.keyboardSearchCaretPreserved -or !$normal.checks.keyboardImeScoped -or !$normal.checks.focusedRowEnterExactLoopback -or !$normal.pass -or !$restartTree.pass -or $normal.exceptions -ne 0 -or $restartTree.exceptions -ne 0 -or !$restartTree.checks.actualNewProcessPersistence -or $normal.ownerPid -eq $restartTree.ownerPid -or $normal.rendererPid -eq $restartTree.rendererPid -or @($normal.checks.PSObject.Properties|Where-Object Value -ne $true).Count){throw 'Actual session tree and new process persistence not verified'}
$ce=Get-Content -LiteralPath "$completion\sftp-completion-gui.json" -Raw | ConvertFrom-Json
$cs=Get-Content -LiteralPath "$completion\sftp-completion-connectivity.json" -Raw | ConvertFrom-Json
if(!$cs.gui.sftp.reconnectHostKeyVerified -or !$cs.pass -or !$cs.gui.sftp.completion.pass -or !$ce.pass -or $ce.zeroUploadPending.progress -ne 0 -or $ce.zeroUploadPending.tone -ne 'info' -or $ce.zeroDownloadPending.progress -ne 0 -or $ce.zeroDownloadPending.tone -ne 'info' -or $ce.zeroUploadSuccess.progress -ne 100 -or $ce.zeroUploadSuccess.tone -ne 'success' -or $ce.zeroDownloadSuccess.progress -ne 100 -or $ce.zeroDownloadSuccess.tone -ne 'success' -or $ce.lastBlockPending.progress -ne 99 -or $ce.lastBlockPending.tone -ne 'info' -or !$ce.cancelNoticeNamesDestination -or $ce.failedTransfer.progress -ne 99 -or $ce.failedTransfer.tone -ne 'danger' -or $ce.partialBytes -ne 32 -or !$ce.partialRetained -or !$ce.exclusiveCollisionPreserved -or $ce.remoteCloseFailureTested -ne $false){throw 'Actual SFTP completion semantics not verified'}
foreach($scenario in 'key','fallback','cancel','agent-unavailable','reject','verify-disabled'){
  $dir=$dirs[('rsa-'+$scenario)]
  $report=Get-Content -LiteralPath "$dir\rsa-$scenario-evidence.json" -Raw | ConvertFrom-Json
  $rs=$report.gui.rsa
  if(!$report.pass -or !$rs.pass -or $rs.scenario -ne $scenario -or !$report.identity.normal -or !$report.identity.isolated -or $report.gui.layoutErrors -ne 0 -or $report.native.physicalCOMTested -ne $false){throw "Actual RSA case evidence not verified: $scenario"}
  if($scenario -in @('key','fallback','agent-unavailable','verify-disabled') -and (!$rs.actualShell -or !$rs.visibleEcho -or !$report.loopbackSSHVerified -or $rs.events -notcontains 'authenticated-shell' -or $rs.events -notcontains 'nonce-echoed')){throw "Missing actual peer shell: $scenario"}
  if($scenario -eq 'key' -and ($rs.events -notcontains 'publickey-algorithm:rsa-sha2-512' -or $rs.events -notcontains 'matching-publickey' -or $rs.events -contains 'password-auth')){throw 'Real synthetic RSA SHA2-512 not proven'}
  if($scenario -in @('fallback','agent-unavailable','verify-disabled') -and $rs.events -notcontains 'password-auth'){throw "Explicit password fallback not proven: $scenario"}
  if($scenario -eq 'cancel' -and (!$rs.noRetry -or $rs.events -contains 'authenticated-shell')){throw 'Cancel no retry/no shell not proven'}
  if($scenario -eq 'reject' -and (!$rs.hostKeyRejected -or $rs.events -contains 'authenticated-shell')){throw 'Rejected host no shell not proven'}
}
$paste=Get-Content -LiteralPath (Join-Path $dirs['paste'] 'paste-package-evidence.json') -Raw | ConvertFrom-Json
$c=$paste.gui.clipboard
if(!$paste.pass -or !$paste.identity.normal -or !$paste.identity.isolated -or !$paste.programScopedOutboundBlocked -or !$paste.gui.pass -or $paste.gui.layoutErrors -ne 0 -or !$paste.gui.syntheticLoopbackOnly -or $paste.gui.physicalDevice -ne $false -or !$c.actualWindowsClipboard -or !$c.keyboard -or !$c.rightClick -or !$c.nativeCancelNoTX -or !$c.nativeCloseNoTX -or !$c.approvedExactlyOnce -or !$c.bracketedBytesExact -or !$c.singleLine -or !$c.disconnectNoTX -or !$c.newSessionNoStaleTX -or !$c.recoveryTX -or !$paste.gui.cli.actualPackagedProcess -or !$paste.gui.cli.actualWrappedTarget -or !$paste.gui.cli.cancelNoTX -or !$paste.gui.cli.approveExactTX){throw 'Actual clipboard and CLI paste evidence missing'}
if($paste.gui.cli.activeTargetChangeVerified -ne $true -or $paste.gui.cli.activeTargetAwayBackVerified -ne $true){throw 'Actual CLI away-and-back native confirmation evidence missing'}
$xreport=Get-Content -LiteralPath (Join-Path $dirs['xmodem-gui'] 'package-connectivity.json') -Raw | ConvertFrom-Json
$x=$xreport.gui.xmodem1k
if(!$x.uniquePortAutoSelected -or !$xreport.pass -or !$xreport.identity.normal -or !$xreport.identity.isolated -or $xreport.gui.layoutErrors -ne 0 -or !$x.pass -or !$x.syntheticNativeBoundary -or $x.physicalSerialOpenTested -ne $false -or $x.physicalSerialRxTxTested -ne $false -or !$x.default128 -or !$x.disconnectReset128 -or !$x.crc.reset128 -or !$x.checksum.reset128 -or ($x.crc.frames -join ',') -ne '1024,128' -or ($x.checksum.frames -join ',') -ne '128,128,128,128,128,128,128,128,128' -or $x.crc.payloadSha256 -ne $x.fixturePayloadSha256 -or $x.checksum.payloadSha256 -ne $x.fixturePayloadSha256){throw 'Actual XMODEM-1K GUI synthetic peer evidence missing'}
# Preserve only synthetic test screenshots and structured evidence; no config/credentials/peer states.
foreach($role in $roles.Keys){
  $target=Join-Path $evidence $role
  New-Item -ItemType Directory -Path $target | Out-Null
  Get-ChildItem -LiteralPath $dirs[$role] -File | Where-Object {
    $_.Name -match '^(?:workbench-|quickbar-|sftp-|serial-profile-|session-tree-|rsa-|paste-|xmodem-|package-connectivity|package-feature-evidence|exact-build-binding)' -and $_.Extension -in @('.png','.json','.txt') -and $_.Name -notmatch 'diagnostic|failed|failure|peer-state|config'
  } | Copy-Item -Destination $target
}
"RC7_VERIFIED_SOURCE_AND_PACKAGED_WINDOWS_ACCEPTANCE_PASS" | Set-Content -LiteralPath "$evidence\rc7-final-result.txt" -Encoding ASCII
"Source tests 407/407. Exact Windows package: normal workbench, SSH synthetic auth/echo, explicit RSA SHA2-512 and cancellation paths, installed coexistence, synthetic serial GUI, SFTP no-clobber/close progress/partial failure, session-tree keyboard/persistence, actual clipboard/packaged CLI confirmation, XMODEM-1K opt-in and checksum compatibility on synthetic serial peer. No physical serial RX/TX, long-duration system test or remote CLOSE error injection claimed." | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
