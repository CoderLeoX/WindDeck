// Supplemental same-package gate, deliberately NOT the complete Workbench.
// Runs only on a disposable isolated Windows runner with a fresh unpacked EXE.
// Uses the exact product and native floating restart helper on Welcome/no peers.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {mkdir,mkdtemp,writeFile,readFile,rm,realpath,lstat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname,isAbsolute} from 'node:path'
import {parseArgs} from 'node:util'
import {createServer} from 'node:net'
import {createHash} from 'node:crypto'
import {poll,delay,snapshot,CDP,samePath,inside,validatePage,watchChild,stopOwned,portableFixturePaths} from './smoke-lib.mjs'
import {layoutErrorCount} from './gui-smoke-lib.mjs'
import {discoverPrograms,installOutboundGate,removeOutboundGate,checkListener,artifactProcesses} from './win-isolation.mjs'
import {prepareRC35LayoutRestart,verifyRC35LayoutAfterRestart} from './rc35-36-layout-native.mjs'

const {values:a}=parseArgs({options:{exe:{type:'string'},evidence:{type:'string'},'expected-name':{type:'string'},'config-env':{type:'string'},'runtime-config-env':{type:'string',default:'TABBY_CONFIG_DIRECTORY'},'expected-userdata-leaf':{type:'string',default:'data-winddeck'}}})
assert.equal(process.platform,'win32')
assert.ok(process.env.GITHUB_ACTIONS==='true'||process.env.ALLOW_DISPOSABLE_SMOKE==='yes','Require isolated runner acknowledgement')
for(const k of ['exe','expected-name','config-env','evidence'])assert.ok(a[k],k+' required')
assert.notEqual(a['config-env'],'TABBY_CONFIG_DIRECTORY')
assert.match(a['config-env'],/^[A-Z][A-Z0-9_]+$/);assert.match(a['runtime-config-env'],/^[A-Z][A-Z0-9_]+$/)
assert.equal(a['expected-userdata-leaf'],'data-winddeck')
const exe=await realpath(a.exe),root=await mkdtemp(join(tmpdir(),'winddeck-layout-restart-only-'))
const fixture=portableFixturePaths(exe,root,a['config-env'],a['expected-userdata-leaf']),{portable,old,newOverride,configFile}=fixture
const evidence={pass:false,scope:'RC35 floating and legacy right-dock restart only; NOT full Workbench',physicalDevice:false,syntheticNoSessions:true,checks:{},phases:[],clicks:[]}
const rules=[]
let app,watch,cdp,programs=[],exclusive=false,stopped=false,marker=false
const phase=name=>evidence.phases.push({name,at:new Date().toISOString()})
const sha=b=>createHash('sha256').update(b).digest('hex')
const wait=(label,fn)=>poll(fn,20000,100).catch(e=>{throw Error(label+': '+e.message)})
async function legacyAbsent(){
 const {APPDATA,LOCALAPPDATA}=process.env
 assert.ok(APPDATA&&LOCALAPPDATA&&isAbsolute(APPDATA)&&isAbsolute(LOCALAPPDATA))
 for(const dir of [join(APPDATA,'Tabby'),join(APPDATA,'terminus'),join(LOCALAPPDATA,'Tabby')]){
  try{await lstat(dir)}catch(e){if(e?.code==='ENOENT')continue;throw e}
  throw Error('Real legacy terminal directory exists; refuse isolated test')
 }
}
function cleanEnv(){const e={...process.env};for(const k of Object.keys(e))if(/^(TABBY_|TERMINUS_|ELECTRON_|NODE_PATH$|NODE_OPTIONS$)/i.test(k))delete e[k];return e}
async function reservePort(){const s=createServer();await new Promise((r,j)=>{s.once('error',j);s.listen(0,'127.0.0.1',r)});const p=s.address().port;await new Promise(r=>s.close(r));return p}
async function shot(name){await cdp.call('Page.enable');const data=Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');assert.ok(data.length>1000&&data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await writeFile(join(a.evidence,name),data)}
async function persist(){await writeFile(join(a.evidence,'rc35-layout-restart-only-evidence.json'),JSON.stringify(evidence,null,2))}
async function noSessions(){
 assert.equal(await cdp.eval('document.querySelectorAll("ssh-tab,serial-tab").length'),0)
 assert.equal(await cdp.eval(`JSON.parse(localStorage.tabsRecovery??'[]').length`),0)
}
async function launch(){
 const debug=await reservePort(),env={...cleanEnv(),...fixture.traps,ELECTRON_ENABLE_LOGGING:'1',ELECTRON_LOG_FILE:join(portable,'connection-chromium.log')}
 let normal=false
 app=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debug],{env,stdio:['ignore','pipe','pipe'],windowsHide:true})
 watch=watchChild(app,'isolated floating restart executable')
 for(const stream of [app.stdout,app.stderr]){let tail='';stream.on('data',b=>{tail=(tail+b.toString()).slice(-1024);if(tail.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))normal=true})}
 const page=await poll(async()=>{watch.check();if(!await checkListener(debug,app.pid,exe))return null;try{const r=await fetch('http://127.0.0.1:'+debug+'/json/list',{signal:AbortSignal.timeout(1000)});return(await r.json()).find(x=>x.type==='page'&&x.url.startsWith('file:')&&x.webSocketDebuggerUrl)}catch{return null}},30000)
 validatePage(page.url,dirname(exe));assert.ok(await checkListener(debug,app.pid,exe))
 const ws=new URL(page.webSocketDebuggerUrl);assert.equal(ws.hostname,'127.0.0.1');assert.equal(Number(ws.port),debug)
 cdp=new CDP(ws.toString());await cdp.call('Runtime.enable')
 const identity=await poll(async()=>{watch.check();try{return await cdp.eval(`(()=>{if(!window.pluginModules||!document.querySelector('app-root'))return null;const a=require('@electron/remote').app;return {plugins:window.pluginModules.map(x=>x.pluginName),safeMode:!!window.safeModeReason,name:a.getName(),exe:a.getPath('exe'),userData:a.getPath('userData'),sessionData:a.getPath('sessionData'),configEnv:process.env[${JSON.stringify(a['runtime-config-env'])}],productConfigEnv:process.env[${JSON.stringify(a['config-env'])}]}})()`)}catch{return null}},45000)
 assert.equal(identity.safeMode,false);assert.equal(identity.name,a['expected-name']);assert.ok(samePath(identity.exe,exe)&&samePath(identity.userData,portable)&&inside(portable,identity.sessionData))
 assert.ok(samePath(identity.configEnv,portable)&&samePath(identity.productConfigEnv,portable));for(const p of ['ssh','serial'])assert.ok(identity.plugins.includes(p))
 await poll(()=>{watch.check();return normal||cdp.events.some(x=>x.includes('TABBY_NORMAL_BOOTSTRAP_COMPLETE'))},15000)
 await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setContentSize(1280,660);return true})()`)
 await wait('actual native layout viewport 1280x660',()=>cdp.eval('innerWidth===1280&&innerHeight===660'))
 await noSessions()
 return {pid:app.pid,name:identity.name,normal:true,isolatedPortableIdentity:true,plugins:identity.plugins}
}
async function click(expr,label){
 const point=()=>cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)
 const p=await wait('actual hit '+label,point)
 await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await delay(150)
 const q=await wait('stable actual hit '+label,point);assert.ok(Math.abs(p.x-q.x)<1&&Math.abs(p.y-q.y)<1)
 assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return false;window.__wdRestartClick=null;e.addEventListener('click',v=>window.__wdRestartClick={trusted:v.isTrusted,within:e.contains(v.target),button:v.button},{once:true,capture:true});return true})()`),true)
 await cdp.call('Input.dispatchMouseEvent',{...q,type:'mousePressed',button:'left',buttons:1,clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...q,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
 const witness=await wait('trusted actual click '+label,()=>cdp.eval('window.__wdRestartClick'));assert.deepEqual(witness,{trusted:true,within:true,button:0});evidence.clicks.push({label,witness})
}
async function dockGeometry(){
 return wait('legacy exact right dock',()=>cdp.eval(`(()=>{const t=document.querySelector('profile-tree'),m=document.querySelector('.window>.content.main'),g=t?.querySelector('.grabber');if(!t||!m||!g||!t.getClientRects().length||innerWidth!==1280)return null;const tr=t.getBoundingClientRect(),mr=m.getBoundingClientRect(),gr=g.getBoundingClientRect();if(!t.classList.contains('workspace-dock-right')||mr.left>=tr.left||gr.left>tr.left+2)return null;return {side:localStorage.profileTreeDockSide,width:Number(localStorage.profileTreeWidth??300),sidebarWidth:tr.width,contentWidth:mr.width,sessionTabs:document.querySelectorAll('ssh-tab,serial-tab').length,focus:document.querySelector('.workspace-focus-toggle')?.getAttribute('aria-pressed'),documentWidth:document.documentElement.scrollWidth,innerWidth}})()`))
}
function assertDock(d,width){assert.equal(d.side,'right');assert.equal(d.width,width);assert.ok(Math.abs(d.sidebarWidth-width)<=2);assert.equal(d.sessionTabs,0);assert.equal(d.focus,'false');assert.ok(d.documentWidth<=d.innerWidth+1)}
try{
 phase('fresh-exclusive-portable');await legacyAbsent();await mkdir(a.evidence,{recursive:true})
 await mkdir(portable);marker=true
 for(const d of [old,newOverride,join(old,'plugins')])await mkdir(d,{recursive:true})
 await writeFile(join(old,'config.yaml'),'synthetic-old-tabby-sentinel\n');await writeFile(join(old,'plugins','sentinel.txt'),'synthetic old plugin');await writeFile(join(newOverride,'config.yaml'),'synthetic-new-env-override-sentinel\n')
 const beforeOld=await snapshot(old),beforeOverride=await snapshot(newOverride)
 await writeFile(configFile,JSON.stringify({version:8,profiles:[],groups:[],ssh:{verifyHostKeys:true,warnOnClose:false},appearance:{frame:'native'},showProfileTree:true,showSessionStatusBar:true,hacks:{disableGPU:true},terminal:{frontend:'xterm',showQuickBarPanel:true,quickCommands:[{title:'Restart fixture',commands:[{title:'Disabled command',text:'SYNTHETIC_NO_SEND'}]}]}}))
 programs=await discoverPrograms(exe);assert.deepEqual(await artifactProcesses(programs),[],'Selected test artifact already running');exclusive=true;await installOutboundGate(programs,rules)
 phase('first-exact-package-bootstrap');evidence.first=await launch()
 const menu='document.querySelector(".workspace-layout-menu .workspace-menu-button")',right='[...document.querySelectorAll(".workspace-layout-menu button")].find(e=>e.textContent.trim()==="Dock sidebar right")'
 await click(menu,'Layout');await click(right,'Dock sidebar right')
 evidence.beforeDock=await dockGeometry();assertDock(evidence.beforeDock,evidence.beforeDock.width)
 await noSessions()
 phase('prepare-floating-position');evidence.prepared=await prepareRC35LayoutRestart(cdp,{wait,configFile,includeToolbar:false,shot})
 await noSessions();assert.equal(layoutErrorCount(cdp.events),0)
 phase('first-graceful-quit');await cdp.eval(`(()=>{setTimeout(()=>require('@electron/remote').app.quit(),100);return true})()`)
 await poll(()=>watch.done,15000);assert.equal(app.exitCode,0);cdp.close();cdp=null
 await poll(async()=>!(await artifactProcesses(programs)).length,10000)
 phase('replacement-exact-package-bootstrap');evidence.restarted=await launch();assert.notEqual(evidence.restarted.pid,evidence.first.pid)
 phase('same-floating-helper-verify-restart');evidence.floating=await verifyRC35LayoutAfterRestart(cdp,{wait,configFile,evidence:evidence.prepared,shot})
 phase('legacy-right-dock-verification');evidence.afterDock=await dockGeometry();assertDock(evidence.afterDock,evidence.beforeDock.width);await delay(500);await noSessions()
 assert.equal(layoutErrorCount(cdp.events),0)
 const raw=await readFile(configFile);assert.equal(sha(raw),evidence.prepared.configSha256);assert.equal(raw.length,evidence.prepared.configBytes)
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(newOverride),beforeOverride);await legacyAbsent()
 evidence.checks={floatActualProcessRestart:true,legacyRightDockOriginalWidth:true,noSessionRecovery:true,noTerminalTXPossible:true,configUnchanged:true,zeroLayoutErrors:true,realLegacyPathsAbsent:true,externalConfigOverridesIgnored:true}
 evidence.pass=true;await shot('rc35-restart-only-old-dock-restored.png');await persist()
}catch(err){evidence.failure={message:String(err?.message??err),type:err?.name??'Error'}
 try{await persist()}catch{};throw err
}finally{
 const errors=[];const cleanup=async(fn)=>{try{await fn()}catch(e){errors.push(e)}}
 await cleanup(async()=>cdp?.close());await cleanup(()=>stopOwned(app,watch))
 if(exclusive)await cleanup(async()=>{await artifactProcesses(programs,true);await poll(async()=>!(await artifactProcesses(programs)).length,5000);stopped=true})
 if(!exclusive||stopped){await cleanup(()=>legacyAbsent());await cleanup(()=>removeOutboundGate(rules));if(marker)await cleanup(()=>rm(portable,{recursive:true,force:true,maxRetries:8,retryDelay:500}))}
 await cleanup(()=>rm(root,{recursive:true,force:true,maxRetries:8,retryDelay:500}))
 if(errors.length)throw Error('Supplemental layout restart cleanup failed; discard disposable runner')
}
console.log(JSON.stringify({pass:true,scope:evidence.scope,checks:evidence.checks}))
