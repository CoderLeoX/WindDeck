#requires -Version 5.1
param(
 [Parameter(Mandatory=$true)][int]$OwnerPid,
 [Parameter(Mandatory=$true)][string]$CommandText,
 [Parameter(Mandatory=$true)][string]$Endpoint,
 [ValidateSet('Cancel','Send')][string]$Action
)
$ErrorActionPreference='Stop'
if(!$CommandText.StartsWith('QUICKBAR_SMOKE_') -or $Endpoint -notmatch '^127\.0\.0\.1:[0-9]+$'){throw 'Expected isolated fixture'}
$owner=Get-Process -Id $OwnerPid -ErrorAction Stop
if($owner.ProcessName -ne 'WindDeck'){throw 'Expected only disposable WindDeck parent'}
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class WindDeckDialogNative {
 [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);
 [DllImport("user32.dll")] public static extern int GetDlgCtrlID(IntPtr hWnd);
}
'@
$root=[System.Windows.Automation.AutomationElement]::RootElement
$condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$OwnerPid)
$deadline=(Get-Date).AddSeconds(15)
do {
 $windows=$root.FindAll([System.Windows.Automation.TreeScope]::Children,$condition)
 foreach($window in $windows){
  $elements=$window.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
  $names=@($window.Current.Name)
  $cancel=$null;$send=$null
  foreach($el in $elements){
   try{
    $name=$el.Current.Name
    $names+=$name
    if($el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Button){
     if($name -ceq 'Cancel'){$cancel=$el}
     if($name -ceq 'Send'){$send=$el}
    }
   }catch{}
  }
  if(!$cancel -or !$send){continue}
  $all=$names -join "`n"
  if(!$all.Contains($CommandText) -or !$all.Contains($Endpoint) -or !$all.Contains('Send text without Enter?')){continue}
  if(!$all.Contains('Confirm the terminal is ready at the intended prompt')){throw 'Missing real confirmation safety prompt'}
  $focused=[System.Windows.Automation.AutomationElement]::FocusedElement
  $focusedCancel=($focused.Current.ProcessId -eq $OwnerPid -and $focused.Current.Name -ceq 'Cancel')
  $nativeDefaultCancel=$false
  $dialog=[IntPtr]$window.Current.NativeWindowHandle;$cancelHandle=[IntPtr]$cancel.Current.NativeWindowHandle
  if($dialog -ne [IntPtr]::Zero -and $cancelHandle -ne [IntPtr]::Zero){
   $result=[WindDeckDialogNative]::SendMessage($dialog,0x400,[IntPtr]::Zero,[IntPtr]::Zero).ToInt64()
   $nativeDefaultCancel=(($result -shr 16) -band 0xffff) -eq 0x534b -and ($result -band 0xffff) -eq [WindDeckDialogNative]::GetDlgCtrlID($cancelHandle)
  }
  $defaultCancel=$focusedCancel -or $nativeDefaultCancel
  if(!$defaultCancel){throw 'Real native prompt default Cancel not established by UIA focus or WM_GETDEFID'}
  $selected=if($Action -eq 'Cancel'){$cancel}else{$send}
  $pattern=$selected.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
  $pattern.Invoke()
  [ordered]@{pass=$true;action=$Action;matchingCommandText=$true;matchingEndpoint=$true;defaultCancel=$defaultCancel;uiaFocusCancel=$focusedCancel;nativeDefaultButtonCancel=$nativeDefaultCancel}|ConvertTo-Json -Compress
  exit 0
 }
 Start-Sleep -Milliseconds 200
}while((Get-Date) -lt $deadline)
throw 'Exact owned native QuickBar confirmation not located'
