#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('Pin tab','Move earlier','Move later','Move to first in section','Move to last in section')][string]$Item,
 [ValidateSet('Any','Absent','Present')][string]$OrderMenu='Any',
 [ValidateSet('Invoke','Keyboard')][string]$Method='Invoke',
 [ValidateSet('Pinned','Unpinned','NotApplicable')][string]$ExpectedPinned='NotApplicable'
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
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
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
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
 public delegate bool EnumProc(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb,IntPtr l);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder b,int max);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint flag);
 public static string[] OwnedNativeMenus(int[] owned) {
  var rows=new List<string>();var pids=new HashSet<int>(owned);
  EnumWindows((h,l)=>{
   var owner=GetWindow(h,4);var pid=Owner(h);var ownerPid=owner==IntPtr.Zero?0u:Owner(owner);
   if(!pids.Contains((int)pid)&&!pids.Contains((int)ownerPid))return true;
   var b=new StringBuilder(128);GetClassName(h,b,b.Capacity);
   if(b.ToString()=="#32768"){RECT r;GetWindowRect(h,out r);rows.Add("hwnd="+h.ToInt64()+" owner="+owner.ToInt64()+" pid="+pid+" ownerPid="+ownerPid+" visible="+IsWindowVisible(h)+" bounds="+r.Left+","+r.Top+","+r.Right+","+r.Bottom);}
   return true;
  },IntPtr.Zero);
  return rows.ToArray();
 }

 public static uint Enter(bool release){INPUT i=new INPUT();i.type=1;i.data.ki.vk=13;i.data.ki.flags=release?2u:0u;return SendInput(1,new INPUT[]{i},Marshal.SizeOf(typeof(INPUT)));}
}
'@
$root=[System.Windows.Automation.AutomationElement]::RootElement
$itemProperty=[System.Windows.Automation.AutomationElement]::ControlTypeProperty
$itemType=[System.Windows.Automation.ControlType]::MenuItem
$conditionItem=[System.Windows.Automation.PropertyCondition]::new($itemProperty,$itemType)
function Find-OwnedItem([string]$Name){
 $found=@()
 $types=@($itemType)
 # Electron checkable menu items can be exposed as MenuItem or CheckBox.
 # This broader *control type* is allowed only for the exact Pin tab name.
 if($Name -ceq 'Pin tab'){$types+=@([System.Windows.Automation.ControlType]::CheckBox)}
 foreach($pidValue in $owned){
  foreach($ct in $types){
   $conditions=[System.Windows.Automation.Condition[]]@(
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$pidValue),
    [System.Windows.Automation.PropertyCondition]::new($itemProperty,$ct),
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Name))
   foreach($el in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.AndCondition]::new($conditions))){
    try{if(!$el.Current.IsOffscreen -and $el.Current.Name -ceq $Name -and $owned.Contains([int]$el.Current.ProcessId)){$found+=@($el)}}catch{}
   }
  }
 }
 if($found.Count -gt 1){throw ('Ambiguous owned visible menu item '+$Name)}
 if($found.Count -eq 1){return $found[0]}
}
function Get-OwnedDiagnostics {
 $entries=@()
 foreach($pidValue in $owned){
  foreach($ct in @([System.Windows.Automation.ControlType]::Menu,$itemType,[System.Windows.Automation.ControlType]::CheckBox)){
   $conditions=[System.Windows.Automation.Condition[]]@(
    [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$pidValue),
    [System.Windows.Automation.PropertyCondition]::new($itemProperty,$ct))
   foreach($el in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.AndCondition]::new($conditions))){
    try{if(!$el.Current.IsOffscreen -and $owned.Contains([int]$el.Current.ProcessId) -and $entries.Count -lt 60){
     $entries+=@([ordered]@{name=$el.Current.Name;type=$ct.ProgrammaticName;pid=$el.Current.ProcessId;enabled=$el.Current.IsEnabled;bounds=$el.Current.BoundingRectangle.ToString()})
    }}catch{}
   }
  }
 }
 return ([ordered]@{ownedNativeMenuWindows=@([WDTabMenu]::OwnedNativeMenus([int[]]@($owned)));ownedVisibleUia=$entries}|ConvertTo-Json -Depth 5 -Compress)
}
function Wait-Item([string]$Name) {
 $deadline=(Get-Date).AddSeconds(10)
 do{$el=Find-OwnedItem $Name;if($el){return $el};Start-Sleep -Milliseconds 100}while((Get-Date) -lt $deadline)
 throw ('Exact visible owned menu item not found '+$Name+'; '+(Get-OwnedDiagnostics))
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
# Positive order actions prove the actual owned submenu parent itself,
# not an unrelated checkbox accessibility implementation.
$parent=$null;$rootProof=$null;$pinState='NotApplicable';$pinControlType=$null;$pinAction=$null
if($OrderMenu -eq 'Present'){
 $parent=Wait-Item 'Move tab within pin section'
 $rootProof='Move tab within pin section'
}elseif($OrderMenu -eq 'Absent'){
 # Singleton section: verify an existing exact root-menu item before testing
 # stable absence. No claim of absence based on an invisible/missing menu.
 $rename=Wait-Item 'Rename tab'
 $duplicate=Wait-Item 'Duplicate tab'
 $rootProof='Rename tab|Duplicate tab'
 $parent=Find-OwnedItem 'Move tab within pin section'
 Start-Sleep -Milliseconds 250
 if($parent -or (Find-OwnedItem 'Move tab within pin section')){throw 'Order submenu exposed for singleton pin section'}
}else{$parent=Find-OwnedItem 'Move tab within pin section'}
$present=($null -ne $parent)
$labels=@();$keys=@();$focusProof=$null
if($Item -eq 'Pin tab'){
 if($Method -ne 'Invoke' -or $ExpectedPinned -eq 'NotApplicable'){throw 'Pin state requires exact expected checked state and owned action'}
 $pin=Wait-Item 'Pin tab'
 $pinControlType=$pin.Current.ControlType.ProgrammaticName
 if(!$pin.Current.IsEnabled){throw 'Pin checkbox disabled'}
 $toggle=$null
 $hasToggle=$pin.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern,[ref]$toggle)
 if($hasToggle){
  $pinState=[string]$toggle.Current.ToggleState
  $expect=if($ExpectedPinned -eq 'Pinned'){'On'}else{'Off'}
  if($pinState -cne $expect){throw ('Native Pin tab checked state differs: '+$pinState+' expected '+$expect)}
 }else{$pinState='Unavailable'}
 Assert-Foreground
 $invoke=$null
 if($pin.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){
  $pinAction='InvokePattern';$invoke.Invoke()
 }elseif($hasToggle){
  $pinAction='TogglePattern';$toggle.Toggle()
 }else{throw ('Exact enabled Pin tab has no native Invoke/TogglePattern; '+(Get-OwnedDiagnostics))}
}else{
 if(!$present -or !$parent.Current.IsEnabled){throw ('Order submenu not usable; '+(Get-OwnedDiagnostics))}
 # Mouse hover is the normal Windows submenu expansion gesture; neither a
 # synthetic renderer click nor an unverified desktop key is used.
 Hover-Item $parent
 # Normal hover is the user action. Its asynchronous native popup can
 # invalidate the parent UIA ExpandCollapse object, so never expand that
 # stale handle. Wait for the actual four unique owned submenu labels below.
 Start-Sleep -Milliseconds 300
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
[ordered]@{pass=$true;item=$Item;ownedNativeMenu=$true;orderMenuPresent=$present;labels=$labels;method=$Method;keyEvents=$keys;focusProof=$focusProof;rootProof=$rootProof;pinState=$pinState;pinControlType=$pinControlType;pinAction=$pinAction}|ConvertTo-Json -Depth 4 -Compress
