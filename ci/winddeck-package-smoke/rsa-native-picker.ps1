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
 [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr hWnd);
 [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hWnd);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] static extern IntPtr SendText(IntPtr hWnd,uint msg,IntPtr wParam,string text);
 [DllImport("user32.dll",CharSet=CharSet.Unicode,EntryPoint="SendMessageW")] static extern IntPtr ReadText(IntPtr hWnd,uint msg,IntPtr wParam,StringBuilder text);
 public static bool SetEdit(IntPtr h,string value){return SendText(h,0x000C,IntPtr.Zero,value)!=IntPtr.Zero;}
 public static string ReadEdit(IntPtr h){var b=new StringBuilder(4096);ReadText(h,0x000D,new IntPtr(b.Capacity),b);return b.ToString();}
 public static bool HasControlAncestor(IntPtr h,IntPtr dialog,int id){for(IntPtr p=h; p!=IntPtr.Zero && p!=dialog; p=GetParent(p)){if(GetDlgCtrlID(p)==id)return true;}return false;}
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
   # Windows common item dialogs on disposable virtual desktops may expose
   # the real File name and Open controls as UIA panes, not Edit/Button.
   # Prefer actual UIA patterns; otherwise locate only the Win32 Edit under
   # standard filename combo id 1148 and native Open id 1 of this exact
   # owned titled dialog. Never inject global keyboard/shell input.
   $mode='UIAutomation'
   if($edit -and $open){
    $value=$edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern)
    $value.SetValue($key.FullName)
    if($value.Current.Value -cne $key.FullName){throw 'Native selected file did not match synthetic key'}
    $open.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
   }else{
    $desc=@([WindDeckDialogNative]::Children($h))
    $nativeInfo=@($desc | ForEach-Object {[ordered]@{class=[WindDeckDialogNative]::Class($_);id=[WindDeckDialogNative]::GetDlgCtrlID($_);filenameAncestor=[WindDeckDialogNative]::HasControlAncestor($_,$h,1148);visible=[WindDeckDialogNative]::IsWindowVisible($_)}})
    $last=@{uia=$names;native=$nativeInfo}
    $nativeEdit=@($desc | Where-Object {[WindDeckDialogNative]::Class($_) -ceq 'Edit' -and [WindDeckDialogNative]::HasControlAncestor($_,$h,1148) -and [WindDeckDialogNative]::IsWindowVisible($_) -and [WindDeckDialogNative]::IsWindowEnabled($_)})
    $nativeOpen=@($desc | Where-Object {[WindDeckDialogNative]::GetDlgCtrlID($_) -eq 1 -and [WindDeckDialogNative]::Class($_) -ceq 'Button' -and [WindDeckDialogNative]::Text($_).Replace('&','').Trim() -ceq 'Open' -and [WindDeckDialogNative]::IsWindowVisible($_) -and [WindDeckDialogNative]::IsWindowEnabled($_)})
    if($nativeEdit.Count -ne 1 -or $nativeOpen.Count -ne 1){continue}
    if([WindDeckDialogNative]::Pid($nativeEdit[0]) -ne $windowPid -or [WindDeckDialogNative]::Pid($nativeOpen[0]) -ne $windowPid){throw 'Native dialog child process mismatch'}
    if(![WindDeckDialogNative]::SetEdit($nativeEdit[0],$key.FullName) -or [WindDeckDialogNative]::ReadEdit($nativeEdit[0]) -cne $key.FullName){throw 'Native selected file did not match synthetic key'}
    $null=[WindDeckDialogNative]::SendMessage($nativeOpen[0],0xF5,[IntPtr]::Zero,[IntPtr]::Zero)
    $mode='OwnedWin32FilenameEditAndOpen'
   }
   [ordered]@{pass=$true;matchedTitle=$true;ownedProcess=$true;selectedSyntheticKey=$true;controlMode=$mode}|ConvertTo-Json -Compress
   exit 0
  }catch{throw 'Could not operate exact owned native private-key picker'}
 }
 Start-Sleep -Milliseconds 200
}while((Get-Date) -lt $deadline)
[Console]::Error.WriteLine('RSA_PICKER_DIAGNOSTIC '+($last|ConvertTo-Json -Depth 4 -Compress))
throw 'Exact owned native private-key selection dialog not found'
