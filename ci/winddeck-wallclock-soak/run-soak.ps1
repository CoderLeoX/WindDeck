#requires -Version 5.1
param([Parameter(Mandatory=$true)][ValidateSet(4500000)][int]$DurationMs,[Parameter(Mandatory=$true)][ValidateSet('throughput-75min-midnight')][string]$Label)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Require disposable CI runner'}
$out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
$evidence=Join-Path (Join-Path $env:RUNNER_TEMP 'windterm-build-evidence') $Label
New-Item -ItemType Directory -Path $evidence | Out-Null
$archive=@(Get-ChildItem $out -File -Filter '*-portable-x64-with-crt.zip')
if($archive.Count -ne 1 -or (Get-FileHash -LiteralPath $archive[0].FullName -Algorithm SHA256).Hash -ne '29bb2c5a587435187a363034749ef378d7a2e98a4404d09fe4e389a59cb3441f'){throw 'Unexpected immutable portable archive'}
$extract=Join-Path $env:RUNNER_TEMP ('wallclock-exact-'+[guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $archive[0].FullName -DestinationPath $extract
$python=Join-Path $env:RUNNER_TEMP 'wallclock-venv\Scripts\python.exe'
$m=Join-Path $env:GITHUB_WORKSPACE 'checkpoint\ci\winddeck-wallclock-soak'
$originalTimeZone=(Get-TimeZone).Id
try {
  # Disposable runner ONLY: select a stable UTC offset whose actual local
  # midnight falls well inside this one 75-minute soak. Never set the UTC
  # clock, inject time, change NTP, or use a user workstation.
  $utc=[DateTime]::UtcNow
  $tzCandidates=@([TimeZoneInfo]::GetSystemTimeZones()|Where-Object {!$_.SupportsDaylightSavingTime}|ForEach-Object {
    $local=[TimeZoneInfo]::ConvertTimeFromUtc($utc,$_)
    $mins=($local.Date.AddDays(1)-$local).TotalMinutes
    if($mins -ge 15 -and $mins -le 65){[pscustomobject]@{Id=$_.Id;Minutes=$mins;Distance=[Math]::Abs($mins-40)}}
  }|Sort-Object Distance,Id)
  if(!$tzCandidates.Count){throw 'No fixed-offset actual local midnight in soak window; no simulated substitution'}
  Set-TimeZone -Id $tzCandidates[0].Id
  [TimeZoneInfo]::ClearCachedData()
  $current=Get-TimeZone
  if($current.Id -cne $tzCandidates[0].Id){throw 'Disposable time zone change not effective'}
  $local=Get-Date
  $env:WD_EXPECT_START_DATE=$local.ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
  $env:WD_EXPECT_END_DATE=$local.Date.AddDays(1).ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
  $env:WD_EXPECT_OFFSET=$local.ToString('zzz',[Globalization.CultureInfo]::InvariantCulture)
  [pscustomobject]@{original=$originalTimeZone;selected=$current.Id;selectedAtUtc=[DateTime]::UtcNow.ToString('o');actualLocal=$local.ToString('o');minutesUntilMidnight=($local.Date.AddDays(1)-$local).TotalMinutes;expectedStartDate=$env:WD_EXPECT_START_DATE;expectedEndDate=$env:WD_EXPECT_END_DATE;expectedOffset=$env:WD_EXPECT_OFFSET;clockSimulated=$false} | ConvertTo-Json -Depth 3 | Set-Content -LiteralPath (Join-Path $evidence 'actual-runner-time-zone.json') -Encoding UTF8
  $env:WD_SOAK_DURATION_MS=[string]$DurationMs
  & node.exe (Join-Path $m 'soak-smoke.mjs') --gui --evidence $evidence --exe (Join-Path $extract 'WindDeck.exe') --expected-name 'WindDeck' --config-env WINDDECK_CONFIG_DIRECTORY --runtime-config-env TABBY_CONFIG_DIRECTORY --python $python | Tee-Object "$evidence\wallclock-connectivity.json"
  if($LASTEXITCODE -ne 0){throw 'Actual wallclock package gate failed'}
  $r=Get-Content -LiteralPath "$evidence\wallclock-package-evidence.json" -Raw -Encoding UTF8 | ConvertFrom-Json
  if(!$r.pass -or !$r.identity.normal -or !$r.identity.isolated -or !$r.programScopedOutboundBlocked -or !$r.native.packageModuleIdentity -or !$r.gui.pass -or $r.gui.layoutErrors -ne 0 -or !$r.gui.syntheticLoopbackOnly -or $r.gui.physicalDevice -ne $false -or !$r.oldSentinelsUnchanged -or !$r.gui.allPeerClosed -or !$r.gui.zeroTX -or !$r.gui.closedFileHandles.pass -or !$r.gui.postStopFreeze -or $r.gui.actualWallMs -lt $DurationMs -or $r.gui.simulatedCalendarBoundary -ne $false -or !$r.gui.browseSafety.pass -or @($r.gui.formSafety).Count -ne 3){throw 'Mandatory actual wallclock evidence absent'}
  if(!$r.gui.throughput.pass -or !$r.gui.rotations.pass -or $r.gui.throughput.aggregateBytesPerSecond -lt 4096 -or $r.gui.checkpoints.Count -lt 75){throw 'Missing sustained throughput or real RAW/text rotation evidence'}
  if(!$r.gui.actualRealLocalDateCrossed -or !$r.gui.calendarRollover.pass -or !$r.gui.calendarRollover.actualOSClock -or $r.gui.calendarRollover.dates[0] -cne $env:WD_EXPECT_START_DATE -or $r.gui.calendarRollover.dates[1] -cne $env:WD_EXPECT_END_DATE -or $r.gui.calendarRollover.offset -cne $env:WD_EXPECT_OFFSET){throw 'Missing actual runner calendar rollover evidence'}
  foreach($rte in 'A','B','C'){$c=$r.gui.calendarRollover.routes.$rte;if($c.dates.Count -ne 2 -or $c.dateBoundaries.Count -ne 1 -or $c.offsets.Count -ne 1){throw "Missing exact route date boundary $rte"}}
  foreach($cp in $r.gui.checkpoints){if(!$cp.native.processes.Count -or $cp.native.total.privateBytes -le 0 -or $cp.native.total.workingSet -le 0 -or $cp.native.total.handles -le 0 -or $cp.native.total.logBytes -lt 0){throw 'Missing actual exact process resource sample'}}
  "Actual wall-clock $Label PASS, $($r.gui.actualWallMs)ms; three independent loopback SSH routes, B1 reconnected as B2, RAW+timestamp text exact, no physical COM, actual local midnight and 1MiB size rotations, Unicode wire bytes exact, no simulated time." | Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
} finally {
  Remove-Item Env:WD_SOAK_DURATION_MS,Env:WD_EXPECT_START_DATE,Env:WD_EXPECT_END_DATE,Env:WD_EXPECT_OFFSET -ErrorAction SilentlyContinue
  Set-TimeZone -Id $originalTimeZone
  [TimeZoneInfo]::ClearCachedData()
  if((Get-TimeZone).Id -cne $originalTimeZone){throw 'Disposable runner time zone restore failed'}
  [pscustomobject]@{restored=$originalTimeZone;actual=(Get-TimeZone).Id;restoredAtUtc=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $evidence 'actual-runner-time-zone-restored.json') -Encoding UTF8
  # The harness owns and verifies its process/firewall cleanup. Do not delete
  # the extracted app tree on a failure; retain disposable runner diagnostics.
}
