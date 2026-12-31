#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('New SSH session','New serial session','New session folder','Duplicate endpoint (review settings)...','Focus session','Rename session...','Close session...','Locate saved session')][string]$Item,
 [switch]$ExplorerMenu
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
  $menuLabels=@()
  if($ExplorerMenu){
   # Count and order only the actual owned menu item siblings. Preserve the
   # strict exact-item/InvokePattern path below; no receiver-side click fallback.
   $walker=[System.Windows.Automation.TreeWalker]::ControlViewWalker
   $parent=$walker.GetParent($el)
   $itemCondition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::MenuItem)
   for($depth=0;$depth -lt 6 -and $parent;$depth++){
    if(!$owned.Contains([int]$parent.Current.ProcessId)){break}
    $candidate=@()
    foreach($entry in $parent.FindAll([System.Windows.Automation.TreeScope]::Descendants,$itemCondition)){
     try{
      if(!$entry.Current.IsOffscreen -and $owned.Contains([int]$entry.Current.ProcessId)){
       $candidate+=@([pscustomobject]@{Name=$entry.Current.Name;Y=$entry.Current.BoundingRectangle.Top})
      }
     }catch{}
    }
    $menuLabels=@($candidate | Sort-Object Y | ForEach-Object {$_.Name})
    if($menuLabels.Count -eq 4 -and ($menuLabels -join '|') -ceq 'Focus session|Rename session...|Close session...|Locate saved session'){break}
    $parent=$walker.GetParent($parent)
   }
   if($menuLabels.Count -ne 4 -or ($menuLabels -join '|') -cne 'Focus session|Rename session...|Close session...|Locate saved session'){throw ('Exact four-item owned Explorer menu missing: '+($menuLabels -join '|'))}
  }
  $pattern=$null
  if($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern,[ref]$pattern)){
   $pattern.Invoke()
  }else{
   throw 'Owned native menu item has no InvokePattern; no unsafe key/mouse fallback'
  }
  [ordered]@{pass=$true;item=$Item;ownedNativeMenu=$true;menuLabels=@($menuLabels)}|ConvertTo-Json -Compress
  exit 0
 }
 Start-Sleep -Milliseconds 200
}while((Get-Date) -lt $deadline)
# Failure-only diagnostic: enumerate menus owned by the verified executable
# and process tree only. Never inspect unrelated desktop applications.
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class WDMenuDiagnostics {
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
 public delegate bool Callback(IntPtr h,IntPtr l);
 [DllImport("user32.dll")] static extern bool EnumWindows(Callback cb,IntPtr l);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h,out RECT r);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h,StringBuilder b,int max);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h,uint flag);
 public static string[] OwnedNativeMenus(int[] owned) {
  var result=new List<string>();var pids=new HashSet<int>(owned);
  EnumWindows((h,l)=>{
   uint pid;GetWindowThreadProcessId(h,out pid);
   IntPtr owner=GetWindow(h,4);uint opid=0;if(owner!=IntPtr.Zero)GetWindowThreadProcessId(owner,out opid);
   if(!pids.Contains((int)pid)&&!pids.Contains((int)opid))return true;
   var b=new StringBuilder(128);GetClassName(h,b,b.Capacity);
   if(b.ToString()=="#32768"){RECT r;GetWindowRect(h,out r);result.Add("hwnd="+h.ToInt64()+" ownerHwnd="+owner.ToInt64()+" pid="+pid+" ownerPid="+opid+" visible="+IsWindowVisible(h)+" bounds="+r.Left+","+r.Top+","+r.Right+","+r.Bottom);}
   return true;
  },IntPtr.Zero);
  return result.ToArray();
 }
}
'@
$uiaMenus=@()
foreach($pidValue in $owned){
 foreach($ct in @([System.Windows.Automation.ControlType]::Menu,[System.Windows.Automation.ControlType]::MenuItem)){
  $conditions=[System.Windows.Automation.Condition[]]@(
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,[int]$pidValue),
   [System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,$ct)
  )
  $condition=[System.Windows.Automation.AndCondition]::new($conditions)
  foreach($el in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants,$condition)){
   try{if($owned.Contains([int]$el.Current.ProcessId) -and $uiaMenus.Count -lt 30){$uiaMenus+=@([ordered]@{pid=$el.Current.ProcessId;name=$el.Current.Name;type=$ct.ProgrammaticName;enabled=$el.Current.IsEnabled;offscreen=$el.Current.IsOffscreen;bounds=$el.Current.BoundingRectangle.ToString()})}}catch{}
  }
 }
}
$diag=[ordered]@{ownedNativeMenuWindows=@([WDMenuDiagnostics]::OwnedNativeMenus([int[]]@($owned)));ownedUiaMenus=$uiaMenus}|ConvertTo-Json -Depth 5 -Compress
throw ('Exact visible owned native context menu item was not found; verified-owner diagnostics '+$diag)
