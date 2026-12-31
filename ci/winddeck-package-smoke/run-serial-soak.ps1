#requires -Version 5.1
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Actions Windows runner only'}
$out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
$evidence=Join-Path $env:RUNNER_TEMP 'windterm-build-evidence'
$archive=@(Get-ChildItem $out -File -Filter '*-portable-x64-with-crt.zip')
if($archive.Count -ne 1 -or (Get-FileHash -LiteralPath $archive[0].FullName -Algorithm SHA256).Hash -ne 'a7b1da7b9a848dbcc670bc8053414e1f4cd4d921d070e41ff766547d2409241a'){throw 'Unexpected immutable RC25 portable'}
$extract=Join-Path $env:RUNNER_TEMP ('serial-soak-exact-'+[guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $archive[0].FullName -DestinationPath $extract
$m=Join-Path $env:GITHUB_WORKSPACE 'checkpoint\ci\winddeck-package-smoke'
$python=Join-Path $env:RUNNER_TEMP 'serial-soak-venv\Scripts\python.exe'
$original=(Get-TimeZone).Id
$changed=$false
try{
  # Disposable runner only. Require the scheduled natural UTC midnight.
  # Never adjust UTC time/NTP; set the timezone to UTC only if necessary.
  if($original -cne 'UTC'){Set-TimeZone -Id 'UTC';$changed=$true;[TimeZoneInfo]::ClearCachedData()}
  if((Get-TimeZone).Id -cne 'UTC'){throw 'Actual UTC runner timezone unavailable'}
  $local=Get-Date;$mins=($local.Date.AddDays(1)-$local).TotalMinutes
  if($mins -lt 8 -or $mins -gt 22){throw 'Scheduled actual UTC midnight not within 8–22 minute prelaunch window'}
  if([Math]::Abs(($local.ToUniversalTime()-[DateTime]::UtcNow).TotalSeconds) -gt 5){throw 'Actual local and UTC clock mismatch'}
  $env:WD_SERIAL_EXPECT_MIDNIGHT='true'
  $env:WD_SERIAL_EXPECT_START_DATE=$local.ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
  $env:WD_SERIAL_EXPECT_END_DATE=$local.Date.AddDays(1).ToString('yyyy-MM-dd',[Globalization.CultureInfo]::InvariantCulture)
  $env:WD_SERIAL_EXPECT_OFFSET=$local.ToString('zzz',[Globalization.CultureInfo]::InvariantCulture)
  [pscustomobject]@{original=$original;selected=(Get-TimeZone).Id;timezoneChanged=$changed;actualUtc=[DateTime]::UtcNow.ToString('o');actualLocal=$local.ToString('o');minutesUntilMidnight=$mins;plannedRealMidnight=$env:WD_SERIAL_EXPECT_MIDNIGHT;clockSimulated=$false}|ConvertTo-Json -Depth 3|Set-Content -LiteralPath (Join-Path $evidence 'serial-soak-runner-clock.json') -Encoding UTF8
  & node.exe (Join-Path $m 'serial-soak-package-smoke.mjs') --gui --evidence $evidence --exe (Join-Path $extract 'WindDeck.exe') --expected-name WindDeck --config-env WINDDECK_CONFIG_DIRECTORY --runtime-config-env TABBY_CONFIG_DIRECTORY --python $python | Tee-Object (Join-Path $evidence 'serial-soak-runner-result.json')
  if($LASTEXITCODE -ne 0){throw 'Actual synthetic COM293 serial soak failed'}
  $r=Get-Content -LiteralPath (Join-Path $evidence 'package-feature-evidence.json') -Raw -Encoding UTF8|ConvertFrom-Json
  $s=$r.gui.serialSoak
  if(!$r.pass -or !$r.identity.normal -or !$r.identity.isolated -or !$r.native.packageModuleIdentity -or !$r.native.packagedNativeBinariesVerified -or !$r.loopbackSSHVerified -or !$r.programScopedOutboundBlocked -or !$r.oldSentinelsUnchanged -or $r.gui.layoutErrors -ne 0){throw 'Actual startup/identity/safety evidence absent'}
  if(!$s.pass -or !$s.syntheticNativeBoundary -or $s.physicalCOM -ne $false -or $s.port -cne 'COM293' -or !$s.zeroTX -or !$s.allPeerClosed -or !$s.allFileHandlesReleased -or !$s.postStopFreeze -or !$s.postStopVisible -or $s.actualWallMs -lt 1800000 -or !$s.throughput.pass -or $s.throughput.bytesPerSecond -lt 2048 -or $s.throughput.fullRawFiles -lt 2 -or $s.throughput.independentTextParts -lt 2 -or $s.checkpoints.Count -lt 30){throw 'Mandatory exact actual serial logging evidence absent'}
  if(!$s.calendar.pass -or !$s.calendar.actualOSClock -or $s.simulatedClock -ne $false){throw 'Missing actual local timestamp/date evidence'}
  if(!$s.plannedRealMidnight -or !$s.calendar.naturalMidnight -or $s.startedLocalDate -cne $env:WD_SERIAL_EXPECT_START_DATE -or $s.finishedLocalDate -cne $env:WD_SERIAL_EXPECT_END_DATE -or $s.startedOffset -cne '+00:00' -or $s.actualRecordingStart.minutesUntilMidnight -lt 5 -or $s.actualRecordingStart.minutesUntilMidnight -gt 22){throw 'Mandatory actual UTC midnight not crossed'}
  $day=$s.calendar.dayTransition
  if(!$day -or $s.calendar.dateWitness.dates.Count -ne 2 -or $s.calendar.dateWitness.dateBoundaries.Count -ne 1 -or $day.oldFileCount -lt 2 -or $day.oldBytes -le 0 -or $day.firstNewDay.bytes -le 0 -or $day.finalNewBytes -le $day.firstNewDay.bytes -or $day.finalNewFileNames.Count -lt 2){throw 'Missing strict completed-old-day and new-day append proof'}
  if($s.phases.Count -ne 1 -or $s.phases[0].kind -cne 'actual-same-port-writer-reuse' -or $s.phases[0].nativeOpens.Count -ne 2){throw 'Missing verified same-port writer continuity'}
  foreach($id in 'A1','A2'){if($s.routes.$id.count -ne $s.frozenCounts.$id.count -or $s.routes.$id.rawSHA256 -cne $s.frozenCounts.$id.sha -or $s.routes.$id.textSHA -cne $s.frozenCounts.$id.textSHA){throw "Exact frozen $id generation evidence absent"}}
  $res=$s.resourceSampling
  if(!$res -or $res.primaryRequired -ne $false -or $res.maximumFailureAttempts -ne 3 -or $res.unavailable -gt 3 -or $res.timeoutMs -ne 5000 -or ($res.sampled+$res.unavailable+$res.notScheduled+$res.skipped) -ne $s.checkpoints.Count){throw 'Invalid optional resource sampling accounting'}
  foreach($cp in $s.checkpoints){
   if($cp.native.status -ceq 'sampled'){if(!$cp.native.processes.Count -or $cp.native.total.privateBytes -le 0 -or $cp.native.total.workingSet -le 0 -or $cp.native.total.handles -le 0){throw 'Invalid positively sampled resource witness'}}
   elseif($cp.native.status -cnotin @('unavailable','not-scheduled','skipped-after-bounded-failures')){throw 'Invalid optional resource sample status'}
  }
  "RC25 actual synthetic COM293 30-minute soak PASS, mandatory natural UTC midnight=$($s.calendar.naturalMidnight), optional resource samples=$($res.sampled)/$($s.checkpoints.Count); RAW=$($s.throughput.rawBytes)B Text=$($s.throughput.textBytes)B, 1MiB rotations, zero TX, exact same-port reconnect and Stop freeze. Physical COM not tested."|Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
}finally{
  Remove-Item Env:WD_SERIAL_EXPECT_MIDNIGHT,Env:WD_SERIAL_EXPECT_START_DATE,Env:WD_SERIAL_EXPECT_END_DATE,Env:WD_SERIAL_EXPECT_OFFSET -ErrorAction SilentlyContinue
  if($changed){Set-TimeZone -Id $original;[TimeZoneInfo]::ClearCachedData()}
  if((Get-TimeZone).Id -cne $original){throw 'Disposable runner timezone restore failed'}
  [pscustomobject]@{original=$original;actual=(Get-TimeZone).Id;atUtc=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $evidence 'serial-soak-runner-clock-restored.json') -Encoding UTF8
}
