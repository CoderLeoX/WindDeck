#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][ValidateSet('Gui','Install')][string]$Mode,
 [Parameter(Mandatory=$true)][string]$BindingPath,
 [Parameter(Mandatory=$true)][string]$BindingSHA256
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or !$env:GH_ACTIONS_READ_TOKEN){throw 'Require disposable GitHub runner with read-only token'}
$root='https://api.github.com/repos/CoderLeoX/WindDeck'
$headers=@{Authorization=('Bearer '+$env:GH_ACTIONS_READ_TOKEN);Accept='application/vnd.github+json';'X-GitHub-Api-Version'='2022-11-28'}
if($BindingSHA256 -cnotmatch '^[0-9a-f]{64}$' -or (Get-FileHash -LiteralPath $BindingPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $BindingSHA256){throw 'Wrong immutable release binding'}
$binding=Get-Content -LiteralPath $BindingPath -Raw -Encoding UTF8 | ConvertFrom-Json
if($binding.schema -ne 1 -or $binding.version -cnotmatch '^0\.1\.0-rc\.[1-9][0-9]*$'){throw 'Invalid release binding schema/version'}
$Version=[string]$binding.version
$SourceCommit=[string]$binding.source.commit
$SourceTree=[string]$binding.source.tree
$SourceProjection=[string]$binding.source.projection
$run=[long]$binding.build.run_id
$commit=[string]$binding.build.ci_commit
if($SourceCommit -cnotmatch '^[0-9a-f]{40}$' -or $SourceTree -cnotmatch '^[0-9a-f]{40}$' -or $SourceProjection -cnotmatch '^[0-9a-f]{64}$' -or $commit -cnotmatch '^[0-9a-f]{40}$' -or $run -le 0){throw 'Malformed exact source binding'}
$rc=$Version.Substring($Version.LastIndexOf('.')+1)
$candidate=$binding.artifacts.candidate
$sourceEvidence=$binding.artifacts.source_evidence
if($candidate.name -cne "winddeck-windows-v0.1-rc${rc}-windterm-parity-candidate-unverified" -or $sourceEvidence.name -cne "winddeck-rc${rc}-windterm-parity-source-build-evidence" -or $candidate.id -eq $sourceEvidence.id){throw 'Wrong release artifact names or identity'}
if((Get-FileHash -LiteralPath $PSCommandPath -Algorithm SHA256).Hash.ToLowerInvariant() -cne $binding.scripts.verifier_sha256){throw 'Wrong exact artifact verification script'}
$env:CANDIDATE_ID=[string]$candidate.id
$env:CANDIDATE_DIGEST="sha256:$($candidate.sha256)"
$env:SOURCE_EVIDENCE_ID=[string]$sourceEvidence.id
$env:SOURCE_EVIDENCE_DIGEST="sha256:$($sourceEvidence.sha256)"
$out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
$evidence=Join-Path $env:RUNNER_TEMP 'windterm-build-evidence'
$buildEvidence=Join-Path $env:RUNNER_TEMP 'winddeck-prior-build-evidence'
New-Item -ItemType Directory -Path $out,$evidence,$buildEvidence | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Download-Exact([string]$Id,[string]$Digest,[string]$ExpectedName,[long]$Size,[string]$Destination){
 if($Id -notmatch '^[0-9]+$' -or $Digest -notmatch '^(sha256:)?[0-9a-fA-F]{64}$'){throw "Missing immutable artifact: $ExpectedName"}
 $digestValue=$Digest.ToLowerInvariant().Replace('sha256:','')
 $m=Invoke-RestMethod -Uri "$root/actions/artifacts/$Id" -Headers $headers
 if($m.id -ne [long]$Id -or $m.name -ne $ExpectedName -or $m.expired -or $Size -le 0 -or $m.size_in_bytes -ne $Size -or $m.digest -ne ('sha256:'+$digestValue) -or $m.workflow_run.id -ne $run -or $m.workflow_run.head_sha -ne $commit){throw "Artifact identity mismatch: $ExpectedName"}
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
Download-Exact $env:CANDIDATE_ID $env:CANDIDATE_DIGEST $candidate.name $candidate.bytes $out
Download-Exact $env:SOURCE_EVIDENCE_ID $env:SOURCE_EVIDENCE_DIGEST $sourceEvidence.name $sourceEvidence.bytes $buildEvidence
$src=Get-Content -LiteralPath "$buildEvidence\source.txt" -Raw
foreach($fragment in "SOURCE_COMMIT=$SourceCommit","TREE=$SourceTree","FUNCTIONAL_SOURCE_PROJECTION=$SourceProjection","CI_COMMIT=$commit"){
 if(!$src.Contains($fragment)){throw "Exact source evidence mismatch: $fragment"}
}
$testCounts=[ordered]@{'payload-test.log'=11;'ssh-unit.log'=88;'candidate-tests.log'=171;'next-enhancements.log'=88;'split-layout-lifecycle.log'=4;'template-compiler.log'=13;'workspace-connection.log'=9;'rc7-new-feature-tests.log'=41;'rc8-interaction-tests.log'=13;'rc9-recording-entry-tests.log'=13;'independent-identity.log'=12;'rc10-log-format-tests.log'=13;'rc10-session-management-tests.log'=15;'rc11-explorer-and-search-tests.log'=9;'rc12-focus-layout-tests.log'=6;'rc13-session-address-tests.log'=4;'rc13-form-focus-tests.log'=1;'rc13-navigation-tests.log'=3;'rc14-workflow-tests.log'=10}
$requiredCounts=$testCounts
$testCounts=[ordered]@{}
foreach($name in $requiredCounts.Keys){
 $property=$binding.tap.PSObject.Properties[$name]
 if(!$property -or ($property.Value -isnot [int] -and $property.Value -isnot [long]) -or $property.Value -lt $requiredCounts[$name]){throw "Missing or reduced TAP gate: $name"}
 $testCounts[$name]=[int]$property.Value
}
foreach($property in $binding.tap.PSObject.Properties){
 if($property.Name -cnotmatch '^[a-z0-9-]+\.log$' -or ($property.Value -isnot [int] -and $property.Value -isnot [long]) -or $property.Value -le 0){throw 'Malformed TAP binding'}
 if(!$testCounts.Contains($property.Name)){$testCounts[$property.Name]=[int]$property.Value}
}
foreach($name in $testCounts.Keys){
 $tap=Get-Content -LiteralPath (Join-Path $buildEvidence $name) -Raw
 foreach($line in "# tests $($testCounts[$name])","# pass $($testCounts[$name])",'# fail 0','# skipped 0'){
  if($tap -notmatch ('(?m)^'+[regex]::Escape($line)+'\r?$')){throw "Exact TAP evidence missing: $name $line"}
 }
}
if((Get-Content -LiteralPath "$buildEvidence\exact-package-version.log" -Raw) -notmatch ('(?m)^WINDDECK_PACKAGE_VERSION='+[regex]::Escape($Version)+'\r?$')){throw 'Candidate version mismatch'}
$expected=@("winddeck-${Version}-setup-x64.exe","winddeck-${Version}-portable-x64-with-crt.zip",'LICENSE-Tabby.txt','LICENSE-Clink-GPLv3.txt','CHANGES-Clink.txt','NOTICE.txt')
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
