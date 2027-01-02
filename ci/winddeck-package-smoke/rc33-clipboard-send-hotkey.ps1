#requires -Version 5.1
param([Parameter(Mandatory=$true)][int]$OwnerPid)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Windows CI keyboard fixture only'}
$owner=Get-Process -Id $OwnerPid -ErrorAction Stop
if($owner.ProcessName -ne 'WindDeck'){throw 'Expected exact test app owner'}
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Rc33ClipboardNativeKeys {
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] public static extern void keybd_event(byte key,byte scan,uint flags,UIntPtr extra);
 [DllImport("user32.dll")] public static extern uint MapVirtualKey(uint code,uint mapType);
 public static uint ForegroundPid(){uint p;GetWindowThreadProcessId(GetForegroundWindow(),out p);return p;}
 public static byte Scan(byte k){uint scan=MapVirtualKey(k,0);if(scan==0||scan>255)throw new InvalidOperationException("No native scan code");return (byte)scan;}
 public static void Down(byte k){keybd_event(k,Scan(k),0,UIntPtr.Zero);}
 public static void Up(byte k){keybd_event(k,Scan(k),2,UIntPtr.Zero);}
}
'@
$processRows=@(Get-CimInstance Win32_Process)
$owned=[System.Collections.Generic.HashSet[int]]::new()
$null=$owned.Add($OwnerPid)
do{
 $changed=$false
 foreach($p in $processRows){
  if($owned.Contains([int]$p.ParentProcessId) -and $p.Name -ieq 'WindDeck.exe' -and $owned.Add([int]$p.ProcessId)){$changed=$true}
 }
}while($changed)
$foreground=[Rc33ClipboardNativeKeys]::ForegroundPid()
if(!$owned.Contains([int]$foreground)){throw 'Foreground is not the verified disposable application'}
try {
 [Rc33ClipboardNativeKeys]::Down(0x11)
 [Rc33ClipboardNativeKeys]::Down(0x10)
 if(!($owned.Contains([int][Rc33ClipboardNativeKeys]::ForegroundPid()))){throw 'Keyboard target changed'}
 [Rc33ClipboardNativeKeys]::Down(0x56)
 [Rc33ClipboardNativeKeys]::Up(0x56)
}finally{
 [Rc33ClipboardNativeKeys]::Up(0x10)
 [Rc33ClipboardNativeKeys]::Up(0x11)
}
[ordered]@{pass=$true;ownedForeground=$true;nativeKeyboard='Ctrl+Shift+V';scanCodes=@([Rc33ClipboardNativeKeys]::Scan(0x11),[Rc33ClipboardNativeKeys]::Scan(0x10),[Rc33ClipboardNativeKeys]::Scan(0x56));ownerPid=$OwnerPid}|ConvertTo-Json -Compress
