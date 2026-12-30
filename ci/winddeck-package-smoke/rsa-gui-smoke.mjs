/* Windows GitHub Runner prototype. Use only a disposable runner and newly unpacked/test-installed EXE. */
import assert from 'node:assert/strict'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomBytes,createHash} from 'node:crypto'
import {mkdir,mkdtemp,writeFile,readFile,rm,realpath,open,lstat,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join,dirname,isAbsolute} from 'node:path'
import {createServer} from 'node:net'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {poll,delay,fixtureConfig,snapshot,CDP,samePath,inside,SSH_EVENTS,checkEventPrefix,validatePage,watchChild,stopOwned,portableFixturePaths} from './smoke-lib.mjs'
import {openGuiSsh,waitRenderedText,layoutErrorCount} from './gui-smoke-lib.mjs'
import {discoverPrograms,installOutboundGate,removeOutboundGate,checkListener,artifactProcesses} from './win-isolation.mjs'
const {values:a}=parseArgs({options:{gui:{type:'boolean',default:false},scenario:{type:'string',default:'key'},evidence:{type:'string'},exe:{type:'string'},'expected-name':{type:'string'},'config-env':{type:'string'},'runtime-config-env':{type:'string',default:'TABBY_CONFIG_DIRECTORY'},python:{type:'string',default:'python'},'expected-userdata-leaf':{type:'string',default:'data-winddeck'}}})
assert.ok(['key','fallback','cancel','agent-unavailable','reject','verify-disabled'].includes(a.scenario),'Unknown synthetic scenario')
assert.equal(process.platform,'win32','Only run installed-package smoke on disposable Windows runner')
assert.ok(process.env.GITHUB_ACTIONS==='true'||process.env.ALLOW_DISPOSABLE_SMOKE==='yes','Require isolated runner acknowledgement')
for(const k of ['exe','expected-name','config-env'])assert.ok(a[k],k+' required')
assert.notEqual(a['config-env'],'TABBY_CONFIG_DIRECTORY','New product config env must not be legacy override')
assert.match(a['config-env'],/^[A-Z][A-Z0-9_]+$/)
assert.match(a['runtime-config-env'],/^[A-Z][A-Z0-9_]+$/)
const exe=await realpath(a.exe),root=await mkdtemp(join(tmpdir(),'package-connection-smoke-'))
// Only the deliberately selected, newly unpacked test artifact may get a marker.
const fixturePaths=portableFixturePaths(exe,root,a['config-env'],a['expected-userdata-leaf'])
const {portable,old,newOverride}=fixturePaths;let markerCreated=false
assert.equal(a['expected-userdata-leaf'],'data-winddeck')
const roaming=join(root,'roaming'),local=join(root,'local'),home=join(root,'home')
const legacy=join(root,'terminus'),state=join(root,'fixture-state.json'),recordingDir=join(root,'received-logs')
const sftpRemote=join(root,'sftp-peer-root'),sftpLocal=join(root,'sftp-local-root')
const localPayload=Buffer.alloc(135789),remotePayload=Buffer.alloc(301031);for(let i=0;i<localPayload.length;i++)localPayload[i]=(i*17+31)&255;for(let i=0;i<remotePayload.length;i++)remotePayload[i]=(i*31+7)&255;const remoteCollision=Buffer.from('remote-existing-unchanged'),localCollision=Buffer.from('local-existing-unchanged')
// Do not forge the actual Windows user profile: Electron's native known-folder
// lookup requires a valid disposable runner profile. Never open/read/delete old
// real profile paths. Their presence is a hard error before and after this test.
async function assertRealLegacyAbsent(){
 const {APPDATA,LOCALAPPDATA}=process.env
 assert.ok(APPDATA&&LOCALAPPDATA&&isAbsolute(APPDATA)&&isAbsolute(LOCALAPPDATA),'Missing valid disposable Windows profile folders')
 for(const dir of [join(APPDATA,'Tabby'),join(APPDATA,'terminus'),join(LOCALAPPDATA,'Tabby')]){
  try{await lstat(dir)}catch(e){if(e?.code==='ENOENT')continue;throw e}
  throw Error('Real legacy terminal directory exists; refuse isolated package test')
 }
}
const user='synthetic-rsa',password=randomBytes(20).toString('hex'),nonce='SMOKE_'+randomBytes(8).toString('hex'),quickbarNonce='QUICKBAR_SMOKE_'+randomBytes(8).toString('hex'),txOnly='TX_ONLY_'+randomBytes(8).toString('hex')
const run=promisify(execFile)
let fixture,app,cdp,fixtureWatch,appWatch
const firewallRules=[]
let artifactPrograms=[],artifactExclusive=false,artifactStopped=false,report
let phase='setup',normal=false,guiEvidence=null
const diagnosticTails={stdout:'',stderr:'',peer:''}
const remember=(name,chunk)=>{diagnosticTails[name]=(diagnosticTails[name]+chunk.toString()).slice(-16384)}
const status=async()=>{try{return JSON.parse(await readFile(state,'utf8'))}catch{return null}}
async function reservePort(){const s=createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r)});const p=s.address().port;await new Promise(r=>s.close(r));return p}
function cleanEnv(){const e={...process.env};for(const k of Object.keys(e))if(/^(TABBY_|TERMINUS_|ELECTRON_|NODE_PATH$|NODE_OPTIONS$)/i.test(k))delete e[k];return e}
async function boundedTail(file){
 let h
 try{h=await open(file,'r');const {size}=await h.stat(),n=Math.min(size,16384),buf=Buffer.alloc(n);const {bytesRead}=await h.read(buf,0,n,Math.max(0,size-n));return buf.subarray(0,bytesRead).toString()}
 catch{return ''}finally{await h?.close()}
}
function diagnosticLines(raw){
 let value=String(raw??'')
 for(const synthetic of [user,password,nonce,quickbarNonce,txOnly])for(const encoded of new Set([synthetic,encodeURIComponent(synthetic),Buffer.from(synthetic).toString('base64'),Buffer.from(synthetic).toString('base64url')]))value=value.split(encoded).join('[synthetic-redacted]')
 return value.split(/\r?\n/).map(line=>line.replace(/^\[(\d+:\d+:[0-9/.:]+:(?:FATAL|ERROR|WARNING|INFO)(?::[^\]\r\n]{1,160})?)\]/i,'$1').replace(/^\[(\d{4}-\d{2}-\d{2}T[0-9:.+-]+Z?)\]/,'$1')).filter(line=>
  /(?:fatal|check failed|error|exception|assert|crash|sandbox|gpu|devtools listening|independent application data|failed|timeout|exited|cannot find module|unhandled|^\s+at\s)/i.test(line)&&
  !/(?:password|passphrase|private.?key|credential|secret|token|\b(?:config|profile|environment|env)\b|^\s*[{\[])/i.test(line)
 ).slice(-20).map(line=>line.slice(0,350))
}
async function summarizeFailure(err){
 console.error('PACKAGED_SMOKE_DIAGNOSTIC '+JSON.stringify({phase,normal,exitCode:app?.exitCode??null,signal:app?.signalCode??null,errorType:err?.name??'Error'}))
 console.error('SFTP_REAL_FAILURE '+String(err?.message??err).slice(0,300))
 try{if(cdp&&phase.startsWith('rsa-')){const observed=await cdp.eval(`(()=>{const p=document.querySelector('sftp-panel');const active=document.activeElement;const simple=e=>{const r=e.getBoundingClientRect();return{tag:e.tagName,label:e.getAttribute('aria-label'),placeholder:e.getAttribute('placeholder'),text:e.tagName==='BUTTON'?e.innerText.slice(0,80):'',visible:!!e.getClientRects().length,disabled:e.disabled??false,rect:[r.x,r.y,r.width,r.height],active:e===active}};return{panel:!!p,localPane:!!p?.querySelector('.local-pane'),localRows:p?.querySelectorAll('.local-list button').length??0,remoteRows:p?.querySelectorAll('.body .list-group-item').length??0,activeTag:active?.tagName,activeLabel:active?.getAttribute('aria-label'),controls:p?[...p.querySelectorAll('button,input')].map(simple):[],notifications:[...document.querySelectorAll('.toast,.alert,.notification')].filter(e=>e.getClientRects().length).map(e=>e.innerText.slice(0,200)),width:innerWidth,height:innerHeight}})()`);console.error('SFTP_ACTUAL_DOM '+JSON.stringify(observed));if(a.evidence){await writeFile(join(a.evidence,'sftp-diagnostic.json'),JSON.stringify(observed,null,2));await cdp.call('Page.enable');const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(join(a.evidence,'sftp-failed-window.png'),Buffer.from(shot.data,'base64'))}}}catch(e){console.error('SFTP_DIAGNOSTIC_FAILURE '+e.name)}
 const sources={error:String(err?.message??err),...diagnosticTails}
 if(markerCreated)for(const name of ['main-process-errors.log','log.txt','connection-chromium.log'])sources[name]=await boundedTail(join(portable,name))
 for(const [name,raw] of Object.entries(sources))for(const line of diagnosticLines(raw))console.error('SMOKE_DIAGNOSTIC '+name+': '+line)
}

async function runRSA(cdp,info){
 const js=JSON.stringify
 const visibleText=(selector,label)=>cdp.eval(`(()=>{const e=[...document.querySelectorAll(${js(selector)})].find(x=>x.getClientRects().length&&x.innerText.trim()===${js(label)});return !!e&&!e.disabled})()`)
 const click=async(selector,label,match='exact')=>{
  const pos=await poll(()=>cdp.eval(`(()=>{const es=[...document.querySelectorAll(${js(selector)})].filter(x=>x.getClientRects().length&&!x.disabled);const e=es.find(x=>${match==='contains'?'x.innerText.includes('+js(label)+')':'x.innerText.trim()==='+js(label)});if(!e)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:false})()`),15000)
  await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mousePressed',button:'left',clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mouseReleased',button:'left',clickCount:1})
 }
 const fill=async(selector,value)=>{
  const pos=await poll(()=>cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});if(!e?.getClientRects().length||e.disabled)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:false})()`),15000)
  await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mousePressed',button:'left',clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mouseReleased',button:'left',clickCount:1})
  await poll(()=>cdp.eval(`document.activeElement===document.querySelector(${js(selector)})`),10000)
  await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2})
  await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2})
  await cdp.call('Input.insertText',{text:value})
  await poll(()=>cdp.eval(`document.querySelector(${js(selector)})?.value===${js(value)}`),5000)
 }
 const logPhase=x=>{phase='rsa-'+x;console.error('RSA_GUI_PHASE '+x)}
 const native=async action=>{
  let stdout;try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rsa-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-CommandText',user,'-Endpoint','127.0.0.1:'+info.port,'-Action',action],{windowsHide:true,timeout:25000}));}catch(e){console.error('RSA_NATIVE_DIAGNOSTIC '+String(e.stderr??'').slice(0,4000));throw e}
  const result=JSON.parse(stdout.trim());assert.ok(result.pass)
  if(action==='AssertAbsent')assert.ok(result.absence)
  else assert.ok(result.action===action&&result.defaultNoIdentity&&result.matchingCommandText&&result.matchingEndpoint)
  return result
 }
 const hostModalRaw=()=>cdp.eval(`(()=>{const m=[...document.querySelectorAll('ngb-modal-window')].find(x=>x.textContent.includes('Host key verification'));if(!m)return null;const label=[...m.querySelectorAll('label')].find(e=>e.textContent.trim()==='Current host key fingerprint');const value=label?.closest('.mb-3')?.querySelector('code')?.textContent.trim()??'';return {value,visible:!!m.getClientRects().length}})()`)
 // Angular may mount the modal title before binding its fingerprint. Do not
 // accept a stale or wrong non-empty fingerprint; require the first stable
 // visible current value and compare it to the exact independent peer.
 const hostModal=async()=>{const a=await hostModalRaw();if(!a?.visible||!a.value)return null;assertHostFingerprint({actual:a.value});await delay(100);const b=await hostModalRaw();if(!b?.visible||!b.value)return null;assertHostFingerprint({actual:b.value});assert.equal(a.value,b.value,'Current fingerprint changed before user approval');return {digest:true,actual:b.value}}
 const assertHostFingerprint=m=>assert.equal(m.actual,info.digest,'Current host key fingerprint differs from exact synthetic peer')
 logPhase('quick-connect');await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`);await click('.workspace-toolbar button.workspace-action','SSH');await fill('selector-modal input.form-control',user+'@127.0.0.1:'+info.port)
 const row=await poll(()=>cdp.eval(`(()=>{const e=[...document.querySelectorAll('selector-modal a.list-group-item')].find(x=>x.getClientRects().length&&x.querySelector('.description')?.textContent.trim()==='(SSH)'&&x.querySelector('.title')?.textContent.includes('127.0.0.1'));if(!e)return false;const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`),15000)
 await cdp.call('Input.dispatchMouseEvent',{...row,type:'mousePressed',button:'left',clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...row,type:'mouseReleased',button:'left',clickCount:1})
 let beforeVerify
 if(a.scenario!=='verify-disabled'){
  logPhase('host-key-verification');const m=await poll(hostModal,20000);assert.ok(m.digest,'Host key digest mismatch');assertHostFingerprint(m)
  logPhase('host-key-native-gate-absent');beforeVerify=await native('AssertAbsent')
  assert.equal((await status()).events.includes('auth-none'),false,'Auth reached peer before host key accepted')
  if(a.scenario==='reject'){
   logPhase('reject-host-key');await click('ngb-modal-window button','Disconnect')
   // Legacy retry is allowed only to repeat the host verification, never to read
   // a key or authenticate without trust. Reject each real modal that appears.
   const deadline=Date.now()+5000;let rejected=1
   while(Date.now()<deadline){const m=await hostModal();if(m){assert.ok(m.digest);assertHostFingerprint(m);await click('ngb-modal-window button','Disconnect');rejected++;assert.ok(rejected<=2)}await delay(200)}
   const absence=await native('AssertAbsent');const events=(await status()).events
   assert.ok(!events.some(x=>x==='auth-none'||x.startsWith('publickey-algorithm:')||x==='password-auth'||x==='authenticated-shell'))
   return {pass:true,scenario:a.scenario,hostKeyRejected:true,beforeVerify,absence,events}
  }
  await click('ngb-modal-window button','Accept just this once')
 }
 let picked,choice,absence
 if(a.scenario==='verify-disabled'){
  logPhase('verify-disabled-no-identity');absence=await native('AssertAbsent');assert.equal(await hostModalRaw(),null)
 }else{
  const action={key:'Select private key',fallback:'Continue without local identity',cancel:'Cancel connection','agent-unavailable':'Use SSH agent'}[a.scenario]
  logPhase('native-identity-choice');choice=await native(action)
  if(a.scenario==='cancel'){
   await waitRenderedText(cdp,'SSH identity selection cancelled')
   await delay(1000);const absence=await native('AssertAbsent');const events=(await status()).events
   assert.equal(events.filter(x=>x==='connection').length,1,'Cancel unexpectedly retried the transport')
   assert.ok(!events.some(x=>x.startsWith('publickey-algorithm:')||x==='password-auth'||x==='authenticated-shell'))
   assert.equal(await cdp.eval(`!!document.querySelector('ngb-modal-window input[type=password]')`),false)
   return {pass:true,scenario:a.scenario,hostKeyVerified:true,beforeVerify,choice,absence,noRetry:true,events}
  }
  if(a.scenario==='key'){
   logPhase('native-select-synthetic-key')
   let stdout;try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rsa-native-picker.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-FixtureRoot',root,'-SyntheticKeyPath',info.privateKeyPath],{windowsHide:true,timeout:30000}));}catch(e){console.error('RSA_PICKER_DIAGNOSTIC '+String(e.stderr??'').slice(0,4000));throw e}
   picked=JSON.parse(stdout.trim());assert.ok(picked.pass&&picked.selectedSyntheticKey)
  }
 }
 if(a.scenario!=='key'){
  logPhase('synthetic-password-entry');await poll(()=>cdp.eval(`!!document.querySelector('ngb-modal-window input[type=password]')`),20000)
  await fill('ngb-modal-window input[type=password]',password);await click('ngb-modal-window button','OK')
 }
 logPhase('actual-auth-shell');await poll(async()=>{const s=await status();return s?.events.includes('ready-sent')},20000);await waitRenderedText(cdp,'SYNTHETIC-RSA-READY')
 await poll(()=>cdp.eval(`(()=>{const e=document.querySelector('ssh-tab .xterm-helper-textarea');if(!e)return false;e.focus();return document.activeElement===e})()`),15000);await cdp.call('Input.insertText',{text:nonce})
 await poll(async()=> (await status())?.events.includes('nonce-echoed'),15000);await waitRenderedText(cdp,'ECHO:'+nonce)
 const events=(await status()).events
 if(a.scenario==='key'){
  assert.ok(events.includes('matching-publickey'));assert.ok(events.some(x=>x==='publickey-algorithm:rsa-sha2-512'));assert.equal(events.includes('password-auth'),false)
 }else{
  assert.ok(events.includes('password-auth'));assert.ok(!events.some(x=>x.startsWith('publickey-algorithm:')),'No local identity was selected for password fallback')
 }
 if(a.evidence){await cdp.call('Page.enable');const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(join(a.evidence,'rsa-'+a.scenario+'-connected.png'),Buffer.from(shot.data,'base64'))}
 return {pass:true,scenario:a.scenario,hostKeyVerified:a.scenario!=='verify-disabled',beforeVerify,choice,picked,absence,actualShell:true,visibleEcho:true,events}
}

try{
 phase='verify-real-legacy-paths-absent'
 await assertRealLegacyAbsent()
 phase='prepare-portable-marker'
 await mkdir(portable);markerCreated=true // fails rather than touching any pre-existing data
 for(const d of [roaming,local,home,newOverride,old,legacy,join(old,'plugins'),recordingDir])await mkdir(d,{recursive:true})
 await writeFile(join(old,'config.yaml'),'synthetic-old-tabby-sentinel\n');await writeFile(join(old,'plugins','sentinel.txt'),'synthetic old plugin')
 await writeFile(join(legacy,'config.yaml'),'synthetic-adjacent-terminus-sentinel\n')
 await writeFile(join(newOverride,'config.yaml'),'synthetic-new-env-override-sentinel\n')
 const beforeOld=await snapshot(old),beforeTerminus=await snapshot(legacy),beforeNewOverride=await snapshot(newOverride)
 phase='start-loopback-fixture'
 assert.ok(a.gui,'RSA acceptance must use actual GUI');
 fixture=spawn(a.python,[fileURLToPath(new URL('./rsa-auth-peer-gui.py',import.meta.url)),'--state',state,'--nonce',nonce,'--allowed','rsa-sha2-512',...(['fallback','agent-unavailable','verify-disabled'].includes(a.scenario)?['--allow-synthetic-password']:[])],{env:{...cleanEnv(),SMOKE_USER:user,SMOKE_PASSWORD:password},stdio:['ignore','ignore','pipe']})
 fixture.stderr?.on('data',b=>remember('peer',b))
 fixtureWatch=watchChild(fixture,'fixture')
 const info=await poll(async()=>{fixtureWatch.check();const r=await status();return r?.port?r:null},15000)
 await writeFile(fixturePaths.configFile,JSON.stringify(a.gui?{profiles:[],ssh:{verifyHostKeys:a.scenario!=='verify-disabled',knownHosts:[],warnOnClose:false,agentType:'custom',agentPath:'\\\\.\\pipe\\winddeck-fixture-no-agent-'+nonce},profileDefaults:{ssh:{options:{recording:{autoStart:false,directory:recordingDir,filenamePattern:'{profile}-{port}-{date}-{session}',timestampText:true,maxFileSizeMiB:0,recordProtocolRx:true}}}},appearance:{frame:'native'},showProfileTree:true,showSessionStatusBar:true,hacks:{disableGPU:true},terminal:{frontend:'xterm',showQuickBarPanel:true,quickCommands:[{title:'WD-SMOKE-DIRECT',commands:[{title:'Send fixture',text:quickbarNonce,appendCR:false}]}]}}:fixtureConfig({...info,user,password})))
 // Both external config envs are traps: actual portable userData must win.
 const env={...cleanEnv(),...fixturePaths.traps,ELECTRON_ENABLE_LOGGING:'1',ELECTRON_LOG_FILE:join(portable,'connection-chromium.log')}
 phase='verify-scoped-firewall'
 artifactPrograms=await discoverPrograms(exe)
 assert.deepEqual(await artifactProcesses(artifactPrograms),[],'Selected test artifact already running')
 artifactExclusive=true
 await installOutboundGate(artifactPrograms,firewallRules)
 const debug=await reservePort()
 phase=a.gui?'launch-packaged-gui':'launch-packaged-profile'
 app=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debug,...(a.gui?[]:['profile','Synthetic package smoke'])],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
 appWatch=watchChild(app,'package')
 // Do not store full application logs: may contain synthetic password in bootstrap config.
 for(const [name,stream] of [['stdout',app.stdout],['stderr',app.stderr]]){let tail='';stream.on('data',b=>{remember(name,b);tail=(tail+b.toString()).slice(-1024);if(tail.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))normal=true})}
 phase='wait-owned-cdp-page'
 const page=await poll(async()=>{appWatch.check();fixtureWatch.check();if(!await checkListener(debug,app.pid,exe))return null;try{const r=await fetch('http://127.0.0.1:'+debug+'/json/list',{signal:AbortSignal.timeout(1000)});return(await r.json()).find(x=>x.type==='page'&&x.url.startsWith('file:')&&x.webSocketDebuggerUrl)}catch{return null}},30000)
 phase='validate-owned-cdp-page'
 validatePage(page.url,dirname(exe))
 await checkListener(debug,app.pid,exe)
 const ws=new URL(page.webSocketDebuggerUrl);assert.equal(ws.hostname,'127.0.0.1');assert.equal(Number(ws.port),debug)
 cdp=new CDP(ws.toString());await cdp.call('Runtime.enable')
 phase='wait-independent-renderer-identity'
 const identity=await poll(async()=>{appWatch.check();fixtureWatch.check();try{return await cdp.eval(`(()=>{if(!window.pluginModules||!document.querySelector('app-root'))return null;const a=require('@electron/remote').app;return {plugins:window.pluginModules.map(x=>x.pluginName),safeMode:!!window.safeModeReason,name:a.getName(),exe:a.getPath('exe'),userData:a.getPath('userData'),sessionData:a.getPath('sessionData'),resources:process.resourcesPath,configEnv:process.env[${JSON.stringify(a['runtime-config-env'])}],productConfigEnv:process.env[${JSON.stringify(a['config-env'])}]}})()`)}catch{return null}},45000)
 assert.equal(identity.safeMode,false);assert.equal(identity.name,a['expected-name']);assert.ok(samePath(identity.exe,exe));assert.ok(samePath(portable,identity.userData)&&inside(portable,identity.sessionData))
 assert.equal(identity.userData.split(/[\\/]/).at(-1).toLowerCase(),a['expected-userdata-leaf'].toLowerCase())
 assert.ok(samePath(identity.configEnv,portable)&&samePath(identity.productConfigEnv,portable));for(const p of ['ssh','serial'])assert.ok(identity.plugins.includes(p),'Missing actual plugin: '+p)
 phase='wait-normal-bootstrap'
 await poll(()=>{appWatch.check();fixtureWatch.check();return normal||cdp.events.some(x=>x.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))},15000)
 phase='actual-native-ssh-serial-enumeration'
 const native=await cdp.eval(`(async()=>{let step='renderer-russh-require';try{const r=require('russh');step='renderer-serial-require';const b=require('@serialport/bindings-cpp');step='package-createRequire';const req=require('node:module').createRequire(require('node:path').join(require('@electron/remote').app.getAppPath(),'package.json'));step='package-module-resolve';const sshPath=req.resolve('russh'),serialPath=req.resolve('@serialport/bindings-cpp'),sameModules=req('russh')===r&&req('@serialport/bindings-cpp')===b;step='native-serial-list';const ports=await b.autoDetect().list();step='russh-kex';const kexCount=r.getSupportedKexAlgorithms().length;step='packaged-native-module-cache';const nodes=Object.keys(req.cache).filter(p=>p.endsWith('.node')),sshBinary=nodes.find(p=>p.endsWith('russh.win32-x64-msvc.node')),serialBinary=nodes.find(p=>p.replaceAll(String.fromCharCode(92),'/').toLowerCase().includes('/@serialport/bindings-cpp/build/release/'));return {sshPath,serialPath,sameModules,sshBinary,serialBinary,rendererRequireResolveType:typeof require.resolve,kexCount,portCount:ports.length,portPaths:ports.map(p=>p.path),portsArePaths:ports.every(p=>typeof p.path==='string')}}catch(e){return {nativeProbeFailure:step,errorType:String(e?.name??'Error'),errorText:String(e?.message??e).slice(0,300)}}})()`)
 if(native?.nativeProbeFailure)throw Error('Packaged native '+native.nativeProbeFailure+' '+native.errorType+': '+native.errorText)
 assert.ok(native.sameModules,'Actual rendered modules differ from package-resolved modules');assert.ok(inside(identity.resources,native.sshPath)&&inside(identity.resources,native.serialPath));assert.ok(typeof native.sshBinary==='string'&&typeof native.serialBinary==='string'&&inside(identity.resources,native.sshBinary)&&inside(identity.resources,native.serialBinary),'Actual packaged native binaries not loaded');assert.ok(native.kexCount>0);assert.ok(native.portsArePaths&&Number.isInteger(native.portCount))
 phase='rsa-gui';guiEvidence={rsa:await runRSA(cdp,info)};guiEvidence.layoutErrors=layoutErrorCount(cdp.events);assert.equal(guiEvidence.layoutErrors,0);const result=await status();console.error('RSA_REAL_GUI_EVIDENCE '+JSON.stringify(guiEvidence.rsa));
 phase='verify-old-sentinels'
 await assertRealLegacyAbsent()
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(legacy),beforeTerminus);assert.deepEqual(await snapshot(newOverride),beforeNewOverride)
 report={pass:true,identity:{name:identity.name,plugins:identity.plugins,normal:true,isolated:true},native:{kexCount:native.kexCount,serialEnumeration:true,portCount:native.portCount,physicalCOMTested:false,packageModuleIdentity:true,packagedNativeBinariesVerified:true,rendererRequireResolveType:native.rendererRequireResolveType},sshEvents:result.events,programScopedOutboundBlocked:true,loopbackSSHVerified:guiEvidence.rsa.actualShell===true,renderedEchoNotVerified:guiEvidence.rsa.visibleEcho!==true,gui:guiEvidence,oldSentinelsUnchanged:true,externalConfigOverridesIgnored:true,realLegacyPathsAbsent:true}
  if(a.evidence)await writeFile(join(a.evidence,'rsa-'+a.scenario+'-evidence.json'),JSON.stringify(report,null,2))
 }catch(err){
 try{await summarizeFailure(err)}catch{console.error('PACKAGED_SMOKE_DIAGNOSTIC unable to collect sanitized details')}
 throw Error('Actual packaged acceptance failed at '+phase+'; see sanitized diagnostic evidence')
 }finally{
 const errors=[]
 const cleanup=async (label,fn)=>{try{await fn();console.error('SMOKE_CLEANUP_PASS '+label)}catch(e){errors.push({label,code:e?.code??'',name:e?.name??'Error'});console.error('SMOKE_CLEANUP_ERROR '+JSON.stringify({label,code:e?.code??'',name:e?.name??'Error'}))}}
 await cleanup('cdp',async()=>cdp?.close())
 await cleanup('app',()=>stopOwned(app,appWatch))
 if(artifactExclusive)await cleanup('exact-artifact-processes',async()=>{await artifactProcesses(artifactPrograms,true);await poll(async()=>!(await artifactProcesses(artifactPrograms)).length,5000);artifactStopped=true})
 await cleanup('loopback-peer',()=>stopOwned(fixture,fixtureWatch))
 // Never remove isolation or files while owned application remains live.
 if(!artifactExclusive||artifactStopped){
  await cleanup('real-legacy-check',()=>assertRealLegacyAbsent())
  await cleanup('scoped-firewall',()=>removeOutboundGate(firewallRules))
  if(markerCreated)await cleanup('portable-fixture-data',()=>rm(portable,{recursive:true,force:true,maxRetries:8,retryDelay:500}))
 }
 if(!fixtureWatch||fixtureWatch.done)await cleanup('isolated-peer-and-log-root',()=>rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:500}))
 if(errors.length)throw Error('Smoke cleanup failed; discard disposable runner')
}

console.log(JSON.stringify(report))
