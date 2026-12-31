#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('Pin tab','Move earlier','Move later','Move to first in section','Move to last in section')][string]$Item,
 [ValidateSet('Any','Absent','Present')][string]$OrderMenu='Any',
 [ValidateSet('Invoke','Keyboard')][string]$Method='Invoke'
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true' -and $env:ALLOW_DISPOSABLE_SMOKE -ne 'yes'){throw 'Require disposable runner'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$rows=@(Get-CimInstance Win32_Process)
$owner=$rows|Where-Object {$_.ProcessId -eq $OwnerPid}|Select-Object -First 1
if(!$owner -or $owner.Name -ine 'WindDeck.exe' -or $owner.ExecutablePath -ine $expected){throw 'Wrong disposable WindDeck owner'}
$owned=[System.Collections.Generic.HashSet[int]]::new()
$null=$owned.Add($OwnerPid)
do{
 $changed=$false
 foreach($p in $rows){if($owned.Contains([int]$p.ParentProcessId) -and $p.Name -ieq 'WindDeck.exe' -and $p.ExecutablePath -ieq $expected -and $owned.Add([int]$p.ProcessId)){$changed=$true}}
}while($changed)
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WDTabMenu {
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X,Y; }
 [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort vk,scan; public uint flags,time; public UIntPtr extra; }
 [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
 [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION data; }
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll",SetLastError=true)] public static extern uint SendInput(uint n,INPUT[] p,int cb);
 public static uint Owner(IntPtr h){uint p; GetWindowThreadProcessId(h,out p);return p;}
 public static uint Enter(bool release){INPUT i=new INPUT();i.type=1;i.data.ki.vk=13;i.data.ki.flags=release?2u:0u;return SendInput(1,new INPUT[]{i},Marshal.SizeOf(typeof(INPUT)));}
}
'@
$root=[System.Windows.Automation.AutomationElement]::RootElement
$itemProperty=[System.Windows.Automation.AutomationElement]::ControlTypeProperty
$itemType=[System.Windows.Automation.ControlType]::MenuItem
$conditionItem=[System.Windows.Automation.PropertyCondition]::new($itemProperty,$itemType)
function Find-OwnedItem([string]$Name){
 $found=@()
 foreach($pidValue in $owned){
  $conditions=[System.Windows.Automation.Condition[]]@(
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$pidValue),
   $conditionItem,
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Name))
  foreach($el in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.AndCondition]::new($conditions))){
   try{if(!$el.Current.IsOffscreen -and $el.Current.Name -ceq $Name -and $owned.Contains([int]$el.Current.ProcessId)){$found+=@($el)}}catch{}
  }
 }
 if($found.Count -gt 1){throw ('Ambiguous owned visible menu item '+$Name)}
 if($found.Count -eq 1){return $found[0]}
}
function Wait-Item([string]$Name) {
 $deadline=(Get-Date).AddSeconds(10)
 do{$el=Find-OwnedItem $Name;if($el){return $el};Start-Sleep -Milliseconds 100}while((Get-Date) -lt $deadline)
 throw ('Exact visible owned menu item not found '+$Name)
}
function Assert-Foreground(){
 if(!$owned.Contains([int][WDTabMenu]::Owner([WDTabMenu]::GetForegroundWindow()))){throw 'Owned WindDeck is not foreground; no native menu input'}
}
function Hover-Item($el){
 Assert-Foreground
 $r=$el.Current.BoundingRectangle
 if($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2){throw 'Invalid exact menu-item rect'}
 $pt=New-Object WDTabMenu+POINT
 $pt.X=[int]($r.Left+$r.Width/2);$pt.Y=[int]($r.Top+$r.Height/2)
 if(!$owned.Contains([int][WDTabMenu]::Owner([WDTabMenu]::WindowFromPoint($pt)))){throw 'Menu geometry not owned; no pointer move'}
 if(![WDTabMenu]::SetCursorPos($pt.X,$pt.Y)){throw 'Native cursor move failed'}
}
function Invoke-Item($el){
 Assert-Foreground
 if(!$el.Current.IsEnabled){throw 'Cannot invoke disabled native menu item'}
 $pattern=$null
 if(!$el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){throw 'Owned native menu no InvokePattern; no unsafe fallback'}
 $pattern.Invoke()
}
# Pin tab is the existing native root-menu action and independently proves
# the exact root popup is present even when both pin sections are singletons.
$pin=Wait-Item 'Pin tab'
$parent=Find-OwnedItem 'Move tab within pin section'
$present=($null -ne $parent)
if($OrderMenu -eq 'Absent' -and $present){throw 'Order submenu exposed for singleton pin section'}
if($OrderMenu -eq 'Present' -and !$present){throw 'Order submenu missing'}
$labels=@();$keys=@();$focusProof=$null
if($Item -eq 'Pin tab'){
 if($Method -ne 'Invoke'){throw 'Pin state changes only through existing exact invoke route'}
 Invoke-Item $pin
}else{
 if(!$present -or !$parent.Current.IsEnabled){throw 'Order submenu not usable'}
 # Mouse hover is the normal Windows submenu expansion gesture; neither a
 # synthetic renderer click nor an unverified desktop key is used.
 Hover-Item $parent
 $names=@('Move earlier','Move later','Move to first in section','Move to last in section')
 $items=@()
 foreach($name in $names){
  $el=Wait-Item $name
  $items+=@([pscustomobject]@{el=$el;label=$name;enabled=$el.Current.IsEnabled;top=$el.Current.BoundingRectangle.Top})
 }
 $ordered=@($items|Sort-Object top)
 if(($ordered.label -join '|') -cne ($names -join '|')){throw 'Wrong native submenu order'}
 $labels=@($ordered|ForEach-Object{[ordered]@{label=$_.label;enabled=$_.enabled}})
 $target=@($items|Where-Object {$_.label -ceq $Item})[0]
 if(!$target.enabled){throw 'Requested native order action disabled'}
 if($Method -eq 'Keyboard'){
  Hover-Item $target.el
  Start-Sleep -Milliseconds 180
  # Windows menu providers sometimes report selection on the native item
  # rather than moving UIA FocusedElement from the owner. Accept only exact
  # native item identity with a documented focus/selection property, and
  # retry SetFocus once without sending any keyboard input.
  function Get-ExactItemFocusProof {
   $el=Find-OwnedItem $Item
   if(!$el -or !$el.Current.IsEnabled){return}
   $focused=[System.Windows.Automation.AutomationElement]::FocusedElement
   if($focused -and $focused.Current.Name -ceq $Item -and $owned.Contains([int]$focused.Current.ProcessId) -and $focused.Current.IsEnabled){
    return 'FocusedElement'
   }
   if($el.Current.HasKeyboardFocus){return 'HasKeyboardFocus'}
   $selection=$null
   if($el.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern,[ref]$selection) -and $selection.Current.IsSelected){return 'SelectionItem'}
  }
  $focusProof=Get-ExactItemFocusProof
  if(!$focusProof){
   try{$target.el.SetFocus()}catch{}
   Start-Sleep -Milliseconds 150
   $focusProof=Get-ExactItemFocusProof
  }
  if(!$focusProof){throw 'Exact owned native submenu focus unavailable; no keyboard input'}
  Assert-Foreground
  # The OS owns menu activation semantics. It may activate on keydown;
  # release immediately after the real hold and assert exact once/zero TX in JS.
  if([WDTabMenu]::Enter($false) -ne 1){throw 'Native Enter keydown could not be delivered'}
  $keys+=@('keydown')
  try{Start-Sleep -Milliseconds 90}finally{
   if([WDTabMenu]::Enter($true) -ne 1){throw 'Native Enter release could not be delivered'}
   $keys+=@('keyup')
  }
 }else{Invoke-Item $target.el}
}
[ordered]@{pass=$true;item=$Item;ownedNativeMenu=$true;orderMenuPresent=$present;labels=$labels;method=$Method;keyEvents=$keys;focusProof=$focusProof}|ConvertTo-Json -Depth 4 -Compress
