#requires -Version 5.1
# Explicit native Explorer witness for isolated fixture logs. Never opens a
# viewer, sends a keyboard shortcut, or acts on an Explorer window that existed
# before this fixture's first reveal.
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('Baseline','Prepare','Verify','ObserveNone')][string]$Action,
 [Parameter(Mandatory=$true)][string]$Directory,
 [Parameter(Mandatory=$true)][string]$BaselineFile,
 [string]$ExpectedPath
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -and $env:ALLOW_COMPANY_ISOLATED_LOG_TEST -ne 'yes'){throw 'Require authorized isolated recording test'}
$owner=Get-Process -Id $OwnerPid
$exactExe=(Resolve-Path -LiteralPath $Exe).Path
if($owner.Path -ne $exactExe -or $owner.ProcessName -ne 'WindDeck'){throw 'Wrong isolated WindDeck owner'}
$dirItem=Get-Item -LiteralPath $Directory
if(!$dirItem.PSIsContainer){throw 'Synthetic recording directory missing'}
$folder=$dirItem.FullName.TrimEnd('\')
function Same([string]$a,[string]$b) {return [string]::Equals($a,$b,[StringComparison]::OrdinalIgnoreCase)}
# Windows PowerShell 5.1 stdout may use an OEM code page. Transfer the
# independently observed Unicode path losslessly as UTF-8 JSON in ASCII base64.
function Write-Witness([object]$data) {
 $json=ConvertTo-Json -InputObject $data -Compress -Depth 5
 $encoded=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json))
 'WD_RAW_NATIVE_V1:'+$encoded
}
function ShellRows {
 $shell=New-Object -ComObject Shell.Application
 $result=@()
 foreach($w in @($shell.Windows())){
  try{
   if([IO.Path]::GetFileName([string]$w.FullName) -ne 'explorer.exe'){continue}
   $handle=([long]$w.HWND).ToString()
   if($handle -eq '0'){continue}
   # Avoid collecting any paths or selected items from unrelated user windows.
   $inFixture=Same (([string]$w.Document.Folder.Self.Path).TrimEnd('\')) $folder
   $selected=$null;$count=0
   if($inFixture){
    $items=$w.Document.SelectedItems()
    $count=[int]$items.Count
    if($count -eq 1){$selected=[string]$items.Item(0).Path}
   }
   $result+=@([pscustomobject]@{handle=$handle;inFixture=$inFixture;selected=$selected;count=$count;window=$w})
  }catch{
   # A newly navigating shell window may not expose Document until the next poll.
  }
 }
 return $result
}
if($Action -eq 'Baseline'){
 $rows=@(ShellRows)
 if(@($rows|Where-Object inFixture).Count){throw 'Synthetic directory was already open before this test'}
 # Retain every readable Shell window handle even if its Document has not
 # finished navigating. Refuse to mistake a pre-existing but not yet ready
 # Explorer window for a fixture-owned one.
 $shell=New-Object -ComObject Shell.Application
 $handles=@(foreach($w in @($shell.Windows())){
  try{
   $h=([long]$w.HWND).ToString()
   if($h -ne '0'){$h}
  }catch{}
 })
 $json=ConvertTo-Json -InputObject @($handles) -Compress
 [IO.File]::WriteAllText($BaselineFile,$json,(New-Object Text.UTF8Encoding($false)))
 Write-Witness ([pscustomobject]@{pass=$true;action='Baseline';baselineCount=$handles.Count})
 return
}
$baseline=@(Get-Content -LiteralPath $BaselineFile -Raw|ConvertFrom-Json)
function Close-Owned([object]$row){
 if(!$row.inFixture -or $row.handle -in $baseline){throw 'Refused to close a non-test-owned Explorer window'}
 # Verify COM still identifies precisely this synthetic directory.
 if(!(Same (([string]$row.window.Document.Folder.Self.Path).TrimEnd('\')) $folder)){throw 'Explorer moved before close'}
 [void]$row.window.Quit()
}
function Wait-NoFixture {
 $deadline=(Get-Date).AddSeconds(10)
 do{
  $remaining=@(ShellRows|Where-Object inFixture)
  if(!$remaining.Count){return}
  Start-Sleep -Milliseconds 150
 }while((Get-Date) -lt $deadline)
 throw 'Fixture Explorer window did not close'
}
if($Action -eq 'Prepare'){
 foreach($row in @(ShellRows|Where-Object inFixture)){Close-Owned $row}
 Wait-NoFixture
 Write-Witness ([pscustomobject]@{pass=$true;action='Prepare';fixtureOpenBeforeClick=0})
 return
}
if($Action -eq 'ObserveNone'){
 $deadline=(Get-Date).AddSeconds(2)
 $checks=0
 do{
  if(@(ShellRows|Where-Object inFixture).Count){throw 'Empty RAW click unexpectedly opened an Explorer window'}
  $checks++
  Start-Sleep -Milliseconds 150
 }while((Get-Date) -lt $deadline)
 Write-Witness ([pscustomobject]@{pass=$true;action='ObserveNone';noFixtureWindow=$true;checks=$checks})
 return
}
if(!$ExpectedPath){throw 'Missing exact expected RAW file'}
$expected=Get-Item -LiteralPath $ExpectedPath
if($expected.PSIsContainer -or $expected.Extension -ne '.raw' -or ($expected.Attributes -band [IO.FileAttributes]::ReparsePoint) -or !(Same ($expected.Directory.FullName.TrimEnd('\')) $folder)){
 throw 'Expected path is not a regular RAW slice directly in the fixture directory'
}
$full=$expected.FullName
$deadline=(Get-Date).AddSeconds(18)
$match=$null
do{
 $rows=@(ShellRows|Where-Object inFixture)
 foreach($row in $rows){
  if($row.handle -in $baseline){throw 'Native reveal targeted an Explorer window that existed before the test'}
 }
 $exact=@($rows|Where-Object {$_.count -eq 1 -and (Same $_.selected $full)})
 if($exact.Count -eq 1){$match=$exact[0];break}
 if($exact.Count -gt 1){throw 'Ambiguous native RAW file selection'}
 Start-Sleep -Milliseconds 150
}while((Get-Date) -lt $deadline)
if(!$match){throw 'Real Explorer did not select exactly the expected RAW file'}
# Meet the selected-file assertion twice across UI settling and verify still
# the same exact window, then close solely the synthetic fixture window.
Start-Sleep -Milliseconds 200
$stable=@(ShellRows|Where-Object {$_.handle -eq $match.handle -and $_.inFixture -and $_.count -eq 1 -and (Same $_.selected $full)})
if($stable.Count -ne 1){throw 'RAW selection was not stable in the same Explorer window'}
Close-Owned $stable[0]
Wait-NoFixture
Write-Witness ([pscustomobject]@{
 pass=$true;action='Verify';nativeExplorer=$true;selected=$full;folder=$folder;count=1;
 priorWindow=$false;closedOwned=$true;handle=$match.handle
})
