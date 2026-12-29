#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('Select','Cancel')][string]$Action,
 [Parameter(Mandatory=$true)][string]$Directory
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -and $env:ALLOW_COMPANY_ISOLATED_LOG_TEST -ne 'yes'){throw 'Require authorized isolated recording test'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$owner=Get-Process -Id $OwnerPid
if($owner.Path -ne $expected -or $owner.ProcessName -ne 'WindDeck'){throw 'Wrong isolated WindDeck owner'}
if(!(Test-Path -LiteralPath $Directory -PathType Container)){throw 'Synthetic chosen directory missing'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$root=[System.Windows.Automation.AutomationElement]::RootElement
$deadline=(Get-Date).AddSeconds(15)
$dialog=$null
do{
 $windows=$root.FindAll([System.Windows.Automation.TreeScope]::Children,[System.Windows.Automation.Condition]::TrueCondition)
 $matches=@()
 foreach($w in $windows){try{if($w.Current.ProcessId -eq $OwnerPid -and $w.Current.ClassName -eq '#32770' -and !$w.Current.IsOffscreen){$matches+=@($w)}}catch{}}
 if($matches.Count -eq 1){$dialog=$matches[0];break}
 Start-Sleep -Milliseconds 150
}while((Get-Date) -lt $deadline)
if(!$dialog){throw 'Exact process-owned native folder dialog not observed'}
$all=$dialog.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
$rows=@()
foreach($e in $all){try{if($e.Current.IsEnabled -and !$e.Current.IsOffscreen){$rows+=@([pscustomobject]@{element=$e;id=$e.Current.AutomationId;type=$e.Current.ControlType.ProgrammaticName;name=$e.Current.Name})}}catch{}}
function Invoke-Exact([object]$row){
 $pattern=$row.element.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
 if(!$pattern){throw 'Native dialog button has no invoke pattern'}
 $pattern.Invoke()
}
if($Action -eq 'Cancel'){
 $b=@($rows|Where-Object {$_.type -eq 'ControlType.Button' -and $_.id -eq '2'})
 if($b.Count -ne 1){throw ('Native Cancel button missing: '+(($rows|Select id,type,name|ConvertTo-Json -Compress)))}
 Invoke-Exact $b[0]
}else{
 $ed=@($rows|Where-Object {$_.type -eq 'ControlType.Edit' -and $_.id -eq '1148'})
 if($ed.Count -ne 1){$ed=@($rows|Where-Object {$_.type -eq 'ControlType.Edit' -and $_.id -eq '1001'})}
 if($ed.Count -ne 1){throw ('Native folder edit ambiguity: '+(($rows|Select id,type,name|ConvertTo-Json -Compress)))}
 $vp=$ed[0].element.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern);if(!$vp -or $vp.Current.IsReadOnly){throw 'Folder edit not writable'}
 $vp.SetValue($Directory);if($vp.Current.Value -ne $Directory){throw 'Native folder input mismatch'}
 $b=@($rows|Where-Object {$_.type -eq 'ControlType.Button' -and $_.id -eq '1'})
 if($b.Count -ne 1){throw ('Native Select button missing: '+(($rows|Select id,type,name|ConvertTo-Json -Compress)))}
 Invoke-Exact $b[0]
}
[pscustomobject]@{pass=$true;action=$Action;owner=$OwnerPid;nativeDialog=$true}|ConvertTo-Json -Compress
