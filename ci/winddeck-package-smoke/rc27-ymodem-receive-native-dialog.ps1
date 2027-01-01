#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][string]$Root,
 [Parameter(Mandatory=$true)][string]$Destination,
 [Parameter(Mandatory=$true)][ValidateSet('SaveSelect','SaveCancel','ConfirmReceive','ConfirmCancel')][string]$Action
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Windows CI only'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$owner=Get-Process -Id $OwnerPid -ErrorAction Stop
if($owner.Path -ne $expected -or $owner.ProcessName -ne 'WindDeck'){throw 'Wrong isolated WindDeck owner'}
$rootPath=(Resolve-Path -LiteralPath $Root).Path
if((Split-Path -Leaf $rootPath) -notmatch '^WD-RC27-YRECEIVE-[0-9a-f]{16}$' -or (Split-Path -Leaf (Split-Path -Parent $rootPath)) -ne 'data-winddeck'){throw 'Unexpected test destination root'}
$full=[IO.Path]::GetFullPath($Destination)
if((Split-Path -Parent $full) -ne $rootPath -or (Split-Path -Leaf $full) -notmatch '^(chooser-cancel|confirm-cancel|success|race|cancel-button|cancel-ctrlc|late|overcap|drain-failure)\.bin$'){throw 'Destination is outside exact synthetic root'}
if(Test-Path -LiteralPath $full){throw 'Synthetic destination exists before confirmation'}
if((Get-Item -LiteralPath $rootPath).Attributes-band [IO.FileAttributes]::ReparsePoint){throw 'Synthetic root is redirected'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class WdReceiveOwned {
 public delegate bool Callback(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumWindows(Callback fn, IntPtr p);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint pid);
 [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr h,uint cmd);
 [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h,StringBuilder s,int n);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h,Callback fn,IntPtr p);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr h);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr wp,string lp);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h,uint m,IntPtr wp,StringBuilder lp);
 [DllImport("user32.dll",EntryPoint="SendMessageW")] public static extern IntPtr SendPtr(IntPtr h,uint m,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h,uint m,IntPtr wp,IntPtr lp);
 [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h,int index);
 public static IntPtr[] All(){var r=new List<IntPtr>();EnumWindows((h,p)=>{r.Add(h);return true;},IntPtr.Zero);return r.ToArray();}
 public static IntPtr[] Children(IntPtr h){var r=new List<IntPtr>();EnumChildWindows(h,(w,p)=>{r.Add(w);return true;},IntPtr.Zero);return r.ToArray();}
 public static string Text(IntPtr h){var s=new StringBuilder(4096);SendMessage(h,13,(IntPtr)4096,s);return s.ToString();}
 public static uint Pid(IntPtr h){uint p;GetWindowThreadProcessId(h,out p);return p;}
 public static string Class(IntPtr h){var s=new StringBuilder(256);GetClassName(h,s,256);return s.ToString();}
 [StructLayout(LayoutKind.Sequential)] public struct RECT { public int l,t,r,b; }
 [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO {
  public uint cbSize,flags; public IntPtr active,focus,capture,menuOwner,moveSize,caret; public RECT rcCaret;
 }
 [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {public ushort vk,scan;public uint flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {public int dx,dy;public uint data,flags,time;public UIntPtr extra;}
 [StructLayout(LayoutKind.Explicit)] public struct INPUTUNION { [FieldOffset(0)] public KEYBDINPUT key; [FieldOffset(0)] public MOUSEINPUT mouse; }
 [StructLayout(LayoutKind.Sequential)] public struct INPUT {public uint type;public INPUTUNION u;}
 [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
 [DllImport("user32.dll")] public static extern bool GetGUIThreadInfo(uint tid,ref GUITHREADINFO info);
 [DllImport("user32.dll",SetLastError=true)] public static extern uint SendInput(uint n,INPUT[] input,int size);
 [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vk);
 public static IntPtr ForegroundFocus(){
  var info=new GUITHREADINFO();info.cbSize=(uint)Marshal.SizeOf(typeof(GUITHREADINFO));
  return GetGUIThreadInfo(0,ref info)?info.focus:IntPtr.Zero;
 }
 public static bool NeutralModifiers(){
  foreach(int k in new int[]{0x10,0x11,0x12,0x5B,0x5C})if((GetAsyncKeyState(k)&0x8000)!=0)return false;
  return true;
 }
 private static INPUT Key(ushort vk,ushort scan,uint flags){
  var v=new INPUT();v.type=1;v.u.key.vk=vk;v.u.key.scan=scan;v.u.key.flags=flags;return v;
 }
 private static void Input(INPUT[] events){
  if(SendInput((uint)events.Length,events,Marshal.SizeOf(typeof(INPUT)))!=(uint)events.Length)throw new InvalidOperationException("Incomplete native keyboard input");
 }
 public static void SelectAll(){Input(new INPUT[]{Key(0x11,0,0),Key(0x41,0,0),Key(0x41,0,2),Key(0x11,0,2)});}
 public static void TypeUnicode(string text){
  var events=new List<INPUT>();foreach(char ch in text){events.Add(Key(0,ch,4));events.Add(Key(0,ch,6));}Input(events.ToArray());
 }
 public static void Enter(){Input(new INPUT[]{Key(0x0D,0,0),Key(0x0D,0,2)});}
 [StructLayout(LayoutKind.Sequential)] public struct POINT {public int x,y;public POINT(int a,int b){x=a;y=b;}}
 [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h,out RECT rect);
 [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
 [DllImport("user32.dll")] public static extern bool IsChild(IntPtr parent,IntPtr child);
 [DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
 [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
 private static INPUT Mouse(uint flags){var v=new INPUT();v.type=0;v.u.mouse.flags=flags;return v;}
 public sealed class ClickProof {public int X,Y;public long Edit,Hit;public string HitClass;}
 public static ClickProof ClickExactFilenameEdit(IntPtr dialog,IntPtr edit,uint owner){
  if(GetForegroundWindow()!=dialog||!Owned(dialog,owner)||!Owned(edit,owner)||!IsChild(dialog,edit)||!IsWindowVisible(edit)||Class(edit)!="Edit"||!NeutralModifiers())
   throw new InvalidOperationException("Exact foreground native filename Edit witness changed");
  RECT rect;if(!GetWindowRect(edit,out rect)||rect.r-rect.l<4||rect.b-rect.t<4)throw new InvalidOperationException("Native filename Edit geometry invalid");
  var point=new POINT(rect.l+(rect.r-rect.l)/2,rect.t+(rect.b-rect.t)/2);var hit=WindowFromPoint(point);
  if(hit!=edit&&!IsChild(edit,hit))throw new InvalidOperationException("Native filename Edit center is not actual hit");
  POINT cursor;
  if(!SetCursorPos(point.x,point.y)||!GetCursorPos(out cursor)||cursor.x!=point.x||cursor.y!=point.y)
   throw new InvalidOperationException("Native filename Edit pointer placement not verified");
  hit=WindowFromPoint(cursor);
  if(GetForegroundWindow()!=dialog||(hit!=edit&&!IsChild(edit,hit))||!Owned(hit,owner)||!NeutralModifiers())
   throw new InvalidOperationException("Native filename Edit pointer/ownership changed before single click");
  Input(new INPUT[]{Mouse(0x0002),Mouse(0x0004)});
  return new ClickProof{X=point.x,Y=point.y,Edit=edit.ToInt64(),Hit=hit.ToInt64(),HitClass=Class(hit)};
 }
 public static bool Owned(IntPtr h,uint pid){for(int i=0;h!=IntPtr.Zero&&i<12;i++,h=GetWindow(h,4))if(Pid(h)==pid)return true;return false;}
}
"@
# The product prints the canonical absolute path in a distinct Destination field.
# Match the complete field, not any substring or basename. Only permit visual
# line-wrap whitespace inside a field when its following Mode line is present.
function Get-DestinationFields([object[]]$Names){
 $fields=@()
 foreach($datum in $Names){
  if($null -eq $datum){continue}
  $s=[string]$datum
  $complete=[regex]::Matches($s,'(?s)(?:\A|\r?\n)Destination:[ \t]*(?<value>.*?)(?=\r?\nMode: YMODEM CRC, single file, exact declared length \(1 byte to 64 MiB, maximum 2 hours\)\.(?:\r?\n|\z))')
  if($complete.Count -gt 0){
   foreach($m in $complete){
    $value=$m.Groups['value'].Value
    $fields+=@([regex]::Replace($value,'[ \t]*\r?\n[ \t]*',''))
   }
  }else{
   $single=[regex]::Matches($s,'(?m)^Destination:[ \t]*(?<value>[^\r\n]+)\r?$')
   foreach($m in $single){$fields+=@($m.Groups['value'].Value)}
  }
 }
 return @($fields | Select-Object -Unique)
}
$deadline=(Get-Date).AddSeconds(15)
$dialog=$null;$last=@()
do{
 $matches=@();$last=@()
 foreach($h in [WdReceiveOwned]::All()){
  if(![WdReceiveOwned]::Owned($h,$OwnerPid) -or ![WdReceiveOwned]::IsWindowVisible($h)){continue}
  $class=[WdReceiveOwned]::Class($h)
  $nativeCommon=$class -eq '#32770'
  $ownedViews=$class -eq 'Chrome_WidgetWin_1' -and [WdReceiveOwned]::GetWindow($h,4) -ne [IntPtr]::Zero
  if(!$nativeCommon -and !($Action.StartsWith('Confirm') -and $ownedViews)){continue}
  $names=@([WdReceiveOwned]::Text($h))
  foreach($ch in [WdReceiveOwned]::Children($h)){$names+=@([WdReceiveOwned]::Text($ch))}
  $w=$null
  try{
   $w=[System.Windows.Automation.AutomationElement]::FromHandle($h)
   $names+=@($w.Current.Name)
   foreach($el in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){try{$names+=@($el.Current.Name)}catch{}}
  }catch{}
  $all=$names -join "`n"
  $isSave=$all.Contains('Choose a new local XMODEM destination') -and $all.Contains('never overwrite')
  # Match the complete endpoint field exactly as produced by
  # formatSerialQuickCommandEndpoint() + the confirmed baud, not a COM token.
  $endpointFields=@(foreach($datum in $names){if($null -ne $datum){
   foreach($m in [regex]::Matches([string]$datum,'(?m)^Session:[ \t]*(?<value>[^\r\n]+)\r?$')){
    $m.Groups['value'].Value
   }
  }})
  $endpointFields=@($endpointFields | Select-Object -Unique)
  $endpoint=$endpointFields.Count -gt 0
  foreach($field in $endpointFields){if(![string]::Equals($field,'Serial open port: COM296 at 115200 baud',[StringComparison]::Ordinal)){$endpoint=$false}}
  $fields=@(Get-DestinationFields $names)
  $target=$fields.Count -gt 0
  foreach($field in $fields){if(![string]::Equals($field,$full,[StringComparison]::OrdinalIgnoreCase)){$target=$false}}
  $prompt=$all.Contains('Receive one file over YMODEM?') -and $all.Contains('Mode: YMODEM CRC, single file, exact declared length (1 byte to 64 MiB, maximum 2 hours).') -and $all.Contains('The remote filename is not used as a local path.') -and $all.Contains('Existing files are never overwritten.')
  $row=[ordered]@{class=$class;pid=[WdReceiveOwned]::Pid($h);save=$isSave;endpoint=$endpoint;destination=$target;prompt=$prompt}
  if($Action.StartsWith('Confirm') -and $prompt -and $target -and !$endpoint){
   # Only exact synthetic, owned YMODEM confirmation; report endpoint field alone.
   $row['expectedEndpoint']='Serial open port: COM296 at 115200 baud'
   $row['observedEndpoint']=@($endpointFields | Where-Object {$_.Length -le 128} | Select-Object -First 4)
  }
  if($Action.StartsWith('Confirm') -and $endpoint -and $prompt -and !$target){
   # Disposable CI + exact owner/prompt only, report the actual synthetic path witness.
   $row['expectedDestination']=$full
   $row['observedDestination']=$fields
   $row['destinationText']=@($names|Where-Object {$_ -and ([string]$_).Contains('Destination:')}|Select-Object -Unique -First 4)
  }
  $last+=@($row)
  if(($Action.StartsWith('Save') -and $isSave) -or ($Action.StartsWith('Confirm') -and $endpoint -and $target -and $prompt)){
   $matches+=@([pscustomobject]@{Handle=$h;Automation=$w;ExactEndpoint=$endpoint;ExactTarget=$target;ExactPrompt=$prompt})
  }
 }
 if($matches.Count -eq 1){$dialog=$matches[0];break}
 if($matches.Count -gt 1){throw 'Ambiguous exact owned YMODEM receive dialog'}
 Start-Sleep -Milliseconds 150
}while((Get-Date) -lt $deadline)
if(!$dialog){throw ('Exact process-owned native YMODEM receive dialog not observed: '+(ConvertTo-Json -Compress -InputObject @($last)))}
$dlg=[IntPtr]$dialog.Handle
$dialogClass=[WdReceiveOwned]::Class($dlg)
if(![WdReceiveOwned]::Owned($dlg,$OwnerPid) -or ($dialogClass -ne '#32770' -and !($Action.StartsWith('Confirm') -and $dialogClass -eq 'Chrome_WidgetWin_1' -and [WdReceiveOwned]::GetWindow($dlg,4) -ne [IntPtr]::Zero))){throw 'Native dialog ownership invalid'}
function Find-ExactControl([int]$Id,[string]$Class){
 $rows=@([WdReceiveOwned]::Children($dlg)|Where-Object { [WdReceiveOwned]::GetDlgCtrlID($_) -eq $Id -and [WdReceiveOwned]::Class($_) -eq $Class -and [WdReceiveOwned]::IsWindowVisible($_) })
 if($rows.Count -ne 1){throw "Ambiguous native child control $Id $Class count=$($rows.Count)"};return $rows[0]
}
if($Action.StartsWith('Save')){
 if($Action -eq 'SaveCancel'){
  $button=Find-ExactControl 2 'Button'
  if(![WdReceiveOwned]::PostMessage($button,0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Native Save dialog cancellation failed'}
  [ordered]@{pass=$true;action=$Action;owned=$true;exactDestination=$false;cancelled=$true;owner=$OwnerPid}|ConvertTo-Json -Compress
  exit 0
 }
 $eds=@([WdReceiveOwned]::Children($dlg)|Where-Object { [WdReceiveOwned]::Class($_) -eq 'Edit' -and [WdReceiveOwned]::IsWindowVisible($_) -and [WdReceiveOwned]::GetDlgCtrlID($_) -in @(1001,1148,1152) })
 if($eds.Count -ne 1){throw "Native file-name edit ambiguity count=$($eds.Count)"}
 $ed=$eds[0]
 # Do not use WM_SETTEXT or BM_CLICK to submit a path: the Shell picker can
 # leave its internal selection at the default even when Edit readback agrees.
 # Real foreground keyboard input is constrained to this exact owned Edit.
 if([WdReceiveOwned]::GetForegroundWindow() -ne $dlg -or ![WdReceiveOwned]::Owned($ed,$OwnerPid) -or ![WdReceiveOwned]::IsChild($dlg,$ed)){throw 'Save dialog is not the exact foreground owned dialog'}
 # Common Item Dialog UIA may model the filename field as a ComboBox or Pane.
 # The verified HWND, control ID and foreground GetGUIThreadInfo are authoritative.
 # Keep UIA identities as corroboration only; never operate an unbound UIA control.
 $uiaCandidates=@();$editElement=$null
 function Uia-Identity($el){
  try{
   return [ordered]@{type=$el.Current.ControlType.ProgrammaticName;name=$el.Current.Name;automationId=$el.Current.AutomationId;hwnd=$el.Current.NativeWindowHandle}
  }catch{return $null}
 }
 try{$editElement=[System.Windows.Automation.AutomationElement]::FromHandle($ed);$uiaCandidates+=@(Uia-Identity $editElement)}catch{}
 try{
  foreach($el in $dialog.Automation.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){
   try{
    if($el.Current.IsOffscreen){continue}
    $hwnd=[IntPtr]$el.Current.NativeWindowHandle
    if($hwnd -eq $ed -or $el.Current.Name -match '^File name:?$'){
     $row=Uia-Identity $el
     if($row){$uiaCandidates+=@($row)}
    }
   }catch{}
  }
 }catch{}
 [void](Find-ExactControl 1 'Button')
 try{
  $clickProof=[WdReceiveOwned]::ClickExactFilenameEdit($dlg,$ed,$OwnerPid)
  $pointer=[ordered]@{x=$clickProof.X;y=$clickProof.Y;edit=$clickProof.Edit;hit=$clickProof.Hit;hitClass=$clickProof.HitClass}
 }catch{
  throw ('Exact filename pointer focus failed: '+$_.Exception.Message+'; '+(ConvertTo-Json -Compress -Depth 5 -InputObject @{edit=$ed.ToInt64();editClass=[WdReceiveOwned]::Class($ed);editId=[WdReceiveOwned]::GetDlgCtrlID($ed);foreground=[WdReceiveOwned]::GetForegroundWindow().ToInt64();uiaCandidates=$uiaCandidates}))
 }
 function Exact-FilenameFocus {
  return ([WdReceiveOwned]::GetForegroundWindow() -eq $dlg -and [WdReceiveOwned]::ForegroundFocus() -eq $ed -and [WdReceiveOwned]::IsWindowVisible($ed) -and [WdReceiveOwned]::Owned($ed,$OwnerPid) -and [WdReceiveOwned]::IsChild($dlg,$ed))
 }
 $focusDeadline=(Get-Date).AddSeconds(3)
 while(!(Exact-FilenameFocus) -and (Get-Date) -lt $focusDeadline){Start-Sleep -Milliseconds 50}
 $uiaFocused=$null
 try{$uiaFocused=Uia-Identity ([System.Windows.Automation.AutomationElement]::FocusedElement)}catch{}
 $nativeIdentity=[ordered]@{edit=$ed.ToInt64();editClass=[WdReceiveOwned]::Class($ed);editId=[WdReceiveOwned]::GetDlgCtrlID($ed);owner=[WdReceiveOwned]::Pid($ed);foreground=[WdReceiveOwned]::GetForegroundWindow().ToInt64();nativeFocus=[WdReceiveOwned]::ForegroundFocus().ToInt64();uiaCandidates=$uiaCandidates;uiaFocused=$uiaFocused;pointer=$pointer}
 if(!(Exact-FilenameFocus) -or ![WdReceiveOwned]::NeutralModifiers()){throw ('Cannot establish exact foreground filename focus and neutral keyboard: '+(ConvertTo-Json -Compress -Depth 6 -InputObject $nativeIdentity))}
 [WdReceiveOwned]::SelectAll()
 Start-Sleep -Milliseconds 100
 if(!(Exact-FilenameFocus) -or ![WdReceiveOwned]::NeutralModifiers()){throw 'Filename focus/modifiers changed before path entry'}
 [WdReceiveOwned]::TypeUnicode($full)
 $valueDeadline=(Get-Date).AddSeconds(3)
 $actual=''
 do{
  if(!(Exact-FilenameFocus)){throw 'Filename focus changed while entering path'}
  $actual=[WdReceiveOwned]::Text($ed)
  if([string]::Equals($actual,$full,[StringComparison]::Ordinal)){break}
  Start-Sleep -Milliseconds 50
 }while((Get-Date) -lt $valueDeadline)
 if(![string]::Equals($actual,$full,[StringComparison]::Ordinal)){throw ('Native typed filename differs from exact synthetic target: '+(ConvertTo-Json -Compress -InputObject @{expected=$full;observed=$actual}))}
 $valuePattern=$null;$uiaValueVerified=$false
 # Read UIA ValuePattern only if it genuinely maps to this exact HWND.
 if($editElement -and [IntPtr]$editElement.Current.NativeWindowHandle -eq $ed -and $editElement.Current.ControlType -eq [System.Windows.Automation.ControlType]::Edit -and $editElement.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern,[ref]$valuePattern)){
  if(![string]::Equals(([System.Windows.Automation.ValuePattern]$valuePattern).Current.Value,$full,[StringComparison]::Ordinal)){throw 'Filename exact mapped UIA value differs from synthetic target'}
  $uiaValueVerified=$true
 }
 # Recheck focus, exact visible text and destination absence immediately before
 # the one physical-like Enter. No second attempt or default Save fallback.
 if(!(Exact-FilenameFocus) -or ![WdReceiveOwned]::NeutralModifiers() -or ![string]::Equals([WdReceiveOwned]::Text($ed),$full,[StringComparison]::Ordinal) -or (Test-Path -LiteralPath $full)){throw 'Exact filename/ownership changed before submitting'}
 [WdReceiveOwned]::Enter()
 [ordered]@{pass=$true;action=$Action;owned=$true;exactDestination=$true;cancelled=$false;owner=$OwnerPid;ownedFocusedEdit=$true;nativePointerFocus=$true;keyboardInput=$true;singleEnter=$true;nativeEditValue=$actual;nativeIdentity=$nativeIdentity;uiaValueVerified=$uiaValueVerified}|ConvertTo-Json -Compress -Depth 6
 exit 0
}
$cancelNames=@('Cancel',([string][char]0x53D6+[char]0x6D88))
$receiveNames=@('Receive',([string][char]0x63A5+[char]0x6536))
$buttons=@{};$uiaButtons=@{}
foreach($h in [WdReceiveOwned]::Children($dlg)){
 if([WdReceiveOwned]::Class($h) -eq 'Button' -and [WdReceiveOwned]::IsWindowVisible($h)){
  $name=[WdReceiveOwned]::Text($h).Replace('&','').Trim()
  if($cancelNames -contains $name){if($buttons.ContainsKey('Cancel')){throw 'Ambiguous Cancel button'};$buttons.Cancel=$h}
  if($receiveNames -contains $name){if($buttons.ContainsKey('Receive')){throw 'Ambiguous Receive button'};$buttons.Receive=$h}
 }
}
try{
 foreach($el in $dialog.Automation.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){
  if($el.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button -or $el.Current.IsOffscreen){continue}
  $name=$el.Current.Name.Replace('&','').Trim()
  if($cancelNames -contains $name){if($uiaButtons.ContainsKey('Cancel')){throw 'Ambiguous UIA Cancel'};$uiaButtons.Cancel=$el}
  if($receiveNames -contains $name){if($uiaButtons.ContainsKey('Receive')){throw 'Ambiguous UIA Receive'};$uiaButtons.Receive=$el}
 }
}catch{if($dialogClass -ne '#32770'){throw}}
foreach($label in @('Cancel','Receive')){if(!$buttons.ContainsKey($label) -and !$uiaButtons.ContainsKey($label)){throw 'Exact native confirmation buttons absent'}}
$nativeDefaultCancel=$false;$styleCancel=$false;$styleReceive=$false;$raw=0
if($buttons.ContainsKey('Cancel')){
 $raw=[WdReceiveOwned]::SendPtr($dlg,0x400,[IntPtr]::Zero,[IntPtr]::Zero).ToInt64()
 $nativeDefaultCancel=((($raw -shr 16) -band 0xffff) -eq 0x534b) -and (($raw -band 0xffff) -eq [WdReceiveOwned]::GetDlgCtrlID($buttons.Cancel))
 $styleCancel=(([WdReceiveOwned]::GetWindowLong($buttons.Cancel,-16)-band 15)-eq 1)
}
if($buttons.ContainsKey('Receive')){$styleReceive=(([WdReceiveOwned]::GetWindowLong($buttons.Receive,-16)-band 15)-eq 1)}
$focusCancel=$false
try{
 $focus=[System.Windows.Automation.AutomationElement]::FocusedElement
 if($buttons.ContainsKey('Cancel')){$focusCancel=([IntPtr]$focus.Current.NativeWindowHandle -eq $buttons.Cancel)}
 if(!$focusCancel -and $uiaButtons.ContainsKey('Cancel')){$focusCancel=$focus.Equals($uiaButtons.Cancel)}
}catch{}
$defaultCancel=$nativeDefaultCancel -or ($styleCancel -and !$styleReceive) -or $focusCancel
if(!$defaultCancel){throw 'Exact owned native dialog default Cancel not established'}
$selected=if($Action -eq 'ConfirmCancel'){'Cancel'}else{'Receive'}
if($buttons.ContainsKey($selected)){
 if(![WdReceiveOwned]::PostMessage($buttons[$selected],0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Native confirmation invocation failed'}
}else{
 $uiaButtons[$selected].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
[ordered]@{pass=$true;action=$Action;owned=$true;exactDestination=$dialog.ExactTarget;exactEndpoint=$dialog.ExactEndpoint;exactPrompt=$dialog.ExactPrompt;defaultCancel=$defaultCancel;defaultIdCancel=$nativeDefaultCancel;styleCancel=$styleCancel;styleReceive=$styleReceive;focusCancel=$focusCancel;owner=$OwnerPid;dialogClass=$dialogClass}|ConvertTo-Json -Compress
