import {verifyPasteGui} from './paste-gui.mjs'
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
 fixture=spawn(a.python,[fileURLToPath(new URL('./paste-peer.py',import.meta.url)),'--state',state,'--control',control,'--nonce',nonce],{env:{...cleanEnv(),SMOKE_USER:user,SMOKE_PASSWORD:password},stdio:['ignore','ignore','pipe']})
 fixture.stderr?.on('data',b=>remember('peer',b))
 fixtureWatch=watchChild(fixture,'fixture')
 const info=await poll(async()=>{fixtureWatch.check();const r=await status();return r?.ports?.A?r:null},15000)
 await writeFile(fixturePaths.configFile,JSON.stringify({profiles:[],ssh:{verifyHostKeys:true,knownHosts:[],warnOnClose:false},appearance:{frame:'native'},showProfileTree:true,showSessionStatusBar:true,hacks:{disableGPU:true},terminal:{frontend:'xterm',warnOnMultilinePaste:true,bracketedPaste:true,rightClick:'clipboard',trimWhitespaceOnPaste:true,replaceNewlinesWithSpacesOnPaste:false}}))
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
 phase='actual-paste-gui-and-cli'
 // Read-only diagnostic for the disposable fixture. Main-owned callback, no
 // product behavior changes, no remote callback serializing Electron Event.
 let mainListener=false
 try{
 const install=`const a=process.mainModule.require('electron').app,k='__wdMainSyntheticArgv',nonce=${JSON.stringify(nonce)};const rows=[];const listener=(_event,argv)=>{const values=Array.from(argv,String);if(values.some(x=>x.includes(nonce)))rows.push(values)};a.prependListener('second-instance',listener);globalThis[k]={rows,dispose:()=>a.removeListener('second-instance',listener)};return true`
 mainListener=await cdp.eval(`require('@electron/remote').getGlobal('Function')(${JSON.stringify(install)})()`)
 }catch(e){console.error('MAIN_OWNED_LISTENER_UNAVAILABLE '+e.name)}
 try{
 guiEvidence=await verifyPasteGui(cdp,{info,user,password,portPaths:native.portPaths,status,control,app,exe,env,run,nonce,evidenceDir:a.evidence})
  }finally{
 let raw=[]
 if(mainListener)try{
 raw=await cdp.eval(`JSON.parse(require('@electron/remote').getGlobal('Function')('return JSON.stringify(globalThis.__wdMainSyntheticArgv?.rows??[])')())`)
 }catch(e){console.error('MAIN_OWNED_READ_UNAVAILABLE '+e.name)}
 if(mainListener)try{await cdp.eval(`require('@electron/remote').getGlobal('Function')('globalThis.__wdMainSyntheticArgv?.dispose();delete globalThis.__wdMainSyntheticArgv')()`)}catch{}
 if(raw.length){console.error('RC7_MAIN_ACTUAL_SYNTHETIC_SECOND_INSTANCE_ARGV '+JSON.stringify(raw));if(a.evidence)await writeFile(join(a.evidence,'paste-main-rawargv-diagnostic.json'),JSON.stringify(raw,null,2))}
 // If remote is unavailable, the actual product's own parsed event is
 // independent evidence. Only disclose synthetic marker command / switch names
 // whose value was literally "paste"; never dump other contents or credentials.
 const tail=await boundedTail(join(portable,'log.txt'))
 const rows=[]
 for(const line of tail.split(/\\r?\\n/)){
 const at=line.indexOf('CLI arguments received: ')
 if(at<0||!line.includes('WD_PASTE_CLI_CANCEL_'))continue
 console.error('RC7_ACTUAL_SYNTHETIC_PARSED_LINE '+line.slice(at,at+2500))
 console.error('RC7_ACTUAL_SWITCH_CONSUMING_PASTE '+JSON.stringify(Array.from(line.matchAll(/"([A-Za-z0-9-]+)":"paste"/g),m=>m[1])))
 try{const argv=JSON.parse(line.slice(at+'CLI arguments received: '.length)).argv
 rows.push({positionals:argv._,textMatchesSynthetic:typeof argv.text==='string'&&argv.text.includes('WD_PASTE_CLI_CANCEL_'),switchesConsumingPaste:Object.keys(argv).filter(k=>k!=='text'&&argv[k]==='paste'),switchKeys:Object.keys(argv).filter(k=>k!=='_'&&k!=='$0'&&k!=='text')})
 }catch{}
 }
 console.error('RC7_ACTUAL_PARSED_ARGV_DIAGNOSTIC '+JSON.stringify(rows))
 if(a.evidence)await writeFile(join(a.evidence,'paste-actual-parsed-diagnostic.json'),JSON.stringify(rows,null,2))
 }
 assert.ok(guiEvidence.pass);guiEvidence.layoutErrors=layoutErrorCount(cdp.events);assert.equal(guiEvidence.layoutErrors,0)
 phase='verify-old-sentinels'
 await assertRealLegacyAbsent()
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(legacy),beforeTerminus);assert.deepEqual(await snapshot(newOverride),beforeNewOverride)
 report={pass:true,identity:{name:identity.name,plugins:identity.plugins,normal:true,isolated:true},native:{kexCount:native.kexCount,serialEnumeration:true,portCount:native.portCount,physicalCOMTested:false,packageModuleIdentity:true,packagedNativeBinariesVerified:true,rendererRequireResolveType:native.rendererRequireResolveType},programScopedOutboundBlocked:true,loopbackSSHVerified:true,renderedEchoNotVerified:false,gui:guiEvidence,oldSentinelsUnchanged:true,externalConfigOverridesIgnored:true,realLegacyPathsAbsent:true}
  if(a.evidence)await writeFile(join(a.evidence,'paste-package-evidence.json'),JSON.stringify(report,null,2))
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
