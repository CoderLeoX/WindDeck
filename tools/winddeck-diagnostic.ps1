#requires -Version 5.1
<#
WindDeck local privacy-preserving diagnostic snapshot.
No network, no admin, no port open, no config/credential/keyring/terminal log access.
Supply only the explicit WindDeck.exe and optional known symptom/error-marker IDs.
Output is a new JSON file; inspect it before manually sharing.
#>
param(
 [Parameter(Mandatory=$true)][string]$ExePath,
 [Parameter(Mandatory=$true)][string]$OutputPath,
 [ValidateSet('ssh-connect','serial-connect','serial-enumeration','renderer-layout','logging','installer','other')][string[]]$Symptom=@(),
 [ValidateSet('normal-bootstrap','safe-mode','jit-error','layout-x-undefined','native-module-load-failed','ssh-host-key','ssh-authentication','ssh-channel-closed','serial-port-busy','serial-port-not-found','serial-read-error','serial-write-error','recording-failed','installer-error')][string[]]$ErrorMarker=@()
)
$ErrorActionPreference='Stop'
$exe=Get-Item -LiteralPath $ExePath -ErrorAction Stop
if($exe.PSIsContainer -or $exe.Name -cne 'WindDeck.exe'){throw 'Select the exact WindDeck.exe being tested'}
$info=[Diagnostics.FileVersionInfo]::GetVersionInfo($exe.FullName)
function SafeVersion([string]$s){
 if($s -match '^[0-9]+(?:\.[0-9]+){1,3}(?:[-+][A-Za-z0-9.-]{1,30})?$'){return $s}
 return 'not-reported'
}
$hash=(Get-FileHash -LiteralPath $exe.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
if(Test-Path -LiteralPath $OutputPath){throw 'Refusing to overwrite an existing output'}
$enumeration='ok'
try{$ports=@([IO.Ports.SerialPort]::GetPortNames() | ForEach-Object {$_.ToUpperInvariant()} | Where-Object {$_ -cmatch '^COM[0-9]{1,5}$'} | Sort-Object -Unique)}
catch{$enumeration='unavailable';$ports=@()}
$r=[ordered]@{
 schema='winddeck-diagnostic-v1'
 collectedAtUtc=[DateTime]::UtcNow.ToString('o')
 osVersion=[Environment]::OSVersion.Version.ToString()
 os64Bit=[Environment]::Is64BitOperatingSystem
 productVersion=(SafeVersion $info.ProductVersion)
 fileVersion=(SafeVersion $info.FileVersion)
 exeSha256=$hash
 exeBytes=$exe.Length
 serialEnumeration=$enumeration
 portCount=$ports.Count
 ports=$ports
 reportedSymptoms=@($Symptom|Sort-Object -Unique)
 sanitizedLogMarkers=@($ErrorMarker|Sort-Object -Unique)
 privacy='Only file metadata, local COM names and explicit known error-marker IDs. No raw messages, account, path, PC name, server, credentials or terminal input/output.'
}
# The file name/path is local-only, never included in the report.
$full=[IO.Path]::GetFullPath($OutputPath)
$data=[Text.UTF8Encoding]::new($false).GetBytes(($r|ConvertTo-Json -Depth 4))
$stream=[IO.File]::Open($full,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try{$stream.Write($data,0,$data.Length)}finally{$stream.Dispose()}
Write-Host 'WindDeck diagnostic JSON created. Review locally before sharing.'
