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
 console.error('SFTP_REAL_FAILURE '+String(err?.message??err).slice(0,300))
 try{if(cdp&&phase.startsWith('sftp-')){const observed=await cdp.eval(`(()=>{const p=document.querySelector('sftp-panel');const active=document.activeElement;const simple=e=>{const r=e.getBoundingClientRect();return{tag:e.tagName,label:e.getAttribute('aria-label'),placeholder:e.getAttribute('placeholder'),text:e.tagName==='BUTTON'?e.innerText.slice(0,80):'',visible:!!e.getClientRects().length,disabled:e.disabled??false,rect:[r.x,r.y,r.width,r.height],active:e===active}};return{panel:!!p,localPane:!!p?.querySelector('.local-pane'),localRows:p?.querySelectorAll('.local-list button').length??0,remoteRows:p?.querySelectorAll('.body .list-group-item').length??0,activeTag:active?.tagName,activeLabel:active?.getAttribute('aria-label'),localOpenWitness:window.__wdSftpLocalWitness??[],localOpenExpanded:window.__wdSftpLocalTarget?.getAttribute('aria-expanded')??null,localOpenTargetConnected:!!window.__wdSftpLocalTarget?.isConnected,controls:p?[...p.querySelectorAll('button,input')].map(simple):[],notifications:[...document.querySelectorAll('.toast,.alert,.notification')].filter(e=>e.getClientRects().length).map(e=>e.innerText.slice(0,200)),width:innerWidth,height:innerHeight}})()`);console.error('SFTP_ACTUAL_DOM '+JSON.stringify(observed));if(a.evidence){await writeFile(join(a.evidence,'sftp-diagnostic.json'),JSON.stringify(observed,null,2));await cdp.call('Page.enable');const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(join(a.evidence,'sftp-failed-window.png'),Buffer.from(shot.data,'base64'))}}}catch(e){console.error('SFTP_DIAGNOSTIC_FAILURE '+e.name)}
 const sources={error:String(err?.message??err),...diagnosticTails}
 if(markerCreated)for(const name of ['main-process-errors.log','log.txt','connection-chromium.log'])sources[name]=await boundedTail(join(portable,name))
 for(const [name,raw] of Object.entries(sources))for(const line of diagnosticLines(raw))console.error('SMOKE_DIAGNOSTIC '+name+': '+line)
}

async function runSftpAndConnection(cdp,info){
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
 const button=(label)=>visibleText('sftp-panel .local-pane button',label)
 const remoteRow=name=>click('sftp-panel .body .list-group-item',name,'contains')
 const localRow=name=>click('sftp-panel .local-list button',name,'contains')
 const fileHash=async f=>{try{return createHash('sha256').update(await readFile(f)).digest('hex')}catch(e){if(e.code==='ENOENT')return null;throw e}}
 const expectedHash=b=>createHash('sha256').update(b).digest('hex')
 const phaseLog=x=>{phase='sftp-'+x;console.error('SFTP_GUI_PHASE '+x)}
 const connection=async (wanted)=>poll(()=>cdp.eval(`(()=>{const e=document.querySelector('footer.workspace-session-status');const bs=[...document.querySelectorAll('.workspace-toolbar button')];const dis=bs.find(x=>x.innerText.trim()==='Disconnect');const b=bs.filter(x=>!x.hasAttribute('aria-label')&&(x.innerText.trim()==='Connect'||x.innerText.trim()==='Reconnect'));return e?.innerText.includes(${js(wanted)})&&dis&&b.length===1?{phase:${js(wanted)},disconnectEnabled:!dis.disabled,reconnectEnabled:!b.at(-1).disabled}:false})()`),20000)
 const initial=await connection('Connected');assert.equal(initial.disconnectEnabled,true)
 phaseLog('local-remote-listing')
 phaseLog('open-sftp-toolbar');await click('ssh-tab terminal-toolbar button','SFTP')
 phaseLog('wait-remote-list');await poll(()=>cdp.eval(`!!document.querySelector('sftp-panel .body .list-group')&&document.querySelector('sftp-panel .body').innerText.includes('remote-source.bin')`),20000)
 phaseLog('navigation-history')
 // Only real visible controls and trusted input are admitted. The peer
 // independently records list requests; the renderer must display the
 // matching sentinel and enabled/disabled history states.
 const navigation=[]
 const keyboard={steps:[],paneTxHex:null,terminalTxHex:null,layoutUnchanged:false,protectedActions:[]}
 const shellRx=async()=>((await status()).events.filter(e=>e.startsWith('shell-rx:')).map(e=>e.slice('shell-rx:'.length)).join(''))
 const focusLayout=()=>cdp.eval(`document.querySelector('.workspace-focus-toggle')?.getAttribute('aria-pressed')`)
 const originalLayout=await focusLayout();assert.equal(originalLayout,'false')
 await cdp.eval(`(()=>{window.__wdSftpKeys=[];window.__wdSftpBubble=[];const record=e=>({type:e.type,key:e.key,code:e.code,repeat:e.repeat,trusted:e.isTrusted,alt:e.altKey,form:!!e.target.closest?.('input,textarea,select,[contenteditable]'),pane:!!e.target.closest?.('sftp-panel'),terminal:!!e.target.closest?.('.xterm-helper-textarea')});for(const t of ['keydown','keyup']){document.addEventListener(t,e=>window.__wdSftpKeys.push(record(e)),true);document.addEventListener(t,e=>window.__wdSftpBubble.push(record(e)))}return true})()`)
 const keys={
  back:['ArrowLeft','ArrowLeft',37,true],forward:['ArrowRight','ArrowRight',39,true],
  up:['Backspace','Backspace',8,false],refresh:['F5','F5',116,false],
  enter:['Enter','Enter',13,false],address:['d','KeyD',68,true],reserved:['Enter','Enter',13,true],
  escape:['Escape','Escape',27,0],home:['Home','Home',36,0],end:['End','End',35,0],
  remapHome:['F6','F6',117,0],copyControl:['c','KeyC',67,2],previousWord:['ArrowLeft','ArrowLeft',37,2],
  nextWord:['ArrowRight','ArrowRight',39,2],deleteLine:['Backspace','Backspace',8,10],
  deletePrevious:['Backspace','Backspace',8,2],deleteNext:['Delete','Delete',46,2],
  insertLine:['Enter','Enter',13,9],remapPaste:['F7','F7',118,0],remapClear:['F8','F8',119,0],remapCopy:['F9','F9',120,0],
 }
 const focus=async(selector,name=null)=>poll(()=>cdp.eval(`(()=>{const e=[...document.querySelectorAll(${js(selector)})].find(x=>x.getClientRects().length&&!x.disabled&&(${js(name)}===null||[...x.children].some(c=>c.textContent.trim()===${js(name)})));if(!e||e.tabIndex<0)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});e.focus();return document.activeElement===e})()`),10000)
 const pressKey=async(name,{held=false,form=false,terminal=false,forwarded=false}={})=>{
  const [key,code,vk,mask]=keys[name],modifiers=Number(mask);const prior=await cdp.eval(`({capture:window.__wdSftpKeys.length,bubble:window.__wdSftpBubble.length})`)
  const scope=await cdp.eval(`(()=>{const e=document.activeElement;return {pane:!!e?.closest('sftp-panel'),form:!!e?.closest('input,textarea,select,[contenteditable]'),terminal:e?.classList.contains('xterm-helper-textarea')===true}})()`)
  assert.equal(scope.pane,!terminal);assert.equal(scope.terminal,terminal);if(!terminal)assert.equal(scope.form,form)
  const modifierKeys=[{key:'Alt',code:'AltLeft',windowsVirtualKeyCode:18,bit:1},{key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,bit:2},{key:'Shift',code:'ShiftLeft',windowsVirtualKeyCode:16,bit:8}].filter(x=>modifiers&x.bit)
  let current=0
  for(const {bit,...modifier} of modifierKeys){current|=bit;await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',...modifier,modifiers:current})}
  const params={key,code,windowsVirtualKeyCode:vk,modifiers}
  await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',...params})
  if(held)await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',...params,autoRepeat:true})
  await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',...params})
  for(const {bit,...modifier} of modifierKeys.reverse()){current&=~bit;await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',...modifier,modifiers:current})}
  const evidence=await cdp.eval(`({capture:window.__wdSftpKeys.slice(${prior.capture}),bubble:window.__wdSftpBubble.slice(${prior.bubble})})`)
  const strokes=evidence.capture.filter(e=>e.key===key||e.key.toLowerCase()===key.toLowerCase())
  assert.deepEqual(strokes.map(e=>e.type),held?['keydown','keydown','keyup']:['keydown','keyup'])
  assert.ok(strokes.every(e=>e.trusted&&e.pane===!terminal&&e.terminal===terminal))
  if(held)assert.equal(strokes[1].repeat,true)
  const bubble=evidence.bubble.filter(e=>e.key.toLowerCase()===key.toLowerCase())
  if(!form&&!terminal)assert.equal(bubble.filter(e=>e.type==='keydown').length,forwarded?1:0,forwarded?'Protected action did not exercise the global hotkey route':'Pane shortcut reached global hotkeys')
  return {name,held,form,terminal,forwarded,strokes,bubble}
 }
 const labelControl=(label)=>'sftp-panel button[aria-label="'+label+'"]'
 const hit=async(selector)=>{
  const point=await poll(()=>cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});if(!e?.getClientRects().length||e.disabled)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return false;window.__wdNavWitness=[];for(const type of ['mousedown','mouseup','click'])e.addEventListener(type,event=>window.__wdNavWitness.push({type,trusted:event.isTrusted,button:event.button,within:e.contains(event.target)}),{capture:true,once:true});return {x,y}})()`),15000)
  await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',buttons:1,clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  const witness=await poll(()=>cdp.eval('window.__wdNavWitness?.length===3?window.__wdNavWitness:null'),5000)
  assert.deepEqual(witness,['mousedown','mouseup','click'].map(type=>({type,trusted:true,button:0,within:true})))
  return witness
 }
 const listed=async(name,back,forward)=>{
  const observed=await poll(()=>cdp.eval(`(()=>{const panel=document.querySelector('sftp-panel'),b=panel?.querySelector('button[aria-label="Remote directory back"]'),f=panel?.querySelector('button[aria-label="Remote directory forward"]'),list=panel?.querySelector('.body .list-group');return list?.getClientRects().length&&list.innerText.includes(${js(name)})&&b&&f&&!b.disabled===${js(back)}&&!f.disabled===${js(forward)}?{sentinel:${js(name)},back:!b.disabled,forward:!f.disabled}:false})()`),15000)
  assert.deepEqual(observed,{sentinel:name,back,forward})
  return observed
 }
 const peerListings=async()=>((await status()).events.filter(e=>e.startsWith('nav-list:')||e.startsWith('nav-denied:')||e.startsWith('nav-pending:')))
 const expectedListing=async(before,tail)=>{
  const v=await poll(async()=>{const events=await peerListings();return events.length>=before+tail.length?events:null},10000)
  assert.deepEqual(v.slice(before),tail,'Wrong exact directory request sequence')
  return tail
 }
 const visit=async(action,expected,sentinel,back,forward,control)=>{
  const before=(await peerListings()).length
  const witness=await control()
  const display=await listed(sentinel,back,forward)
  navigation.push({action,display,peer:await expectedListing(before,expected),witness:witness??null})
 }
 const enterPath=async(path)=>{
  const witness=await hit(labelControl('Edit remote directory'))
  const selector='sftp-panel .header input[type="text"]'
  await fill(selector,path)
  await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  return witness
 }
 const keyVisit=async(action,expected,sentinel,back,forward,control)=>{
  const before=(await peerListings()).length;const witness=await control();const display=await listed(sentinel,back,forward);await delay(120)
  if(expected.length)await expectedListing(before,expected)
  else assert.equal((await peerListings()).length,before,'Disabled keyboard action produced listing')
  keyboard.steps.push({action,peer:expected,display,witness})
 }
 const keyboardPath=async(newPath,{edit=false}={})=>{
  const witness=[await pressKey('address')]
  const selector='sftp-panel .header input[type="text"]'
  await poll(()=>cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});return e&&document.activeElement===e&&e.selectionStart===0&&e.selectionEnd===e.value.length})()`),5000)
  const before=(await peerListings()).length
  await cdp.call('Input.insertText',{text:newPath+(edit?'x':'')})
  if(edit){
   witness.push(await pressKey('home',{form:true}));assert.equal(await cdp.eval(`document.querySelector(${js(selector)})?.selectionStart`),0)
   witness.push(await pressKey('end',{form:true}));assert.equal(await cdp.eval(`document.querySelector(${js(selector)})?.selectionStart`),newPath.length+1)
   witness.push(await pressKey('up',{form:true}));assert.equal(await cdp.eval(`document.querySelector(${js(selector)})?.value`),newPath)
  }
  assert.equal((await peerListings()).length,before,'Typing in the address field initiated remote I/O')
  witness.push(await pressKey('enter',{form:true}))
  return witness
 }
 await listed('remote-source.bin',false,false)
 phaseLog('keyboard-disabled-initial-history')
 await focus('sftp-panel .body')
 await keyVisit('disabled back',[],'remote-source.bin',false,false,()=>pressKey('back'))
 await keyVisit('disabled forward',[],'remote-source.bin',false,false,()=>pressKey('forward'))
 await visit('open directory',['nav-list:/nav-a'],'nav-a-marker.txt',true,false,()=>remoteRow('nav-a'))
 await visit('path entry',['nav-list:/nav-b'],'nav-b-marker.txt',true,false,()=>enterPath('/nav-b'))
 await visit('back',['nav-list:/nav-a'],'nav-a-marker.txt',true,true,()=>hit(labelControl('Remote directory back')))
 await visit('denied path fallback',['nav-denied:/nav-denied','nav-list:/nav-a'],'nav-a-marker.txt',true,true,()=>enterPath('/nav-denied'))
 await click('sftp-panel .header button','Filter')
 await fill('sftp-panel .filter-bar input','nav-a-marker')
 await visit('refresh with forward history',['nav-list:/nav-a'],'nav-a-marker.txt',true,true,()=>click('sftp-panel .header button','Refresh'))
 assert.equal(await cdp.eval(`document.querySelector('sftp-panel .filter-bar input')?.value`),'nav-a-marker')
 await visit('forward',['nav-list:/nav-b'],'nav-b-marker.txt',true,false,()=>hit(labelControl('Remote directory forward')))
 await visit('up',['nav-list:/'],'remote-source.bin',true,false,()=>hit(labelControl('Remote parent directory')))
 await visit('back after up',['nav-list:/nav-b'],'nav-b-marker.txt',true,true,()=>hit(labelControl('Remote directory back')))
 await visit('forward to root',['nav-list:/'],'remote-source.bin',true,false,()=>hit(labelControl('Remote directory forward')))
 // Real stale navigation: hold the first server listing until a second
 // path has actually been entered in the renderer. Its late response
 // must never become a history item or replace the visible second list.
 const beforeRace=(await peerListings()).length
 const staleWitness=await enterPath('/nav-slow')
 await expectedListing(beforeRace,['nav-pending:/nav-slow'])
 assert.equal(await cdp.eval(`!document.querySelector('sftp-panel .body .list-group')`),true)
 const currentWitness=await enterPath('/nav-a')
 await writeFile(join(root,'nav-release'),'release isolated listing')
 const raceDisplay=await listed('nav-a-marker.txt',true,false)
 navigation.push({action:'late listing discarded',display:raceDisplay,peer:await expectedListing(beforeRace,['nav-pending:/nav-slow','nav-list:/nav-slow','nav-list:/nav-a']),witness:currentWitness,staleWitness})
 await visit('back skips stale path',['nav-list:/'],'remote-source.bin',true,true,()=>hit(labelControl('Remote directory back')))
 assert.equal(navigation.length,11)
 phaseLog('keyboard-remote-navigation')
 await focus('sftp-panel .body .list-group-item','nav-a')
 await keyVisit('keyboard enter directory',['nav-list:/nav-a'],'nav-a-marker.txt',true,false,()=>pressKey('enter'))
 await keyVisit('keyboard back',['nav-list:/'],'remote-source.bin',true,true,()=>pressKey('back'))
 await keyVisit('keyboard forward',['nav-list:/nav-a'],'nav-a-marker.txt',true,false,()=>pressKey('forward'))
 await keyVisit('keyboard up',['nav-list:/'],'remote-source.bin',true,false,()=>pressKey('up'))
 await keyVisit('disabled parent at root',[],'remote-source.bin',true,false,()=>pressKey('up'))
 await keyVisit('held refresh once',['nav-list:/'],'remote-source.bin',true,false,()=>pressKey('refresh',{held:true}))
 await focus('sftp-panel .body .list-group-item','remote-source.bin')
 const protectedBindings=['remapHome','copyControl','previousWord','nextWord','deleteLine','deletePrevious','deleteNext','insertLine','remapPaste','remapClear','remapCopy']
 const assertFirstLast=async(local)=>{
  const selector=local?'sftp-panel .local-list button:not(:disabled)':'sftp-panel .body .list-group-item[tabindex="0"]'
  const isFocused=last=>cdp.eval(`(()=>{const rows=[...document.querySelectorAll(${js(selector)})].filter(e=>e.getClientRects().length>0);return rows.length>0&&document.activeElement===(${js(last)}?rows.at(-1):rows[0])})()`)
  const first=await pressKey('home');assert.equal(await isFocused(false),true)
  const last=await pressKey('end');assert.equal(await isFocused(true),true)
  return [first,last]
 }
 const clipboardMarker='WINDDECK_SFTP_FIXTURE_CLIPBOARD'
 await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"Set-Clipboard -Value 'WINDDECK_SFTP_FIXTURE_CLIPBOARD'"],{windowsHide:true,timeout:10000})
 const beforeProtected=(await peerListings()).length
 const remoteEnds=await assertFirstLast(false)
 const remoteProtected=[]
 for(const name of protectedBindings)remoteProtected.push(await pressKey(name,{forwarded:true}))
 await delay(200);assert.equal(await shellRx(),'')
 assert.equal((await peerListings()).length,beforeProtected)
 keyboard.protectedActions.push({surface:'remote',witness:[...remoteEnds,...remoteProtected],txHex:''})
 await keyVisit('remote Alt+Enter stays local',[],'remote-source.bin',true,false,()=>pressKey('reserved'))
 assert.equal(await focusLayout(),originalLayout)
 await keyVisit('address edit Backspace then Enter',['nav-list:/nav-b'],'nav-b-marker.txt',true,false,()=>keyboardPath('/nav-b',{edit:true}))
 await keyVisit('back after edit',['nav-list:/'],'remote-source.bin',true,true,()=>pressKey('back'))
 await keyVisit('keyboard denied fallback keeps forward',['nav-denied:/nav-denied','nav-list:/'],'remote-source.bin',true,true,()=>keyboardPath('/nav-denied'))
 // The old mouse race has completed. Re-arm the same isolated peer held-list
 // fixture, then F5 must be disabled until another path explicitly starts.
 await rm(join(root,'nav-release'))
 const beforeKeyRace=(await peerListings()).length
 const staleKey=await keyboardPath('/nav-slow')
 await expectedListing(beforeKeyRace,['nav-pending:/nav-slow'])
 assert.equal(await cdp.eval(`!document.querySelector('sftp-panel .body .list-group')`),true)
 const disabledRefresh=await pressKey('refresh',{held:true})
 await delay(200);assert.equal((await peerListings()).length,beforeKeyRace+1)
 const currentKey=await keyboardPath('/nav-a')
 await writeFile(join(root,'nav-release'),'release second isolated listing')
 const keyRaceDisplay=await listed('nav-a-marker.txt',true,false)
 await delay(150);assert.equal(await cdp.eval(`document.querySelector('sftp-panel .body').innerText.includes('nav-slow-marker.txt')`),false)
 keyboard.steps.push({action:'stale keyboard listing discarded; held F5 disabled',display:keyRaceDisplay,peer:await expectedListing(beforeKeyRace,['nav-pending:/nav-slow','nav-list:/nav-slow','nav-list:/nav-a']),witness:[...staleKey,disabledRefresh,...currentKey]})
 await keyVisit('keyboard back skips stale',['nav-list:/'],'remote-source.bin',true,true,()=>pressKey('back'))
 phaseLog('open-local-pane')
 // The local pane is a toggle. Admit exactly one trusted click on the
 // same rendered enabled button, not a blind repeat after a slow layout.
 const localButton=await poll(()=>cdp.eval(`(()=>{const candidates=[...document.querySelectorAll('sftp-panel .header button')].filter(e=>e.getClientRects().length&&!e.disabled&&e.innerText.trim()==='Local files');if(candidates.length!==1)return false;const e=candidates[0];if(e.getAttribute('aria-expanded')!=='false'||document.querySelector('sftp-panel .local-pane'))return false;e.scrollIntoView({block:'nearest',inline:'nearest'});window.__wdSftpLocalTarget=e;return true})()`),15000)
 assert.equal(localButton,true)
 const localHit=()=>cdp.eval(`(()=>{const e=window.__wdSftpLocalTarget;if(!e?.isConnected||e.disabled||e.getAttribute('aria-expanded')!=='false'||document.querySelector('sftp-panel .local-pane'))return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width>0&&r.height>0&&e.contains(document.elementFromPoint(x,y))?{x,y,w:r.width,h:r.height}:null})()`)
 const localP=await poll(localHit,15000);await cdp.call('Input.dispatchMouseEvent',{x:localP.x,y:localP.y,type:'mouseMoved',button:'none',buttons:0});await delay(150)
 const localQ=await localHit()
 assert.ok(localQ&&Math.abs(localQ.x-localP.x)<1&&Math.abs(localQ.y-localP.y)<1&&Math.abs(localQ.w-localP.w)<1&&Math.abs(localQ.h-localP.h)<1,'Local files exact hit changed during hover')
 assert.equal(await cdp.eval(`(()=>{const e=window.__wdSftpLocalTarget;if(!e?.isConnected)return false;window.__wdSftpLocalWitness=[];for(const type of ['mousedown','mouseup','click'])e.addEventListener(type,event=>window.__wdSftpLocalWitness.push({type:event.type,trusted:event.isTrusted,button:event.button,buttons:event.buttons,within:e.contains(event.target)}),{capture:true,once:true});return true})()`),true)
 phaseLog('open-local-pane-trusted-click')
 await cdp.call('Input.dispatchMouseEvent',{x:localQ.x,y:localQ.y,type:'mousePressed',button:'left',buttons:1,clickCount:1})
 await cdp.call('Input.dispatchMouseEvent',{x:localQ.x,y:localQ.y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
 const localWitness=await poll(()=>cdp.eval(`window.__wdSftpLocalWitness?.length===3?window.__wdSftpLocalWitness:null`),5000)
 assert.deepEqual(localWitness,['mousedown','mouseup','click'].map((type,i)=>({type,trusted:true,button:0,buttons:i===0?1:0,within:true})))
 phaseLog('wait-local-pane-open')
 const localState=await poll(()=>cdp.eval(`(()=>{const e=window.__wdSftpLocalTarget,p=document.querySelector('sftp-panel .local-pane'),i=p?.querySelector('input[aria-label="Local directory"]');return e?.isConnected&&e.getAttribute('aria-expanded')==='true'&&p?.getClientRects().length&&i?.getClientRects().length&&!i.disabled?{expanded:true,pane:true}:false})()`),15000)
 assert.deepEqual(localState,{expanded:true,pane:true})
 const localOpenWitness={point:localQ,events:localWitness,state:localState}
 phaseLog('fill-local-directory');await fill('sftp-panel input[aria-label="Local directory"]',sftpLocal)
 phaseLog('navigate-local-directory');await click('sftp-panel .local-pane button','Go')
 phaseLog('wait-local-list');await poll(()=>cdp.eval(`!!document.querySelector('sftp-panel .local-list')&&document.querySelector('sftp-panel .local-list').innerText.includes('source-local.bin')`),15000)
 phaseLog('refresh-local-stale-selection');await localRow('source-local.bin');assert.equal(await button('Upload →'),true);const localRefreshWitness=await hit(labelControl('Refresh local directory'));await poll(async()=>!await button('Upload →')&&await cdp.eval(`document.querySelector('sftp-panel .local-list')?.innerText.includes('source-local.bin')`),15000);navigation.push({action:'local refresh clears selection',witness:localRefreshWitness});
 phaseLog('keyboard-local-navigation')
 const remoteBeforeLocalKeys=(await peerListings()).length
 const localAt=async(path,marker)=>{
  const canonical=await realpath(path)
  let observed
  try{return await poll(async()=>{
   observed=await cdp.eval(`(()=>{const p=document.querySelector('sftp-panel .local-pane');const i=p?.querySelector('input[aria-label="Local directory"]');return {path:i?.value??'',marker:!!p?.querySelector('.local-list')?.innerText.includes(${js(marker)})}})()`)
   return observed.marker&&observed.path&&samePath(observed.path,canonical)?{pathMatches:true,marker}:false
  },10000)}catch(e){console.error('SFTP_LOCAL_PATH_DIAGNOSTIC '+JSON.stringify({marker,markerVisible:observed?.marker??false,pathMatches:!!observed?.path&&samePath(observed.path,canonical),pathLeaf:observed?.path?.split(/[\\\\/]/).at(-1)??null}));throw e}
 }
 phaseLog('keyboard-local-enter-child')
 await focus('sftp-panel .local-list button','local-child')
 const enterLocal=await pressKey('enter');await localAt(join(sftpLocal,'local-child'),'child-local.txt')
 phaseLog('keyboard-local-refresh-child')
 await localRow('child-local.txt');assert.equal(await button('Upload →'),true)
 const refreshLocal=await pressKey('refresh',{held:true});await localAt(join(sftpLocal,'local-child'),'child-local.txt')
 await poll(async()=>!await button('Upload →'),10000)
 phaseLog('keyboard-local-up-root')
 const upLocal=await pressKey('up');await localAt(sftpLocal,'source-local.bin')
 const localNoHistory=[await pressKey('back'),await pressKey('forward')]
 await focus('sftp-panel .local-list button','source-local.bin')
 phaseLog('keyboard-local-protected-actions')
 const localEnds=await assertFirstLast(true),localProtected=[]
 for(const name of protectedBindings)localProtected.push(await pressKey(name,{forwarded:true}))
 await delay(200);assert.equal(await shellRx(),'')
 keyboard.protectedActions.push({surface:'local',witness:[...localEnds,...localProtected],txHex:''})
 const localReserved=await pressKey('reserved');assert.equal(await focusLayout(),originalLayout)
 const localAddress=await pressKey('address');assert.equal(await cdp.eval(`(()=>{const e=document.querySelector('sftp-panel input[aria-label="Local directory"]');return document.activeElement===e&&e.selectionStart===0&&e.selectionEnd===e.value.length})()`),true)
 assert.equal((await peerListings()).length,remoteBeforeLocalKeys)
 keyboard.steps.push({action:'local keyboard enter/refresh/up/address; no remote I/O',peer:[],display:{localRoot:true},witness:[enterLocal,refreshLocal,upLocal,...localNoHistory,localReserved,localAddress]})
 await delay(200);keyboard.paneTxHex=await shellRx();assert.equal(keyboard.paneTxHex,'','SFTP keys leaked to authenticated shell')
 keyboard.layoutUnchanged=await focusLayout()===originalLayout;assert.ok(keyboard.layoutUnchanged)
 const clipboardResult=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command','Get-Clipboard -Raw'],{windowsHide:true,timeout:10000})
 assert.equal(clipboardResult.stdout.trim(),clipboardMarker,'Terminal copy hotkey changed isolated clipboard')
 keyboard.clipboardUnchanged=true
 await waitRenderedText(cdp,'ECHO:'+nonce) // terminal clear must not run while filer holds focus
 keyboard.rendererEchoPreserved=true
 phaseLog('select-local-remote-source');await localRow('source-local.bin');await remoteRow('remote-source.bin')
 if(a.evidence){
  await cdp.call('Page.enable');const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(join(a.evidence,'sftp-two-pane.png'),Buffer.from(shot.data,'base64'))
 }
 const native=async (kind,destination,action)=>{
  const isUp=kind==='Upload';const prompt=kind+' file without overwriting?';const source=isUp?'source-local.bin':'remote-source.bin'
  await click('sftp-panel .local-pane button',isUp?'Upload →':'← Download')
  let stdout;try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./sftp-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-CommandText',source,'-Endpoint','127.0.0.1','-Prompt',prompt,'-Destination',destination,'-Action',action],{windowsHide:true,timeout:25000}));}catch(e){console.error('SFTP_NATIVE_DIALOG_ERROR '+String(e.stderr??'').slice(0,3000));throw e}
  const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.action===action&&r.defaultCancel&&r.matchingCommandText&&r.matchingEndpoint)
  await poll(()=>button(isUp?'Upload →':'← Download'),20000)
  return r
 }
 const remotePath=name=>join(sftpRemote,name),localPath=name=>join(sftpLocal,name)
 const setUp=name=>fill('sftp-panel input[aria-label="Remote destination filename"]',name)
 const setDown=name=>fill('sftp-panel input[aria-label="Local destination filename"]',name)
 const verifyHash=async(path,hash)=>poll(async()=>await fileHash(path)===hash,20000)
 const controls={}
 phaseLog('upload-cancel-no-side-effect')
 await setUp('cancel-upload.bin')
 const noUpload=(await status()).events.filter(e=>e.startsWith('sftp-write:')).length
 controls.uploadCancel=await native('Upload','cancel-upload.bin','Cancel')
 assert.equal(await fileHash(remotePath('cancel-upload.bin')),null)
 assert.equal((await status()).events.filter(e=>e.startsWith('sftp-write:')).length,noUpload)
 phaseLog('upload-existing-no-clobber')
 await setUp('remote-collision.bin');controls.uploadCollision=await native('Upload','remote-collision.bin','Upload')
 await poll(async()=> (await status()).events.includes('sftp-write:remote-collision.bin:exclusive=true'),15000)
 assert.equal(await fileHash(remotePath('remote-collision.bin')),expectedHash(remoteCollision))
 phaseLog('upload-success-sha256')
 await setUp('upload-copy.bin');controls.upload=await native('Upload','upload-copy.bin','Upload')
 await verifyHash(remotePath('upload-copy.bin'),expectedHash(localPayload))
 assert.ok((await status()).events.includes('sftp-write:upload-copy.bin:exclusive=true'))
 // Upload refresh deliberately clears remote selection; reselect actual row.
 await remoteRow('remote-source.bin')
 phaseLog('download-cancel-no-side-effect')
 await setDown('cancel-download.bin')
 const noRead=(await status()).events.filter(e=>e.startsWith('sftp-read:')).length
 controls.downloadCancel=await native('Download','cancel-download.bin','Cancel')
 assert.equal(await fileHash(localPath('cancel-download.bin')),null)
 assert.equal((await status()).events.filter(e=>e.startsWith('sftp-read:')).length,noRead)
 phaseLog('download-existing-no-clobber')
 await setDown('local-collision.bin');controls.downloadCollision=await native('Download','local-collision.bin','Download')
 assert.equal(await fileHash(localPath('local-collision.bin')),expectedHash(localCollision))
 assert.equal((await status()).events.filter(e=>e.startsWith('sftp-read:')).length,noRead)
 phaseLog('download-success-sha256')
 await setDown('download-copy.bin');controls.download=await native('Download','download-copy.bin','Download')
 await verifyHash(localPath('download-copy.bin'),expectedHash(remotePayload))
 assert.ok((await status()).events.includes('sftp-read:remote-source.bin'))
 const transferEvents=(await status()).events.filter(e=>e.startsWith('sftp-'))
 assert.deepEqual(transferEvents,['sftp-write:remote-collision.bin:exclusive=true','sftp-write:upload-copy.bin:exclusive=true','sftp-read:remote-source.bin'])
 phaseLog('actual-disconnect')
 // The panel is now idle. Close its real UI first; no internal calls.
 await poll(()=>cdp.eval(`(()=>{const e=document.querySelector('sftp-panel .header button.text-decoration-none');if(!e?.getClientRects().length)return false;e.click();return true})()`),10000)
 await poll(()=>cdp.eval(`!document.querySelector('sftp-panel')`),10000)
 phaseLog('ordinary-terminal-keyboard')
 await poll(()=>cdp.eval(`(()=>{const e=document.querySelector('ssh-tab .xterm-helper-textarea');if(!e)return false;e.focus();return document.activeElement===e})()`),15000)
 const normalEnter=await pressKey('enter',{terminal:true}),normalF5=await pressKey('refresh',{terminal:true}),normalHome=await pressKey('home',{terminal:true}),normalEnd=await pressKey('end',{terminal:true})
 await poll(async()=> (await shellRx()).length>=24,10000);await delay(200)
 keyboard.terminalTxHex=await shellRx();assert.equal(keyboard.terminalTxHex,'0d1b5b31357e1b4f481b4f46','Ordinary terminal keys changed')
 keyboard.steps.push({action:'terminal Enter/F5/Home/End native TX',witness:[normalEnter,normalF5,normalHome,normalEnd],peer:[]})
 keyboard.pass=true
 await click('.workspace-toolbar button','Disconnect')
 const disconnected=await connection('Disconnected');assert.equal(disconnected.disconnectEnabled,false);assert.equal(disconnected.reconnectEnabled,true)
 await poll(async()=>(await status()).events.includes('shell-closed'),15000)
 phaseLog('actual-connect-again')
 // The quick-connect button has aria-label, this scoped button is the
 //focused connection action without that label.
 await click('.workspace-toolbar button:not([aria-label])','Connect')
 const reconnectDeadline=Date.now()+25000
 let hostAccepted=false,passwordSupplied=false
 while(Date.now()<reconnectDeadline){
  const ready=(await status()).events.filter(e=>e==='ready-sent').length>=2
  if(ready)break
  // Angular can attach the modal before its digest and native animation are
  // ready. Only the displayed CURRENT fingerprint (never a previous known
  // fingerprint) may authorize the visible accept button.
  const modal=await cdp.eval(`(()=>{const m=[...document.querySelectorAll('ngb-modal-window')].reverse().find(x=>x.getClientRects().length);if(!m)return null;const host=m.querySelector('.modal-header h3')?.textContent.trim()==='Host key verification';const current=[...m.querySelectorAll('.modal-body .mb-3')].find(x=>x.querySelector('label')?.textContent.trim()==='Current host key fingerprint');const digest=current?.querySelector('code')?.textContent.trim()??'';const button=[...m.querySelectorAll('button')].find(x=>x.getClientRects().length&&!x.disabled&&x.textContent.trim()==='Accept just this once');let acceptPoint=null;if(button){const r=button.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(button.contains(document.elementFromPoint(x,y)))acceptPoint={x,y}}return {host,digest,acceptPoint,password:!!m.querySelector('input[type=password]')}})()`)
  if(modal?.host&&!hostAccepted){
   if(!modal.digest){await delay(100);continue}
   assert.equal(modal.digest,info.digest,'Reconnect current host key fingerprint mismatch; never accept')
   if(modal.acceptPoint){
    await cdp.call('Input.dispatchMouseEvent',{...modal.acceptPoint,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...modal.acceptPoint,type:'mouseReleased',button:'left',clickCount:1})
    hostAccepted=true
   }
  }
  if(modal?.password&&!passwordSupplied){await fill('ngb-modal-window input[type=password]',password);await click('ngb-modal-window button','OK');passwordSupplied=true}
  await delay(200)
 }
 await poll(async()=>(await status()).events.filter(e=>e==='ready-sent').length===2,5000)
 assert.ok(hostAccepted,'Reconnect did not prove a matching current host key prompt')
 const reconnected=await connection('Connected');assert.equal(reconnected.disconnectEnabled,true)
 await waitRenderedText(cdp,'SYNTHETIC-SSH-READY')
 return {pass:true,initial,disconnected,reconnected,actualTwoShells:true,reconnectHostKeyVerified:true,transferEvents,uploadSha256:expectedHash(localPayload),downloadSha256:expectedHash(remotePayload),uploadedBytes:localPayload.length,downloadedBytes:remotePayload.length,remoteCollisionPreserved:true,localCollisionPreserved:true,cancelNoWrites:true,controls,localOpenWitness,navigation:{pass:true,steps:navigation,filterPreserved:true,failedPathNotAdded:true},keyboard}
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
 assert.ok(a.gui,'SFTP acceptance must use actual GUI');await mkdir(sftpRemote);await mkdir(sftpLocal);await mkdir(join(sftpLocal,'local-child'));await writeFile(join(sftpLocal,'local-child','child-local.txt'),'local fixture child');await mkdir(join(sftpRemote,'nav-a'));await mkdir(join(sftpRemote,'nav-b'));await mkdir(join(sftpRemote,'nav-slow'));await writeFile(join(sftpRemote,'nav-slow','nav-slow-marker.txt'),'fixture slow');await writeFile(join(sftpRemote,'nav-a','nav-a-marker.txt'),'fixture A');await writeFile(join(sftpRemote,'nav-b','nav-b-marker.txt'),'fixture B');await writeFile(join(sftpLocal,'source-local.bin'),localPayload);await writeFile(join(sftpRemote,'remote-source.bin'),remotePayload);await writeFile(join(sftpRemote,'remote-collision.bin'),remoteCollision);await writeFile(join(sftpLocal,'local-collision.bin'),localCollision);
 fixture=spawn(a.python,[fileURLToPath(new URL('./sftp_fixture.py',import.meta.url)),'--state',state,'--nonce',nonce,'--sftp-root',sftpRemote],{env:{...cleanEnv(),SMOKE_USER:user,SMOKE_PASSWORD:password},stdio:['ignore','ignore','pipe']})
 fixture.stderr?.on('data',b=>remember('peer',b))
 fixtureWatch=watchChild(fixture,'fixture')
 const info=await poll(async()=>{fixtureWatch.check();const r=await status();return r?.port?r:null},15000)
 await writeFile(fixturePaths.configFile,JSON.stringify(a.gui?{profiles:[],hotkeys:{home:['Home','F6'],end:['End'],'ctrl-c':['Ctrl-C'],'previous-word':['Ctrl-Left'],'next-word':['Ctrl-Right'],'delete-line':['Ctrl-Shift-Backspace'],'delete-previous-word':['Ctrl-Backspace'],'delete-next-word':['Ctrl-Delete'],'insert-new-line':['Alt-Shift-Enter'],paste:['F7'],clear:['F8'],copy:['F9']},ssh:{verifyHostKeys:true,knownHosts:[],warnOnClose:false},profileDefaults:{ssh:{options:{recording:{autoStart:false,directory:recordingDir,filenamePattern:'{profile}-{port}-{date}-{session}',timestampText:true,maxFileSizeMiB:0,recordProtocolRx:true}}}},appearance:{frame:'native'},showProfileTree:true,showSessionStatusBar:true,hacks:{disableGPU:true},terminal:{frontend:'xterm',showQuickBarPanel:true,quickCommands:[{title:'WD-SMOKE-DIRECT',commands:[{title:'Send fixture',text:quickbarNonce,appendCR:false}]}]}}:fixtureConfig({...info,user,password})))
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
   phase='sftp-and-connection-shortcut';guiEvidence.sftp=await runSftpAndConnection(cdp,info);
   guiEvidence.layoutErrors=layoutErrorCount(cdp.events);console.error('WINDDECK_GUI_EVIDENCE '+JSON.stringify(guiEvidence));phase='real-gui-layout-errors';assert.equal(guiEvidence.layoutErrors,0,'GUI renderer layout exception(s)')}
 phase='verify-old-sentinels'
 await assertRealLegacyAbsent()
 assert.deepEqual(await snapshot(old),beforeOld);assert.deepEqual(await snapshot(legacy),beforeTerminus);assert.deepEqual(await snapshot(newOverride),beforeNewOverride)
 report={pass:true,identity:{name:identity.name,plugins:identity.plugins,normal:true,isolated:true},native:{kexCount:native.kexCount,serialEnumeration:true,portCount:native.portCount,physicalCOMTested:false,packageModuleIdentity:true,packagedNativeBinariesVerified:true,rendererRequireResolveType:native.rendererRequireResolveType},sshEvents:result.events,programScopedOutboundBlocked:true,loopbackSSHVerified:true,renderedEchoNotVerified:!a.gui,gui:guiEvidence,oldSentinelsUnchanged:true,externalConfigOverridesIgnored:true,realLegacyPathsAbsent:true}
  if(a.evidence)await writeFile(join(a.evidence,'sftp-feature-evidence.json'),JSON.stringify(report,null,2))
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
