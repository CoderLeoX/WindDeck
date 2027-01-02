import {verifyRC35LayoutAfterRestart} from './rc35-36-layout-native.mjs'
import {verifyRC28QuickBarMultilineAfterRestart} from './rc28-quickbar-multiline-native.mjs'
import {verifyRC26QuickBarRemoveAfterRestart} from './rc26-quickbar-remove-native.mjs'
import {verifyRC28WindTermImportAfterRestart} from './rc28-windterm-import-native.mjs'
import {verifyRC25QuickBarModifyAfterRestart} from './rc25-quickbar-modify-native.mjs'
import {verifyInteractionGui} from './interaction-gui.mjs'
import {seedRC25NavigatorProfiles} from './rc25-navigator-gui.mjs'
import {seedRC24LayoutProfile,verifyRC24SavedLayoutAfterRestart} from './rc24-saved-layout-gui.mjs'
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
const {values:a}=parseArgs({options:{gui:{type:'boolean',default:false},'host-focus-only':{type:'boolean',default:false},evidence:{type:'string'},exe:{type:'string'},'expected-name':{type:'string'},'config-env':{type:'string'},'runtime-config-env':{type:'string',default:'TABBY_CONFIG_DIRECTORY'},python:{type:'string',default:'python'},'expected-userdata-leaf':{type:'string',default:'data-winddeck'}}})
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
const legacy=join(root,'terminus'),state=join(root,'fixture-state.json'),control=join(root,'peer-control'),recordingDir=join(root,'received-logs')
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
const restartDiagnostic={started:null,phaseTransitions:[],dockSamples:[],snapshot:null,config:null}
let restartProcess=false
function restartPhase(name){phase=name;restartDiagnostic.phaseTransitions.push({name,at:new Date().toISOString(),elapsedMs:Date.now()-restartDiagnostic.started})}
function boundedObservation(p){return Promise.race([p,delay(2000).then(()=>null)]).catch(()=>null)}
async function recordRestartFailure(err){
 if(!a.evidence||restartDiagnostic.started===null)return
 restartDiagnostic.failure={phase,at:new Date().toISOString(),elapsedMs:Date.now()-restartDiagnostic.started,errorType:err?.name??'Error',errorCode:typeof err?.code==='string'&&/^[A-Z0-9_]{1,40}$/.test(err.code)?err.code:null,bootstrapSeen:normal,processExited:appWatch?.done??null,exitCode:app?.exitCode??null}
 if(guiEvidence?.checks)restartDiagnostic.checks=Object.fromEntries(Object.entries(guiEvidence.checks).map(([k,v])=>[k,v===true]))
 try{const raw=await readFile(fixturePaths.configFile);restartDiagnostic.config={bytes:raw.length,sha256:createHash('sha256').update(raw).digest('hex')}}catch{}
 if(restartProcess&&cdp){
   restartDiagnostic.snapshot=await boundedObservation(cdp.eval(`(()=>{const t=document.querySelector('profile-tree'),m=document.querySelector('.window>.content.main'),g=t?.querySelector('.grabber'),rect=e=>e?{left:e.getBoundingClientRect().left,width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height}:null;return {innerWidth,innerHeight,outerWidth,outerHeight,documentWidth:document.documentElement.scrollWidth,treeRect:rect(t),mainRect:rect(m),grabberRect:rect(g),treeRight:t?.classList.contains('workspace-dock-right')??false,treeVisible:!!t?.getClientRects().length,storedRight:localStorage.profileTreeDockSide==='right',storedWidth:Number(localStorage.profileTreeWidth??300),sessionTabs:document.querySelectorAll('ssh-tab,serial-tab').length,focus:document.querySelector('.workspace-focus-toggle')?.getAttribute('aria-pressed'),quickBarCommands:document.querySelectorAll('.workspace-quickbar-panel button.quickbar-command').length,quickBarDisabled:document.querySelectorAll('.workspace-quickbar-panel button.quickbar-command:disabled').length,hasPasswordInput:!!document.querySelector('input[type=password]'),hasDialog:!!document.querySelector('ngb-modal-window,[role=dialog]'),recoveryCount:(()=>{try{return JSON.parse(localStorage.tabsRecovery??'[]').length}catch{return null}})()}})()`))
   if(restartDiagnostic.snapshot?.sessionTabs===0&&!restartDiagnostic.snapshot.hasPasswordInput&&!restartDiagnostic.snapshot.hasDialog){
     const png=await boundedObservation(cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true}))
     if(png?.data){const b=Buffer.from(png.data,'base64');if(b.length>1000&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))await writeFile(join(a.evidence,'restart-failure.png'),b)}
   }
 }
 await writeFile(join(a.evidence,'restart-diagnostic.json'),JSON.stringify(restartDiagnostic,null,2))
 if(guiEvidence)await writeFile(join(a.evidence,'interaction-gui.json'),JSON.stringify(guiEvidence,null,2))
}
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
 fixture=spawn(a.python,[fileURLToPath(new URL('./interaction-peer.py',import.meta.url)),'--state',state,'--control',control,'--nonce',nonce],{env:{...cleanEnv(),SMOKE_USER:user,SMOKE_PASSWORD:password},stdio:['ignore','ignore','pipe']})
 fixture.stderr?.on('data',b=>remember('peer',b))
 fixtureWatch=watchChild(fixture,'fixture')
 const info=await poll(async()=>{fixtureWatch.check();const r=await status();return r?.ports?.A?r:null},15000)
 const profiles=['A','B'].map(s=>({id:'ssh:custom:wd-rc8-'+s,name:'WD-RC8-SAME',group:'wd-rc8-'+s,type:'ssh',disableDynamicTitle:true,options:{host:'127.0.0.1',port:info.ports[s],user,auth:'password',password,x11:false,agentForward:false,privateKeys:[],scripts:[],reuseSession:false,recording:{autoStart:true,directory:recordingDir,filenamePattern:'{profile}-{port}-{date}-{session}',timestampText:true,maxFileSizeMiB:1,recordProtocolRx:true}}}))
 const groups=['A','B'].map(s=>({id:'wd-rc8-'+s,name:'WD-RC8-GROUP-'+s}));seedRC24LayoutProfile(profiles,groups);seedRC25NavigatorProfiles(profiles,groups)
 await writeFile(fixturePaths.configFile,JSON.stringify({version:8,profiles,groups,ssh:{verifyHostKeys:true,knownHosts:['A','B'].map(s=>({host:'127.0.0.1',port:info.ports[s],type:info.keyType,digest:info.digest})),warnOnClose:false},appearance:{frame:'native'},showProfileTree:true,showSessionStatusBar:true,hacks:{disableGPU:true},terminal:{frontend:'xterm',showQuickBarPanel:true,quickCommands:[{title:'Escape fixture',commands:[{title:'Control',text:'QUICKBAR_SMOKE_ESCAPE_'+nonce+'\\x03',escaped:true},{title:'Literal',text:'QUICKBAR_SMOKE_ESCAPE_'+nonce+'\\x03'}]},{title:'Alias fixture',commands:[{title:'Ctrl+C alias',text:'QUICKBAR_SMOKE_ESCAPE_'+nonce+'\\c-c',escaped:true}]}],warnOnMultilinePaste:true,bracketedPaste:true,rightClick:'clipboard',trimWhitespaceOnPaste:true,replaceNewlinesWithSpacesOnPaste:false}}))
 // Both external config envs are traps: actual portable userData must win.
 const env={...cleanEnv(),...fixturePaths.traps,ELECTRON_ENABLE_LOGGING:'1',ELECTRON_LOG_FILE:join(portable,'connection-chromium.log')}
 phase='verify-scoped-firewall'
 artifactPrograms=await discoverPrograms(exe)
 assert.deepEqual(await artifactProcesses(artifactPrograms),[],'Selected test artifact already running')
 artifactExclusive=true
 await installOutboundGate(artifactPrograms,firewallRules)
 const debug=await reservePort()
 phase='launch-packaged-gui'
 app=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debug],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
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
 phase='actual-rc8-interaction-gui'
 guiEvidence=await verifyInteractionGui(cdp,{status,control,app,exe,env,run,nonce,evidenceDir:a.evidence,recordingDir,password,configFile:fixturePaths.configFile,hostFocusOnly:a['host-focus-only']})
 assert.ok(guiEvidence.pass);guiEvidence.layoutErrors=layoutErrorCount(cdp.events);assert.equal(guiEvidence.layoutErrors,0)
 if(a['host-focus-only']){assert.equal(guiEvidence.hostFocusOnly,true)}else{
 restartDiagnostic.started=Date.now();restartPhase('rc14-restart-preconditions')
 assert.equal(guiEvidence.dockRestartPrepared?.right,true)
 assert.equal(guiEvidence.dockRestartPrepared?.originalPeersClosed,true)
 const previousPid=app.pid,expectedDockWidth=guiEvidence.dockRestartPrepared.storedWidth
 // The GUI gate finished every old live assertion and closed only its own
 // synthetic sessions. Process restart is deliberately after that, not a
 // relaunch while a live terminal is being used. Reuse exact portable path.
 restartPhase('rc14-restart-graceful-quit')
 await cdp.eval(`(()=>{setTimeout(()=>require('@electron/remote').app.quit(),100);return true})()`)
 await poll(()=>appWatch.done,15000);assert.equal(app.exitCode,0,'first exact package graceful exit failed')
 cdp.close();cdp=null
 restartPhase('rc14-restart-owned-process-drain')
 await poll(async()=>!(await artifactProcesses(artifactPrograms)).length,10000)
 restartPhase('rc14-restart-spawn')
 const restartDebug=await reservePort();normal=false
 app=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+restartDebug],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
 appWatch=watchChild(app,'dock-restarted-package');restartProcess=true;assert.notEqual(app.pid,previousPid,'expected newly started process')
 for(const [name,stream] of [['stdout',app.stdout],['stderr',app.stderr]]){let tail='';stream.on('data',b=>{remember(name,b);tail=(tail+b.toString()).slice(-1024);if(tail.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))normal=true})}
 restartPhase('rc14-restart-owned-cdp-page')
 const restartedPage=await poll(async()=>{appWatch.check();if(!await checkListener(restartDebug,app.pid,exe))return null;try{const r=await fetch('http://127.0.0.1:'+restartDebug+'/json/list',{signal:AbortSignal.timeout(1000)});return(await r.json()).find(x=>x.type==='page'&&x.url.startsWith('file:')&&x.webSocketDebuggerUrl)}catch{return null}},30000)
 restartPhase('rc14-restart-validate-cdp-page')
 validatePage(restartedPage.url,dirname(exe));await checkListener(restartDebug,app.pid,exe)
 const restartWS=new URL(restartedPage.webSocketDebuggerUrl);assert.equal(restartWS.hostname,'127.0.0.1');assert.equal(Number(restartWS.port),restartDebug)
 cdp=new CDP(restartWS.toString());await cdp.call('Runtime.enable')
 restartPhase('rc14-restart-renderer-identity')
 const restartIdentity=await poll(async()=>{appWatch.check();try{return await cdp.eval(`(()=>{if(!window.pluginModules||!document.querySelector('app-root'))return null;const a=require('@electron/remote').app;return {safeMode:!!window.safeModeReason,name:a.getName(),exe:a.getPath('exe'),userData:a.getPath('userData'),sessionData:a.getPath('sessionData')}})()`)}catch{return null}},45000)
 restartPhase('rc14-restart-identity-assertions')
 assert.equal(restartIdentity.safeMode,false);assert.equal(restartIdentity.name,identity.name);assert.ok(samePath(restartIdentity.exe,exe)&&samePath(restartIdentity.userData,portable)&&inside(portable,restartIdentity.sessionData))
 restartPhase('rc14-restart-normal-bootstrap')
 await poll(()=>{appWatch.check();return normal||cdp.events.some(x=>x.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))},15000)
 restartPhase('rc14-restart-content-size')
 await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setContentSize(1280,660);return true})()`)
 restartPhase('rc35-actual-floating-restored')
 const floatingWait=(label,fn)=>poll(fn,20000,100).catch(e=>{throw Error(label+': '+e.message)})
 const floatingShot=async name=>{if(a.evidence){await cdp.call('Page.enable');const png=Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');assert.ok(png.length>1000&&png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await writeFile(join(a.evidence,name),png)}}
 guiEvidence.rc35FloatingRestart=await verifyRC35LayoutAfterRestart(cdp,{wait:floatingWait,configFile:fixturePaths.configFile,evidence:guiEvidence.rc35FloatingRestartPrepared,shot:floatingShot})
 guiEvidence.checks.rc35NativeFloatingRestoresActualProcessAndOldDock=true
 restartPhase('rc14-restart-dock-geometry')
 const restartedDock=await poll(async()=>{appWatch.check();const sample=await cdp.eval(`(()=>{const t=document.querySelector('profile-tree'),m=document.querySelector('.window>.content.main'),g=t?.querySelector('.grabber');const witness={innerWidth,innerHeight,tree:!!t,main:!!m,grabber:!!g,visible:!!t?.getClientRects().length,treeRight:t?.classList.contains('workspace-dock-right')??false,treeRect:t?{left:t.getBoundingClientRect().left,width:t.getBoundingClientRect().width}:null,mainLeft:m?.getBoundingClientRect().left??null,grabberLeft:g?.getBoundingClientRect().left??null};if(!t||!m||!g||!t.getClientRects().length||innerWidth!==1280)return {witness,result:null};const tr=t.getBoundingClientRect(),mr=m.getBoundingClientRect(),gr=g.getBoundingClientRect();if(!t.classList.contains('workspace-dock-right')||mr.left>=tr.left||gr.left>tr.left+2)return {witness,result:null};return {witness,result:{storedSide:localStorage.profileTreeDockSide,storedWidth:Number(localStorage.profileTreeWidth??300),sidebarWidth:tr.width,contentWidth:mr.width,sessionTabs:document.querySelectorAll('ssh-tab,serial-tab').length,focus:document.querySelector('.workspace-focus-toggle')?.getAttribute('aria-pressed'),documentWidth:document.documentElement.scrollWidth,innerWidth}}})()`);restartDiagnostic.dockSamples.push({at:new Date().toISOString(),...sample.witness});if(restartDiagnostic.dockSamples.length>10)restartDiagnostic.dockSamples.shift();return sample.result},20000)
 restartPhase('rc14-restart-dock-assertions')
 assert.equal(restartedDock.storedSide,'right');assert.equal(restartedDock.storedWidth,expectedDockWidth);assert.ok(Math.abs(restartedDock.sidebarWidth-expectedDockWidth)<=2)
 assert.equal(restartedDock.sessionTabs,0,'isolated restart unexpectedly reopened a session');assert.equal(restartedDock.focus,'false');assert.ok(restartedDock.documentWidth<=restartedDock.innerWidth+1)
 restartPhase('rc14-restart-no-session-recovery')
 await delay(500)
 assert.equal(await cdp.eval('document.querySelectorAll("ssh-tab,serial-tab").length'),0)
 assert.equal(await cdp.eval(`JSON.parse(localStorage.tabsRecovery??'[]').length`),0,'isolated restart recovery state must stay empty')
 // RC23 import phase is required, not an optional extra. Full-process restart
 // must display the saved portable group and the original fixture controls.
 assert.equal(guiEvidence.checks.rc23QuickBarDataOnlyExportDuplicateInvalidCancelNoWriteOrTX,true)
 assert.equal(guiEvidence.checks.rc23QuickBarImportedCommandNativeCancelAndExactSelectedTX,true)
 const quickBarGroup=guiEvidence.rc23QuickBarTransfer
 assert.equal(quickBarGroup?.kind,'winddeck.quickbar.group');assert.equal(quickBarGroup?.version,1)
 restartPhase('rc23-restart-quickbar-restore')
 const restoredQuickBar=await poll(()=>cdp.eval(`(()=>{const buttons=[...document.querySelectorAll('.workspace-quickbar-panel button.quickbar-command')];const imported=buttons.find(e=>e.getAttribute('aria-label')===${JSON.stringify(quickBarGroup.importedName+': '+quickBarGroup.importedTitle)}),original=buttons.find(e=>e.getAttribute('aria-label')==='Escape fixture: Control');return imported&&original&&imported.disabled&&original.disabled?{imported:imported.getAttribute('aria-label'),original:original.getAttribute('aria-label'),noActiveTarget:true}:null})()`),20000)
 restartPhase('rc23-restart-quickbar-config')
 const restoredQuickBarConfig=await readFile(fixturePaths.configFile,'utf8')
 assert.ok(restoredQuickBarConfig.includes(quickBarGroup.importedName)&&restoredQuickBarConfig.includes(quickBarGroup.importedTitle))
 guiEvidence.rc23QuickBarTransfer.restart={...restoredQuickBar,actualNewProcess:true,isolatedPortableConfig:true}
 guiEvidence.checks.rc23QuickBarPersistenceActualProcessRestartWithoutSession=true

 restartPhase('rc24-restart-picker-binding')
 assert.equal(guiEvidence.checks.rc24NativeIntelligentCtrlCClipboardHeldAndExactPeerScope,true)
 assert.equal(guiEvidence.checks.rc24NativeQuickBarOptInPickerReleaseAndTargetConfirmation,true)
 assert.match(restoredQuickBarConfig,/quickbar-picker:[\s\S]{0,80}F6/,'RC24 F6 binding lost across actual restart')
 guiEvidence.rc24QuickBarPicker.restartBindingPersisted=true
 guiEvidence.checks.rc24NativeQuickBarPickerBindingPersistsActualRestart=true

 restartPhase('rc24-restart-saved-layout')
 guiEvidence.rc24SavedLayout.restart=await verifyRC24SavedLayoutAfterRestart(cdp,{configFile:fixturePaths.configFile,password,evidence:guiEvidence.rc24SavedLayout,poll})
 guiEvidence.checks.rc24LayoutPersistenceActualProcessRestartWithoutSession=true

 assert.equal(guiEvidence.checks.rc25NativeQuickBarModifyExactDraftAndHeldInputNoTX,true)
 assert.equal(guiEvidence.checks.rc25NativeQuickBarModifiedCommandDefaultCancelAndExactTarget,true)
 restartPhase('rc25-restart-quickbar-modify')
 guiEvidence.rc25QuickBarModify.restart=await verifyRC25QuickBarModifyAfterRestart(cdp,{poll,configFile:fixturePaths.configFile,evidence:guiEvidence.rc25QuickBarModify})
 guiEvidence.checks.rc25NativeQuickBarModifyPersistsActualRestartWithoutSession=true

 assert.equal(guiEvidence.checks.rc26NativeQuickBarRemoveDraftHeldAndSaveZeroTX,true)
 assert.equal(guiEvidence.checks.rc26NativeQuickBarSurvivorExplicitTargetExact,true)
 restartPhase('rc26-restart-quickbar-remove')
 guiEvidence.rc26QuickBarRemove.restart=await verifyRC26QuickBarRemoveAfterRestart(cdp,{poll,configFile:fixturePaths.configFile,evidence:guiEvidence.rc26QuickBarRemove})
 restartPhase('rc28-restart-windterm-import')
 guiEvidence.rc28WindTermImport.restart=await verifyRC28WindTermImportAfterRestart(cdp,{poll,configFile:fixturePaths.configFile,evidence:guiEvidence.rc28WindTermImport})
 guiEvidence.checks.rc28WindTermImportActualRestartExact=true
 guiEvidence.checks.rc26NativeQuickBarRemovalPersistsActualRestartWithoutSession=true

 assert.equal(guiEvidence.checks.rc28NativeQuickBarMultilineDraftPreviewHeldNoTX,true)
 assert.equal(guiEvidence.checks.rc28NativeQuickBarMultilineExactTarget,true)
 restartPhase('rc28-restart-quickbar-multiline')
 guiEvidence.rc28QuickBarMultiline.restart=await verifyRC28QuickBarMultilineAfterRestart(cdp,{poll,configFile:fixturePaths.configFile,evidence:guiEvidence.rc28QuickBarMultiline})
 guiEvidence.checks.rc28NativeQuickBarMultilinePersistsActualRestartWithoutSession=true

 restartPhase('rc14-restart-final-layout')
 const secondLayoutErrors=layoutErrorCount(cdp.events);assert.equal(secondLayoutErrors,0)
 guiEvidence.dockRestart={...restartedDock,exactPortableIdentity:true,newProcess:true,firstGracefulExit:true,restartLayoutErrors:secondLayoutErrors}
 guiEvidence.checks.dockRightAndWidthPersistActualProcessRestart=true
 if(a.evidence){await cdp.call('Page.enable');const png=Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');assert.ok(png.length>1000&&png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await writeFile(join(a.evidence,'rc14-dock-actual-restart.png'),png);await writeFile(join(a.evidence,'interaction-gui.json'),JSON.stringify(guiEvidence,null,2))}
 if(a.evidence){restartDiagnostic.completed=true;await writeFile(join(a.evidence,'restart-diagnostic.json'),JSON.stringify(restartDiagnostic,null,2))}
 }
 phase='verify-old-sentinels'
 await assertRealLegacyAbsent()
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(legacy),beforeTerminus);assert.deepEqual(await snapshot(newOverride),beforeNewOverride)
 report={pass:true,identity:{name:identity.name,plugins:identity.plugins,normal:true,isolated:true},native:{kexCount:native.kexCount,serialEnumeration:true,portCount:native.portCount,physicalCOMTested:false,packageModuleIdentity:true,packagedNativeBinariesVerified:true,rendererRequireResolveType:native.rendererRequireResolveType},programScopedOutboundBlocked:true,loopbackSSHVerified:true,renderedEchoNotVerified:false,gui:guiEvidence,oldSentinelsUnchanged:true,externalConfigOverridesIgnored:true,realLegacyPathsAbsent:true}
  if(a.evidence)await writeFile(join(a.evidence,'interaction-package-evidence.json'),JSON.stringify(report,null,2))
 }catch(err){
 try{await recordRestartFailure(err)}catch{console.error('RESTART_DIAGNOSTIC unable to persist bounded observations')}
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
