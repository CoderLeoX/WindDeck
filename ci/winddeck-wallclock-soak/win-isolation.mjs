/* Disposable Windows runner only. Rules are program-scoped, random names, no global settings changes. */
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readdir,realpath} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {randomBytes} from 'node:crypto'
import {isIP} from 'node:net'
import {samePath} from './smoke-lib.mjs'
const execute=promisify(execFile)
export const externalIPv4=['0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255']
export const externalIPv6=['::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff']
async function ps(script,vars={},timeout=15000){
 const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; "+script],{timeout,windowsHide:true,env:{...process.env,...vars}})
 return stdout.trim()
}
export async function discoverPrograms(exe){
 const programs=[exe]
 async function visit(dir){
  for(const e of await readdir(dir,{withFileTypes:true})){
   const p=join(dir,e.name)
   if(e.isSymbolicLink())continue
   if(e.isDirectory())await visit(p)
   else if(/^(?:chrome_)?crashpad_handler\.exe$/i.test(e.name))programs.push(await realpath(p))
  }
 }
 await visit(dirname(exe));return programs
}
// Windows can return the same address restriction as ranges or CIDRs.
// Compare unions as numeric intervals (not spelling/order); reject Any and unknown aliases.
function ipNumber(address){
 const kind=isIP(address);assert.ok(kind,'Invalid firewall address')
 if(kind===4)return {kind,bits:32,value:address.split('.').reduce((n,x)=>(n<<8n)+BigInt(x),0n)}
 let raw=address.toLowerCase();assert.ok(!raw.includes('%'),'Scoped IPv6 is unexpected')
 if(raw.includes('.')){const i=raw.lastIndexOf(':')+1;const v=ipNumber(raw.slice(i)).value;raw=raw.slice(0,i)+(v>>16n).toString(16)+':'+(v&65535n).toString(16)}
 const halves=raw.split('::'),left=halves[0]?halves[0].split(':'):[],right=halves[1]?halves[1].split(':'):[]
 const groups=halves.length===2?[...left,...Array(8-left.length-right.length).fill('0'),...right]:left
 assert.equal(groups.length,8)
 return {kind,bits:128,value:groups.reduce((n,x)=>(n<<16n)+BigInt('0x'+x),0n)}
}
function union(addresses){
 const ranges=addresses.map(s=>{
  assert.equal(typeof s,'string');s=s.trim()
  if(s.includes('-')){const [a,b,...extra]=s.split('-');assert.equal(extra.length,0);const lo=ipNumber(a),hi=ipNumber(b);assert.equal(lo.kind,hi.kind);assert.ok(lo.value<=hi.value);return [lo.kind,lo.value,hi.value]}
  if(s.includes('/')){
   const [a,p,...extra]=s.split('/');assert.equal(extra.length,0);const ip=ipNumber(a)
   let prefix
   if(ip.kind===4&&p.includes('.')){const mask=ipNumber(p);assert.equal(mask.kind,4);const b=mask.value.toString(2).padStart(32,'0');assert.match(b,/^1*0*$/);prefix=b.indexOf('0');if(prefix<0)prefix=32}
   else{assert.match(p,/^\d+$/);prefix=Number(p)}
   assert.ok(prefix>=0&&prefix<=ip.bits)
   const tail=BigInt(ip.bits-prefix),lo=(ip.value>>tail)<<tail
   return [ip.kind,lo,lo+(1n<<tail)-1n]
  }
  const ip=ipNumber(s);return [ip.kind,ip.value,ip.value]
 }).sort((a,b)=>a[0]-b[0]|| (a[1]<b[1]?-1:a[1]>b[1]?1:0))
 const result=[]
 for(const r of ranges){const last=result.at(-1);if(last&&last[0]===r[0]&&r[1]<=last[2]+1n){if(r[2]>last[2])last[2]=r[2]}else result.push(r)}
 return result
}
export function validateRemoteAddresses(actual,expected){
 assert.ok(Array.isArray(actual)&&actual.length>0,'Missing active firewall remote addresses')
 assert.deepEqual(union(actual),union(expected),'Active firewall remote address restriction mismatch')
}
export async function installOutboundGate(programs,owned){
 assert.equal(await ps("if(@(Get-NetFirewallProfile | Where-Object Enabled -ne True).Count -ne 0){throw 'Firewall profile disabled'}; 'enabled'"),'enabled')
 for(const program of programs)for(const addresses of [externalIPv4,externalIPv6]){
  const name='WindDeckSmoke-'+randomBytes(16).toString('hex');owned.push(name)
  const result=await ps("New-NetFirewallRule -Name $env:SMOKE_RULE -DisplayName $env:SMOKE_RULE -Direction Outbound -Action Block -Enabled True -Profile Any -Program $env:SMOKE_PROGRAM -RemoteAddress ($env:SMOKE_RANGES.Split(',')) | Out-Null; $r=Get-NetFirewallRule -PolicyStore ActiveStore -Name $env:SMOKE_RULE; $a=$r|Get-NetFirewallApplicationFilter; if($r.Enabled -ne 'True' -or $r.Direction -ne 'Outbound' -or $r.Action -ne 'Block' -or $r.Profile -ne 'Any' -or $a.Program -ne $env:SMOKE_PROGRAM){throw 'Firewall scope mismatch'}; $f=$r|Get-NetFirewallAddressFilter; ConvertTo-Json -InputObject @($f.RemoteAddress) -Compress",{SMOKE_RULE:name,SMOKE_PROGRAM:program,SMOKE_RANGES:addresses.join(',')})
  validateRemoteAddresses(JSON.parse(result),addresses)
 }
}
export async function removeOutboundGate(owned){
 const errors=[]
 for(const name of owned){try{await ps("$r=Get-NetFirewallRule -Name $env:SMOKE_RULE -ErrorAction SilentlyContinue; if($r){$r|Remove-NetFirewallRule}",{SMOKE_RULE:name})}catch(e){errors.push(e)}}
 if(errors.length)throw Error('Failed to remove one or more owned firewall rules')
}
export function validateListener(rows,pid,exe){
 assert.ok(Array.isArray(rows)&&rows.length>0,'Required CDP listener missing')
 for(const r of rows){assert.equal(r.pid,pid,'CDP listener PID mismatch');assert.ok(samePath(r.path,exe),'CDP listener executable mismatch');assert.ok(['127.0.0.1','::1'].includes(r.addr),'CDP listener is not loopback-only')}
}
export async function checkListener(port,pid,exe){
 const json=await ps("$rows=@(Get-NetTCPConnection -State Listen -LocalPort ([int]$env:SMOKE_PORT) -ErrorAction SilentlyContinue | ForEach-Object { $p=Get-Process -Id $_.OwningProcess; [pscustomobject]@{pid=$_.OwningProcess;path=$p.Path;addr=$_.LocalAddress} }); ConvertTo-Json -InputObject $rows -Compress",{SMOKE_PORT:String(port)})
 const rows=JSON.parse(json);if(!rows.length)return false;validateListener(rows,pid,exe);return true
}
// Fresh artifact is exclusive to this job. Verify absence prelaunch; afterward only
// processes whose actual executable path matches one of these unique artifact files.
export async function artifactProcesses(programs,terminate=false){
 const raw=await ps("$paths=@(ConvertFrom-Json $env:SMOKE_PROGRAMS); $names=@($paths | ForEach-Object { [IO.Path]::GetFileNameWithoutExtension($_) }); $p=@(foreach($proc in (Get-Process | Where-Object { $names -contains $_.ProcessName })){ $actual=$proc.Path; if(!$actual){if($proc.HasExited){continue}; throw 'Matching executable name has unreadable path'}; if($paths -contains $actual){$proc} }); if($env:SMOKE_TERMINATE -eq 'yes'){foreach($proc in $p){$proc | Stop-Process -Force -ErrorAction Stop}}; ConvertTo-Json -InputObject @($p | ForEach-Object { $_.Id }) -Compress",{SMOKE_PROGRAMS:JSON.stringify(programs),SMOKE_TERMINATE:terminate?'yes':'no'},60000)
 return JSON.parse(raw)
}
