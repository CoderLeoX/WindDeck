#requires -Version 5.1
param([Parameter(Mandatory=$true)][string]$Directory,[Parameter(Mandatory=$true)][string]$Exe,[Parameter(Mandatory=$true)][string]$RunnerTemp,[Parameter(Mandatory=$true)][string]$Token)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -or $Token -cnotmatch '^[0-9a-f]{32}$'){throw 'Disposable CI resource worker only'}
$root=[IO.Path]::GetFullPath($RunnerTemp).TrimEnd([char[]]@('\','/'))
$dir=[IO.Path]::GetFullPath($Directory).TrimEnd([char[]]@('\','/'))
$exactExe=[IO.Path]::GetFullPath($Exe)
$exactLogDir=[IO.Path]::GetFullPath((Join-Path (Split-Path -Parent $exactExe) 'data-winddeck\WD-SERIAL-LONG-SOAK-logs'))
function InsideRunner([string]$p){return $p.StartsWith($root+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)}
if(!(InsideRunner $dir) -or !(InsideRunner $exactExe) -or [IO.Path]::GetFileName($dir) -cnotmatch '^serial-resource-sampler-[0-9a-f]{32}$' -or [IO.Path]::GetFileName($exactExe) -cne 'WindDeck.exe' -or !(Test-Path -LiteralPath $exactExe -PathType Leaf)){throw 'Wrong disposable worker directory/app executable'}
$utf8=New-Object System.Text.UTF8Encoding($false)
$tracePath=Join-Path $dir 'stages.jsonl'
function Write-Trace([string]$id,[string]$action,[string]$stage,[long]$ms){
 $j=[ordered]@{id=$id;action=$action;stage=$stage;elapsedMs=$ms;utc=[DateTime]::UtcNow.ToString('o');samplerPid=$PID}|ConvertTo-Json -Compress
 [IO.File]::AppendAllText($tracePath,$j+"`n",$utf8)
}
function Write-Atomic([string]$path,$data){
 $pending=$path+'.pending'
 [IO.File]::WriteAllText($pending,($data|ConvertTo-Json -Depth 6 -Compress),$utf8)
 [IO.File]::Move($pending,$path)
}
$warm=[Diagnostics.Stopwatch]::StartNew();Write-Trace 'warm' 'ready' 'process-probe-start' 0
$me=Get-Process -Id $PID -ErrorAction Stop
if($me.WorkingSet64 -le 0 -or $me.PrivateMemorySize64 -le 0 -or $me.Handles -le 0){throw 'Persistent host worker process probe failed'}
Write-Trace 'warm' 'ready' 'process-probe-done' $warm.ElapsedMilliseconds
$disk=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($dir))
if($disk.TotalSize -le 0 -or $disk.AvailableFreeSpace -lt 0){throw 'Persistent host worker disk probe failed'}
Write-Trace 'warm' 'ready' 'disk-probe-done' $warm.ElapsedMilliseconds
Write-Atomic (Join-Path $dir 'ready.json') ([ordered]@{schema=1;ready=$true;token=$Token;samplerPid=$PID;utc=[DateTime]::UtcNow.ToString('o');warmMs=$warm.ElapsedMilliseconds;ownProcessProbe=$true;diskProbe=$true})
$seq=1
while(!(Test-Path -LiteralPath (Join-Path $dir 'stop'))){
 $id=$seq.ToString('D6',[Globalization.CultureInfo]::InvariantCulture)
 $requestPath=Join-Path $dir ('request-'+$id+'.json')
 if(!(Test-Path -LiteralPath $requestPath -PathType Leaf)){Start-Sleep -Milliseconds 60;continue}
 $sw=[Diagnostics.Stopwatch]::StartNew();$action='unknown';$stage='request-validate';$reply=$null
 try{
  $request=Get-Content -LiteralPath $requestPath -Raw -Encoding UTF8 | ConvertFrom-Json
  if($request.schema -ne 1 -or $request.id -cne $id -or $request.token -cne $Token -or $request.action -cnotin @('resources','exclusive') -or $request.appPid -le 0 -or $request.appPid -eq $PID){throw 'Wrong resource request identity'}
  $action=[string]$request.action
  $logDir=[IO.Path]::GetFullPath([string]$request.logRoot).TrimEnd([char[]]@('\','/'))
  if(!(InsideRunner $logDir) -or ![string]::Equals($logDir,$exactLogDir,[StringComparison]::OrdinalIgnoreCase) -or !(Test-Path -LiteralPath $logDir -PathType Container)){throw 'Resource request outside exact disposable recording directory'}
  $item=Get-Item -LiteralPath $logDir -Force -ErrorAction Stop
  if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Recording directory may not be a reparse point'}
  Write-Trace $id $action 'request-validated' $sw.ElapsedMilliseconds
  if($action -ceq 'resources'){
   $stage='list-processes';Write-Trace $id $action $stage $sw.ElapsedMilliseconds
   $candidates=@(Get-Process -Name WindDeck -ErrorAction SilentlyContinue)
   Write-Trace $id $action 'list-processes-done' $sw.ElapsedMilliseconds
   $stage='exact-path-and-metrics';Write-Trace $id $action $stage $sw.ElapsedMilliseconds
   $p=@(foreach($proc in $candidates){if($proc.Path -and [string]::Equals([IO.Path]::GetFullPath($proc.Path),$exactExe,[StringComparison]::OrdinalIgnoreCase)){[pscustomobject]@{pid=$proc.Id;workingSet=$proc.WorkingSet64;privateBytes=$proc.PrivateMemorySize64;handles=$proc.Handles;cpuSeconds=$proc.CPU}}})
   if(@($p|Where-Object {$_.pid -eq $request.appPid}).Count -ne 1 -or @($p|Where-Object {$_.workingSet -le 0 -or $_.privateBytes -le 0 -or $_.handles -le 0 -or $null -eq $_.cpuSeconds}).Count){throw 'Missing exact app process/metrics'}
   Write-Trace $id $action 'metrics-done' $sw.ElapsedMilliseconds
   $stage='disk';Write-Trace $id $action $stage $sw.ElapsedMilliseconds
   $d=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($logDir));$free=$d.AvailableFreeSpace;$total=$d.TotalSize
   if($total -le 0 -or $free -lt 0 -or $free -gt $total){throw 'Invalid exact recording drive metrics'}
   Write-Trace $id $action 'disk-done' $sw.ElapsedMilliseconds
   $reply=[ordered]@{processes=$p;freeBytes=$free;totalBytes=$total}
  }else{
   $stage='exclusive-handles';Write-Trace $id $action $stage $sw.ElapsedMilliseconds
   $app=Get-Process -Id ([int]$request.appPid) -ErrorAction Stop
   if(!$app.Path -or ![string]::Equals([IO.Path]::GetFullPath($app.Path),$exactExe,[StringComparison]::OrdinalIgnoreCase)){throw 'Exclusive probe wrong exact app identity'}
   $n=0
   foreach($file in @(Get-ChildItem -LiteralPath $logDir -File|Where-Object {$_.Name -match '^WD-SOAK-A-COM293-.*\.(raw|log)$'})){
    if(($file.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0){throw 'Capture file may not be a reparse point'}
    $f=[IO.File]::Open($file.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
    try{$n++}finally{$f.Dispose()}
   }
   $reply=[ordered]@{exclusiveCount=$n};Write-Trace $id $action 'exclusive-done' $sw.ElapsedMilliseconds
  }
  $result=[ordered]@{schema=1;id=$id;token=$Token;action=$action;samplerPid=$PID;ok=$true;elapsedMs=$sw.ElapsedMilliseconds;payload=$reply}
 }catch{
  Write-Trace $id $action ('failed-'+$stage) $sw.ElapsedMilliseconds
  $result=[ordered]@{schema=1;id=$id;token=$Token;action=$action;samplerPid=$PID;ok=$false;elapsedMs=$sw.ElapsedMilliseconds;stage=$stage;errorType=$_.Exception.GetType().Name;hresult=$_.Exception.HResult}
 }
 Write-Atomic (Join-Path $dir ('response-'+$id+'.json')) $result
 Write-Trace $id $action 'response-published' $sw.ElapsedMilliseconds
 $seq++
}
Write-Trace 'stop' 'cleanup' 'worker-stopped' 0
