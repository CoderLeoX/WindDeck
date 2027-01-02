import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {delay} from './smoke-lib.mjs'

const js=JSON.stringify
const visible='e=>!!e&&e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden"'
const q=s=>`document.querySelector(${js(s)})`
const labels={layout:'.workspace-layout-menu .workspace-menu-button',tree:'profile-tree',chrome:'.workspace-sidebar-floating-chrome',grip:'.workspace-sidebar-floating-grip',close:'.workspace-sidebar-floating-close',dock:'.workspace-sidebar-floating-dock',toolbar:'.workspace-toolbar',reveal:'.workspace-sidebar-reveal',pin:'.workspace-sidebar-pin'}
const menuItem=label=>`[...document.querySelectorAll('.workspace-layout-menu button')].find(e=>e.textContent.trim()===${js(label)})`
const mouse=(cdp,p,type,button='none',buttons=0)=>cdp.call('Input.dispatchMouseEvent',{...p,type,button,buttons,...(type==='mouseMoved'?{}:{clickCount:1})})
const keyEscape=(cdp,type,repeated=false)=>cdp.call('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27,autoRepeat:repeated})
const equalRect=(a,b,tolerance=1)=>a&&b&&['x','y','w','h'].every(k=>Math.abs(a[k]-b[k])<=tolerance)
const close=(x,y,tolerance=1)=>Math.abs(x-y)<=tolerance
const storedPoint=s=>{const value=JSON.parse(s);assert.ok(Number.isFinite(value.x)&&Number.isFinite(value.y));return value}
const waitVisible=(cdp,wait,selector)=>wait('visible '+selector,()=>cdp.eval(`(${visible})(${q(selector)})`))
const currentWindow=cdp=>cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();return {content:w.getContentBounds(),bounds:w.getBounds(),full:w.isFullScreen(),maximized:w.isMaximized(),width:innerWidth,height:innerHeight}})()`)
async function setSize(cdp,wait,w,h){
 await cdp.eval(`(()=>{const x=require('@electron/remote').getCurrentWindow();x.setContentSize(${w},${h});return true})()`)
 return wait('actual native CSS viewport '+w+'x'+h,()=>cdp.eval(`innerWidth===${w}&&innerHeight===${h}`))
}
async function nativeClick(cdp,wait,expr,label){
 const p=await wait('visible hit '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled)return null;const r=e.getBoundingClientRect(),p={x:r.x+r.width/2,y:r.y+r.height/2};return e.contains(document.elementFromPoint(p.x,p.y))?p:null})()`))
 await mouse(cdp,p,'mouseMoved');await delay(40)
 assert.equal(await cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled)return false;window.__wdLayoutClick=null;e.addEventListener('click',ev=>{window.__wdLayoutClick={trusted:ev.isTrusted,within:e.contains(ev.target),button:ev.button}},{capture:true,once:true});return true})()`),true)
 await mouse(cdp,p,'mousePressed','left',1);await mouse(cdp,p,'mouseReleased','left')
 assert.deepEqual(await wait('trusted click '+label,()=>cdp.eval('window.__wdLayoutClick')),{trusted:true,within:true,button:0})
}
async function choose(cdp,wait,label){
 await nativeClick(cdp,wait,q(labels.layout),'Layout');await nativeClick(cdp,wait,menuItem(label),label)
}
function geometry(cdp,pane=null){
 return cdp.eval(`(()=>{const t=${q(labels.tree)},chrome=${q(labels.chrome)},m=document.querySelector('.window>.content.main'),win=document.querySelector('.window'),toolbar=${q(labels.toolbar)},p=${pane??'null'},s=p?.querySelector('.xterm-screen'),term=p?.querySelector('.xterm'),v=p?.querySelector('.xterm-viewport'),rows=p?.querySelector('.xterm-rows'),active=document.activeElement;const r=e=>{if(!(${visible})(e))return null;const v=e.getBoundingClientRect();return {x:v.x,y:v.y,w:v.width,h:v.height}};return {window:r(win),tree:r(t),chrome:r(chrome),main:r(m),toolbar:r(toolbar),term:r(term),screen:r(s),viewport:r(v),cellRows:rows?.children.length??null,cellColumns:rows?.firstElementChild?.children.length??null,selectionRects:p?.querySelectorAll('.xterm-selection>div').length??null,hidden:t?.getAttribute('aria-hidden')==='true',inert:t?.hasAttribute('inert')??false,toolbarInert:toolbar?.hasAttribute('inert')??false,toolbarHidden:toolbar?.getAttribute('aria-hidden')==='true',sameToolbar:toolbar===window.__wdLayoutToolbar,treeSame:t===window.__wdLayoutTree,panesSame:window.__wdLayoutPanes?.every(e=>e.isConnected),rootsSame:window.__wdLayoutRoots?.every(e=>e.isConnected),tabOrderSame:window.__wdLayoutRoots?.length===document.querySelectorAll('tab-body.content-tab').length&&window.__wdLayoutRoots?.every((e,i)=>e===document.querySelectorAll('tab-body.content-tab')[i]),activeRootSame:document.querySelector('tab-body.active')===window.__wdLayoutActiveRoot,layoutFocus:active===${q(labels.layout)},terminalFocus:active===p?.querySelector('.xterm-helper-textarea'),treeQuery:t?.querySelector('input[placeholder="Search sessions"]')?.value??null,point:localStorage.profileTreeFloatingPosition??null,floating:localStorage.profileTreeFloating??null,pin:localStorage.profileTreePinned??null,side:localStorage.profileTreeDockSide??null,width:localStorage.profileTreeWidth??null,toolbarPref:localStorage.workspaceConnectionToolbarVisible??null,viewWidth:innerWidth,viewHeight:innerHeight,pageWidth:document.documentElement.scrollWidth,activeTabs:document.querySelectorAll('ssh-tab,serial-tab').length}})()`)
}
async function setWitness(cdp,expectedPeers){
 assert.equal(await cdp.eval(`(()=>{window.__wdLayoutToolbar=${q(labels.toolbar)};window.__wdLayoutTree=${q(labels.tree)};window.__wdLayoutPanes=[...document.querySelectorAll('ssh-tab,serial-tab')];window.__wdLayoutRoots=[...document.querySelectorAll('tab-body.content-tab')];window.__wdLayoutActiveRoot=document.querySelector('tab-body.active');return !!window.__wdLayoutTree&&!!window.__wdLayoutToolbar&&window.__wdLayoutPanes.length===${expectedPeers}})()`),true)
}
function bounds(x){
 assert.ok(x.window&&x.chrome&&x.tree&&x.main)
 const {window:w,chrome:h,tree:t}=x
 assert.ok(h.x>=w.x+7&&h.y>=w.y+7,'floating title clipped at origin')
 assert.ok(close(t.x,h.x)&&close(t.y,h.y+h.h),'floating body detached from chrome')
 assert.ok(h.x+h.w<=w.x+w.w-7&&t.x+t.w<=w.x+w.w-7&&t.y+t.h<=w.y+w.h-7,'floating panel outside frame')
 assert.ok(w.w-Math.max(h.w,t.w)>=639,'floating panel occludes terminal horizontal access')
 assert.ok(x.pageWidth<=x.viewWidth+1)
}
function sameTopology(x){assert.ok(x.panesSame&&x.rootsSame&&x.tabOrderSame&&x.activeRootSame,'session/tab topology changed')}
function sameView(a,b){assert.ok(equalRect(a.main,b.main)&&equalRect(a.screen,b.screen)&&equalRect(a.viewport,b.viewport),'unexpected terminal reflow');assert.equal(a.cellRows,b.cellRows)}
async function startDrag(cdp,wait){
 const p=await wait('floating actual grip hit',()=>cdp.eval(`(()=>{const e=${q(labels.grip)};if(!e)return null;const r=e.getBoundingClientRect(),p={x:r.x+r.width/2,y:r.y+r.height/2};return e.contains(document.elementFromPoint(p.x,p.y))?p:null})()`))
 assert.equal(await cdp.eval(`(()=>{const e=${q(labels.grip)};if(!e)return false;window.__wdLayoutDrag=[];e.addEventListener('pointerdown',ev=>{window.__wdLayoutDrag.push({kind:'down',trusted:ev.isTrusted,inside:e.contains(ev.target),pointerId:ev.pointerId});},{capture:true,once:true});window.__wdLayoutDragListener=ev=>{window.__wdLayoutDrag.push({kind:ev.type,trusted:ev.isTrusted,captured:e.hasPointerCapture(ev.pointerId),pointerId:ev.pointerId,x:ev.clientX,y:ev.clientY})};for(const k of ['pointermove','pointerup','lostpointercapture'])e.addEventListener(k,window.__wdLayoutDragListener);return true})()`),true)
 await mouse(cdp,p,'mouseMoved');await mouse(cdp,p,'mousePressed','left',1)
 const down=await wait('real floating grip down',()=>cdp.eval("window.__wdLayoutDrag?.find(e=>e.kind==='down')"))
 assert.equal(down.trusted,true);assert.equal(down.inside,true)
 return p
}
async function moveDrag(cdp,from,to){for(let i=1;i<=8;i++){await mouse(cdp,{x:from.x+(to.x-from.x)*i/8,y:from.y+(to.y-from.y)*i/8},'mouseMoved','left',1);await delay(20)}}
async function finishDrag(cdp,p){
 await mouse(cdp,p,'mouseReleased','left')
 const events=await cdp.eval(`(()=>{const e=${q(labels.grip)},out=window.__wdLayoutDrag??[];for(const k of ['pointermove','pointerup','lostpointercapture'])e?.removeEventListener(k,window.__wdLayoutDragListener);return out})()`)
 assert.ok(events.some(e=>e.kind==='pointermove'&&e.trusted&&e.captured),'trusted captured pointer move missing')
 assert.ok(events.some(e=>e.kind==='pointerup'&&e.trusted),'trusted pointer release missing')
 return events
}
async function captureFocus(cdp){
 assert.equal(await cdp.eval(`(()=>{window.__wdLayoutKeys=[];window.__wdLayoutKeyListener=e=>{if(e.code==='Escape')window.__wdLayoutKeys.push({kind:e.type,trusted:e.isTrusted,repeat:e.repeat,target:e.target===${q(labels.layout)}?'layout':e.target?.closest('profile-tree')?'tree':e.target?.closest('.workspace-sidebar-floating-chrome')?'chrome':e.target?.classList.contains('xterm-helper-textarea')?'terminal':'other'})};for(const k of ['keydown','keyup'])document.addEventListener(k,window.__wdLayoutKeyListener,true);return true})()`),true)
}
async function getFocus(cdp){return cdp.eval(`(()=>{const out=window.__wdLayoutKeys;for(const k of ['keydown','keyup'])document.removeEventListener(k,window.__wdLayoutKeyListener,true);return out})()`)}

export async function verifyRC35FloatingSidebar(cdp,{wait,dockTrustedClick,activateFocus,key,pane,focusS,focusTextarea,connections,status,tx,exact,configFile,shot,evidence={checkpoints:[]}}){
 const peerIds=await connections(),config=await readFile(configFile),windowBefore=await currentWindow(cdp)
 const before=Object.fromEntries(await Promise.all(peerIds.map(async s=>[s,await tx(s)])))
 const noTx=async()=>{assert.deepEqual(await connections(),peerIds);for(const s of peerIds){assert.equal((await status()).sessions[s].closed,false);await exact(s,before[s])}}
 const paneExpr=pane('A1')
 const snap=()=>geometry(cdp,paneExpr)
 const state=async(label,predicate,stableFit=false)=>{
  const samples=[]
  const s=await wait(label,async()=>{
   const x=await snap();evidence.lastObserved={label,snapshot:x}
   if(!x||!predicate(x)){samples.length=0;return null}
   if(!stableFit)return x
   // A native resize or switching to floating updates the containing flex
   // box before xterm's asynchronous fit. Require stable actual grid,
   // viewport and rows before using them as the strict drag baseline.
   const prev=samples.at(-1)
   if(prev&&(!equalRect(x.main,prev.main)||!equalRect(x.screen,prev.screen)||!equalRect(x.viewport,prev.viewport)||x.cellRows!==prev.cellRows))samples.length=0
   samples.push(x)
   if(samples.length<3){await delay(100);return null}
   evidence.fitSamples??=[];evidence.fitSamples.push({label,samples:[...samples]})
   return x
  })
  sameTopology(s);evidence.checkpoints.push({label,...s});return s
 }
 await setSize(cdp,wait,1024,768)
 await focusTextarea('A1');await focusS('A1')
 await setWitness(cdp,peerIds.length)
 const initial=await state('pinned baseline at 1024x768',x=>!!x.tree&&!x.chrome&&!!x.screen&&!!x.viewport&&x.cellRows>0&&x.treeSame,true)
 const query=q('profile-tree input[placeholder="Search sessions"]')
 await dockTrustedClick(query,'float persistent search');await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
 await wait('typed actual search',()=>cdp.eval(`document.activeElement===${query}&&(${query})?.value==='WD-RC8-SAME'`))
 await choose(cdp,wait,'Float session tree')
 const floated=await state('floating only overlays and expands viewport',x=>x.treeSame&&!!x.chrome&&x.floating==='true'&&x.main.w>initial.main.w&&x.screen?.w>initial.screen.w+1&&x.viewport?.w>initial.viewport.w+1&&x.cellRows>0&&x.treeQuery==='WD-RC8-SAME',true)
 bounds(floated);assert.ok(floated.screen.w>=initial.screen.w);assert.equal(floated.selectionRects,0)
 const persistedBefore=floated.point
 // End inside a real visible, currently uncovered xterm (pointer capture keeps
 // the drag on the local chrome rather than selecting terminal text).
 const target=await wait('uncovered real xterm target for floating drag',()=>cdp.eval(`(()=>{const x=(${paneExpr})?.querySelector('.xterm-screen'),h=${q(labels.chrome)},t=${q(labels.tree)};if(!x||!h||!t)return null;const r=x.getBoundingClientRect(),g=h.getBoundingClientRect();for(const dx of [0.8,0.6,0.4])for(const dy of [0.8,0.6,0.4,0.2]){const p={x:r.x+r.width*dx,y:r.y+r.height*dy};if(Math.hypot(p.x-g.x,p.y-g.y)>65&&x.contains(document.elementFromPoint(p.x,p.y)))return p}return null})()`))
 const from=await startDrag(cdp,wait)
 await moveDrag(cdp,from,target)
 const preview=await state('trusted drag preview before release',x=>!!x.chrome&&!equalRect(x.chrome,floated.chrome)&&x.point===persistedBefore)
 bounds(preview);sameView(floated,preview)
 evidence.drag=await finishDrag(cdp,target)
 const moved=await state('pointer release persists moved coordinates',x=>x.treeSame&&!!x.point&&x.point!==persistedBefore&&equalRect(x.chrome,preview.chrome))
 sameView(floated,moved);bounds(moved);storedPoint(moved.point);assert.equal(moved.selectionRects,0);await noTx()
 // Release pointer capture while gesture active (lostpointercapture) without
 // persisting the preview. Explicit browser API cancellation is a negative
 // control; the down, move and released physical events remain trusted.
 const cancelFrom=await startDrag(cdp,wait),cancelTo={x:Math.max(20,cancelFrom.x-180),y:Math.max(25,cancelFrom.y-100)}
 await moveDrag(cdp,cancelFrom,cancelTo)
 await state('uncommitted cancellation preview',x=>x.point===moved.point&&!equalRect(x.chrome,moved.chrome))
 assert.equal(await cdp.eval(`(()=>{const e=${q(labels.grip)},down=window.__wdLayoutDrag?.find(e=>e.kind==='down');if(!e||!down||!e.hasPointerCapture(down.pointerId))return false;e.releasePointerCapture(down.pointerId);return true})()`),true)
 // Chromium dispatches lostpointercapture on the next trusted pointer event.
 await mouse(cdp,cancelTo,'mouseMoved','left',1);await mouse(cdp,cancelTo,'mouseReleased','left')
 const canceled=await state('lost capture cancels and rolls back coordinates',x=>x.point===moved.point&&equalRect(x.chrome,moved.chrome));sameView(moved,canceled);assert.equal(canceled.selectionRects,0)
 await cdp.eval(`(()=>{const e=${q(labels.grip)};for(const k of ['pointermove','pointerup','lostpointercapture'])e?.removeEventListener(k,window.__wdLayoutDragListener);return true})()`)
 await noTx()
 // Preserve the real ProfileTree search's existing local Escape precedence.
 // The initial non-empty search clears, a repeated key must not close the float.
 await dockTrustedClick(query,'float filter before held Escape');await captureFocus(cdp)
 await keyEscape(cdp,'rawKeyDown')
 await state('first Escape clears real filter only',x=>x.treeSame&&!!x.chrome&&x.treeQuery==='')
 await keyEscape(cdp,'rawKeyDown',true);await keyEscape(cdp,'keyUp')
 await state('held repeat does not close floating tree',x=>x.treeSame&&!!x.chrome&&x.treeQuery==='')
 evidence.searchEscape=await getFocus(cdp);assert.deepEqual(evidence.searchEscape,[{kind:'keydown',trusted:true,repeat:false,target:'tree'},{kind:'keydown',trusted:true,repeat:true,target:'tree'},{kind:'keyup',trusted:true,repeat:false,target:'tree'}]);await noTx()
 await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
 await state('restored local filter before chrome Escape',x=>x.treeSame&&x.treeQuery==='WD-RC8-SAME')
 // Focus the real close control without clicking/closing; all Escape events
 // below are Chromium trusted native keyboard input.
 assert.equal(await cdp.eval(`(()=>{const e=${q(labels.close)};e.focus();return document.activeElement===e})()`),true)
 await captureFocus(cdp);await keyEscape(cdp,'rawKeyDown')
 const closed=await state('floating Escape closes mounted body and restores Layout focus',x=>x.treeSame&&!x.chrome&&!x.tree&&x.inert&&x.hidden&&x.layoutFocus)
 await keyEscape(cdp,'rawKeyDown',true);await keyEscape(cdp,'keyUp')
 evidence.escape=await getFocus(cdp)
 assert.deepEqual(evidence.escape,[{kind:'keydown',trusted:true,repeat:false,target:'chrome'},{kind:'keydown',trusted:true,repeat:true,target:'layout'},{kind:'keyup',trusted:true,repeat:false,target:'layout'}]);await noTx();sameView(moved,closed)
 await choose(cdp,wait,'Show floating session tree')
 const reopened=await state('same mounted floating tree after reopen',x=>x.treeSame&&!!x.chrome&&x.treeQuery==='WD-RC8-SAME'&&x.point===moved.point)
 sameView(moved,reopened);bounds(reopened)
 await activateFocus(true);await state('focus layout hides floating body and chrome',x=>!x.chrome&&x.inert&&x.hidden)
 await activateFocus(false);await state('focus exit restores floating bounds',x=>x.treeSame&&equalRect(x.chrome,reopened.chrome)&&x.point===moved.point)
 // Existing narrow/fullscreen behavior may unmount just the tree. Preserve all
 // actual SSH tabs, floating location and local preference without overwrite.
 await setSize(cdp,wait,800,600);await state('narrow hides only floating chrome/tree',x=>!x.chrome&&!x.tree&&x.point===moved.point&&x.floating==='true')
 await setSize(cdp,wait,1024,768);await state('restore previous clamped floating point',x=>!!x.chrome&&x.point===moved.point&&equalRect(x.chrome,reopened.chrome))
 await focusTextarea('A1');await key('F11','F11',122)
 await wait('actual native full screen',()=>cdp.eval("require('@electron/remote').getCurrentWindow().isFullScreen()"))
 await state('fullscreen hides chrome only',x=>!x.chrome&&!x.tree&&x.point===moved.point)
 await focusTextarea('A1');await key('F11','F11',122)
 await wait('actual native full screen exited',async()=>!(await cdp.eval("require('@electron/remote').getCurrentWindow().isFullScreen()")))
 await setSize(cdp,wait,1024,768)
 const fullRestore=await state('same saved float location after fullscreen',x=>!!x.chrome&&x.point===moved.point&&equalRect(x.chrome,reopened.chrome));bounds(fullRestore)
 // Redock to original pinned-left state before any existing native gate.
 await dockTrustedClick(q(labels.dock),'dock floating sidebar')
 await state('redocked without topology change',x=>!!x.tree&&!x.chrome&&x.floating==='false'&&x.pin===initial.pin&&x.side===initial.side&&x.width===initial.width)
 const currentQuery=await cdp.eval(`(${query})?.value`)
 if(currentQuery){await dockTrustedClick(query,'clear floating fixture query');await key('a','KeyA',65,2);await key('Backspace','Backspace',8)}
 await setSize(cdp,wait,windowBefore.width,windowBefore.height)
 await focusTextarea('A1');await focusS('A1');await noTx()
 assert.ok((await readFile(configFile)).equals(config),'floating sidebar changed saved config')
 evidence.pass=true;evidence.zeroTX=true;evidence.configUnchanged=true;evidence.peerCount=peerIds.length;evidence.savedPosition=storedPoint(moved.point);evidence.beforeWindow=windowBefore
 await shot('rc35-native-floating-restored.png')
 return evidence
}

export async function verifyRC36ConnectionToolbar(cdp,{wait,dockTrustedClick,activateFocus,key,pane,focusS,focusTextarea,connections,status,tx,exact,configFile,shot}){
 const evidence={checkpoints:[]},peerIds=await connections(),config=await readFile(configFile),windowBefore=await currentWindow(cdp)
 const before=Object.fromEntries(await Promise.all(peerIds.map(async s=>[s,await tx(s)])))
 const noTx=async()=>{assert.deepEqual(await connections(),peerIds);for(const s of peerIds){assert.equal((await status()).sessions[s].closed,false);await exact(s,before[s])}}
 const paneExpr=pane('A1'),snap=()=>geometry(cdp,paneExpr)
 const state=async(label,predicate)=>{const x=await wait(label,async()=>{const s=await snap();return s&&predicate(s)?s:null});sameTopology(x);evidence.checkpoints.push({label,...x});return x}
 await setSize(cdp,wait,1024,768);await focusTextarea('A1');await focusS('A1');await setWitness(cdp,peerIds.length)
 const baseline=await state('native toolbar shown at 1024x768',x=>!!x.toolbar&&!!x.screen&&x.sameToolbar&&x.treeSame)
 await choose(cdp,wait,'Connection toolbar')
 const hidden=await state('toolbar hidden, same mounted node and expanded terminal',x=>!x.toolbar&&x.sameToolbar&&x.toolbarInert&&x.toolbarHidden&&x.toolbarPref==='false'&&x.main.h>baseline.main.h&&x.screen.h>baseline.screen.h)
 assert.ok(hidden.main.h-baseline.main.h>=20);assert.ok(hidden.screen.h-baseline.screen.h>10)
 assert.ok(hidden.cellRows>=baseline.cellRows,'terminal row count unexpectedly decreased')
 // Address is independent from hidden toolbar. Trusted edit only, no submit.
 await dockTrustedClick(q('.workspace-address-edit'),'native SSH address on hidden toolbar')
 const editor=q('.workspace-address-form input')
 await wait('actual address editor focus',()=>cdp.eval(`document.activeElement===${editor}`))
 await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:'ssh://192.0.2.10:22'})
 await wait('typed exact local draft (not connected)',()=>cdp.eval(`(${editor})?.value==='ssh://192.0.2.10:22'`))
 await dockTrustedClick(q(labels.layout),'Layout with address editor')
 assert.equal(await cdp.eval(`(${menuItem('Connection toolbar')})?.disabled`),true)
 await dockTrustedClick(q(labels.layout),'close Layout without action');assert.equal(await cdp.eval(`(${editor})?.value`),'ssh://192.0.2.10:22')
 await dockTrustedClick(q('.workspace-address-form button[aria-label="Cancel address editing"]'),'cancel draft without connection')
 await wait('native address editor closed',()=>cdp.eval(`!(${editor})`));await noTx()
 // Connection Toolbar disabled in Focus; preference restored afterward.
 await activateFocus(true);await dockTrustedClick(q(labels.layout),'Layout in Focus')
 assert.equal(await cdp.eval(`(${menuItem('Connection toolbar')})?.disabled`),true)
 await dockTrustedClick(q(labels.layout),'close focus Layout');await activateFocus(false)
 await state('focus exit retains independent hidden toolbar',x=>!x.toolbar&&x.sameToolbar&&x.toolbarPref==='false')
 await setSize(cdp,wait,800,600)
 await state('narrow retains toolbar preference',x=>!x.toolbar&&x.toolbarPref==='false')
 await setSize(cdp,wait,1024,768)
 await state('restore viewport toolbar still hidden',x=>!x.toolbar&&x.toolbarPref==='false')
 await focusTextarea('A1');await key('F11','F11',122)
 await wait('native fullscreen',()=>cdp.eval("require('@electron/remote').getCurrentWindow().isFullScreen()"))
 await state('fullscreen retains toolbar preference',x=>!x.toolbar&&x.toolbarPref==='false')
 await focusTextarea('A1');await key('F11','F11',122)
 await wait('fullscreen exited',async()=>!(await cdp.eval("require('@electron/remote').getCurrentWindow().isFullScreen()")))
 await setSize(cdp,wait,1024,768)
 await state('fullscreen exit retains hidden toolbar',x=>!x.toolbar&&x.toolbarPref==='false')
 await choose(cdp,wait,'Connection toolbar')
 const restored=await state('native toolbar restored with original viewport',x=>!!x.toolbar&&!x.toolbarInert&&x.toolbarPref==='true'&&equalRect(x.main,baseline.main)&&equalRect(x.screen,baseline.screen))
 assert.equal(restored.cellRows,baseline.cellRows)
 await setSize(cdp,wait,windowBefore.width,windowBefore.height);await focusTextarea('A1');await focusS('A1');await noTx()
 assert.ok((await readFile(configFile)).equals(config),'toolbar changed saved config')
 evidence.pass=true;evidence.zeroTX=true;evidence.configUnchanged=true;evidence.peerCount=peerIds.length;evidence.addressDraftGuard=true;evidence.heightRecovered=hidden.main.h-baseline.main.h;evidence.rowsRecovered=hidden.cellRows-baseline.cellRows
 await shot('rc36-native-toolbar-restored.png')
 return evidence
}

// Call while an actual isolated peer is observed Connecting / Authenticating /
// Disconnecting / Closing / Transfer or I/O busy. No Angular state injection.
// The caller owns the pending operation and completion; this helper only reads
// native rendered DOM, records phase, and fails if the guard is absent.
export async function witnessRC36ToolbarPending(cdp,{wait}){
 const witness=await wait('native pending connection phase and toolbar guard',()=>cdp.eval(`(()=>{const phase=document.querySelector('.workspace-session-state')?.textContent?.trim(),button=${menuItem('Connection toolbar')};return phase&&['Initializing','Connecting','Authenticating','Disconnecting','Closing','Recovering','Transfer or I/O busy'].some(v=>phase===v||phase.startsWith(v+' '))&&button?{phase,disabled:button.disabled,pressed:button.getAttribute('aria-pressed')}:null})()`))
 assert.equal(witness.disabled,true,'native pending connection toolbar remains enabled')
 return {...witness,actualRenderedPhase:true}
}

// Bind AFTER old live gates have closed every synthetic session and legacy dock
// prep has persisted right. No additional session, config or restart lifecycle.
export async function prepareRC35LayoutRestart(cdp,{wait,configFile,includeToolbar=false,shot}){
 const before=await readFile(configFile)
 assert.equal(await cdp.eval('document.querySelectorAll("ssh-tab,serial-tab").length'),0)
 const initial=await geometry(cdp)
 assert.equal(initial.side,'right');assert.ok(initial.tree&&!initial.chrome)
 await choose(cdp,wait,'Float session tree')
 const float=await wait('floating prepared for actual restart',async()=>{const x=await geometry(cdp);return x.chrome&&x.floating==='true'?x:null})
 const p=await startDrag(cdp,wait),to={x:p.x+(float.chrome.x>float.window.x+float.window.w/2?-55:55),y:p.y+(float.chrome.y>float.window.y+45?-35:35)}
 await moveDrag(cdp,p,to);await finishDrag(cdp,to)
 const moved=await wait('nondefault actual position persisted before restart',async()=>{const x=await geometry(cdp);return x.point&&x.point!==float.point&&x.chrome?x:null})
 bounds(moved);const position=storedPoint(moved.point)
 if(includeToolbar){await choose(cdp,wait,'Connection toolbar');await wait('toolbar preference persisted hidden',()=>cdp.eval("localStorage.workspaceConnectionToolbarVisible==='false'"))}
 assert.ok((await readFile(configFile)).equals(before),'layout restart prep changed saved config')
 if(shot)await shot('rc35-36-layout-before-restart.png')
 return {side:initial.side,width:initial.width,pin:initial.pin,point:position,rawPoint:moved.point,includeToolbar,configBytes:before.length,configSha256:createHash('sha256').update(before).digest('hex')}
}

// Bind on genuine replacement process immediately BEFORE the legacy dock
// restart geometry check. Restore the old right-dock and toolbar so no prior
// same-package acceptance assertion is weakened.
export async function verifyRC35LayoutAfterRestart(cdp,{wait,configFile,evidence,shot}){
 const config=await readFile(configFile)
 assert.equal(config.length,evidence.configBytes);assert.equal(createHash('sha256').update(config).digest('hex'),evidence.configSha256)
 assert.equal(await cdp.eval('document.querySelectorAll("ssh-tab,serial-tab").length'),0)
 assert.equal(await cdp.eval(`JSON.parse(localStorage.tabsRecovery??'[]').length`),0)
 const x=await wait('actual process restored floating local preference',async()=>{const s=await geometry(cdp);return s.chrome&&s.floating==='true'&&s.point===evidence.rawPoint?s:null})
 bounds(x);assert.deepEqual(storedPoint(x.point),evidence.point);assert.equal(x.side,'right');assert.equal(x.pin,evidence.pin);assert.equal(x.width,evidence.width)
 if(evidence.includeToolbar){assert.equal(x.toolbarPref,'false');assert.ok(x.toolbarHidden&&x.toolbarInert&&!x.toolbar);await choose(cdp,wait,'Connection toolbar');await waitVisible(cdp,wait,labels.toolbar)}
 if(shot)await shot('rc35-36-layout-after-restart.png')
 await nativeClick(cdp,wait,q(labels.dock),'restore legacy right dock after actual restart')
 const restored=await wait('legacy right dock restored',async()=>{const s=await geometry(cdp);return s.tree&&!s.chrome&&s.floating==='false'&&s.side==='right'?s:null})
 assert.equal(restored.width,evidence.width);assert.equal(restored.pin,evidence.pin)
 assert.ok((await readFile(configFile)).equals(config),'layout restart verification changed saved config')
 return {pass:true,restartedFloating:x,restoredOldDock:restored,noSessionRecovery:true,configUnchanged:true}
}
