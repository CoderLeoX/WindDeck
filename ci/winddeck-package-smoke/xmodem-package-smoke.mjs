import {verifyRC34ZBatch} from './rc34-zbatch-native.mjs'
import {verifyZmodemReceiveGui} from './zmodem-receive-gui.mjs'
import {verifyZmodemUploadGui} from './zmodem-upload-gui.mjs'
import {verifyXmodem1kGui} from './xmodem-1k-gui.mjs'
import {verifySerialProfileGui} from './serial-profile-gui.mjs'
import {verifyXmodemReceiveGui} from './xmodem-receive-gui.mjs'
import {verifyYmodemUploadGui} from './ymodem-upload-gui.mjs'
import {verifyYmodemReceiveGui} from './ymodem-receive-gui.mjs'
/* Windows GitHub Runner prototype. Use only a disposable runner and newly unpacked/test-installed EXE. */
import assert from 'node:assert/strict'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomBytes} from 'node:crypto'
import {mkdir,mkdtemp,writeFile,readFile,rm,realpath,open,lstat,readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join,dirname,isAbsolute} from 'node:path'
import {createServer} from 'node:net'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {poll,delay,fixtureConfig,snapshot,CDP,samePath,inside,SSH_EVENTS,checkEventPrefix,validatePage,watchChild,stopOwned,portableFixturePaths} from './smoke-lib.mjs'
import {openGuiSsh,waitRenderedText,layoutErrorCount} from './gui-smoke-lib.mjs'
import {discoverPrograms,installOutboundGate,removeOutboundGate,checkListener,artifactProcesses} from './win-isolation.mjs'
const {values:a}=parseArgs({options:{gui:{type:'boolean',default:false},evidence:{type:'string'},exe:{type:'string'},'expected-name':{type:'string'},'config-env':{type:'string'},'runtime-config-env':{type:'string',default:'TABBY_CONFIG_DIRECTORY'},python:{type:'string',default:'python'},'expected-userdata-leaf':{type:'string',default:'data-winddeck'}}})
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
const user='synthetic-'+randomBytes(6).toString('hex'),password=randomBytes(20).toString('hex'),nonce='SMOKE_'+randomBytes(8).toString('hex'),quickbarNonce='QUICKBAR_SMOKE_'+randomBytes(8).toString('hex'),txOnly='TX_ONLY_'+randomBytes(8).toString('hex')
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
 const sources={error:String(err?.message??err),...diagnosticTails}
 if(markerCreated)for(const name of ['main-process-errors.log','log.txt','connection-chromium.log'])sources[name]=await boundedTail(join(portable,name))
 for(const [name,raw] of Object.entries(sources))for(const line of diagnosticLines(raw))console.error('SMOKE_DIAGNOSTIC '+name+': '+line)
}

async function actualQuickBarAndRx(cdp,info){
 const focus=()=>poll(()=>cdp.eval(`(()=>{const el=document.querySelector('ssh-tab .xterm-helper-textarea');if(!el)return false;el.focus();return document.activeElement===el})()`),15000)
 await focus()
 await cdp.call('Input.insertText',{text:txOnly})
 const prefix=[...SSH_EVENTS,'tx-only-received','rx-proof-sent']
 const exact=async expected=>{const value=await status();return value&&JSON.stringify(value.events)===JSON.stringify(expected)?value:null}
 await poll(()=>exact(prefix),15000)
 await waitRenderedText(cdp,'WD_RX_RAW_PROOF:');await waitRenderedText(cdp,'WD_ZMODEM_UNARMED_END')
 const target=await poll(()=>cdp.eval(`(()=>{const e=document.querySelector('.quickbar-target');const b=document.querySelector('button.quickbar-command[aria-label="WD-SMOKE-DIRECT: Send fixture"]');return e?.innerText.includes('127.0.0.1:'+ ${JSON.stringify(info.port)})&&b?.getClientRects().length&&!b.disabled?e.innerText:false})()`),15000)
 const click=async()=>{
  const position=await poll(()=>cdp.eval(`(()=>{const b=document.querySelector('button.quickbar-command[aria-label="WD-SMOKE-DIRECT: Send fixture"]');if(!b?.getClientRects().length||b.disabled)return false;const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`),15000)
  await cdp.call('Input.dispatchMouseEvent',{...position,type:'mousePressed',button:'left',clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...position,type:'mouseReleased',button:'left',clickCount:1})
  await delay(200)
  const state=await cdp.eval(`(()=>{const b=document.querySelector('button.quickbar-command[aria-label="WD-SMOKE-DIRECT: Send fixture"]');return {buttonExists:!!b,disabled:b?.disabled,activeWindow:document.hasFocus(),notifications:[...document.querySelectorAll('.toast,.notification,.alert')].filter(e=>e.getClientRects().length).map(e=>e.textContent.trim().slice(0,120)),visibleModal:!!document.querySelector('ngb-modal-window')}})()`)
  console.error('WINDDECK_DIRECT_GUI_POSTCLICK '+JSON.stringify(state))
 }
 const native=async action=>{
  let stdout;try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-CommandText',quickbarNonce,'-Endpoint','127.0.0.1:'+info.port,'-Action',action],{windowsHide:true,timeout:25000}));}catch(e){console.error('NATIVE_DIALOG_ERROR '+String(e.stderr??'').slice(0,4000));throw e}
  const report=JSON.parse(stdout.trim());assert.ok(report.pass&&report.action===action&&report.defaultCancel&&report.matchingCommandText&&report.matchingEndpoint);return report
 }
 await click();const cancelled=await native('Cancel');await delay(500);assert.ok(await exact(prefix),'Cancelled direct QuickBar sent data')
 await click();const sent=await native('Send')
 const extended=[...prefix,'quickbar-nonce-received','quickbar-echo-sent','quickbar-no-duplicate']
 await poll(()=>exact(extended),15000);await waitRenderedText(cdp,'ECHO:'+quickbarNonce)
 return {targetMatches:true,cancelledWithoutSending:true,confirmedSendExactlyOnce:true,renderedEcho:true,unarmedZmodemSshZeroTX:true,nativeCancel:cancelled,nativeSend:sent,extendedEvents:extended}
}


async function verifyActualRecording(cdp,info){
 const expected=Buffer.concat([Buffer.from('SYNTHETIC-SSH-READY\r\n'),Buffer.from('ECHO:'+nonce+'\r\n'),Buffer.from('WD_RX_RAW_PROOF:\x00\xff\x1b[31mEND\x1b[0m\r\n','latin1'),Buffer.from('2a2a184230303030303030303030303030300d0a11','hex'),Buffer.from('C'),Buffer.from('2a2a184230303030303030303030303030300d0a11','hex'),Buffer.from('WD_ZMODEM_UNARMED_END\r\n'),Buffer.from('ECHO:'+quickbarNonce+'\r\n')])
 // RC9 has an inline recording panel, not the old SSH Log dropdown.
 // Trusted pointer events target the actual toolbar button only after a
 // hit-test (no adjacent Ports/SFTP control, no test-only Angular calls).
 const logClick=async open=>{
  const point=()=>cdp.eval(`(()=>{const all=[...document.querySelectorAll('ssh-tab terminal-toolbar button')].filter(x=>x.getClientRects().length&&x.textContent.trim()==='Logs (recording)'&&!x.disabled);if(all.length!==1)return false;const b=all[0],r=b.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return h&&b.contains(h)?{x,y}:false})()`)
  const hover=await poll(point,15000)
  await cdp.call('Input.dispatchMouseEvent',{...hover,type:'mouseMoved',button:'none'})
  const p=await poll(point,15000)
  await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  await poll(()=>cdp.eval(`(()=>{const p=document.querySelector('ssh-tab .ssh-recording-panel');return !!(p&&p.getClientRects().length)===${open}})()`),15000)
 }
 await logClick(true)
 const menu=await poll(()=>cdp.eval(`(()=>{const panel=document.querySelector('ssh-tab .ssh-recording-panel');if(!panel?.getClientRects().length)return false;const buttons=[...panel.querySelectorAll('button')].filter(x=>x.getClientRects().length),b=buttons.find(x=>x.textContent.trim()==='Open current text log'),stop=buttons.find(x=>x.textContent.trim()==='Stop recording and flush');const state=[...panel.querySelectorAll('[role=status]')].find(x=>x.textContent.trim()==='Recording RX');const written=panel.innerText.includes('Raw written ${expected.length} bytes; pending raw 0 bytes');return b&&!b.disabled&&stop&&!stop.disabled&&state&&written?{currentButtonEnabled:true,stopEnabled:true,state:state.textContent.trim(),rawProgressVerified:true}:false})()`),15000)
 const filesBefore=(await readdir(recordingDir)).filter(x=>x.endsWith('.raw')||x.endsWith('.log'))
 assert.equal(filesBefore.filter(x=>x.endsWith('.raw')).length,1);assert.equal(filesBefore.filter(x=>x.endsWith('.log')).length,1)
 const current=filesBefore.find(x=>x.endsWith('.log'));assert.ok(current.includes('127.0.0.1')&&current.includes(String(info.port)),'writer path lacks live endpoint')
 const rawBefore=filesBefore.find(x=>x.endsWith('.raw'))
 const pathsVisible=await cdp.eval(`(()=>{const p=document.querySelector('ssh-tab .ssh-recording-panel');return !!p?.innerText.includes(${JSON.stringify(join(recordingDir,rawBefore))})&&!!p?.innerText.includes(${JSON.stringify(join(recordingDir,current))})})()`)
 assert.ok(pathsVisible,'Actual RAW and text paths not visible in the SSH recording panel')
 // The exact writer path and enabled real Open-current button are verified.
 // The hosted runner has no stable external viewer association. Prior run
 // actually launched Notepad but it held the temporary file on cleanup.
 // Do not spawn an uncontrolled viewer; retain unverified association boundary.
 const opened=false
 const logErrors=await cdp.eval(`(()=>[...document.querySelectorAll('[role=alert]')].filter(x=>x.getClientRects().length&&/log|recording/i.test(x.textContent)).map(x=>x.textContent.trim()))()`);assert.deepEqual(logErrors,[])
 await logClick(false)
 // Close the actual active SSH tab while recording. This must drain the writer
 // through the shared close-preparation path, with no separate stop workaround.
 await poll(()=>cdp.eval(`(()=>{const a=[...document.querySelectorAll('tab-header.active .buttons button')].find(x=>x.textContent.trim()==='×');if(!a)return false;a.click();return true})()`),15000)
 await poll(()=>cdp.eval(`!document.querySelector('ssh-tab')`),15000)
 const files=(await readdir(recordingDir)).filter(x=>x.endsWith('.raw')||x.endsWith('.log')).sort()
 // With the WindDeck process still alive but the actual SSH tab closed,
 // FileShare.None proves the recorder released both handles. Read-only opens.
 assert.equal(files.length,2)
 const paths=files.map(n=>join(recordingDir,n).replaceAll("'","''"))
 const {stdout:exclusive}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',`$ErrorActionPreference='Stop'; $paths=@('${paths.join("','")}'); foreach($p in $paths){$f=[IO.File]::Open($p,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);$f.Dispose()}; 'RAW_TEXT_EXCLUSIVE_READ_PASS'`],{windowsHide:true,timeout:15000})
 assert.ok(exclusive.includes('RAW_TEXT_EXCLUSIVE_READ_PASS'),'Writer still held file after real SSH tab close')
 const raw=Buffer.concat(await Promise.all(files.filter(x=>x.endsWith('.raw')).map(x=>readFile(join(recordingDir,x)))))
 const text=Buffer.concat(await Promise.all(files.filter(x=>x.endsWith('.log')).map(x=>readFile(join(recordingDir,x)))))
 assert.ok(raw.equals(expected),'RX log byte stream differs from actual peer output')
 for(const secret of [txOnly,password]){assert.ok(!raw.includes(Buffer.from(secret))&&!text.includes(Buffer.from(secret)),'Sensitive or TX-only payload was recorded')}
 assert.ok(text.includes(Buffer.from('SYNTHETIC-SSH-READY'))&&text.includes(Buffer.from('ECHO:'+quickbarNonce)),'Missing recorded text sidecar content')
 return {autoStarted:true,currentButtonEnabled:menu.currentButtonEnabled,writerPathBoundToEndpoint:true,rawAndTextPathsVisible:true,rawProgressVerified:menu.rawProgressVerified,systemViewerExactPath:opened,systemViewerAssociationUnverified:!opened,actualTabCloseDrained:true,writerHandlesClosed:true,rxExact:true,rxBytes:raw.length,textBytes:text.length,txOnlyAbsent:true,passwordAbsent:true}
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
 fixture=spawn(a.python,[fileURLToPath(new URL('./ssh_fixture.py',import.meta.url)),'--state',state,'--nonce',nonce,...(a.gui?['--quickbar-nonce',quickbarNonce,'--tx-only',txOnly]:[])],{env:{...cleanEnv(),SMOKE_USER:user,SMOKE_PASSWORD:password},stdio:['ignore','ignore','pipe']})
 fixture.stderr?.on('data',b=>remember('peer',b))
 fixtureWatch=watchChild(fixture,'fixture')
 const info=await poll(async()=>{fixtureWatch.check();const r=await status();return r?.port?r:null},15000)
 await writeFile(fixturePaths.configFile,JSON.stringify(a.gui?{profiles:[],ssh:{verifyHostKeys:true,knownHosts:[],warnOnClose:false},profileDefaults:{ssh:{options:{recording:{autoStart:true,directory:recordingDir,filenamePattern:'{profile}-{port}-{date}-{session}',timestampText:true,maxFileSizeMiB:0,recordProtocolRx:true}}}},appearance:{frame:'native'},showProfileTree:true,showSessionStatusBar:true,hacks:{disableGPU:true},terminal:{frontend:'xterm',showQuickBarPanel:true,quickCommands:[{title:'WD-SMOKE-DIRECT',commands:[{title:'Send fixture',text:quickbarNonce,appendCR:false}]}]}}:fixtureConfig({...info,user,password})))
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
 if(a.gui){phase='real-gui-connect-auth';guiEvidence=await openGuiSsh(cdp,{info,user,password,portPaths:native.portPaths})}
 phase='wait-real-loopback-auth-channel-pty'
 await poll(async()=>{appWatch.check();fixtureWatch.check();const s=await status();return s&&checkEventPrefix(s.events)>=5},30000)
 if(a.gui){phase='real-rendered-ready';await waitRenderedText(cdp,'SYNTHETIC-SSH-READY')}
 phase='wait-real-xterm-focus'
 await poll(()=>cdp.eval(`(()=>{const el=document.querySelector('ssh-tab .xterm-helper-textarea');if(!el)return false;el.focus();return document.activeElement===el})()`),15000)
 // Real focused xterm input. The fixture echoes nonce bytes; never runs a shell command.
 phase='real-xterm-nonce-and-peer-echo'
 await cdp.call('Input.insertText',{text:nonce})
 const result=await poll(async()=>{appWatch.check();const s=await status();return s&&checkEventPrefix(s.events)===SSH_EVENTS.length?s:null},15000)
 if(a.gui){phase='real-rendered-peer-echo';await waitRenderedText(cdp,'ECHO:'+nonce);guiEvidence.renderedEchoVerified=true;
   phase='actual-direct-quickbar-rx';guiEvidence.quickbarDirect=await actualQuickBarAndRx(cdp,info);
   if(a.evidence){
    phase='connected-workbench-status-and-screenshot';
    assert.ok(isAbsolute(a.evidence));
    guiEvidence.connectedWorkspace=await poll(()=>cdp.eval(`(()=>{const f=document.querySelector('footer.workspace-session-status');const t=document.querySelector('ssh-tab .xterm-rows');return f&&t?.getClientRects().length&&f.innerText.includes('Connected')?{status:f.innerText,width:innerWidth,height:innerHeight}:false})()`),10000);
    await cdp.call('Page.enable');const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});const png=Buffer.from(shot.data,'base64');assert.ok(png.length>1000&&png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await writeFile(join(a.evidence,'workbench-connected-ssh.png'),png);
   }
   phase='actual-received-log-close-drain';guiEvidence.receivedLog=await verifyActualRecording(cdp,info);
   phase='actual-serial-profile-gui';guiEvidence.serialProfile=await verifySerialProfileGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence});assert.ok(guiEvidence.serialProfile.pass);
   phase='actual-xmodem-1k-gui';guiEvidence.xmodem1k=await verifyXmodem1kGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run});assert.ok(guiEvidence.xmodem1k.pass);
   phase='actual-rc22-xmodem-receive-gui';guiEvidence.xmodemReceive=await verifyXmodemReceiveGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run,python:a.python});assert.ok(guiEvidence.xmodemReceive.pass);
   phase='actual-rc23-ymodem-upload-gui';guiEvidence.ymodemUpload=await verifyYmodemUploadGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run,python:a.python});assert.ok(guiEvidence.ymodemUpload.pass);
   phase='actual-rc27-ymodem-receive-gui';guiEvidence.ymodemReceive=await verifyYmodemReceiveGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run,python:a.python});assert.ok(guiEvidence.ymodemReceive.pass);
   phase='actual-rc29-zmodem-upload-gui';guiEvidence.zmodemUpload=await verifyZmodemUploadGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run,python:a.python});assert.ok(guiEvidence.zmodemUpload.pass);
   phase='actual-rc32-zmodem-receive-gui';guiEvidence.zmodemReceive=await verifyZmodemReceiveGui(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run,python:a.python});assert.ok(guiEvidence.zmodemReceive.pass);
   phase='actual-rc34-zmodem-batch-gui';guiEvidence.zmodemBatch=await verifyRC34ZBatch(cdp,{configFile:fixturePaths.configFile,evidenceDir:a.evidence,appPid:app.pid,exe,run,python:a.python});assert.ok(guiEvidence.zmodemBatch.pass);
   guiEvidence.layoutErrors=layoutErrorCount(cdp.events);console.error('WINDDECK_GUI_EVIDENCE '+JSON.stringify(guiEvidence));phase='real-gui-layout-errors';assert.equal(guiEvidence.layoutErrors,0,'GUI renderer layout exception(s)')}
 phase='verify-old-sentinels'
 await assertRealLegacyAbsent()
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(legacy),beforeTerminus);assert.deepEqual(await snapshot(newOverride),beforeNewOverride)
 report={pass:true,identity:{name:identity.name,plugins:identity.plugins,normal:true,isolated:true},native:{kexCount:native.kexCount,serialEnumeration:true,portCount:native.portCount,physicalCOMTested:false,packageModuleIdentity:true,packagedNativeBinariesVerified:true,rendererRequireResolveType:native.rendererRequireResolveType},sshEvents:result.events,programScopedOutboundBlocked:true,loopbackSSHVerified:true,renderedEchoNotVerified:!a.gui,gui:guiEvidence,oldSentinelsUnchanged:true,externalConfigOverridesIgnored:true,realLegacyPathsAbsent:true}
  if(a.evidence)await writeFile(join(a.evidence,'package-feature-evidence.json'),JSON.stringify(report,null,2))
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

