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
 [StructLayout(LayoutKind.Sequential)] public struct Point { public int X,Y; public Point(int x,int y){X=x;Y=y;} }
 [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left,Top,Right,Bottom; }
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect r);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point p);
 [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr extra);
 [DllImport("user32.dll",SetLastError=true)] public static extern IntPtr SendMessageTimeout(IntPtr h,uint msg,UIntPtr w,IntPtr l,uint flags,uint timeout,out UIntPtr result);
 public static bool ExactCaption(IntPtr target,int x,int y){
  if(x < -32768 || x > 32767 || y < -32768 || y > 32767)return false;
  IntPtr hit=WindowFromPoint(new Point(x,y)); if(hit==IntPtr.Zero || GetAncestor(hit,2)!=target)return false;
  UIntPtr result;
  // WM_NCHITTEST / HTCAPTION, never a client renderer control, menu or close button.
  IntPtr lp=new IntPtr(unchecked((int)((uint)(ushort)x|((uint)(ushort)y<<16))));
  return SendMessageTimeout(target,0x84,UIntPtr.Zero,lp,0x2,100,out result)!=IntPtr.Zero && result.ToUInt64()==2;
 }
 public static bool FindCaption(IntPtr target,out Point point){
  point=new Point();Rect r;
  if(!IsWindowVisible(target)||!GetWindowRect(target,out r)||r.Right-r.Left<100||r.Bottom-r.Top<25)return false;
  // Sample only the top frame across its interior, no window buttons.
  int width=r.Right-r.Left;
  for(int dy=10;dy<=48;dy+=4)for(int frac=2;frac<=6;frac++){
   int y=r.Top+dy,x=r.Left+width*frac/8;
   if(y<r.Bottom && ExactCaption(target,x,y)){point=new Point(x,y);return true;}
  }
  return false;
 }
 public static int ClickCaption(IntPtr target,IntPtr expectedCurrent,Point p,uint targetOwner,uint currentOwner){
  if(Foreground()!=expectedCurrent || !IsWindow(target)||Owner(target)!=targetOwner||Owner(expectedCurrent)!=currentOwner||!ExactCaption(target,p.X,p.Y)||(GetAsyncKeyState(1)&0x8000)!=0)return 0;
  if(!SetCursorPos(p.X,p.Y))return 0;
  Point actual;
  if(!GetCursorPos(out actual)||actual.X!=p.X||actual.Y!=p.Y||Foreground()!=expectedCurrent||Owner(target)!=targetOwner||Owner(expectedCurrent)!=currentOwner||!ExactCaption(target,p.X,p.Y))return 0;
  // Exactly one real physical left click on the exact verified nonclient caption.
  mouse_event(0x0002,0,0,0,UIntPtr.Zero);try{}finally{mouse_event(0x0004,0,0,0,UIntPtr.Zero);}
  return 1;
 }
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
$script:phases=New-Object System.Collections.Generic.List[object]
$script:stage='initial'
function Record-Phase([string]$stage,[IntPtr]$appTarget,[IntPtr]$temporaryTarget,[string]$method='observe'){
 $script:stage=$stage
 $fg=[Rc24OwnedForeground]::Foreground()
 $fgPid=if($fg -ne [IntPtr]::Zero){[int][Rc24OwnedForeground]::Owner($fg)}else{0}
 $row=[pscustomobject]@{phase=$stage;method=$method;currentHwnd=$fg.ToInt64();currentPid=$fgPid;appHwnd=$appTarget.ToInt64();temporaryHwnd=$temporaryTarget.ToInt64();exactApp=($fg -eq $appTarget);exactTemporary=($temporaryTarget -ne [IntPtr]::Zero -and $fg -eq $temporaryTarget)}
 $script:phases.Add($row)
 # Standard error keeps the stdout native proof strict JSON. Failure logs preserve exact state.
 [Console]::Error.WriteLine('FOCUS_PHASE '+($row|ConvertTo-Json -Compress))
 return $fg
}
function Wait-ExactForeground([string]$phase,[IntPtr]$wanted,[IntPtr]$other,[IntPtr]$appTarget,[IntPtr]$temporaryTarget,[int]$milliseconds=5000,[bool]$allowClosedOwn=$false){
 $deadline=[DateTime]::UtcNow.AddMilliseconds($milliseconds)
 do {
  [Windows.Forms.Application]::DoEvents()
  $fg=[Rc24OwnedForeground]::Foreground()
  if($fg -eq $wanted){$null=Record-Phase $phase $appTarget $temporaryTarget 'foreground-observed';return $true}
  # A closed own window can briefly produce zero foreground; never act on a third-party window.
  if($fg -ne $other -and !($allowClosedOwn -and $fg -eq [IntPtr]::Zero)){$null=Record-Phase ($phase+'-unexpected') $appTarget $temporaryTarget;throw ('Unexpected third-party foreground at '+$phase)}
  Start-Sleep -Milliseconds 35
 }while([DateTime]::UtcNow -lt $deadline)
 $null=Record-Phase ($phase+'-timeout') $appTarget $temporaryTarget
 return $false
}
function Click-OwnedCaption([string]$phase,[IntPtr]$wanted,[IntPtr]$current,[IntPtr]$appTarget,[IntPtr]$temporaryTarget,[int]$appPid){
 if([Rc24OwnedForeground]::Foreground() -ne $current -or (Assert-OwnedTarget $appTarget) -ne $appPid -or [int][Rc24OwnedForeground]::Owner($temporaryTarget) -ne $PID){throw ('Owned caption precondition changed at '+$phase)}
 $point=New-Object 'Rc24OwnedForeground+Point'
 if(![Rc24OwnedForeground]::FindCaption($wanted,[ref]$point)){$null=Record-Phase ($phase+'-no-caption') $appTarget $temporaryTarget 'no-click';return $false}
 # Revalidate HWND ownership and hit immediately inside the physical click helper.
 if([Rc24OwnedForeground]::ClickCaption($wanted,$current,$point,[uint32]$PID,[uint32]$appPid) -ne 1){$null=Record-Phase ($phase+'-refused') $appTarget $temporaryTarget 'no-click';return $false}
 $null=Record-Phase ($phase+'-clicked') $appTarget $temporaryTarget 'exact-native-caption-physical-click'
 return $true
}
$target=[Rc24OwnedForeground]::Foreground();$targetPid=Assert-OwnedTarget $target
$temporary=[IntPtr]::Zero
$form=New-Object Windows.Forms.Form
$proof=$null
try {
 $null=Record-Phase 'initial-exact-app' $target $temporary
 $form.Text='WindDeck isolated temporary focus witness'
 $form.Size=[Drawing.Size]::new(400,130)
 $form.StartPosition='CenterScreen'
 $form.ShowInTaskbar=$false
 $form.TopMost=$true
 $null=$form.Handle
 $temporary=[Rc24OwnedForeground]::GetAncestor($form.Handle,2)
 if($temporary -eq [IntPtr]::Zero -or $temporary -eq $target -or [int][Rc24OwnedForeground]::Owner($temporary) -ne $PID){throw 'Temporary window not owned by exact helper'}
 # The actual v5 native failure proved creating the own Form.Handle can
 # itself acquire foreground. Accept only those two exact owned windows,
 # never a third-party foreground; initial exact app was already observed.
 $createdForeground=Record-Phase 'own-temporary-created' $target $temporary
 if(($createdForeground -ne $target -and $createdForeground -ne $temporary) -or (Assert-OwnedTarget $target) -ne $targetPid -or [int][Rc24OwnedForeground]::Owner($temporary) -ne $PID){throw 'Unexpected foreground before exact own interruption'}
 if([Rc24OwnedForeground]::Foreground() -ne $createdForeground){throw 'Foreground changed before own temporary Show'}
 if(!$form.Visible -and ![Rc24OwnedForeground]::IsWindowVisible($temporary)){$form.Show()}
 $beforeActivation=[Rc24OwnedForeground]::Foreground()
 if($beforeActivation -ne $target -and $beforeActivation -ne $temporary){$null=Record-Phase 'own-temporary-show-unexpected' $target $temporary;throw 'Unexpected foreground after own temporary Show'}
 if($beforeActivation -eq $target){$form.Activate();if([Rc24OwnedForeground]::Foreground() -eq $target){$null=[Rc24OwnedForeground]::Raise($temporary,$target)}}
 if(!(Wait-ExactForeground 'own-temporary-acquire' $temporary $target $target $temporary 600)){
  if(!(Click-OwnedCaption 'own-temporary' $temporary $target $target $temporary $targetPid)){throw 'Own temporary foreground could not be acquired without unsafe click'}
  if(!(Wait-ExactForeground 'own-temporary-after-click' $temporary $target $target $temporary)){throw 'Own temporary exact foreground acquisition timed out'}
 }
 if([int][Rc24OwnedForeground]::Owner($temporary) -ne $PID -or ![Rc24OwnedForeground]::IsWindowVisible($temporary)){throw 'Visible exact own focus interruption ownership changed'}
 # Keep interruption long enough to deliver a genuine native window blur.
 [Windows.Forms.Application]::DoEvents();Start-Sleep -Milliseconds 175
 if((Assert-OwnedTarget $target) -ne $targetPid -or [Rc24OwnedForeground]::Foreground() -ne $temporary){throw 'Wrong app/temporary foreground before exact return'}
 $null=Record-Phase 'own-temporary-held' $target $temporary
 # Actual previous fixtures produced trusted blur/focus when their cleanup closed
 # this exact own temporary. Dispose it now as the primary user-equivalent return,
 # rather than requiring SetForegroundWindow to foreground an app while the
 # temporary remains alive (blocked under Windows foreground policy).
 if((Record-Phase 'own-temporary-close-request' $target $temporary 'dispose-own-foreground') -ne $temporary -or $temporary -eq [IntPtr]::Zero -or [int][Rc24OwnedForeground]::Owner($temporary) -ne $PID){throw 'Exact own temporary lost foreground before disposal'}
 $form.Close();$form.Dispose()
 if(!$form.IsDisposed){throw 'Exact own temporary disposal failed'}
 if(!(Wait-ExactForeground 'own-app-return-after-dispose' $target $temporary $target $temporary 5000 $true)){throw 'Exact original app foreground return after own temporary disposal timed out'}
 if((Assert-OwnedTarget $target) -ne $targetPid){throw 'App foreground owner changed after return'}
 $proof=[pscustomobject]@{pass=$true;exactAppBefore=$true;temporaryOwned=$true;actualOwnForeground=$true;exactAppAfter=$true;ownerPid=$OwnerPid;targetPid=$targetPid;temporaryPid=$PID;distinctTemporary=($temporary -ne $target);nativeFocusInterruption=$true}
}finally{
 if($form -and !$form.IsDisposed){
  # On failure dispose only our own window. If a third-party window now
  # owns foreground, never activate any window and require that exact foreign
  # HWND/PID to remain unchanged after disposing our inactive helper.
  $cleanupBefore=Record-Phase 'failure-own-temporary-cleanup' $target $temporary 'dispose-own-window'
  $foreign=($cleanupBefore -ne [IntPtr]::Zero -and $cleanupBefore -ne $target -and $cleanupBefore -ne $temporary)
  if($foreign){
   $foreignPid=[int][Rc24OwnedForeground]::Owner($cleanupBefore)
   $form.Dispose()
   $cleanupAfter=Record-Phase 'failure-foreign-foreground-observed' $target $temporary 'dispose-own-inactive-only'
   if($cleanupAfter -ne $cleanupBefore -or [int][Rc24OwnedForeground]::Owner($cleanupAfter) -ne $foreignPid){throw 'Unexpected third-party foreground changed during own inactive cleanup; no activation was attempted'}
   $null=Record-Phase 'failure-foreign-foreground-unchanged' $target $temporary 'no-activation'
  }elseif($temporary -ne [IntPtr]::Zero -and $cleanupBefore -eq $temporary -and [int][Rc24OwnedForeground]::Owner($temporary) -eq $PID){
   $form.Close();$form.Dispose()
  }else{
   # Our helper is inactive; never Close or activate an app. Preserve the
   # exact observed nonzero foreground, including the original app, on disposal.
   $observedPid=if($cleanupBefore -ne [IntPtr]::Zero){[int][Rc24OwnedForeground]::Owner($cleanupBefore)}else{0}
   $form.Dispose()
   $cleanupAfter=Record-Phase 'failure-inactive-cleanup-observed' $target $temporary 'dispose-own-inactive-only'
   if($cleanupBefore -ne [IntPtr]::Zero -and ($cleanupAfter -ne $cleanupBefore -or [int][Rc24OwnedForeground]::Owner($cleanupAfter) -ne $observedPid)){throw 'Observed foreground changed during own inactive cleanup; no activation was attempted'}
   $null=Record-Phase 'failure-inactive-cleanup-no-activation' $target $temporary 'no-activation'
  }
 }
 $null=Record-Phase 'final-observed-foreground' $target $temporary
}
if(!$proof -or !$form.IsDisposed -or [Rc24OwnedForeground]::Foreground() -ne $target -or (Assert-OwnedTarget $target) -ne $targetPid){throw 'Exact own temporary foreground cleanup/return failed'}
$proof|Add-Member -NotePropertyName temporaryDisposed -NotePropertyValue $true
$proof|Add-Member -NotePropertyName appForegroundAfterCleanup -NotePropertyValue $true
$proof|Add-Member -NotePropertyName nativePhases -NotePropertyValue @($script:phases.ToArray())
$proof|ConvertTo-Json -Compress -Depth 5
