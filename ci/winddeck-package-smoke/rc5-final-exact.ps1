#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][ValidateSet('Gui','Install','Final')][string]$Mode,
 [Parameter(Mandatory=$true)][string]$SourceCommit,
 [Parameter(Mandatory=$true)][string]$SourceTree,
 [Parameter(Mandatory=$true)][string]$SourceProjection,
 [Parameter(Mandatory=$true)][int]$SshCount
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or !$env:GH_ACTIONS_READ_TOKEN){throw 'Require disposable GitHub runner with read-only token'}
$root='https://api.github.com/repos/CoderLeoX/WindDeck'
$headers=@{Authorization=('Bearer '+$env:GH_ACTIONS_READ_TOKEN);Accept='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28'}
$run=[long]52346364472;$commit='169854433b56d32101f30f8aeaa619661bffd39a'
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
Download-Exact $env:CANDIDATE_ID $env:CANDIDATE_DIGEST 'winddeck-windows-v0.1-rc5-integrated-candidate-unverified' $out
Download-Exact $env:SOURCE_EVIDENCE_ID $env:SOURCE_EVIDENCE_DIGEST 'winddeck-rc5-source-build-evidence' $buildEvidence
$src=Get-Content -LiteralPath "$buildEvidence\source.txt" -Raw
foreach($fragment in "SOURCE_COMMIT=$SourceCommit","TREE=$SourceTree","FUNCTIONAL_SOURCE_PROJECTION=$SourceProjection"){
 if(!$src.Contains($fragment)){throw "Exact source evidence mismatch: $fragment"}
}
$testCounts=[ordered]@{'payload-test.log'=11;'ssh-unit.log'=$SshCount;'candidate-tests.log'=127;'next-enhancements.log'=79;'split-layout-lifecycle.log'=4;'template-compiler.log'=10;'workspace-connection.log'=7;'independent-identity.log'=12}
foreach($name in $testCounts.Keys){
 $tap=Get-Content -LiteralPath (Join-Path $buildEvidence $name) -Raw
 foreach($line in "# tests $($testCounts[$name])","# pass $($testCounts[$name])",'# fail 0','# skipped 0'){
  if($tap -notmatch ('(?m)^'+[regex]::Escape($line)+'\r?$')){throw "Exact TAP evidence missing: $name $line"}
 }
}
if((Get-Content -LiteralPath "$buildEvidence\exact-package-version.log" -Raw) -notmatch 'WINDDECK_PACKAGE_VERSION=0\.1\.0-rc\.5'){throw 'Candidate version mismatch'}
$expected=@('winddeck-0.1.0-rc.5-setup-x64.exe','winddeck-0.1.0-rc.5-portable-x64-with-crt.zip','LICENSE-Tabby.txt','LICENSE-Clink-GPLv3.txt','CHANGES-Clink.txt','NOTICE.txt')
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
if($Mode -eq 'Final'){
 $gui=Join-Path $env:RUNNER_TEMP 'winddeck-prior-gui'
 $install=Join-Path $env:RUNNER_TEMP 'winddeck-prior-install'
 $sftp=Join-Path $env:RUNNER_TEMP 'winddeck-prior-sftp'
 New-Item -ItemType Directory -Path $gui,$install,$sftp | Out-Null
 Download-Exact $env:GUI_EVIDENCE_ID $env:GUI_EVIDENCE_DIGEST 'winddeck-rc5-real-gui-evidence' $gui
 $run=[long]52349465766;$commit='e4c2fc866670447c2d96e503f94bf13bf72e7592'
 Download-Exact $env:INSTALL_EVIDENCE_ID $env:INSTALL_EVIDENCE_DIGEST 'winddeck-rc5-real-install-evidence' $install
 Download-Exact $env:SFTP_EVIDENCE_ID $env:SFTP_EVIDENCE_DIGEST 'winddeck-rc5-real-sftp-evidence' $sftp
 foreach($dir in $gui,$install,$sftp){
  $binding=Get-Content -LiteralPath "$dir\exact-build-binding.txt" -Raw
  $lines=$binding -split '\r?\n'
  $wantedDigest=$env:CANDIDATE_DIGEST.ToLowerInvariant().Replace('sha256:','')
  $actualDigest=@($lines | Where-Object {$_ -cmatch '^PACKAGE_ARCHIVE_SHA256=(?:sha256:)?[a-f0-9]{64}$'})
  if($actualDigest.Count -ne 1 -or ($actualDigest[0] -creplace '^PACKAGE_ARCHIVE_SHA256=(?:sha256:)?','') -cne $wantedDigest){throw "Evidence digest mismatch: $dir"}
  foreach($fragment in "PACKAGE_ARTIFACT=$env:CANDIDATE_ID","SOURCE_COMMIT=$SourceCommit","SOURCE_TREE=$SourceTree",'SOURCE_TEST_COUNT=315'){
   if($lines -cnotcontains $fragment){throw "Exact evidence binding mismatch: $dir $fragment"}
  }
 }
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
 if(!$s.pass -or $s.gui.layoutErrors -ne 0 -or !$s.gui.sftp.pass -or !$s.gui.sftp.actualTwoShells -or !$s.gui.sftp.cancelNoWrites -or !$s.gui.sftp.remoteCollisionPreserved -or !$s.gui.sftp.localCollisionPreserved -or $s.gui.sftp.uploadedBytes -ne 135789 -or $s.gui.sftp.downloadedBytes -ne 301031 -or $s.gui.sftp.disconnected.disconnectEnabled -ne $false -or $s.gui.sftp.reconnected.disconnectEnabled -ne $true){throw 'Actual SFTP/connection evidence missing'}
 if(($s.gui.sftp.transferEvents -join ',') -ne 'sftp-write:remote-collision.bin:exclusive=true,sftp-write:upload-copy.bin:exclusive=true,sftp-read:remote-source.bin' -or $s.gui.sftp.uploadSha256 -ne '5b2e907048ea2dfaaafdee8733b792ce1613c090f3c5bbc058fb9f7002d03928' -or $s.gui.sftp.downloadSha256 -ne '49b85825b94c3a1aa8a8c49f34cfccb46db1b517cee91ef35df8cb9a2f5a39db'){throw 'Exact SFTP data/peer evidence mismatch'}
 foreach($n in 'uploadCancel','uploadCollision','upload','downloadCancel','downloadCollision','download') {if(!$s.gui.sftp.controls.$n.pass -or !$s.gui.sftp.controls.$n.defaultCancel){throw "Missing native SFTP confirmation evidence: $n"}}
 foreach($n in 'sftp-two-pane.png','sftp-connectivity.json','sftp-feature-evidence.json'){Copy-Item -LiteralPath (Join-Path $sftp $n) -Destination (Join-Path $evidence $n)}
 Copy-Item -LiteralPath "$install\installed-result.txt" -Destination "$evidence\installed-result.txt"
 'FINAL_EXACT_GUI_LOGGING_QUICKBAR_SFTP_CONNECTION_INSTALL_PASS' | Set-Content -LiteralPath "$evidence\final-result.txt" -Encoding ASCII
}
