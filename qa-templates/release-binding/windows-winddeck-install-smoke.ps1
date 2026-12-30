#requires -Version 5.1
param([Parameter(Mandatory=$true)][string]$Setup,[Parameter(Mandatory=$true)][string]$ExpectedSHA256,
      [Parameter(Mandatory=$true)][string]$DisplayName,[Parameter(Mandatory=$true)][string]$ExeName,[Parameter(Mandatory=$true)][string]$Version,
      [Parameter(Mandatory=$true)][string]$Evidence)
$ErrorActionPreference='Stop'
# Do not run against a real user system. This is a GitHub-hosted disposable OS acceptance fixture.
if($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or !$env:RUNNER_TEMP -or !$env:CI){throw 'Disposable Windows GHA runner only'}
if($DisplayName -cne 'WindDeck' -or $ExeName -cne 'WindDeck.exe' -or $Version -cnotmatch '^0\.1\.0-rc\.[1-9][0-9]*$'){throw 'Invalid fixed candidate identity'}
$registeredDisplayName="$DisplayName $Version"
# electron-builder app-builder-lib 26.16.1 locked NSIS uses UUID.v5(appId, 50e065bc-3134-11e6-9bab-38c9862bdaf3).
$oldGuid='71445fac-d6ef-5436-9da7-5a323762d7f5' # org.tabby
$newGuid='940dcdf0-cbf1-5fae-b85a-902e48a1908e' # io.github.coderleox.winddeck
if($ExpectedSHA256 -notmatch '^[A-Fa-f0-9]{64}$' -or (Get-FileHash -LiteralPath $Setup -Algorithm SHA256).Hash -ne $ExpectedSHA256){throw 'Wrong installer digest'}
$setupPath=(Get-Item -LiteralPath $Setup).FullName
if(!$setupPath.StartsWith([IO.Path]::GetFullPath($env:RUNNER_TEMP)+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Installer must be runner-only artifact'}
New-Item -ItemType Directory -Path $Evidence -Force | Out-Null
$root=Join-Path $env:RUNNER_TEMP ('independent-installed-'+[guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $root | Out-Null
$ownData=Join-Path $env:APPDATA 'io.github.coderleox.winddeck'
$oldDirs=@((Join-Path $env:APPDATA 'Tabby'),(Join-Path $env:APPDATA 'terminus'),(Join-Path $env:LOCALAPPDATA 'tabby'),(Join-Path $env:LOCALAPPDATA 'Programs\Tabby'))
$uninstallRoot='HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall'
$oldKeys=@('HKCU:\Software\Classes\tabby','HKCU:\Software\Classes\Directory\Background\shell\Open Tabby here','HKCU:\Software\Classes\Directory\shell\Tabby','HKCU:\Software\Classes\*\shell\Paste path into Tabby',"HKCU:\Software\$oldGuid","$uninstallRoot\$oldGuid")
$ownKeys=@('HKCU:\Software\Classes\winddeck','HKCU:\Software\Classes\Directory\Background\shell\WindDeck','HKCU:\Software\Classes\Directory\shell\WindDeck','HKCU:\Software\Classes\*\shell\WindDeck',"HKCU:\Software\$newGuid","$uninstallRoot\$newGuid")
function Entries {
    foreach($regPath in $uninstallRoot,'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall','HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall'){
        if(Test-Path -LiteralPath $regPath){Get-ChildItem -LiteralPath $regPath | ForEach-Object { Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction Stop }}
    }
}
if(@(Entries | Where-Object {$_.DisplayName -match '^(Tabby|Terminus)( |$)' -or $_.DisplayName -match '^WindDeck(?: |$)'}).Count){throw 'Existing terminal app; refuse non-clean runner'}
foreach($p in @($oldDirs)+@($ownData)+@($oldKeys)+@($ownKeys)){if(Test-Path -LiteralPath $p){throw "Pre-existing identity fixture path: $p"}}
$createdDirs=@();$createdKeys=@();$rules=@();$process=$null;$uninstaller=$null;$installDir=$null;$oldSnapshot=@{};$oldReg=@{};$processStopped=$true
function RegistrySnapshot([string]$RootKey){
    if(!(Test-Path -LiteralPath $RootKey)){throw "Missing synthetic registry root: $RootKey"}
    $snapshot=@()
    $keys=@(Get-Item -LiteralPath $RootKey)+@(Get-ChildItem -LiteralPath $RootKey -Recurse)
    foreach($key in ($keys | Sort-Object Name)){
        $values=@()
        foreach($name in ($key.GetValueNames() | Sort-Object)){
            $values+=[ordered]@{name=$name;kind=[string]$key.GetValueKind($name);value=$key.GetValue($name)}
        }
        $snapshot+=[ordered]@{key=$key.Name;values=$values}
    }
    return (ConvertTo-Json -InputObject $snapshot -Depth 9 -Compress)
}
function Run-Exact([string]$File,[string]$Argument,[int]$Timeout){
    $p=Start-Process -FilePath $File -ArgumentList $Argument -PassThru
    try{if(!$p.WaitForExit($Timeout*1000)){throw "Timed out: $([IO.Path]::GetFileName($File))"};if($p.ExitCode -ne 0){throw "Exit $($p.ExitCode): $([IO.Path]::GetFileName($File))"}}
    finally{if(!$p.HasExited){& taskkill.exe /PID $p.Id /T /F | Out-Null}}
}
try{
    foreach($p in $oldDirs){New-Item -ItemType Directory -Path $p | Out-Null;$createdDirs+=$p
        Set-Content -LiteralPath (Join-Path $p 'config.yaml') -Value 'synthetic old configuration sentinel' -Encoding ASCII}
    # Old Tabby's exact legacy Update.exe hook would run this benign sentinel
    # executable if the former NSIS customInit still existed; it changes no user data.
    $legacyExe=Join-Path $oldDirs[2] 'Update.exe'
    Add-Type -TypeDefinition @'
using System;
using System.IO;
public static class SyntheticOldUpdater {
  public static void Main(string[] args) {
    File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"unexpected-legacy-uninstall.txt"),"unexpected invocation");
  }
}
'@ -OutputAssembly $legacyExe -OutputType ConsoleApplication
    $oldPlugin=Join-Path $oldDirs[0] 'plugins'
    New-Item -ItemType Directory -Path $oldPlugin | Out-Null
    'old-plugin-sentinel' | Set-Content -LiteralPath (Join-Path $oldPlugin 'sentinel.txt') -Encoding ASCII
    (Get-Item -LiteralPath (Join-Path $oldDirs[1] 'config.yaml')).LastWriteTime=(Get-Date).AddMinutes(1)
    foreach($p in $oldDirs){Get-ChildItem -LiteralPath $p -File -Recurse | ForEach-Object {$oldSnapshot[$_.FullName]=@((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash,$_.LastWriteTimeUtc.Ticks)}}
    foreach($key in $oldKeys){
        $entry=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($key.Substring(6))
        $createdKeys+=$key
        try{$entry.SetValue('SyntheticTabbySentinel','must-not-change')}finally{$entry.Dispose()}
        if($key -in $oldKeys[0..3]){
            $commandKey=if($key -eq $oldKeys[0]){"$key\shell\open\command"}else{"$key\command"}
            $entry=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($commandKey.Substring(6))
            try{$entry.SetValue('','"C:\synthetic-legacy\Tabby.exe" "%1"')}finally{$entry.Dispose()}
        }
    }
    New-ItemProperty -LiteralPath $oldKeys[-2] -Name InstallLocation -Value $oldDirs[3] -PropertyType String | Out-Null
    New-ItemProperty -LiteralPath $oldKeys[-1] -Name DisplayName -Value 'Tabby synthetic fixture only' -PropertyType String | Out-Null
    New-ItemProperty -LiteralPath $oldKeys[-1] -Name UninstallString -Value ('"'+$legacyExe+'" /currentuser') -PropertyType String | Out-Null
    foreach($key in $oldKeys){$oldReg[$key]=RegistrySnapshot $key}
    function Assert-Old {
        $all=@(foreach($p in $oldDirs){if(!(Test-Path -LiteralPath $p -PathType Container)){throw "Old path removed: $p"};Get-ChildItem -LiteralPath $p -File -Recurse})
        if($all.Count -ne $oldSnapshot.Count){throw 'Old filesystem fixture changed'}
        foreach($f in $all){if(!$oldSnapshot.ContainsKey($f.FullName) -or $oldSnapshot[$f.FullName][0] -ne (Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash -or $oldSnapshot[$f.FullName][1] -ne $f.LastWriteTimeUtc.Ticks){throw 'Legacy filesystem modified'}}
        foreach($key in $oldKeys){if(!(Test-Path -LiteralPath $key) -or (RegistrySnapshot $key) -ne $oldReg[$key]){throw 'Legacy registry modified'}}
        if((Get-ItemProperty -LiteralPath $oldKeys[-1]).DisplayName -ne 'Tabby synthetic fixture only'){throw 'Legacy uninstall registration modified'}
    }
    Run-Exact $setupPath '/S /currentuser' 180
    Assert-Old
    $record=@(Entries | Where-Object DisplayName -eq $registeredDisplayName)
    if($record.Count -ne 1){throw 'Expected one new registered installed product/version'}
    $rec=$record[0]
    # The pinned NSIS implementation records InstallLocation at Software/GUID,
    # not necessarily the separate Uninstall/GUID key.
    $ownInstallKey="HKCU:\Software\$newGuid"
    $ownUninstallKey="$uninstallRoot\$newGuid"
    if(!(Test-Path -LiteralPath $ownInstallKey) -or !(Test-Path -LiteralPath $ownUninstallKey) -or $rec.PSChildName -ne $newGuid){throw 'Wrong installed identity GUID'}
    $ownRec=Get-ItemProperty -LiteralPath $ownUninstallKey
    if($ownRec.DisplayName -ne $registeredDisplayName -or $ownRec.DisplayVersion -ne $Version -or !$ownRec.UninstallString){throw 'Wrong installed version/registration'}
    $location=(Get-ItemProperty -LiteralPath $ownInstallKey).InstallLocation
    if(!$location){throw 'Missing independent install location'}
    $installDir=[IO.Path]::GetFullPath($location.Trim('"').TrimEnd('\'))
    $expectedInstall=[IO.Path]::GetFullPath((Join-Path $env:LOCALAPPDATA 'Programs\WindDeck'))
    if($installDir -ne $expectedInstall){throw 'Unexpected independent default per-user install path'}
    $exe=Join-Path $installDir $ExeName
    if(!(Test-Path -LiteralPath $exe -PathType Leaf) -or (Get-Item -LiteralPath $exe).VersionInfo.ProductName -ne $DisplayName){throw 'Installed EXE identity incorrect'}
    $uninstaller=Join-Path $expectedInstall 'Uninstall WindDeck.exe'
    if(!(Test-Path -LiteralPath $uninstaller -PathType Leaf) -or $ownRec.UninstallString -ne ('"'+$uninstaller+'" /currentuser')){throw 'Unsafe/unexpected exact uninstall registration'}
    if(Test-Path -LiteralPath (Join-Path $installDir 'data-winddeck')){throw 'Unexpected portable marker in installed program'}
    $running=@(Get-CimInstance Win32_Process | Where-Object {$_.ExecutablePath -eq $exe})
    if($running.Count){throw 'Silent installer unexpectedly launched app; cannot establish isolated test ownership'}
    $profiles=@(Get-NetFirewallProfile)
    if(!$profiles.Count){throw 'No firewall profiles'}
    foreach($profile in $profiles){if([string]$profile.Enabled -ne 'True'){throw 'Firewall disabled'}}
    $programs=@($exe)+@(Get-ChildItem -LiteralPath $installDir -Recurse -File | Where-Object Name -in @('chrome_crashpad_handler.exe','crashpad_handler.exe') | ForEach-Object FullName)
    foreach($program in $programs){
        $name='IndependentInstalledSmoke-'+[guid]::NewGuid().ToString('N')
        $rule=New-NetFirewallRule -Name $name -DisplayName $name -Direction Outbound -Program $program -Action Block -Enabled True -Profile Any
        $rules+=$name
        $filter=Get-NetFirewallApplicationFilter -AssociatedNetFirewallRule $rule
        if($filter.Program -ne $program -or [string]$rule.Action -ne 'Block' -or [string]$rule.Enabled -ne 'True'){throw 'Installed smoke firewall rule not effective'}
    }
    $env:TABBY_CONFIG_DIRECTORY=$oldDirs[0]
    $env:WINDDECK_CONFIG_DIRECTORY=$oldDirs[1]
    $env:TABBY_PLUGINS=$oldDirs[3]
    $env:TABBY_DEV='1'
    $env:TABBY_FORCE_ANGULAR_PROD='1'
    $env:NODE_PATH=$oldDirs[3]
    $env:ELECTRON_ENABLE_LOGGING='1'
    $env:ELECTRON_LOG_FILE=Join-Path $Evidence 'installed-chromium.log'
    Remove-Item Env:ELECTRON_RUN_AS_NODE,Env:RUST_TARGET_TRIPLE -ErrorAction SilentlyContinue
    $processStopped=$false
    $process=Start-Process -FilePath $exe -WorkingDirectory $installDir -PassThru -RedirectStandardOutput (Join-Path $Evidence 'installed-stdout.log') -RedirectStandardError (Join-Path $Evidence 'installed-stderr.log')
    $deadline=(Get-Date).AddSeconds(90);$ready=$false
    do{
        Start-Sleep -Seconds 2
        $process.Refresh()
        if($process.HasExited){throw "Installed app exited: $($process.ExitCode)"}
        if((Test-Path -LiteralPath $env:ELECTRON_LOG_FILE) -and (Get-Content -LiteralPath $env:ELECTRON_LOG_FILE -Raw) -match 'TABBY_NORMAL_BOOTSTRAP_COMPLETE'){$ready=$true;break}
    }while((Get-Date) -lt $deadline)
    if(!$ready){throw 'Installed normal-bootstrap marker missing'}
    Start-Sleep -Seconds 5
    $process.Refresh()
    if($process.HasExited -or $process.MainWindowHandle -eq 0){throw 'Installed main window not alive'}
    $stdout=Get-Content -LiteralPath (Join-Path $Evidence 'installed-stdout.log') -Raw
    if(!$stdout.Contains("Independent application data: $ownData")){throw 'Installed app data is not independent'}
    if(!(Test-Path -LiteralPath (Join-Path $ownData 'log.txt'))){throw 'Installed own renderer log missing'}
    $allLogs=$stdout+"\n"+(Get-Content -LiteralPath $env:ELECTRON_LOG_FILE -Raw)+"\n"+(Get-Content -LiteralPath (Join-Path $Evidence 'installed-stderr.log') -Raw)
    if($allLogs -match '(?i)Angular bootstrapping error|Trying safe mode|Bootstrap failed|Invalid ICU message|Errors during JIT compilation|Unhandled exception:|Cannot find module'){throw 'Installed renderer error/safe mode'}
    if((Test-Path -LiteralPath (Join-Path $ownData 'main-process-errors.log')) -and (Get-Item -LiteralPath (Join-Path $ownData 'main-process-errors.log')).Length){throw 'Installed main process exception'}
    foreach($marker in 'Found core in','Found serial in','Found ssh in'){if(!$allLogs.Contains($marker)){throw "Missing installed plugin: $marker"}}
    $protocolCommand='HKCU:\Software\Classes\winddeck\shell\open\command'
    if(!(Test-Path -LiteralPath $protocolCommand)){throw 'New independent URI handler missing'}
    $uriCommand=(Get-Item -LiteralPath $protocolCommand).GetValue('')
    if($uriCommand -notin @(('"'+$exe+'" "%1"'),($exe+' "%1"'))){throw 'New URI handler points outside independent install'}
    Assert-Old
    & taskkill.exe /PID $process.Id /T /F | Out-Null
    if(!$process.WaitForExit(5000)){throw 'Failed to stop owned installed smoke process'}
    $processStopped=$true
    # Do not touch any old process or installer; only the validated own uninstall target.
    Run-Exact $uninstaller '/S /currentuser' 180
    # NSIS copies its uninstaller to TEMP then the original parent exits
    # before its child completes. Observe the same exact final state.
    $uninstallWait=[Diagnostics.Stopwatch]::StartNew()
    do {
        $pending=(@(Entries | Where-Object DisplayName -eq $registeredDisplayName).Count -or (Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $ownInstallKey) -or (Test-Path -LiteralPath $ownUninstallKey) -or (Test-Path -LiteralPath $protocolCommand))
        if(!$pending){break}
        Start-Sleep -Milliseconds 250
    }while($uninstallWait.Elapsed.TotalSeconds -lt 20)
    Write-Host "Own uninstaller observation elapsed=$($uninstallWait.ElapsedMilliseconds)ms pending=$pending"
    if($pending){throw 'Own uninstall completion evidence timed out after 20s'}
    if(@(Entries | Where-Object DisplayName -eq $registeredDisplayName).Count -or (Test-Path -LiteralPath $exe) -or (Test-Path -LiteralPath $ownInstallKey) -or (Test-Path -LiteralPath $ownUninstallKey) -or (Test-Path -LiteralPath $protocolCommand)){throw 'Own uninstall incomplete'}
    if(!(Test-Path -LiteralPath (Join-Path $ownData 'log.txt'))){throw 'Uninstall removed new application data unexpectedly'}
    Assert-Old
    'INSTALLED_IDENTITY_COEXISTENCE_PASS' | Set-Content -LiteralPath (Join-Path $Evidence 'installed-result.txt') -Encoding ASCII
    Write-Host 'INSTALLED_IDENTITY_COEXISTENCE_PASS: signed/no-signature state not changed; synthetic old paths, registry, updater untouched; own normal launcher and uninstall verified'
} finally {
    # This is a disposable OS. If failure leaves files, discard runner rather than
    # removing arbitrary, unverified registry entries or running a former updater.
    if($process){
        if(!$process.HasExited){& taskkill.exe /PID $process.Id /T /F | Out-Null}
        $processStopped=$process.WaitForExit(5000)
    }
    if(!$processStopped){throw 'Owned app could not stop; retain isolation and discard runner'}
    foreach($name in $rules){Remove-NetFirewallRule -Name $name -ErrorAction Stop}
    foreach($key in $createdKeys){[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree($key.Substring(6),$false)}
    foreach($dir in $createdDirs){if(Test-Path -LiteralPath $dir){Remove-Item -LiteralPath $dir -Recurse -Force}}
    if(Test-Path -LiteralPath $root){Remove-Item -LiteralPath $root -Recurse -Force}
}
