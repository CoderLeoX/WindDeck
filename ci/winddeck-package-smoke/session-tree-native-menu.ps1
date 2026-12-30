#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('New SSH session','New serial session','New session folder','Duplicate endpoint (review settings)...','Focus session','Close session...')][string]$Item
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -and $env:ALLOW_DISPOSABLE_SMOKE -ne 'yes'){throw 'Require disposable runner'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$rows=@(Get-CimInstance Win32_Process)
$owner=$rows | Where-Object {$_.ProcessId -eq $OwnerPid} | Select-Object -First 1
if(!$owner -or $owner.Name -ine 'WindDeck.exe' -or $owner.ExecutablePath -ine $expected){throw 'Wrong disposable WindDeck owner'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$owned=[System.Collections.Generic.HashSet[int]]::new()
$null=$owned.Add($OwnerPid)
do{
 $changed=$false
 foreach($p in $rows){
  if($owned.Contains([int]$p.ParentProcessId) -and $p.Name -ieq 'WindDeck.exe' -and $p.ExecutablePath -ieq $expected -and $owned.Add([int]$p.ProcessId)){$changed=$true}
 }
}while($changed)
$root=[System.Windows.Automation.AutomationElement]::RootElement
$deadline=(Get-Date).AddSeconds(12)
do{
 $matches=@()
 foreach($pidValue in $owned){
  $conditions=[System.Windows.Automation.Condition[]]@(
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$pidValue),
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::MenuItem),
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Item)
  )
  $condition=[System.Windows.Automation.AndCondition]::new($conditions)
  $found=$root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition)
  foreach($el in $found){
   try{
    if($el.Current.IsEnabled -and !$el.Current.IsOffscreen -and $el.Current.Name -ceq $Item -and $owned.Contains([int]$el.Current.ProcessId)){
     $matches+=@($el)
    }
   }catch{}
  }
 }
 if($matches.Count -gt 1){throw 'Ambiguous owned context menu item'}
 if($matches.Count -eq 1){
  $el=$matches[0]
  $pattern=$null
  if($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){
   $pattern.Invoke()
  }else{
   throw 'Owned native menu item has no InvokePattern; no unsafe key/mouse fallback'
  }
  [ordered]@{pass=$true;item=$Item;ownedNativeMenu=$true}|ConvertTo-Json -Compress
  exit 0
 }
 Start-Sleep -Milliseconds 200
}while((Get-Date) -lt $deadline)
throw 'Exact visible owned native context menu item was not found'
