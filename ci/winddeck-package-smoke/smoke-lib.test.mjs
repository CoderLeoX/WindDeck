import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fixtureConfig,inside,samePath,snapshot,poll} from './smoke-lib.mjs'
test('fixture config pins host key, uses loopback only, isolates synthetic auth and never turns off host verification',()=>{
 const c=fixtureConfig({port:12345,keyType:'ecdsa-sha2-nistp256',digest:'fixture',user:'test-user',password:'test-only'})
 assert.equal(c.profiles[0].options.host,'127.0.0.1');assert.equal(c.ssh.verifyHostKeys,true);assert.equal(c.ssh.knownHosts[0].digest,'fixture')
 assert.equal(c.profiles[0].options.agentForward,false);assert.equal(c.profiles[0].options.x11,false)
 assert.throws(()=>fixtureConfig({port:0,keyType:'test',digest:'test',user:'x',password:'x'}))
})
test('sentinel detects old file modifications and out-of-root paths',async()=>{
 const d=await mkdtemp(join(tmpdir(),'sentinel-'))
 try{
  const sentinel=join(d,'old');await mkdir(sentinel);await writeFile(join(sentinel,'config'),'a')
  const before=await snapshot(sentinel);assert.deepEqual(before,await snapshot(sentinel))
  await writeFile(join(sentinel,'config'),'b');assert.notDeepEqual(before,await snapshot(sentinel))
  assert.equal(inside(d,sentinel),true);assert.equal(inside(d,d+'-other'),false);assert.equal(samePath(sentinel,join(d,'old')),true)
 }finally{await rm(d,{recursive:true,force:true})}
})
test('bounded poll returns observed success and fails if condition missing',async()=>{let n=0;assert.equal(await poll(()=>++n===2?'ok':null,100,1),'ok');await assert.rejects(poll(()=>null,10,1),/Timed out/)})

import {SSH_EVENTS,checkEventPrefix,validatePage,watchChild,stopOwned} from './smoke-lib.mjs'
import {validateListener,externalIPv4,externalIPv6} from './win-isolation.mjs'
import {pathToFileURL} from 'node:url'
import {spawn} from 'node:child_process'
test('exact SSH event prefix and final sequence: reject wrong ordering and auth rejection',()=>{
 assert.equal(checkEventPrefix(SSH_EVENTS),7)
 assert.equal(checkEventPrefix(SSH_EVENTS.slice(0,4)),4)
 for(const events of [['rejected-auth'],['session-channel'],[...SSH_EVENTS,'rejected-auth'],['password-auth','password-auth']])assert.throws(()=>checkEventPrefix(events))
})
test('CDP listener requires exact PID/path and loopback only, all rows checked',()=>{
 const exe=join(tmpdir(),'WindDeck.exe'),row={pid:123,path:exe,addr:'127.0.0.1'}
 validateListener([row,{...row,addr:'::1'}],123,exe)
 for(const rows of [[],[{...row,pid:124}],[{...row,path:exe+'-different'}],[row,{...row,addr:'0.0.0.0'}],[{...row,addr:'::'}]])assert.throws(()=>validateListener(rows,123,exe))
})
test('CDP page must be within actual app.asar path',()=>{
 const dir=join(tmpdir(),'fresh-artifact')
 validatePage(pathToFileURL(join(dir,'resources','app.asar','dist','index.html')).href,dir)
 for(const u of ['https://localhost/',pathToFileURL(join(dir,'resources','app.asar-other','index.html')).href,pathToFileURL(join(dir,'index.html')).href])assert.throws(()=>validatePage(u,dir))
})
test('child spawn errors and early exits consumed; own child terminated',async()=>{
 const bad=spawn(join(tmpdir(),'unavailable-synthetic-executable'),[]),bw=watchChild(bad,'bad');await bw.exit;assert.throws(()=>bw.check(),/spawn failed/)
 const fast=spawn(process.execPath,['-e','process.exit(4)']),fw=watchChild(fast,'fast');await fw.exit;assert.throws(()=>fw.check(),/exited: 4/)
 const held=spawn(process.execPath,['-e','setInterval(()=>{},1000)']),hw=watchChild(held,'held');await stopOwned(held,hw);assert.equal(hw.done,true)
})
test('program outbound rule address definitions exclude loopback',()=>{
 assert.deepEqual(externalIPv4,['0.0.0.0-126.255.255.255','128.0.0.0-255.255.255.255'])
 assert.deepEqual(externalIPv6,['::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'])
})

import {discoverPrograms,validateRemoteAddresses} from './win-isolation.mjs'
import {symlink,realpath} from 'node:fs/promises'
test('crashpad discovery includes both exact names nested and skips symbolic links and near-matches',async()=>{
 const d=await realpath(await mkdtemp(join(tmpdir(),'artifact-discover-')))
 try{
  const exe=join(d,'WindDeck.exe'),nested=join(d,'resources')
  await mkdir(nested);await writeFile(exe,'synthetic')
  const p1=join(d,'crashpad_handler.exe'),p2=join(nested,'Chrome_Crashpad_Handler.EXE')
  await writeFile(p1,'synthetic');await writeFile(p2,'synthetic')
  await writeFile(join(nested,'not_crashpad_handler.exe'),'synthetic')
  await mkdir(join(d,'linkdir'));await symlink(p1,join(d,'linkdir','chrome_crashpad_handler.exe'))
  assert.deepEqual((await discoverPrograms(exe)).sort(),[exe,p1,p2].sort())
 }finally{await rm(d,{recursive:true,force:true})}
})
test('active firewall address union canonicalizes ranges and CIDRs, fails closed for aliases or missing/extra coverage',()=>{
 validateRemoteAddresses(['128.0.0.0/1','0.0.0.0/2','64.0.0.0/3','96.0.0.0/4','112.0.0.0/5','120.0.0.0/6','124.0.0.0/7','126.0.0.0/255.0.0.0'],externalIPv4)
 validateRemoteAddresses(['0:0:0:0:0:0:0:2-FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF'],externalIPv6)
 for(const x of [['Any'],[],['0.0.0.0/0'],['128.0.0.0/1'],[...externalIPv4,'127.0.0.1']])assert.throws(()=>validateRemoteAddresses(x,externalIPv4))
 assert.throws(()=>validateRemoteAddresses(['::/0'],externalIPv6))
 assert.throws(()=>validateRemoteAddresses(['::3-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff'],externalIPv6))
})
import {portableFixturePaths} from './smoke-lib.mjs'
test('actual config goes in portable marker; both external env traps distinct, no legacy/profile overwrite',()=>{
 const d=join(tmpdir(),'fixture-isolation'),exe=join(d,'artifact','ChosenProduct.exe')
 const p=portableFixturePaths(exe,join(d,'temp'),'WINDDECK_CONFIG_DIRECTORY')
 assert.equal(p.configFile,join(d,'artifact','data-winddeck','config.yaml'))
 assert.equal(p.traps.TABBY_CONFIG_DIRECTORY,p.old)
 assert.equal(p.traps.WINDDECK_CONFIG_DIRECTORY,p.newOverride)
 assert.notEqual(p.old,p.newOverride)
 assert.ok(!inside(p.portable,p.old)&&!inside(p.portable,p.newOverride))
 assert.throws(()=>portableFixturePaths(exe,d,'TABBY_CONFIG_DIRECTORY'))
})
