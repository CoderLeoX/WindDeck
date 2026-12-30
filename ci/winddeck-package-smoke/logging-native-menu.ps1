#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][ValidateSet('Start','Pause','Resume','Stop','Open','Reveal','Directory','Settings')][string]$Action,
 [Parameter(Mandatory=$true)][ValidateSet('Click','Disabled')][string]$Mode
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Require disposable isolated Windows CI runner'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$owner=Get-Process -Id $OwnerPid
if($owner.Path -ne $expected -or $owner.ProcessName -ne 'WindDeck'){throw 'Wrong isolated WindDeck owner'}
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class WdLogMenuNative {
 public delegate bool Callback(IntPtr h,IntPtr p);
 [StructLayout(LayoutKind.Sequential)] public struct Rect {public int L,T,R,B;}
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback f,IntPtr p);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [StructLayout(LayoutKind.Sequential)] public struct Point{public int X,Y;}
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point p);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder b,int n);
 [DllImport("user32.dll",SetLastError=true)] public static extern IntPtr SendMessageTimeout(IntPtr h,uint m,IntPtr wp,IntPtr lp,uint flags,uint ms,out IntPtr result);
 [DllImport("user32.dll")] public static extern int GetMenuItemCount(IntPtr menu);
 [DllImport("user32.dll")] public static extern IntPtr GetSubMenu(IntPtr menu,int pos);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetMenuString(IntPtr menu,uint item,StringBuilder b,int count,uint flags);
 [DllImport("user32.dll")] public static extern uint GetMenuState(IntPtr menu,uint item,uint flags);
 [DllImport("user32.dll")] public static extern bool GetMenuItemRect(IntPtr h,IntPtr menu,uint pos,out Rect rect);
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out Rect rect);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern void mouse_event(uint flags,uint dx,uint dy,uint data,UIntPtr info);
 [DllImport("user32.dll")] public static extern void keybd_event(byte code,byte scan,uint flags,UIntPtr info);
 public static uint Pid(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
 public static string Class(IntPtr h){var b=new StringBuilder(128);GetClassName(h,b,128);return b.ToString();}
 public static bool Owned(IntPtr h,uint pid){for(int i=0;h!=IntPtr.Zero&&i<12;i++,h=GetWindow(h,4))if(Pid(h)==pid)return true;return false;}
 public static string[] OwnedClasses(uint pid){var l=new List<string>();EnumWindows((h,p)=>{if(IsWindowVisible(h)&&Owned(h,pid))l.Add(Class(h));return true;},IntPtr.Zero);return l.ToArray();}
 public static IntPtr[] Menus(uint pid){var l=new List<IntPtr>();EnumWindows((h,p)=>{if(IsWindowVisible(h)&&Class(h)=="#32768"&&Owned(h,pid))l.Add(h);return true;},IntPtr.Zero);return l.ToArray();}
 // Native Win32 popup menu window lookup. Do not use Electron renderer internals.
 public static IntPtr Handle(IntPtr h){IntPtr r;if(SendMessageTimeout(h,0x1e1,IntPtr.Zero,IntPtr.Zero,2,1000,out r)==IntPtr.Zero)return IntPtr.Zero;return r;}
 public static string Label(IntPtr menu,uint pos){var b=new StringBuilder(512);GetMenuString(menu,pos,b,b.Capacity,0x400);return b.ToString().Replace("&","").Split('\t')[0].Trim();}
 public static Rect ItemRect(IntPtr h,IntPtr menu,uint pos){Rect r;if(!GetMenuItemRect(h,menu,pos,out r)&&!GetMenuItemRect(IntPtr.Zero,menu,pos,out r))throw new Exception("Native menu item rectangle unavailable");return r;}
 public static bool Inside(IntPtr h,Rect r){Rect w;if(!GetWindowRect(h,out w))return false;return r.R>r.L&&r.B>r.T&&r.L>=w.L&&r.R<=w.R&&r.T>=w.T&&r.B<=w.B;}
 public static void Hover(Rect r){if(!SetCursorPos((r.L+r.R)/2,(r.T+r.B)/2))throw new Exception("Cannot position pointer");}
 public static void Click(IntPtr h,Rect r){Hover(r);var p=new Point{X=(r.L+r.R)/2,Y=(r.T+r.B)/2};if(WindowFromPoint(p)!=h)throw new Exception("Menu item hit changed");mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static bool HitOwned(Rect r,uint pid){var p=new Point{X=(r.L+r.R)/2,Y=(r.T+r.B)/2};return Owned(WindowFromPoint(p),pid);}
 public static void ClickOwned(Rect r,uint pid){Hover(r);if(!HitOwned(r,pid))throw new Exception("Accessible native menu hit changed owner");mouse_event(2,0,0,0,UIntPtr.Zero);mouse_event(4,0,0,0,UIntPtr.Zero);}
 public static void Escape(){keybd_event(27,0,0,UIntPtr.Zero);keybd_event(27,0,2,UIntPtr.Zero);}
}
"@
function Find-MenuItem([string]$Label,[long]$ExactMenu=0) {
 $deadline=(Get-Date).AddSeconds(10)
 do {
  $found=@()
  foreach($h in [WdLogMenuNative]::Menus($OwnerPid)){
   $menu=[WdLogMenuNative]::Handle($h)
   if($menu -eq [IntPtr]::Zero -or ($ExactMenu -ne 0 -and $menu.ToInt64() -ne $ExactMenu)){continue}
   $count=[WdLogMenuNative]::GetMenuItemCount($menu)
   if($count -lt 1 -or $count -gt 100){continue}
   for($i=0;$i -lt $count;$i++){
    if([WdLogMenuNative]::Label($menu,$i) -cne $Label){continue}
    $flags=[WdLogMenuNative]::GetMenuState($menu,$i,0x400)
    if($flags -eq [uint32]::MaxValue){continue}
    try{$rect=[WdLogMenuNative]::ItemRect($h,$menu,$i)}catch{continue}
    if(![WdLogMenuNative]::Inside($h,$rect)){continue}
    $found+=@([pscustomobject]@{hwnd=$h;menu=$menu;position=$i;rect=$rect;enabled=(($flags -band 3) -eq 0);child=[WdLogMenuNative]::GetSubMenu($menu,$i)})
   }
  }
  if($found.Count -gt 1){throw "Ambiguous owned native menu label: $Label"}
  if($found.Count -eq 1){return $found[0]}
  Start-Sleep -Milliseconds 100
 }while((Get-Date) -lt $deadline)
 $diagnostic=@()
 foreach($h in [WdLogMenuNative]::Menus($OwnerPid)){
  $menu=[WdLogMenuNative]::Handle($h)
  $items=@();if($menu -ne [IntPtr]::Zero){$count=[WdLogMenuNative]::GetMenuItemCount($menu);for($i=0;$i -lt [Math]::Min($count,100);$i++){$items+=@([WdLogMenuNative]::Label($menu,$i))}}
  $diagnostic+=@([pscustomobject]@{class=[WdLogMenuNative]::Class($h);menu=$menu.ToInt64();items=$items})
 }
 $classes=@([WdLogMenuNative]::OwnedClasses($OwnerPid))
 throw ("Owned native menu item not found: $Label; ownedClasses="+($classes -join ',')+"; menuWitness="+($diagnostic|ConvertTo-Json -Compress -Depth 4))
}
function Assert-Current($item,[string]$label){
 if(![WdLogMenuNative]::Owned([WdLogMenuNative]::GetForegroundWindow(),$OwnerPid) -or ![WdLogMenuNative]::Owned($item.hwnd,$OwnerPid)){throw 'Foreground or native menu ownership changed'}
 if([WdLogMenuNative]::Handle($item.hwnd) -ne $item.menu -or [WdLogMenuNative]::Label($item.menu,$item.position) -cne $label){throw 'Native menu item identity changed'}
}
$labels=@{Start=('Start recording'+[char]0x2026);Pause='Pause recording';Resume='Resume recording';Stop='Stop recording and flush';Open='Open log';Reveal='Reveal RAW file';Directory='Open log directory';Settings=('Session logging'+[char]0x2026)}
# Electron 43 uses views::MenuRunner on Windows. Such native popup menus may
# be exposed as accessibility Menu/MenuItem rather than Win32 HMENU windows.
# This route reads only actual OS accessibility controls owned by this exact
# process; it never invokes the accessibility action or a renderer callback.
function Get-VisibleUiaItem([string]$Label) {
 $pidCondition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$OwnerPid)
 $nameCondition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::NameProperty,$Label)
 $typeCondition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ControlTypeProperty,[System.Windows.Automation.ControlType]::MenuItem)
 $match=[System.Windows.Automation.AndCondition]::new($nameCondition,$typeCondition)
 $roots=[System.Windows.Automation.AutomationElement]::RootElement.FindAll([System.Windows.Automation.TreeScope]::Children,$pidCondition)
 $items=@{}
 $walker=[System.Windows.Automation.TreeWalker]::RawViewWalker
 foreach($root in $roots){
  foreach($node in $root.FindAll([System.Windows.Automation.TreeScope]::Subtree,$match)){
   try{
    if($node.Current.ProcessId -ne $OwnerPid -or $node.Current.Name -cne $Label -or $node.Current.IsOffscreen){continue}
    $b=$node.Current.BoundingRectangle
    if($b.IsEmpty -or $b.Width -lt 8 -or $b.Height -lt 8){continue}
    $anc=$walker.GetParent($node);$menu=$null;$ids=@()
    for($i=0;$anc -and $i -lt 20;$i++){
     if($anc.Current.ProcessId -ne $OwnerPid){break}
     $ids+=($anc.GetRuntimeId() -join ',')
     if(!$menu -and $anc.Current.ControlType -eq [System.Windows.Automation.ControlType]::Menu -and !$anc.Current.IsOffscreen){$menu=$anc}
     $anc=$walker.GetParent($anc)
    }
    if(!$menu){continue}
    $rect=[WdLogMenuNative+Rect]::new();$rect.L=[int][Math]::Floor($b.Left);$rect.T=[int][Math]::Floor($b.Top);$rect.R=[int][Math]::Ceiling($b.Right);$rect.B=[int][Math]::Ceiling($b.Bottom)
    $id=($node.GetRuntimeId() -join ',')
    if(!$id){continue}
    $mb=$menu.Current.BoundingRectangle
    $items[$id]=[pscustomobject]@{element=$node;id=$id;rect=$rect;enabled=$node.Current.IsEnabled;ancestors=$ids;menuId=($menu.GetRuntimeId() -join ',');menuName=$menu.Current.Name;menuBounds=$mb}
   }catch [System.Windows.Automation.ElementNotAvailableException]{continue}
  }
 }
 if($items.Count -gt 1){throw "Ambiguous process-owned native accessibility menu label $Label"}
 if($items.Count -eq 1){return @($items.Values)[0]}
 return $null
}
function Find-UiaItem([string]$Label) {
 $deadline=(Get-Date).AddSeconds(12)
 do{$found=Get-VisibleUiaItem $Label;if($found){return $found};Start-Sleep -Milliseconds 100}while((Get-Date) -lt $deadline)
 throw ("Actual native accessibility MenuItem not found: $Label; owned window classes="+(@([WdLogMenuNative]::OwnedClasses($OwnerPid)) -join ','))
}
function Assert-UiaCurrent($item,[string]$Label){
 if(![WdLogMenuNative]::Owned([WdLogMenuNative]::GetForegroundWindow(),$OwnerPid)){throw 'Foreground owner changed before native accessibility action'}
 $fresh=Get-VisibleUiaItem $Label
 if(!$fresh -or $fresh.id -cne $item.id -or $fresh.menuId -cne $item.menuId -or $fresh.enabled -ne $item.enabled){throw 'Accessible menu identity/state changed'}
 foreach($k in 'L','T','R','B'){if([Math]::Abs($fresh.rect.$k-$item.rect.$k) -gt 1){throw 'Accessible menu geometry changed'}}
}
function Assert-UiaHit($item){
 if(![WdLogMenuNative]::HitOwned($item.rect,$OwnerPid)){throw 'Accessible menu pointer hit wrong process'}
 $point=[System.Windows.Point]::new(($item.rect.L+$item.rect.R)/2,($item.rect.T+$item.rect.B)/2)
 $walker=[System.Windows.Automation.TreeWalker]::RawViewWalker
 $hit=[System.Windows.Automation.AutomationElement]::FromPoint($point)
 for($i=0;$hit -and $i -lt 15;$i++){
  if($hit.Current.ProcessId -ne $OwnerPid){break}
  if(($hit.GetRuntimeId() -join ',') -ceq $item.id){return}
  $hit=$walker.GetParent($hit)
 }
 throw 'OS accessibility hit did not resolve to the selected native MenuItem'
}
if(!@([WdLogMenuNative]::Menus($OwnerPid)).Count){
 Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
 $p=Find-UiaItem 'Log'
 if(!$p.enabled){throw 'Native accessibility Log submenu unexpectedly disabled'}
 $label=$labels[$Action]
 if(Get-VisibleUiaItem $label){throw 'Action visible before exact submenu opened'}
 Assert-UiaCurrent $p 'Log'
 [WdLogMenuNative]::Hover($p.rect)
 Assert-UiaHit $p
 $item=Find-UiaItem $label
 Assert-UiaCurrent $item $label
 # Native Views may expose submenu as a separate popup tree. In that case
 # accept only a new menu physically attached to the verified parent row.
 $nearLeft=[Math]::Abs($item.menuBounds.Right-$p.rect.L) -le 24
 $nearRight=[Math]::Abs($item.menuBounds.Left-$p.rect.R) -le 24
 if($item.ancestors -notcontains $p.id -and ($item.menuId -eq $p.menuId -or $item.menuBounds.IsEmpty -or !($nearLeft -or $nearRight))){throw 'Accessible item not in the opened Log submenu'}
 if($Mode -eq 'Disabled'){
  if($item.enabled){throw "Native action should be disabled: $Action"}
  [WdLogMenuNative]::Escape();Start-Sleep -Milliseconds 100
  if(Get-VisibleUiaItem 'Log'){if(![WdLogMenuNative]::Owned([WdLogMenuNative]::GetForegroundWindow(),$OwnerPid)){throw 'Menu foreground owner changed'};[WdLogMenuNative]::Escape()}
 }else{
  if(!$item.enabled){throw "Native action unexpectedly disabled: $Action"}
  [WdLogMenuNative]::Hover($item.rect)
  Assert-UiaHit $item
  Assert-UiaCurrent $item $label
  [WdLogMenuNative]::ClickOwned($item.rect,$OwnerPid)
 }
 $deadline=(Get-Date).AddSeconds(5)
 do{if(!(Get-VisibleUiaItem 'Log')){break};Start-Sleep -Milliseconds 100}while((Get-Date) -lt $deadline)
 if(Get-VisibleUiaItem 'Log'){throw 'Actual accessible native context menu did not close'}
 [ordered]@{pass=$true;nativeMenu=$true;nativeWin32Menu=$false;nativeBackend='Windows UIAutomation';ownerPid=$OwnerPid;submenu='Log';action=$Action;mode=$Mode;enabled=$item.enabled;osMouseClick=($Mode -eq 'Click');popupClosed=$true}|ConvertTo-Json -Compress
 exit 0
}
$parent=Find-MenuItem 'Log'
Assert-Current $parent 'Log'
if(!$parent.enabled -or $parent.child -eq [IntPtr]::Zero){throw 'Expected actual Log submenu'}
[WdLogMenuNative]::Hover($parent.rect)
$item=Find-MenuItem ($labels[$Action]) ($parent.child.ToInt64())
Assert-Current $item ($labels[$Action])
if($Mode -eq 'Disabled'){
 if($item.enabled){throw "Native action should be disabled: $Action"}
 # Escape only while the verified process-owned native popup is open.
 [WdLogMenuNative]::Escape();Start-Sleep -Milliseconds 100
 if(@([WdLogMenuNative]::Menus($OwnerPid)).Count){[WdLogMenuNative]::Escape()}
}else{
 if(!$item.enabled){throw "Native action unexpectedly disabled: $Action"}
 # One OS mouse click; never reissue a potentially admitted recording command.
 $last=[WdLogMenuNative]::ItemRect($item.hwnd,$item.menu,[uint32]$item.position)
 if($last.L -ne $item.rect.L -or $last.T -ne $item.rect.T -or $last.R -ne $item.rect.R -or $last.B -ne $item.rect.B){throw "Native menu geometry changed before click"}
 [WdLogMenuNative]::Click($item.hwnd,$last)
}
$deadline=(Get-Date).AddSeconds(5)
do {
 if(!@([WdLogMenuNative]::Menus($OwnerPid)).Count){break}
 Start-Sleep -Milliseconds 50
}while((Get-Date) -lt $deadline)
if(@([WdLogMenuNative]::Menus($OwnerPid)).Count){throw 'Native context menu did not close'}
[ordered]@{pass=$true;nativeMenu=$true;nativeWin32Menu=$true;nativeBackend='Win32 HMENU';ownerPid=$OwnerPid;submenu='Log';action=$Action;mode=$Mode;enabled=$item.enabled;osMouseClick=($Mode -eq 'Click');popupClosed=$true}|ConvertTo-Json -Compress
