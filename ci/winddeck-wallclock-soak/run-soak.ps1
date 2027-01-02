#requires -Version 5.1
param([Parameter(Mandatory=$true)][ValidateSet(90000,3600000)][int]$DurationMs,[Parameter(Mandatory=$true)][ValidateSet('preflight','throughput-60min')][string]$Label)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Require disposable CI runner'}
$out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
$evidence=Join-Path (Join-Path $env:RUNNER_TEMP 'windterm-build-evidence') $Label
New-Item -ItemType Directory -Path $evidence | Out-Null
$archive=@(Get-ChildItem $out -File -Filter '*-portable-x64-with-crt.zip')
if($archive.Count -ne 1 -or (Get-FileHash -LiteralPath $archive[0].FullName -Algorithm SHA256).Hash -ne 'c95b2cc5cb72cb34659c87ae7eb7a7fd136d380b65585dfd6f73b063ef1aa26b'){throw 'Unexpected immutable portable archive'}
$extract=Join-Path $env:RUNNER_TEMP ('wallclock-exact-'+[guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $archive[0].FullName -DestinationPath $extract
$python=Join-Path $env:RUNNER_TEMP 'wallclock-venv\Scripts\python.exe'
$m=Join-Path $env:GITHUB_WORKSPACE 'checkpoint\ci\winddeck-wallclock-soak'
try {
  $env:WD_SOAK_DURATION_MS=[string]$DurationMs
  & node.exe (Join-Path $m 'soak-smoke.mjs') --gui --evidence $evidence --exe (Join-Path $extract 'WindDeck.exe') --expected-name 'WindDeck' --config-env WINDDECK_CONFIG_DIRECTORY --runtime-config-env TABBY_CONFIG_DIRECTORY --python $python | Tee-Object "$evidence\wallclock-connectivity.json"
  if($LASTEXITCODE -ne 0){throw 'Actual wallclock package gate failed'}
  $r=Get-Content -LiteralPath "$evidence\wallclock-package-evidence.json" -Raw | ConvertFrom-Json
  if(!$r.pass -or !$r.identity.normal -or !$r.identity.isolated -or !$r.programScopedOutboundBlocked -or !$r.native.packageModuleIdentity -or !$r.gui.pass -or $r.gui.layoutErrors -ne 0 -or !$r.gui.syntheticLoopbackOnly -or $r.gui.physicalDevice -ne $false -or !$r.oldSentinelsUnchanged -or !$r.gui.allPeerClosed -or !$r.gui.zeroTX -or !$r.gui.closedFileHandles.pass -or !$r.gui.postStopFreeze -or $r.gui.actualWallMs -lt $DurationMs -or $r.gui.simulatedCalendarBoundary -ne $false -or !$r.gui.browseSafety.pass -or @($r.gui.formSafety).Count -ne 3){throw 'Mandatory actual wallclock evidence absent'}
  if($DurationMs -gt 90000 -and (!$r.gui.throughput.pass -or !$r.gui.rotations.pass -or $r.gui.throughput.aggregateBytesPerSecond -lt 4096 -or $r.gui.checkpoints.Count -lt 60)){throw 'Missing sustained throughput or real RAW/text rotation evidence'}
  "Actual wall-clock $Label PASS, $($r.gui.actualWallMs)ms; three independent loopback SSH routes, B1 reconnected as B2, RAW+timestamp text exact, no physical COM, no simulated midnight." | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
} finally {
  Remove-Item Env:WD_SOAK_DURATION_MS -ErrorAction SilentlyContinue
  # The harness owns and verifies its process/firewall cleanup. Do not delete
  # the extracted app tree on a failure; retain disposable runner diagnostics.
}
