import assert from 'node:assert/strict'
import {poll,delay} from './smoke-lib.mjs'
import {writeFile,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const js=JSON.stringify
const visible='e=>!!e&&e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden"'
export async function verifyAddressEntry(cdp,{status,control,app,run,info,evidenceDir,password,nonce,configFile}){
 const ev={pass:false,syntheticLoopbackOnly:true,physicalDevice:false,witnesses:[],native:[],steps:[]}
 const wait=(label,f,timeout=20000)=>poll(f,timeout,100).catch(err=>{throw Error(label+': '+err.message)})
 const q=s=>`document.querySelector(${js(s)})`
 const text=(s,t)=>`[...document.querySelectorAll(${js(s)})].find(e=>(${visible})(e)&&e.textContent.trim()===${js(t)})`
 const snapshot=async()=>(await status())?.sessions??{}
 const ids=async()=>Object.keys(await snapshot()).sort()
 const tx=s=>Buffer.from((s?.tx??''),'base64')
 let expectedA1=Buffer.alloc(0)
 const noTX=async()=>{await delay(250);const r=await snapshot();assert.ok(tx(r.A1).equals(expectedA1),'unexpected old peer TX');if(r.B1)assert.equal(tx(r.B1).length,0)}
 const point=expr=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)
 async function click(expr,count=1,label){
  const p=await wait('actual hit target '+(label??expr),()=>point(expr));await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await delay(100)
  const h=await point(expr);assert.ok(h&&Math.abs(h.x-p.x)<1&&Math.abs(h.y-p.y)<1)
  if(label)await cdp.eval(`(()=>{const e=${expr};window.__wdAddrWitness=null;e.addEventListener('click',x=>window.__wdAddrWitness={trusted:x.isTrusted,within:e.contains(x.target),button:x.button},{capture:true,once:true});return true})()`)
  for(let i=1;i<=count;i++){await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:i});await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:i})}
  if(label){const w=await wait('trusted click '+label,()=>cdp.eval('window.__wdAddrWitness'));assert.deepEqual(w,{trusted:true,within:true,button:0});ev.witnesses.push({label,...w})}
 }
 async function key(k,code,n,modifiers=0){const down={type:k==='Enter'&&!modifiers?'keyDown':'rawKeyDown',key:k,code,windowsVirtualKeyCode:n,modifiers};if(k==='Enter'&&!modifiers)down.text='\r';await cdp.call('Input.dispatchKeyEvent',down);await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:n,modifiers})}
 const address=q('button[aria-label="Enter SSH address"]'),input=q('input[aria-label="SSH host address"]'),go=q('button[aria-label="Connect address"]'),cancel=q('button[aria-label="Cancel address editing"]')
 const endpoint='ssh://127.0.0.1:'+info.ports.B
 async function open(){await click(address,1,'Address');await wait('actual focused address input',()=>cdp.eval(`document.activeElement===(${input})`))}
 async function prefill(expected){const observed=await wait('actual fully selected current SSH endpoint',()=>cdp.eval(`(()=>{const e=${input};return e&&document.activeElement===e&&e.value===${js(expected)}&&e.selectionStart===0&&e.selectionEnd===e.value.length?{value:e.value,start:e.selectionStart,end:e.selectionEnd}:null})()`));assert.deepEqual(observed,{value:expected,start:0,end:expected.length});return {exact:observed.value===expected,allSelected:true}}
 async function fill(value){await click(input);await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:value});await wait('input reflects exact fixture draft',()=>cdp.eval(`(${input})?.value===${js(value)}`))}
 async function native(action,target=endpoint){
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./address-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Endpoint',target,'-Action',action],{windowsHide:true,timeout:25000})
  const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.action===action&&r.defaultCancel&&r.matchingDisclosure&&r.matchingEndpoint);ev.native.push(r);return r
 }
 async function noNew(){await noTX();assert.deepEqual(await ids(),['A1']);assert.equal((await snapshot()).A1.closed,false)}
 const aPane=`[...document.querySelectorAll('tab-body.active ssh-tab')].find(e=>e.querySelector('.xterm-rows')?.textContent.includes('WD_RX_A1_'))`
 const activeAddress=()=>cdp.eval(`(()=>{const e=${input},active=document.activeElement;return {input:active===e&&!!e,form:!!active?.closest('.workspace-address-form'),terminal:active?.matches('textarea.xterm-helper-textarea')??false}})()`)
 const activeTerminal=pane=>cdp.eval(`document.activeElement===((${pane})?.querySelector('.xterm-helper-textarea'))`)
 async function nativeCancelFocus(label){
  const captures=[]
  for(const ms of [0,100,200]){if(ms)await delay(ms);const f=await activeAddress();captures.push({atMs:captures.length===0?0:captures.length===1?100:300,...f});ev.nativeCancelFocus=captures;assert.deepEqual(f,{input:true,form:true,terminal:false},'native Cancel failed to restore address focus '+label+' after '+captures[captures.length-1].atMs+'ms')}
  await noNew();ev.steps.push({nativeCancelFocus:label,captures,B0:true,A1TX0:tx((await snapshot()).A1).length===0})
 }
 async function keyWitnessStart(){await cdp.eval(`(()=>{window.__wdAddressKey=null;document.addEventListener('keydown',x=>window.__wdAddressKey={trusted:x.isTrusted,key:x.key,address:!!x.target.closest?.('.workspace-address-form'),terminal:x.target.matches?.('textarea.xterm-helper-textarea')===true},{capture:true,once:true});return true})()`)}
 async function keyWitnessEnd(address){const w=await wait('trusted Escape target witness',()=>cdp.eval('window.__wdAddressKey'));assert.deepEqual(w,{trusted:true,key:'Escape',address,terminal:!address});return w}
 async function recent(){return cdp.eval("localStorage.getItem('recentProfiles')??''")}
 async function save(name){if(!evidenceDir)return;await cdp.call('Page.enable');const b=Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');assert.ok(b.length>1000);await writeFile(join(evidenceDir,name),b)}
 async function clipboard(value){
  const b=Buffer.from(value).toString('base64')
  const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+b+"'));[Windows.Forms.Clipboard]::SetText($s);[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText()))"],{windowsHide:true,timeout:10000})
  assert.equal(stdout.trim(),b)
 }
 async function waitBHost(peer='B1'){
  const r=await wait('exact B1 host key prompt',()=>cdp.eval(`(()=>{const e=[...document.querySelectorAll('ngb-modal-window')].find(x=>x.textContent.includes('Host key verification'));return !!e&&[...e.querySelectorAll('code')].some(c=>c.textContent.trim()===${js(info.digest)})})()`))
  assert.equal(r,true);const p=(await snapshot())[peer];assert.ok(p&&!p.events.includes('password-auth')&&!p.events.includes('shell'));assert.equal(tx(p).length,0)
 }
 try{
  await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setContentSize(1280,800);return true})()`)
  const row=`(()=>{const g=${text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-A')};return g?.nextElementSibling?.querySelector('a.tree-item')})()`
  await click(row,2,'Saved A');await wait('old peer A1 ready',async()=>{const a=(await snapshot()).A1;return a?.events.includes('ready-sent')&&a.rx>=3})
  const before=await readFile(configFile),beforeRecent=await recent(),beforeRX=(await snapshot()).A1.rx
  await noNew();await open()
  const addressPrefillA=await prefill('ssh://127.0.0.1:'+info.ports.A)
  await cdp.call('Input.insertText',{text:endpoint})
  await wait('current SSH prefill selection replaced by typing',()=>cdp.eval(`(${input})?.value===${js(endpoint)}`))
  await noNew();assert.equal(await recent(),beforeRecent);assert.ok((await readFile(configFile)).equals(before))
  ev.rc30AddressPrefill={A:addressPrefillA,typingReplacesSelected:true,AZeroTX:true,noNewSession:true,configUnchanged:true,recentUnchanged:true}
  await fill(endpoint)
  for(const k of [['Home','Home',36],['End','End',35],['ArrowLeft','ArrowLeft',37],['ArrowRight','ArrowRight',39],['Enter','Enter',13,1],['Enter','Enter',13,2]])await key(...k)
  await noNew();assert.equal(await recent(),beforeRecent);await fill('ssh://synthetic:address-secret@127.0.0.1');await click(go,1,'Reject credentials');await wait('invalid credential cleared',()=>cdp.eval(`(${input})?.getAttribute('aria-invalid')==='true'&&(${input})?.value===''`));await noNew()
  await fill('127.0.0.1:65536');await click(go,1,'Reject invalid port');await wait('invalid port cleared',()=>cdp.eval(`(${input})?.getAttribute('aria-invalid')==='true'&&(${input})?.value===''`));await noNew()
  await fill('0x7f000001');await click(go,1,'Reject numeric shorthand');await wait('ambiguous address rejected',()=>cdp.eval(`(${input})?.getAttribute('aria-invalid')==='true'&&(${input})?.value===''`));await noNew()
  for(const bad of ['ssh://::1:22','ssh://[::1%1]:22','ssh://[::1]:65536','ssh://[::1]:22/drop']){
   await fill(bad);await key('Enter','Enter',13);await wait('malformed IPv6 visibly rejected',()=>cdp.eval(`(${input})?.getAttribute('aria-invalid')==='true'&&!!document.querySelector('.workspace-address-form [role=alert]')?.textContent`));await noNew()
  }
  // Real native clipboard paste: single-line HTML can normalize CR/LF before
  // the parser. Either it is rejected, or canonical endpoint is reviewed;
  // under no circumstances may paste or the first submit open a peer.
  await clipboard('ssh://127.0.0.1:\r\n'+info.ports.B);await click(input);await key('v','KeyV',86,2)
  const pasted=await wait('actual multiline clipboard paste',()=>cdp.eval(`(${input})?.value||null`))
  await noNew();assert.equal(await recent(),beforeRecent)
  if(pasted===endpoint){await click(go,1,'Review normalized paste');await native('Inspect');await noNew();await native('Cancel');await noNew();ev.steps.push({paste:'canonical-confirmed-then-cancelled',noConnect:true})}
  else{assert.ok(/\s/.test(pasted),'unexpected noncanonical clipboard transformation');await click(go,1,'Reject multiline paste');await wait('invalid paste rejected',()=>cdp.eval(`(${input})?.getAttribute('aria-invalid')==='true'`));await noNew();ev.steps.push({paste:'rejected',noConnect:true})}
  await key('Escape','Escape',27);await wait('Esc closes address',()=>cdp.eval(`!(${input})`));await noNew()
  await open();await fill(endpoint);await click(go,2,'Double submit');await native('Inspect');await noNew();await native('Cancel')
  // No renderer refocus/click between real native dismissal and trusted Escape.
  // Capture immediately, after 100 ms and after 300 ms to catch queued focus timers.
  await nativeCancelFocus('Double submit');await keyWitnessStart();await key('Escape','Escape',27);const cancelEscape=await keyWitnessEnd(true);await wait('native Cancel followed by Escape closes address',()=>cdp.eval(`!(${input})`));await noNew()
  assert.equal(await recent(),beforeRecent);assert.ok((await readFile(configFile)).equals(before));ev.steps.push({nativeCancelEscape:{...cancelEscape,editorClosed:true,extraPeerTX:0}})
  // Separate normal editor Cancel and positive control: a deliberate terminal
  // click must still send exactly one Escape to A, even with the form visible.
  await open();await click(cancel,1,'Editor Cancel');await wait('editor Cancel closes address',()=>cdp.eval(`!(${input})`));await noNew()
  await open();await fill(endpoint);await wait('old A terminal rendered',()=>cdp.eval(`!!(${aPane})`));await click(`(${aPane})?.querySelector('.xterm-screen')`,1,'Deliberate A terminal click');await wait('real A terminal focus',()=>activeTerminal(aPane))
  await keyWitnessStart();await key('Escape','Escape',27);const deliberateEscape=await keyWitnessEnd(false)
  expectedA1=Buffer.from([0x1b]);await wait('old A receives exactly deliberate Escape',async()=>tx((await snapshot()).A1).equals(expectedA1));await noNew();assert.ok(await cdp.eval(`!!(${input})`));ev.steps.push({deliberateTerminalEscape:{...deliberateEscape,drainHex:'1b',bytes:1,editorStillVisible:true,unexpectedTX:0}})
  await click(cancel,1,'Editor Cancel after deliberate terminal Escape');await open();await fill(endpoint);await key('Enter','Enter',13);await native('Inspect');await noNew();await native('Connect')
  await wait('one exact B peer',async()=>JSON.stringify(await ids())==='["A1","B1"]');await waitBHost()
  // Retain bounded class-only focus transitions across actual credential dialogs.
  // No focus is injected: automatic B focus remains an independent strict gate.
  await cdp.eval(`(()=>{const start=performance.now(),events=[];const classify=e=>!e?'none':e===document.body?'body':e.matches?.('.xterm-helper-textarea')?'terminal':e.matches?.('input[type=password]')?'password-input':e.closest?.('ngb-modal-window')?'modal':e.closest?.('.workspace-address-form')?'address':'other-control';const sample=(type,e)=>{if(events.length<64)events.push({ms:Math.round(performance.now()-start),type,role:classify(e),modal:!!document.querySelector('ngb-modal-window'),active:classify(document.activeElement)});};const focus=e=>sample(e.type,e.target);document.addEventListener('focusin',focus,true);document.addEventListener('focusout',focus,true);window.__wdAddrBFocusTrace={events,sample,finish(){document.removeEventListener('focusin',focus,true);document.removeEventListener('focusout',focus,true);return events}};sample('before-host-key-confirm',document.activeElement);return true})()`)
  await click(text('ngb-modal-window button','Accept just this once'),1,'Accept exact B host key once')
  await wait('actual password prompt',()=>cdp.eval(`!!document.querySelector('ngb-modal-window input[type=password]')`));const pending=(await snapshot()).B1;assert.ok(!pending.events.includes('password-auth')&&!pending.events.includes('shell'))
  await click(q('ngb-modal-window input[type=password]'));await cdp.call('Input.insertText',{text:password});await click(text('ngb-modal-window button','OK'),1,'Explicit password')
  await wait('real B shell and RX',async()=>{const b=(await snapshot()).B1;return b?.events.includes('ready-sent')&&b.rx>=3})
  await noTX();assert.deepEqual(await ids(),['A1','B1'])
  const bPane=`[...document.querySelectorAll('tab-body.active ssh-tab')].find(e=>e.querySelector('.xterm-rows')?.textContent.includes('WD_RX_B1_'))`
  await wait('real rendered B marker',()=>cdp.eval(`!!(${bPane})`));
  // A native modal can restore focus on its deferred timer; give automatic
  // focus at most 1.5s to settle. No click, key, focus() or connection retry.
  const focusStarted=Date.now(),focusSamples=[];let bFocusedOnConnect=false
  while(Date.now()-focusStarted<=1500){
   const observed=await cdp.eval(`(()=>{const a=document.activeElement,b=(${bPane});window.__wdAddrBFocusTrace.sample('natural-sample',a);return {focused:!!b&&a===b.querySelector('.xterm-helper-textarea'),oldA:[...document.querySelectorAll('ssh-tab')].some(e=>e.querySelector('.xterm-rows')?.textContent.includes('WD_RX_A1_')&&a===e.querySelector('.xterm-helper-textarea')),modal:!!document.querySelector('ngb-modal-window'),body:a===document.body}})()`)
   const atMs=Date.now()-focusStarted;focusSamples.push({atMs,...observed});if(observed.focused&&atMs<=1500){bFocusedOnConnect=true;break};await delay(Math.min(100,Math.max(0,1500-atMs)))
  }
  ev.bNaturalFocus={limitMs:1500,automatic:bFocusedOnConnect,samples:focusSamples,events:await cdp.eval(`window.__wdAddrBFocusTrace.finish()`)}
  await noTX()
  const bRecent=await recent(),bConfig=await readFile(configFile)
  await open();const addressPrefillB=await prefill(endpoint)
  await noTX();assert.deepEqual(await ids(),['A1','B1'])
  await click(cancel,1,'RC30 Cancel current B prefill');await wait('B prefill Cancel closes editor',()=>cdp.eval(`!(${input})`))
  await noTX();assert.deepEqual(await ids(),['A1','B1']);assert.equal(await recent(),bRecent);assert.ok((await readFile(configFile)).equals(bConfig))
  Object.assign(ev.rc30AddressPrefill,{B:addressPrefillB,BZeroTX:true,cancelNoConnect:true,BConfigUnchanged:true,BRecentUnchanged:true})
await click(`(${bPane})?.querySelector('.xterm-screen')`,1,'Deliberate B terminal click');await wait('B focus',()=>activeTerminal(bPane))
  await cdp.call('Input.insertText',{text:nonce});await wait('exact deliberate B nonce echoed',async()=>{const b=(await snapshot()).B1;return b?.events.includes('explicit-nonce-echo')&&tx(b).equals(Buffer.from(nonce))})
  await wait('visible B echo',()=>cdp.eval(`(${bPane})?.querySelector('.xterm-rows')?.textContent.includes(${js('WD_ECHO:'+nonce)})`))
  await delay(350);const after=await snapshot();assert.ok(tx(after.A1).equals(expectedA1));assert.ok(tx(after.B1).equals(Buffer.from(nonce)));assert.ok(after.A1.rx>beforeRX&&!after.A1.closed)
  // Approved ordinary Quick connect may write recent session history; the
  // address entry must never persist raw credential text or a fake profile.
  const recentData=JSON.parse(await recent()||'[]'),entry=recentData.find(x=>x.name===endpoint)
  assert.deepEqual(entry,{type:'ssh',name:endpoint,options:{host:'127.0.0.1',port:info.ports.B,algorithms:{},input:{},recording:{}}})
  assert.ok((await readFile(configFile)).equals(before),'ordinary address connection unexpectedly modified config')
  ev.steps.push({approvedExactOne:true,hostKeyPrompt:true,passwordPrompt:true,oldPeerLive:true,oldPeerTX:0,oldPeerTotalTX:expectedA1.length,deliberateOldPeerTXHex:expectedA1.toString('hex'),bFocusedOnConnect,explicitNonceBytes:Buffer.byteLength(nonce),exactEcho:true,recentSanitized:true,configUnchanged:true})
  await save('address-approved-echo.png')
  await click(text('tab-body.active ssh-tab terminal-toolbar button','Disconnect'),1,'Close B');await wait('B native closed',async()=> (await snapshot()).B1.closed)
  // Independent IPv6-only TCP listener on ::1; no mapped IPv4 fallback.
  const ipv6='ssh://[::1]:'+info.ports.C
  const prevRecent=await recent(),prevConfig=await readFile(configFile)
  const unchangedPeers=async()=>{await delay(250);const s=await snapshot();assert.deepEqual(Object.keys(s).sort(),['A1','B1']);assert.ok(tx(s.A1).equals(expectedA1)&&tx(s.B1).equals(Buffer.from(nonce)));assert.equal(s.B1.closed,true)}
  await open();await fill(ipv6);await click(go,1,'IPv6 review');await native('Inspect',ipv6);await unchangedPeers();await native('Cancel',ipv6);await unchangedPeers()
  assert.equal(await recent(),prevRecent);assert.ok((await readFile(configFile)).equals(prevConfig))
  await click(cancel,1,'Close cancelled IPv6 editor');await open();await fill(ipv6);await key('Enter','Enter',13)
  await native('Inspect',ipv6);await unchangedPeers();await native('Connect',ipv6)
  await wait('exact isolated IPv6 C1 accepted',async()=>JSON.stringify(await ids())==='["A1","B1","C1"]');await waitBHost('C1')
  await click(text('ngb-modal-window button','Accept just this once'),1,'Accept exact C IPv6 key')
  await wait('C real password prompt',()=>cdp.eval(`!!document.querySelector('ngb-modal-window input[type=password]')`));const pendingC=(await snapshot()).C1;assert.ok(!pendingC.events.includes('password-auth')&&!pendingC.events.includes('shell'))
  await click(q('ngb-modal-window input[type=password]'));await cdp.call('Input.insertText',{text:password});await click(text('ngb-modal-window button','OK'),1,'Explicit C password')
  const cPane=`[...document.querySelectorAll('tab-body.active ssh-tab')].find(e=>e.querySelector('.xterm-rows')?.textContent.includes('WD_RX_C1_'))`
  await wait('C ready and rendered IPv6 marker',async()=>{const c=(await snapshot()).C1;return c?.events.includes('ready-sent')&&c.rx>=3&&await cdp.eval(`!!(${cPane})`)})
  assert.equal(tx((await snapshot()).C1).length,0)
  await open();const ipv6Prefill=await prefill(ipv6);await click(cancel,1,'Cancel IPv6 prefill')
  await click(`(${cPane})?.querySelector('.xterm-screen')`,1,'Deliberate C terminal click');await wait('C terminal focus',()=>activeTerminal(cPane))
  await cdp.call('Input.insertText',{text:nonce});await wait('exact deliberate C nonce echoed',async()=>{const c=(await snapshot()).C1;return c?.events.includes('explicit-nonce-echo')&&tx(c).equals(Buffer.from(nonce))})
  await wait('visible C IPv6 echo',()=>cdp.eval(`(${cPane})?.querySelector('.xterm-rows')?.textContent.includes(${js('WD_ECHO:'+nonce)})`))
  const cEntry=JSON.parse(await recent()||'[]').find(x=>x.name===ipv6)
  assert.deepEqual(cEntry,{type:'ssh',name:ipv6,options:{host:'::1',port:info.ports.C,algorithms:{},input:{},recording:{}}})
  assert.ok((await readFile(configFile)).equals(prevConfig))
  ev.rc32IPv6={independentIPv6OnlyLoopback:true,defaultCancelNoPeer:true,exactHostKey:true,passwordPrompt:true,exactEcho:true,canonicalRecent:true,prefill:ipv6Prefill,configUnchanged:true}
  await save('address-approved-ipv6-echo.png');await click(text('tab-body.active ssh-tab terminal-toolbar button','Disconnect'),1,'Close C');await wait('C native closed',async()=>(await snapshot()).C1.closed)
  const badge=`(()=>{const g=${text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-A')};return g?.nextElementSibling?.querySelector('button.profile-open-switch')})()`
  await click(badge,1,'Select old A');await click(text('tab-body.active ssh-tab terminal-toolbar button','Disconnect'),1,'Close A')
  await wait('all three isolated peers closed',async()=>{const a=await snapshot();return Object.keys(a).length===3&&Object.values(a).every(v=>v.closed)})
  const final=await snapshot();assert.ok(tx(final.A1).equals(expectedA1));assert.ok(tx(final.B1).equals(Buffer.from(nonce)));assert.ok(tx(final.C1).equals(Buffer.from(nonce)));ev.pass=true;ev.zeroUnexpectedTX=true
  if(evidenceDir)await writeFile(join(evidenceDir,'address-entry-gui.json'),JSON.stringify(ev,null,2))
  return ev
 }catch(err){ev.failure=String(err?.message??err).replaceAll(password,'[redacted]').replaceAll(nonce,'[nonce]');try{ev.failureState=await cdp.eval(`(()=>{const e=${input};return {inputPresent:!!e,active:document.activeElement?.getAttribute('aria-label')==='SSH host address',invalid:e?.getAttribute('aria-invalid')??null,length:e?.value?.length??null}})()`)}catch{};if(evidenceDir)await writeFile(join(evidenceDir,'address-entry-gui.json'),JSON.stringify(ev,null,2));throw err}
 finally{await writeFile(control,'STOP')}
}
