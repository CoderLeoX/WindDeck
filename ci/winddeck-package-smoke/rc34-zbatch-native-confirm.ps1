#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$Exe,
 [Parameter(Mandatory=$true)][string]$Root,
 [Parameter(Mandatory=$true)][string]$ManifestUtf8Base64,
 [Parameter(Mandatory=$true)][string]$Sha256,
 [Parameter(Mandatory=$true)][ValidateSet('Probe','ConfirmUpload','ConfirmCancel','AssertNoClipboard')][string]$Action
)
$ErrorActionPreference='Stop'
if($env:GITHUB_ACTIONS -ne 'true'){throw 'Disposable Windows CI only'}
$expected=(Resolve-Path -LiteralPath $Exe).Path
$owner=Get-Process -Id $OwnerPid -ErrorAction Stop
if($owner.Path -ne $expected -or $owner.ProcessName -ne 'WindDeck'){throw 'Wrong isolated WindDeck owner'}
$rootPath=(Resolve-Path -LiteralPath $Root).Path
if((Split-Path -Leaf $rootPath) -notmatch '^WD-RC34-ZBATCH-[0-9a-f]{16}$' -or (Split-Path -Leaf (Split-Path -Parent $rootPath)) -ne 'data-winddeck'){throw 'Unexpected test source root'}
$manifest=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ManifestUtf8Base64))
if($Sha256 -notmatch '^[0-9a-f]{64}$'){throw 'Invalid digest'}
$dig=[Security.Cryptography.SHA256]::Create()
try{$actual=([BitConverter]::ToString($dig.ComputeHash([Text.Encoding]::UTF8.GetBytes($manifest)))).Replace('-','').ToLowerInvariant()}finally{$dig.Dispose()}
if($actual -cne $Sha256){throw 'Manifest digest mismatch'}
Add-Type -AssemblyName System.Web.Extensions
$serializer=New-Object System.Web.Script.Serialization.JavaScriptSerializer
$rows=$serializer.DeserializeObject($manifest)
$names=@('first.bin','second.bin','third.bin');$sizes=@(1025,17,2)
if($rows -isnot [array] -or $rows.Count -ne 3){throw 'Only exact synthetic batch fixture'}
for($i=0;$i -lt 3;$i++){
 $row=$rows[$i];if($row -isnot [array] -or $row.Count -ne 3 -or $row[0] -cne $names[$i] -or $row[1] -ne $sizes[$i] -or $row[2] -notmatch '^[0-9a-f]{64}$'){throw 'Invalid ordered synthetic manifest'}
 $item=Get-Item -LiteralPath (Join-Path $rootPath $row[0]) -ErrorAction Stop
 if($item.PSIsContainer -or $item.Length -ne $row[1] -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Unsafe or changed synthetic file'}
 if((Get-FileHash -LiteralPath $item.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $row[2]){throw 'Exact synthetic file digest mismatch'}
}
if((Get-Item -LiteralPath $rootPath).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Synthetic root is redirected'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class WdZUploadOwned {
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
 public static bool Owned(IntPtr h,uint pid){for(int i=0;h!=IntPtr.Zero&&i<12;i++,h=GetWindow(h,4))if(Pid(h)==pid)return true;return false;}
}
"@
# A process-owned clipboard warning must not appear during an active file lease.
# Scan repeatedly to reject a delayed native warning, not merely a sampled gap.
if($Action -eq 'AssertNoClipboard'){
 for($i=0;$i -lt 8;$i++){
  foreach($h in [WdZUploadOwned]::All()){
   if(![WdZUploadOwned]::Owned($h,$OwnerPid) -or ![WdZUploadOwned]::IsWindowVisible($h)){continue}
   $class=[WdZUploadOwned]::Class($h)
   if($class -ne '#32770' -and !($class -eq 'Chrome_WidgetWin_1' -and [WdZUploadOwned]::GetWindow($h,4) -ne [IntPtr]::Zero)){continue}
   $text=@([WdZUploadOwned]::Text($h));foreach($ch in [WdZUploadOwned]::Children($h)){$text+=@([WdZUploadOwned]::Text($ch))}
   try{$w=[System.Windows.Automation.AutomationElement]::FromHandle($h);$text+=@($w.Current.Name);foreach($el in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){try{$text+=@($el.Current.Name)}catch{}}}catch{}
   if(($text -join "`n").Contains('Paste text containing control characters?')){throw 'Clipboard warning appeared during active serial ownership'}
  }
  Start-Sleep -Milliseconds 120
 }
 [ordered]@{pass=$true;action=$Action;owned=$true;noClipboardDialog=$true;samples=8;owner=$OwnerPid}|ConvertTo-Json -Compress
 return
}
# Each safety-critical preview field is an entire native text field, never a
# substring (which could accept a different filename/hash with an appended suffix).
function Match-ExactZField([object[]]$Names,[string]$Label,[string]$Next,[string]$Expected,[bool]$HashField){
 $values=@()
 $start=[regex]::Escape($Label)+':[ \t]*'
 $following=[regex]::Escape($Next)+':'
 foreach($datum in $Names){
  if($null -eq $datum){continue}
  $s=[string]$datum
  $complete=[regex]::Matches($s,'(?s)(?:\A|\r?\n)'+$start+'(?<value>.*?)(?=\r?\n'+$following+')')
  if($complete.Count -gt 0){
   foreach($m in $complete){
    $value=$m.Groups['value'].Value
    $replacement=if($HashField){''}else{' '}
    $values+=@([regex]::Replace($value,'[ \t]*\r?\n[ \t]*',$replacement))
   }
  }else{
   $single=[regex]::Matches($s,'(?m)^'+$start+'(?<value>[^\r\n]+)\r?$')
   foreach($m in $single){$values+=@($m.Groups['value'].Value)}
  }
 }
 $values=@($values|Select-Object -Unique)
 $exact=$values.Count -gt 0
 $comparison=if($HashField){[StringComparison]::OrdinalIgnoreCase}else{[StringComparison]::Ordinal}
 foreach($value in $values){if(![string]::Equals($value,$Expected,$comparison)){$exact=$false}}
 return [pscustomobject]@{exact=$exact;values=$values}
}
# Native text/UIA can expose either one complete detail string or separate
# text elements. Require complete exact rows; a substring is not sufficient.
function Match-ExactBatchFiles([object[]]$Names){
 $expected=@('Files: 3, 1044 bytes','first.bin (1025 bytes)','second.bin (17 bytes)','third.bin (2 bytes)')
 $allLines=@()
 foreach($datum in $Names){if($null -ne $datum){$allLines+=@(([string]$datum -split '\r?\n')|ForEach-Object {$_.Trim()})}}
 $start=0;$matched=@()
 foreach($value in $expected){
  $found=-1
  for($j=$start;$j -lt $allLines.Count;$j++){if($allLines[$j] -ceq $value){$found=$j;break}}
  if($found -lt 0){return [pscustomobject]@{exact=$false;values=$matched}}
  $matched+=@($allLines[$found]);$start=$found+1
 }
 return [pscustomobject]@{exact=$true;values=$matched}
}
$deadline=(Get-Date).AddSeconds(15)
$dialog=$null;$last=@()
do{
 $matches=@();$last=@()
 foreach($h in [WdZUploadOwned]::All()){
  if(![WdZUploadOwned]::Owned($h,$OwnerPid) -or ![WdZUploadOwned]::IsWindowVisible($h)){continue}
  $class=[WdZUploadOwned]::Class($h)
  $nativeCommon=$class -eq '#32770'
  $ownedViews=$class -eq 'Chrome_WidgetWin_1' -and [WdZUploadOwned]::GetWindow($h,4) -ne [IntPtr]::Zero
  if(!$nativeCommon -and !$ownedViews){continue}
  $names=@([WdZUploadOwned]::Text($h))
  foreach($ch in [WdZUploadOwned]::Children($h)){$names+=@([WdZUploadOwned]::Text($ch))}
  $w=$null
  try{
   $w=[System.Windows.Automation.AutomationElement]::FromHandle($h)
   $names+=@($w.Current.Name)
   foreach($el in $w.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){try{$names+=@($el.Current.Name)}catch{}}
  }catch{}
  $all=$names -join "`n"
  $endpointField=Match-ExactZField $names 'Session' 'Files' 'Serial open port: COM293 at 115200 baud' $false
  $fileField=Match-ExactBatchFiles $names
  $hashField=Match-ExactZField $names 'Batch SHA-256' 'Mode' $Sha256 $true
  $endpoint=$endpointField.exact;$file=$fileField.exact;$hash=$hashField.exact
  $prompt=$all.Contains('Upload selected files over ZMODEM?') -and $all.Contains('Mode: ZMODEM CRC16/32, one explicit batch, maximum 2 hours.') -and $all.Contains('No shell or boot command will be sent.') -and $all.Contains('Existing-file protection is requested, but the remote receiver controls its filesystem.') -and $all.Contains('stops the remaining queue and closes this serial session')
  $row=[ordered]@{class=$class;pid=[WdZUploadOwned]::Pid($h);endpoint=$endpoint;file=$file;hash=$hash;prompt=$prompt}
  if($prompt -and !($endpoint -and $file -and $hash)){
   # Synthetic CI fixture only; diagnose exact owned preview rather than accept an ambiguous value.
   $row['endpointFields']=$endpointField.values;$row['fileFields']=$fileField.values;$row['hashFields']=$hashField.values
   $row['previewText']=@($names|Where-Object {$_ -and ([string]$_ -match 'Session:|Upload file:|SHA-256:')}|Select-Object -Unique -First 4)
  }
  $last+=@($row)
  if($endpoint -and $file -and $hash -and $prompt){$matches+=@([pscustomobject]@{Handle=$h;Automation=$w;ExactEndpoint=$endpoint;ExactFile=$file;ExactHash=$hash;ExactPrompt=$prompt})}
 }
 if($matches.Count -eq 1){$dialog=$matches[0];break}
 if($matches.Count -gt 1){throw 'Ambiguous exact owned ZMODEM dialog'}
 Start-Sleep -Milliseconds 150
}while((Get-Date) -lt $deadline)
if(!$dialog){throw ('Exact process-owned native ZMODEM dialog not observed: '+(ConvertTo-Json -Compress -InputObject @($last)))}
$dlg=[IntPtr]$dialog.Handle
$dialogClass=[WdZUploadOwned]::Class($dlg)
if(![WdZUploadOwned]::Owned($dlg,$OwnerPid) -or ($dialogClass -ne '#32770' -and !($dialogClass -eq 'Chrome_WidgetWin_1' -and [WdZUploadOwned]::GetWindow($dlg,4) -ne [IntPtr]::Zero))){throw 'Native confirmation ownership invalid'}
$cancelNames=@('Cancel',([string][char]0x53D6+[char]0x6D88))
$uploadNames=@('Upload batch')
$buttons=@{};$uiaButtons=@{}
foreach($h in [WdZUploadOwned]::Children($dlg)){
 if([WdZUploadOwned]::Class($h) -eq 'Button' -and [WdZUploadOwned]::IsWindowVisible($h)){
  $name=[WdZUploadOwned]::Text($h).Replace('&','').Trim()
  if($cancelNames -contains $name){if($buttons.ContainsKey('Cancel')){throw 'Ambiguous Cancel button'};$buttons.Cancel=$h}
  if($uploadNames -contains $name){if($buttons.ContainsKey('Upload')){throw 'Ambiguous Upload button'};$buttons.Upload=$h}
 }
}
try{
 foreach($el in $dialog.Automation.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)){
  if($el.Current.ControlType -ne [System.Windows.Automation.ControlType]::Button -or $el.Current.IsOffscreen){continue}
  $name=$el.Current.Name.Replace('&','').Trim()
  if($cancelNames -contains $name){if($uiaButtons.ContainsKey('Cancel')){throw 'Ambiguous UIA Cancel'};$uiaButtons.Cancel=$el}
  if($uploadNames -contains $name){if($uiaButtons.ContainsKey('Upload')){throw 'Ambiguous UIA Upload'};$uiaButtons.Upload=$el}
 }
}catch{if($dialogClass -ne '#32770'){throw}}
foreach($label in @('Cancel','Upload')){if(!$buttons.ContainsKey($label) -and !$uiaButtons.ContainsKey($label)){throw 'Exact native confirmation buttons absent'}}
$nativeDefaultCancel=$false;$styleCancel=$false;$styleUpload=$false;$raw=0
if($buttons.ContainsKey('Cancel')){
 $raw=[WdZUploadOwned]::SendPtr($dlg,0x400,[IntPtr]::Zero,[IntPtr]::Zero).ToInt64()
 $nativeDefaultCancel=((($raw -shr 16) -band 0xffff) -eq 0x534b) -and (($raw -band 0xffff) -eq [WdZUploadOwned]::GetDlgCtrlID($buttons.Cancel))
 $styleCancel=(([WdZUploadOwned]::GetWindowLong($buttons.Cancel,-16) -band 15)-eq 1)
}
if($buttons.ContainsKey('Upload')){$styleUpload=(([WdZUploadOwned]::GetWindowLong($buttons.Upload,-16) -band 15)-eq 1)}
$focusCancel=$false
try{
 $focus=[System.Windows.Automation.AutomationElement]::FocusedElement
 if($buttons.ContainsKey('Cancel')){$focusCancel=([IntPtr]$focus.Current.NativeWindowHandle -eq $buttons.Cancel)}
 if(!$focusCancel -and $uiaButtons.ContainsKey('Cancel')){$focusCancel=$focus.Equals($uiaButtons.Cancel)}
}catch{}
$defaultCancel=$nativeDefaultCancel -or ($styleCancel -and !$styleUpload) -or $focusCancel
if(!$defaultCancel){throw 'Exact owned native dialog default Cancel not established'}
$selected=if($Action -eq 'ConfirmCancel'){'Cancel'}elseif($Action -eq 'ConfirmUpload'){'Upload'}else{$null}
if($null -ne $selected -and $buttons.ContainsKey($selected)){
 if(![WdZUploadOwned]::PostMessage($buttons[$selected],0x00F5,[IntPtr]::Zero,[IntPtr]::Zero)){throw 'Native confirmation invocation failed'}
}elseif($null -ne $selected){
 $uiaButtons[$selected].GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
[ordered]@{pass=$true;action=$Action;owned=$true;exactFile=$dialog.ExactFile;exactHash=$dialog.ExactHash;exactEndpoint=$dialog.ExactEndpoint;exactPrompt=$dialog.ExactPrompt;defaultCancel=$defaultCancel;defaultIdCancel=$nativeDefaultCancel;styleCancel=$styleCancel;styleUpload=$styleUpload;focusCancel=$focusCancel;owner=$OwnerPid;dialogClass=$dialogClass}|ConvertTo-Json -Compress
