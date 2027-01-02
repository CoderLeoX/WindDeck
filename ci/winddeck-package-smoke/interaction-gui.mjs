import {verifyRC35FloatingSidebar,prepareRC35LayoutRestart} from './rc35-36-layout-native.mjs'
import {verifyRC33Clipboard} from './rc33-clipboard-native.mjs'
import {verifyRC34AutoHide} from './rc34-autohide-native.mjs'
import {verifyRC34Search} from './rc34-search-native.mjs'
import {verifyRC33OneKey} from './rc33-onekey-native.mjs'
import {verifyRC28QuickBarMultiline} from './rc28-quickbar-multiline-native.mjs'
import {verifyRC26QuickBarRemove} from './rc26-quickbar-remove-native.mjs'
import {verifyRC25QuickBarModify} from './rc25-quickbar-modify-native.mjs'
import assert from 'node:assert/strict'
import {poll,delay} from './smoke-lib.mjs'
import {writeFile,readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {verifyRC24SavedLayout} from './rc24-saved-layout-gui.mjs'
import {prepareRC25NavigatorCatalog,verifyRC25Navigator} from './rc25-navigator-gui.mjs'
import {verifyRC26TabDrag} from './rc26-tab-drag-native.mjs'
import {verifyRC28WindTermImport} from './rc28-windterm-import-native.mjs'
const js=JSON.stringify
const visible='e=>!!e&&e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden"'
export async function verifyInteractionGui(cdp,{status,control,app,exe,run,nonce,evidenceDir,recordingDir,password,configFile,hostFocusOnly=false}){
 const evidence={pass:false,checks:{},syntheticLoopbackOnly:true,physicalDevice:false}
 const q=s=>`document.querySelector(${js(s)})`
 const text=(s,t)=>`[...document.querySelectorAll(${js(s)})].find(e=>(${visible})(e)&&e.textContent.trim()===${js(t)})`
 const row=s=>`(()=>{const g=${text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-'+s)};const e=g?.nextElementSibling;return e?.matches('.profile-row')&&e.querySelector('.no-wrap')?.textContent.trim()==='WD-RC8-SAME'?e:null})()`
 const inner=(expr,s)=>`(${expr})?.querySelector(${js(s)})`
 const badge=s=>inner(row(s),'button.profile-open-switch')
 const launch=s=>inner(row(s),'a.tree-item')
 const point=expr=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled)return null;const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
 const wait=(label,fn,timeout=20000)=>poll(fn,timeout,100).catch(e=>{throw Error(label+': '+e.message)})
 async function click(expr,count=1){const p=await wait('visible UI target',()=>point(expr));await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none'});for(let n=1;n<=count;n++){await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:n});await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:n})}}
 async function key(k,code,num,modifiers=0,textValue){const down={type:textValue?'keyDown':'rawKeyDown',key:k,code,windowsVirtualKeyCode:num,modifiers};if(textValue)down.text=textValue;await cdp.call('Input.dispatchKeyEvent',down);await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num,modifiers})}
 async function command(label){await click(text('.workspace-menubar button.workspace-menu-button','Tools'));await click(text('.workspace-menubar .dropdown-menu.show button','Commands'));await wait('actual command palette',()=>cdp.eval(`!!document.querySelector('selector-modal input.form-control')`));await cdp.eval(`(()=>{const e=document.querySelector('selector-modal input.form-control');e.focus();return document.activeElement===e})()`);await cdp.call('Input.insertText',{text:label});await click(text('selector-modal a.list-group-item .title',label));await wait('command palette closed',()=>cdp.eval(`!document.querySelector('selector-modal')`))}
 const counts=()=>cdp.eval(`(()=>{const f=s=>{const e=s;return e?{n:Number(e.querySelector('.profile-open-count')?.textContent),active:e.getAttribute('aria-current')==='true'}:{n:0,active:false}};return {A:f(${badge('A')}),B:f(${badge('B')})}})()`)
 const n=(a,b)=>wait('saved profile pane counts '+a+'/'+b,async()=>{const x=await counts();return x.A.n===a&&x.B.n===b?x:false})
 const connections=async()=>Object.keys((await status())?.sessions??{}).sort()
 const tx=async s=>Buffer.from((await status())?.sessions?.[s]?.tx??'','base64')
 const rx=async s=>(await status())?.sessions?.[s]?.rx??0
 async function ready(s){await wait('real SSH ready '+s,async()=>{const prompt=await cdp.eval(`(()=>{const e=document.querySelector('ngb-modal-window input[type=password]');return !!e&&e.getClientRects().length>0})()`);if(prompt){await click(q('ngb-modal-window input[type=password]'));await cdp.call('Input.insertText',{text:password});await key('Enter','Enter',13)}const x=(await status())?.sessions?.[s];return x?.events?.includes('ready-sent')&&x.rx>=3&&!x.closed},30000)}
 async function exact(s,b){await wait('exact peer TX '+s,async()=>(await tx(s)).equals(b));await delay(250);assert.ok((await tx(s)).equals(b),'extra peer TX '+s)}
 const activePane=`(()=>{const e=document.activeElement?.closest('ssh-tab');if(e&&(${visible})(e))return e;return [...document.querySelectorAll('tab-body.active ssh-tab')].find(x=>(${visible})(x)&&x.closest('.focused'))??[...document.querySelectorAll('tab-body.active ssh-tab')].find(${visible})})()`
 const marker=s=>`WD_RX_${s}_`
 const pane=s=>`[...document.querySelectorAll('ssh-tab')].find(e=>(${visible})(e)&&e.querySelector('.xterm-rows')?.textContent.includes(${js(marker(s))}))`
 const viewport=s=>cdp.eval(`(()=>{const e=${pane(s)};const v=e?.querySelector('.xterm-viewport');const rows=e?.querySelector('.xterm-rows');if(!v||!rows)return null;const m=[...rows.textContent.matchAll(/WD_RX_[AB][0-9]+_([0-9]+)/g)];return {top:v.scrollTop,last:v.scrollHeight-v.clientHeight,first:m[0]?.[0]??null,lastSequence:m.length?Number(m.at(-1)[1]):null}})()`)
 const focused=()=>cdp.eval(`(()=>{const e=${activePane};const m=e?.querySelector('.xterm-rows')?.textContent.match(/WD_RX_([AB][0-9]+)_/);return m?.[1]??null})()`)
 const focusS=s=>wait('focus actual SSH pane '+s,async()=>(await focused())===s)
 async function select(s,want){await click(badge(s));if(want)await focusS(want)}
 async function focusTextarea(s){const e=inner(pane(s),'.xterm-helper-textarea');await wait('focus actual xterm '+s,()=>cdp.eval(`(()=>{const e=${e};if(!e)return false;e.focus();return document.activeElement===e})()`))}
 async function rawFiles(){const names=(await readdir(recordingDir)).filter(x=>x.endsWith('.raw'));return Promise.all(names.map(name=>readFile(join(recordingDir,name))))}
 async function assertRxThrough(s,count){await wait('RX file through sequence '+s+'/'+count,async()=>{const all=await rawFiles();const x=all.find(b=>b.includes(Buffer.from(marker(s)+'00001')));if(!x||!x.includes(Buffer.from(marker(s)+String(count).padStart(5,'0'))))return false;for(let i=1;i<=count;i++)assert.ok(x.includes(Buffer.from(marker(s)+String(i).padStart(5,'0')+'\r\n')),'missing raw RX sequence '+s+'/'+i);return true},15000)}
 async function shot(name){if(evidenceDir){await cdp.call('Page.enable');const r=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});const b=Buffer.from(r.data,'base64');assert.ok(b.length>1000&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await writeFile(join(evidenceDir,name),b)}}
 async function clipboard(value){const b64=Buffer.from(value).toString('base64');const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+b64+"'));[Windows.Forms.Clipboard]::SetText($s);[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText()))"],{windowsHide:true,timeout:10000});assert.equal(stdout.trim(),b64)}
 const keyLetter=letter=>key(letter,'Key'+letter.toUpperCase(),letter.toUpperCase().charCodeAt(0),0,letter)
 try{
  await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setSize(1280,800);return true})()`)
  await prepareRC25NavigatorCatalog(cdp,{wait,click,text})
  await wait('two same-name saved profiles in separate groups',()=>cdp.eval(`!!(${row('A')})&&!!(${row('B')})`));await n(0,0)
  if(hostFocusOnly){
   assert.deepEqual(await connections(),[])
   await click(launch('A'),2);await ready('A1');await n(1,0);await focusS('A1')
   await click(launch('B'));await key('Enter','Enter',13);await ready('B1');await n(1,1);await focusS('B1')
   await select('A','A1');await focusS('A1')
   const a='A1',b='B1',live=[a,b],prior=[],priorTx={},expected={A1:Buffer.alloc(0),B1:Buffer.alloc(0)}
   const treeSearch=q('profile-tree input[placeholder="Search sessions"]')
   const witness=async()=>{for(const k of live){assert.equal((await status()).sessions[k].closed,false);await exact(k,expected[k])}assert.deepEqual(await connections(),[...live].sort())}
   const add=(keys,bytes)=>{for(const k of keys)expected[k]=Buffer.concat([expected[k],Buffer.from(bytes)])}
   const clipboardRead=async(timeout=10000)=>{const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout});return Buffer.from(stdout.trim(),'base64').toString('utf8')}
   await witness()
   // Preserve the old real local Copy/Backspace check; strengthen it with
   // exact local ownership and a genuine bounded OS host blur/focus cycle.
   const localProof={samples:[],native:null,windowEvents:[],backspaceEvents:[],terminalKeyEvents:[],clipboardExact:false,zeroTX:false}
   evidence.rc24LocalFormHostFocus=localProof
   await dockTrustedClick(treeSearch,'RC24 actual local session search before clipboard')
   assert.equal(await cdp.eval(`(()=>{const e=${treeSearch};if(!e||document.activeElement!==e||!e.getClientRects().length)return false;window.__wdLocalFormOwner=e;return true})()`),true)
   const local=()=>cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;return {same:e===${treeSearch}&&!!e?.isConnected,visible:!!e?.getClientRects().length&&!e.closest('[inert]'),focused:document.activeElement===e,documentFocused:document.hasFocus(),value:e?.value,start:e?.selectionStart,end:e?.selectionEnd}})()`)
   const selectedLocal=async phase=>{const s=await local();localProof.samples.push({phase,...s});assert.ok(s.same&&s.visible&&s.focused&&s.documentFocused&&s.value==='RC24_FORM'&&s.start===0&&s.end==='RC24_FORM'.length,'Unsafe local form focus; no Backspace dispatched: '+phase+' '+JSON.stringify(s));return s}
   await cdp.call('Input.insertText',{text:'RC24_FORM'});await key('a','KeyA',65,2)
   await selectedLocal('before-local-copy');await key('c','KeyC',67,2)
   assert.equal(await clipboardRead(),'RC24_FORM');localProof.clipboardExact=true
   await selectedLocal('after-native-clipboard-read');await witness()
   assert.equal(await cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;if(!e||document.activeElement!==e)return false;window.__wdHostFocusEvents=[];window.__wdHostFocusListen=ev=>{if(ev.target===window)window.__wdHostFocusEvents.push({type:ev.type,trusted:ev.isTrusted,documentFocused:document.hasFocus(),localStillMounted:e.isConnected})};for(const k of ['blur','focus'])window.addEventListener(k,window.__wdHostFocusListen);return true})()`),true)
   try{
    let stdout
    try{({stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc24-local-form-native-focus.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe],{windowsHide:true,timeout:25000}))}
    catch(err){
     // Persist only the helper's bounded numeric HWND/PID/phase records.
     // The outer sanitized diagnostics intentionally omit unrelated stderr.
     localProof.nativeFailurePhases=String(err?.stderr??'').split(/\r?\n/).filter(x=>x.startsWith('FOCUS_PHASE ')).slice(0,32).map(x=>JSON.parse(x.slice('FOCUS_PHASE '.length)))
     if(evidenceDir)await writeFile(join(evidenceDir,'rc24-local-form-focus-diagnostic.json'),JSON.stringify(localProof.nativeFailurePhases,null,2))
     throw err
    }
    localProof.native=JSON.parse(stdout.trim());const f=localProof.native;assert.ok(f.pass&&f.exactAppBefore&&f.temporaryOwned&&f.actualOwnForeground&&f.exactAppAfter&&f.nativeFocusInterruption&&f.distinctTemporary&&f.temporaryDisposed&&f.appForegroundAfterCleanup&&f.ownerPid===app.pid&&f.temporaryPid!==f.targetPid)
    const phases=f.nativePhases;assert.ok(Array.isArray(phases)&&phases.length>=6&&phases.every(x=>!x.phase.endsWith('-unexpected')),'Exact native own-window phase diagnostics missing')
    const first=phases[0],held=phases.find(x=>x.phase==='own-temporary-held'),closed=phases.find(x=>x.phase==='own-temporary-close-request'),returned=phases.find(x=>x.phase==='own-app-return-after-dispose'),last=phases.at(-1)
    assert.ok(first.phase==='initial-exact-app'&&first.exactApp&&first.currentPid===f.targetPid&&held?.exactTemporary&&held.currentPid===f.temporaryPid&&closed?.exactTemporary&&closed.currentHwnd===held.currentHwnd&&closed.method==='dispose-own-foreground'&&returned?.exactApp&&returned.currentPid===f.targetPid&&last.phase==='final-observed-foreground'&&last.exactApp&&last.currentHwnd===first.currentHwnd&&last.currentPid===f.targetPid,'Native foreground ownership phases do not prove exact return')
    await wait('genuine renderer host blur and subsequent focus',()=>cdp.eval(`(()=>{const a=window.__wdHostFocusEvents,b=a.findIndex(x=>x.type==='blur'&&x.trusted);return b>=0&&a.slice(b+1).some(x=>x.type==='focus'&&x.trusted)})()`))
    await selectedLocal('immediate-after-owned-host-return');await delay(350);await selectedLocal('stable-350ms-after-owned-host-return')
   }finally{localProof.windowEvents=await cdp.eval(`(()=>{for(const k of ['blur','focus'])window.removeEventListener(k,window.__wdHostFocusListen);return window.__wdHostFocusEvents??[]})()`)}
   const hostBlur=localProof.windowEvents.findIndex(e=>e.type==='blur'&&e.trusted&&e.localStillMounted);assert.ok(hostBlur>=0&&localProof.windowEvents.slice(hostBlur+1).some(e=>e.type==='focus'&&e.trusted&&e.localStillMounted&&e.documentFocused));await witness()
   // A lost local owner must fail before a key can ever reach the peer.
   await selectedLocal('exact-pre-backspace');assert.equal(await cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;if(!e||document.activeElement!==e)return false;window.__wdFormBackspace=[];window.__wdFormBackspaceListen=ev=>{if(ev.code==='Backspace')window.__wdFormBackspace.push({type:ev.type,trusted:ev.isTrusted,target:ev.target===e,repeat:ev.repeat})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdFormBackspaceListen,true);return true})()`),true)
   try{await key('Backspace','Backspace',8)}finally{localProof.backspaceEvents=await cdp.eval(`(()=>{for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdFormBackspaceListen,true);return window.__wdFormBackspace})()`)}
   assert.deepEqual(localProof.backspaceEvents,[{type:'keydown',trusted:true,target:true,repeat:false},{type:'keyup',trusted:true,target:true,repeat:false}])
   await wait('RC24 form cleared',()=>cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;return e===${treeSearch}&&e.isConnected&&document.activeElement===e&&e.value===''})()`));localProof.cleared=await local();await witness();localProof.zeroTX=true
   // A new intentional terminal click must still transfer focused ownership
   // and exactly one fresh ordinary byte, only to this intended synthetic A.
   await dockTrustedClick(inner(pane(a),'.xterm-screen'),'RC24 genuine explicit focus after local form safety proof')
   assert.equal(await cdp.eval(`(()=>{const e=(${pane(a)})?.querySelector('.xterm-helper-textarea');if(!e||document.activeElement!==e)return false;window.__wdFormTerminalQ=[];window.__wdFormTerminalQListen=ev=>{if(ev.code==='KeyQ')window.__wdFormTerminalQ.push({type:ev.type,trusted:ev.isTrusted,target:ev.target===e,repeat:ev.repeat})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdFormTerminalQListen,true);return true})()`),true)
   const freshExpected=Buffer.concat([expected[a],Buffer.of(0x71)]);const priorA=expected[a].length
   try{await keyLetter('q')}finally{localProof.terminalKeyEvents=await cdp.eval(`(()=>{for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdFormTerminalQListen,true);return window.__wdFormTerminalQ})()`)}
   assert.deepEqual(localProof.terminalKeyEvents,[{type:'keydown',trusted:true,target:true,repeat:false},{type:'keyup',trusted:true,target:true,repeat:false}]);await exact(a,freshExpected);for(const k of live.filter(k=>k!==a))await exact(k,expected[k]);for(const k of prior)await exact(k,priorTx[k])
   const got=await tx(a);localProof.freshTerminal={target:a,deltaHex:got.subarray(priorA).toString('hex'),bytes:got.length-priorA,otherPeersUnchanged:true};add([a],[0x71]);await witness()
   evidence.checks.rc24NativeLocalFormHostRefocusNoUnintendedTx=true

   await select('A',a);await command('Close focused pane');await wait('isolated A peer closed',async()=>(await status()).sessions[a].closed)
   await select('B',b);await command('Close focused pane');await wait('isolated B peer closed',async()=>(await status()).sessions[b].closed);await n(0,0)
   await exact(a,Buffer.of(0x71));await exact(b,Buffer.alloc(0));assert.deepEqual(await connections(),[a,b]);assert.ok(Object.values((await status()).sessions).every(x=>x.closed))
   evidence.hostFocusWire={A1:(await tx(a)).toString('hex'),B1:(await tx(b)).length,allOwnedPeersClosed:true};evidence.hostFocusOnly=true;evidence.pass=true
   await shot('rc35-native-host-focus-isolated.png')
   if(evidenceDir)await writeFile(join(evidenceDir,'interaction-gui.json'),JSON.stringify(evidence,null,2))
   return evidence
  }

  await click(launch('A'));await delay(250);assert.deepEqual(await connections(),[],'single click unexpectedly launches saved session')
  await click(launch('A'),2);await ready('A1');await n(1,0);await focusS('A1')
  await click(launch('B'));await key('Enter','Enter',13);await ready('B1');await n(1,1);await focusS('B1')
  let x=await counts();assert.ok(!x.A.active&&x.B.active)
  const before=await connections();const a0=await tx('A1'),b0=await tx('B1');await select('A','A1');x=await counts();assert.ok(x.A.active&&!x.B.active);assert.deepEqual(await connections(),before);await exact('A1',a0);await exact('B1',b0)
  evidence.checks.sameNameDifferentID=true;evidence.checks.singleClickNoConnection=true;evidence.checks.doubleClickEnterRealLaunch=true;evidence.checks.badgeNoConnectionOrTX=true
  await click(q('.workspace-toolbar button[aria-label="Split to the right"]'));await ready('A2');await n(2,1);await focusS('A2');await select('A','A1');await select('A','A2');await select('A','A1');assert.deepEqual(await connections(),['A1','A2','B1']);let a1base=await tx('A1');const a2base=await tx('A2');await exact('A1',a0);await exact('B1',b0)
  evidence.checks.exactSplitPaneCycling=true;await shot('rc8-saved-pane-focus.png')
  // RC13 current session address/Locate: same-name profiles, exact saved
  // identity, current split leaf and real scroll. No connection or save.
  const addressText=q('.workspace-address-text')
  const locateButton=q('.workspace-address-locate')
  const expectedAddress=g=>'SSH / WD-RC8-GROUP-'+g+' / WD-RC8-SAME'
  const savedRow=g=>q('.profile-row[data-saved-profile-id="ssh:custom:wd-rc8-'+g+'"][data-saved-profile-type="ssh"]')
  const groupRow=g=>text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-'+g)
  const awaitAddress=g=>wait('exact current saved session breadcrumb '+g,()=>cdp.eval(`(${addressText})?.textContent.trim()===${js(expectedAddress(g))}&&(${addressText})?.getAttribute('title')===${js(expectedAddress(g))}`))
  const locateDisabled=want=>wait('Locate disabled='+want,()=>cdp.eval(`(${locateButton})?.disabled===${want}`))
  const beforeLocatorPeers=await connections(),beforeLocatorTx=Object.fromEntries(await Promise.all(beforeLocatorPeers.map(async k=>[k,await tx(k)])))
  await awaitAddress('A');await focusS('A1')
  await select('A','A2');await awaitAddress('A')
  await select('B','B1');await awaitAddress('B')
  await select('A','A1');await awaitAddress('A');await locateDisabled(false)
  assert.equal(await cdp.eval(`!!(${savedRow('A')})&&!!(${savedRow('B')})`),true)
  // Use a shorter real window to guarantee that wheel scrolling can move
  // A offscreen, rather than assuming the 800px viewport has enough overflow.
  await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,520);return true})()`)
  await wait('short viewport with visible saved tree',()=>cdp.eval('innerHeight<550&&!!document.querySelector("profile-tree")'))
  async function ensureGroupVisible(g){
   await wait('group row actual visible hit '+g,()=>cdp.eval(`(()=>{const e=${groupRow(g)};if(!e)return false;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`))
  }
  // Collapse A (explicit ordinary tree action), then locate the exact saved
  // A row while A1 is active. B remains expanded despite identical name.
  await ensureGroupVisible('A');await click(groupRow('A'))
  await wait('exact saved A row collapsed, B remains',()=>cdp.eval(`!(${savedRow('A')})&&!!(${savedRow('B')})&&(${groupRow('A')})?.getAttribute('aria-expanded')==='false'`))
  const beforeLocateConfig=await readFile(configFile),beforeLocateCollapse=await cdp.eval('localStorage.profileGroupCollapsed')
  // Real wheel input scrolls the tree down; the locator must reveal A rather
  // than leave the row clipped or focus/start a terminal.
  const treePoint=await wait('actual scrollable session tree point',()=>point(q('profile-tree .profile-tree')))
  await cdp.call('Input.dispatchMouseEvent',{...treePoint,type:'mouseWheel',deltaX:0,deltaY:2200})
  await wait('tree actually scrolled A header and its next row offscreen',()=>cdp.eval(`(()=>{const g=${groupRow('A')},t=document.querySelector('profile-tree .profile-tree');return !!g&&!!t&&t.scrollTop>10&&g.getBoundingClientRect().bottom+30<t.getBoundingClientRect().top})()`))
  const beforeScroll=await cdp.eval(`document.querySelector('profile-tree .profile-tree').scrollTop`)
  const locateHit=await wait('enabled Locate actual hit-test',()=>cdp.eval(`(()=>{const e=${locateButton};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;window.__wdLocateTrusted=null;e.addEventListener('click',event=>{window.__wdLocateTrusted={trusted:event.isTrusted,within:e.contains(event.target)}},{once:true});return {x,y}})()`))
  await cdp.call('Input.dispatchMouseEvent',{...locateHit,type:'mouseMoved',button:'none',buttons:0})
  await cdp.call('Input.dispatchMouseEvent',{...locateHit,type:'mousePressed',button:'left',buttons:1,clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...locateHit,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  await wait('trusted Locate click',()=>cdp.eval('window.__wdLocateTrusted?.trusted&&window.__wdLocateTrusted?.within'))
  const located=await wait('exact A saved row expanded and scrolled into actual visible tree',()=>cdp.eval(`(()=>{const a=${savedRow('A')},b=${savedRow('B')},tree=document.querySelector('profile-tree .profile-tree');if(!a||!b||!tree)return null;const r=a.getBoundingClientRect(),t=tree.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.top>=t.top-1&&r.bottom<=t.bottom+1&&a.contains(document.elementFromPoint(x,y))&&a.classList.contains('profile-row-active')?{id:a.dataset.savedProfileId,type:a.dataset.savedProfileType,scrollTop:tree.scrollTop,bStillExpanded:(${groupRow('B')})?.getAttribute('aria-expanded')==='true'}:null})()`))
  assert.equal(located.id,'ssh:custom:wd-rc8-A');assert.equal(located.type,'ssh');assert.equal(located.bStillExpanded,true);assert.ok(located.scrollTop<beforeScroll,'Locate did not reveal scrolled-out exact row')
  assert.equal(await cdp.eval('localStorage.profileGroupCollapsed'),beforeLocateCollapse,'Locate unexpectedly persisted folder preference')
  assert.ok((await readFile(configFile)).equals(beforeLocateConfig),'Locate unexpectedly wrote profile/config')
  await awaitAddress('A');await focusS('A1');assert.deepEqual(await connections(),beforeLocatorPeers);for(const k of beforeLocatorPeers)await exact(k,beforeLocatorTx[k])
  evidence.checks.breadcrumbExactSameNameGroupsAndSplitLeaf=true;evidence.checks.breadcrumbRealLocateExactSavedRowNoSaveOrTx=true;evidence.breadcrumbLocate={beforeScroll,...located}
  await shot('rc13-breadcrumb-located-exact-A.png')
  // Restore ordinary expanded preference via real UI (Locate intentionally
  // did not persist its temporary expansion). Preserve every older gate.
  await ensureGroupVisible('A');await click(groupRow('A'));await wait('A collapsed for preference restore',()=>cdp.eval(`!(${savedRow('A')})`))
  await ensureGroupVisible('A');await click(groupRow('A'));await wait('A explicitly restored expanded',()=>cdp.eval(`!!(${savedRow('A')})`))
  await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`)
  await wait('original full viewport restored before old gates',()=>cdp.eval('innerHeight>740&&!!document.querySelector("profile-tree")'))
  // Search is user-owned; Locate must disable rather than clear it.
  const treeSearch=q('profile-tree input[placeholder="Search sessions"]')
  await click(treeSearch);await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
  await locateDisabled(true);await awaitAddress('A')
  assert.equal(await cdp.eval(`(${treeSearch})?.value`),'WD-RC8-SAME')
  await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
  await wait('user explicitly cleared tree search',()=>cdp.eval(`(${treeSearch})?.value===''&&!!(${savedRow('A')})&&!!(${savedRow('B')})`));await locateDisabled(false)
  await focusTextarea('A1');assert.deepEqual(await connections(),beforeLocatorPeers);for(const k of beforeLocatorPeers)await exact(k,beforeLocatorTx[k])
  evidence.checks.breadcrumbSearchFilterPreserved=true

  // RC14 open-session finder: only existing terminal object identities.
  // Preserve all RC13 saved-search and Locator tests and the original peer bytes.
  async function runOpenSessionFinderGate(){
   const peers=await connections()
   const initialTx=Object.fromEntries(await Promise.all(peers.map(async k=>[k,await tx(k)])))
   const configBefore=await readFile(configFile)
   const finder=q('open-session-finder-modal'),input=q('open-session-finder-modal input')
   const focusToggle=q('.workspace-focus-toggle')
   const orders={}
   for(const [group,session] of [['A','A2'],['B','B1'],['A','A1']]){
    await select(group,session)
    orders[session]=await wait('exact active open row ordinal '+session,()=>cdp.eval(`(()=>{const e=document.querySelector('.open-session-row[aria-current="true"]'),o=e?.querySelector('.open-session-order')?.textContent.trim();return e?.querySelector('.open-session-title')?.textContent.trim()==='WD-RC8-SAME'&&/^\\d+\\/3$/.test(o)?o:null})()`))
   }
   assert.equal(new Set(Object.values(orders)).size,3,'distinct live pane identities need different ordinals')
   const resultRow=o=>`[...document.querySelectorAll('open-session-finder-modal .open-finder-row')].find(e=>e.querySelector('.badge')?.textContent.trim()===${js(o)})`
   const rows=()=>cdp.eval(`[...document.querySelectorAll('open-session-finder-modal .open-finder-row')].map(e=>({title:e.querySelector('.open-finder-title')?.textContent.trim(),order:e.querySelector('.badge')?.textContent.trim(),active:e.getAttribute('aria-current')==='true'}))`)
   async function exactPointerClick(expr,label){
    await cdp.eval(`(()=>{const e=${expr};e?.scrollIntoView({block:'nearest',inline:'nearest'})})()`)
    const stable=async()=>cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)
    const hit=await wait('actual Finder hit '+label,async()=>{const p=await stable();if(!p)return false;await delay(100);const z=await stable();return z&&Math.abs(z.x-p.x)<.5&&Math.abs(z.y-p.y)<.5?z:false})
    await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mouseMoved',button:'none',buttons:0});await delay(100)
    const after=await stable();assert.ok(after&&Math.abs(after.x-hit.x)<.5&&Math.abs(after.y-hit.y)<.5)
    assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e)return false;window.__wdOpenFindClick=null;e.addEventListener('click',ev=>{window.__wdOpenFindClick={trusted:ev.isTrusted,exact:e.contains(ev.target)}},{capture:true,once:true});return true})()`),true)
    await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mousePressed',button:'left',buttons:1,clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
    assert.deepEqual(await wait('trusted Finder click '+label,()=>cdp.eval('window.__wdOpenFindClick')),{trusted:true,exact:true})
   }
   async function openFinder(fromTree=false){
    if(fromTree){await exactPointerClick(q('profile-tree .open-session-finder'),'tree magnifier')}
    else{
     await exactPointerClick(text('.workspace-menubar button.workspace-menu-button','Session'),'Session menu')
     await exactPointerClick(text('.workspace-menubar .dropdown-menu.show button','Find open sessions'),'Find open sessions')
    }
    await wait('native Angular finder and its autofocus',()=>cdp.eval(`(()=>{const e=${input},m=${finder};return !!e&&!!m&&document.activeElement===e&&m.closest('ngb-modal-window')?.classList.contains('show')})()`))
    // Real NgbModal's opening transition may restore focus during the first frame.
    await delay(350)
    await wait('settled Finder input focus',()=>cdp.eval(`document.activeElement===${input}`))
   }
   const closedFinder=()=>wait('Finder modal actually removed',()=>cdp.eval(`!${finder}&&!document.querySelector('ngb-modal-window')`))
   async function findQuery(query,expected){
    await cdp.call('Input.insertText',{text:query})
    await wait('exact Finder query and result count '+expected,async()=>await cdp.eval(`(${input})?.value===${js(query)}`)&&(await rows()).length===expected)
   }
   async function trustedKey(expr,k,num,beforeRelease=async()=>{}){
    assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.focus();if(document.activeElement!==e)return false;window.__wdOpenFindKeys=[];const observe=ev=>window.__wdOpenFindKeys.push({type:ev.type,key:ev.key,trusted:ev.isTrusted,exact:ev.target===e&&document.activeElement===e});e.addEventListener('keydown',observe,{capture:true,once:true});e.addEventListener('keyup',observe,{capture:true,once:true});return true})()`),true)
    await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code:k,windowsVirtualKeyCode:num})
    await delay(80);await beforeRelease()
    await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,windowsVirtualKeyCode:num})
    const events=await wait('two trusted Finder key events '+k,()=>cdp.eval('window.__wdOpenFindKeys?.length===2?window.__wdOpenFindKeys:null'))
    assert.deepEqual(events,['keydown','keyup'].map(type=>({type,key:k,trusted:true,exact:true})))
   }
   const checkNoTX=async()=>{assert.deepEqual(await connections(),peers);for(const s of peers){assert.equal((await status()).sessions[s].closed,false);await exact(s,initialTx[s])}}
   // Preserve the original saved-profile search and its Locator-disabled state.
   await click(treeSearch);await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
   await locateDisabled(true)
   await openFinder()
   assert.deepEqual((await rows()).map(x=>x.order).sort(),Object.values(orders).sort())
   await findQuery('WD-RC8-SAME',3)
   await trustedKey(input,'Enter',13)
   assert.equal((await rows()).length,3,'ambiguous Enter should leave finder open');await focusS('A1')
   await trustedKey(input,'Home',36);await trustedKey(input,'End',35)
   const rowB=resultRow(orders.B1)
   // Keyboard on modal result buttons is not a terminal event either.
   await trustedKey(rowB,'Home',36);await trustedKey(rowB,'End',35)
   await checkNoTX()
   await exactPointerClick(rowB,'B1 exact duplicate ordinal');await closedFinder();await focusS('B1')
   assert.equal(await cdp.eval(`(${treeSearch})?.value`),'WD-RC8-SAME','Finder modified saved-profile search')
   await locateDisabled(true);await checkNoTX()
   await click(treeSearch);await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
   await wait('explicit original search clear',()=>cdp.eval(`(${treeSearch})?.value===''&&!!(${savedRow('A')})&&!!(${savedRow('B')})`));await locateDisabled(false)
   evidence.checks.finderExactDuplicateAndSavedFilterPreserved=true
   // The sidebar search opens the same independent finder. Unique Enter
   // selects on release, then focuses the exact existing split leaf.
   await openFinder(true);await findQuery('WD-RC8-SAME '+orders.A2,1)
   await trustedKey(input,'Enter',13,async()=>{assert.equal(await focused(),'B1','Enter-down must not switch terminal')})
   await closedFinder();await focusS('A2');await checkNoTX()
   evidence.checks.finderSidebarUniqueEnterReleaseExactSplit=true
   // Direct tab-bar route and actual Angular ArrowDown/Up must move
   // modal focus without selecting a live leaf or leaking into the terminal.
   await exactPointerClick(q('.workspace-tab-finder'),'RC21 direct tab-bar finder')
   await wait('RC21 direct finder input focus',()=>cdp.eval(`!!(${finder})&&document.activeElement===${input}`))
   await delay(350)
   const directRows=await rows();assert.equal(directRows.length,3)
   const directFocus=()=>cdp.eval(`document.activeElement?.querySelector('.badge')?.textContent.trim()`)
   await key('ArrowDown','ArrowDown',40);await wait('RC21 first row focus',async()=>await directFocus()===directRows[0].order)
   await key('ArrowDown','ArrowDown',40);await wait('RC21 second row focus',async()=>await directFocus()===directRows[1].order)
   await key('ArrowUp','ArrowUp',38);await wait('RC21 previous row focus',async()=>await directFocus()===directRows[0].order)
   await key('ArrowUp','ArrowUp',38);await wait('RC21 focus returns to query',()=>cdp.eval(`document.activeElement===${input}`))
   await trustedKey(input,'Escape',27);await closedFinder();await focusS('A2');await checkNoTX()
   evidence.rc21DirectFinder={orders:directRows.map(x=>x.order),keyboardTraversal:true,originalLeaf:'A2',zeroTX:true}
   evidence.checks.rc21DirectFinderArrowTraversalNoTX=true
   // Focus mode keeps only the menu entry; the finder does not unhide tree,
   // persist panel settings or start sessions at 800px actual renderer width.
   await exactPointerClick(focusToggle,'Focus layout')
   await wait('actual focus on',()=>cdp.eval(`(${focusToggle})?.getAttribute('aria-pressed')==='true'`))
   await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(800,600);return true})()`)
   await wait('narrow Focus with hidden sidebar',()=>cdp.eval(`innerWidth<832&&!(${visible})(document.querySelector('profile-tree'))`))
   await openFinder();await findQuery('WD-RC8-SAME '+orders.A1,1)
   const geometry=await wait('narrow Finder fully within renderer',()=>cdp.eval(`(()=>{const e=${finder},r=e?.getBoundingClientRect();return r&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1?{width:innerWidth,height:innerHeight,modalWidth:r.width}:null})()`))
   await shot('rc14-open-session-finder-narrow.png')
   await trustedKey(input,'Escape',27)
   await wait('Escape cleared Finder filter without closing',()=>cdp.eval(`(${input})?.value===''&&!!${finder}`))
   await findQuery('WD-RC8-SAME '+orders.A1,1)
   const rowA1=resultRow(orders.A1)
   await trustedKey(rowA1,'Enter',13,async()=>{assert.equal(await focused(),'A2','row Enter-down must not switch')})
   await closedFinder();await focusS('A1')
   assert.equal(await cdp.eval(`(${focusToggle})?.getAttribute('aria-pressed')`),'true')
   await checkNoTX()
   await openFinder()
   await trustedKey(input,'Escape',27);await closedFinder();await focusS('A1')
   await exactPointerClick(focusToggle,'Exit focus layout')
   await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`)
   await wait('original layout restored',()=>cdp.eval(`innerWidth>1220&&innerHeight>740&&(${focusToggle})?.getAttribute('aria-pressed')==='false'&&(${visible})(document.querySelector('profile-tree'))`))
   await locateDisabled(false);await focusTextarea('A1');await checkNoTX()
   assert.ok((await readFile(configFile)).equals(configBefore),'Finder unexpectedly changed configuration')
   evidence.openSessionFinder={orders,geometry,peers,zeroAdditionalTx:true}
   evidence.checks.finderFocusNarrowEscapeAndNoUnexpectedTx=true
  }
  await runOpenSessionFinderGate()

  // RC12 layout acceptance, before every previous interaction gate. Real SSH
  // peers remain live, and real package raw bytes must grow without replacement.
  const focusButton=q('.workspace-focus-toggle')
  const layoutButton=q('.workspace-layout-menu button.workspace-menu-button')
  const panelSelectors=['profile-tree','.workspace-quick-actions','.workspace-quickbar-panel','footer.workspace-session-status']
  const visiblePanels=()=>cdp.eval(`[${panelSelectors.map(x=>`!!(${visible})(document.querySelector(${js(x)}))`).join(',')}]`)
  const focusState=want=>wait('actual focus layout state '+want,()=>cdp.eval(`(()=>{const e=${focusButton};return e?.getAttribute('aria-pressed')===${js(String(want))}&&e?.textContent.trim()===${js(want?'Exit focus layout':'Focus layout')};})()`))
  const activateFocus=async want=>{await click(focusButton);await focusState(want)}
  const layoutMenuItem=t=>text('.workspace-layout-menu .dropdown-menu.show button',t)
  // RC12 uses the actual pane-local inline recording panel, not RC11's dropdown.
  // The inline panel may consume the entire split and remove xterm's rendered
  // marker rows. Keep the exact pre-open DOM pane identity, not a sibling title.
  const logPane=s=>`(()=>{const e=window.__wdFocusLogAnchors?.[${js(s)}];return e?.isConnected?e:null})()`
  const logButton=s=>`[...(${logPane(s)})?.querySelectorAll('button[aria-expanded]')??[]].find(e=>e.textContent.trim().startsWith('Logs (')&&e.textContent.trim().endsWith(')'))`
  const logPanel=s=>inner(logPane(s),'.ssh-recording-panel')
  const logStop=s=>`[...(${logPanel(s)})?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Stop recording and flush')`
  const logState=async(s,state)=>cdp.eval(`(${logButton(s)})?.textContent.trim()===${js('Logs ('+state+')')}`)
  async function logMenu(s){
   await wait('anchor unique exact live RX pane before opening log panel '+s,()=>cdp.eval(`(()=>{const candidates=[...document.querySelectorAll('ssh-tab')].filter(e=>(${visible})(e)&&e.querySelector('.xterm-rows')?.textContent.includes(${js(marker(s))}));if(candidates.length!==1)return false;window.__wdFocusLogAnchors??={};window.__wdFocusLogAnchors[${js(s)}]=candidates[0];return true})()`))
   assert.equal(await logState(s,'recording'),true,'selected exact pane recording label')
   await click(logButton(s))
   await wait('active pane recording panel and Stop available',()=>cdp.eval(`(()=>{const p=${logPanel(s)},e=${logStop(s)};return !!p&&!!e&&!e.disabled})()`))
   // The real pane-local logging panel may scroll vertically. Scroll only
   // that target into view and require an actual pointer hit, not a DOM rect
   // hidden behind the clipped split/tab body.
   const hit=await wait('exact inline Stop scrolled into pane and pointer-hit accessible',()=>cdp.eval(`(()=>{const p=${logPanel(s)},e=${logStop(s)};if(!p||!e||e.disabled)return null
    e.scrollIntoView({block:'nearest',inline:'nearest'});const pr=p.getBoundingClientRect(),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y)
    return x>=pr.left&&x<=pr.right&&y>=pr.top&&y<=pr.bottom&&e.contains(h)?{x,y,panelScrollTop:p.scrollTop,panelClientHeight:p.clientHeight,panelScrollHeight:p.scrollHeight}:null
   })()`))
   evidence.focusLogStopHit??={};evidence.focusLogStopHit[s]=hit
  }
  async function closeLogMenu(s){
   await click(logButton(s))
   await wait('exact inline recording panel closed and same pane marker restored',()=>cdp.eval(`!(${logPanel(s)})&&(${logButton(s)})?.getAttribute('aria-expanded')==='false'&&(${logPane(s)})===(${pane(s)})`))
  }
  const digest=b=>createHash('sha256').update(b).digest('hex')
  async function focusRaw(s,minimum){
   return wait('actual raw file contains contiguous RX '+s+'/'+minimum,async()=>{
    const ns=(await readdir(recordingDir)).filter(x=>x.endsWith('.raw'))
    for(const name of ns){const b=await readFile(join(recordingDir,name));const seq=[...b.toString('utf8').matchAll(new RegExp('WD_RX_'+s+'_(\\d+)\\r\\n','g'))].map(m=>Number(m[1]));if(seq.length<minimum)continue
     assert.equal(seq[0],1);seq.forEach((v,i)=>assert.equal(v,i+1,'focus raw gap/duplicate '+s));return {name,b,seq:seq.length}
    }
    return false
   })
  }
  const layoutSize=async width=>{
   await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();w.setSize(${width},800);return true})()`)
   return wait('window width and reachable focus exit '+width,()=>cdp.eval(`(()=>{const e=${focusButton},r=e?.getBoundingClientRect(),d=document.documentElement;return Math.abs(innerWidth-${width})<32&&d.scrollWidth<=innerWidth+1&&document.body.scrollWidth<=innerWidth+1&&r&&r.left>=0&&r.right<=innerWidth+1?{width:innerWidth,documentWidth:d.scrollWidth,bodyWidth:document.body.scrollWidth,focusRight:r.right}:null})()`))
  }
  async function configPref(name,want){
   const pattern=new RegExp('(?:^|[\\s,{])"?'+name+'"?\\s*:\\s*'+String(want)+'(?:[\\s},]|$)','m')
   // All three Windows/default values are true; ConfigProxy deletes default-valued keys.
   const present=new RegExp('(?:^|[\\s,{])"?'+name+'"?\\s*:','m')
   await wait('saved layout preference '+name+'='+want,async()=>{const cfg=await readFile(configFile,'utf8');return pattern.test(cfg)||(want===true&&!present.test(cfg))})
  }
  assert.ok(configFile,'RC12 layout needs isolated package config path')
  await wait('all four workspace panels initially visible',async()=>(await visiblePanels()).every(Boolean))
  await focusState(false)
  const startRaw=await focusRaw('A1',5),baseLayout=await rx('A1')
  await cdp.eval(`(()=>{window.__wdFocusFixtureNodes=${js(panelSelectors)}.map(s=>document.querySelector(s));window.__wdFocusFixturePanes=[...document.querySelectorAll('ssh-tab')];return true})()`)
  const sameMounted=()=>cdp.eval(`(()=>{return window.__wdFocusFixtureNodes.every((n,i)=>n&&n===document.querySelector(${js(panelSelectors)}[i]))&&window.__wdFocusFixturePanes.every(n=>n.isConnected)})()`)
  await activateFocus(true);await locateDisabled(true);await awaitAddress('A');assert.deepEqual(await visiblePanels(),[false,false,false,false]);assert.equal(await sameMounted(),true)
  await click(layoutButton)
  for(const name of ['Session tree','Saved commands','Session status bar'])assert.equal(await cdp.eval(`(${layoutMenuItem(name)})?.disabled`),true,'focus must not change saved panel setting')
  await key('Escape','Escape',27)
  await logMenu('A1');await shot('rc12-focus-log-stop-accessible.png');await closeLogMenu('A1')
  await wait('live RX advances in focus',async()=>await rx('A1')>=baseLayout+8)
  const focusedRaw=await focusRaw('A1',baseLayout+6)
  assert.equal(focusedRaw.name,startRaw.name);assert.equal(digest(focusedRaw.b.subarray(0,startRaw.b.length)),digest(startRaw.b),'focus changed existing raw bytes')
  await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0);assert.deepEqual(await connections(),['A1','A2','B1'])
  const widths=[]
  widths.push(await layoutSize(1024));assert.deepEqual(await visiblePanels(),[false,false,false,false]);assert.equal(await sameMounted(),true)
  widths.push(await layoutSize(800));await locateDisabled(true);assert.deepEqual(await visiblePanels(),[false,false,false,false]);await shot('rc12-focus-800.png')
  // Keyboard activation is sent to the real focus-exit button, not the terminal.
  await wait('keyboard Exit target focused',()=>cdp.eval(`(()=>{const e=${focusButton};e?.focus();if(document.activeElement!==e)return false;window.__wdFocusKeyboardClick=false;e.addEventListener('click',event=>{window.__wdFocusKeyboardClick=event.isTrusted&&event.detail===0},{once:true});return true})()`))
  // CDP rawKeyDown Enter omits the character event native button activation
  // requires. Use a full Enter key event; verify its trusted keyboard click.
  await cdp.call('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r',unmodifiedText:'\r'})
  await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
  await focusState(false);await wait('trusted keyboard Exit button activation',()=>cdp.eval('window.__wdFocusKeyboardClick===true'));await locateDisabled(true)
  await layoutSize(1280);await wait('restored original four workspace panels',async()=>(await visiblePanels()).every(Boolean));await locateDisabled(false)
  await configPref('showProfileTree',true);await configPref('showSessionStatusBar',true)
  // Explicit layout preferences persist; entering/exiting transient focus may not reset them.
  await click(layoutButton);await click(layoutMenuItem('Session status bar'));await wait('status explicitly hidden',async()=>!(await visiblePanels())[3]);await configPref('showSessionStatusBar',false)
  await activateFocus(true);await activateFocus(false);assert.equal((await visiblePanels())[3],false);await configPref('showSessionStatusBar',false)
  await click(layoutButton);await click(layoutMenuItem('Session status bar'));await wait('status explicitly restored',async()=>(await visiblePanels())[3]);await configPref('showSessionStatusBar',true)
  await click(layoutButton);await click(layoutMenuItem('Saved commands'));await wait('quickbar explicitly hidden',async()=>!(await visiblePanels())[2]);await configPref('showQuickBarPanel',false)
  await activateFocus(true);await activateFocus(false);assert.equal((await visiblePanels())[2],false);await configPref('showQuickBarPanel',false)
  await click(layoutButton);await click(layoutMenuItem('Saved commands'));await wait('quickbar restored',async()=>(await visiblePanels())[2]);await configPref('showQuickBarPanel',true)
  await click(layoutButton);await click(layoutMenuItem('Session tree'));await wait('tree explicitly hidden',async()=>!(await visiblePanels())[0]);await locateDisabled(true);await awaitAddress('A');await configPref('showProfileTree',false)
  await activateFocus(true);await activateFocus(false);assert.equal((await visiblePanels())[0],false);await configPref('showProfileTree',false)
  await click(layoutButton);await click(layoutMenuItem('Session tree'));await wait('tree restored',async()=>(await visiblePanels())[0]);await locateDisabled(false);await configPref('showProfileTree',true);evidence.checks.breadcrumbDisabledFocusNarrowHiddenTree=true
  await n(2,1);await focusTextarea('A1');await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0);assert.deepEqual(await connections(),['A1','A2','B1'])
  const exitRaw=await focusRaw('A1',focusedRaw.seq+2);assert.equal(exitRaw.name,focusedRaw.name);assert.equal(digest(exitRaw.b.subarray(0,focusedRaw.b.length)),digest(focusedRaw.b))
  evidence.checks.focusHidesMountedPanelsAndKeyboardExit=true;evidence.checks.focusLayoutPreferencesIndependentlyPersist=true;evidence.checks.focusLiveRxRawPrefixNoTxNoReconnect=true;evidence.focusLayout={widths,initial:{bytes:startRaw.b.length,sha256:digest(startRaw.b)},focused:{bytes:focusedRaw.b.length,sha256:digest(focusedRaw.b)},exited:{bytes:exitRaw.b.length,sha256:digest(exitRaw.b)},rawContiguousThrough:exitRaw.seq}
  await shot('rc12-focus-layout-restored.png')
  // RC14 additive Dock gate: actual trusted menu and mirrored edge resize,
  // while the original three SSH endpoints and active pane remain live.
  function dockHit(expr){return cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)}
  async function dockTrustedClick(expr,label,hoverSettle=150){
   const hit=await wait('Dock exact pointer hit '+label,()=>dockHit(expr))
   await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mouseMoved',button:'none',buttons:0});await delay(hoverSettle)
   const again=await wait('Dock stable hover hit '+label,()=>dockHit(expr))
   assert.ok(Math.abs(hit.x-again.x)<1&&Math.abs(hit.y-again.y)<1,'Dock target moved during hover '+label)
   assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return false;window.__wdDockTrusted=null;e.addEventListener('click',ev=>{window.__wdDockTrusted={trusted:ev.isTrusted,within:e.contains(ev.target),button:ev.button}},{capture:true,once:true});return true})()`),true)
   await cdp.call('Input.dispatchMouseEvent',{...again,type:'mousePressed',button:'left',buttons:1,clickCount:1})
   await cdp.call('Input.dispatchMouseEvent',{...again,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
   const witness=await wait('Dock trusted click '+label,()=>cdp.eval('window.__wdDockTrusted'))
   assert.deepEqual(witness,{trusted:true,within:true,button:0});evidence.dockClickWitnesses??=[];evidence.dockClickWitnesses.push({label,witness})
  }
  const dockGeometry=()=>cdp.eval(`(()=>{const t=document.querySelector('profile-tree'),m=document.querySelector('.window>.content.main'),g=t?.querySelector('.grabber');if(!t||!m||!g||!(${visible})(t))return null;const rr=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};return {tree:rr(t),main:rr(m),grab:rr(g),right:t.classList.contains('workspace-dock-right'),innerWidth,innerHeight,documentWidth:document.documentElement.scrollWidth,bodyWidth:document.body.scrollWidth,storedSide:localStorage.profileTreeDockSide??null,storedWidth:Number(localStorage.profileTreeWidth??300)}})()`)
  const dockState=right=>wait('actual Dock visual order '+right,async()=>{const g=await dockGeometry();return g&&g.right===right&&(right?g.main.x<g.tree.x&&g.grab.x<=g.tree.x+2:g.tree.x<g.main.x&&g.grab.x>=g.tree.x+g.tree.w-10)&&g.documentWidth<=g.innerWidth+1&&g.bodyWidth<=g.innerWidth+1&&g.main.w>=639?g:false})
  async function dockTo(right){
   await dockTrustedClick(layoutButton,'open Layout')
   await dockTrustedClick(layoutMenuItem(right?'Dock sidebar right':'Dock sidebar left'),right?'Dock right':'Dock left')
   const g=await dockState(right);assert.equal(g.storedSide,right?'right':'left');return g
  }
  async function dockSize(w,h){
   await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setContentSize(${w},${h});return true})()`)
   return wait('exact actual CSS viewport '+w+'x'+h,()=>cdp.eval(`innerWidth===${w}&&innerHeight===${h}`))
  }
  async function dockDrag(dx){
   const expr=q('profile-tree .grabber'),p=await wait('actual Dock grabber hit',()=>dockHit(expr))
   assert.equal(await cdp.eval(`(()=>{const e=${expr};window.__wdDockGrabDown=null;e.addEventListener('mousedown',ev=>{window.__wdDockGrabDown={trusted:ev.isTrusted,within:e.contains(ev.target),button:ev.button}},{capture:true,once:true});return true})()`),true)
   await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:1})
   try{for(let i=1;i<=8;i++){await cdp.call('Input.dispatchMouseEvent',{x:p.x+dx*i/8,y:p.y,type:'mouseMoved',button:'left',buttons:1});await delay(22)}}finally{await cdp.call('Input.dispatchMouseEvent',{x:p.x+dx,y:p.y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})}
   assert.deepEqual(await wait('trusted actual Dock resize down',()=>cdp.eval('window.__wdDockGrabDown')),{trusted:true,within:true,button:0})
  }
  // A real target click, exact focus and stable value must be proven before
  // injecting text. The first RC14 failure had the sidebar visually docked
  // but no evidence that the un-witnessed generic search click reached it.
  // If a trusted search click is followed by terminal focus stealing, fail
  // with the captured DOM focus transition and actual loopback TX evidence.
  async function dockSearchAction(label,expected,action){
   const target=treeSearch,peers=await connections(),before=Object.fromEntries(await Promise.all(peers.map(async s=>[s,await tx(s)])))
   const record={label,expected,before:Object.fromEntries(peers.map(s=>[s,{bytes:before[s].length,sha256:digest(before[s])}])),samples:[]}
   evidence.dockSearchFocusEvidence??=[];evidence.dockSearchFocusEvidence.push(record)
   assert.equal(await cdp.eval(`(()=>{const e=${target};if(!e||e.tagName!=='INPUT'||e.disabled)return false;window.__wdDockSearchExact=e;window.__wdDockSearchTrace=[];const desc=n=>n instanceof Element?{tag:n.tagName,classes:[...n.classList].slice(0,6),exactSearch:n===e}:null;const observe=ev=>{window.__wdDockSearchTrace.push({type:ev.type,time:ev.timeStamp,trusted:ev.isTrusted,target:desc(ev.target),related:desc(ev.relatedTarget),active:desc(document.activeElement),value:e.value})};window.__wdDockSearchObserver=observe;for(const kind of ['mousedown','mouseup','click','focusin','focusout','input'])document.addEventListener(kind,observe,true);return true})()`),true)
   const sample=()=>cdp.eval(`(()=>{const e=window.__wdDockSearchExact,a=document.activeElement,r=e?.getBoundingClientRect();return {time:performance.now(),exactMounted:!!e?.isConnected&&e===${target},focusExact:a===e,activeTag:a?.tagName,activeClass:a instanceof Element?[...a.classList].slice(0,6):[],value:e?.value,rect:r?{x:r.x,y:r.y,w:r.width,h:r.height}:null}})()`)
   record.initial=await sample()
   try{
    const stable=await wait('Dock search input hit stable after layout '+label,async()=>{const a=await dockHit(target);if(!a)return false;await delay(25);const b=await dockHit(target);return b&&Math.abs(a.x-b.x)<.5&&Math.abs(a.y-b.y)<.5?b:false})
    record.stableHit=stable
    await dockTrustedClick(target,label,20)
    for(const settling of [0,120,220]){if(settling)await delay(settling);const s=await sample();record.samples.push(s);assert.ok(s.exactMounted&&s.focusExact,'Trusted Dock search click did not retain exact input focus: '+label+' '+JSON.stringify(s))}
    await action()
    await delay(150)
    const s=await sample();record.afterAction=s
    assert.ok(s.exactMounted&&s.focusExact,'Dock search focus moved during input: '+label+' '+JSON.stringify(s))
    assert.equal(s.value,expected,'Real Dock search input did not receive exact requested value')
   }catch(error){record.failed=String(error?.message??error);throw error}
   finally{
    record.trace=await cdp.eval(`(()=>{const trace=window.__wdDockSearchTrace??[];const observe=window.__wdDockSearchObserver;if(observe)for(const kind of ['mousedown','mouseup','click','focusin','focusout','input'])document.removeEventListener(kind,observe,true);return trace})()`)
    record.after={}
    for(const s of peers){const b=await tx(s);const prefix=b.subarray(0,before[s].length).equals(before[s]);record.after[s]={bytes:b.length,sha256:digest(b),prefix,additionalHex:prefix?b.subarray(before[s].length,before[s].length+128).toString('hex'):null}}
   }
   assert.ok(record.trace.some(e=>e.type==='click'&&e.trusted&&e.target?.exactSearch),'Missing actual trusted search input click')
   assert.ok(record.trace.some(e=>e.type==='input'&&e.trusted&&e.target?.exactSearch&&e.value===expected),'Missing actual trusted final search input event')
   assert.deepEqual(await connections(),peers);for(const s of peers)await exact(s,before[s])
  }
  const dockPeers=await connections(),dockTx=Object.fromEntries(await Promise.all(dockPeers.map(async s=>[s,await tx(s)])))
  const dockRaw=await focusRaw('A1',5),dockRx=await rx('A1'),dockCfg=await readFile(configFile)
  const dockLeft=await dockState(false);assert.ok(dockLeft.storedSide===null||dockLeft.storedSide==='left','fresh profile must default left')
  const originalDockWidth=dockLeft.storedWidth
  await dockSize(1280,520)
  await wait('Dock live tree and split leaf mounted',()=>cdp.eval(`(()=>{window.__wdDockTree=document.querySelector('profile-tree');window.__wdDockLeaf=${pane('A1')};window.__wdDockAllPanes=[...document.querySelectorAll('ssh-tab')];return !!window.__wdDockTree&&!!window.__wdDockLeaf})()`))
  const dockTreePoint=await wait('Dock actual tree wheel hit',()=>dockHit(q('profile-tree .profile-tree')))
  await cdp.call('Input.dispatchMouseEvent',{...dockTreePoint,type:'mouseWheel',deltaX:0,deltaY:1800})
  const dockScroll=await wait('Dock tree actually scrolled',()=>cdp.eval(`(()=>{const n=document.querySelector('profile-tree .profile-tree');return n&&n.scrollTop>10?n.scrollTop:false})()`))
  const dockRight=await dockTo(true)
  const sameDockMounted=()=>cdp.eval(`window.__wdDockTree===document.querySelector('profile-tree')&&window.__wdDockLeaf.isConnected&&window.__wdDockAllPanes.every(e=>e.isConnected)`)
  assert.equal(await sameDockMounted(),true);assert.equal(await cdp.eval(`document.querySelector('profile-tree .profile-tree').scrollTop`),dockScroll)
  // While the user is filtering, moving the dock must not call config.save(),
  // rebuild the tree or clear that query. Retain same saved leaf identity.
  await dockSearchAction('focus and type saved search after Dock right','WD-RC8-SAME',()=>cdp.call('Input.insertText',{text:'WD-RC8-SAME'}));await locateDisabled(true)
  await dockTo(false);assert.equal(await sameDockMounted(),true);assert.equal(await cdp.eval(`(${treeSearch})?.value`),'WD-RC8-SAME');await awaitAddress('A');await locateDisabled(true)
  await dockSearchAction('clear saved search after Dock left','',async()=>{await key('a','KeyA',65,2);await key('Backspace','Backspace',8)})
  await wait('Dock user search explicitly cleared',()=>cdp.eval(`(${treeSearch})?.value===''&&!!(${savedRow('A')})&&!!(${savedRow('B')})`));await locateDisabled(false)
  const rightResize=await dockTo(true)
  await dockDrag(-30)
  const grew=await wait('right grabber drag left increases width',async()=>{const g=await dockGeometry();return g&&Math.abs(g.tree.w-rightResize.tree.w-30)<=2?g:false})
  await activateFocus(true);assert.equal(await sameDockMounted(),true);assert.equal((await visiblePanels())[0],false)
  await dockTrustedClick(layoutButton,'open Layout in Focus');assert.equal(await cdp.eval(`(${layoutMenuItem('Dock sidebar left')})?.disabled`),true);await key('Escape','Escape',27)
  await activateFocus(false);const focusRestored=await dockState(true);assert.equal(await sameDockMounted(),true);assert.ok(Math.abs(focusRestored.tree.w-grew.tree.w)<=1)
  await shot('rc14-dock-right-focused-session.png')
  // Drive the exact 600 maximum and 840/839 CSS-pixel boundary. Narrow
  // handling may unmount the sidebar as before, but must not touch leaf.
  await dockDrag(-450)
  const maxDock=await wait('right dock max600',async()=>{const g=await dockGeometry();return g&&Math.abs(g.tree.w-600)<=1&&g.storedWidth===600&&Math.abs(g.main.w-680)<=2?g:false})
  await dockSize(840,360)
  const minDock=await dockState(true);assert.ok(Math.abs(minDock.tree.w-200)<=1&&Math.abs(minDock.main.w-640)<=2);assert.equal(minDock.storedWidth,600)
  await dockSize(839,360);await wait('Dock narrow tree hidden without preference change',()=>cdp.eval(`!document.querySelector('profile-tree')&&localStorage.profileTreeDockSide==='right'&&Number(localStorage.profileTreeWidth)===600`));await locateDisabled(true)
  await dockTrustedClick(layoutButton,'open Layout narrow');assert.equal(await cdp.eval(`(${layoutMenuItem('Dock sidebar left')})?.disabled`),true);await key('Escape','Escape',27)
  await dockSize(1280,520)
  const restoredDock=await dockState(true);assert.ok(Math.abs(restoredDock.tree.w-600)<=1&&restoredDock.storedWidth===600)
  assert.equal(await cdp.eval('window.__wdDockLeaf.isConnected&&window.__wdDockAllPanes.every(e=>e.isConnected)'),true)
  await dockDrag(600-originalDockWidth)
  const originalWidthRestored=await wait('restore previous saved width from right edge',async()=>{const g=await dockGeometry();return g&&Math.abs(g.tree.w-originalDockWidth)<=2&&Math.abs(g.storedWidth-originalDockWidth)<=2?g:false})
  await dockTo(false);await layoutSize(1280);await wait('old UI fully restored after Dock',async()=>(await visiblePanels()).every(Boolean))
  await n(2,1);await focusTextarea('A1');await focusS('A1');await awaitAddress('A');await locateDisabled(false)
  assert.equal(await cdp.eval('window.__wdDockLeaf.isConnected&&window.__wdDockAllPanes.every(e=>e.isConnected)'),true)
  assert.ok((await readFile(configFile)).equals(dockCfg),'Dock wrote saved profile/config')
  assert.deepEqual(await connections(),dockPeers);for(const s of dockPeers){await exact(s,dockTx[s]);assert.equal((await status()).sessions[s].closed,false)}
  await wait('continuous A1 RX through Dock',async()=>await rx('A1')>=dockRx+5)
  const dockEndRaw=await focusRaw('A1',dockRaw.seq+2);assert.equal(dockRaw.name,dockEndRaw.name);assert.equal(digest(dockEndRaw.b.subarray(0,dockRaw.b.length)),digest(dockRaw.b))
  evidence.checks.dockTrustedLayoutFlipSearchScrollSameTreeNoTx=true;evidence.checks.dockMirroredDragFocusAndNarrowWidthPersistence=true;evidence.checks.dockRawPrefixExactSameThreePeers=true
  evidence.dockLayout={initial:dockLeft,right:dockRight,grew,focusRestored,maxDock,minDock,restoredDock,originalWidthRestored,scrollTopPreserved:dockScroll,peerCount:dockPeers.length,rawInitialBytes:dockRaw.b.length,rawFinalBytes:dockEndRaw.b.length}
  await shot('rc14-dock-left-restored.png')
  evidence.rc34Autohide={checkpoints:[],trustedEscape:[]}
  await verifyRC34AutoHide(cdp,{wait,dockTrustedClick,dockTo,activateFocus,key,q,layoutButton,layoutMenuItem,treeSearch,pane,focusS,connections,status,tx,exact,configFile,shot,evidence:evidence.rc34Autohide})
  evidence.checks.rc34NativeAutoHidePreservesViewportTreeAndHeldEscapeNoTX=true
  evidence.checks.rc34NativeAutoHideMirrorsFocusAndPinWithoutConfigChange=true
  evidence.rc35Floating={checkpoints:[]}
  await verifyRC35FloatingSidebar(cdp,{wait,dockTrustedClick,activateFocus,key,pane,focusS,focusTextarea,connections,status,tx,exact,configFile,shot,evidence:evidence.rc35Floating})
  evidence.checks.rc35NativeFloatingViewportIdentityAndHeldKeysZeroTX=true


  // RC20 additive: menu actions must target existing tabs/panes, not launch
  // new connections, and preserve already recording peer streams.
  {
   const peers=await connections(),before=Object.fromEntries(await Promise.all(peers.map(async k=>[k,await tx(k)])))
   const recorded=await focusRaw('A1',5),startRx=await rx('A1')
   const menuButton=label=>text('.workspace-menubar button.workspace-menu-button',label)
   const menuChoice=label=>text('.workspace-menubar .dropdown-menu.show button',label)
   const menuAction=async(group,label)=>{await dockTrustedClick(menuButton(group),'RC20 open '+group);await dockTrustedClick(menuChoice(label),'RC20 '+label);await wait('RC20 menu closed '+label,()=>cdp.eval("!document.querySelector('.workspace-menubar .dropdown-menu.show')"))}
   const ensureFocusA1=async()=>{if(await focused()!=='A1')await select('A','A1');else await focusS('A1')}
   await ensureFocusA1()
   await menuAction('Session','Next tab');await focusS('B1')
   await menuAction('Session','Previous tab');await focusS('A1')
   await menuAction('Session','Toggle last tab');await focusS('B1')
   await menuAction('Session','Toggle last tab');await focusS('A1')
   await menuAction('View','Focus next pane');await focusS('A2')
   await menuAction('View','Focus previous pane');await focusS('A1')
   const paneMaxState=()=>cdp.eval(`(()=>{const a=(${pane('A1')})?.closest('split-tab > .child'),b=(${pane('A2')})?.closest('split-tab > .child');if(!a||!b||a===b)return null;const r=e=>{const g=e.getBoundingClientRect();return {w:g.width,h:g.height}};const parent=r(a.parentElement);return {a:{max:a.classList.contains('maximized'),min:a.classList.contains('minimized'),...r(a)},b:{max:b.classList.contains('maximized'),min:b.classList.contains('minimized'),opacity:Number(getComputedStyle(b).opacity),...r(b)},parent}})()`)
   await menuAction('View','Maximize or restore pane')
   const maximized=await wait('RC20 A1 maximized',async()=>{const g=await paneMaxState();return g&&g.a.max&&!g.a.min&&g.b.min&&!g.b.max&&g.b.opacity<=.15&&Math.abs(g.a.w/g.parent.w-.9)<.03&&Math.abs(g.a.h/g.parent.h-.9)<.03?g:null})
   await shot('rc20-pane-maximized.png')
   await menuAction('View','Maximize or restore pane')
   const restored=await wait('RC20 A1/A2 restored',async()=>{const g=await paneMaxState();return g&&!g.a.max&&!g.a.min&&!g.b.max&&!g.b.min&&g.b.opacity>.7&&g.a.w>50&&g.b.w>50?g:null});await focusS('A1')
   evidence.rc20PaneMaximize={maximized,restored}
   const layoutGeometry=()=>cdp.eval(`(()=>{const c=document.querySelector('.window>.content.main'),t=c?.querySelector('.tab-bar'),b=c?.querySelector('tab-body.active');if(!t||!b)return null;const rect=e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}};return {classes:[...c.classList],tab:rect(t),body:rect(b),width:innerWidth,scrollWidth:document.documentElement.scrollWidth}})()`)
   const positions=[]
   for(const direction of ['left','right','bottom','top']){
    await dockTrustedClick(layoutButton,'RC20 open tab location')
    const entry=q('.workspace-menubar .dropdown-menu.show button[aria-label="Tabs: '+direction+'"]')
    await dockTrustedClick(entry,'RC20 dock tabs '+direction)
    const state=await wait('RC20 actual tab geometry '+direction,async()=>{const r=await layoutGeometry();if(!r||r.scrollWidth>r.width+1)return null;return direction==='left'?r.classes.includes('tabs-on-left')&&r.tab.x<r.body.x?r:null:direction==='right'?r.classes.includes('tabs-on-right')&&r.tab.x>r.body.x?r:null:direction==='bottom'?!r.classes.includes('tabs-on-top')&&r.tab.y>r.body.y?r:null:r.classes.includes('tabs-on-top')&&!r.classes.includes('tabs-on-left')&&!r.classes.includes('tabs-on-right')&&r.tab.y<r.body.y?r:null})
    await wait('RC20 persisted tab position '+direction,async()=>{const raw=(await readFile(configFile)).toString();const saved=raw.match(/tabsLocation:\s*(top|bottom|left|right)(?:\s|$)/)?.[1]??'top';return saved===direction})
    positions.push({direction,...state});await shot('rc20-tabs-'+direction+'.png')
   }
   await ensureFocusA1();assert.deepEqual(await connections(),peers);for(const k of peers)await exact(k,before[k])
   await wait('RC20 recording remains live after layouts',async()=>await rx('A1')>=startRx+5)
   const last=await focusRaw('A1',recorded.seq+2);assert.equal(last.name,recorded.name);assert.equal(digest(last.b.subarray(0,recorded.b.length)),digest(recorded.b))
   evidence.rc20LayoutPositions=positions
   evidence.checks.rc20TabPaneMenuGeometryPersistNoTX=true
  }

  // Actual CDK pane drag after the Focus gate; preserve every prior peer and
  // restore initial A1/A2 geometry before the unchanged search/browse gates.
  const splitRoot=()=>`(${pane('A1')})?.closest('split-tab')`
  const dragLayout=()=>cdp.eval(`(()=>{const a=${pane('A1')},b=${pane('A2')},split=${splitRoot()};if(!a||!b||!split||b.closest('split-tab')!==split)return null
   const rect=e=>{const r=(e.closest('.child')??e).getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}}
   return {A1:rect(a),A2:rect(b),active:split.classList.contains('tab-drag-active'),overflow:getComputedStyle(split).overflowX,zones:split.querySelectorAll('split-tab-drop-zone.active').length,highlighted:split.querySelectorAll('split-tab-drop-zone.highlighted').length}
  })()`)
  const sameRect=(a,b)=>['x','y','w','h'].every(k=>Math.abs(a[k]-b[k])<=4)
  const dragOrder=async left=>wait('exact A1/A2 split geometry '+left,async()=>{const g=await dragLayout();return g&&g[left].x+g[left].w/2<g[left==='A1'?'A2':'A1'].x+g[left==='A1'?'A2':'A1'].w/2&&!g.active&&g.overflow==='clip'&&g.zones===0?g:false})
  const assertClip=async()=>wait('non-drag split clip restored and cannot scroll',()=>cdp.eval(`(()=>{const e=${splitRoot()};if(!e||e.classList.contains('tab-drag-active')||getComputedStyle(e).overflowX!=='clip'||getComputedStyle(e).overflowY!=='clip'||e.querySelector('split-tab-drop-zone.active'))return false
   e.scrollLeft=20;e.scrollTop=20;return e.scrollLeft===0&&e.scrollTop===0
  })()`))
  const peerSet=['A1','A2','B1'],dragTx=Object.fromEntries(await Promise.all(peerSet.map(async s=>[s,await tx(s)]))),dragRx=Object.fromEntries(await Promise.all(peerSet.map(async s=>[s,await rx(s)])))
  async function assertDragPeers(){assert.deepEqual(await connections(),peerSet);for(const s of peerSet){assert.equal((await status()).sessions[s].closed,false);await exact(s,dragTx[s])}}
  const initialDrag=await dragOrder('A1');await assertClip()
  // The visible 'rearrange panes' overlay is enabled by the default Windows
  // Ctrl+Shift hotkey. Identify exact A2 using its RX marker and equal pane geometry.
  const sourceDragPoint=()=>cdp.eval(`(()=>{const p=${pane('A2')},root=p?.closest('split-tab'),r=(p?.closest('.child')??p)?.getBoundingClientRect();if(!r||!root)return null
   const exact=[...root.querySelectorAll('split-tab-pane-label.active.positioned')].filter(e=>{const b=e.getBoundingClientRect();return ['x','y','width','height'].every(k=>Math.abs(b[k]-r[k])<=4)})
   if(exact.length!==1)return null;const label=exact[0].querySelector('.rearrange-label'),b=label?.getBoundingClientRect();if(!b)return null
   const x=b.x+b.width/2,y=b.y+b.height/2,hit=document.elementFromPoint(x,y);return label.contains(hit)?{x,y}:null
  })()`)
  // Root left/right edge zones deliberately straddle the split boundary.
  // Pick a point inside both the real inner CDK drop-list and the split.
  const rootEdgeZone=side=>`[...(${splitRoot()})?.querySelectorAll('split-tab-drop-zone.active')??[]].find(z=>z.style.left===(${js(side)}==='left'?'-5%':'95%')&&z.style.top==='10%'&&z.style.width==='10%')`
  const edgePoint=side=>cdp.eval(`(()=>{const split=${splitRoot()},zone=${rootEdgeZone(side)},inner=zone?.querySelector('.cdk-drop-list');if(!split||!inner)return null
   const s=split.getBoundingClientRect(),r=inner.getBoundingClientRect(),lo=Math.max(s.left+3,r.left+2),hi=Math.min(s.right-3,r.right-2);if(hi<=lo)return null
   const x=(lo+hi)/2,y=(Math.max(s.top,r.top)+Math.min(s.bottom,r.bottom))/2,hit=document.elementFromPoint(x,y)
   return inner.contains(hit)?{x,y,side:${js(side)}}:null
  })()`)
  const rawMod=(type,key,code,num,mods)=>cdp.call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:num,modifiers:mods})
  const dragMouse=(type,p,buttons)=>cdp.call('Input.dispatchMouseEvent',{type,x:p.x,y:p.y,button:type==='mouseMoved'&&buttons===0?'none':'left',buttons,clickCount:type==='mouseMoved'?0:1,modifiers:10})
  async function moveDrag(from,to){for(let i=1;i<=12;i++){await dragMouse('mouseMoved',{x:from.x+(to.x-from.x)*i/12,y:from.y+(to.y-from.y)*i/12},1);await delay(22)}}
  async function dragA2(side,cancel){
   let start,current,down=false,ctrl=false,shift=false
   try{
    await focusTextarea('A2')
    await rawMod('rawKeyDown','Control','ControlLeft',17,2);ctrl=true
    await rawMod('rawKeyDown','Shift','ShiftLeft',16,10);shift=true
    start=await wait('exact A2 pane rearrange overlay hit-test',sourceDragPoint)
    await dragMouse('mouseMoved',start,0);await dragMouse('mousePressed',start,1);down=true
    current={x:start.x+12,y:start.y+2};await dragMouse('mouseMoved',current,1)
    await wait('actual CDK dragging enables root unclipped active drop zones',async()=>{const d=await dragLayout();return d?.active&&d.overflow==='visible'&&d.zones>0&&await cdp.eval('!!document.querySelector(".cdk-drag-preview")')})
    const target=await wait('inside-root '+side+' edge CDK hit-test',()=>edgePoint(side));await moveDrag(current,target);current=target
    await wait('actual target root '+side+' drop zone CDK highlighted',()=>cdp.eval(`(${rootEdgeZone(side)})?.classList.contains('highlighted')===true`))
    if(cancel){
     await moveDrag(current,start);current=start
     await wait('cancel by returning to source, no highlighted drop target',()=>cdp.eval(`!(${splitRoot()})?.querySelector('split-tab-drop-zone.highlighted')`))
    }
    await dragMouse('mouseReleased',current,0);down=false
   }finally{
    if(down&&start){await moveDrag(current??start,start);await dragMouse('mouseReleased',start,0)}
    if(shift)await rawMod('keyUp','Shift','ShiftLeft',16,2)
    if(ctrl)await rawMod('keyUp','Control','ControlLeft',17,0)
   }
   await assertClip();await assertDragPeers()
  }
  await dragA2('left',true)
  const cancelled=await dragOrder('A1');assert.ok(sameRect(initialDrag.A1,cancelled.A1)&&sameRect(initialDrag.A2,cancelled.A2),'cancelled CDK drag changed pane geometry')
  await dragA2('left',false)
  const swapped=await dragOrder('A2');assert.ok(swapped.A2.x+10<initialDrag.A2.x&&swapped.A1.x>initialDrag.A1.x+10,'A2 was not moved to the actual left edge')
  await shot('rc12-real-cdk-pane-swapped.png')
  await dragA2('right',false)
  const restored=await dragOrder('A1');assert.ok(sameRect(initialDrag.A1,restored.A1)&&sameRect(initialDrag.A2,restored.A2),'restored CDK split geometry differs')
  await wait('all peer RX continues through CDK drags',async()=>{for(const s of peerSet)if(await rx(s)<dragRx[s]+5)return false;return true})
  await assertDragPeers();await n(2,1);await focusTextarea('A1');await focusS('A1')
  evidence.checks.splitActualCdkDragCancelAndExactMove=true;evidence.checks.splitDragClipRestoredAndNoWrongPeerTx=true
  evidence.splitDrag={initial:initialDrag,afterCancel:cancelled,swapped,restored,syntheticLoopbackOnly:true}
  await shot('rc12-real-cdk-pane-restored.png')

  // Real Windows xterm scrollback selection: browser Range is geometry only.
  // Stabilize the synthetic A1 marker stream just for this trusted drag and
  // search. This does not pause sibling peers, RX processing, or input.
  await wait('xterm scrollback marker for search',async()=>await rx('A1')>=30)
  await writeFile(control,'PAUSE_SEARCH_A1')
  let pauseAt
  try{
   await wait('synthetic A1 search pause acknowledged',async()=> (await status())?.sessions?.A1?.searchPaused===true)
   pauseAt=await rx('A1')
   const siblingBefore={A2:await rx('A2'),B1:await rx('B1')}
   await wait('siblings still receiving during A1 search pause',async()=>await rx('A2')>=siblingBefore.A2+2&&await rx('B1')>=siblingBefore.B1+2)
   assert.equal(await rx('A1'),pauseAt,'A1 marker stream moved after pause ACK')
   // DOM Range is only a measuring ruler: xterm may render a partly clipped
   // first row after a CDK split restore. Choose a fully visible middle row,
   // then verify the two real pointer endpoints hit the same xterm screen.
   const geometry=()=>cdp.eval(`(()=>{const p=${pane('A1')},screen=p?.querySelector('.xterm-screen'),vp=p?.querySelector('.xterm-viewport');if(!p||!screen||!vp)return null
    const sr=screen.getBoundingClientRect(),vr=vp.getBoundingClientRect(),pr=p.getBoundingClientRect()
    const top=Math.max(sr.top,vr.top,pr.top),bottom=Math.min(sr.bottom,vr.bottom,pr.bottom),left=Math.max(sr.left,vr.left,pr.left),right=Math.min(sr.right,vr.right,pr.right)
    const rows=[...screen.querySelectorAll('.xterm-rows>div')],good=[]
    for(const row of rows){const match=row.textContent.match(/WD_RX_A1_\\d{5}/);if(!match)continue
     const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT),nodes=[];let total=0,n;while(n=walker.nextNode()){nodes.push({n,from:total,to:total+n.length});total+=n.length}
     const a=nodes.find(x=>x.from<=match.index&&x.to>match.index),b=nodes.find(x=>x.from<match.index+match[0].length&&x.to>=match.index+match[0].length);if(!a||!b)continue
     const range=document.createRange();range.setStart(a.n,match.index-a.from);range.setEnd(b.n,match.index+match[0].length-b.from)
     const r=range.getBoundingClientRect(),rr=row.getBoundingClientRect(),x1=r.left+1,x2=r.right+1,y=r.top+r.height/2
     if(r.width<=5||r.height<=2||rr.top<top+rr.height||rr.bottom>bottom-rr.height||x1<left||x2>right-2)continue
     if(!screen.contains(document.elementFromPoint(x1,y))||!screen.contains(document.elementFromPoint(x2,y)))continue
     good.push({token:match[0],x1,x2,y,rowLeft:r.left,rowRight:r.right,rowTop:rr.top,rowBottom:rr.bottom,cell:r.width/match[0].length,viewport:{top,bottom,left,right}})
    }
    good.sort((a,b)=>Math.abs(a.y-(top+bottom)/2)-Math.abs(b.y-(top+bottom)/2));return good[0]??null
   })()`)
   const selected=await wait('stable visible real RX row geometry',async()=>{
    const a=await geometry();if(!a)return false
    await delay(300)
    const b=await geometry()
    return b&&a.token===b.token&&Math.abs(a.x1-b.x1)<.5&&Math.abs(a.x2-b.x2)<.5&&Math.abs(a.y-b.y)<.5?b:false
   })
   assert.equal(await rx('A1'),pauseAt,'A1 markers must remain paused through geometry')
   evidence.searchSelection={geometry:selected}
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'none',buttons:0,x:selected.x1,y:selected.y})
   await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:selected.x1,y:selected.y})
   for(let i=1;i<=10;i++){await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:selected.x1+(selected.x2-selected.x1)*i/10,y:selected.y});await delay(20)}
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:selected.x2,y:selected.y})
   // xterm DOM renderer draws its actual selected cells as overlay divs. Do
   // not open search until a real selection covers the measured token row.
   const witness=()=>cdp.eval(`(()=>{const p=${pane('A1')},s=${js(selected)};return [...p?.querySelectorAll('.xterm-selection div')??[]].map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}}).find(r=>r.top<=s.y&&r.bottom>=s.y&&Math.abs(r.left-s.rowLeft)<=s.cell&&Math.abs(r.right-s.rowRight)<=s.cell)??null})()`)
   evidence.searchSelection.actualOverlay=await wait('actual xterm selected cells cover exact visible RX token',witness)
   await key('F','KeyF',70,10)
   const searchInput=inner(pane('A1'),'search-panel input.search-input')
   await wait('search opened with selected real RX',()=>cdp.eval(`(${searchInput})?.value===${js(selected.token)}`))
   await wait('actual selected query found one matching scrollback marker',()=>cdp.eval(`(${inner(pane('A1'),'search-panel .result-counter')})?.textContent.trim()==='1 / 1'`))
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
   await wait('cleared query retains local search focus',()=>cdp.eval(`(()=>{const e=${searchInput};return !!e&&e.value===''&&document.activeElement===e})()`))
   assert.equal(await cdp.eval(`!!(${inner(pane('A1'),'search-panel .result-counter')})`),false)

   // RC20 additive mark mode using two unique, genuinely received markers
   // from the paused peer; sibling streams continue and no key reaches them.
   const markButton=inner(pane('A1'),'search-panel button[aria-pressed]')
   // Choose two middle viewport rows, not the first two: closing Search
   // changes the visible row count and may clip the old top rows.
   const markers=await cdp.eval(`(()=>{const e=${pane('A1')};const all=[...new Set(e.querySelector('.xterm-rows').textContent.match(/WD_RX_A1_[0-9]{5}/g)??[])];return all.slice(Math.floor(all.length/2)-1,Math.floor(all.length/2)+1)})()`)
   assert.equal(markers.length,2,'need two actual peer markers for RC20 mark')
   await dockTrustedClick(markButton,'RC20 Mark mode')
   await wait('RC20 mark mode keeps search focus',()=>cdp.eval(`(${markButton})?.getAttribute('aria-pressed')==='true'&&document.activeElement===${searchInput}`))
   await cdp.call('Input.insertText',{text:markers.join('|')})
   const counter=inner(pane('A1'),'search-panel .result-counter')
   const markState=()=>cdp.eval(`(${counter})?.textContent.trim()`)
   const beforeNav=await wait('RC20 exact combined mark count',async()=>{const v=await markState();return /^[12] \/ 2$/.test(v??'')?v:null})
   await key('ArrowDown','ArrowDown',40)
   const afterNav=await wait('RC20 next combined mark',async()=>{const v=await markState();return /^[12] \/ 2$/.test(v??'')&&v!==beforeNav?v:null})
   await key('ArrowUp','ArrowUp',38);await wait('RC20 previous combined mark',async()=>(await markState())===beforeNav)

   async function focusSearchButton(label){
    // Opening Search has real autofocus; avoid moving the mouse over a
    // newly animated input if trusted focus already landed there.
    if(!await cdp.eval(`document.activeElement===${searchInput}`))await dockTrustedClick(searchInput,'RC21 start trusted Search Tab traversal')
    await wait('RC21 exact Search query focus before trusted Tab',()=>cdp.eval(`document.activeElement===${searchInput}`))
    for(let i=0;i<12;i++){
     const state=await cdp.eval(`(()=>{const e=document.activeElement;return {local:!!e?.closest('search-panel'),label:e?.textContent.trim(),tag:e?.tagName}})()`)
     assert.equal(state.local,true,'RC21 Tab left local Search controls')
     if(state.tag==='BUTTON'&&state.label===label)return
     await key('Tab','Tab',9)
    }throw Error('RC21 could not reach Search control '+label)
   }
   async function localControlKeys(label){
    await focusSearchButton(label)
    await key('Home','Home',36);await key('End','End',35);await key('c','KeyC',67,2)
    await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
    const focusedLabel=await cdp.eval('document.activeElement?.textContent.trim()');assert.equal(focusedLabel,label)
    evidence.rc21SearchLocalControls??=[];evidence.rc21SearchLocalControls.push(label)
   }
   await localControlKeys('Mark')
   await localControlKeys('Pin')
   const pinButton=text('tab-body.active search-panel button','Pin')
   await dockTrustedClick(pinButton,'RC21 actual Pin')
   await wait('RC21 Pin changed to Unpin',()=>cdp.eval(`!!(${text('tab-body.active search-panel button','Unpin')})`))

   await shot('rc20-multiple-real-rx-marks.png')
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
   await wait('RC20 mark query cleared',()=>cdp.eval(`(${searchInput})?.value===''&&!((${counter}))`))
   await dockTrustedClick(markButton,'RC20 exit Mark mode')
   await wait('RC20 ordinary search restored',()=>cdp.eval(`(${markButton})?.getAttribute('aria-pressed')==='false'&&document.activeElement===${searchInput}`))
   await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
   evidence.rc20Mark={markers,beforeNav,afterNav}
   evidence.checks.rc20ActualMultiMarkNavigationNoTX=true

   const palette=['rgb(163, 49, 49)','rgb(37, 92, 158)']
   const pinnedColors=peer=>cdp.eval(`(()=>{const e=${pane(peer)};if(!e)return [];return [...new Set([...e.querySelectorAll('.xterm-rows span')].map(n=>getComputedStyle(n).backgroundColor).filter(c=>${js(palette)}.includes(c)))].sort()})()`)
   const exactPinnedRows=peer=>cdp.eval(`(()=>{const e=${pane(peer)},r=e?.querySelector('.xterm-rows');if(!r)return [];return [...r.children].filter(n=>${js(markers)}.some(m=>n.textContent.includes(m))).map(n=>({marker:${js(markers)}.find(m=>n.textContent.includes(m)),colors:[...new Set([...n.querySelectorAll('span')].map(x=>getComputedStyle(x).backgroundColor).filter(c=>${js(palette)}.includes(c)))]}))})()`)
   const matchingRows=rows=>markers.every((marker,i)=>rows.some(x=>x.marker===marker&&x.colors.includes(palette[i])))
   // SearchAddon deliberately preserves the active xterm selection on
   // clearDecorations. That gray overlay masks bottom-layer pin color;
   // use an ordinary trusted click on an unmarked terminal row, not a
   // direct API call or injected style, then regain Search input focus.
   const selectionState=()=>cdp.eval(`(()=>{const e=${pane('A1')};return [...e?.querySelectorAll('.xterm-selection div')??[]].map(n=>{const r=n.getBoundingClientRect();return {top:r.top,left:r.left,width:r.width,height:r.height}}).filter(r=>r.width>0&&r.height>0)})()`)
   evidence.rc21PinnedSelectionOverlayBefore=await selectionState()
   const clearPoint=await wait('RC21 ordinary pointer on unmarked visible terminal row',()=>cdp.eval(`(()=>{const e=${pane('A1')},screen=e?.querySelector('.xterm-screen');if(!screen)return null;const bounds=screen.getBoundingClientRect();for(const row of [...screen.querySelectorAll('.xterm-rows>div')].slice(3,-3)){if(!row.textContent.includes('WD_RX_A1_')||${js(markers)}.some(m=>row.textContent.includes(m)))continue;const r=row.getBoundingClientRect(),x=r.left+12,y=r.top+r.height/2;if(y>bounds.top&&y<bounds.bottom&&screen.contains(document.elementFromPoint(x,y)))return {x,y}}return null})()`))
   await cdp.call('Input.dispatchMouseEvent',{...clearPoint,type:'mouseMoved',button:'none',buttons:0})
   await cdp.call('Input.dispatchMouseEvent',{...clearPoint,type:'mousePressed',button:'left',buttons:1,clickCount:1})
   await cdp.call('Input.dispatchMouseEvent',{...clearPoint,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
   await wait('RC21 genuine terminal selection overlay cleared',async()=>(await selectionState()).length===0)
   await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
   evidence.rc21PinnedSelectionCleared=true
   await dockTrustedClick(searchInput,'RC21 restore Search focus after genuine deselection')
   await wait('RC21 Search refocused',()=>cdp.eval(`document.activeElement===${searchInput}`))
   const preClose=await wait('RC21 exact two centered pinned rows visible after transient search clear',async()=>{const r=await exactPinnedRows('A1');evidence.rc21PinnedPreCloseDebug=r;return matchingRows(r)?r:null})


   const searchFocusProof={escapeEvents:[],heldFocus:false,naturalA:false,naturalB:false,outsideFocusRetained:false,zeroTX:false}
   evidence.nativeSearchEscapeFocus=searchFocusProof
   const exactSearchOwner=peer=>cdp.eval(`(()=>{const e=${pane(peer)},s=e?.querySelector('search-panel input.search-input');return !!e&&document.activeElement===s&&s.isConnected&&e===${activePane}})()`)
   assert.equal(await exactSearchOwner('A1'),true)
   assert.equal(await cdp.eval(`(()=>{const a=${pane('A1')},b=${pane('A2')};if(!a||!b)return false;window.__wdSearchOwners={A1:a,A2:b};return true})()`),true)
   assert.equal(await cdp.eval(`(()=>{const e=${searchInput};window.__wdSearchEscapeEvents=[];window.__wdSearchEscapeObserve=ev=>{if(ev.key==='Escape')window.__wdSearchEscapeEvents.push({type:ev.type,repeat:ev.repeat,trusted:ev.isTrusted,exactInput:ev.target===e})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdSearchEscapeObserve,true);return !!e})()`),true)
   try{
    await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,autoRepeat:false})
    await delay(125)
    await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,autoRepeat:true})
    await delay(125)
    assert.equal(await exactSearchOwner('A1'),true,'Held Escape must not close Search or change owner')
    searchFocusProof.heldFocus=true
    await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
   }finally{
    await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    searchFocusProof.escapeEvents=await cdp.eval(`(()=>{for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdSearchEscapeObserve,true);return window.__wdSearchEscapeEvents})()`)
   }
   assert.deepEqual(searchFocusProof.escapeEvents.map(e=>[e.type,e.repeat,e.trusted,e.exactInput]),[['keydown',false,true,true],['keydown',true,true,true],['keyup',false,true,true]])
   const naturalTerminal=peer=>cdp.eval(`(()=>{const e=${pane(peer)};return !!e&&window.__wdSearchOwners?.[${js(peer)}]===e&&!e.querySelector('search-panel')&&document.activeElement===e.querySelector('.xterm-helper-textarea')&&e===${activePane}})()`)
   await wait('actual Search close restores exact A1 terminal naturally after animation',()=>naturalTerminal('A1'))
   await delay(200);assert.equal(await naturalTerminal('A1'),true);searchFocusProof.naturalA=true
   // Prove the natural handoff is usable, not just document.activeElement.
   // No focus() or pointer rescue before the ordinary fresh trusted input.
   assert.equal(await naturalTerminal('A1'),true)
   const qBefore={A1:a1base,A2:a2base,B1:b0}
   await exact('A1',qBefore.A1);await exact('A2',qBefore.A2);await exact('B1',qBefore.B1)
   assert.equal(await cdp.eval(`(()=>{const e=window.__wdSearchOwners.A1?.querySelector('.xterm-helper-textarea');if(!e||document.activeElement!==e)return false;window.__wdSearchFreshQ=[];window.__wdSearchFreshQListener=ev=>{if(ev.code==='KeyQ')window.__wdSearchFreshQ.push({type:ev.type,key:ev.key,code:ev.code,trusted:ev.isTrusted,exactTextarea:ev.target===e,repeat:ev.repeat,modified:ev.ctrlKey||ev.altKey||ev.shiftKey||ev.metaKey})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdSearchFreshQListener,true);return true})()`),true)
   try{await keyLetter('q')}finally{searchFocusProof.qEvents=await cdp.eval(`(()=>{for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdSearchFreshQListener,true);return window.__wdSearchFreshQ})()`)}
   assert.deepEqual(searchFocusProof.qEvents.map(e=>[e.type,e.key,e.code,e.trusted,e.exactTextarea,e.repeat,e.modified]),[['keydown','q','KeyQ',true,true,false,false],['keyup','q','KeyQ',true,true,false,false]])
   const qExpected=Buffer.concat([qBefore.A1,Buffer.of(0x71)])
   await exact('A1',qExpected);await exact('A2',qBefore.A2);await exact('B1',qBefore.B1)
   const qAfter=await tx('A1');assert.ok(qAfter.equals(qExpected))
   searchFocusProof.freshQ={exactA1:true,beforeBytes:qBefore.A1.length,afterBytes:qAfter.length,deltaHex:qAfter.subarray(qBefore.A1.length).toString('hex'),a2Unchanged:(await tx('A2')).equals(qBefore.A2),b1Unchanged:(await tx('B1')).equals(qBefore.B1),naturalFocusRemained:await naturalTerminal('A1')}
   assert.ok(searchFocusProof.freshQ.a2Unchanged&&searchFocusProof.freshQ.b1Unchanged&&searchFocusProof.freshQ.naturalFocusRemained)
   // All subsequent existing peer assertions begin from this one deliberate
   // byte, after the exact three-peer ledger above has passed.
   a1base=qExpected
   await wait('explicit close restores terminal search panel absence',()=>cdp.eval(`!(${searchInput})`));await focusS('A1')
   await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
   assert.deepEqual(await connections(),['A1','A2','B1'])

   const colors=await wait('RC21 real colored pinned marks remain after Search closes',async()=>{const rows=await exactPinnedRows('A1'),x=await pinnedColors('A1');evidence.rc21PinnedPostCloseDebug={rows,colors:x};return x.length===2&&matchingRows(rows)?x:null})
   assert.deepEqual(await pinnedColors('A2'),[])
   await shot('rc21-pinned-colors-after-close.png')
   await select('B','B1');assert.deepEqual(await pinnedColors('B1'),[])
   await select('A','A1');await wait('RC21 pinned colors survive switch',async()=>JSON.stringify(await pinnedColors('A1'))===JSON.stringify(colors)&&matchingRows(await exactPinnedRows('A1')))
   await focusTextarea('A1');await key('F','KeyF',70,10)
   await wait('RC21 reopen Search shows pinned snapshot and real autofocus',()=>cdp.eval(`!!(${text('tab-body.active search-panel button','Unpin')})&&document.activeElement===${searchInput}`));await delay(350)
   await localControlKeys('Unpin')
   await dockTrustedClick(text('tab-body.active search-panel button','Unpin'),'RC21 Unpin exact pane')
   await key('Escape','Escape',27)
   await wait('RC21 Unpin leaves no colored marks',async()=>(await pinnedColors('A1')).length===0&&!await cdp.eval(`!!(${searchInput})`))
   await focusS('A1');await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
   evidence.rc21PinnedColors={colors,preClose,otherPeerEmpty:true,afterClose:true,afterSwitch:true,cleared:true}
   evidence.checks.rc21NativePinColorsPersistenceAndFocusedControlsZeroTX=true

   // RC23 additive manager gate. Start after untouched RC21 Unpin/clear;
   // use the same paused RX stream and peer baselines, but a fresh pin set.
   // No direct Angular/terminal/clipboard write is used to drive the manager.
   // The previous Search path explicitly closed. Re-enter via a real pointer
   // in A1, not a programmatic textarea focus that can leave the split-leaf
   // command context elsewhere, then prove the full native shortcut chord.
   await dockTrustedClick(inner(pane('A1'),'.xterm-screen'),'RC23 fresh Search real focused terminal')
   const freshFocus=()=>cdp.eval(`(()=>{const a=${pane('A1')},b=${pane('A2')},el=document.activeElement;return {a:!!a?.closest('.child.focused'),b:!!b?.closest('.child.focused'),textarea:el===a?.querySelector('.xterm-helper-textarea'),panels:[...document.querySelectorAll('tab-body.active search-panel')].map(p=>({peer:p.closest('ssh-tab')?.querySelector('.xterm-rows')?.textContent.match(/WD_RX_([AB][0-9]+)_/)?.[1]??null,visible:!!p.getClientRects().length,focused:p.contains(el)}))}})()`)
   const stableFresh=await wait('RC23 actual A1 split leaf and stable terminal focus',async()=>{const f=await freshFocus();if(!f.a||f.b||!f.textarea||f.panels.length)return null;await delay(150);const g=await freshFocus();return g.a&&!g.b&&g.textarea&&!g.panels.length?g:null})
   evidence.rc23FreshSearch={before:stableFresh}
   const setupWitness=await cdp.eval(`(()=>{const a=${pane('A1')};if(!a||document.activeElement!==a.querySelector('.xterm-helper-textarea')||!a.closest('.child.focused'))return false;window.__wdFreshSearch=[];window.__wdFreshSearchListener=e=>{const p=e.target?.closest?.('ssh-tab');window.__wdFreshSearch.push({type:e.type,key:e.key,code:e.code,trusted:e.isTrusted,repeat:e.repeat,ctrl:e.ctrlKey,shift:e.shiftKey,alt:e.altKey,meta:e.metaKey,a:p===a,textarea:e.target===a.querySelector('.xterm-helper-textarea'),search:!!e.target?.closest?.('search-panel')})};for(const name of ['keydown','keyup'])document.addEventListener(name,window.__wdFreshSearchListener,true);return true})()`)
   assert.equal(setupWitness,true)
   const freshKeys=[{type:'rawKeyDown',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,modifiers:2},{type:'rawKeyDown',key:'Shift',code:'ShiftLeft',windowsVirtualKeyCode:16,modifiers:10},{type:'rawKeyDown',key:'F',code:'KeyF',windowsVirtualKeyCode:70,modifiers:10},{type:'keyUp',key:'F',code:'KeyF',windowsVirtualKeyCode:70,modifiers:10},{type:'keyUp',key:'Shift',code:'ShiftLeft',windowsVirtualKeyCode:16,modifiers:2},{type:'keyUp',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,modifiers:0}]
   try{for(const k of freshKeys){await cdp.call('Input.dispatchKeyEvent',k);await delay(30)}}finally{evidence.rc23FreshSearch.keys=await cdp.eval(`(()=>{for(const name of ['keydown','keyup'])document.removeEventListener(name,window.__wdFreshSearchListener,true);return window.__wdFreshSearch})()`)}
   const sent=evidence.rc23FreshSearch.keys
   assert.deepEqual(sent.map(e=>[e.key,e.type]),freshKeys.map(e=>[e.key,e.type==='rawKeyDown'?'keydown':'keyup']),'RC23 physical Search chord witness differs')
   assert.ok(sent.every(e=>e.trusted&&!e.repeat&&!e.alt&&!e.meta&&e.a)&&sent.slice(0,3).every(e=>e.textarea),'RC23 fresh Search chord did not originate in actual A1')
   assert.deepEqual(sent.map(e=>[e.ctrl,e.shift]),[[true,false],[true,true],[true,true],[true,true],[true,false],[false,false]])
   await wait('RC23 fresh Search focus after actual chord',async()=>{const v=await freshFocus();evidence.rc23FreshSearch.after=v;return v.a&&!v.b&&v.panels.length===1&&v.panels[0].peer==='A1'&&v.panels[0].visible&&v.panels[0].focused&&await cdp.eval(`document.activeElement===${searchInput}`)})
   await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
   const managerMark=text('tab-body.active search-panel button','Mark')
   if(await cdp.eval(`(${managerMark})?.getAttribute('aria-pressed')!=='true'`))await dockTrustedClick(managerMark,'RC23 enter fresh Mark mode')
   await cdp.call('Input.insertText',{text:markers.join('|')})
   await wait('RC23 fresh marks found',async()=>/^[12] \/ 2$/.test(await markState()))
   await dockTrustedClick(text('tab-body.active search-panel button','Pin'),'RC23 fresh pin set')
   const managerButton=text('tab-body.active search-panel button','Marks')
   const drawer=inner(pane('A1'),'search-panel [aria-label="Pinned mark patterns"]')
   await wait('RC23 manager closed by default',()=>cdp.eval(`(${managerButton})?.getAttribute('aria-expanded')==='false'&&!(${drawer})`))
   const drawerControl=(klass,t)=>inner(drawer,`${klass}[aria-label=${JSON.stringify(t)}]`)
   const managerSnapshot=()=>cdp.eval(`(()=>{const d=${drawer};if(!d)return null;return {caption:d.querySelector('.pinned-mark-caption')?.textContent.trim(),rows:[...d.querySelectorAll('.pinned-mark-row')].map(r=>({text:r.querySelector('input').value,readonly:r.querySelector('input').readOnly,enabled:r.querySelector('.pinned-mark-toggle').getAttribute('aria-pressed')==='true',count:Number(r.querySelector('.pinned-mark-count').textContent),color:getComputedStyle(r.querySelector('.pinned-mark-swatch')).backgroundColor,choice:r.querySelector('select').selectedOptions[0]?.textContent.trim()}))}})()`)
   const managerPeers=async()=>{assert.deepEqual(await connections(),['A1','A2','B1']);await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)}
   const managerState=async(label,want)=>wait('RC23 '+label,async()=>{const s=await managerSnapshot();return s&&JSON.stringify(s.rows)===JSON.stringify(want)?s:null})
   const managerRow=(i,enabled=true,count=enabled?1:0,color=palette[i],choice=['Red','Blue'][i])=>({text:markers[i],readonly:true,enabled,count,color,choice})
   const baseRows=[managerRow(0),managerRow(1)]
   // Reacquire current unmarked A1 token geometry after Search/pane changes.
   // The old RC21 coordinate is only valid for its own selection witness.
   const clearPointerHits=[]
   function managerClearHit(previous){
    return cdp.eval(`(()=>{const p=${pane('A1')},screen=p?.querySelector('.xterm-screen');if(!screen)return null;const bounds=screen.getBoundingClientRect(),pr=p.getBoundingClientRect(),prev=${js(previous??null)};for(const row of [...screen.querySelectorAll('.xterm-rows>div')].slice(3,-3)){const match=row.textContent.match(/WD_RX_A1_[0-9]{5}/),token=match?.[0];if(!token||${js(markers)}.includes(token)||(prev&&prev.token!==token))continue;
      const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT),nodes=[];let offset=0,n;while(n=walker.nextNode()){nodes.push({n,from:offset,to:offset+n.length});offset+=n.length}
      const a=nodes.find(v=>v.from<=match.index&&v.to>match.index),end=match.index+token.length,b=nodes.find(v=>v.from<end&&v.to>=end);if(!a||!b)continue;
      const range=document.createRange();range.setStart(a.n,match.index-a.from);range.setEnd(b.n,end-b.from);const r=range.getBoundingClientRect(),rr=row.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
      if(r.width<=5||r.height<=2||rr.top<Math.max(bounds.top,pr.top)||rr.bottom>Math.min(bounds.bottom,pr.bottom)||x<=Math.max(bounds.left,pr.left)||x>=Math.min(bounds.right,pr.right)||!screen.contains(document.elementFromPoint(x,y)))continue;
      if(prev){if(Math.abs(x-prev.x)>.5||Math.abs(y-prev.y)>.5)continue;window.__wdMarkClear=null;screen.addEventListener('mousedown',ev=>{window.__wdMarkClear={trusted:ev.isTrusted,within:screen.contains(ev.target),button:ev.button,x:ev.clientX,y:ev.clientY}},{capture:true,once:true})}
      return {x,y,token}}return null})()`)
   }
   async function clearManagerSelection(label){
    // Retry only before any press. Hover could expose a tooltip or cause a
    // layout change: require a second actual hit on the same token center.
    const hit=await wait('RC23 stable current unmarked terminal token '+label,async()=>{const before=await managerClearHit();if(!before)return null;await cdp.call('Input.dispatchMouseEvent',{x:before.x,y:before.y,type:'mouseMoved',button:'none',buttons:0});await delay(150);const after=await managerClearHit(before);return after?{before,after}:null})
    const {x,y,token}=hit.after
    await cdp.call('Input.dispatchMouseEvent',{x,y,type:'mousePressed',button:'left',buttons:1,clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{x,y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
    const witness=await wait('RC23 trusted current terminal pointer '+label,()=>cdp.eval('window.__wdMarkClear'))
    assert.equal(witness.trusted,true);assert.equal(witness.within,true);assert.equal(witness.button,0);assert.ok(Math.abs(witness.x-x)<=1&&Math.abs(witness.y-y)<=1,'RC23 actual pointer coordinate differs')
    assert.equal(hit.before.token,token);assert.ok(Math.abs(hit.before.x-x)<=.5&&Math.abs(hit.before.y-y)<=.5)
    await wait('RC23 actual transient selection cleared '+label,async()=>(await selectionState()).length===0)
    clearPointerHits.push({label,...hit,witness})
   }
   const observedColors=peer=>cdp.eval(`(()=>{const r=(${pane(peer)})?.querySelector('.xterm-rows');return [...r?.children??[]].filter(n=>${js(markers)}.some(m=>n.textContent.includes(m))).map(n=>({marker:${js(markers)}.find(m=>n.textContent.includes(m)),colors:[...new Set([...n.querySelectorAll('span')].map(x=>getComputedStyle(x).backgroundColor).filter(c=>${js([palette[0],palette[1],'rgb(0, 111, 119)'])}.includes(c)))]}))})()`)
   // Clear transient search and its selection before measuring the actual
   // persistent decorations; the independent drawer must not require a query.
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
   await wait('RC23 fresh transient query cleared',()=>cdp.eval(`(${searchInput})?.value===''&&!((${counter}))`))
   await clearManagerSelection('initial')
   await dockTrustedClick(searchInput,'RC23 fresh manager search focus')
   const initialPainted=await wait('RC23 fresh visible persistent colors',async()=>{const r=await observedColors('A1');return matchingRows(r)?r:null})
   await dockTrustedClick(managerButton,'RC23 open manager drawer')
   const managerInitial=await managerState('exact initial two mark rows',baseRows)
   assert.match(managerInitial.caption,/scanned rows/);assert.match(managerInitial.caption,/Maximum 512 colored spans/)
   // RC31 pinned literal Find: compare the exact existing two owned rows,
   // then leave both colors and enable flags as before.
   const findPin=drawerControl('button','Find mark '+markers[0])
   await wait('RC31 exact enabled Find mark row',()=>cdp.eval(`(()=>{const e=${findPin};if(!e||e.disabled)return false;e.focus();return document.activeElement===e})()`))
   const markFindTerminal=inner(pane('A1'),'.xterm-helper-textarea')
   assert.equal(await cdp.eval(`(()=>{const button=${findPin},terminal=${markFindTerminal};if(button!==document.activeElement||!terminal)return false;window.__wdFindMarkKeys=[];const f=e=>{if(e.code==='Enter')window.__wdFindMarkKeys.push({type:e.type,trusted:e.isTrusted,repeat:e.repeat,target:e.target===button?'find':e.target===terminal?'terminal':'other'})};window.__wdFindMarkKeysCleanup=()=>{window.removeEventListener('keydown',f,true);window.removeEventListener('keyup',f,true)};window.addEventListener('keydown',f,true);window.addEventListener('keyup',f,true);return true})()`),true)
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:false})
   await focusTextarea('A1')
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true})
   await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
   const findMarkKeys=await cdp.eval('window.__wdFindMarkKeysCleanup();window.__wdFindMarkKeys')
   assert.deepEqual(findMarkKeys.map(e=>[e.type,e.target,e.repeat]),[['keydown','find',false],['keydown','terminal',true],['keyup','terminal',false]])
   assert.ok(findMarkKeys.every(e=>e.trusted));await managerPeers()
   assert.equal(await cdp.eval(`(${searchInput})?.value`),'');await managerState('RC31 held crossing kept exact pins',baseRows)
   await dockTrustedClick(findPin,'RC31 actual owned Find mark row')
   await wait('RC31 exact selected pin query and local input focus',()=>cdp.eval(`(${searchInput})?.value===${js(markers[0])}&&document.activeElement===${searchInput}`))
   await wait('RC31 actual selected terminal match',async()=>(await selectionState()).length>0)
   await managerState('RC31 Find preserved other pins, enabled flags and colors',baseRows);await managerPeers()
   // Return to precisely the original empty transient query and deselection
   // state; store this extra independent pointer witness separately.
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8);await wait('RC31 reset transient query',()=>cdp.eval(`(${searchInput})?.value===''&&!(${counter})`))
   await clearManagerSelection('rc31-find-reset');const markFindReset=clearPointerHits.pop();assert.equal(markFindReset.label,'rc31-find-reset')
   await managerState('RC31 reset retained exact pins',baseRows)
   evidence.rc31MarkFind={query:markers[0],heldKeys:findMarkKeys,matchSelected:true,pinsUnchanged:true,zeroTX:true,reset:markFindReset}
   evidence.checks.rc31NativePinnedMarkFindExactNoTX=true
   const copyTarget=drawerControl('input','Mark text '+markers[0])
   await clipboard('RC23_CLEAR_CLIPBOARD_'+nonce)
   await dockTrustedClick(copyTarget,'RC23 readonly mark text focus')
   await wait('RC23 exact local readonly focus',()=>cdp.eval(`document.activeElement===${copyTarget}`))
   await key('a','KeyA',65,2);await key('c','KeyC',67,2)
   const {stdout:markClip}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
   assert.equal(Buffer.from(markClip.trim(),'base64').toString('utf8'),markers[0]);await managerPeers()
   const disable=drawerControl('button','Disable mark '+markers[0])
   await key('Tab','Tab',9)
   await wait('RC23 native Tab exact disable control',()=>cdp.eval(`document.activeElement===${disable}`))
   const disableViewport=await viewport('A1')
   await key('Home','Home',36);await key('End','End',35);await key('c','KeyC',67,2)
   await key('Enter','Enter',13)
   const disabledRows=[managerRow(0,false),managerRow(1)]
   const managerDisabled=await managerState('keyboard disable exact pattern',disabledRows)
   assert.equal(await cdp.eval(`(${findPin})?.disabled`),true);evidence.rc31MarkFind.disabledCannotFind=true
   const disabledPainted=await wait('RC23 disabled actual red decoration disappears only',async()=>{const r=await observedColors('A1');return r.some(v=>v.marker===markers[0]&&!v.colors.includes(palette[0]))&&r.some(v=>v.marker===markers[1]&&v.colors.includes(palette[1]))?r:null})
   assert.deepEqual(await viewport('A1'),disableViewport,'RC23 local controls shifted terminal viewport');await managerPeers()
   await wait('RC23 local toggle kept focus',()=>cdp.eval(`document.activeElement===${drawerControl('button','Enable mark '+markers[0])}`))
   await key(' ','Space',32,0,' ')
   const managerEnabled=await managerState('keyboard re-enable exact pattern',baseRows);await managerPeers()
   const enabledPainted=await wait('RC23 re-enabled actual red decoration returns',async()=>{const r=await observedColors('A1');return matchingRows(r)?r:null})
   const color=drawerControl('select','Color for '+markers[1])
   await dockTrustedClick(copyTarget,'RC23 tab to color selector from readonly field')
   for(let i=0;i<7;i++)await key('Tab','Tab',9)
   await wait('RC23 native Tab exact color selector',()=>cdp.eval(`document.activeElement===${color}`))
   await key('Home','Home',36)
   for(let i=0;i<5;i++)await key('ArrowDown','ArrowDown',40)
   const recoloredRows=[managerRow(0),managerRow(1,true,1,'rgb(0, 111, 119)','Teal')]
   const managerRecolored=await managerState('native color selection',recoloredRows);await managerPeers()
   // Close only the drawer via Escape from a keyboard-focused element.
   await key('Escape','Escape',27)
   await wait('RC23 Escape drawer only, retains local Search',()=>cdp.eval(`!(${drawer})&&document.activeElement===${searchInput}`))
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
   await wait('RC23 clear transient query before visual pin check',()=>cdp.eval(`(${searchInput})?.value===''&&!((${counter}))`))
   // Remove only transient selection using the same ordinary pointer method.
   await clearManagerSelection('recolored')
   const managerPainted=await wait('RC23 actual recolored terminal cells',async()=>{const r=await observedColors('A1');return recoloredRows.every(v=>r.some(x=>x.marker===v.text&&x.colors.includes(v.color)))?r:null})
   await dockTrustedClick(searchInput,'RC23 return to Search')
   await dockTrustedClick(managerButton,'RC23 reopen preserved drawer');await managerState('drawer retained exact settings',recoloredRows)
   await select('B','B1');await focusTextarea('B1');await key('F','KeyF',70,10)
   const bSearch=inner(pane('B1'),'search-panel input.search-input')
   await wait('RC23 other pane Search focused and independent',()=>cdp.eval(`document.activeElement===${bSearch}&&!(${inner(pane('B1'),'search-panel [aria-label="Pinned mark patterns"]')})&&!(${inner(pane('B1'),'search-panel button[aria-expanded]')})`))
   assert.equal(await cdp.eval(`(()=>{const b=${pane('B1')};if(!b)return false;window.__wdSearchOwners.B1=b;return true})()`),true)
   await key('Escape','Escape',27);await wait('RC23 other pane Search closes',()=>cdp.eval(`!(${bSearch})`))
   await wait('actual Search close restores exact B1 terminal naturally after animation',()=>naturalTerminal('B1'))
   await delay(200);assert.equal(await naturalTerminal('B1'),true);searchFocusProof.naturalB=true
   assert.deepEqual(await pinnedColors('B1'),[]);await managerPeers()
   await select('A','A1')
   if(!await cdp.eval(`!!(${searchInput})`)){await focusTextarea('A1');await key('F','KeyF',70,10)}
   await wait('RC23 return original pane with existing pin toggle',()=>cdp.eval(`!!(${managerButton})`))
   if(!await cdp.eval(`!!(${drawer})`))await dockTrustedClick(managerButton,'RC23 reopen after switching pane')
   const managerReturned=await managerState('original pane retained colors/counts',recoloredRows)
   const additional=await cdp.eval(`(()=>{const r=(${pane('A1')})?.querySelector('.xterm-rows');return [...new Set(r?.textContent.match(/WD_RX_A1_[0-9]{5}/g)??[])].find(m=>!${js(markers)}.includes(m))??null})()`)
   assert.ok(additional,'RC23 needs real third RX marker');await dockTrustedClick(searchInput,'RC23 enter additive literal')
   if(await cdp.eval(`(${managerMark})?.getAttribute('aria-pressed')!=='true'`))await dockTrustedClick(managerMark,'RC23 restore Mark mode after pane change')
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8);await cdp.call('Input.insertText',{text:additional})
   await dockTrustedClick(text('tab-body.active search-panel .pinned-mark-actions button','Add from query'),'RC23 add genuine RX term')
   const third={text:additional,readonly:true,enabled:true,count:1,color:'rgb(37, 92, 158)',choice:'Blue'}
   const managerAdded=await managerState('third pattern added, prior colors intact',[...recoloredRows,third])
   await dockTrustedClick(drawerControl('button','Remove mark '+markers[0]),'RC23 remove exactly one pattern')
   const managerRemoved=await managerState('only requested mark removed',[recoloredRows[1],third]);await managerPeers()
   await shot('rc23-mark-manager-native.png')
   await dockTrustedClick(text('tab-body.active search-panel .pinned-mark-actions button','Clear all'),'RC23 clear all pins')
   await wait('RC23 clear all removes manager and Unpin',()=>cdp.eval(`!(${drawer})&&!(${managerButton})&&!(${text('tab-body.active search-panel button','Unpin')})&&document.activeElement===${searchInput}`))
   await key('a','KeyA',65,2);await key('Backspace','Backspace',8);await key('Escape','Escape',27)
   await wait('RC23 clear all leaves no pinned colors after Search closes',async()=>!await cdp.eval(`!!(${searchInput})`)&&(await pinnedColors('A1')).length===0&&(await observedColors('A1')).every(r=>!r.colors.length))
   // Close a fresh Search and immediately choose the visible sibling pane via
   // a trusted pointer. No scripted focus rescue before the ownership witness.
   await dockTrustedClick(inner(pane('A1'),'.xterm-screen'),'fresh terminal before outside-focus Search test')
   await key('F','KeyF',70,10)
   await wait('fresh Search owns exact A1 input',()=>exactSearchOwner('A1'))
   const siblingTarget=inner(pane('A2'),'.xterm-screen')
   const siblingHit=await wait('exact visible sibling A2 pointer point',()=>dockHit(siblingTarget))
   await cdp.call('Input.dispatchMouseEvent',{...siblingHit,type:'mouseMoved',button:'none',buttons:0})
   await delay(150)
   const siblingAgain=await wait('stable sibling A2 pointer point',()=>dockHit(siblingTarget))
   assert.ok(Math.abs(siblingHit.x-siblingAgain.x)<1&&Math.abs(siblingHit.y-siblingAgain.y)<1)
   assert.equal(await exactSearchOwner('A1'),true)
   assert.equal(await cdp.eval(`(()=>{const e=${siblingTarget},p=(${searchInput})?.closest('search-panel');if(!e||!p)return false;window.__wdSearchOutsideWitness=null;e.addEventListener('mousedown',ev=>{window.__wdSearchOutsideWitness={trusted:ev.isTrusted,within:e.contains(ev.target),button:ev.button,oldPanelMounted:p.isConnected}},{capture:true,once:true});return true})()`),true)
   await key('Escape','Escape',27)
   await cdp.call('Input.dispatchMouseEvent',{...siblingAgain,type:'mousePressed',button:'left',buttons:1,clickCount:1})
   await cdp.call('Input.dispatchMouseEvent',{...siblingAgain,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
   searchFocusProof.outsidePointer=await cdp.eval('window.__wdSearchOutsideWitness')
   assert.ok(searchFocusProof.outsidePointer?.trusted&&searchFocusProof.outsidePointer.within&&searchFocusProof.outsidePointer.button===0)
   await wait('A2 chosen focus persists after A1 Search leaves',async()=>!await cdp.eval(`!!(${searchInput})`)&&await naturalTerminal('A2'))
   await delay(350);assert.equal(await naturalTerminal('A2'),true)
   searchFocusProof.outsideFocusRetained=true
   await managerPeers();searchFocusProof.zeroTX=true
   evidence.checks.nativeSearchEscapeHeldReleaseNaturalOwnerAndOutsideNoTX=true
   await dockTrustedClick(inner(pane('A1'),'.xterm-screen'),'restore original A1 after actual outside-focus proof')
   await wait('explicit original A1 focus restored only after proof',()=>naturalTerminal('A1'));await managerPeers()
   await focusS('A1');await managerPeers()
   evidence.rc23MarkManager={initial:managerInitial,disabled:managerDisabled,enabled:managerEnabled,recolored:managerRecolored,returned:managerReturned,added:managerAdded,removed:managerRemoved,painted:managerPainted,clearPointerHits,initialPainted,disabledPainted,enabledPainted,clipboardExact:true,closedByDefault:true,otherPaneIndependent:true,viewportStable:true,cleared:true,zeroTX:true,positiveLinkedTo:'resumeOneExplicitTX'}
   evidence.checks.rc23NativeMarkManagerLocalControlsAndPeerScopeNoTX=true

   evidence.checks.searchSelectedHistoryLocalNoTX=true
   assert.equal(await rx('A1'),pauseAt,'A1 synthetic stream advanced while search selected')
   evidence.checks.searchStablePeerGeometry=true
  }finally{
   // On success or failure, release the fixture-only pause before the
   // continuous RX/log browse regressions or the outer STOP cleanup.
   await writeFile(control,'RESUME_SEARCH_A1')
  }
  await wait('synthetic A1 search resume acknowledged',async()=> (await status())?.sessions?.A1?.searchPaused===false)
  await wait('A1 stream resumes before live log browsing',async()=>await rx('A1')>=pauseAt+2)
  await exact('A1',a1base);await exact('A2',a2base);await exact('B1',b0)
  assert.deepEqual(await connections(),['A1','A2','B1'])
  evidence.checks.searchA1ResumedBeforeLiveBrowse=true

  await wait('initial scrollback available',async()=>await rx('A1')>=100);await focusTextarea('A1');await command('Browse logs with manual input locked')
  await wait('real browse resume control',()=>cdp.eval(`!!(${inner(pane('A1'),'.log-browse-resume')})`));assert.equal(await cdp.eval(`!!(${inner(pane('A2'),'.log-browse-resume')})`),false)
  await focusTextarea('A1');await key('Home','Home',36);await wait('Home reaches actual beginning of received scrollback',async()=>{const v=await viewport('A1');return v?.first&&Number(v.first.split('_').at(-1))<=2});evidence.checks.homeBrowsesLocally=true;await key('PageDown','PageDown',34);await wait('PageDown visibly advances one historical page',async()=>{const v=await viewport('A1');return v?.first&&Number(v.first.split('_').at(-1))>=10});await key('PageUp','PageUp',33);await wait('PageUp visibly returns to beginning',async()=>{const v=await viewport('A1');return v?.first&&Number(v.first.split('_').at(-1))<=2});await key('ArrowUp','ArrowUp',38);await wait('ArrowUp visibly reaches first RX line',async()=>{const v=await viewport('A1');return v?.first&&Number(v.first.split('_').at(-1))===1});await key('ArrowDown','ArrowDown',40);await wait('ArrowDown visibly advances one RX line',async()=>{const v=await viewport('A1');return v?.first&&Number(v.first.split('_').at(-1))===2});await delay(200);evidence.checks.pageAndArrowNavigateLocally=true;const anchored=await wait('history viewport above live tail',async()=>{const v=await viewport('A1');return v?.first&&v.lastSequence!==null&&await rx('A1')-v.lastSequence>30?v:false})
  await key('c','KeyC',67,2);await keyLetter('q');await clipboard('WD_LOCKED_'+nonce);await key('V','KeyV',86,10)
  const rxWhile=await rx('A1');await wait('continuous peer RX while browsing',async()=>await rx('A1')>=rxWhile+6);await exact('A1',a1base);await exact('A2',a2base);assert.equal(await cdp.eval(`!!document.querySelector('ngb-modal-window')`),false)
  const afterRx=await viewport('A1');assert.equal(afterRx.first,anchored.first,'read-only history followed live RX unexpectedly');assert.equal(afterRx.lastSequence,anchored.lastSequence,'history visible last row shifted during live RX');evidence.checks.historyViewportStable=true;const rxAtEnd=await rx('A1');await key('End','End',35);await wait('End browses locally to live tail at keystroke',async()=>{const v=await viewport('A1');return v?.lastSequence!==null&&v?.lastSequence>=rxAtEnd-5&&v.first!==anchored.first});evidence.checks.endBrowsesLocally=true;await exact('A1',a1base);await assertRxThrough('A1',rxWhile+5);evidence.checks.manualKeysAndClipboardNoTX=true;evidence.checks.RXContinuous=true;await shot('rc8-log-browse-locked.png')
  await select('A','A2');await focusTextarea('A2');await key('I','KeyI',73,11);await wait('actual all-tabs broadcast mode',()=>cdp.eval(`(()=>{const e=document.querySelector('.broadcast-status-warning');return !!e&&getComputedStyle(e).display!=='none'})()`));await keyLetter('z');await exact('A2',Buffer.concat([a2base,Buffer.from('z')]));await exact('B1',Buffer.concat([b0,Buffer.from('z')]));await exact('A1',a1base);evidence.checks.broadcastDoesNotReachLockedPane=true
  // Real protocol Home/End must traverse the same explicit multifocus
  // target set as ordinary z, never the old direct+native duplicate route.
  const navBytes=Buffer.from('1b4f481b4f46','hex'),zBytes=Buffer.from('z')
  const navPeers=['A1','A2','B1']
  async function actualNavigationKey(session,k,num){
   const target=inner(pane(session),'.xterm-helper-textarea')
   assert.equal(await cdp.eval(`(()=>{const e=${target};if(!e||document.activeElement!==e)return false;window.__wdNavEvents=[];const observe=event=>window.__wdNavEvents.push({type:event.type,key:event.key,code:event.code,repeat:event.repeat,trusted:event.isTrusted,exactTarget:event.target===e,focused:document.activeElement===e,time:event.timeStamp});e.addEventListener('keydown',observe,{capture:true,once:true});e.addEventListener('keyup',observe,{capture:true,once:true});return true})()`),true,'exact focused xterm helper required for actual navigation key')
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code:k,windowsVirtualKeyCode:num,modifiers:0})
   await delay(80)
   await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,windowsVirtualKeyCode:num,modifiers:0})
   const observed=await wait('trusted actual '+session+' '+k+' keydown/up',()=>cdp.eval('window.__wdNavEvents?.length===2?window.__wdNavEvents:null'))
   assert.deepEqual(observed.map(({time,...event})=>event),['keydown','keyup'].map(type=>({type,key:k,code:k,repeat:false,trusted:true,exactTarget:true,focused:true})))
   assert.ok(observed[1].time-observed[0].time>=55,'navigation key hold was not an actual down/up interval')
   evidence.actualNavigationKeys??=[];evidence.actualNavigationKeys.push({session,key:k,events:observed})
  }
  async function actualNavigationPair(session){await actualNavigationKey(session,'Home',36);await actualNavigationKey(session,'End',35)}
  async function exactNav(a1,a2,b1){await exact('A1',a1);await exact('A2',a2);await exact('B1',b1);assert.deepEqual(await connections(),navPeers);for(const s of navPeers)assert.equal((await status()).sessions[s].closed,false)}
  async function cancelBroadcastOn(session){
   const screen=inner(pane(session),'.xterm-screen')
   const p=await wait('exact terminal pointer hit to cancel broadcast '+session,()=>cdp.eval(`(()=>{const e=${screen};if(!e)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`))
   await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0})
   await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:1})
   await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  }
  const afterZ_A2=Buffer.concat([a2base,zBytes]),afterZ_B1=Buffer.concat([b0,zBytes])
  // All tabs mode is still enabled from the existing z gate. A1 remains
  // physically open, but its read-only log browse must reject every byte.
  await focusTextarea('A2');await actualNavigationPair('A2')
  const broadcast_A2=Buffer.concat([afterZ_A2,navBytes]),broadcast_B1=Buffer.concat([afterZ_B1,navBytes])
  await exactNav(a1base,broadcast_A2,broadcast_B1)
  evidence.checks.navigationBroadcastAcrossTabsExactOnceLockedPaneZero=true
  // Cancel broadcast via a real left click in the exact active terminal.
  await cancelBroadcastOn('A2')
  await wait('actual all-tabs broadcast warning dismissed',()=>cdp.eval(`(()=>{const e=document.querySelector('.broadcast-status-warning');return !!e&&getComputedStyle(e).display==='none'})()`))
  await focusTextarea('A2');await actualNavigationPair('A2')
  const focusOnly_A2=Buffer.concat([broadcast_A2,navBytes])
  await exactNav(a1base,focusOnly_A2,broadcast_B1)
  evidence.checks.navigationFocusedOnlyExactOnceAfterCancel=true
  await select('A','A1');await click(inner(pane('A1'),'.log-browse-resume'));await wait('resume control disappears',()=>cdp.eval(`!(${inner(pane('A1'),'.log-browse-resume')})`));await exact('A1',a1base);await focusTextarea('A1');await keyLetter('r');await exact('A1',Buffer.concat([a1base,Buffer.from('r')]));evidence.checks.resumeOneExplicitTX=true
  // A1 was explicitly resumed by the original r assertion; now both
  // panes are unlocked. Start only current split's broadcast via actual
  // Windows Ctrl+Shift+I; B1 must not receive a navigation byte.
  const focusedVisual=s=>cdp.eval(`!!(${pane(s)})?.closest('.child')?.classList.contains('focused')`)
  await wait('only A1 visual focus before split broadcast',async()=>await focusedVisual('A1')&&!await focusedVisual('A2'))
  assert.equal(await cdp.eval(`!!(${inner(pane('A1'),'.log-browse-resume')})||!!(${inner(pane('A2'),'.log-browse-resume')})`),false)
  await focusTextarea('A1');await key('I','KeyI',73,10)
  await wait('actual current split all-panes visual broadcast',async()=>await focusedVisual('A1')&&await focusedVisual('A2'))
  await actualNavigationPair('A1')
  const split_A1=Buffer.concat([a1base,Buffer.from('r'),navBytes]),split_A2=Buffer.concat([focusOnly_A2,navBytes])
  await exactNav(split_A1,split_A2,broadcast_B1)
  await cancelBroadcastOn('A1')
  await wait('current split broadcast cancelled by actual terminal click',async()=>await focusedVisual('A1')&&!await focusedVisual('A2'))
  await exactNav(split_A1,split_A2,broadcast_B1)
  evidence.checks.navigationBroadcastWithinSplitExactOnceUnselectedZero=true
  await click(launch('A'),2);await ready('A3');await n(3,1);await focusS('A3');await click(launch('B'));await key('Enter','Enter',13);await ready('B2');await n(3,2);await focusS('B2');evidence.checks.oldLaunchGesturesStillOpenNew=true

  // Actual native menu through tree's open-session row. Capture exact active
  // A2 identity by rendered title and ordinal before focusing another pane.
  async function cycleTo(group,target){
   // The physical-fit viewport can clip a mounted badge in the grouped tree.
   // Scroll the exact saved profile into view, then witness a trusted pointer
   // hit (no direct focus or invocation of the application handler).
   const expr=badge(group)
   const inspect=()=>cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,p=e.closest('.profile-tree'),v=p?.getBoundingClientRect(),h=document.elementFromPoint(x,y);return {x,y,within:e.contains(h),hit:String(h?.className??''),scrollTop:p?.scrollTop??null,clip:v?[v.top,v.bottom]:null}})()`)
   for(let i=0;i<5;i++){
    const before=await inspect();assert.ok(before,'exact saved badge absent '+group)
    assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return true})()`),true)
    const after=await wait('actual visible saved badge '+group,async()=>{const x=await inspect();return x?.within?x:false})
    await dockTrustedClick(expr,'cycle saved '+group+' to '+target)
    await delay(150);const active=await focused()
    evidence.savedBadgeCycles??=[];evidence.savedBadgeCycles.push({group,target,attempt:i+1,before,after,active})
    if(active===target)return
   }
   throw Error('Could not cycle exact saved-profile target '+target)
  }
  await cycleTo('A','A2');await focusS('A2')
  const activeOpen=await wait('active exact explorer row',()=>cdp.eval(`(()=>{const rows=[...document.querySelectorAll('.open-session-row[aria-current="true"]')];if(rows.length!==1)return null;const e=rows[0];window.__wdExplorerTargetRow=e;return {title:e.querySelector('.open-session-title')?.textContent.trim(),order:e.querySelector('.open-session-order')?.textContent.trim()}})()`))
  assert.equal(activeOpen.title,'WD-RC8-SAME');assert.match(activeOpen.order,/^\d+\/\d+$/)
  // TrackBy(tab) keeps the exact A2 row DOM object through the B1 focus change.
  // Never silently reselect an unrelated same-name row by a changed ordinal.
  const menuAction=async(item,expectedTitle=activeOpen.title,expectedOrder=activeOpen.order)=>{
    const targetRow=`(()=>{const e=window.__wdExplorerTargetRow;return e?.isConnected&&e.querySelector('.open-session-title')?.textContent.trim()===${js(expectedTitle)}&&(e.querySelector('.open-session-order')?.textContent.trim()??null)===${js(expectedOrder)}?e:null})()`
    assert.equal(await cdp.eval(`(()=>{const e=${targetRow};if(!e)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return true})()`),true)
    const hit=()=>cdp.eval(`(()=>{const e=${targetRow};if(!e||!(${visible})(e)||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)
    const p=await wait('native explorer exact anchored row hit-test',hit)
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await delay(150)
    const q=await wait('native explorer row still hit after mouse hover',hit)
    assert.ok(Math.abs(p.x-q.x)<1&&Math.abs(p.y-q.y)<1,'native explorer row moved during pointer hover')
    assert.equal(await cdp.eval(`(()=>{const e=${targetRow};if(!e)return false;window.__wdExplorerContextWitness=null;e.addEventListener('contextmenu',event=>{const record={trusted:event.isTrusted,button:event.button,within:e.contains(event.target),order:e.querySelector('.open-session-order')?.textContent.trim()??null};window.__wdExplorerContextWitness=record;setTimeout(()=>{record.defaultPrevented=event.defaultPrevented},0)},{capture:true,once:true});return true})()`),true)
    // Electron's native Menu.popup({}) uses the actual desktop cursor. A
    // CDP trusted renderer click does not position that OS cursor. Convert
    // the already hit-tested CSS point to the actual owned physical window.
    const nativeWindow=await cdp.eval(`(()=>{const remote=require('@electron/remote'),w=remote.getCurrentWindow(),b=w.getContentBounds();if(Math.abs(b.width-innerWidth)>3||Math.abs(b.height-innerHeight)>3||Math.abs(w.webContents.getZoomFactor()-1)>.001)return null;return {point:remote.screen.dipToScreenPoint({x:b.x+Math.round(${q.x}),y:b.y+Math.round(${q.y})}),browserWindowFocused:w.isFocused(),browserWindowVisible:w.isVisible(),documentFocused:document.hasFocus(),contentBounds:b,innerWidth,innerHeight}})()`)
    evidence.explorerNativePreflight??=[];evidence.explorerNativePreflight.push({item,nativeWindow,point:q})
    const screenPoint=nativeWindow?.point
    assert.ok(screenPoint&&Number.isInteger(screenPoint.x)&&Number.isInteger(screenPoint.y)&&nativeWindow.browserWindowFocused&&nativeWindow.browserWindowVisible&&nativeWindow.documentFocused,'actual native point or foreground renderer mapping unavailable')
    const {stdout:mouseOut}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-tree-native-right-click.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-X',String(screenPoint.x),'-Y',String(screenPoint.y)],{windowsHide:true,timeout:15000})
    const mouse=JSON.parse(mouseOut.trim());assert.equal(mouse.pass,true);assert.equal(mouse.nativeRightClick,true);assert.equal(mouse.exactForeground,true);assert.equal(mouse.exactWindowFromPoint,true)
    const witness=await wait('trusted actual A2 explorer contextmenu reached exact row',()=>cdp.eval('window.__wdExplorerContextWitness?.defaultPrevented!==undefined?window.__wdExplorerContextWitness:null'))
    assert.deepEqual(witness,{trusted:true,button:2,within:true,order:expectedOrder,defaultPrevented:true})
    evidence.explorerNativeMenuWitnesses??=[];evidence.explorerNativeMenuWitnesses.push({item,witness,point:q,nativeWindow,nativeMouse:mouse})
    // Real Windows UIA still must find the exact visible owned native item and invoke it.
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-tree-native-menu.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-Item',item,'-ExplorerMenu'],{windowsHide:true,timeout:25000})
    const native=JSON.parse(stdout.trim());assert.equal(native.pass,true);assert.equal(native.item,item);assert.deepEqual(native.menuLabels,['Focus session','Rename session...','Close session...','Locate saved session']);evidence.rc22ExplorerMenus??=[];evidence.rc22ExplorerMenus.push({item,labels:native.menuLabels,witness})
  }
  const confirmClose=async action=>{
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-close-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-Title',activeOpen.title+' ('+activeOpen.order+')','-Action',action],{windowsHide:true,timeout:25000})
    const native=JSON.parse(stdout.trim());assert.equal(native.pass,true);assert.equal(native.action,action);assert.equal(native.defaultCancel,true)
  }
  // RC22: target A2 remains the exact anchored inactive split leaf while
  // B1 is active. Use the real native menu/actual modal, never a controller call.
  await cycleTo('B','B1');await focusS('B1')
  const rc22Peers=await connections(),rc22Tx=Object.fromEntries(await Promise.all(rc22Peers.map(async s=>[s,await tx(s)])))
  const rc22Config=await readFile(configFile)
  const rc22Title='WD-RC22-EXACT-A2'
  const rc22RowsUnchanged=()=>cdp.eval(`window.__wdRc22RowRefs.every(r=>r.e.isConnected&&r.e.querySelector('.open-session-title')?.textContent.trim()===r.title&&(r.e.querySelector('.open-session-order')?.textContent.trim()??null)===r.order)`)
  assert.equal(await cdp.eval(`(()=>{window.__wdRc22RowRefs=[...document.querySelectorAll('.open-session-row')].map(e=>({e,title:e.querySelector('.open-session-title')?.textContent.trim(),order:e.querySelector('.open-session-order')?.textContent.trim()??null}));return window.__wdRc22RowRefs.length})()`),5)
  const renameInput=q('rename-tab-modal input.form-control'),renameDialog=q('rename-tab-modal')
  async function rc22OpenRename(title=activeOpen.title,order=activeOpen.order){
   await menuAction('Rename session...',title,order)
   await wait('RC22 rename actual focused input',()=>cdp.eval(`(()=>{const e=${renameInput};return !!e&&document.activeElement===e&&e.value===${js(title)}&&e.selectionStart===0&&e.selectionEnd===e.value.length})()`))
  }
  async function rc22LocalTX(stage){
   await delay(250);assert.deepEqual(await connections(),rc22Peers);await n(3,2)
   for(const peer of rc22Peers){assert.equal((await status()).sessions[peer].closed,false);await exact(peer,rc22Tx[peer])}
   if(stage)await focusS('B1')
   assert.ok((await readFile(configFile)).equals(rc22Config),'live session rename unexpectedly persisted saved profile')
  }
  async function rc22ReleaseKey(target,k,code,num){
   assert.equal(await cdp.eval(`(()=>{const e=${target};if(!e||document.activeElement!==e)return false;window.__wdRc22KeyEvents=[];for(const type of ['keydown','keyup'])e.addEventListener(type,v=>{window.__wdRc22KeyEvents.push({type,key:v.key,trusted:v.isTrusted,exact:v.target===e,focused:document.activeElement===e,repeat:v.repeat})},{capture:true,once:true});return true})()`),true)
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:num})
   await delay(150)
   assert.equal(await cdp.eval(`!!(${renameDialog})&&document.activeElement===${target}`),true,'rename closed before key release')
   await rc22LocalTX(false)
   await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num})
   const events=await wait('RC22 exact modal keyup witness',()=>cdp.eval('window.__wdRc22KeyEvents?.length===2?window.__wdRc22KeyEvents:null'))
   assert.deepEqual(events,['keydown','keyup'].map(type=>({type,key:k,trusted:true,exact:true,focused:true,repeat:false})))
   await wait('RC22 rename modal actually closed',()=>cdp.eval(`!(${renameDialog})&&!document.querySelector('ngb-modal-window')`))
   evidence.rc22RenameKeys??=[];evidence.rc22RenameKeys.push({key:k,events})
  }
  await rc22OpenRename()
  await cdp.call('Input.insertText',{text:'WD-RC22-CANCEL'})
  await key('Home','Home',36);await key('End','End',35)
  await rc22ReleaseKey(renameInput,'Escape','Escape',27)
  assert.equal(await rc22RowsUnchanged(),true);await rc22LocalTX(true)
  await rc22OpenRename();await cdp.call('Input.insertText',{text:rc22Title})
  const cancelRename=text('rename-tab-modal button','Cancel')
  await click(renameInput);await key('Tab','Tab',9)
  const saveRename=text('rename-tab-modal button','Save')
  await wait('RC22 actual Tab to Save',()=>cdp.eval(`document.activeElement===${saveRename}`))
  await key('Tab','Tab',9);await wait('RC22 actual Tab to Cancel',()=>cdp.eval(`document.activeElement===${cancelRename}`))
  await key('Home','Home',36);await key('End','End',35);await key('c','KeyC',67,2)
  await rc22ReleaseKey(cancelRename,' ','Space',32)
  assert.equal(await rc22RowsUnchanged(),true);await rc22LocalTX(true)
  await rc22OpenRename();await cdp.call('Input.insertText',{text:rc22Title})
  await rc22ReleaseKey(renameInput,'Enter','Enter',13)
  await wait('RC22 exact target-only rename',()=>cdp.eval(`(()=>{const e=window.__wdExplorerTargetRow;return !!e?.isConnected&&e.querySelector('.open-session-title')?.textContent.trim()===${js(rc22Title)}&&!e.querySelector('.open-session-order')&&window.__wdRc22RowRefs.every(r=>r.e===e||r.e.isConnected&&r.e.querySelector('.open-session-title')?.textContent.trim()===r.title)})()`))
  await rc22LocalTX(true);await shot('rc22-inactive-exact-A2-rename.png')
  // Restore through the real menu before legacy duplicate ranks/close tests.
  await rc22OpenRename(rc22Title,null);await cdp.call('Input.insertText',{text:activeOpen.title})
  await key('Tab','Tab',9);await wait('RC22 actual Tab to Save restore',()=>cdp.eval(`document.activeElement===${saveRename}`))
  await key('Home','Home',36);await key('End','End',35);await key('c','KeyC',67,2)
  await rc22ReleaseKey(saveRename,'Enter','Enter',13)
  await wait('RC22 restored all exact original row identities/titles/ranks',rc22RowsUnchanged);await rc22LocalTX(true)
  evidence.checks.rc22ExplorerInactiveLeafRenameCancelKeyupNoTX=true
  // Locate the inactive A2 row's saved A profile while B1 remains active.
  await ensureGroupVisible('A');await click(groupRow('A'))
  await wait('RC22 saved exact A collapsed; same-title B remains visible',()=>cdp.eval(`!(${savedRow('A')})&&!!(${savedRow('B')})&&(${groupRow('A')})?.getAttribute('aria-expanded')==='false'`))
  const rc22Collapse=await cdp.eval('localStorage.profileGroupCollapsed'),rc22LocateConfig=await readFile(configFile)
  // Native Explorer target is still the original A2 DOM row, not a name query.
  await menuAction('Locate saved session')
  const rc22Located=await wait('RC22 exact saved A id/type real visible scroll',()=>cdp.eval(`(()=>{const a=${savedRow('A')},b=${savedRow('B')},tree=document.querySelector('profile-tree .profile-tree');if(!a||!b||!tree)return null;const r=a.getBoundingClientRect(),t=tree.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.top>=t.top-1&&r.bottom<=t.bottom+1&&a.contains(document.elementFromPoint(x,y))?{id:a.dataset.savedProfileId,type:a.dataset.savedProfileType,bStillExpanded:(${groupRow('B')})?.getAttribute('aria-expanded')==='true',inactiveA:!a.classList.contains('profile-row-active')}:null})()`))
  assert.deepEqual(rc22Located,{id:'ssh:custom:wd-rc8-A',type:'ssh',bStillExpanded:true,inactiveA:true})
  assert.equal(await cdp.eval('localStorage.profileGroupCollapsed'),rc22Collapse);assert.ok((await readFile(configFile)).equals(rc22LocateConfig))
  await rc22LocalTX(true);await shot('rc22-inactive-exact-saved-A-locate.png')
  evidence.rc22Locate={...rc22Located,active:'B1'}
  evidence.checks.rc22ExplorerLocateInactiveExactSavedNoLaunch=true
  // Restore ordinary expanded preference exactly as the old Locator gate.
  await ensureGroupVisible('A');await click(groupRow('A'));await wait('RC22 temporary reveal collapsed for restore',()=>cdp.eval(`!(${savedRow('A')})`))
  await ensureGroupVisible('A');await click(groupRow('A'));await wait('RC22 explicit saved A group expanded',()=>cdp.eval(`!!(${savedRow('A')})`))
  evidence.checks.rc22ExplorerNativeFourItemsExact=true
  // RC23: native tab-header context menu acts on the clicked *root* even
  // while another split leaf is active. Keep every old session/peer alive and
  // restore initial order/pin state before continuing the original gates.
  // The renderer may extend beyond the runner's physical monitor even
  // though the DOM has all five tab headers. Native cursor clamping is not
  // a product failure. Fit only this disposable window to its actual
  // monitor/clip/work-area intersection, restore its exact bounds afterward.
  async function rc23NativeScreen(){
   const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-tree-native-right-click.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-Probe'],{windowsHide:true,timeout:15000})
   const probe=JSON.parse(stdout.trim());assert.equal(probe.pass,true);assert.equal(probe.probe,true);assert.ok(probe.ownerPid>0&&probe.targetHwnd)
   return probe
  }
  const rc23SafePhysical=probe=>{
   const bounds=[probe.display.monitor,probe.display.work,probe.display.virtual,probe.display.clip]
   const rect={left:Math.max(...bounds.map(r=>r.left))+8,top:Math.max(...bounds.map(r=>r.top))+8,right:Math.min(...bounds.map(r=>r.right))-8,bottom:Math.min(...bounds.map(r=>r.bottom))-8}
   assert.ok(Object.values(rect).every(Number.isInteger)&&rect.right-rect.left>=640&&rect.bottom-rect.top>=360,'physical owned display/clip too small for five-root native probe')
   return rect
  }
  const rc23WindowState=()=>cdp.eval(`(()=>{const r=require('@electron/remote'),w=r.getCurrentWindow();return {bounds:w.getBounds(),content:w.getContentBounds(),maximized:w.isMaximized(),fullscreen:w.isFullScreen(),width:innerWidth,height:innerHeight}})()`)
  const rc23BoundsEqual=(a,b)=>['x','y','width','height'].every(k=>Math.abs(a[k]-b[k])<=2)
  const rc23OriginalWindow=await rc23WindowState()
  assert.equal(rc23OriginalWindow.maximized,false);assert.equal(rc23OriginalWindow.fullscreen,false)
  const rc23InitialProbe=await rc23NativeScreen(),rc23FitPhysical=rc23SafePhysical(rc23InitialProbe)
  const rc23Fit=await cdp.eval(`(()=>{const r=require('@electron/remote'),w=r.getCurrentWindow(),safe=${js(rc23FitPhysical)};const a=r.screen.screenToDipPoint({x:safe.left,y:safe.top}),b=r.screen.screenToDipPoint({x:safe.right,y:safe.bottom}),o=w.getBounds();const width=Math.min(o.width,b.x-a.x),height=Math.min(o.height,b.y-a.y);if(width<640||height<360)return null;const target={x:Math.max(a.x,Math.min(o.x,b.x-width)),y:Math.max(a.y,Math.min(o.y,b.y-height)),width,height};const changed=['x','y','width','height'].some(k=>target[k]!==o[k]);if(changed)w.setBounds(target);return {target,changed,dip:{left:a.x,top:a.y,right:b.x,bottom:b.y}}})()`)
  assert.ok(rc23Fit,'could not safely fit disposable five-root window')
  evidence.rc23DisplayFit={initialProbe:rc23InitialProbe,original:rc23OriginalWindow,physical:rc23FitPhysical,fit:rc23Fit,restored:false}
  try{
   const fitted=await wait('RC23 physical window fit settled',async()=>{const w=await rc23WindowState();return rc23BoundsEqual(w.bounds,rc23Fit.target)&&Math.abs(w.width-w.content.width)<=3&&Math.abs(w.height-w.content.height)<=3?w:false})
   evidence.rc23DisplayFit.fitted=fitted
  // RC22 exact packaged evidence has five headers: Welcome, A1/A2 split,
  // B1, and independent A3/B2 launched by the old gesture gate. Anchor every
  // DOM identity; same-title roots and the non-session Welcome must survive.
  assert.equal(await cdp.eval(`(()=>{const headers=[...document.querySelectorAll('tab-header')];const welcome=headers.filter(e=>e.querySelector('.name')?.textContent.trim()==='Welcome');if(headers.length!==5||welcome.length!==1)return false;window.__wdRc23OrderRoots={W:welcome[0]};return true})()`),true)
  for(const [id,group,peer] of [['A','A','A2'],['C','A','A3'],['D','B','B2'],['B','B','B1']]){
   await cycleTo(group,peer);await focusS(peer)
   assert.equal(await cdp.eval(`(()=>{const e=document.querySelector('tab-header.active');const refs=window.__wdRc23OrderRoots;if(!e||Object.values(refs).includes(e))return false;refs[${js(id)}]=e;return true})()`),true)
  }
  const rc23Order=()=>cdp.eval(`(()=>{const refs=window.__wdRc23OrderRoots;return [...document.querySelectorAll('tab-header')].map(e=>({id:Object.keys(refs).find(id=>e===refs[id])??'unexpected',pinned:!!e.querySelector('.pin-indicator'),active:e.classList.contains('active')}))})()`)
  const rc23Before=await rc23Order()
  assert.deepEqual(rc23Before.map(x=>x.id).sort(),['A','B','C','D','W'])
  assert.equal(rc23Before.every(x=>!x.pinned),true)
  assert.equal(rc23Before.find(x=>x.active)?.id,'B')
  const rc23Recovery=()=>cdp.eval(`(()=>{const ids=t=>t?.profile?.id?[t.profile.id]:((t?.children??[]).flatMap(ids));const roots=JSON.parse(localStorage.tabsRecovery??'[]');return roots.map(t=>({ids:[...new Set(ids(t))],leaves:ids(t).length,pinned:!!t.tabPinned}))})()`)
  const rc23Check=async(order,pins)=>{
   const expected=order.map(id=>({id,pinned:pins.includes(id),active:id==='B'}))
   const observed=await wait('RC23 exact live root/pin order',async()=>{const value=await rc23Order();return JSON.stringify(value)===JSON.stringify(expected)?value:false})
   const savedExpected=order.filter(id=>id!=='W').map(id=>({ids:['ssh:custom:wd-rc8-'+(['A','C'].includes(id)?'A':'B')],leaves:id==='A'?2:1,pinned:pins.includes(id)}))
   const stored=await wait('RC23 real recovery token order/pins persisted',async()=>{const value=await rc23Recovery();return JSON.stringify(value)===JSON.stringify(savedExpected)?value:false})
   await n(3,2);await focusS('B1')
   assert.deepEqual(await connections(),rc22Peers)
   for(const s of rc22Peers){assert.equal((await status()).sessions[s].closed,false);await exact(s,rc22Tx[s])}
   assert.ok((await readFile(configFile)).equals(rc22Config),'tab order unexpectedly wrote saved profiles/config')
   return {observed,stored,activeLeaf:await focused(),peerCount:rc22Peers.length}
  }
  const rc23OriginalOrder=rc23Before.map(x=>x.id)
  const rc23Actions=[],rc23Attempts=[],rc23HitDiagnostics=[]
  evidence.rc23TabOrder={initial:rc23Before,actions:rc23Actions,attempts:rc23Attempts,hitDiagnostics:rc23HitDiagnostics,activeLeaf:'B1',peerCount:rc22Peers.length}
  async function rc23NativeOrder(root,item,orderMenu,method,enabled,expectedOrder,pins){
   // At the physically fitted viewport a flex-shrunk .name can be obscured
   // by the hover-only action buttons. The actual tab index is a stable
   // normal user context-menu hit on the same identity-anchored header.
   const expr=`window.__wdRc23OrderRoots[${js(root)}]`
   const screenProbe=await rc23NativeScreen(),safe=rc23SafePhysical(screenProbe)
   const hitJournal={root,item,samples:0,last:null};rc23HitDiagnostics.push(hitJournal)
   const hit=async()=>{
    const sample=await cdp.eval(`(()=>{const header=${expr},tabs=[...document.querySelectorAll('tab-header')];if(!header?.isConnected)return {reason:'anchored-header-unmounted'};
     const i=header.querySelector('.index'),ordinal=tabs.indexOf(header)+1,actualOrdinal=Number(i?.textContent.trim());const domRect=e=>{const r=e?.getBoundingClientRect();return r?{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}:null};
     const strip=header.parentElement,rect=domRect(header),idxRect=domRect(i),diagnostic={ordinal,actualOrdinal,header:rect,index:idxRect,name:domRect(header.querySelector('.name')),buttons:domRect(header.querySelector('.buttons')),strip:{clientWidth:strip?.clientWidth,scrollWidth:strip?.scrollWidth,scrollLeft:strip?.scrollLeft},viewport:{width:innerWidth,height:innerHeight},candidates:[]};
     if(ordinal<1||!i||actualOrdinal!==ordinal)return {reason:'index-identity-mismatch',diagnostic};
     const remote=require('@electron/remote'),w=remote.getCurrentWindow(),content=w.getContentBounds(),safe=${js(safe)},a=remote.screen.screenToDipPoint({x:safe.left,y:safe.top}),b=remote.screen.screenToDipPoint({x:safe.right,y:safe.bottom});
     const physicalRect={left:a.x-content.x+1,right:b.x-content.x-1,top:a.y-content.y+1,bottom:b.y-content.y-1};
     // Prefer the visible fixed-size index, then an actual non-button hit
     // on the same root header (padding/name) if the index is clipped.
     for(const [kind,target] of [['index',i],['header',header]]){
      if(!(${visible})(target))continue;const r=domRect(target),l=Math.max(r.left,rect.left,physicalRect.left,1),right=Math.min(r.right,rect.right,physicalRect.right,innerWidth-1),t=Math.max(r.top,rect.top,physicalRect.top,1),bot=Math.min(r.bottom,rect.bottom,physicalRect.bottom,innerHeight-1);if(right-l<3||bot-t<3){diagnostic.candidates.push({kind,reason:'empty-physical-intersection',l,right,t,bot});continue}
      for(const frac of [0.5,0.2,0.35,0.65,0.8]){
       const x=l+(right-l)*frac,y=(t+bot)/2,h=document.elementFromPoint(x,y);const actualRoot=h?.closest('tab-header'),isControl=!!h?.closest('.buttons,button,[role=button]');const physical=remote.screen.dipToScreenPoint({x:content.x+Math.round(x),y:content.y+Math.round(y)});
       diagnostic.candidates.push({kind,x,y,hit:h?.tagName,hitClass:String(h?.className??''),sameRoot:actualRoot===header,isControl,physical});
       if(actualRoot===header&&target.contains(h)&&!isControl&&physical.x>=safe.left&&physical.x<safe.right&&physical.y>=safe.top&&physical.y<safe.bottom)return {point:{x,y,physical,kind,ordinal,visibleRect:{left:l,right,top:t,bottom:bot}},diagnostic}
      }
     }
     return {reason:'no-actual-nonbutton-header-hit',diagnostic}})()`)
    hitJournal.samples++;hitJournal.last=sample
    return sample.point??null
   }
   let stable=null;const deadline=Date.now()+20000
   const sameHit=(a,b)=>!!a&&!!b&&Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1&&a.kind===b.kind&&a.ordinal===b.ordinal
   for(let n=0;n<80&&Date.now()<deadline;n++){
    const p=await hit();if(!p){await delay(120);continue}
    await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mouseMoved',button:'none',buttons:0});await delay(180)
    const q=await hit();if(!sameHit(p,q))continue
    await delay(80);const r=await hit();if(sameHit(q,r)){stable=r;break}
   }
   assert.ok(stable,'RC23 physical anchored nonbutton header hit did not settle before any click')
   assert.equal(await cdp.eval(`(()=>{const e=${expr},target=${js(stable.kind)}==='index'?e?.querySelector('.index'):e;const ordinal=[...document.querySelectorAll('tab-header')].indexOf(e)+1;if(!e?.isConnected||!target||ordinal!==${stable.ordinal}||Number(e.querySelector('.index')?.textContent.trim())!==ordinal)return false;const hit=document.elementFromPoint(${stable.x},${stable.y});if(!target.contains(hit)||hit?.closest('tab-header')!==e||hit?.closest('.buttons,button,[role=button]'))return false;window.__wdRc23OrderClick=null;e.addEventListener('contextmenu',event=>{const v={trusted:event.isTrusted,button:event.button,within:target.contains(event.target)&&event.target?.closest('tab-header')===e&&!event.target?.closest('.buttons,button,[role=button]'),root:${js(root)},inactive:!e.classList.contains('active'),kind:${js(stable.kind)},ordinal};window.__wdRc23OrderClick=v;setTimeout(()=>{v.defaultPrevented=event.defaultPrevented},0)},{capture:true,once:true});return true})()`),true)
   const nativeWindow=await cdp.eval(`(()=>{const remote=require('@electron/remote'),w=remote.getCurrentWindow(),b=w.getContentBounds();if(Math.abs(b.width-innerWidth)>3||Math.abs(b.height-innerHeight)>3||Math.abs(w.webContents.getZoomFactor()-1)>.001)return null;return {point:remote.screen.dipToScreenPoint({x:b.x+Math.round(${stable.x}),y:b.y+Math.round(${stable.y})}),windowFocused:w.isFocused(),windowVisible:w.isVisible(),documentFocused:document.hasFocus()}})()`)
   const point=nativeWindow?.point
   assert.ok(point&&Number.isInteger(point.x)&&Number.isInteger(point.y)&&nativeWindow.windowFocused&&nativeWindow.windowVisible&&nativeWindow.documentFocused)
   assert.deepEqual(point,stable.physical)
   assert.ok(point.x>=safe.left&&point.x<safe.right&&point.y>=safe.top&&point.y<safe.bottom)
   const expectedPinned=item==='Pin tab'?((await rc23Order()).find(x=>x.id===root)?.pinned?'Pinned':'Unpinned'):'NotApplicable'
   const attempt={root,item,orderMenu,method,expectedPinned,nativeWindow,stable,screenProbe,safe}
   rc23Attempts.push(attempt) // record even if the physical helper safely refuses a click
   const {stdout:mouseOut}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-tree-native-right-click.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-X',String(point.x),'-Y',String(point.y)],{windowsHide:true,timeout:15000})
   const mouse=JSON.parse(mouseOut.trim());attempt.mouse=mouse;assert.equal(mouse.pass,true);assert.equal(mouse.nativeRightClick,true);assert.equal(mouse.exactForeground,true);assert.equal(mouse.exactWindowFromPoint,true)
   const clickWitness=await wait('RC23 trusted exact contextmenu on anchored header',()=>cdp.eval('window.__wdRc23OrderClick?.defaultPrevented!==undefined?window.__wdRc23OrderClick:null'))
   assert.deepEqual(clickWitness,{trusted:true,button:2,within:true,root,inactive:root!=='B',kind:stable.kind,ordinal:stable.ordinal,defaultPrevented:true});attempt.clickWitness=clickWitness
   const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./tab-order-native-menu.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-Item',item,'-OrderMenu',orderMenu,'-Method',method,'-ExpectedPinned',expectedPinned],{windowsHide:true,timeout:50000})
   const native=JSON.parse(stdout.trim());assert.equal(native.pass,true);assert.equal(native.item,item);assert.equal(native.method,method);assert.equal(native.ownedNativeMenu,true)
   attempt.native=native
   if(orderMenu!=='Any')assert.equal(native.orderMenuPresent,orderMenu==='Present')
   assert.equal(native.rootProof,orderMenu==='Absent'?'Rename tab|Duplicate tab':'Move tab within pin section')
   if(item==='Pin tab'){
    assert.ok(['ControlType.MenuItem','ControlType.CheckBox'].includes(native.pinControlType))
    assert.ok(['InvokePattern','TogglePattern'].includes(native.pinAction))
    assert.ok([expectedPinned==='Pinned'?'On':'Off','Unavailable'].includes(native.pinState))
   }
   if(enabled){assert.deepEqual(native.labels,[...['Move earlier','Move later','Move to first in section','Move to last in section'].map((label,i)=>({label,enabled:enabled[i]}))])}
   if(method==='Keyboard')assert.deepEqual(native.keyEvents,['keydown','keyup'])
   else assert.deepEqual(native.keyEvents,[])
   const checked=await rc23Check(expectedOrder,pins)
   rc23Actions.push({root,item,method,orderMenu,expectedPinned,clickWitness,mouse,native,...checked})
  }
  let rc23LiveOrder=[...rc23OriginalOrder],rc23LivePins=[]
  await rc23Check(rc23LiveOrder,rc23LivePins)
  // Calculate *expected* effects independently from the already observed
  // five-root order. Never select a tab or manufacture a recovery token.
  async function rc23Do(root,item,method='Invoke'){
   const order=[...rc23LiveOrder],pins=[...rc23LivePins],from=order.indexOf(root),pinned=pins.includes(root)
   assert.ok(from>=0)
   const min=pinned?0:pins.length,max=pinned?pins.length-1:order.length-1
   const menu=min<max?'Present':'Absent'
   let target,enabled=null
   if(item==='Pin tab'){
    if(pinned){pins.splice(pins.indexOf(root),1);target=pins.length}
    else{pins.push(root);target=pins.length-1}
   }else{
    assert.equal(menu,'Present')
    enabled=[from>min,from<max,from>min,from<max]
    const dest={'Move earlier':from-1,'Move later':from+1,'Move to first in section':min,'Move to last in section':max}
    target=dest[item];assert.ok(target>=min&&target<=max&&target!==from)
   }
   order.splice(from,1);order.splice(target,0,root)
   await rc23NativeOrder(root,item,menu,method,enabled,order,pins)
   rc23LiveOrder=order;rc23LivePins=pins
  }
  // Move the inactive root across the full unpinned section, then restore
  // as needed while proving earlier/later, first/last, and no wrap.
  const rc23AStart=rc23LiveOrder.indexOf('A')
  await rc23Do('A',rc23AStart===4?'Move to first in section':'Move to last in section')
  await rc23Do('A',rc23AStart===4?'Move to last in section':'Move to first in section','Keyboard')
  while(rc23LiveOrder.indexOf('A')!==rc23AStart)await rc23Do('A',rc23LiveOrder.indexOf('A')<rc23AStart?'Move later':'Move earlier')
  // Toggle a singleton pinned A, verify its menu absent, then pin it
  // again with B. Move A only inside the two-root pinned section.
  await rc23Do('A','Pin tab')
  await rc23Do('A','Pin tab') // singleton pinned section must omit order submenu
  await rc23Do('A','Pin tab')
  await rc23Do('B','Pin tab')
  await rc23Do('A','Move to last in section')
  await rc23Do('A','Move earlier','Keyboard')
  await rc23Do('B','Pin tab')
  await rc23Do('A','Pin tab') // singleton pinned section must again omit submenu
  // Restore the exact initial order via actual native adjacent actions.
  // Welcome remains a genuine original root; all five peer objects stay live.
  for(let i=0;i<rc23OriginalOrder.length;i++){
   const root=rc23OriginalOrder[i]
   while(rc23LiveOrder.indexOf(root)>i)await rc23Do(root,'Move earlier')
  }
  await rc23Check(rc23OriginalOrder,[])
  evidence.rc23TabOrder={initial:rc23Before,actions:rc23Actions,attempts:rc23Attempts,hitDiagnostics:rc23HitDiagnostics,final:await rc23Order(),stored:await rc23Recovery(),activeLeaf:'B1',peerCount:rc22Peers.length,actualRecoveryTokens:true,nativeLiveProcessRestart:false}
  evidence.checks.rc23NativeInactiveRootOrderPinBoundaryExactZeroTX=true
  evidence.checks.rc23NativeOrderRecoveryTokensExactRestored=true
  await shot('rc23-native-tab-order-restored.png')
  // RC32 sidebar groups: use real pointer gestures on a distinct grip.
  // Non-session Welcome is hidden from the sidebar but remains in root ordinals.
  const rc32Group=id=>`document.querySelector('.open-session-list .open-session-group[data-open-session-root-index="'+${js(rc23LiveOrder.indexOf(id))}+'"]')`
  const rc32Groups=()=>cdp.eval(`(()=>[...document.querySelectorAll('.open-session-list .open-session-group')].map(e=>({index:Number(e.dataset.openSessionRootIndex),split:e.classList.contains('open-session-split'),rows:e.querySelectorAll('.open-session-row').length,grip:!!e.querySelector('.open-root-grip'),label:e.querySelector('.open-session-group-label')?.textContent.trim()??''})))()`)
  const checkGroups=async()=>{
   const g=await rc32Groups();assert.equal(g.length,4);assert.ok(g.every(x=>x.grip&&x.rows>=1))
   assert.deepEqual(g.map(x=>x.index),rc23LiveOrder.flatMap((id,i)=>id==='W'?[]:[i]))
   // Every SSH root is a SplitTab wrapper, including single-leaf roots. Resolve the known A root by exact verified live order, not the first wrapper.
   const split=g.find(x=>x.index===rc23LiveOrder.indexOf('A'));assert.equal(split?.split,true);assert.equal(split?.rows,2);assert.match(split?.label??'',/Split group/);assert.ok(g.filter(x=>x!==split).every(x=>x.rows===1))
   assert.equal(g.reduce((n,x)=>n+x.rows,0),5)
   return g
  }

  // The preceding exact Locate/native menu cases legitimately scrolled the
  // local profile tree. Start new group-only pointer gestures at its actual
  // top and recheck both hit targets before sending any trusted mouse input.
  const showOpenGroups=async()=>{assert.equal(await cdp.eval(`(()=>{const e=document.querySelector('profile-tree .profile-tree');if(!e)return false;e.scrollTop=0;return true})()`),true);await wait('open-session group list scrolled top',()=>cdp.eval(`document.querySelector('profile-tree .profile-tree')?.scrollTop===0`))}
  await showOpenGroups()
  const splitLabel=`(${rc32Group('A')})?.querySelector('button.open-session-group-label')`
  const collapseSnapshot=()=>cdp.eval(`(()=>{const g=${rc32Group('A')},b=${splitLabel};if(!g||!b)return null;const children=g.querySelector('.open-session-group-children'),rows=[...g.querySelectorAll('.open-session-row')];return {expanded:b.getAttribute('aria-expanded'),hidden:children?.hidden,rows:rows.length,visible:rows.filter(e=>!!e.getClientRects().length).length,sameRows:rows.every((r,i)=>r===window.__wdRc33SidebarRows[i])}})()`)
  assert.equal(await cdp.eval(`(()=>{const g=${rc32Group('A')};if(!g)return false;window.__wdRc33SidebarRows=[...g.querySelectorAll('.open-session-row')];return window.__wdRc33SidebarRows.length===2})()`),true)
  const collapseBefore=await collapseSnapshot();assert.deepEqual(collapseBefore,{expanded:'true',hidden:false,rows:2,visible:2,sameRows:true})
  await dockTrustedClick(splitLabel,'RC33 collapse split label')
  await wait('RC33 collapsed children hidden but retained',async()=>JSON.stringify(await collapseSnapshot())===JSON.stringify({expanded:'false',hidden:true,rows:2,visible:0,sameRows:true}))
  await rc23Check(rc23LiveOrder,rc23LivePins)
  await dockTrustedClick(splitLabel,'RC33 expand split label')
  await wait('RC33 same two children visible',async()=>JSON.stringify(await collapseSnapshot())===JSON.stringify(collapseBefore))
  await rc23Check(rc23LiveOrder,rc23LivePins)
  evidence.rc33SidebarCollapse={before:collapseBefore,after:await collapseSnapshot(),configUnchanged:true,zeroTX:true}
  evidence.checks.rc33NativeSidebarCollapsePreservesExactPanesNoTX=true
  const rc32DragProof=[]
  const rc32Drag=async(from,to,mode='Move')=>{
   await showOpenGroups()
   await checkGroups()
   const source=`(${rc32Group(from)})?.querySelector('.open-root-grip')`
   const target=mode==='Outside'?q('.window .content.main'):`(${rc32Group(to)})?.querySelector('.open-session-row')`
   const exactPoints=()=>cdp.eval(`(()=>{const s=${source},t=${target};if(!s||!t)return null;const x=e=>{const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width&&r.height&&e.contains(document.elementFromPoint(x,y))?{x,y}:null};const a=x(s),b=x(t);return a&&b?{a,b}:null})()`)
   const first=await wait('RC32 simultaneous visible drag targets '+mode,exactPoints)
   await cdp.call('Input.dispatchMouseEvent',{...first.a,type:'mouseMoved',button:'none',buttons:0});await delay(100)
   const points=await wait('RC33 exact stable simultaneous drag targets '+mode,exactPoints)
   for(const k of ['a','b'])assert.ok(Math.abs(points[k].x-first[k].x)<1&&Math.abs(points[k].y-first[k].y)<1,'Root group target moved during hover')
   assert.ok(Math.hypot(points.a.x-points.b.x,points.a.y-points.b.y)>6)
   assert.equal(await cdp.eval(`(()=>{const e=${source};if(!e)return false;window.__wdSidebarDragKeys=[];for(const type of ['pointerdown','pointerup'])e.addEventListener(type,v=>window.__wdSidebarDragKeys.push({type,trusted:v.isTrusted,button:v.button}),{once:true,capture:true});window.__wdSidebarDragMoves=[];const observe=v=>window.__wdSidebarDragMoves.push({type:v.type,trusted:v.isTrusted,button:v.button,buttons:v.buttons,captured:e.hasPointerCapture(v.pointerId),x:v.clientX,y:v.clientY,root:document.elementFromPoint(v.clientX,v.clientY)?.closest('.open-session-group')?.dataset.openSessionRootIndex??null});e.addEventListener('gotpointercapture',observe,{once:true,capture:true});e.addEventListener('pointermove',observe,{capture:true});window.__wdSidebarStopMoves=()=>e.removeEventListener('pointermove',observe,true);return true})()`),true)
   await cdp.call('Input.dispatchMouseEvent',{...points.a,type:'mouseMoved',button:'none',buttons:0})
   await cdp.call('Input.dispatchMouseEvent',{...points.a,type:'mousePressed',button:'left',buttons:1,clickCount:1})
   for(const f of [.25,.5,.75,1])await cdp.call('Input.dispatchMouseEvent',{x:points.a.x+(points.b.x-points.a.x)*f,y:points.a.y+(points.b.y-points.a.y)*f,type:'mouseMoved',button:'left',buttons:1})

   // Preview before release cannot change live topology.
   // CDP must retain the left button on held drag moves. Without it,
   // Chromium may consume the synthetic moves without dispatching pointermove.
   const observed=()=>cdp.eval('window.__wdSidebarDragMoves')
   evidence.rc32SidebarDragAttempts??=[]
   const attempt={mode,from,to,points,moves:await observed()};evidence.rc32SidebarDragAttempts.push(attempt)
   const destination=mode==='Outside'?null:String(rc23LiveOrder.indexOf(to))
   await wait('trusted captured pointer move reaches exact drag destination '+mode,async()=>{
    const moves=await observed();attempt.moves=moves
    const last=moves.filter(v=>v.type==='pointermove').at(-1)
    return moves.some(v=>v.type==='gotpointercapture'&&v.trusted&&v.captured&&v.buttons===1)&&last?.trusted&&last.captured&&last.buttons===1&&last.root===destination&&Math.abs(last.x-points.b.x)<1&&Math.abs(last.y-points.b.y)<1
   })
   const preview=await cdp.eval(`[...document.querySelectorAll('.open-session-drop-target')].map(e=>Number(e.dataset.openSessionRootIndex))`);attempt.preview=preview
   assert.deepEqual(preview,mode==='Move'?[rc23LiveOrder.indexOf(to)]:[])
   assert.deepEqual((await rc23Order()).map(x=>x.id),rc23LiveOrder)
   await cdp.call('Input.dispatchMouseEvent',{...points.b,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
   const witness=await cdp.eval('window.__wdSidebarStopMoves();window.__wdSidebarDragKeys');attempt.witness=witness;assert.deepEqual(witness,[{type:'pointerdown',trusted:true,button:0},{type:'pointerup',trusted:true,button:0}])
   const expected=[...rc23LiveOrder]
   if(mode==='Move'){const a=expected.indexOf(from),b=expected.indexOf(to);expected.splice(a,1);expected.splice(b,0,from)}
   await rc23Check(expected,rc23LivePins)
   assert.equal(await cdp.eval("document.querySelectorAll('.open-session-drop-target').length"),0)
   rc23LiveOrder=expected;rc32DragProof.push({mode,from,to,witness,preview,previewCleared:true,order:expected,groups:await checkGroups(),zeroTX:true})
  }
  await checkGroups()
  const rc32Target=rc23LiveOrder.filter(id=>id!=='W'&&id!=='A').at(-1)
  await rc32Drag('A',rc32Target)
  await rc32Drag('A','A','SameRoot')
  await rc32Drag('A','A','Outside')
  await rc23Do('A','Pin tab')
  await rc32Drag('A','B','CrossPin')
  await rc23Do('A','Pin tab')
  for(let i=0;i<rc23OriginalOrder.length;i++){
   const id=rc23OriginalOrder[i]
   while(rc23LiveOrder.indexOf(id)>i)await rc23Do(id,'Move earlier')
  }
  await rc23Check(rc23OriginalOrder,[]);await checkGroups()
  evidence.rc32SidebarGroupDrag={gestures:rc32DragProof,restored:true,peerCount:rc22Peers.length}
  evidence.checks.rc32NativeSidebarGroupDragAndBoundaryExactNoTX=true
  evidence.checks.rc33NativeSidebarPreviewAndCleanup=true
  await shot('rc32-native-sidebar-group-drag.png')

  }finally{
   if(rc23Fit.changed)await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setBounds(${js(rc23OriginalWindow.bounds)});return true})()`)
   const restored=await wait('RC23 exact original disposable window geometry restored',async()=>{const w=await rc23WindowState();return rc23BoundsEqual(w.bounds,rc23OriginalWindow.bounds)&&Math.abs(w.width-rc23OriginalWindow.width)<=3&&Math.abs(w.height-rc23OriginalWindow.height)<=3?w:false})
   evidence.rc23DisplayFit.restored=true;evidence.rc23DisplayFit.after=restored
  }
  await cycleTo('B','B1');await menuAction('Focus session');await focusS('A2')
  const connBefore=await connections(),allTX=Object.fromEntries(await Promise.all(connBefore.map(async s=>[s,await tx(s)])))
  await menuAction('Close session...');await confirmClose('Cancel');await n(3,2)
  assert.deepEqual(await connections(),connBefore);assert.equal((await status()).sessions.A2.closed,false)
  await menuAction('Close session...');await confirmClose('Close')
  await n(2,2);await wait('exact A2 peer closed by explorer',async()=> (await status())?.sessions?.A2?.closed===true)
  for(const s of connBefore.filter(s=>s!=='A2')){assert.equal((await status()).sessions[s].closed,false);await exact(s,allTX[s])}
  assert.deepEqual(await connections(),connBefore);await exact('A2',allTX.A2)
  evidence.checks.explorerFocusAndExactCloseNativeDefaultCancel=true
  // RC14 fresh snapshot after the existing exact native close: no stale
  // terminal remains matchable and duplicate ranks change with live count.
  await click(text('.workspace-menubar button.workspace-menu-button','Session'))
  await click(text('.workspace-menubar .dropdown-menu.show button','Find open sessions'))
  const freshFinderInput=q('open-session-finder-modal input')
  await wait('fresh Finder input focused',()=>cdp.eval(`document.activeElement===${freshFinderInput}`))
  await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
  const freshFinder=await wait('only four currently open leaves after A2 close',()=>cdp.eval(`(()=>{const rows=[...document.querySelectorAll('open-session-finder-modal .open-finder-row')];return rows.length===4?rows.map(e=>e.querySelector('.badge')?.textContent.trim()):null})()`))
  assert.deepEqual([...freshFinder].sort(),['1/4','2/4','3/4','4/4'])
  await key('Escape','Escape',27)
  await wait('clear fresh Finder filter',()=>cdp.eval(`(${freshFinderInput})?.value===''`))
  await key('Escape','Escape',27)
  await wait('fresh Finder closed without connection or input',()=>cdp.eval("!document.querySelector('open-session-finder-modal')"))
  assert.deepEqual(await connections(),connBefore)
  for(const s of connBefore)await exact(s,allTX[s])
  assert.equal((await status()).sessions.A2.closed,true)
  evidence.checks.finderClosedExactLeafNoLongerListed=true
  await shot('rc11-explorer-exact-close.png')
  // Restore three A panes to retain every previous command-palette close test.
  await cycleTo('A','A1');await click(q('.workspace-toolbar button[aria-label="Split to the right"]'));await ready('A4');await n(3,2)
  // Close exact A panes through the real command palette. Badge counts must shrink, then vanish; B remains.
  for(let i=3;i>0;i--){await click(badge('A'));await wait('A pane active',async()=>String(await focused()).startsWith('A'));await command('Close focused pane');await n(i-1,2)}
  assert.equal(await cdp.eval(`!!(${badge('A')})`),false);evidence.checks.closedPaneRemoved=true
  await assertRxThrough('A1',rxWhile+5);assert.ok(!(await readdir(recordingDir)).some(name=>name.startsWith('capture-health-')),'default-off capture health wrote sidecar');evidence.checks.defaultCaptureHealthNoSidecar=true
  await cycleTo('B','B1');const stopPeers=await connections();const stopTx=Object.fromEntries(await Promise.all(stopPeers.map(async s=>[s,await tx(s)])))
  await activateFocus(true);await logMenu('B1')
  // Panel layout can settle after scrollIntoView or mouse hover. The exact
  // enabled Stop target must remain stable and actually receive one trusted
  // click before attributing any delayed recording close to the product.
  assert.equal(await cdp.eval(`(()=>{const e=${logStop('B1')};if(!e||e.disabled)return false;e.scrollIntoView({block:'center',inline:'nearest'});return true})()`),true)
  const stopPoint=()=>cdp.eval(`(()=>{const p=${logPanel('B1')},e=${logStop('B1')};if(!p||!e||e.disabled)return null;const a=p.getBoundingClientRect(),r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return x>=a.left&&x<=a.right&&y>=a.top&&y<=a.bottom&&e.contains(document.elementFromPoint(x,y))?{x,y,scrollTop:p.scrollTop,panelHeight:p.clientHeight,scrollHeight:p.scrollHeight}:null})()`)
  const sameStop=(a,b)=>a&&b&&Math.abs(a.x-b.x)<.5&&Math.abs(a.y-b.y)<.5&&a.scrollTop===b.scrollTop&&a.panelHeight===b.panelHeight&&a.scrollHeight===b.scrollHeight
  const stopHit=await wait('actual B1 Stop stable precise pointer hit',async()=>{const a=await stopPoint();if(!a)return false;await delay(200);const b=await stopPoint();return sameStop(a,b)?b:false})
  await cdp.call('Input.dispatchMouseEvent',{x:stopHit.x,y:stopHit.y,type:'mouseMoved',button:'none',buttons:0})
  await delay(150)
  const stopAfterHover=await stopPoint();assert.ok(sameStop(stopHit,stopAfterHover),'actual B1 Stop moved after pointer hovered')
  assert.equal(await cdp.eval(`(()=>{const e=${logStop('B1')};if(!e||e.disabled)return false;window.__wdB1StopClick=null;e.addEventListener('click',event=>{window.__wdB1StopClick={trusted:event.isTrusted,button:event.button,within:e.contains(event.target),label:e.textContent.trim()}},{capture:true,once:true});return true})()`),true)
  evidence.focusB1StopPointer={before:stopHit,afterHover:stopAfterHover}
  await cdp.call('Input.dispatchMouseEvent',{x:stopHit.x,y:stopHit.y,type:'mousePressed',button:'left',buttons:1,clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{x:stopHit.x,y:stopHit.y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  const stopWitness=await wait('one actual trusted B1 Stop button click delivered',()=>cdp.eval('window.__wdB1StopClick'),3000)
  assert.deepEqual(stopWitness,{trusted:true,button:0,within:true,label:'Stop recording and flush'})
  evidence.focusB1StopPointer.witness=stopWitness
  await wait('actual B1 Stop flush completed',async()=>await logState('B1','closed')&&await cdp.eval(`!!(${logPanel('B1')})&&!(${logStop('B1')})`))
  await closeLogMenu('B1')
  const stoppedRaw=await focusRaw('B1',5),stopRx=await rx('B1')
  await wait('B1 SSH RX remains live after Stop',async()=>await rx('B1')>=stopRx+8)
  const stoppedAfter=await readFile(join(recordingDir,stoppedRaw.name));assert.equal(digest(stoppedAfter),digest(stoppedRaw.b),'Stop in focus failed to drain/freeze raw')
  assert.deepEqual(await connections(),stopPeers);for(const s of stopPeers)await exact(s,stopTx[s]);assert.equal((await status()).sessions.B1.closed,false)
  await activateFocus(false);evidence.checks.focusActualStopDrainsAndSSHStaysOpen=true
  await shot('rc8-profile-closed.png');
  // Additive restart preparation only after all original live gates passed.
  // Close the two remaining disposable loopback sessions through their normal
  // focused pane command, then set the persisted preference via the actual UI.
  for(let i=2;i>0;i--){await click(badge('B'));await wait('B pane active for isolated restart',async()=>String(await focused()).startsWith('B'));await command('Close focused pane');await n(0,i-1)}
  await wait('all original synthetic peers normally closed before restart',async()=>{const statuses=(await status())?.sessions;return statuses&&stopPeers.every(s=>statuses[s]?.closed===true)})
  assert.deepEqual(await connections(),stopPeers);for(const s of stopPeers)await exact(s,stopTx[s])
  await wait('ordinary tab recovery state saved empty after explicit close',()=>cdp.eval(`(()=>{try{return JSON.parse(localStorage.tabsRecovery??'[]').length===0}catch{return false}})()`))
  // RC16 additive package-only gates. Run after every RC15 gate and only on
  // fresh disposable loopback peers. Never route a destructive test to a real host.
  async function runRC16WorkbenchMenuGate(){
   const rootMenu=t=>text('.workspace-menubar button.workspace-menu-button',t)
   const menuItem=t=>text('.workspace-menubar .dropdown-menu.show button',t)
   async function openMenu(which){await click(rootMenu(which));await wait('actual '+which+' menu open',()=>cdp.eval("!!document.querySelector('.workspace-menubar .dropdown-menu.show')"))}
   async function action(which,label){
    await openMenu(which)
    const e=menuItem(label)
    const p=await wait('RC16 menu hit test '+label,()=>cdp.eval(`(()=>{const e=${e};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;window.__wdRC16MenuWitness=null;e.addEventListener('click',ev=>{window.__wdRC16MenuWitness={trusted:ev.isTrusted,within:e.contains(ev.target),label:e.textContent.trim()}},{capture:true,once:true});return {x,y}})()`))
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
    assert.deepEqual(await wait('actual trusted RC16 menu click '+label,()=>cdp.eval('window.__wdRC16MenuWitness')),{trusted:true,within:true,label})
    await wait('RC16 dropdown closed after '+label,()=>cdp.eval("!document.querySelector('.workspace-menubar .dropdown-menu.show')"))
   }
   async function assertDisabled(label){await wait('actual disabled RC16 menu '+label,()=>cdp.eval(`(${menuItem(label)})?.disabled===true`))}
   const beforePeers=await connections(),beforeTX=Object.fromEntries(await Promise.all(beforePeers.map(async k=>[k,await tx(k)])))
   // RC15 fixture leaves the Welcome page active even after all SSH peers
   // close. Verify its active top-level tab controls, then close it through
   // the real menu before the zero-active-tab guard checks.
   await wait('actual Welcome is the only root before empty-state check',()=>cdp.eval(`document.querySelectorAll('tab-header').length===1&&document.querySelector('tab-header.active .name')?.textContent.trim()==='Welcome'&&!!document.querySelector('welcome-page')`))
   const welcomeMenuLabels=['Duplicate tab','Rename tab','Pin tab','Close tab']
   await openMenu('Session');for(const label of welcomeMenuLabels)await wait('Welcome active menu enabled '+label,()=>cdp.eval(`!!(${menuItem(label)})&&!((${menuItem(label)}).disabled)`));await click(rootMenu('Session'))
   await action('Session','Close tab')
   await wait('true zero active tab after trusted Welcome close',()=>cdp.eval(`document.querySelectorAll('tab-header').length===0&&!document.querySelector('welcome-page')`))
   assert.deepEqual(await connections(),beforePeers,'closing Welcome unexpectedly created a peer')
   evidence.rc16WelcomePrecondition={activeWelcomeMenuEnabled:true,closedThroughTrustedMenu:true,zeroRootTabs:true,zeroNewPeers:true}
   await openMenu('Session');for(const label of ['Duplicate tab','Rename tab','Pin tab','Close tab'])await assertDisabled(label);await click(rootMenu('Session'))
   assert.deepEqual(await connections(),beforePeers,'disabled empty-session menu created an endpoint')
   evidence.checks.rc16MenuNoSessionGuard=true
   const fresh=async(before)=>wait('one new B loopback peer',async()=>{const a=(await connections()).filter(s=>!before.includes(s));return a.length===1&&/^B\d+$/.test(a[0])?a[0]:null})
   await click(launch('B'),2);const base=await fresh(beforePeers);await ready(base);await n(0,1);await focusS(base)
   const baseTX=await tx(base);const beforeConfig=await readFile(configFile),beforeFocusRx=await rx(base),beforeFocusPeers=await connections()
   const noUnexpectedTx=async()=>{for(const k of beforePeers)await exact(k,beforeTX[k]);await exact(base,baseTX);assert.equal((await status()).sessions[base].closed,false)}
   const full=()=>cdp.eval("require('@electron/remote').getCurrentWindow().isFullScreen()")
   evidence.rc16FocusKeyTxWitness=[];let priorKeyTx=baseTX
   async function keyTxWitness(stage){await delay(500);const b=await tx(base);assert.ok(b.subarray(0,priorKeyTx.length).equals(priorKeyTx),'synthetic TX prefix changed');evidence.rc16FocusKeyTxWitness.push({stage,peer:base,beforeBytes:priorKeyTx.length,afterBytes:b.length,deltaHex:b.subarray(priorKeyTx.length).toString('hex'),nativeFullscreen:await full()});priorKeyTx=b}
   await focusTextarea(base);assert.equal(await full(),false);await key('Enter','Enter',13,1);await focusState(true);assert.equal(await full(),false);await keyTxWitness('AltEnter-enter')
   await wait('focus mode actually hides existing sidebar',()=>cdp.eval(`!(${visible})(document.querySelector('profile-tree'))`))
   await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(800,600);return true})()`)
   await wait('RC16 narrow focus retained',()=>cdp.eval(`innerWidth<832&&(${focusButton})?.getAttribute('aria-pressed')==='true'`));await shot('rc16-focus-alt-enter-narrow.png')
   await focusTextarea(base);await key('Enter','Enter',13,1);await focusState(false);assert.equal(await full(),false);await keyTxWitness('AltEnter-exit')
   await wait('narrow tree remains hidden after focus exit',()=>cdp.eval(`!(${visible})(document.querySelector('profile-tree'))`))
   await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`)
   await wait('RC16 width and saved tree restored',()=>cdp.eval(`innerWidth>1220&&(${visible})(document.querySelector('profile-tree'))`));await focusTextarea(base)
   await key('F11','F11',122);await wait('F11 actual native full screen',()=>full());await wait('native fullscreen hides workbench chrome',()=>cdp.eval(`!(${visible})(document.querySelector('.workspace-menubar'))`));await keyTxWitness('F11-enter')
   await focusTextarea(base);await key('F11','F11',122);await wait('F11 actual native restores window',async()=>!(await full()));await focusState(false);await keyTxWitness('F11-exit')
   await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`)
   await wait('RC16 restore sidebar and original width',()=>cdp.eval(`innerWidth>1220&&(${visible})(document.querySelector('profile-tree'))`));await noUnexpectedTx();assert.deepEqual(await connections(),beforeFocusPeers);await wait('RX continues through focus and fullscreen',async()=>await rx(base)>beforeFocusRx+10);await assertRxThrough(base,beforeFocusRx+5)
   assert.ok((await readFile(configFile)).equals(beforeConfig),'focus/fullscreen wrote persistent preferences')
   evidence.checks.rc16AltEnterFocusF11NativeFullscreenNoTX=true
   await action('Session','Rename tab');const rename=q('rename-tab-modal input.form-control')
   await wait('real rename tab modal',()=>cdp.eval(`!!(${rename})&&(${visible})(${rename})`));await delay(350);await click(rename);await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:'WD-RC16-RENAMED'});await click(text('rename-tab-modal button','Save'))
   await wait('exact renamed current tab',()=>cdp.eval(`document.querySelector('tab-header.active .name')?.textContent.trim()==='WD-RC16-RENAMED'`));await noUnexpectedTx()
   evidence.checks.rc16SessionMenuRenameExact=true
   await action('Session','Pin tab');await wait('real active tab pinned',()=>cdp.eval(`!!document.querySelector('tab-header.active .pin-indicator')`));await openMenu('Session');await assertDisabled('Close tab');await click(rootMenu('Session'))
   await action('Session','Pin tab');await wait('real active tab unpinned',()=>cdp.eval(`!document.querySelector('tab-header.active .pin-indicator')`));await noUnexpectedTx()
   evidence.checks.rc16PinAndPinnedCloseGuard=true
   const peersBeforeDup=await connections();await action('Session','Duplicate tab');const dup=await fresh(peersBeforeDup);await ready(dup);await n(0,2);await focusS(dup)
   const dupTX=await tx(dup);assert.equal(await cdp.eval(`document.querySelectorAll('tab-header').length`),2)
   await action('Session','Close tab');await n(0,1);await wait('menu exact duplicate closed',async()=> (await status())?.sessions?.[dup]?.closed===true);await focusS(base);await exact(dup,dupTX);await noUnexpectedTx()
   evidence.checks.rc16DuplicateAndCloseExactPeer=true
   const directions=[['Split to the right','r'],['Split down','b'],['Split to the left','l'],['Split up','t']];const geometry=[]
   for(const [label,dir] of directions){
    const prior=await connections();await action('View',label);const next=await fresh(prior);await ready(next);const nextTX=await tx(next);await n(0,2);await focusS(next)
    const boxes=async()=>cdp.eval(`(()=>{const a=${pane(base)},b=${pane(next)};if(!a||!b)return null;const rect=e=>{const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height,cx:r.x+r.width/2,cy:r.y+r.height/2}};return{base:rect(a),new:rect(b),roots:document.querySelectorAll('tab-header').length}})()`)
    const aligned=g=>{if(!g||g.roots!==1)return false;const a=g.base,b=g.new;if(Math.min(a.width,b.width,a.height,b.height)<50)return false;return dir==='r'?b.cx>a.cx+50&&Math.abs(b.cy-a.cy)<10:dir==='l'?b.cx<a.cx-50&&Math.abs(b.cy-a.cy)<10:dir==='b'?b.cy>a.cy+50&&Math.abs(b.cx-a.cx)<10:b.cy<a.cy-50&&Math.abs(b.cx-a.cx)<10}
    const rects=await wait('actual split geometry '+dir,async()=>{const g=await boxes();if(!aligned(g))return null;await delay(200);const stable=await boxes();return aligned(stable)&&Math.abs(stable.new.cx-g.new.cx)<1&&Math.abs(stable.new.cy-g.new.cy)<1?stable:null})
    geometry.push({direction:dir,peer:next,...rects});await shot('rc16-split-'+dir+'.png')
    // RC31 actual directional navigation reuses the same freshly split
    // leaves and measured geometry, never opens another connection.
    const spatialNames={r:'Focus the pane on the right',l:'Focus the pane on the left',b:'Focus the pane below',t:'Focus the pane above'},reverse={r:'l',l:'r',b:'t',t:'b'}[dir]
    const spatialBefore=await connections(),cfgBeforeSpatial=await readFile(configFile)
    await openMenu('View');await assertDisabled(spatialNames[dir]);await click(rootMenu('View'))
    if(dir==='r'){
     await openMenu('View');const candidate=menuItem(spatialNames[reverse]),terminal=inner(pane(next),'.xterm-helper-textarea')
     await wait('RC31 exact enabled directional row focus',()=>cdp.eval(`(()=>{const e=${candidate};if(!e||e.disabled)return false;e.focus();return document.activeElement===e})()`))
     assert.equal(await cdp.eval(`(()=>{const item=${candidate},terminal=${terminal};if(item!==document.activeElement||!terminal)return false;window.__wdSpatialKeys=[];const f=e=>{if(e.code==='Enter')window.__wdSpatialKeys.push({type:e.type,trusted:e.isTrusted,repeat:e.repeat,target:e.target===item?'menu':e.target===terminal?'terminal':'other'})};window.__wdSpatialKeysCleanup=()=>{window.removeEventListener('keydown',f,true);window.removeEventListener('keyup',f,true)};window.addEventListener('keydown',f,true);window.addEventListener('keyup',f,true);return true})()`),true)
     await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:false})
     await focusTextarea(next)
     await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true})
     await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
     const spatialKeys=await cdp.eval('window.__wdSpatialKeysCleanup();window.__wdSpatialKeys')
     assert.deepEqual(spatialKeys.map(e=>[e.type,e.target,e.repeat]),[['keydown','menu',false],['keydown','terminal',true],['keyup','terminal',false]])
     assert.ok(spatialKeys.every(e=>e.trusted));await focusS(next);await noUnexpectedTx();await exact(next,nextTX)
     if(await cdp.eval("!!document.querySelector('.workspace-menubar .dropdown-menu.show')"))await click(rootMenu('View'))
     evidence.rc31SpatialHeldKeys=spatialKeys
    }
    await action('View',spatialNames[reverse]);await focusS(base)
    await openMenu('View');await assertDisabled(spatialNames[reverse]);await click(rootMenu('View'))
    await action('View',spatialNames[dir]);await focusS(next)
    assert.deepEqual(await connections(),spatialBefore);assert.ok((await readFile(configFile)).equals(cfgBeforeSpatial));await noUnexpectedTx();await exact(next,nextTX)
    evidence.rc31SpatialPanes??=[];evidence.rc31SpatialPanes.push({direction:dir,reverse,base,next,edgeDisabledBoth:true,exactReverseAndForward:true,geometry:rects,zeroTX:true,configUnchanged:true,peersUnchanged:true})
    await noUnexpectedTx();await exact(next,nextTX);await command('Close focused pane');await n(0,1);await wait('closed new split leaf only '+next,async()=> (await status())?.sessions?.[next]?.closed===true);await focusS(base);await exact(next,nextTX);await noUnexpectedTx()
   }
   evidence.rc16SplitGeometry=geometry;evidence.checks.rc16FourWaySplitActualGeometryNoUnexpectedTx=true
   evidence.checks.rc31NativeSpatialFourDirectionsExactNoTX=true
   await action('Session','Close tab');await n(0,0);await wait('base closed by menu',async()=> (await status())?.sessions?.[base]?.closed===true);await exact(base,baseTX)
   await wait('all RC16 loopback sessions closed',async()=>Object.values((await status())?.sessions??{}).every(s=>s.closed===true))
   const all=await connections();for(const k of beforePeers)await exact(k,beforeTX[k]);assert.equal(all.length,beforePeers.length+6)
   await wait('ordinary tab recovery empty after RC16',()=>cdp.eval(`(()=>{try{return JSON.parse(localStorage.tabsRecovery??'[]').length===0}catch{return false}})()`))
   evidence.checks.rc16AllNewPeersClosedAndNoRecovery=true
  }
  await runRC16WorkbenchMenuGate()

  // RC20 actual native QuickBar escape-mode confirmation: two dedicated
  // localhost peers, never execute a shell command in fixture server.
  {
   const prior=await connections()
   await click(launch('A'),2)
   const a=await wait('RC20 fresh A',async()=>{const x=(await connections()).filter(k=>!prior.includes(k));return x.length===1&&x[0].startsWith('A')?x[0]:null});await ready(a)
   await click(launch('B'),2)
   const b=await wait('RC20 fresh B',async()=>{const x=(await connections()).filter(k=>!prior.includes(k)&&k!==a);return x.length===1&&x[0].startsWith('B')?x[0]:null});await ready(b)
   const beforeA=await tx(a),beforeB=await tx(b),endpoint='127.0.0.1:'+(await status()).ports.A,marker='QUICKBAR_SMOKE_ESCAPE_'+nonce
   const controlButton=q('button.quickbar-command[aria-label="Escape fixture: Control"]')
   const literal=q('button.quickbar-command[aria-label="Escape fixture: Literal"]')
   const native=async(mode,action)=>{
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc20-quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Marker',marker,'-Endpoint',endpoint,'-Mode',mode,'-Action',action],{windowsHide:true,timeout:25000})
    const result=JSON.parse(stdout.trim());assert.ok(result.pass&&result.defaultCancel&&result.matchingCommandText&&result.matchingEndpoint);return result
   }
   const actualTarget=()=>cdp.eval(`document.querySelector('.quickbar-target')?.innerText.includes(${js(endpoint)})`)
   await select('A',a);await wait('RC20 exact QuickBar target',actualTarget)
   await dockTrustedClick(controlButton,'RC20 interpreted escape Cancel')
   const cancelled=await native('Escaped','Cancel');await exact(a,beforeA);await exact(b,beforeB)
   await select('A',a);await wait('RC20 exact QuickBar target retained',actualTarget)
   await dockTrustedClick(controlButton,'RC20 interpreted escape Send')
   const escaped=await native('Escaped','Send')
   const withEscape=Buffer.concat([beforeA,Buffer.from(marker),Buffer.from([3])])
   await exact(a,withEscape);await exact(b,beforeB)
   await select('A',a);await wait('RC20 exact legacy literal target',actualTarget)
   await dockTrustedClick(literal,'RC20 literal Send')
   const literalApproval=await native('Literal','Send')
   const withLiteral=Buffer.concat([withEscape,Buffer.from(marker+'\\x03')])
   await exact(a,withLiteral);await exact(b,beforeB)
   await assertRxThrough(a,5);await assertRxThrough(b,5)
   evidence.rc20QuickBar={cancelled,escaped,literalApproval,escapedTail:withEscape.subarray(-1).toString('hex'),literalTail:withLiteral.subarray(-4).toString('hex'),otherPeerBytes:beforeB.length}
   evidence.checks.rc20NativeEscapeAndLiteralExactOnceCancelZeroTX=true

   const groupSelector=q('select.quickbar-group-filter')
   const aliasButton=q('button.quickbar-command[aria-label="Alias fixture: Ctrl+C alias"]')
   const groupBefore=await readFile(configFile)
   await dockTrustedClick(groupSelector,'RC21 actual command group filter')
   await key('End','End',35);await key('Enter','Enter',13)
   await wait('RC21 selector shows only alias group',()=>cdp.eval(`(${groupSelector})?.value==='Alias fixture'&&!!(${aliasButton})&&!((${controlButton}))&&!((${literal}))`))
   await exact(a,withLiteral);await exact(b,beforeB)
   await dockTrustedClick(aliasButton,'RC21 alias Ctrl+C Send')
   const aliasApproval=await native('Escaped','Send'),withAlias=Buffer.concat([withLiteral,Buffer.from(marker),Buffer.from([3])])
   await exact(a,withAlias);await exact(b,beforeB)
   await dockTrustedClick(groupSelector,'RC21 restore All command groups')
   await key('Home','Home',36);await key('Enter','Enter',13)
   await wait('RC21 All command groups visible again',()=>cdp.eval(`(${groupSelector})?.value===''&&!!(${aliasButton})&&!!(${controlButton})&&!!(${literal})`))
   await exact(a,withAlias);await exact(b,beforeB)
   assert.ok((await readFile(configFile)).equals(groupBefore),'RC21 presentation filter wrote saved configuration')
   evidence.rc21QuickBar={aliasApproval,aliasTail:withAlias.subarray(-1).toString('hex'),otherPeerBytes:beforeB.length}
   evidence.checks.rc21NativeQuickBarGroupFilterAliasZeroWrongTX=true



   async function previewTarget(label){
    const expr=`[...(${logPane(a)})?.querySelectorAll('log-tail-preview button')??[]].find(e=>(${visible})(e)&&e.textContent.trim()===${js(label)})`
    await wait('RC21 preview target scrolled into view '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'nearest'});return !!e.getClientRects().length})()`))
    return expr
   }
   // Some inline panel animations move a real target during its first
   // pointer hover. Only retry the *pre-click* movement guard; no mouse-down
   // has happened at that point. All successful actions still require actual
   // owned hit geometry and the original trusted-click witness.
   async function previewTrustedClick(expr,label){
    for(let i=0;i<5;i++){
     try {await dockTrustedClick(expr,label);return}
     catch(e){
      if(e?.message!=='Dock target moved during hover '+label||i===4)throw e
      evidence.rc21PreviewHitRetries??=[];evidence.rc21PreviewHitRetries.push({label,attempt:i+1})
      await delay(150)
     }
    }
   }
   const previewBox=()=>inner(logPane(a),'textarea[aria-label="Read-only text log preview"]')
   await select('A',a);await logMenu(a)
   await previewTrustedClick(await previewTarget('Preview latest text log'),'RC21 open real preview')
   const previewText=await wait('RC21 actual text preview contains peer RX',()=>cdp.eval(`(()=>{const e=${previewBox()};return e?.readOnly&&e.value.includes(${js('WD_RX_'+a+'_')})?e.value:null})()`))
   const box=previewBox()
   await wait('RC21 preview box is pointer reachable',()=>cdp.eval(`(()=>{const e=${box};e?.scrollIntoView({block:'nearest'});return !!e})()`))
   await previewTrustedClick(box,'RC21 preview readonly focus')
   await wait('RC22 exact preview textarea focus',()=>cdp.eval(`document.activeElement===${box}`))
   await delay(350)
   assert.equal(await cdp.eval(`document.activeElement===${box}`),true,'Preview lost focus to terminal before copy')
   await key('a','KeyA',65,2);await key('c','KeyC',67,2)
   const {stdout:clip}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
   const clipboardText=Buffer.from(clip.trim(),'base64').toString('utf8')
   assert.equal(clipboardText.replace(/\r\n/g,'\n'),previewText.replace(/\r\n/g,'\n'))
   await exact(a,withAlias);await exact(b,beforeB)

   // RC26 additive persisted text-log Find; all old preview/copy gates above
   // remain unchanged. Only exact readonly snapshot, never arbitrary files.
   const logFindInput=()=>inner(logPane(a),'log-tail-preview input[aria-label="Find literal in log snapshot"]')
   const logFindCase=()=>inner(logPane(a),'log-tail-preview .log-find-controls input[type=checkbox]')
   const logFindStatus=()=>inner(logPane(a),'log-tail-preview .log-find-controls [role=status]')
   const logFindPointer=async(expr,label)=>{assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'nearest'});return !!e.getClientRects().length})()`),true);await previewTrustedClick(expr,label)}
   const setLogQuery=async(value)=>{await logFindPointer(logFindInput(),'RC26 actual log query');await wait('RC26 query focus',()=>cdp.eval(`document.activeElement===${logFindInput()}`));await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:value});await wait('RC26 exact log query',()=>cdp.eval(`(${logFindInput()})?.value===${js(value)}`))}
   const logFindSelection=()=>cdp.eval(`(()=>{const e=${previewBox()};return e===document.activeElement?e.value.slice(e.selectionStart,e.selectionEnd):null})()`)
   const logFindCount=async(pattern)=>wait('RC26 match status '+pattern,async()=>pattern.test(await cdp.eval(`(${logFindStatus()})?.textContent.trim()??''`)))
   const nativeLogCopy=async expected=>{await key('c','KeyC',67,2);const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:30000});assert.equal(Buffer.from(stdout.trim(),'base64').toString('utf8'),expected)}
   const logNeedle='WD_RX_'+a+'_'
   await previewTrustedClick(await previewTarget('Find in snapshot'),'RC26 open persisted Find')
   await setLogQuery(logNeedle.toLowerCase());await logFindCount(/^[1-9]\d* matches/)
   await previewTrustedClick(await previewTarget('Next match'),'RC26 first exact match');assert.equal(await logFindSelection(),logNeedle);await nativeLogCopy(logNeedle)
   await previewTrustedClick(await previewTarget('Previous match'),'RC26 previous wraps');assert.equal(await logFindSelection(),logNeedle)
   await logFindPointer(logFindCase(),'RC26 actual case toggle');await logFindCount(/^0 matches$/)
   await logFindPointer(logFindCase(),'RC26 restore ignore case');await logFindCount(/^[1-9]\d* matches/)
   await setLogQuery('no-such-[.*]');await logFindCount(/^0 matches$/)
   await exact(a,withAlias);await exact(b,beforeB)
   evidence.rc26LogFind={literalCase:true,exactClipboard:true,wrap:true,noAdditionalTX:true}
   await previewTrustedClick(await previewTarget('Hide text preview'),'RC21 collapse preview')
   await closeLogMenu(a)
   evidence.rc21LogPreview={initialLength:previewText.length,clipboardExact:true,readonly:true,focusBeforeCopy:true}
   evidence.checks.rc21ActualLogPreviewClipboardNoTX=true

   // Actual packaged SSH recording: freeze only A, force a valid UTF-8
   // scalar to straddle the real 1 MiB RAW limit, and drain using the
   // normal close path before comparing both files and rendered sidecars.
   await writeFile(control,'PAUSE_UTF8_'+a)
   await wait('RC20 A paused for exact recording boundary',async()=>(await status()).sessions[a].searchPaused)
   const pausedRx=await rx(a),cap=1024*1024
   const firstRaw=await focusRaw(a,pausedRx)
   await delay(250)

   const beforeFindRaw=await readFile(join(recordingDir,firstRaw.name))
   const findPayload=Buffer.concat([Buffer.alloc(73728,0x41),Buffer.from('\r\nWD_LOG_FIND_中文🙂\r\n')])
   await writeFile(control,'LOG_FIND_'+a)
   await wait('RC26 synthetic persisted-tail payload sent',async()=>(await status()).sessions[a].events.includes('log-find-sent'),30000)
   await wait('RC26 disk RAW exact appended payload',async()=>(await readFile(join(recordingDir,firstRaw.name))).equals(Buffer.concat([beforeFindRaw,findPayload])),20000)
   // The prior marker can leave the screen after bulk RX; select the exact
   // same peer using existing anchored address navigation used by rotation.
   await n(1,1);await awaitAddress('A');await wait('RC26 exact A after log-tail RX',actualTarget)
   await click(logButton(a));await wait('RC26 anchored log panel',()=>cdp.eval(`!!(${logPanel(a)})`))
   await previewTrustedClick(await previewTarget('Preview latest text log'),'RC26 bounded tail')
   const largeSnapshot=await wait('RC26 current readonly 64KiB tail',()=>cdp.eval(`(()=>{const e=${previewBox()};return e?.readOnly&&e.value.includes('WD_LOG_FIND_中文🙂')?e.value:null})()`))
   assert.ok(Buffer.byteLength(largeSnapshot)<=65536&&Buffer.byteLength(largeSnapshot)>65000)
   assert.equal(await cdp.eval(`(${logPane(a)})?.querySelector('log-tail-preview')?.innerText.includes('preceding bytes omitted.')`),true)

   // RC28 additional native bounded page navigation: independently decode the
   // writer-created .log ranges; preserve original RC26 tail Find gates below.
   const pageRangeExpr=()=>inner(logPane(a),'log-tail-preview [aria-label="Text log page range"]')
   const pageRange=async()=>{const v=await cdp.eval(`(${pageRangeExpr()})?.textContent.trim()??''`),m=/^Page (\d+) \/ (\d+) \(tail first\), bytes \[(\d+), (\d+)\) of (\d+) anchored bytes\.$/.exec(v);return m?{page:Number(m[1]),count:Number(m[2]),start:Number(m[3]),end:Number(m[4]),anchor:Number(m[5])}:null}
   const getPage=async(wanted)=>wait('RC28 exact displayed page '+wanted,async()=>{const r=await pageRange();return r?.page===wanted?r:null})
   const ownedTextPath=join(recordingDir,firstRaw.name.replace(/\.raw$/,'.log'))
   const ownedText=await readFile(ownedTextPath)
   const normalizedWindow=(r)=>{assert.ok(r.end-r.start<=65536&&r.start>=0&&r.end<=r.anchor&&r.anchor===ownedText.length);const bytes=ownedText.subarray(r.start,r.end);let offset=0;if(r.start)while(offset<Math.min(3,bytes.length)&&(bytes[offset]&0xc0)===0x80)offset++;return new TextDecoder('utf-8',{ignoreBOM:true}).decode(bytes.subarray(offset),{stream:true}).replace(/\r\n?/g,'\n')}
   const tailRange=await getPage(1);assert.ok(tailRange.count>=2);assert.equal(tailRange.end,tailRange.anchor);assert.equal(tailRange.end-tailRange.start,65536);assert.equal(largeSnapshot,normalizedWindow(tailRange))
   const olderTarget=await previewTarget('Older page')
   await previewTrustedClick(await previewTarget('Find in snapshot'),'RC28 open page-local Find')
   await setLogQuery(logNeedle);await logFindCount(/^0 matches$/)
   await previewTrustedClick(await previewTarget('Older page'),'RC28 actual Older page')
   const olderRange=await getPage(2),olderSnapshot=await cdp.eval(`(${previewBox()})?.value`)
   assert.equal(olderRange.anchor,tailRange.anchor);assert.equal(olderRange.count,tailRange.count);assert.equal(tailRange.end-olderRange.end,65024);assert.equal(olderRange.end-tailRange.start,512);assert.equal(olderSnapshot,normalizedWindow(olderRange))
   assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle);await logFindCount(/^[1-9]\d* matches/)
   // Actual held Enter is born on the page button, then moved to the query.
   // It cannot trigger another page or submit a Find after focus moves.
   await wait('RC28 exact older button focus',()=>cdp.eval(`document.activeElement===${olderTarget}`))
   assert.equal(await cdp.eval(`(()=>{const page=${olderTarget},input=${logFindInput()};if(page!==document.activeElement||!input)return false;window.__wdLogPageHeld=[];const capture=v=>{if(v.code==='Enter')window.__wdLogPageHeld.push({type:v.type,trusted:v.isTrusted,repeat:v.repeat,code:v.code,target:v.target===page?'page':v.target===input?'query':'other'})};window.__wdLogPageHeldCleanup=()=>{document.removeEventListener('keydown',capture,true);document.removeEventListener('keyup',capture,true)};document.addEventListener('keydown',capture,true);document.addEventListener('keyup',capture,true);return true})()`),true)
   const heldPageKey={type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:false}
   await cdp.call('Input.dispatchKeyEvent',heldPageKey)
   await logFindPointer(logFindInput(),'RC28 query focus while page key held')
   await cdp.call('Input.dispatchKeyEvent',{...heldPageKey,autoRepeat:true});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
   const heldPageKeys=await cdp.eval('window.__wdLogPageHeldCleanup();window.__wdLogPageHeld')
   assert.deepEqual(heldPageKeys.map(v=>[v.type,v.target,v.repeat]),[['keydown','page',false],['keydown','query',true],['keyup','query',false]])
   assert.ok(heldPageKeys.every(v=>v.trusted&&v.code==='Enter'));assert.deepEqual(await pageRange(),olderRange);assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle)
   await previewTrustedClick(await previewTarget('Next match'),'RC28 select old-file marker');assert.equal(await logFindSelection(),logNeedle);await nativeLogCopy(logNeedle)
   await previewTrustedClick(await previewTarget('Newer page'),'RC28 actual Newer page');assert.deepEqual(await getPage(1),tailRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),largeSnapshot);assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle);await logFindCount(/^0 matches$/)
   await previewTrustedClick(await previewTarget('Older page'),'RC28 older exact repeat');assert.deepEqual(await getPage(2),olderRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),olderSnapshot)
   await previewTrustedClick(await previewTarget('Tail page'),'RC28 explicit Tail page');assert.deepEqual(await getPage(1),tailRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),largeSnapshot);assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle)
   // RC30 explicit owned-log page jump. The same disk-derived ranges already
   // checked above are used to prove identical, bounded page content.
   const jumpInput=()=>inner(logPane(a),'log-tail-preview input[aria-label="Go to log page number"]')
   const jumpButton=await previewTarget('Go to page')
   const setJump=async(value)=>{await logFindPointer(jumpInput(),'RC30 exact page-number input');await wait('RC30 page-number focused',()=>cdp.eval(`document.activeElement===${jumpInput()}`));await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:String(value)});await wait('RC30 exact page-number draft',()=>cdp.eval(`(${jumpInput()})?.value===${js(String(value))}`))}
   const jumpDisabled=()=>cdp.eval(`(${jumpButton})?.getAttribute('aria-disabled')==='true'`)
   const jumpNoChange=async()=>{await delay(150);assert.deepEqual(await pageRange(),tailRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),largeSnapshot);assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle);await exact(a,withAlias);await exact(b,beforeB)}
   for(const invalid of ['0',String(tailRange.count+1),'abc','1']){await setJump(invalid);await wait('RC30 invalid/current jump disabled',jumpDisabled);await key('Enter','Enter',13);await jumpNoChange()}
   await setJump('2');await wait('RC30 valid jump explicit action available',async()=>!(await jumpDisabled()))
   await key('Enter','Enter',13);await jumpNoChange()
   // The physical Enter is born in the page-number field and must not
   // become an xterm write if focus changes before key release.
   await logFindPointer(jumpInput(),'RC30 page jump held Enter focus')
   const jumpTerminal=inner(logPane(a),'.xterm-helper-textarea')
   assert.equal(await cdp.eval(`(()=>{const input=${jumpInput()},terminal=${jumpTerminal};if(input!==document.activeElement||!terminal)return false;window.__wdLogJumpKeys=[];const f=e=>{if(e.code==='Enter')window.__wdLogJumpKeys.push({type:e.type,trusted:e.isTrusted,repeat:e.repeat,target:e.target===input?'jump':e.target===terminal?'terminal':'other'})};window.__wdLogJumpKeysCleanup=()=>{window.removeEventListener('keydown',f,true);window.removeEventListener('keyup',f,true)};window.addEventListener('keydown',f,true);window.addEventListener('keyup',f,true);return true})()`),true)
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:false})
   await wait('RC30 actual same terminal focus while Enter held',()=>cdp.eval(`(()=>{const e=${jumpTerminal};if(!e)return false;e.focus();return document.activeElement===e})()`))
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true})
   await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
   const jumpHeldKeys=await cdp.eval('window.__wdLogJumpKeysCleanup();window.__wdLogJumpKeys')
   assert.deepEqual(jumpHeldKeys.map(e=>[e.type,e.target,e.repeat]),[['keydown','jump',false],['keydown','terminal',true],['keyup','terminal',false]])
   assert.ok(jumpHeldKeys.every(e=>e.trusted));await jumpNoChange()
   await previewTrustedClick(await previewTarget('Go to page'),'RC30 actual explicit jump to prior owned page')
   assert.deepEqual(await getPage(2),olderRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),normalizedWindow(olderRange));assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle);await logFindCount(/^[1-9]\d* matches/)
   await setJump('1');await previewTrustedClick(await previewTarget('Go to page'),'RC30 actual explicit jump to tail')
   assert.deepEqual(await getPage(1),tailRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),largeSnapshot);assert.equal(await cdp.eval(`(${logFindInput()})?.value`),logNeedle);await logFindCount(/^0 matches$/)
   await exact(a,withAlias);await exact(b,beforeB)
   evidence.rc30LogJump={invalidCurrentNoNav:true,enterNoAction:true,heldKeys:jumpHeldKeys,actualExplicitTwoPages:true,exactOwnedRanges:true,retainedQuery:true,zeroTX:true}
   evidence.checks.rc30NativeOwnedLogPageJumpExactNoTX=true

   // RC34 explicitly scan adjacent owned pages; no implicit whole-file I/O.
   // Witness independent bytes from the writer's actual .log, not an in-memory
   // viewer stub. Original page, jump and local Find gates remain unchanged.
   const scanStatusExpr=()=>inner(logPane(a),'log-tail-preview [aria-label="Log page scan status"]')
   const scanStatus=label=>wait('RC34 exact scan status '+label,()=>cdp.eval(`(${scanStatusExpr()})?.textContent.trim()===${js(label)}`))
   const scanEarlier=await previewTarget('Scan earlier'),scanLater=`[...((${logPane(a)})?.querySelectorAll('log-tail-preview button')??[])].find(e=>e.textContent.trim()==='Scan later')`
   assert.equal(await cdp.eval(`(${scanLater})?.disabled===true&&(${scanEarlier})?.disabled===false`),true)
   await previewTrustedClick(scanEarlier,'RC34 earlier scan reaches marker')
   await scanStatus('Match found after 1 page(s)');assert.deepEqual(await getPage(2),olderRange)
   assert.equal(await cdp.eval(`(${previewBox()})?.value`),normalizedWindow(olderRange));await logFindCount(/^[1-9]\d* matches/)
   await previewTrustedClick(await previewTarget('Next match'),'RC34 select prior marker after scan');assert.equal(await logFindSelection(),logNeedle);await nativeLogCopy(logNeedle)
   await setLogQuery('中文🙂');await logFindCount(/^0 matches$/)
   await previewTrustedClick(await previewTarget('Scan later'),'RC34 scan later to exact Unicode tail')
   await scanStatus('Match found after 1 page(s)');assert.deepEqual(await getPage(1),tailRange)
   assert.equal(await cdp.eval(`(${previewBox()})?.value`),largeSnapshot);await logFindCount(/^1 matches$/)
   await previewTrustedClick(await previewTarget('Next match'),'RC34 select later Unicode needle');assert.equal(await logFindSelection(),'中文🙂');await nativeLogCopy('中文🙂')
   const missing='WD_NO_SUCH_LOG_RECORD_'+nonce
   assert.equal(ownedText.includes(Buffer.from(missing)),false)
   await setLogQuery(missing);await logFindCount(/^0 matches$/)
   await previewTrustedClick(await previewTarget('Scan earlier'),'RC34 bounded absent needle')
   const examined=Math.min(16,tailRange.count-1),lastPage=1+examined
   const exhausted=lastPage===tailRange.count
   await scanStatus(`No match in ${examined} page(s); ${exhausted?'reached this slice edge':'continue to scan more'}`)
   const missRange=await getPage(lastPage);assert.equal(missRange.anchor,tailRange.anchor);assert.equal(missRange.count,tailRange.count)
   assert.equal(await cdp.eval(`(${previewBox()})?.value`),normalizedWindow(missRange));await logFindCount(/^0 matches$/)
   if(exhausted)assert.equal(await cdp.eval(`([...((${logPane(a)})?.querySelectorAll('log-tail-preview button')??[])].find(e=>e.textContent.trim()==='Scan earlier'))?.disabled`),true)
   await previewTrustedClick(await previewTarget('Tail page'),'RC34 restore exact tail after scan')
   assert.deepEqual(await getPage(1),tailRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),largeSnapshot);await setLogQuery(logNeedle);await logFindCount(/^0 matches$/)
   await exact(a,withAlias);await exact(b,beforeB)
   assert.ok((await readFile(ownedTextPath)).equals(ownedText));assert.ok((await readFile(join(recordingDir,firstRaw.name))).equals(Buffer.concat([beforeFindRaw,findPayload])))
   evidence.rc34LogScan={earlierMarker:true,laterUnicode:true,exactOwnedWindows:true,absentExamined:examined,exhausted,missRange,tailRestored:true,rawAndTextUnchanged:true,zeroTX:true}
   evidence.checks.rc34NativeLogScanBoundedExactOwnedPagesAndNoTX=true

   await previewTrustedClick(await previewTarget('Hide log Find'),'RC28 clear only page-local query')
   await exact(a,withAlias);await exact(b,beforeB)
   assert.ok((await readFile(ownedTextPath)).equals(ownedText));assert.ok((await readFile(join(recordingDir,firstRaw.name))).equals(Buffer.concat([beforeFindRaw,findPayload])))
   evidence.rc28LogPages={tailRange,olderRange,overlap:512,step:65024,olderClipboard:true,exactReadWindows:true,retainedQuery:true,tailAndNewerExact:true,heldPageKeys,rawAndTextUnchanged:true,zeroTX:true}
   evidence.checks.rc28NativePersistedLogPagesExactAnchoredLocalNoTX=true
   await previewTrustedClick(await previewTarget('Find in snapshot'),'RC26 find on large tail')
   await setLogQuery('A');await logFindCount(/^4096\+ matches$/)
   await setLogQuery('中文🙂');await logFindCount(/^1 matches$/)
   await previewTrustedClick(await previewTarget('Next match'),'RC26 selected persisted Unicode');assert.equal(await logFindSelection(),'中文🙂');await nativeLogCopy('中文🙂')
   await previewTrustedClick(await previewTarget('Refresh preview'),'RC26 explicit same-slice refresh')
   await wait('RC26 refresh clears Find and keeps same disk snapshot',()=>cdp.eval(`!(${logFindInput()})&&(${previewBox()})?.value===${js(largeSnapshot)}`))
   await previewTrustedClick(await previewTarget('Find in snapshot'),'RC26 reopen blank Find')
   assert.equal(await cdp.eval(`(${logFindInput()})?.value`),'')
   await logFindPointer(logFindInput(),'RC26 held local query focus')
   assert.equal(await cdp.eval(`(()=>{const input=${logFindInput()},terminal=${inner(logPane(a),'.xterm-helper-textarea')};if(input!==document.activeElement||!terminal)return false;window.__wdLogFindHeld=[];const capture=v=>{if(v.code==='KeyA')window.__wdLogFindHeld.push({type:v.type,trusted:v.isTrusted,repeat:v.repeat,code:v.code,target:v.target===input?'query':v.target===terminal?'terminal':'other'})};window.__wdLogFindHeldCleanup=()=>{document.removeEventListener('keydown',capture,true);document.removeEventListener('keyup',capture,true)};document.addEventListener('keydown',capture,true);document.addEventListener('keyup',capture,true);return true})()`),true)
   const heldLogKey={type:'keyDown',key:'a',code:'KeyA',text:'a',windowsVirtualKeyCode:65,autoRepeat:false}
   await cdp.call('Input.dispatchKeyEvent',heldLogKey)
   await previewTrustedClick(await previewTarget('Hide text preview'),'RC26 hide with key held')
   assert.equal(await cdp.eval(`!(${logFindInput()})`),true)
   await click(logButton(a));await wait('RC26 exact recording panel collapsed with held key',()=>cdp.eval(`!((${logPanel(a)}))`))
   // Actual focus on the renderer's own textarea. Do not call key handlers.
   const logTerminal=inner(logPane(a),'.xterm-helper-textarea')
   await wait('RC26 anchored actual xterm focus',()=>cdp.eval(`(()=>{const e=${logTerminal};if(!e)return false;e.focus();return document.activeElement===e})()`))
   await cdp.call('Input.dispatchKeyEvent',{...heldLogKey,autoRepeat:true});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65})
   const heldLogKeys=await cdp.eval('window.__wdLogFindHeldCleanup();window.__wdLogFindHeld')
   assert.deepEqual(heldLogKeys.map(x=>[x.type,x.target,x.repeat]),[['keydown','query',false],['keydown','terminal',true],['keyup','terminal',false]])
   assert.ok(heldLogKeys.every(x=>x.trusted&&x.code==='KeyA'))
   await exact(a,withAlias);await exact(b,beforeB)
   assert.ok((await readFile(join(recordingDir,firstRaw.name))).equals(Buffer.concat([beforeFindRaw,findPayload])))
   Object.assign(evidence.rc26LogFind,{boundedBytes:Buffer.byteLength(largeSnapshot),cap:4096,omittedPrefix:true,unicodeClipboard:true,refreshClears:true,heldLogKeys,exactRaw:true,zeroTX:true})
   evidence.checks.rc26NativePersistedLogTailFindBoundedLocalNoTX=true
   const beforeRaw=await readFile(join(recordingDir,firstRaw.name))
   assert.ok(beforeRaw.length<cap-1)
   const padding=cap-1-beforeRaw.length
   const match=firstRaw.name.match(/^(.*)-0001\.raw$/)
   assert.ok(match,'unexpected log segment name')
   const utf8=Buffer.from('中文🙂\r\n')
   await writeFile(control,'WRITE_UTF8_'+a+'_'+padding)
   await wait('RC20 injected multilingual stream complete',async()=>(await status()).sessions[a].events.includes('utf8-sent'),30000)
   await wait('RC20 first raw reaches exact cap',async()=>(await readFile(join(recordingDir,firstRaw.name))).length===cap,15000)

   // Marker rows have been intentionally displaced by the 1 MiB real RX.
   // Use the single saved leaf and exact endpoint identity anchored before
   // the write; never require a currently visible marker to close its file.
   await n(1,1);await awaitAddress('A');await wait('RC21 exact A target after large RX',actualTarget)
   assert.equal(await cdp.eval(`!!(${logPane(a)})&&(${logPane(a)}).isConnected`),true)
   await click(logButton(a));await wait('RC21 anchored rotated logging panel visible',()=>cdp.eval(`!!(${logPanel(a)})`))
   await previewTrustedClick(await previewTarget('Preview latest text log'),'RC21 open current rotated preview')
   const rotatedText=await wait('RC21 preview uses current rotated Unicode text',()=>cdp.eval(`(()=>{const e=${previewBox()};return e?.readOnly&&e.value.includes('中文🙂')?e.value:null})()`))
   assert.ok(!rotatedText.includes('\ufffd')&&!rotatedText.includes('P'.repeat(32)))
   const rotatedPageRange=await getPage(1);assert.equal(rotatedPageRange.count,1);assert.equal(rotatedPageRange.start,0);assert.equal(rotatedPageRange.end,rotatedPageRange.anchor);assert.notEqual(rotatedPageRange.anchor,tailRange.anchor)
   evidence.rc28LogPages.rotationReset=true
   await setJump('2');await wait('RC30 stale old-page jump invalid after rotation',jumpDisabled);await key('Enter','Enter',13);await delay(150)
   assert.deepEqual(await pageRange(),rotatedPageRange);assert.equal(await cdp.eval(`(${previewBox()})?.value`),rotatedText);await exact(a,withAlias);await exact(b,beforeB)
   evidence.rc30LogJump.rotationRejectsStaleOldPage=true
   evidence.checks.rc30NativeLogPageJumpRotationRejectsStale=true

   await previewTrustedClick(await previewTarget('Find in snapshot'),'RC26 rotated new-slice Find')
   assert.equal(await cdp.eval(`(${logFindInput()})?.value`),'')
   await setLogQuery('中文🙂');await logFindCount(/^1 matches$/)
   await previewTrustedClick(await previewTarget('Next match'),'RC26 rotated CJK selection')
   assert.equal(await logFindSelection(),'中文🙂');await nativeLogCopy('中文🙂')
   evidence.rc26LogFind.rotationClears=true

   await previewTrustedClick(await previewTarget('Hide text preview'),'RC21 collapse rotated preview')
   await click(logButton(a));await wait('RC21 rotated log panel closed',()=>cdp.eval(`!((${logPanel(a)}))`))
   await n(1,1);await awaitAddress('A');await wait('RC21 exact A close target',actualTarget)
   await command('Close focused pane');await wait('RC20 A closed',async()=>(await status()).sessions[a].closed);await exact(a,withAlias)
   await n(0,1);assert.equal((await status()).sessions[b].closed,false)
   evidence.rc21LogPreview.rotatedLength=rotatedText.length;evidence.checks.rc21ActualPreviewCurrentRotationUnicode=true

   const first=await readFile(join(recordingDir,firstRaw.name))
   assert.ok(first.equals(Buffer.concat([beforeRaw,Buffer.alloc(padding,0x50),utf8.subarray(0,1)])))
   const secondName=match[1]+'-0002.raw'
   await wait('RC20 second raw exact remainder',async()=>{try{return (await readFile(join(recordingDir,secondName))).equals(utf8.subarray(1))}catch(e){if(e.code==='ENOENT')return false;throw e}})
   const text1=await readFile(join(recordingDir,firstRaw.name.replace(/\.raw$/,'.log')),'utf8')
   const text2=await readFile(join(recordingDir,secondName.replace(/\.raw$/,'.log')),'utf8')
   assert.ok(!text1.includes('\ufffd')&&!text2.includes('\ufffd')&&text2.includes(utf8.toString('utf8')),'RC20 UTF-8 text corruption at RAW boundary')
   evidence.rc20UnicodeRotation={rawLengths:[cap,utf8.length-1],sha:[digest(first),digest(await readFile(join(recordingDir,secondName)))],padding,validText:true,exactPrefix:true}
   evidence.checks.rc20NativeUtf8RotationRawTextExact=true

   await select('B',b);await command('Close focused pane');await wait('RC20 B closed',async()=>(await status()).sessions[b].closed);await exact(b,beforeB)
   assert.deepEqual((await connections()).sort(),[...prior,a,b].sort())
   await wait('RC20 fresh peers all closed',async()=>Object.values((await status()).sessions).every(x=>x.closed))
  }

  // RC23 data-only QuickBar portability: run after all earlier peer and
  // preview/Mark assertions; fresh disposable loopback peers only.
  {
   const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async k=>[k,await tx(k)])))
   await click(launch('A'),2);const a=await wait('RC23 fresh A',async()=>{const x=(await connections()).filter(k=>!prior.includes(k));return x.length===1&&x[0].startsWith('A')?x[0]:null});await ready(a)
   await click(launch('B'),2);const b=await wait('RC23 fresh B',async()=>{const x=(await connections()).filter(k=>!prior.includes(k)&&k!==a);return x.length===1&&x[0].startsWith('B')?x[0]:null});await ready(b)
   await select('A',a)
   const beforeA=await tx(a),beforeB=await tx(b),beforeConfig=await readFile(configFile)
   const endpoint='127.0.0.1:'+(await status()).ports.A,marker='QUICKBAR_SMOKE_ESCAPE_'+nonce
   const importedName='Imported fixture '+nonce,importedTitle='Imported control'
   const originalButton=q('button.quickbar-command[aria-label="Escape fixture: Control"]')
   const groupSelector=q('select.quickbar-group-filter')
   const importedButton=q('button.quickbar-command[aria-label="'+importedName+': '+importedTitle+'"]')
   const modal='ngb-modal-window'
   const button=label=>text(modal+' button',label)
   const group=title=>`[...document.querySelectorAll(${js(modal+' .card')})].find(e=>e.querySelector('input[type="text"]')?.value===${js(title)})`
   const exportButton=`[...(${group('Escape fixture')})?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Export group')`
   const textarea=label=>`[...document.querySelectorAll(${js(modal+' label')})].find(e=>e.querySelector('span')?.textContent.trim()===${js(label)})?.querySelector('textarea')`
   const exportBox=textarea('Exported group JSON (copy manually)'),importBox=textarea('QuickBar group JSON')
   const clipboardRead=async()=>{
    const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
    return Buffer.from(stdout.trim(),'base64').toString('utf8').replace(/\r\n/g,'\n')
   }
   async function modalClick(expr,label){
    await wait('RC23 modal control scrolled '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return !!e.getClientRects().length})()`))
    // The scroll can settle before the standard actual owned pointer check.
    await delay(150);await dockTrustedClick(expr,'RC23 '+label)
   }
   async function openEditor(){
    await command('Edit QuickBar')
    await wait('actual QuickBar edit modal',()=>cdp.eval(`!!(${text(modal+' .modal-title','Edit QuickBar')})`))
   }
   async function fillImport(value){
    await modalClick(importBox,'focus import text')
    await key('a','KeyA',65,2)
    await cdp.call('Input.insertText',{text:value})
    await wait('exact imported draft textbox',()=>cdp.eval(`(${importBox})?.value===${js(value)}`))
    await key('Home','Home',36);await key('End','End',35)
   }
   async function addImport(value){
    await fillImport(value);await modalClick(button('Add to draft'),'add group to draft')
   }
   const noTransfer=async()=>{assert.deepEqual(await connections(),[...prior,a,b].sort());await exact(a,beforeA);await exact(b,beforeB)}
   await openEditor()
   const clipboardSentinel='WD_QB_CLIPBOARD_SENTINEL_'+nonce
   await clipboard(clipboardSentinel)
   await modalClick(exportButton,'Export one selected group')
   const exported=await wait('read-only versioned export JSON',()=>cdp.eval(`(()=>{const e=${exportBox};return e?.readOnly&&e.value?e.value:null})()`))
   assert.equal(await clipboardRead(),clipboardSentinel,'Export unexpectedly overwrote clipboard')
   const parsed=JSON.parse(exported)
   assert.deepEqual(Object.keys(parsed).sort(),['group','kind','version'])
   assert.equal(parsed.kind,'winddeck.quickbar.group');assert.equal(parsed.version,1)
   assert.deepEqual(parsed.group,{title:'Escape fixture',commands:[{title:'Control',text:marker+'\\x03',appendCR:false,escaped:true},{title:'Literal',text:marker+'\\x03',appendCR:false}]})
   await modalClick(exportBox,'focus read-only export')
   await key('a','KeyA',65,2);await key('c','KeyC',67,2)
   assert.equal(await clipboardRead(),exported.replace(/\r\n/g,'\n'),'manual copy differs from exported JSON')
   await noTransfer();assert.ok((await readFile(configFile)).equals(beforeConfig))
   await modalClick(button('Hide export'),'hide export')
   await modalClick(button('Import group'),'open import')
   await addImport(exported)
   await wait('duplicate name rejected visibly',()=>cdp.eval(`document.querySelector(${js(modal+' .text-danger')})?.textContent.includes('already exists')`))
   assert.equal(await cdp.eval(`document.querySelectorAll(${js(modal+' .card')}).length`),2)
   await addImport('{"kind":"winddeck.quickbar.group","version":2,"group":{"title":"Bad","commands":[]}}')
   await wait('invalid version rejected visibly',()=>cdp.eval(`document.querySelector(${js(modal+' .text-danger')})?.textContent.includes('Invalid QuickBar group JSON')`))
   assert.equal(await cdp.eval(`document.querySelectorAll(${js(modal+' .card')}).length`),2)
   const valid={kind:parsed.kind,version:parsed.version,group:{title:importedName,commands:[{...parsed.group.commands[0],title:importedTitle}]}}
   const encoded=JSON.stringify(valid)
   await addImport(encoded)
   await wait('new group exists only in editor draft',()=>cdp.eval(`!!(${group(importedName)})&&!(${importedButton})`))
   await noTransfer();assert.ok((await readFile(configFile)).equals(beforeConfig))
   await modalClick(button('Cancel'),'cancel imported draft')
   await wait('editor closed without save',()=>cdp.eval(`!document.querySelector(${js(modal)})`))
   await noTransfer();assert.ok((await readFile(configFile)).equals(beforeConfig));assert.equal(await cdp.eval(`!!(${importedButton})`),false)
   evidence.checks.rc23QuickBarDataOnlyExportDuplicateInvalidCancelNoWriteOrTX=true
   await openEditor();await modalClick(button('Import group'),'reopen import')
   await addImport(encoded)
   await wait('new group exists in second draft',()=>cdp.eval(`!!(${group(importedName)})`))
   await modalClick(button('Save'),'explicit Save new imported group')
   await wait('saved group appears with original group retained',()=>cdp.eval(`!!(${importedButton})&&!!(${originalButton})&&!document.querySelector(${js(modal)})`))
   await wait('persistent group config committed',async()=>{const v=await readFile(configFile);return !v.equals(beforeConfig)&&v.toString().includes(importedName)&&v.toString().includes(importedTitle)})
   const savedConfig=await readFile(configFile)
   await noTransfer()
   const native=async action=>{
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc20-quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Marker',marker,'-Endpoint',endpoint,'-Mode','Escaped','-Action',action],{windowsHide:true,timeout:25000})
    const x=JSON.parse(stdout.trim());assert.ok(x.pass&&x.defaultCancel&&x.matchingCommandText&&x.matchingEndpoint);return x
   }
   await select('A',a);await wait('RC23 exact imported command target',()=>cdp.eval(`document.querySelector('.quickbar-target')?.innerText.includes(${js(endpoint)})`))
   await modalClick(groupSelector,'select imported group filter');await key('End','End',35);await key('Enter','Enter',13)
   await wait('isolated imported group visible',()=>cdp.eval(`(${groupSelector})?.value===${js(importedName)}&&!!(${importedButton})&&!(${originalButton})`))
   await noTransfer()
   await modalClick(importedButton,'imported command native Cancel')
   const cancelled=await native('Cancel');await noTransfer()
   await select('A',a);await modalClick(importedButton,'imported command native Send')
   const approved=await native('Send'),afterA=Buffer.concat([beforeA,Buffer.from(marker),Buffer.of(3)])
   await exact(a,afterA);await exact(b,beforeB)
   await modalClick(groupSelector,'restore All groups');await key('Home','Home',36);await key('Enter','Enter',13)
   await wait('all groups visible after explicit send',()=>cdp.eval(`(${groupSelector})?.value===''&&!!(${importedButton})&&!!(${originalButton})`))
   await exact(a,afterA);await exact(b,beforeB)
   assert.ok((await readFile(configFile)).equals(savedConfig),'sending imported command modified configuration')
   for(const k of prior)await exact(k,priorTx[k])
   await shot('rc23-quickbar-imported-group.png')
   evidence.rc23QuickBarTransfer={kind:parsed.kind,version:parsed.version,importedName,importedTitle,exportReadonly:true,clipboardUnchangedUntilManualCopy:true,duplicateAndInvalidRejected:true,cancelConfigUnchanged:true,explicitSave:true,cancelled,approved,exactByteTail:afterA.subarray(-1).toString('hex'),otherPeerBytes:beforeB.length,configSha256:createHash('sha256').update(savedConfig).digest('hex')}
   evidence.checks.rc23QuickBarImportedCommandNativeCancelAndExactSelectedTX=true
   await command('Close focused pane');await wait('RC23 A closed',async()=>(await status()).sessions[a].closed);await n(0,1);await exact(a,afterA)
   await select('B',b);await command('Close focused pane');await wait('RC23 B closed',async()=>(await status()).sessions[b].closed);await n(0,0);await exact(b,beforeB)
   assert.deepEqual(await connections(),[...prior,a,b].sort())
   await wait('RC23 all synthetic peers closed',async()=>Object.values((await status()).sessions).every(x=>x.closed))
   // Keep this saved fixture in the disposable portable config for the
   // existing full-process restart gate, not in any live/user configuration.
  }

  // RC24 RX records: dedicated paused synthetic peers preserve deterministic
  // raw evidence. All UI actions use actual packaged renderer controls.
  {
   const prior=await connections(),priorTX=Object.fromEntries(await Promise.all(prior.map(async k=>[k,await tx(k)])))
   const openPeer=async group=>{const old=await connections();await click(launch(group),2);const s=await wait('RX records fresh '+group,async()=>{const d=(await connections()).filter(k=>!old.includes(k));return d.length===1&&d[0].startsWith(group)?d[0]:null});await ready(s);return s}
   const a=await openPeer('A'),b=await openPeer('B'),baseA=await tx(a),baseB=await tx(b),configBefore=await readFile(configFile)
   const anchored=s=>`window.__wdRxPanes[${js(s)}]`
   // SSH peer readiness proves bytes were sent, not that the asynchronous
   // xterm renderer has mounted its first visible marker. Keep the original
   // exact marker/DOM identity predicate, and wait only for that same node.
   const inspectRxAnchors=()=>cdp.eval(`(()=>[...document.querySelectorAll('ssh-tab')].map(e=>({marker:e.querySelector('.xterm-rows')?.textContent.match(/WD_RX_([AB][0-9]+)_/)?.[1]??null,mounted:e.isConnected,visible:!!(${visible})(e),active:!!e.closest('tab-body.active'),focused:e.contains(document.activeElement)})))()`)
   const anchorRxPeer=async s=>{
    const witness={peer:s,before:await inspectRxAnchors()};evidence.rc24RxAnchors??=[];evidence.rc24RxAnchors.push(witness)
    try{
     await wait('exact mounted rendered RX anchor '+s,()=>cdp.eval(`(()=>{const p=${pane(s)};if(!p||!p.isConnected)return false;window.__wdRxPanes[${js(s)}]=p;return true})()`))
     assert.equal(await cdp.eval(`!!(${anchored(s)})?.isConnected&&(${anchored(s)})===${pane(s)}`),true,'exact RX anchor changed '+s)
    }finally{witness.after=await inspectRxAnchors()}
   }
   await cdp.eval('window.__wdRxPanes={}')
   await anchorRxPeer(b)
   await select('A',a)
   await anchorRxPeer(a)
   assert.equal(await cdp.eval(`(${anchored(a)})!==(${anchored(b)})`),true,'RX anchors must identify distinct peer panes')
   const actualSelect=async(group,s)=>{await select(group);const anchor=anchored(s);await wait('RX view exact selected pane '+s,()=>cdp.eval(`!!(${anchor})?.isConnected&&(${visible})(${anchor})&&document.querySelector('tab-body.active')?.contains(${anchor})`))}
   const pausePeer=async s=>{await writeFile(control,'PAUSE_UTF8_'+s);await wait('RX view peer paused '+s,async()=>(await status()).sessions[s].searchPaused);return rx(s)}
   const pausedA=await pausePeer(a),pausedB=await pausePeer(b)
   const rawA=await focusRaw(a,pausedA),rawB=await focusRaw(b,pausedB)
   const prefixes={[a]:rawA.b,[b]:rawB.b},names={[a]:rawA.name,[b]:rawB.name},suffix={[a]:[],[b]:[]}
   const expectedPayload=(s,stage)=>Buffer.from(stage==='bulk'?Array.from({length:1100},(_,i)=>'WD_REC_'+s+'_bulk_'+String(i).padStart(4,'0')+'\r\n').join(''):'WD_REC_'+s+'_'+stage+'_中文🙂\r\n')
   const feed=async(s,stage)=>{
    const startedAt=Date.now()
    await writeFile(control,'RXVIEW_'+s+'_'+stage)
    await wait('RX view peer payload completed '+s+'/'+stage,async()=>(await status()).sessions[s].events.includes('rxview-'+stage+'-sent'),30000)
    suffix[s].push(expectedPayload(s,stage))
    await wait('exact raw recorder after RX viewer '+s+'/'+stage,async()=>(await readFile(join(recordingDir,names[s]))).equals(Buffer.concat([prefixes[s],...suffix[s]])),20000)
    return startedAt
   }
   const root=s=>inner(anchored(s),'rx-record-view')
   const box=s=>inner(root(s),'textarea[aria-label="Read-only timestamped RX records"]')
   const button=(s,label)=>`[...((${root(s)})?.querySelectorAll('button')??[])].find(e=>e.textContent.trim()===${js(label)})`
   const opener=s=>`[...((${anchored(s)})?.querySelectorAll('button')??[])].find(e=>e.textContent.trim()==='RX time')`
   const readable=async s=>cdp.eval(`(()=>{const e=${box(s)},r=${root(s)};return e?.readOnly&&r?{value:e.value,status:r.querySelector('[role=status]')?.textContent.trim()}:null})()`)
   async function pointer(expr,label){
    const hit=await wait('RX records actual pointer '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return r.width&&r.height&&e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`))
    await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mouseMoved',button:'none',buttons:0})
    const same=await cdp.eval(`(()=>{const e=${expr};if(!e)return false;const r=e.getBoundingClientRect();return Math.abs(r.x+r.width/2-${hit.x})<1&&Math.abs(r.y+r.height/2-${hit.y})<1&&e.contains(document.elementFromPoint(${hit.x},${hit.y}))})()`)
    assert.ok(same,'RX records target moved before physical press '+label)
    assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e)return false;window.__wdRxPointer=null;e.addEventListener('mousedown',v=>window.__wdRxPointer={trusted:v.isTrusted,within:e.contains(v.target)},{capture:true,once:true});return true})()`),true)
    await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mousePressed',button:'left',buttons:1,clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...hit,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
    assert.deepEqual(await wait('trusted RX view mousedown '+label,()=>cdp.eval('window.__wdRxPointer')),{trusted:true,within:true})
   }
   const noTX=async(aExpected=baseA)=>{assert.deepEqual(await connections(),[...prior,a,b].sort());await exact(a,aExpected);await exact(b,baseB);for(const s of prior)await exact(s,priorTX[s])}
   const clockLine=/^\[(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3} [+-]\d{2}:\d{2})\] /
   const verifyStamp=(line,start)=>{const m=line.match(clockLine);assert.ok(m,'no bounded local offset timestamp: '+line);const t=Date.parse(m[1].replace(' ','T').replace(' ',''));assert.ok(Number.isFinite(t)&&t>=start-2000&&t<=Date.now()+2000)}
   const show=async s=>{await pointer(opener(s),'open '+s);const state=await wait('RX records mounted '+s,()=>readable(s));assert.equal(state.value,'','pre-open bytes replayed');assert.match(state.status,/^0 retained records/)}
   const refresh=async s=>{await pointer(button(s,'Refresh view'),'refresh '+s);return readable(s)}
   await actualSelect('A',a);await show(a)
   // The transport delivers the first byte of a Chinese scalar separately.
   // Timestamp belongs to the LF completing the original received record.
   const splitA=await feed(a,'split')
   let v=await wait('RX exact CJK A record',async()=>{const z=await readable(a);return z?.value.includes('WD_REC_'+a+'_split_中文🙂')?z:null})
   assert.equal(v.value.split('\n').length,1);verifyStamp(v.value,splitA);assert.ok(!v.value.includes('\ufffd')&&!v.value.includes('WD_RX_')&&!v.value.includes('WD_REC_'+b))
   // RC32 timestamp presentation cycles without changing underlying RX.
   const formatButton=s=>inner(root(s),'button[aria-label="Cycle RX timestamp format"]')
   const rc32Snapshot=v.value
   const recordText='WD_REC_'+a+'_split_中文🙂'
   // Capture starts after transport RX has already begun. Keep the explicit
   // capture-boundary annotation in every mode; only the clock prefix changes.
   const expectedRecord='[capture boundary] '+recordText
   assert.equal(rc32Snapshot.slice(rc32Snapshot.match(clockLine)[0].length),expectedRecord)
   const stampMode=()=>cdp.eval(`(${formatButton(a)})?.textContent.trim()`)
   assert.equal(await stampMode(),'Time: local')
   await pointer(formatButton(a),'RC32 UTC stamp')
   const utc=await wait('actual UTC mode',async()=>{const z=await readable(a);return z&&/^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] /.test(z.value)?z:null})
   assert.equal(Date.parse(utc.value.slice(1,utc.value.indexOf(']'))),Date.parse(rc32Snapshot.match(clockLine)[1].replace(' ','T').replace(' ','')));assert.equal(utc.value.slice(utc.value.indexOf(']')+2),expectedRecord);assert.equal(await stampMode(),'Time: utc')
   await pointer(formatButton(a),'RC32 elapsed stamp')
   const elapsed=await wait('actual elapsed mode',async()=>{const z=await readable(a);return z?.value.startsWith('[+0.000s] ')?z:null});assert.equal(elapsed.value,'[+0.000s] '+expectedRecord);assert.equal(await stampMode(),'Time: elapsed')
   await pointer(formatButton(a),'RC32 hidden stamp')
   await wait('actual hidden stamp mode',async()=>(await readable(a))?.value===expectedRecord);assert.equal(await stampMode(),'Time: hidden')
   await pointer(formatButton(a),'RC32 restore local stamp')
   await wait('actual local stamp exact restoration',async()=>(await readable(a))?.value===rc32Snapshot);assert.equal(await stampMode(),'Time: local');await noTX()

   await pointer(button(a,'Copy records'),'RC33 copy immutable displayed record')
   await wait('RC33 copy status',()=>cdp.eval(`(${inner(root(a),'[aria-label="RX copy status"]')})?.textContent.trim()==='Copied 1 displayed records'`))
   const {stdout:rc33Clip}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
   assert.equal(Buffer.from(rc33Clip.trim(),'base64').toString('utf8').replace(/\r\n/g,'\n'),v.value)
   await noTX()
   await pointer(box(a),'readonly clipboard A');await wait('RX actual textarea focus A',()=>cdp.eval(`document.activeElement===${box(a)}`))
   const localSentinel='WD_LOCAL_READER_'+nonce
   await cdp.call('Input.insertText',{text:localSentinel})
   await key('a','KeyA',65,2);await key('c','KeyC',67,2)
   const {stdout:clip}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
   assert.equal(Buffer.from(clip.trim(),'base64').toString('utf8').replace(/\r\n/g,'\n'),v.value)
   assert.equal((await readable(a)).value,v.value);assert.ok(!v.value.includes(localSentinel));await noTX()
   await actualSelect('B',b);await show(b);const splitB=await feed(b,'split')
   const bv=await wait('RX exact isolated CJK B record',async()=>{const z=await readable(b);return z?.value.includes('WD_REC_'+b+'_split_中文🙂')?z:null})
   verifyStamp(bv.value,splitB);assert.ok(!bv.value.includes('WD_REC_'+a));await actualSelect('A',a)
   assert.equal((await readable(a)).value,v.value,'switch replaced pane-local RX record')
   await pointer(button(a,'Pause capture'),'pause A')
   await wait('actual resumed button in paused A',()=>cdp.eval(`!!(${button(a,'Resume capture')})`))
   await feed(a,'paused')
   const paused=await refresh(a);assert.equal(paused.value,v.value);assert.match(paused.status,/[1-9]\d* paused bytes skipped/)
   await pointer(button(a,'Resume capture'),'resume A')
   await pointer(button(a,'Hold view'),'RC32 hold view A')
   await wait('RC32 resume live visible',()=>cdp.eval(`!!(${button(a,'Resume live view')})`))
   const bulkStart=await feed(a,'bulk')
   assert.equal((await readable(a)).value,v.value,'RC32 held view changed despite receiving exact raw bulk')
   await pointer(button(a,'Resume live view'),'RC32 resume live A')
   evidence.rc32RxPresentation={utcExactEpoch:true,elapsedZero:true,hiddenExactText:true,captureBoundaryPreserved:true,localExactRestored:true,heldThroughRawBulk:true,resumeLive:true,zeroTX:true}
   evidence.checks.rc32NativeRxTimestampPresentationAndHoldNoTX=true
   const bulk=await wait('actual bounded view contains latest bulk only',async()=>{const z=await readable(a);return z?.value.includes('WD_REC_'+a+'_bulk_1099')?z:null},30000)
   const lines=bulk.value.split('\n');assert.equal(lines.length,1024);assert.match(bulk.status,/^1024 retained records · [1-9]\d* older records evicted/)
   assert.ok(!bulk.value.includes('_bulk_0000')&&!bulk.value.includes('_paused_')&&!bulk.value.includes('WD_REC_'+b))
   lines.forEach((line,i)=>{verifyStamp(line,bulkStart);assert.ok(line.endsWith('WD_REC_'+a+'_bulk_'+String(i+76).padStart(4,'0')))})
   await actualSelect('B',b);assert.equal((await readable(b)).value,bv.value,'A bulk changed B records')
   await actualSelect('A',a);await noTX()
   // RC25 additive native Find gate: reuse the exact prior 1024-record
   // retained snapshot. All actions target actual packaged UI controls.
   const findPointer=async(expr,label)=>{assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e||!e.closest('rx-record-view'))return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return true})()`),true);await pointer(expr,label)}
   const findBox=s=>inner(root(s),'input[aria-label="Literal record query"]')
   const findResult=s=>inner(root(s),'[aria-label="Find result"]')
   const findCase=s=>inner(root(s),'.rx-record-find input[type="checkbox"]')
   const findStatus=async(s,expected)=>wait('actual RC25 find count '+s+' '+expected,()=>cdp.eval(`(${findResult(s)})?.textContent.trim()===${js(expected)}`))
   const setQuery=async(s,value)=>{await findPointer(findBox(s),'find literal '+s);await wait('RC25 exact find input focus '+s,()=>cdp.eval(`document.activeElement===${findBox(s)}`));await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:value});await wait('actual RC25 query text '+s,()=>cdp.eval(`(${findBox(s)})?.value===${js(value)}`))}
   const selectedRecord=async s=>cdp.eval(`(()=>{const e=${box(s)};return e===document.activeElement?{selected:e.value.slice(e.selectionStart,e.selectionEnd),start:e.selectionStart,end:e.selectionEnd,scrollTop:e.scrollTop}:null})()`)
   const stableWire=await tx(a)
   await findPointer(button(a,'Find records'),'open Find A');await wait('RC25 input automatically focused',()=>cdp.eval(`document.activeElement===${findBox(a)}`))
   const findLiteral='WD_REC_'+a+'_bulk_'
   await setQuery(a,findLiteral.toLowerCase());await findStatus(a,'0 / 1024 matching records')
   await findPointer(findCase(a),'Match case A');await findStatus(a,'0 / 0 matching records')
   assert.equal(await cdp.eval(`(()=>{const e=${findCase(a)};if(!e||e!==document.activeElement||!e.checked)return false;window.__wdFindCaseKeys=[];window.__wdFindCaseChanges=0;e.addEventListener('change',()=>window.__wdFindCaseChanges++);for(const type of ['keydown','keyup'])e.addEventListener(type,v=>{if([' ','Escape'].includes(v.key))window.__wdFindCaseKeys.push({type,key:v.key,trusted:v.isTrusted,repeat:v.repeat,exact:v.target===e})},{capture:true});return true})()`),true)
   const caseDown=(k,num,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code:k===' '?'Space':k,windowsVirtualKeyCode:num,autoRepeat:repeat})
   const caseUp=(k,num)=>cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k===' '?'Space':k,windowsVirtualKeyCode:num})
   await caseDown(' ',32);await caseDown(' ',32,true);assert.equal(await cdp.eval(`(${findCase(a)})?.checked&&window.__wdFindCaseChanges===0`),true)
   await caseUp(' ',32);await findStatus(a,'0 / 1024 matching records');assert.equal(await cdp.eval('window.__wdFindCaseChanges'),1)
   await caseDown(' ',32);await caseDown('Escape',27);await caseUp('Escape',27);await caseDown(' ',32,true);await caseUp(' ',32)
   await findStatus(a,'0 / 1024 matching records');assert.equal(await cdp.eval('window.__wdFindCaseChanges'),1)
   await key(' ','Space',32);await findStatus(a,'0 / 0 matching records');assert.equal(await cdp.eval('window.__wdFindCaseChanges'),2)
   const caseKeys=await cdp.eval('window.__wdFindCaseKeys');assert.equal(caseKeys.length,10);assert.ok(caseKeys.every(x=>x.trusted&&x.exact));assert.equal(caseKeys.filter(x=>x.repeat).length,2)
   await findPointer(findCase(a),'remove Match case A by pointer');await findStatus(a,'0 / 1024 matching records');assert.equal(await cdp.eval('window.__wdFindCaseChanges'),3)
   await findPointer(findBox(a),'held query A')
   assert.equal(await cdp.eval(`(()=>{const e=${findBox(a)};if(!e||e!==document.activeElement)return false;window.__wdFindKeys=[];for(const type of ['keydown','keyup'])e.addEventListener(type,v=>{if(['Enter','Escape'].includes(v.key))window.__wdFindKeys.push({type,key:v.key,trusted:v.isTrusted,repeat:v.repeat,exact:v.target===e})},{capture:true});return true})()`),true)
   await caseDown('Enter',13);await caseDown('Escape',27);await caseUp('Escape',27);await caseDown('Enter',13,true);await caseUp('Enter',13)
   await findStatus(a,'0 / 1024 matching records')
   const heldFind=await cdp.eval('window.__wdFindKeys')
   assert.deepEqual(heldFind.map(x=>[x.type,x.key,x.repeat]),[['keydown','Enter',false],['keydown','Escape',false],['keyup','Escape',false],['keydown','Enter',true],['keyup','Enter',false]])
   assert.ok(heldFind.every(x=>x.trusted&&x.exact))
   await key('Enter','Enter',13);await findStatus(a,'1 / 1024 matching records')
   const firstMatch=await wait('actual first full record in read-only selection',()=>selectedRecord(a));assert.equal(firstMatch.selected,lines[0]);assert.ok(firstMatch.end>firstMatch.start)
   await findPointer(button(a,'Previous record'),'previous wraps to last');await findStatus(a,'1024 / 1024 matching records')
   const lastMatch=await wait('actual last full record selected',()=>selectedRecord(a));assert.equal(lastMatch.selected,lines[1023]);assert.ok(lastMatch.scrollTop>0)
   await key('c','KeyC',67,2)
   const {stdout:findClip}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
   assert.equal(Buffer.from(findClip.trim(),'base64').toString('utf8'),lastMatch.selected)
   await findPointer(button(a,'Next record'),'next wraps to first');await findStatus(a,'1 / 1024 matching records');assert.equal((await selectedRecord(a)).selected,firstMatch.selected)
   // B's independently opened Find never inherits A's query or record list.
   await actualSelect('B',b);await findPointer(button(b,'Find records'),'open isolated Find B');assert.equal(await cdp.eval(`(${findBox(b)})?.value`),'')
   await setQuery(b,'中文🙂');await findStatus(b,'0 / 1 matching records')
   await findPointer(button(b,'Next record'),'B exact CJK record');assert.equal((await selectedRecord(b)).selected,bv.value)
   await findPointer(button(b,'Close find'),'close B Find only')
   await actualSelect('A',a);assert.equal(await cdp.eval(`(${findBox(a)})?.value`),findLiteral.toLowerCase());await findStatus(a,'1 / 1024 matching records')
   await feed(a,'find');await delay(700);assert.equal((await readable(a)).value,bulk.value);await findStatus(a,'1 / 1024 matching records')
   await findPointer(button(a,'Refresh view'),'explicit refresh A find');await findStatus(a,'0 / 1023 matching records')
   const latestFind=await wait('explicit Find refresh has fresh CJK record',async()=>{const z=await readable(a);return z?.value.includes('WD_REC_'+a+'_find_中文🙂')?z:null})
   assert.equal(latestFind.value.split('\n').length,1024);assert.ok(!latestFind.value.includes('WD_REC_'+a+'_bulk_0076'))
   await setQuery(a,'中文🙂');await findStatus(a,'0 / 1 matching records')
   await findPointer(button(a,'Next record'),'select fresh CJK record');assert.equal((await selectedRecord(a)).selected,latestFind.value.split('\n').at(-1))
   await setQuery(a,'not-present-[.*]');await findStatus(a,'0 / 0 matching records');assert.equal(await cdp.eval(`!!(${button(a,'Next record')})?.disabled`),true)
   await findPointer(button(a,'Close find'),'close A Find only');assert.equal(await cdp.eval(`!(${findBox(a)})`),true);assert.equal((await readable(a)).value,latestFind.value)
   await exact(a,stableWire);await noTX();await shot('rc25-rx-find-bounded-refresh.png')
   // P0 negative control: a held printable query key must not become
   // terminal input following a trusted Escape closure.
   await findPointer(button(a,'Find records'),'reopen Find for held printable')
   await wait('actual query focused before printable hold',()=>cdp.eval(`document.activeElement===${findBox(a)}`))
   assert.equal(await cdp.eval(`(()=>{const input=${findBox(a)},terminal=${inner(anchored(a),'.xterm-helper-textarea')};if(input!==document.activeElement||!terminal)return false;window.__wdFindPrintable=[];const capture=v=>{if(v.code==='KeyA')window.__wdFindPrintable.push({type:v.type,trusted:v.isTrusted,repeat:v.repeat,code:v.code,target:v.target===input?'query':v.target===terminal?'terminal':'other'})};window.__wdFindPrintableCleanup=()=>{document.removeEventListener('keydown',capture,true);document.removeEventListener('keyup',capture,true)};document.addEventListener('keydown',capture,true);document.addEventListener('keyup',capture,true);return true})()`),true)
   const heldPrintable={type:'keyDown',key:'a',code:'KeyA',text:'a',windowsVirtualKeyCode:65,autoRepeat:false}
   await cdp.call('Input.dispatchKeyEvent',heldPrintable);await key('Escape','Escape',27)
   await wait('held printable closure restores actual terminal',()=>cdp.eval(`!(${root(a)})&&document.activeElement===${inner(anchored(a),'.xterm-helper-textarea')}`))
   await cdp.call('Input.dispatchKeyEvent',{...heldPrintable,autoRepeat:true});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65})
   const printableKeys=await cdp.eval('window.__wdFindPrintableCleanup();window.__wdFindPrintable')
   assert.deepEqual(printableKeys.map(x=>[x.type,x.target,x.repeat]),[['keydown','query',false],['keydown','terminal',true],['keyup','terminal',false]])
   assert.ok(printableKeys.every(x=>x.trusted&&x.code==='KeyA'));await noTX()
   // Preserve the older close/release gate on a newly opened blank reader.
   await show(a)
   evidence.rc25RXFind={actualInput:true,exactRecordClipboard:true,wrapAndReveal:true,frozenRefresh:true,caseAndUnicodeLiteral:true,isolatedPane:true,heldKeys:heldFind,caseKeyboardReleaseOnly:true,caseKeys,heldPrintableZeroTX:true,printableKeys,boundedMatchingRecords:1024,beforeRefreshMatches:1024,afterRefreshMatches:1023,exactRawCheckedByPriorGate:true,zeroTX:true}
   evidence.checks.rc25NativeRxRecordFindExactSnapshotAndLocalNavigation=true


   assert.equal(await cdp.eval(`(${button(a,'Copy records')})?.disabled`),true,'empty snapshot copy must be disabled')
   await pointer(formatButton(a),'RC33 prefer UTC on pane A')
   await wait('RC33 actual UTC button selected',()=>cdp.eval(`(${formatButton(a)})?.textContent.trim()==='Time: utc'`))
   const close=button(a,'Close RX records');await pointer(box(a),'focus readonly A before cross-key')
   // Real held Enter on readonly entry, then Escape, then repeat Enter after
   // pointer attempts closing. Neither old release nor repeat may reach SSH.
   const down=async(k,code,num,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:num,autoRepeat:repeat})
   const up=async(k,code,num)=>cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num})
   await down('Enter','Enter',13);await down('Escape','Escape',27);await up('Escape','Escape',27)
   assert.ok(await readable(a));await pointer(close,'held Enter must block Close button');assert.ok(await readable(a))
   await down('Enter','Enter',13,true);await up('Enter','Enter',13);assert.ok(await readable(a));await noTX()
   await key('Escape','Escape',27);await wait('actual fresh Escape closes RX view only A',()=>cdp.eval(`!(${root(a)})`))
   await wait('same pane actual terminal focused after close',()=>cdp.eval(`document.activeElement===${inner(anchored(a),'.xterm-helper-textarea')}`));await keyLetter('q')
   const positive=Buffer.concat([baseA,Buffer.from('q')]);await noTX(positive)
   await show(a);const freshTime=await feed(a,'fresh')
   const freshUtc=await wait('only fresh received CJK A after clear/reopen, retained UTC preference',async()=>{const z=await readable(a);return z?.value.includes('WD_REC_'+a+'_fresh_中文🙂')&&/^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z\] /.test(z.value)?z:null})
   assert.equal(freshUtc.value.split('\n').length,1);assert.ok(!freshUtc.value.includes('_bulk_')&&!freshUtc.value.includes('_split_'))
   await pointer(formatButton(a),'RC33 cycle UTC to elapsed');await pointer(formatButton(a),'RC33 cycle elapsed to hidden');await pointer(formatButton(a),'RC33 restore local')
   const fresh=await wait('RC33 exact fresh local record',async()=>{const z=await readable(a);return z&&clockLine.test(z.value)?z:null})
   verifyStamp(fresh.value,freshTime);assert.equal(fresh.value.split('\n').length,1);assert.ok(!fresh.value.includes('_bulk_')&&!fresh.value.includes('_split_'))
   await shot('rc24-rx-records-exact-local-clock.png')
   await pointer(button(a,'Close RX records'),'final close A')
   await command('Close focused pane');await wait('RX A peer closed',async()=>(await status()).sessions[a].closed);await n(0,1);await exact(a,positive)
   await actualSelect('B',b);assert.equal(await cdp.eval(`(${formatButton(b)})?.textContent.trim()`),'Time: local')
   evidence.rc33RxCopyAndPreference={clipboardExact:true,zeroTX:true,emptyCopyDisabled:true,retainedPaneMode:true,noPriorRecordCarryover:true,otherPaneLocal:true}
   evidence.checks.rc33NativeRxCopyAndPerPanePreferenceNoTX=true
   await pointer(button(b,'Close RX records'),'close isolated B')
   await command('Close focused pane');await wait('RX B peer closed',async()=>(await status()).sessions[b].closed);await n(0,0);await exact(b,baseB)
   for(const s of [a,b])assert.ok((await readFile(join(recordingDir,names[s]))).equals(Buffer.concat([prefixes[s],...suffix[s]])),'RAW changed after viewer close '+s)
   for(const s of prior)await exact(s,priorTX[s])
   assert.ok((await readFile(configFile)).equals(configBefore),'view wrote configuration')
   evidence.rc24RXRecords={actualClipboard:true,readonly:true,localOffsetTimestamp:true,splitCJK:true,preopenExcluded:true,paneIsolated:true,retained:lines.length,evicted:true,pausedSkipped:true,heldCrossKey:true,freshEscape:true,clearReopen:true,rawExact:true,unintendedTX:false,positiveHex:'71'}
   evidence.checks.rc24NativeRxRecordsTimestampIsolationBoundedNoTX=true
  }


  evidence.rc34Search=await verifyRC34Search(cdp,{wait,click,key,command,status,control,connections,tx,exact,pane,focusS,launch,ready,dockTrustedClick,shot})
  evidence.checks.rc34NativeSearchAndMarkCapsInvalidRegexRecoveryNoTX=true

  // RC24 fresh native Ctrl+C and opt-in QuickBar keyboard gate. Every peer
  // is this disposable SSH fixture, all older byte witnesses remain intact.
  {
   const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async k=>[k,await tx(k)])))
   const newPeer=async(label,action)=>{const old=await connections();await action();const id=await wait('RC24 fresh '+label,async()=>{const xs=(await connections()).filter(k=>!old.includes(k));return xs.length===1&&xs[0].startsWith(label)?xs[0]:null});await ready(id);return id}
   const a=await newPeer('A',()=>click(launch('A'),2))
   const sibling=await newPeer('A',()=>click(q('.workspace-toolbar button[aria-label="Split to the right"]')))
   const b=await newPeer('B',()=>click(launch('B'),2))
   async function focusPeer(id){
    for(let i=0;i<4&&(await focused())!==id;i++){await click(badge(id===b?'B':'A'));await delay(250)}
    await focusS(id)
   }
   const live=[a,sibling,b],expected=Object.fromEntries(await Promise.all(live.map(async k=>[k,await tx(k)])))
   const witness=async()=>{for(const k of live){assert.equal((await status()).sessions[k].closed,false);await exact(k,expected[k])}for(const k of prior)await exact(k,priorTx[k]);assert.deepEqual(await connections(),[...prior,...live].sort())}
   const add=(keys,bytes)=>{for(const k of keys)expected[k]=Buffer.concat([expected[k],Buffer.from(bytes)])}
   const dispatch=(type,k,code,num,modifiers=0,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:num,modifiers,autoRepeat:repeat})
   const heldCopy=async()=>{await dispatch('rawKeyDown','c','KeyC',67,2);await delay(200);await dispatch('rawKeyDown','c','KeyC',67,2,true);await delay(150);await dispatch('keyUp','c','KeyC',67,2)}
   const clipboardRead=async(timeout=10000)=>{const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"Add-Type -AssemblyName System.Windows.Forms;[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout});return Buffer.from(stdout.trim(),'base64').toString('utf8')}
   const selection=()=>cdp.eval(`!!(${pane(a)})?.querySelector('.xterm-selection div')`)
   await focusPeer(a);await focusTextarea(a)
   await wait('RC24 actual visible RX rows',async()=>await rx(a)>=30)
   // Scope the existing synthetic pause mechanism to this fresh peer. It
   // never pauses TX or the other peer streams.
   await writeFile(control,'PAUSE_UTF8_'+a)
   await wait('RC24 synthetic marker stream paused',async()=>(await status()).sessions[a].searchPaused)
   const at=await rx(a)
   const geometry=(wanted=null)=>cdp.eval(`(()=>{const p=${pane(a)},screen=p?.querySelector('.xterm-screen'),vp=p?.querySelector('.xterm-viewport');if(!p||!screen||!vp)return null
    const sr=screen.getBoundingClientRect(),vr=vp.getBoundingClientRect(),pr=p.getBoundingClientRect(),top=Math.max(sr.top,vr.top,pr.top),bottom=Math.min(sr.bottom,vr.bottom,pr.bottom),left=Math.max(sr.left,vr.left,pr.left),right=Math.min(sr.right,vr.right,pr.right),good=[]
    for(const row of screen.querySelectorAll('.xterm-rows>div')){const m=row.textContent.match(new RegExp('WD_RX_'+${js(a)}+'_[0-9]{5}'));if(!m||(${js(wanted)}!==null&&m[0]!==${js(wanted)}))continue
     const w=document.createTreeWalker(row,NodeFilter.SHOW_TEXT),nodes=[];let total=0,n;while(n=w.nextNode()){nodes.push({n,from:total,to:total+n.length});total+=n.length}
     const u=nodes.find(x=>x.from<=m.index&&x.to>m.index),v=nodes.find(x=>x.from<m.index+m[0].length&&x.to>=m.index+m[0].length);if(!u||!v)continue
     const range=document.createRange();range.setStart(u.n,m.index-u.from);range.setEnd(v.n,m.index+m[0].length-v.from);const r=range.getBoundingClientRect(),rr=row.getBoundingClientRect(),x1=r.left+1,x2=r.right+1,y=r.top+r.height/2
     if(r.width<=5||r.height<=2||rr.top<top+rr.height||rr.bottom>bottom-rr.height||x1<left||x2>right-2||!screen.contains(document.elementFromPoint(x1,y))||!screen.contains(document.elementFromPoint(x2,y)))continue
     const cell=r.width/m[0].length,tolerance=Math.min(cell/2,4)
     const overlays=[...p.querySelectorAll('.xterm-selection div')].map(e=>{const b=e.getBoundingClientRect();return {left:b.left,right:b.right,top:b.top,bottom:b.bottom}}).filter(b=>b.right>b.left&&b.bottom>b.top) // xterm can add an auxiliary zero-height rectangle
     const overlay=overlays.length===1&&overlays.find(b=>b.top<=y&&b.bottom>=y&&Math.abs(b.left-r.left)<tolerance&&Math.abs(b.right-r.right)<tolerance)
     const warning=document.querySelector('.broadcast-status-warning')
     good.push({token:m[0],x1,x2,y,rowLeft:r.left,rowRight:r.right,cell,overlay:overlay||null,exactSelection:!!overlay,focused:document.activeElement===p.querySelector('.xterm-helper-textarea'),broadcast:!!warning&&getComputedStyle(warning).display!=='none'})}
    good.sort((a,b)=>Math.abs(a.y-(top+bottom)/2)-Math.abs(b.y-(top+bottom)/2));return good[0]??null})()`)
   const rootMode=()=>cdp.eval(`(()=>{const e=document.querySelector('.broadcast-status-warning');return !!e&&getComputedStyle(e).display!=='none'})()`)
   // A root broadcast intentionally changes the app border/split layout.
   // The resulting asynchronous xterm fit can clear a previously selected
   // range. Never issue a copy/interrupt chord based on an obsolete overlay.
   // Reacquire only by a real pointer drag while broadcast is OFF; a left
   // click on a terminal itself cancels broadcast. No retries after Ctrl+C.
   const stopCopyObserver=()=>cdp.eval(`(()=>{const w=window.__wdRC24Copy;if(w){for(const t of w.types)document.removeEventListener(t,w.observe,true);delete window.__wdRC24Copy}return true})()`)
   const startCopyObserver=()=>cdp.eval(`(()=>{const e=(${pane(a)})?.querySelector('.xterm-helper-textarea');if(!e||document.activeElement!==e)return false;const w={rows:[],types:['keydown','keyup']};w.observe=ev=>{if(ev.code==='KeyC')w.rows.push({type:ev.type,trusted:ev.isTrusted,repeat:ev.repeat,ctrl:ev.ctrlKey,target:ev.target===e&&document.activeElement===e})};window.__wdRC24Copy=w;for(const t of w.types)document.addEventListener(t,w.observe,true);return true})()`)
   const rendererClipboard=async()=>{try{return {value:await cdp.eval("require('@electron/remote').clipboard.readText()")}}catch(error){return {error:String(error?.message??error)}}}
   const copyDiagnostic=evidence.rc24CtrlCCopyDiagnostic={peerBindings:live,selectionBefore:false,attempts:[],rows:[],peerTX:[],windowsReads:[],chordDispatched:false}
   const persistCopyDiagnostic=async()=>{if(evidenceDir)await writeFile(join(evidenceDir,'rc24-ctrlc-copy-diagnostic.json'),JSON.stringify(copyDiagnostic,null,2))}
   let selected,observed,releaseObserved
   try{
    for(let attempt=1;attempt<=3;attempt++){
     if(await rootMode()){await cancelBroadcastOn(a);await wait('RC24 broadcast cancelled before selection reacquisition',async()=>!(await rootMode()))}
     await focusPeer(a);await focusTextarea(a)
     const candidate=await wait('RC24 stable actual RX geometry before pointer selection',async()=>{const x=await geometry();if(!x)return null;await delay(200);const y=await geometry();return y&&JSON.stringify(x)===JSON.stringify(y)?y:null})
     const attemptEvidence={attempt,token:candidate.token,before:candidate}
     copyDiagnostic.attempts.push(attemptEvidence)
     await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'none',buttons:0,x:candidate.x1,y:candidate.y})
     await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:candidate.x1,y:candidate.y})
     for(let i=1;i<=10;i++){await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'left',buttons:1,x:candidate.x1+(candidate.x2-candidate.x1)*i/10,y:candidate.y});await delay(20)}
     await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:candidate.x2,y:candidate.y})
     try{attemptEvidence.selected=await wait('RC24 actual exact selected cells overlay',async()=>{const g=await geometry(candidate.token);return g?.exactSelection?g:null},2000)}catch(error){attemptEvidence.selectionError=String(error?.message??error);await persistCopyDiagnostic();continue}
     assert.equal(await rx(a),at)
     await clipboard('RC24_CLIPBOARD_SENTINEL_'+nonce) // exclude copy-on-select as proof
     await focusTextarea(a)
     await key('I','KeyI',73,11)
     await wait('RC24 actual root broadcast',rootMode)
     attemptEvidence.afterBroadcast=await geometry(candidate.token)
     attemptEvidence.rendererBefore=await rendererClipboard()
     // Finish every slow clipboard/peer observation before the final
     // current-overlay check. Pointer reacquisition never transmits.
     await witness();assert.equal(await rx(a),at)
     await stopCopyObserver()
     attemptEvidence.observerReady=await startCopyObserver()
     const first=await geometry(candidate.token)
     await delay(250)
     const final=await geometry(candidate.token)
     attemptEvidence.firstStable=first;attemptEvidence.finalStable=final
     const broadcast=await rootMode()
     attemptEvidence.broadcast=broadcast
     attemptEvidence.noTXBefore=true
     attemptEvidence.stable=!!(broadcast&&attemptEvidence.observerReady&&first?.exactSelection&&first.focused&&first.broadcast&&final?.exactSelection&&final.focused&&final.broadcast&&JSON.stringify(first)===JSON.stringify(final))
     if(!attemptEvidence.stable){await stopCopyObserver();await persistCopyDiagnostic();continue}
     // The last sample precedes only synchronous assertions and the one
     // intentional keydown. No clipboard/process call or delay in between.
     const immediate=await geometry(candidate.token)
     attemptEvidence.dispatchGeometry=immediate
     if(!immediate?.exactSelection||!immediate.focused||!immediate.broadcast||JSON.stringify(immediate)!==JSON.stringify(final)){await stopCopyObserver();await persistCopyDiagnostic();continue}
     selected=candidate;copyDiagnostic.expectedToken=candidate.token;copyDiagnostic.rendererBefore=attemptEvidence.rendererBefore;copyDiagnostic.selectionBefore=true
     break
    }
    assert.ok(selected&&copyDiagnostic.selectionBefore,'RC24 predispatch selection absent/unstable; no Ctrl+C dispatched')
    copyDiagnostic.chordDispatched=true
    await heldCopy()
    const rows=await cdp.eval('window.__wdRC24Copy.rows')
    copyDiagnostic.rows=rows
    copyDiagnostic.rendererAfter=await rendererClipboard()
    try{await wait('RC24 actual xterm selection cleared',async()=>!(await selection()))}catch(error){copyDiagnostic.selectionWaitError=String(error?.message??error)}
    copyDiagnostic.selectionAfter=await selection()
    const actualConnections=await connections(),actualStatus=await status()
    copyDiagnostic.connectionsExact=JSON.stringify(actualConnections)===JSON.stringify([...prior,...live].sort())
    for(const k of [...live,...prior]){
     const actual=await tx(k),want=expected[k]??priorTx[k]
     copyDiagnostic.peerTX.push({peer:k,expected:want.toString('hex'),actual:actual.toString('hex'),closed:actualStatus.sessions[k]?.closed,exact:actual.equals(want)})
    }
    // Capture the full trusted physical chord and exact peer snapshots even
    // if the clipboard assertion fails. Never repeat the key or copy action.
    if(evidenceDir)await writeFile(join(evidenceDir,'rc24-ctrlc-copy-diagnostic.json'),JSON.stringify(copyDiagnostic,null,2))
    assert.deepEqual(rows.map(x=>x.type),['keydown','keydown','keyup'])
    observed=rows.slice(0,2).map(({type,...x})=>x)
    releaseObserved=rows[2]
    assert.deepEqual(observed,[{trusted:true,repeat:false,ctrl:true,target:true},{trusted:true,repeat:true,ctrl:true,target:true}])
    assert.deepEqual(releaseObserved,{type:'keyup',trusted:true,repeat:false,ctrl:true,target:true})
    assert.equal(copyDiagnostic.selectionBefore,true);assert.equal(copyDiagnostic.selectionAfter,false)
    assert.ok(copyDiagnostic.connectionsExact&&copyDiagnostic.peerTX.every(x=>x.exact))
    const first=await clipboardRead();copyDiagnostic.windowsReads.push({elapsedMs:0,value:first})
    let actual=first
    const started=Date.now(),deadline=started+2000
    while(actual!==selected.token&&Date.now()<deadline){
     await delay(Math.min(100,Math.max(0,deadline-Date.now())))
     const remaining=deadline-Date.now();if(remaining<=0)break
     try{actual=await clipboardRead(remaining);copyDiagnostic.windowsReads.push({elapsedMs:Date.now()-started,value:actual})}
     catch(error){copyDiagnostic.windowsReads.push({elapsedMs:Date.now()-started,error:String(error?.message??error)});break}
    }
    copyDiagnostic.rendererFinal=await rendererClipboard()
    copyDiagnostic.windowsExact=actual===selected.token
    copyDiagnostic.readOnlyRetryMs=Date.now()-started
    if(evidenceDir)await writeFile(join(evidenceDir,'rc24-ctrlc-copy-diagnostic.json'),JSON.stringify(copyDiagnostic,null,2))
    await witness()
    assert.equal(actual,selected.token,'RC24 exact clipboard remains wrong after one physical copy and bounded read-only observation')
   }finally{try{await persistCopyDiagnostic()}finally{await stopCopyObserver()}}
   // Fresh deliberate stroke with no selection gets one per intended peer;
   // held-repeat cannot become another interrupt.
   await heldCopy();add(live,[3]);await witness()
   await cancelBroadcastOn(a);await wait('RC24 broadcast off',async()=>!(await rootMode()))
   await focusTextarea(a);await key('c','KeyC',67,2);add([a],[3]);await witness()
   await focusTextarea(a);await key('I','KeyI',73,10)
   await wait('RC24 split focus active',async()=>await focusedVisual(a)&&await focusedVisual(sibling))
   await key('c','KeyC',67,2);add([a,sibling],[3]);await witness()
   await cancelBroadcastOn(a);await wait('RC24 split focus cancelled',async()=>await focusedVisual(a)&&!await focusedVisual(sibling))
   // Existing real read-only history lock excludes its peer in all-tab mode.
   await focusPeer(sibling);await focusTextarea(sibling);await command('Browse logs with manual input locked')
   await wait('RC24 sibling browse lock',()=>cdp.eval(`!!(${inner(pane(sibling),'.log-browse-resume')})`))
   await focusPeer(a);await focusTextarea(a);await key('I','KeyI',73,11);await wait('RC24 root broadcast with locked sibling',rootMode)
   await key('c','KeyC',67,2);add([a,b],[3]);await witness()
   await cancelBroadcastOn(a);await wait('RC24 broadcast disabled again',async()=>!(await rootMode()))
   // Preserve the old real local Copy/Backspace check; strengthen it with
   // exact local ownership and a genuine bounded OS host blur/focus cycle.
   const localProof={samples:[],native:null,windowEvents:[],backspaceEvents:[],terminalKeyEvents:[],clipboardExact:false,zeroTX:false}
   evidence.rc24LocalFormHostFocus=localProof
   await dockTrustedClick(treeSearch,'RC24 actual local session search before clipboard')
   assert.equal(await cdp.eval(`(()=>{const e=${treeSearch};if(!e||document.activeElement!==e||!e.getClientRects().length)return false;window.__wdLocalFormOwner=e;return true})()`),true)
   const local=()=>cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;return {same:e===${treeSearch}&&!!e?.isConnected,visible:!!e?.getClientRects().length&&!e.closest('[inert]'),focused:document.activeElement===e,documentFocused:document.hasFocus(),value:e?.value,start:e?.selectionStart,end:e?.selectionEnd}})()`)
   const selectedLocal=async phase=>{const s=await local();localProof.samples.push({phase,...s});assert.ok(s.same&&s.visible&&s.focused&&s.documentFocused&&s.value==='RC24_FORM'&&s.start===0&&s.end==='RC24_FORM'.length,'Unsafe local form focus; no Backspace dispatched: '+phase+' '+JSON.stringify(s));return s}
   await cdp.call('Input.insertText',{text:'RC24_FORM'});await key('a','KeyA',65,2)
   await selectedLocal('before-local-copy');await key('c','KeyC',67,2)
   assert.equal(await clipboardRead(),'RC24_FORM');localProof.clipboardExact=true
   await selectedLocal('after-native-clipboard-read');await witness()
   assert.equal(await cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;if(!e||document.activeElement!==e)return false;window.__wdHostFocusEvents=[];window.__wdHostFocusListen=ev=>{if(ev.target===window)window.__wdHostFocusEvents.push({type:ev.type,trusted:ev.isTrusted,documentFocused:document.hasFocus(),localStillMounted:e.isConnected})};for(const k of ['blur','focus'])window.addEventListener(k,window.__wdHostFocusListen);return true})()`),true)
   try{
    let stdout
    try{({stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc24-local-form-native-focus.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe],{windowsHide:true,timeout:25000}))}
    catch(err){
     // Persist only the helper's bounded numeric HWND/PID/phase records.
     // The outer sanitized diagnostics intentionally omit unrelated stderr.
     localProof.nativeFailurePhases=String(err?.stderr??'').split(/\r?\n/).filter(x=>x.startsWith('FOCUS_PHASE ')).slice(0,32).map(x=>JSON.parse(x.slice('FOCUS_PHASE '.length)))
     if(evidenceDir)await writeFile(join(evidenceDir,'rc24-local-form-focus-diagnostic.json'),JSON.stringify(localProof.nativeFailurePhases,null,2))
     throw err
    }
    localProof.native=JSON.parse(stdout.trim());const f=localProof.native;assert.ok(f.pass&&f.exactAppBefore&&f.temporaryOwned&&f.actualOwnForeground&&f.exactAppAfter&&f.nativeFocusInterruption&&f.distinctTemporary&&f.temporaryDisposed&&f.appForegroundAfterCleanup&&f.ownerPid===app.pid&&f.temporaryPid!==f.targetPid)
    const phases=f.nativePhases;assert.ok(Array.isArray(phases)&&phases.length>=6&&phases.every(x=>!x.phase.endsWith('-unexpected')),'Exact native own-window phase diagnostics missing')
    const first=phases[0],held=phases.find(x=>x.phase==='own-temporary-held'),closed=phases.find(x=>x.phase==='own-temporary-close-request'),returned=phases.find(x=>x.phase==='own-app-return-after-dispose'),last=phases.at(-1)
    assert.ok(first.phase==='initial-exact-app'&&first.exactApp&&first.currentPid===f.targetPid&&held?.exactTemporary&&held.currentPid===f.temporaryPid&&closed?.exactTemporary&&closed.currentHwnd===held.currentHwnd&&closed.method==='dispose-own-foreground'&&returned?.exactApp&&returned.currentPid===f.targetPid&&last.phase==='final-observed-foreground'&&last.exactApp&&last.currentHwnd===first.currentHwnd&&last.currentPid===f.targetPid,'Native foreground ownership phases do not prove exact return')
    await wait('genuine renderer host blur and subsequent focus',()=>cdp.eval(`(()=>{const a=window.__wdHostFocusEvents,b=a.findIndex(x=>x.type==='blur'&&x.trusted);return b>=0&&a.slice(b+1).some(x=>x.type==='focus'&&x.trusted)})()`))
    await selectedLocal('immediate-after-owned-host-return');await delay(350);await selectedLocal('stable-350ms-after-owned-host-return')
   }finally{localProof.windowEvents=await cdp.eval(`(()=>{for(const k of ['blur','focus'])window.removeEventListener(k,window.__wdHostFocusListen);return window.__wdHostFocusEvents??[]})()`)}
   const hostBlur=localProof.windowEvents.findIndex(e=>e.type==='blur'&&e.trusted&&e.localStillMounted);assert.ok(hostBlur>=0&&localProof.windowEvents.slice(hostBlur+1).some(e=>e.type==='focus'&&e.trusted&&e.localStillMounted&&e.documentFocused));await witness()
   // A lost local owner must fail before a key can ever reach the peer.
   await selectedLocal('exact-pre-backspace');assert.equal(await cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;if(!e||document.activeElement!==e)return false;window.__wdFormBackspace=[];window.__wdFormBackspaceListen=ev=>{if(ev.code==='Backspace')window.__wdFormBackspace.push({type:ev.type,trusted:ev.isTrusted,target:ev.target===e,repeat:ev.repeat})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdFormBackspaceListen,true);return true})()`),true)
   try{await key('Backspace','Backspace',8)}finally{localProof.backspaceEvents=await cdp.eval(`(()=>{for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdFormBackspaceListen,true);return window.__wdFormBackspace})()`)}
   assert.deepEqual(localProof.backspaceEvents,[{type:'keydown',trusted:true,target:true,repeat:false},{type:'keyup',trusted:true,target:true,repeat:false}])
   await wait('RC24 form cleared',()=>cdp.eval(`(()=>{const e=window.__wdLocalFormOwner;return e===${treeSearch}&&e.isConnected&&document.activeElement===e&&e.value===''})()`));localProof.cleared=await local();await witness();localProof.zeroTX=true
   // A new intentional terminal click must still transfer focused ownership
   // and exactly one fresh ordinary byte, only to this intended synthetic A.
   await dockTrustedClick(inner(pane(a),'.xterm-screen'),'RC24 genuine explicit focus after local form safety proof')
   assert.equal(await cdp.eval(`(()=>{const e=(${pane(a)})?.querySelector('.xterm-helper-textarea');if(!e||document.activeElement!==e)return false;window.__wdFormTerminalQ=[];window.__wdFormTerminalQListen=ev=>{if(ev.code==='KeyQ')window.__wdFormTerminalQ.push({type:ev.type,trusted:ev.isTrusted,target:ev.target===e,repeat:ev.repeat})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdFormTerminalQListen,true);return true})()`),true)
   const freshExpected=Buffer.concat([expected[a],Buffer.of(0x71)]);const priorA=expected[a].length
   try{await keyLetter('q')}finally{localProof.terminalKeyEvents=await cdp.eval(`(()=>{for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdFormTerminalQListen,true);return window.__wdFormTerminalQ})()`)}
   assert.deepEqual(localProof.terminalKeyEvents,[{type:'keydown',trusted:true,target:true,repeat:false},{type:'keyup',trusted:true,target:true,repeat:false}]);await exact(a,freshExpected);for(const k of live.filter(k=>k!==a))await exact(k,expected[k]);for(const k of prior)await exact(k,priorTx[k])
   const got=await tx(a);localProof.freshTerminal={target:a,deltaHex:got.subarray(priorA).toString('hex'),bytes:got.length-priorA,otherPeersUnchanged:true};add([a],[0x71]);await witness()
   evidence.checks.rc24NativeLocalFormHostRefocusNoUnintendedTx=true
   evidence.rc24IntelligentCtrlC={token:selected.token,actualTrusted:observed,actualRelease:releaseObserved,selectedAllPeersZero:true,heldNoExtra:true,freshFocusedOnce:true,rootBroadcastOnce:true,splitBroadcastOnce:true,lockedSiblingZero:true,formZero:true}
   evidence.checks.rc24NativeIntelligentCtrlCClipboardHeldAndExactPeerScope=true

   // Default opt-in: F6 still emits its ordinary native key before configuring
   // the setting through the actual Hotkeys editor.
   await focusPeer(a);await focusTextarea(a);await key('F6','F6',117);add([a],Buffer.from('1b5b31377e','hex'));await witness()
   await command('Settings')
   await wait('RC24 actual settings tab',()=>cdp.eval('!!document.querySelector("settings-tab")'))
   await click(text('settings-tab .nav-pills a span','Hotkeys'))
   const hotkeySearch=q('hotkey-settings-tab input[type=search]')
   await wait('RC24 hotkey search',()=>cdp.eval(`!!(${hotkeySearch})`));await click(hotkeySearch);await cdp.call('Input.insertText',{text:'QuickBar: choose a saved command'})
   const hotkeyRow=`[...document.querySelectorAll('hotkey-settings-tab .row')].find(e=>e.querySelector('.hotkey-name-cell')?.textContent.trim()==='QuickBar: choose a saved command')`
   await wait('RC24 named picker default unbound',()=>cdp.eval(`!!(${hotkeyRow})?.querySelector('multi-hotkey-input .add')&&!(${hotkeyRow})?.querySelector('multi-hotkey-input .item')`))
   await click(inner(hotkeyRow,'multi-hotkey-input .add'))
   await wait('RC24 native hotkey recording modal',()=>cdp.eval('!!document.querySelector("hotkey-input-modal")'))
   await key('F6','F6',117)
   await wait('RC24 actual F6 binding saved without conflict',()=>cdp.eval(`(${hotkeyRow})?.querySelector('multi-hotkey-input .stroke')?.textContent.trim()==='F6'&&!(${hotkeyRow})?.querySelector('.duplicate')&&!document.querySelector('hotkey-input-modal')`))
   await wait('RC24 actual persisted F6 config',async()=>/quickbar-picker:[\s\S]{0,80}F6/.test((await readFile(configFile,'utf8'))))
   await command('Close tab')
   await focusPeer(a);await focusTextarea(a);await witness()
   const picker=q('selector-modal .terminal-picker-cancel'),pickerInput=q('selector-modal input[placeholder^="QuickBar:"]')
   const opened=()=>wait('RC24 actual terminal-safe picker stable focus',()=>cdp.eval(`!!(${picker})&&document.activeElement===${pickerInput}`))
   const open=async()=>{await focusTextarea(a);await key('F6','F6',117);await opened();await delay(350);await opened();await witness()}
   await open()
   await dispatch('rawKeyDown','Escape','Escape',27);await delay(180);await dispatch('rawKeyDown','Escape','Escape',27,0,true);await opened();await witness()
   await dispatch('keyUp','Escape','Escape',27);await wait('RC24 picker closed after release',()=>cdp.eval(`!(${picker})`));await witness()
   // Actual held cross-closing keys cannot close prematurely.
   await open();await dispatch('rawKeyDown','Escape','Escape',27);await dispatch('rawKeyDown','Enter','Enter',13);await dispatch('keyUp','Enter','Enter',13);await dispatch('rawKeyDown','Escape','Escape',27,0,true);await opened();await witness();await dispatch('keyUp','Escape','Escape',27);await opened();await key('Escape','Escape',27);await wait('RC24 fresh Escape closes picker',()=>cdp.eval(`!(${picker})`));await witness()
   const endpoint='127.0.0.1:'+(await status()).ports.A,marker='QUICKBAR_SMOKE_ESCAPE_'+nonce
   const native=async action=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc20-quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Marker',marker,'-Endpoint',endpoint,'-Mode','Escaped','-Action',action],{windowsHide:true,timeout:25000});const x=JSON.parse(stdout.trim());assert.ok(x.pass&&x.defaultCancel&&x.matchingCommandText&&x.matchingEndpoint);return x}
   const prepareCommand=async()=>{await open();await cdp.call('Input.insertText',{text:'Imported control'});await wait('RC24 exact imported command selected',()=>cdp.eval(`document.querySelector('selector-modal a.active .title')?.textContent.trim()==='Imported control'`));await dispatch('rawKeyDown','Enter','Enter',13);await dispatch('rawKeyDown','Enter','Enter',13,0,true);await opened();await witness();await dispatch('keyUp','Enter','Enter',13)}
   await prepareCommand();const cancelled=await native('Cancel');await witness()
   await prepareCommand();const approved=await native('Send');add([a],Buffer.concat([Buffer.from(marker),Buffer.of(3)]));await witness()
   evidence.rc24QuickBarPicker={binding:'F6',unboundNativeHex:'1b5b31377e',heldEscapeZeroTX:true,crossHeldKeysZeroTX:true,heldEnterNoEarlyConfirmation:true,nativeDefaultCancel:cancelled,explicitSend:approved,exactTargetTail:Buffer.concat([Buffer.from(marker),Buffer.of(3)]).toString('hex')}
   evidence.checks.rc24NativeQuickBarOptInPickerReleaseAndTargetConfirmation=true
   await shot('rc24-quickbar-keyboard-native.png')
   for(const k of [a,sibling,b]){await focusPeer(k);await command('Close focused pane');await wait('RC24 exact peer closed '+k,async()=> (await status()).sessions[k].closed);await exact(k,expected[k])}
   await n(0,0);for(const k of prior)await exact(k,priorTx[k])
   await wait('RC24 all isolated peers closed',async()=>Object.values((await status()).sessions).every(x=>x.closed))
  }

  // RC24 additive saved-layout gate runs after all previous native checks,
  // on fresh disposable loopback peers. Never modify any former evidence.
  evidence.rc24SavedLayout=await verifyRC24SavedLayout(cdp,{wait,click,key,keyLetter,command,status,connections,tx,rx,exact,focusS,focusTextarea,pane,focused,launch,q,text,shot,configFile,password,nonce,progress:value=>{evidence.rc24SavedLayout=value}})
  evidence.checks.rc24LayoutCredentialGuardAndLocalKeysZeroTX=true
  evidence.checks.rc24LayoutSnapshotFolderAndExplicitRecoveryExact=true

  // RC25 direct saved-command edit uses a nonce-isolated group and fresh
  // real loopback peers after all RC24 gates. It does not touch old fixtures.
  evidence.rc25QuickBarModify=await verifyRC25QuickBarModify(cdp,{wait,click,key,command,status,connections,tx,exact,focusS,focusTextarea,pane,focused,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick,ready,select,n})
  evidence.checks.rc25NativeQuickBarModifyExactDraftAndHeldInputNoTX=true
  evidence.checks.rc25NativeQuickBarModifiedCommandDefaultCancelAndExactTarget=true

  evidence.rc25Navigator=await verifyRC25Navigator(cdp,{wait,click,key,keyLetter,command,status,connections,tx,ready,focusS,focusTextarea,focused,launch,select,q,text,shot,configFile,app,run,progress:value=>{evidence.rc25Navigator=value}})
  evidence.checks.rc25AddressNavigatorNativeScopeAndZeroTX=true
  assert.ok(evidence.rc25Navigator.rc34SavedConnect.pass)
  evidence.checks.rc34NativeSavedSshConnectDefaultCancelAndExactEndpointNoTX=true
  evidence.rc26QuickBarRemove=await verifyRC26QuickBarRemove(cdp,{wait,click,key,command,status,connections,tx,exact,focusS,focusTextarea,pane,focused,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick,ready,select,n})
  evidence.checks.rc26NativeQuickBarRemoveDraftHeldAndSaveZeroTX=true
  evidence.checks.rc26NativeQuickBarSurvivorExplicitTargetExact=true
  evidence.rc26TabDrag=await verifyRC26TabDrag(cdp,{wait,click,keyLetter,command,status,connections,tx,ready,focusS,focusTextarea,launch,q,text,shot,progress:value=>{evidence.rc26TabDrag=value}})
  evidence.checks.rc26NativeTabDragCancelAndRecoveryExact=true
  evidence.rc28QuickBarMultiline=await verifyRC28QuickBarMultiline(cdp,{wait,click,key,command,status,connections,tx,exact,focusTextarea,pane,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick,ready,select,n,progress:value=>{evidence.rc28QuickBarMultilineDiagnostic=value}})
  evidence.checks.rc28NativeQuickBarMultilineDraftPreviewHeldNoTX=true
  evidence.checks.rc28NativeQuickBarMultilineExactTarget=true
  evidence.rc33OneKey=await verifyRC33OneKey(cdp,{wait,click,key,command,status,control,connections,tx,exact,pane,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick,ready,select,n,progress:async value=>{if(evidenceDir)await writeFile(join(evidenceDir,'rc33-onekey-draft-progress.json'),JSON.stringify(value,null,2))}})
  evidence.checks.rc33NativeOneKeyDraftCancelStaleAndExactSend=true
  evidence.rc28WindTermImport=await verifyRC28WindTermImport(cdp,{wait,click,key,keyLetter,command,status,connections,tx,ready,focusS,focusTextarea,launch,q,text,shot,configFile,evidenceDir,progress:value=>{evidence.rc28WindTermImport=value}})
  evidence.checks.rc28NativeWindTermImportExactNoTX=true
  evidence.rc33Clipboard=await verifyRC33Clipboard(cdp,{wait,click,key,command,status,control,connections,tx,exact,pane,launch,ready,focusS,clipboard,shot,app,run,q,text,dockTrustedClick,nonce,progress:async value=>{if(evidenceDir)await writeFile(join(evidenceDir,'rc33-clipboard-native-progress.json'),JSON.stringify(value,null,2))}})
  evidence.checks.rc33NativeClipboardControlCancelApproveSingleTX=true
  evidence.checks.rc33NativeClipboardTerminatorAndStaleApprovalZeroTX=true

  const restartDock=await dockTo(true)
  assert.equal(await cdp.eval('document.querySelectorAll("ssh-tab").length'),0)
  evidence.dockRestartPrepared={right:true,storedSide:restartDock.storedSide,storedWidth:restartDock.storedWidth,originalPeersClosed:true}
  await shot('rc14-dock-before-restart.png')
  evidence.rc35FloatingRestartPrepared=await prepareRC35LayoutRestart(cdp,{wait,configFile,includeToolbar:false,shot})
  evidence.pass=true;if(evidenceDir)await writeFile(join(evidenceDir,'interaction-gui.json'),JSON.stringify(evidence,null,2));return evidence
 }catch(error){if(evidenceDir){let fixtureDom;try{fixtureDom=await cdp.eval(`(()=>({width:innerWidth,sidebar:!!document.querySelector('profile-tree'),rows:[...document.querySelectorAll('profile-tree a.tree-item[data-tree-depth]')].map(e=>({text:e.textContent.trim(),depth:e.dataset.treeDepth,next:e.nextElementSibling?.className,expanded:e.getAttribute('aria-expanded')})),active:document.activeElement?.tagName,locked:document.querySelectorAll('.log-browse-resume').length}))()`);await shot('rc8-interaction-failure.png')}catch{};await writeFile(join(evidenceDir,'interaction-gui.json'),JSON.stringify({...evidence,fixtureDom,failed:String(error?.message??error)},null,2))};throw error}
 finally{await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command','Add-Type -AssemblyName System.Windows.Forms;[Windows.Forms.Clipboard]::Clear()'],{windowsHide:true,timeout:10000});await writeFile(control,'STOP')}
}
