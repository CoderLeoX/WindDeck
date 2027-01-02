#requires -Version 5.1
param([Parameter(Mandatory=$true)][int]$OwnerPid,[Parameter(Mandatory=$true)][string]$Exe)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Windows CI foreground fixture only'}
if($OwnerPid -le 0 -or [IO.Path]::GetFileName($Exe) -cne 'WindDeck.exe'){throw 'Unexpected fixture application identity'}
$exactExe=[IO.Path]::GetFullPath($Exe)
$owner=Get-Process -Id $OwnerPid -ErrorAction Stop
if($owner.ProcessName -ne 'WindDeck' -or !$owner.Path -or ![string]::Equals([IO.Path]::GetFullPath($owner.Path),$exactExe,[StringComparison]::OrdinalIgnoreCase)){throw 'Wrong exact fixture owner executable'}
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class Rc24OwnedForeground {
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
 [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
 [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach);
 public static uint Owner(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
 public static IntPtr Foreground(){return GetAncestor(GetForegroundWindow(),2);}
 // Caller has verified both the intended window and current foreground
 // belong only to the disposable app or this helper's own temporary form.
 public static bool Raise(IntPtr target,IntPtr expectedCurrent){
  if(!IsWindow(target)||Foreground()!=expectedCurrent)return false;
  if(SetForegroundWindow(target))return true;
  uint p;uint ft=GetWindowThreadProcessId(expectedCurrent,out p),ct=GetCurrentThreadId();
  if(ft==0||ct==0||ft==ct)return false;
  if(!AttachThreadInput(ct,ft,true))return false;
  try { if(Foreground()!=expectedCurrent)return false;return SetForegroundWindow(target); }
  finally { AttachThreadInput(ct,ft,false); }
 }
}
'@
function Assert-OwnedTarget([IntPtr]$h){
 if($h -eq [IntPtr]::Zero -or ![Rc24OwnedForeground]::IsWindow($h)){throw 'Exact owned window vanished'}
 $p=[int][Rc24OwnedForeground]::Owner($h);$originalPid=$p
 for($i=0;$i -lt 8;$i++){
  $proc=Get-Process -Id $p -ErrorAction Stop
  if($proc.ProcessName -ne 'WindDeck' -or !$proc.Path -or ![string]::Equals([IO.Path]::GetFullPath($proc.Path),$exactExe,[StringComparison]::OrdinalIgnoreCase)){throw 'Not exact selected executable ancestry'}
  if($p -eq $OwnerPid){return $originalPid}
  $row=Get-CimInstance Win32_Process -Filter ('ProcessId = '+$p) -ErrorAction Stop
  if(!$row -or !$row.ParentProcessId -or [int]$row.ParentProcessId -eq $p){throw 'Wrong fixture parent chain'}
  $p=[int]$row.ParentProcessId
 }
 throw 'Fixture foreground does not descend from exact owner PID'
}
function Wait-ExactForeground([IntPtr]$wanted,[IntPtr]$other){
 $deadline=[DateTime]::UtcNow.AddSeconds(5)
 do {
  [Windows.Forms.Application]::DoEvents()
  $fg=[Rc24OwnedForeground]::Foreground()
  if($fg -eq $wanted){return}
  if($fg -ne $other){throw 'Unexpected third-party foreground; refusing focus operation'}
  Start-Sleep -Milliseconds 35
 }while([DateTime]::UtcNow -lt $deadline)
 throw 'Exact foreground handoff timed out'
}
$target=[Rc24OwnedForeground]::Foreground();$targetPid=Assert-OwnedTarget $target
$form=New-Object Windows.Forms.Form
try {
 $form.Text='WindDeck isolated temporary focus witness'
 $form.Size=[Drawing.Size]::new(400,130)
 $form.StartPosition='CenterScreen'
 $form.ShowInTaskbar=$false
 $form.TopMost=$true
 $null=$form.Handle
 $temporary=[Rc24OwnedForeground]::GetAncestor($form.Handle,2)
 if($temporary -eq [IntPtr]::Zero -or [int][Rc24OwnedForeground]::Owner($temporary) -ne $PID){throw 'Temporary window not owned by exact helper'}
 if([Rc24OwnedForeground]::Foreground() -ne $target -or (Assert-OwnedTarget $target) -ne $targetPid){throw 'Exact app lost foreground before own interruption'}
 $form.Show();$form.Activate()
 if([Rc24OwnedForeground]::Foreground() -eq $target){$null=[Rc24OwnedForeground]::Raise($temporary,$target)}
 Wait-ExactForeground $temporary $target
 if([int][Rc24OwnedForeground]::Owner($temporary) -ne $PID){throw 'Focus interruption ownership changed'}
 # Keep interruption long enough to deliver a genuine native window blur.
 [Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 175
 if((Assert-OwnedTarget $target) -ne $targetPid -or [Rc24OwnedForeground]::Foreground() -ne $temporary){throw 'Wrong app/temporary foreground before exact return'}
 $form.TopMost=$false
 $null=[Rc24OwnedForeground]::Raise($target,$temporary)
 Wait-ExactForeground $target $temporary
 if((Assert-OwnedTarget $target) -ne $targetPid){throw 'App foreground owner changed after return'}
 $proof=[pscustomobject]@{pass=$true;exactAppBefore=$true;temporaryOwned=$true;actualOwnForeground=$true;exactAppAfter=$true;ownerPid=$OwnerPid;targetPid=$targetPid;temporaryPid=$PID;distinctTemporary=($temporary -ne $target);nativeFocusInterruption=$true}
}finally{
 if($form -and !$form.IsDisposed){
  # On failure restore only when this verified temporary window itself owns
  # foreground and the original selected app handle is still exact.
  try{if($temporary -and [Rc24OwnedForeground]::Foreground() -eq $temporary -and (Assert-OwnedTarget $target) -eq $targetPid){$form.TopMost=$false;$null=[Rc24OwnedForeground]::Raise($target,$temporary)}}catch{}
  $form.Close();$form.Dispose()
 }
}
if(!$proof -or !$form.IsDisposed -or [Rc24OwnedForeground]::Foreground() -ne $target -or (Assert-OwnedTarget $target) -ne $targetPid){throw 'Exact own temporary foreground cleanup/return failed'}
$proof|Add-Member -NotePropertyName temporaryDisposed -NotePropertyValue $true
$proof|Add-Member -NotePropertyName appForegroundAfterCleanup -NotePropertyValue $true
$proof|ConvertTo-Json -Compress
