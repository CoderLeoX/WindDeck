#requires -Version 5.1
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Actions Windows runner only'}
$out=Join-Path $env:RUNNER_TEMP 'windterm-unsigned-packages'
$evidence=Join-Path $env:RUNNER_TEMP 'windterm-build-evidence'
$archive=@(Get-ChildItem $out -File -Filter '*-portable-x64-with-crt.zip')
if($archive.Count -ne 1 -or (Get-FileHash -LiteralPath $archive[0].FullName -Algorithm SHA256).Hash -ne 'f3709600e1362c83a24068570e7920f70063e911868297dea46caac709cf465a'){throw 'Unexpected immutable repaired RC35 portable'}
$extract=Join-Path $env:RUNNER_TEMP ('serial-soak-exact-'+[guid]::NewGuid().ToString('N'))
Expand-Archive -LiteralPath $archive[0].FullName -DestinationPath $extract
$m=Join-Path $env:GITHUB_WORKSPACE 'checkpoint\ci\winddeck-package-smoke'
$python=Join-Path $env:RUNNER_TEMP 'serial-soak-venv\Scripts\python.exe'
$original=(Get-TimeZone).Id
$changed=$false
try{
  # Timezone change on disposable runner only; actual UTC time untouched.
  # Opportunistically choose fixed offset whose midnight 8–22 min away.
  $utc=[DateTime]::UtcNow
  $c=@([TimeZoneInfo]::GetSystemTimeZones()|Where-Object {!$_.SupportsDaylightSavingTime}|ForEach-Object{
   $d=[TimeZoneInfo]::ConvertTimeFromUtc($utc,$_);$mins=($d.Date.AddDays(1)-$d).TotalMinutes
   if($mins -ge 8 -and $mins -le 22){[pscustomobject]@{Id=$_.Id;Minutes=$mins;Distance=[Math]::Abs($mins-15)}}
  }|Sort-Object Distance,Id)
  if($c.Count){Set-TimeZone -Id $c[0].Id;$changed=$true;[TimeZoneInfo]::ClearCachedData();if((Get-TimeZone).Id -cne $c[0].Id){throw 'Runner timezone change did not apply'}}
  $local=Get-Date;$mins=($local.Date.AddDays(1)-$local).TotalMinutes
  $env:WD_SERIAL_EXPECT_MIDNIGHT=if($mins -ge 8 -and $mins -le 22){'true'}else{'false'}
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
  if($env:WD_SERIAL_EXPECT_MIDNIGHT -ceq 'true' -and !$s.calendar.naturalMidnight){throw 'Planned actual local midnight not crossed'}
  if($s.phases.Count -ne 1 -or $s.phases[0].kind -cne 'actual-same-port-writer-reuse' -or $s.phases[0].nativeOpens.Count -ne 2){throw 'Missing verified same-port writer continuity'}
  foreach($id in 'A1','A2'){if($s.routes.$id.count -ne $s.frozenCounts.$id.count -or $s.routes.$id.rawSHA256 -cne $s.frozenCounts.$id.sha -or $s.routes.$id.textSHA -cne $s.frozenCounts.$id.textSHA){throw "Exact frozen $id generation evidence absent"}}
  foreach($cp in $s.checkpoints){if(!$cp.native.processes.Count -or $cp.native.total.privateBytes -le 0 -or $cp.native.total.workingSet -le 0 -or $cp.native.total.handles -le 0){throw 'Missing exact process resource sample'}}
  if($s.resourceSamples.Count -ne $s.checkpoints.Count){throw 'Missing exact resource attempt ledger for every checkpoint'}
  for($i=0;$i -lt $s.checkpoints.Count;$i++){if($s.resourceSamples[$i].label -cne $s.checkpoints[$i].label -or $s.resourceSamples[$i].attempts.Count -lt 1 -or $s.resourceSamples[$i].attempts.Count -gt 2 -or !$s.resourceSamples[$i].attempts[-1].pass -or $s.resourceSamples[$i].attempts[-1].stage -cne 'validated'){throw 'Missing actual validated host resource sample (bounded retry)'}}
  "RC35 actual synthetic COM293 30-minute soak PASS, natural local midnight=$($s.calendar.naturalMidnight); RAW=$($s.throughput.rawBytes)B Text=$($s.throughput.textBytes)B, 1MiB rotations, zero TX, exact same-port reconnect and Stop freeze. Physical COM not tested."|Add-Content -LiteralPath $env:GITHUB_STEP_SUMMARY -Encoding UTF8
}finally{
  Remove-Item Env:WD_SERIAL_EXPECT_MIDNIGHT,Env:WD_SERIAL_EXPECT_START_DATE,Env:WD_SERIAL_EXPECT_END_DATE,Env:WD_SERIAL_EXPECT_OFFSET -ErrorAction SilentlyContinue
  if($changed){Set-TimeZone -Id $original;[TimeZoneInfo]::ClearCachedData()}
  if((Get-TimeZone).Id -cne $original){throw 'Disposable runner timezone restore failed'}
  [pscustomobject]@{original=$original;actual=(Get-TimeZone).Id;atUtc=[DateTime]::UtcNow.ToString('o')}|ConvertTo-Json|Set-Content -LiteralPath (Join-Path $evidence 'serial-soak-runner-clock-restored.json') -Encoding UTF8
}
