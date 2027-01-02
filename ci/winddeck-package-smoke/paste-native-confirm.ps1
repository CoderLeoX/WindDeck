#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$CommandText,

 [ValidateSet('Observe','Cancel','Paste','Close','Default')][string]$Action,
 [ValidateSet('Clipboard','CLI','CLIControl','CLITruncated')][string]$Kind,
 [int]$OmittedBytes=0
)
$ErrorActionPreference='Stop'
if($CommandText -notmatch '^WD_PASTE_[A-Za-z0-9_]+$'){throw 'Expected isolated fixture'}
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
$deadline=(Get-Date).AddSeconds(15)
$last=@()
do {
 $diagnostic=@()
 foreach($h in [WindDeckDialogNative]::Windows()){
  $windowPid=[int][WindDeckDialogNative]::Pid($h)
  if(!$owned.Contains($windowPid) -or ![WindDeckDialogNative]::IsWindowVisible($h)){continue}
  $names=@([WindDeckDialogNative]::Text($h))
  $nativeButtons=@{}
  foreach($child in [WindDeckDialogNative]::Children($h)){
   $txt=[WindDeckDialogNative]::Text($child)
   $names+=$txt
   if([WindDeckDialogNative]::Class($child) -eq 'Button'){$nativeButtons[($txt.Replace('&','').Trim())]=$child}
  }
  $cancel=$null;$send=$null;$window=$null
  try{
   $window=[System.Windows.Automation.AutomationElement]::FromHandle($h)
   $elements=$window.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $names+=@($window.Current.Name)
   foreach($el in $elements){
    try{
     $name=$el.Current.Name
     $names+=$name
     if($el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button){
      if($name.Replace('&','').Trim() -ceq 'Cancel'){$cancel=$el}
      if($name.Replace('&','').Trim() -ceq 'Paste'){$send=$el}
     }
    }catch{}
   }
  }catch{}
  $all=$names -join "\`n"
  $hasCommand=$all.Contains($CommandText)
  $hasPrompt=if($Kind -eq 'Clipboard'){$all.Contains('Paste multiple lines?')}elseif($Kind -eq 'CLIControl'){
   $all.Contains('Paste text containing control characters?') -and $all.Contains($CommandText+'\x03safe\x1b[31m\\literal') -and -not $all.Contains([string][char]3) -and -not $all.Contains([string][char]27)
  }elseif($Kind -eq 'CLITruncated'){
   $OmittedBytes -gt 0 -and $all.Contains('Paste this text?') -and $all.Contains("Preview truncated: $OmittedBytes UTF-8 bytes omitted. The entire text will be pasted.")
  }else{$all.Contains('Paste') -and $hasCommand}
  $diagnostic+=@([ordered]@{pid=$windowPid;class=[WindDeckDialogNative]::Class($h);titleMatchesWindDeck=([WindDeckDialogNative]::Text($h) -match 'WindDeck');namesCount=$names.Count;nativeButtons=@($nativeButtons.Keys);uiaCancel=($null -ne $cancel);uiaSend=($null -ne $send);hasCommand=$hasCommand;hasPrompt=$hasPrompt})
  if(!$hasCommand -or !$hasPrompt){continue}
  if((!$cancel -or !$send) -and (!$nativeButtons.ContainsKey('Cancel') -or !$nativeButtons.ContainsKey('Paste'))){continue}
  $focusedCancel=$false
  try{$focused=[System.Windows.Automation.AutomationElement]::FocusedElement;$focusedCancel=($owned.Contains([int]$focused.Current.ProcessId) -and $focused.Current.Name.Replace('&','').Trim() -ceq 'Cancel')}catch{}
  $cancelHandle=[IntPtr]::Zero
  if($cancel){$cancelHandle=[IntPtr]$cancel.Current.NativeWindowHandle}
  if($cancelHandle -eq [IntPtr]::Zero -and $nativeButtons.ContainsKey('Cancel')){$cancelHandle=$nativeButtons['Cancel']}
  $nativeDefaultCancel=$false
  if($cancelHandle -ne [IntPtr]::Zero){
   $result=[WindDeckDialogNative]::SendMessage($h,0x400,[IntPtr]::Zero,[IntPtr]::Zero).ToInt64()
   $nativeDefaultCancel=((($result -shr 16) -band 0xffff) -eq 0x534b) -and (($result -band 0xffff) -eq [WindDeckDialogNative]::GetDlgCtrlID($cancelHandle))
  }
  $defaultCancel=$focusedCancel -or $nativeDefaultCancel
  if(!$defaultCancel){throw 'Matching native prompt found but default Cancel was not established'}
  if($Action -eq 'Close'){$null=[WindDeckDialogNative]::SendMessage($h,0x10,[IntPtr]::Zero,[IntPtr]::Zero)}
  elseif($Action -ne 'Observe'){
   $button=if($Action -eq 'Default'){'Cancel'}else{$Action}
   $selected=if($button -eq 'Cancel'){$cancel}else{$send}
   if($selected){$selected.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()}
   else{$null=[WindDeckDialogNative]::SendMessage($nativeButtons[$button],0xF5,[IntPtr]::Zero,[IntPtr]::Zero)}
  }


  [ordered]@{pass=$true;action=$Action;matchingCommandText=$true;kind=$Kind;defaultCancel=$defaultCancel;uiaFocusCancel=$focusedCancel;nativeDefaultButtonCancel=$nativeDefaultCancel}|ConvertTo-Json -Compress
  exit 0
 }
 $last=$diagnostic
 Start-Sleep -Milliseconds 200
}while((Get-Date) -lt $deadline)
[Console]::Error.WriteLine('NATIVE_DIALOG_ERROR '+($last|ConvertTo-Json -Depth 5 -Compress))
throw 'Exact owned native paste confirmation not located'
