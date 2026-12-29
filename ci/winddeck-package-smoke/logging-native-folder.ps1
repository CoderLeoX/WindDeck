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
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class WdOwnedWindows {
 public delegate bool Callback(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback fn, IntPtr p);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 public static IntPtr[] All(){var r=new List<IntPtr>();EnumWindows((h,p)=>{r.Add(h);return true;},IntPtr.Zero);return r.ToArray();}
 [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h,int id);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h,Callback fn,IntPtr p);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr wp,string lp);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr wp,StringBuilder lp);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr wp,IntPtr lp);
 public static IntPtr[] Children(IntPtr h){var r=new List<IntPtr>();EnumChildWindows(h,(w,p)=>{r.Add(w);return true;},IntPtr.Zero);return r.ToArray();}
 public static string Text(IntPtr h){var s=new StringBuilder(2048);SendMessage(h,13,(IntPtr)2048,s);return s.ToString();}
 public static uint Pid(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
 public static string Class(IntPtr h){var s=new StringBuilder(256);GetClassName(h,s,256);return s.ToString();}
 public static bool Owned(IntPtr h,uint pid){for(int i=0;h!=IntPtr.Zero&&i<12;i++,h=GetWindow(h,4))if(Pid(h)==pid)return true;return false;}
}
"@
$root=[System.Windows.Automation.AutomationElement]::RootElement
$deadline=(Get-Date).AddSeconds(15)
$dialog=$null
do{
 $matches=@();$ownedRows=@()
 foreach($h in [WdOwnedWindows]::All()){
  if(![WdOwnedWindows]::Owned($h,$OwnerPid)){continue}
  $cl=[WdOwnedWindows]::Class($h);$vis=[WdOwnedWindows]::IsWindowVisible($h)
  $ownedRows+=@([pscustomobject]@{handle=$h.ToInt64();process=[WdOwnedWindows]::Pid($h);class=$cl;visible=$vis})
  if($cl -eq '#32770' -and $vis){try{$w=[System.Windows.Automation.AutomationElement]::FromHandle($h);if($w){$matches+=@($w)}}catch{}}
 }
 if($matches.Count -eq 1){$dialog=$matches[0];$dlg=[IntPtr]$dialog.Current.NativeWindowHandle;break}
 Start-Sleep -Milliseconds 150
}while((Get-Date) -lt $deadline)
if(!$dialog){throw ('Exact process-owned native folder dialog not observed: '+(ConvertTo-Json -Compress -InputObject @($ownedRows)))}
if($dlg -eq [IntPtr]::Zero -or ![WdOwnedWindows]::Owned($dlg,$OwnerPid) -or [WdOwnedWindows]::Class($dlg) -ne '#32770'){throw 'Native folder HWND ownership invalid'}
function Find-ExactControl([int]$Id,[string]$Class){
 $rows=@([WdOwnedWindows]::Children($dlg)|Where-Object { [WdOwnedWindows]::GetDlgCtrlID($_) -eq $Id -and [WdOwnedWindows]::Class($_) -eq $Class -and [WdOwnedWindows]::IsWindowVisible($_) })
 if($rows.Count -ne 1){throw "Ambiguous native child control $Id $Class count=$($rows.Count)"};return $rows[0]
}
if($Action -eq 'Cancel'){
 $b=Find-ExactControl 2 'Button'
 if(![WdOwnedWindows]::PostMessage($b,0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Native Cancel button message failed'}
}else{
 $eds=@([WdOwnedWindows]::Children($dlg)|Where-Object { [WdOwnedWindows]::Class($_) -eq 'Edit' -and [WdOwnedWindows]::IsWindowVisible($_) -and [WdOwnedWindows]::GetDlgCtrlID($_) -in @(1001,1148,1152) })
 if($eds.Count -ne 1){$meta=@([WdOwnedWindows]::Children($dlg)|Where-Object {[WdOwnedWindows]::IsWindowVisible($_)}|ForEach-Object {[pscustomobject]@{id=[WdOwnedWindows]::GetDlgCtrlID($_);class=[WdOwnedWindows]::Class($_)}});throw ('Native edit ambiguity: '+(ConvertTo-Json -Compress -InputObject $meta))}
 $ed=$eds[0];[void][WdOwnedWindows]::SendMessage($ed,12,[IntPtr]::Zero,$Directory)
 if([WdOwnedWindows]::Text($ed) -ne $Directory){throw 'Native folder edit value mismatch'}
 $b=Find-ExactControl 1 'Button'
 if(![WdOwnedWindows]::PostMessage($b,0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Native Select button message failed'}
}
[pscustomobject]@{pass=$true;action=$Action;owner=$OwnerPid;nativeDialog=$true}|ConvertTo-Json -Compress
