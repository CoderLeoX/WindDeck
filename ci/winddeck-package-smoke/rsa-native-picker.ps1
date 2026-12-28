#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$FixtureRoot,
 [Parameter(Mandatory=$true)][string]$SyntheticKeyPath
)
$ErrorActionPreference='Stop'
$root=(Get-Item -LiteralPath $FixtureRoot).FullName
$key=Get-Item -LiteralPath $SyntheticKeyPath
if($key.Name -cne 'id_rsa' -or !$key.FullName.StartsWith($root.TrimEnd('\')+'\synthetic-rsa-',[StringComparison]::OrdinalIgnoreCase) -or $key.PSIsContainer){throw 'Only the newly generated synthetic fixture key is eligible'}
$owner=Get-Process -Id $OwnerPid -ErrorAction Stop
if($owner.ProcessName -ne 'WindDeck'){throw 'Expected only disposable WindDeck parent'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;
using System.Text;
public static class WindDeckDialogNative {
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
 public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
 [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc proc, IntPtr param);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWnd, EnumProc proc, IntPtr param);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd,out uint pid);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd,StringBuilder b,int count);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd,StringBuilder b,int count);
 public static string Text(IntPtr h){var b=new StringBuilder(4096);GetWindowText(h,b,b.Capacity);return b.ToString();}
 public static string Class(IntPtr h){var b=new StringBuilder(256);GetClassName(h,b,b.Capacity);return b.ToString();}
 public static IntPtr[] Windows(){var list=new List<IntPtr>();EnumWindows((h,l)=>{list.Add(h);return true;},IntPtr.Zero);return list.ToArray();}
 public static IntPtr[] Children(IntPtr parent){var list=new List<IntPtr>();EnumChildWindows(parent,(h,l)=>{list.Add(h);return true;},IntPtr.Zero);return list.ToArray();}
 public static uint Pid(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
}
'@
# Enumerate real Win32 windows rather than assuming every owned native dialog
# appears as a direct UIAutomation root child on a noninteractive CI desktop.
$processRows=@(Get-CimInstance Win32_Process)
$owned=[System.Collections.Generic.HashSet[int]]::new()
$null=$owned.Add($OwnerPid)
do{
 $changed=$false
 foreach($p in $processRows){
  if($owned.Contains([int]$p.ParentProcessId) -and $p.Name -ieq 'WindDeck.exe' -and $owned.Add([int]$p.ProcessId)){$changed=$true}
 }
}while($changed)

$deadline=(Get-Date).AddSeconds(20)
$last=@()
do{
 foreach($h in [WindDeckDialogNative]::Windows()){
  $windowPid=[int][WindDeckDialogNative]::Pid($h)
  if(!$owned.Contains($windowPid) -or ![WindDeckDialogNative]::IsWindowVisible($h)){continue}
  $title=[WindDeckDialogNative]::Text($h)
  if($title -cne 'Select a private SSH key for this connection'){continue}
  try{
   $window=[System.Windows.Automation.AutomationElement]::FromHandle($h)
   $elements=$window.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $names=@();$edit=$null;$open=$null
   foreach($el in $elements){
    try{
     $n=$el.Current.Name.Replace('&','').Trim()
     $id=$el.Current.AutomationId
     $names+=@([ordered]@{name=$n;id=$id;type=$el.Current.ControlType.ProgrammaticName})
     if($el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and ($n -in 'File name:','File name' -or $id -in '1148','1001')){
      $edit=$el
     }
     if($el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button -and $n -ceq 'Open'){$open=$el}
    }catch{}
   }
   $last=$names
   if(!$edit -or !$open){continue}
   $value=$edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
   $value.SetValue($key.FullName)
   if($value.Current.Value -cne $key.FullName){throw 'Native selected file did not match synthetic key'}
   $open.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
   [ordered]@{pass=$true;matchedTitle=$true;ownedProcess=$true;selectedSyntheticKey=$true}|ConvertTo-Json -Compress
   exit 0
  }catch{throw 'Could not operate exact owned native private-key picker'}
 }
 Start-Sleep -Milliseconds 200
}while((Get-Date) -lt $deadline)
[Console]::Error.WriteLine('RSA_PICKER_DIAGNOSTIC '+($last|ConvertTo-Json -Depth 4 -Compress))
throw 'Exact owned native private-key selection dialog not found'
