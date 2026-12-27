/* Windows GitHub Runner prototype. Use only a disposable runner and newly unpacked/test-installed EXE. */
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {mkdir,mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {resolve,join,dirname} from 'node:path'
import {createServer} from 'node:net'
import {fileURLToPath} from 'node:url'
import {parseArgs} from 'node:util'
import {poll,delay,fixtureConfig,snapshot,CDP,samePath,inside,SSH_EVENTS,checkEventPrefix,validatePage,watchChild,stopOwned,portableFixturePaths} from './smoke-lib.mjs'
import {discoverPrograms,installOutboundGate,removeOutboundGate,checkListener,artifactProcesses} from './win-isolation.mjs'
const {values:a}=parseArgs({options:{exe:{type:'string'},'expected-name':{type:'string'},'config-env':{type:'string'},'runtime-config-env':{type:'string',default:'TABBY_CONFIG_DIRECTORY'},python:{type:'string',default:'python'},'expected-userdata-leaf':{type:'string',default:'data-winddeck'}}})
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
const legacy=join(root,'terminus'),state=join(root,'fixture-state.json')
const user='synthetic-'+randomBytes(6).toString('hex'),password=randomBytes(20).toString('hex'),nonce='SMOKE_'+randomBytes(8).toString('hex')
let fixture,app,cdp,fixtureWatch,appWatch
const firewallRules=[]
let artifactPrograms=[],artifactExclusive=false,artifactStopped=false,report
const status=async()=>{try{return JSON.parse(await readFile(state,'utf8'))}catch{return null}}
async function reservePort(){const s=createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r)});const p=s.address().port;await new Promise(r=>s.close(r));return p}
function cleanEnv(){const e={...process.env};for(const k of Object.keys(e))if(/^(TABBY_|TERMINUS_|ELECTRON_|NODE_PATH$|NODE_OPTIONS$)/i.test(k))delete e[k];return e}
try{
 await mkdir(portable);markerCreated=true // fails rather than touching any pre-existing data
 for(const d of [roaming,local,home,newOverride,old,legacy,join(old,'plugins')])await mkdir(d,{recursive:true})
 await writeFile(join(old,'config.yaml'),'synthetic-old-tabby-sentinel\n');await writeFile(join(old,'plugins','sentinel.txt'),'synthetic old plugin')
 await writeFile(join(legacy,'config.yaml'),'synthetic-adjacent-terminus-sentinel\n')
 await writeFile(join(newOverride,'config.yaml'),'synthetic-new-env-override-sentinel\n')
 const beforeOld=await snapshot(old),beforeTerminus=await snapshot(legacy),beforeNewOverride=await snapshot(newOverride)
 fixture=spawn(a.python,[fileURLToPath(new URL('./ssh_fixture.py',import.meta.url)),'--state',state,'--nonce',nonce],{env:{...cleanEnv(),SMOKE_USER:user,SMOKE_PASSWORD:password},stdio:['ignore','ignore','ignore']})
 fixtureWatch=watchChild(fixture,'fixture')
 const info=await poll(async()=>{fixtureWatch.check();const r=await status();return r?.port?r:null},15000)
 await writeFile(fixturePaths.configFile,JSON.stringify(fixtureConfig({...info,user,password})))
 // Both external config envs are traps: actual portable userData must win.
 const env={...cleanEnv(),APPDATA:roaming,LOCALAPPDATA:local,HOME:home,USERPROFILE:home,...fixturePaths.traps,ELECTRON_ENABLE_LOGGING:'1'}
 artifactPrograms=await discoverPrograms(exe)
 assert.deepEqual(await artifactProcesses(artifactPrograms),[],'Selected test artifact already running')
 artifactExclusive=true
 await installOutboundGate(artifactPrograms,firewallRules)
 const debug=await reservePort()
 app=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debug,'profile','Synthetic package smoke'],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
 appWatch=watchChild(app,'package')
 // Do not store full application logs: may contain synthetic password in bootstrap config.
 let normal=false;for(const stream of [app.stdout,app.stderr]){let tail='';stream.on('data',b=>{tail=(tail+b.toString()).slice(-1024);if(tail.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))normal=true})}
 const page=await poll(async()=>{appWatch.check();fixtureWatch.check();if(!await checkListener(debug,app.pid,exe))return null;try{const r=await fetch('http://127.0.0.1:'+debug+'/json/list',{signal:AbortSignal.timeout(1000)});return(await r.json()).find(x=>x.type==='page'&&x.url.startsWith('file:')&&x.webSocketDebuggerUrl)}catch{return null}},30000)
 validatePage(page.url,dirname(exe))
 await checkListener(debug,app.pid,exe)
 const ws=new URL(page.webSocketDebuggerUrl);assert.equal(ws.hostname,'127.0.0.1');assert.equal(Number(ws.port),debug)
 cdp=new CDP(ws.toString());await cdp.call('Runtime.enable')
 const identity=await poll(async()=>{appWatch.check();fixtureWatch.check();try{return await cdp.eval(`(()=>{if(!window.pluginModules||!document.querySelector('app-root'))return null;const a=require('@electron/remote').app;return {plugins:window.pluginModules.map(x=>x.pluginName),safeMode:!!window.safeModeReason,name:a.getName(),exe:a.getPath('exe'),userData:a.getPath('userData'),sessionData:a.getPath('sessionData'),resources:process.resourcesPath,configEnv:process.env[${JSON.stringify(a['runtime-config-env'])}],productConfigEnv:process.env[${JSON.stringify(a['config-env'])}]}})()`)}catch{return null}},45000)
 assert.equal(identity.safeMode,false);assert.equal(identity.name,a['expected-name']);assert.ok(samePath(identity.exe,exe));assert.ok(samePath(portable,identity.userData)&&inside(portable,identity.sessionData))
 assert.equal(identity.userData.split(/[\\/]/).at(-1).toLowerCase(),a['expected-userdata-leaf'].toLowerCase())
 assert.ok(samePath(identity.configEnv,portable)&&samePath(identity.productConfigEnv,portable));for(const p of ['ssh','serial'])assert.ok(identity.plugins.includes(p),'Missing actual plugin: '+p)
 await poll(()=>{appWatch.check();fixtureWatch.check();return normal||cdp.events.some(x=>x.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))},15000)
 const native=await cdp.eval(`(async()=>{const r=require('russh'),b=require('@serialport/bindings-cpp');const ports=await b.autoDetect().list();return {sshPath:require.resolve('russh'),serialPath:require.resolve('@serialport/bindings-cpp'),kexCount:r.getSupportedKexAlgorithms().length,portCount:ports.length,portsArePaths:ports.every(p=>typeof p.path==='string')}})()`)
 assert.ok(inside(identity.resources,native.sshPath)&&inside(identity.resources,native.serialPath));assert.ok(native.kexCount>0);assert.ok(native.portsArePaths&&Number.isInteger(native.portCount))
 await poll(async()=>{appWatch.check();fixtureWatch.check();const s=await status();return s&&checkEventPrefix(s.events)>=5},30000)
 await poll(()=>cdp.eval(`(()=>{const el=document.querySelector('ssh-tab .xterm-helper-textarea');if(!el)return false;el.focus();return document.activeElement===el})()`),15000)
 // Real focused xterm input. The fixture echoes nonce bytes; never runs a shell command.
 await cdp.call('Input.insertText',{text:nonce})
 const result=await poll(async()=>{appWatch.check();const s=await status();return s&&checkEventPrefix(s.events)===SSH_EVENTS.length?s:null},15000)
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(legacy),beforeTerminus);assert.deepEqual(await snapshot(newOverride),beforeNewOverride)
 report={pass:true,identity:{name:identity.name,plugins:identity.plugins,normal:true,isolated:true},native:{kexCount:native.kexCount,serialEnumeration:true,portCount:native.portCount,physicalCOMTested:false},sshEvents:result.events,programScopedOutboundBlocked:true,loopbackSSHVerified:true,renderedEchoNotVerified:true,oldSentinelsUnchanged:true,externalConfigOverridesIgnored:true}
 }finally{
 const errors=[]
 const cleanup=async fn=>{try{await fn()}catch(e){errors.push(e)}}
 await cleanup(async()=>cdp?.close())
 await cleanup(()=>stopOwned(app,appWatch))
 if(artifactExclusive)await cleanup(async()=>{await artifactProcesses(artifactPrograms,true);await poll(async()=>!(await artifactProcesses(artifactPrograms)).length,5000);artifactStopped=true})
 await cleanup(()=>stopOwned(fixture,fixtureWatch))
 // Never remove isolation or files while owned application remains live.
 if(!artifactExclusive||artifactStopped){
  await cleanup(()=>removeOutboundGate(firewallRules))
  if(markerCreated)await cleanup(()=>rm(portable,{recursive:true,force:true,maxRetries:8,retryDelay:500}))
 }
 if(!fixtureWatch||fixtureWatch.done)await cleanup(()=>rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:500}))
 if(errors.length)throw Error('Smoke cleanup failed; discard disposable runner')
}

console.log(JSON.stringify(report))
