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
$run=[long]52337509897;$commit='f0fb16ff2742fa64de1ae71a4baf781d01c43d8a'
$prior=Invoke-RestMethod -Uri "$root/actions/runs/$run" -Headers $headers
if($prior.id -ne $run -or $prior.head_sha -ne $commit -or $prior.head_branch -ne 'rc4-integrated-windows' -or $prior.status -ne 'completed' -or $prior.conclusion -ne 'failure'){throw 'Unexpected prior RC4 run'}
$build=Invoke-RestMethod -Uri "$root/actions/jobs/161872026860" -Headers $headers
$gui=Invoke-RestMethod -Uri "$root/actions/jobs/161882165675" -Headers $headers
$installation=Invoke-RestMethod -Uri "$root/actions/jobs/161882165721" -Headers $headers
if($build.conclusion -ne 'success' -or $installation.conclusion -ne 'success' -or $gui.conclusion -ne 'failure'){throw 'Prior acceptance job states mismatch'}
foreach($stepName in 'Verify exact source evidence and same immutable package','Control same runner normal DOM launch (not SSH acceptance)','Preserve independent acceptance evidence'){$step=@($gui.steps|Where-Object name -ceq $stepName);if($step.Count -ne 1 -or $step[0].conclusion -ne 'success'){throw "Prior workbench GUI gate was not green $stepName"}}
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
Download-Exact $env:CANDIDATE_ID $env:CANDIDATE_DIGEST 'winddeck-windows-v0.1-rc4-integrated-candidate-unverified' $out
Download-Exact $env:SOURCE_EVIDENCE_ID $env:SOURCE_EVIDENCE_DIGEST 'winddeck-rc4-source-build-evidence' $buildEvidence
$src=Get-Content -LiteralPath "$buildEvidence\source.txt" -Raw
foreach($fragment in "SOURCE_COMMIT=$SourceCommit","TREE=$SourceTree","FUNCTIONAL_SOURCE_PROJECTION=$SourceProjection"){
 if(!$src.Contains($fragment)){throw "Exact source evidence mismatch: $fragment"}
}
$testCounts=[ordered]@{'payload-test.log'=11;'ssh-unit.log'=$SshCount;'candidate-tests.log'=127;'next-enhancements.log'=79;'split-layout-lifecycle.log'=4;'template-compiler.log'=10;'independent-identity.log'=12}
foreach($name in $testCounts.Keys){
 $tap=Get-Content -LiteralPath (Join-Path $buildEvidence $name) -Raw
 foreach($line in "# tests $($testCounts[$name])","# pass $($testCounts[$name])",'# fail 0','# skipped 0'){
  if($tap -notmatch ('(?m)^'+[regex]::Escape($line)+'\r?$')){throw "Exact TAP evidence missing: $name $line"}
 }
}
if((Get-Content -LiteralPath "$buildEvidence\exact-package-version.log" -Raw) -notmatch 'WINDDECK_PACKAGE_VERSION=0\.1\.0-rc\.4'){throw 'Candidate version mismatch'}
$expected=@('winddeck-0.1.0-rc.4-setup-x64.exe','winddeck-0.1.0-rc.4-portable-x64-with-crt.zip','LICENSE-Tabby.txt','LICENSE-Clink-GPLv3.txt','CHANGES-Clink.txt','NOTICE.txt')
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

$priorGui=Join-Path $env:RUNNER_TEMP 'winddeck-prior-gui-evidence'
$priorInstall=Join-Path $env:RUNNER_TEMP 'winddeck-prior-install-evidence'
New-Item -ItemType Directory -Path $priorGui,$priorInstall | Out-Null
Download-Exact 18067968871 'b02cfb75f95f4d467fc49a3420ba5401d04fd2518946bd602fba0833170daf8c' 'winddeck-rc4-real-gui-evidence' $priorGui
Download-Exact 18067983626 '2ebbfdccaa20b00cc1388df90d639628a0feb8ef4750a4e6b3875e1bd043eea6' 'winddeck-rc4-real-install-evidence' $priorInstall
foreach($dir in $priorGui,$priorInstall){
 $binding=Get-Content -LiteralPath "$dir\exact-build-binding.txt" -Raw
 foreach($fragment in 'PACKAGE_ARTIFACT=18068044142',"SOURCE_COMMIT=$SourceCommit","SOURCE_TREE=$SourceTree"){
  if(!$binding.Contains($fragment)){throw 'Prior GUI/installer evidence not bound to exact package'}
 }
 if($binding -notmatch 'PACKAGE_ARCHIVE_SHA256=(?:sha256:)?b9b4e03b3c8faf5d3f62e5bbf7d33c902d330c0b2b47fc58ccb5c044d1481fef'){throw 'Prior GUI/installer digest mismatch'}
}
$workbench=Get-Content -LiteralPath "$priorGui\workbench-gui.json" -Raw | ConvertFrom-Json
$restart=Get-Content -LiteralPath "$priorGui\quickbar-restart.json" -Raw | ConvertFrom-Json
if($workbench.pass -ne $true -or !$workbench.quickbarEdit.groupAndCommandSaved -or !$workbench.quickbarEdit.cancelPreserved -or !$workbench.quickbarEdit.disabledWithoutSession -or !$workbench.quickbarEdit.foldPersisted -or !$workbench.quickbarEdit.unfoldPersisted -or $restart.pass -ne $true -or !$restart.quickbarRestarted -or $workbench.narrow.width -ne 800 -or $workbench.narrow.sidebar -ne $false -or $workbench.restored.sidebar -ne $true){throw 'Actual persisted QuickBar and workbench evidence missing'}
if((Get-Content -LiteralPath "$priorInstall\installed-result.txt" -Raw).Trim() -cne 'INSTALLED_IDENTITY_COEXISTENCE_PASS'){throw 'Prior exact install acceptance missing'}
foreach($name in 'workbench-initial.png','workbench-narrow-800.png','quickbar-editor-saved.png','quickbar-persisted-after-restart.png','workbench-gui.json','quickbar-restart.json','portable-dom-probe.log'){
 Copy-Item -LiteralPath (Join-Path $priorGui $name) -Destination (Join-Path $evidence $name)
}
Copy-Item -LiteralPath "$priorInstall\installed-result.txt" -Destination "$evidence\installed-result.txt"
@('PRIOR_RUN=52337509897','PRIOR_EXACT_GUI_EVIDENCE=18067968871','PRIOR_EXACT_INSTALL_EVIDENCE=18067983626','NO_REBUILD=true') | Set-Content -LiteralPath "$evidence\prior-validation.txt" -Encoding ASCII
