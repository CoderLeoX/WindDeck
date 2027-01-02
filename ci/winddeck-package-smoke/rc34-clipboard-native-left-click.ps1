#requires -Version 5.1
[CmdletBinding(DefaultParameterSetName='Click')]
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true,ParameterSetName='Click')][Parameter(Mandatory=$true,ParameterSetName='Move')][int]$X,
 [Parameter(Mandatory=$true,ParameterSetName='Click')][Parameter(Mandatory=$true,ParameterSetName='Move')][int]$Y,
 [Parameter(Mandatory=$true,ParameterSetName='Click')][Parameter(Mandatory=$true,ParameterSetName='Move')][long]$ExpectedHwnd,
 [Parameter(Mandatory=$true,ParameterSetName='Click')][Parameter(Mandatory=$true,ParameterSetName='Move')][int]$ExpectedTargetPid,
 [Parameter(Mandatory=$true,ParameterSetName='Move')][switch]$Move
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Windows CI native pointer fixture only'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$ownSession=(Get-Process -Id $PID -ErrorAction Stop).SessionId
if($ownSession -le 0 -or (Get-Process -Id $OwnerPid -ErrorAction Stop).SessionId -ne $ownSession -or (Get-Process -Id $ExpectedTargetPid -ErrorAction Stop).SessionId -ne $ownSession){throw 'Not exact same interactive CI session; no pointer action'}
$rows=@(Get-CimInstance Win32_Process)
$owner=$rows|Where-Object {$_.ProcessId -eq $OwnerPid}|Select-Object -First 1
if(!$owner -or $owner.Name -ine 'WindDeck.exe' -or $owner.ExecutablePath -ine $expected){throw 'Wrong disposable WindDeck owner'}
$owned=[System.Collections.Generic.HashSet[int]]::new()
$null=$owned.Add($OwnerPid)
do{
 $changed=$false
 foreach($p in $rows){if($owned.Contains([int]$p.ParentProcessId) -and $p.Name -ieq 'WindDeck.exe' -and $p.ExecutablePath -ieq $expected -and $owned.Add([int]$p.ProcessId)){$changed=$true}}
}while($changed)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WindDeckMouse {
 [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left,Top,Right,Bottom; }
 [StructLayout(LayoutKind.Sequential)] public struct MONITORINFO { public uint cbSize; public RECT monitor,work; public uint flags; }
 [DllImport("user32.dll")] public static extern bool GetClipCursor(out RECT rect);
 [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);
 [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h,uint flags);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr h,ref MONITORINFO info);
 public static MONITORINFO Info(IntPtr window) {
  var i=new MONITORINFO();i.cbSize=(uint)Marshal.SizeOf(typeof(MONITORINFO));
  if(!GetMonitorInfo(MonitorFromWindow(window,2),ref i)) throw new InvalidOperationException("GetMonitorInfo failed");
  return i;
 }

 [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx,dy; public uint mouseData,dwFlags,time; public UIntPtr dwExtraInfo; }
 [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public MOUSEINPUT mi; }
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h,uint flags);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
 [DllImport("user32.dll",SetLastError=true)] public static extern uint SendInput(uint n, INPUT[] p,int cb);
 public static uint Owner(IntPtr h){uint pid;GetWindowThreadProcessId(h,out pid);return pid;}
 [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int key);
 public static int LeftClick(IntPtr target,uint targetPid,int x,int y){
  POINT requested=new POINT();requested.X=x;requested.Y=y;
  POINT actual;
  if(!GetCursorPos(out actual)||actual.X!=x||actual.Y!=y||GetAncestor(WindowFromPoint(requested),2)!=target||GetAncestor(GetForegroundWindow(),2)!=target||Owner(target)!=targetPid||(GetAsyncKeyState(1)&0x8000)!=0)return 0;
  INPUT a=new INPUT();a.type=0;a.mi.dwFlags=0x0002;
  INPUT b=new INPUT();b.type=0;b.mi.dwFlags=0x0004;
  int size=Marshal.SizeOf(typeof(INPUT));
  int n=(int)SendInput(2,new INPUT[]{a,b},size);
  if(n==1)SendInput(1,new INPUT[]{b},size); // release an incomplete own injected down only
  return n;
 }
}
'@
function Rect-Data($r){return [ordered]@{left=$r.Left;top=$r.Top;right=$r.Right;bottom=$r.Bottom}}
function Physical-Display($window){
 $clip=New-Object WindDeckMouse+RECT
 if(![WindDeckMouse]::GetClipCursor([ref]$clip)){throw 'GetClipCursor failed'}
 $info=[WindDeckMouse]::Info($window)
 $vx=[WindDeckMouse]::GetSystemMetrics(76);$vy=[WindDeckMouse]::GetSystemMetrics(77)
 $vw=[WindDeckMouse]::GetSystemMetrics(78);$vh=[WindDeckMouse]::GetSystemMetrics(79)
 if($vw -le 0 -or $vh -le 0){throw 'Invalid virtual desktop bounds'}
 return [ordered]@{
  monitor=(Rect-Data $info.monitor);work=(Rect-Data $info.work);clip=(Rect-Data $clip)
  virtual=[ordered]@{left=$vx;top=$vy;right=($vx+$vw);bottom=($vy+$vh)}
 }
}
$pt=New-Object WindDeckMouse+POINT
$pt.X=$X;$pt.Y=$Y
function RootAtPoint {
 $h=[WindDeckMouse]::WindowFromPoint($pt)
 if($h -eq [IntPtr]::Zero){throw 'No native window at verified point'}
 $root=[WindDeckMouse]::GetAncestor($h,2)
 if($root -eq [IntPtr]::Zero){throw 'No native root at verified point'}
 $pidValue=[WindDeckMouse]::Owner($root)
 if(!$owned.Contains([int]$pidValue) -or [int]$pidValue -ne $ExpectedTargetPid){throw 'Native point not owned by exact verified WindDeck PID'}
 $proc=Get-Process -Id $ExpectedTargetPid -ErrorAction Stop
 if($proc.ProcessName -ne 'WindDeck' -or !$proc.Path -or ![string]::Equals([IO.Path]::GetFullPath($proc.Path),[IO.Path]::GetFullPath($expected),[StringComparison]::OrdinalIgnoreCase)){throw 'Exact native target executable changed; no pointer action'}
 return $root
}
$target=RootAtPoint
if($ExpectedHwnd -le 0 -or $ExpectedTargetPid -le 0 -or $target.ToInt64() -ne $ExpectedHwnd -or [WindDeckMouse]::GetAncestor([WindDeckMouse]::GetForegroundWindow(),2) -ne $target){throw 'Exact selected WindDeck target not foreground; no pointer action'}
function Assert-PointInDisplay($window){
 $d=Physical-Display $window
 foreach($bounds in @($d.monitor,$d.work,$d.clip,$d.virtual)){if($X -lt $bounds.left -or $X -ge $bounds.right -or $Y -lt $bounds.top -or $Y -ge $bounds.bottom){throw 'Point outside actual owned display; no pointer action'}}
 return $d
}
$display=Assert-PointInDisplay $target
if(([WindDeckMouse]::GetAsyncKeyState(1) -band 0x8000) -ne 0){throw 'Left mouse button already held; no pointer action'}
if($Move){
 if(![WindDeckMouse]::SetCursorPos($X,$Y)){throw 'SetCursorPos failed'}
 Start-Sleep -Milliseconds 180
}
$actual=New-Object WindDeckMouse+POINT
if(![WindDeckMouse]::GetCursorPos([ref]$actual) -or $actual.X -ne $X -or $actual.Y -ne $Y){
 $detail=[ordered]@{expected=[ordered]@{x=$X;y=$Y};actual=[ordered]@{x=$actual.X;y=$actual.Y};display=(Physical-Display $target)}|ConvertTo-Json -Depth 5 -Compress
 throw ('Native cursor differs; no click; '+$detail)
}
if((RootAtPoint) -ne $target -or [WindDeckMouse]::GetAncestor([WindDeckMouse]::GetForegroundWindow(),2) -ne $target -or $target.ToInt64() -ne $ExpectedHwnd){throw 'Native pointer target changed; no click'}
$null=Assert-PointInDisplay $target
if($Move){
 [ordered]@{pass=$true;nativeMove=$true;x=$X;y=$Y;ownerPid=[WindDeckMouse]::Owner($target);exactForeground=$true;exactWindowFromPoint=$true;targetHwnd=$target.ToInt64();cursor=[ordered]@{x=$actual.X;y=$actual.Y};display=$display}|ConvertTo-Json -Depth 5 -Compress
 exit 0
}
# No repositioning after the separate real mouse move/renderer hit check.
if(([WindDeckMouse]::GetAsyncKeyState(1) -band 0x8000) -ne 0){throw 'Left mouse button held before click; no click'}
$foregroundBefore=[WindDeckMouse]::GetForegroundWindow()
if([WindDeckMouse]::LeftClick($target,[uint32]$ExpectedTargetPid,$X,$Y) -ne 2){throw 'Native SendInput incomplete; no retry'}
[ordered]@{pass=$true;nativeLeftClick=$true;x=$X;y=$Y;ownerPid=[WindDeckMouse]::Owner($target);exactForeground=$true;exactWindowFromPoint=$true;targetHwnd=$target.ToInt64();foregroundHwndBefore=$foregroundBefore.ToInt64();foregroundHwndAfter=([WindDeckMouse]::GetForegroundWindow()).ToInt64()}|ConvertTo-Json -Compress
