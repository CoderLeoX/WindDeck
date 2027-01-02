import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {delay} from './smoke-lib.mjs'

// Independent, exact packaged app + live synthetic SSH peers. The existing
// Dock gates remain unchanged; this gate restores pin/side/query before return.
export async function verifyRC34AutoHide(cdp,{wait,dockTrustedClick,dockTo,activateFocus,key,q,layoutButton,layoutMenuItem,treeSearch,pane,focusS,connections,status,tx,exact,configFile,shot,evidence={checkpoints:[],trustedEscape:[]}}){
 const rail=q('.workspace-sidebar-rail')
 const reveal=q('.workspace-sidebar-reveal'),pin=q('.workspace-sidebar-pin')
 const peerIds=await connections()
 const before=Object.fromEntries(await Promise.all(peerIds.map(async s=>[s,await tx(s)])))
 const config=await readFile(configFile)
 const noTx=async()=>{assert.deepEqual(await connections(),peerIds);for(const s of peerIds){assert.equal((await status()).sessions[s].closed,false);await exact(s,before[s])}}
 const snapshot=()=>cdp.eval(`(()=>{const t=document.querySelector('profile-tree'),rail=${rail},main=document.querySelector('.window>.content.main'),a=${pane('A1')};if(!t||!main||!a)return null;const r=e=>{const v=e.getBoundingClientRect();return {x:v.x,y:v.y,w:v.width,h:v.height}};return {sameTree:t===window.__wdAutoTree,allPanes:window.__wdAutoPanes?.every(e=>e.isConnected),hidden:t.getAttribute('aria-hidden')==='true',inert:t.hasAttribute('inert'),overlay:t.classList.contains('workspace-sidebar-overlay'),rail:rail?r(rail):null,drawer:r(t),main:r(main),terminal:r(a.querySelector('.xterm-screen')),query:(${treeSearch})?.value,expanded:(${reveal})?.getAttribute('aria-expanded')??null,pin:localStorage.profileTreePinned??null,side:localStorage.profileTreeDockSide??null,revealFocus:document.activeElement===${reveal},terminalFocus:document.activeElement===a.querySelector('.xterm-helper-textarea'),layoutFocus:document.activeElement===${layoutButton}}})()`)
 const state=async(label,predicate,stableFit=false)=>{
  const samples=[]
  const s=await wait(label,async()=>{
   const x=await snapshot();evidence.lastObserved={label,snapshot:x}
   if(!x||!predicate(x)){samples.length=0;return null}
   if(!stableFit)return x
   // The rail flex layout updates before xterm's rate-limited rAF fit.
   // Compare reveal against the fitted screen, not the old pinned grid.
   const previous=samples.at(-1)
   if(previous&&(Math.abs(x.main.w-previous.main.w)>=1||Math.abs(x.terminal.w-previous.terminal.w)>=1))samples.length=0
   samples.push(x)
   if(samples.length<3){await delay(100);return null}
   evidence.fitSamples??=[];evidence.fitSamples.push({label,samples:[...samples]})
   return x
  })
  assert.ok(s.sameTree&&s.allPanes);evidence.checkpoints.push({label,...s});return s
 }
 const menu=async(label)=>{await dockTrustedClick(layoutButton,'Auto-hide Layout menu');await dockTrustedClick(layoutMenuItem(label),label)}
 assert.equal(await cdp.eval(`(()=>{window.__wdAutoTree=document.querySelector('profile-tree');window.__wdAutoPanes=[...document.querySelectorAll('ssh-tab')];return !!window.__wdAutoTree&&window.__wdAutoPanes.length===${peerIds.length}})()`),true)
 const initial=await state('pinned baseline',x=>!x.hidden&&!x.inert&&!x.rail,true)
 await dockTrustedClick(treeSearch,'Auto-hide persistent query')
 await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
 await wait('real typed query',()=>cdp.eval(`(${treeSearch})?.value==='WD-RC8-SAME'&&document.activeElement===${treeSearch}`))
 await menu('Auto-hide session tree')
 const hidden=await state('hidden rail expands terminal',x=>x.hidden&&x.inert&&x.overlay&&!!x.rail&&x.expanded==='false'&&x.pin==='false'&&x.main.w>initial.main.w&&x.terminal.w>initial.terminal.w+1,true)
 await cdp.eval(`(()=>{(${treeSearch})?.focus();return true})()`)
 assert.equal(await cdp.eval(`document.activeElement===${treeSearch}`),false,'inert tree accepted focus')
 await dockTrustedClick(reveal,'reveal left drawer')
 const left=await state('left overlay no reflow',x=>!x.hidden&&!x.inert&&x.expanded==='true'&&x.query==='WD-RC8-SAME'&&x.drawer.x>=x.rail.x+x.rail.w-1&&Math.abs(x.main.w-hidden.main.w)<1&&Math.abs(x.terminal.w-hidden.terminal.w)<1)
 await dockTrustedClick(treeSearch,'drawer filter retains focus')
 // Actual ProfileTree's existing nonempty search handler clears first and
 // stops propagation. Preserve that contract rather than replacing it with
 // an overlay-level shortcut; repeat from the same held press stays local.
 const observeEscape=async label=>{
  assert.equal(await cdp.eval(`(()=>{const e=document.activeElement,filter=${treeSearch},button=${reveal};if(!e||!e.closest('profile-tree'))return false;window.__wdAutoEsc=[];window.__wdAutoEscListener=v=>{if(v.code==='Escape')window.__wdAutoEsc.push({type:v.type,repeat:v.repeat,trusted:v.isTrusted,target:v.target===filter?'filter':v.target===button?'reveal':v.target===e?'local-control':'other'})};for(const t of ['keydown','keyup'])document.addEventListener(t,window.__wdAutoEscListener,true);return true})()`),true,label)
 }
 const finishEscape=async expected=>{
  const out=await cdp.eval(`(()=>{const out=window.__wdAutoEsc;for(const t of ['keydown','keyup'])document.removeEventListener(t,window.__wdAutoEscListener,true);return out})()`)
  assert.deepEqual(out,expected);evidence.trustedEscape.push(out)
 }
 const escape=(type,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type,key:'Escape',code:'Escape',windowsVirtualKeyCode:27,autoRepeat:repeat})
 await observeEscape('real nonempty filter')
 await escape('rawKeyDown')
 await state('first Escape clears real filter and leaves drawer open',x=>!x.hidden&&x.expanded==='true'&&x.query==='')
 await escape('rawKeyDown',true);await escape('keyUp')
 await state('held repeat does not close newly empty filter drawer',x=>!x.hidden&&x.expanded==='true'&&x.query==='')
 await finishEscape([{type:'keydown',repeat:false,trusted:true,target:'filter'},{type:'keydown',repeat:true,trusted:true,target:'filter'},{type:'keyup',repeat:false,trusted:true,target:'filter'}])
 await observeEscape('real empty filter')
 await escape('rawKeyDown');await state('fresh empty Escape returns local launcher focus',x=>x.hidden&&x.inert&&x.revealFocus&&x.query==='')
 await escape('rawKeyDown',true);await escape('keyUp')
 await finishEscape([{type:'keydown',repeat:false,trusted:true,target:'filter'},{type:'keydown',repeat:true,trusted:true,target:'reveal'},{type:'keyup',repeat:false,trusted:true,target:'reveal'}])
 await noTx()
 await dockTrustedClick(reveal,'reopen left drawer after filter-clear Escape')
 await dockTrustedClick(treeSearch,'restore persistent query')
 await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
 await wait('filter restored through actual input',()=>cdp.eval(`(${treeSearch})?.value==='WD-RC8-SAME'&&document.activeElement===${treeSearch}`))
 // A fresh Escape born on a real local noninput tree control does not invoke
 // clearSessionSearch; close the drawer and preserve the typed query.
 await key('Tab','Tab',9)
 await wait('native Tab focuses another local tree control',()=>cdp.eval(`(()=>{const a=document.activeElement;return !!a?.closest('profile-tree')&&!['INPUT','SELECT','TEXTAREA'].includes(a.tagName)})()`))
 await observeEscape('actual noninput local tree control')
 await escape('rawKeyDown');await state('noninput Escape hides drawer preserving typed query',x=>x.hidden&&x.inert&&x.revealFocus&&x.query==='WD-RC8-SAME')
 await escape('rawKeyDown',true);await escape('keyUp')
 await finishEscape([{type:'keydown',repeat:false,trusted:true,target:'local-control'},{type:'keydown',repeat:true,trusted:true,target:'reveal'},{type:'keyup',repeat:false,trusted:true,target:'reveal'}])
 await noTx()
 await dockTrustedClick(reveal,'reopen left overlay')
 // Pointer outside drawer, still within A1 xterm content. The click must reach
 // the terminal; no scripted dispatch to hidden Angular nodes is accepted.
 const point=await wait('uncovered A1 xterm hit',()=>cdp.eval(`(()=>{const node=(${pane('A1')})?.querySelector('.xterm-screen'),t=window.__wdAutoTree;if(!node)return null;const r=node.getBoundingClientRect(),d=t.getBoundingClientRect(),x=Math.max(r.left+8,d.right+8),y=r.top+20;return x<r.right-8&&node.contains(document.elementFromPoint(x,y))?{x,y}:null})()`))
 await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseMoved',button:'none'})
 await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',buttons:1,clickCount:1})
 await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
 await state('outside pointer hides without stealing actual terminal focus',x=>x.hidden&&x.terminalFocus)
 await focusS('A1');await noTx()
 await dockTrustedClick(reveal,'reveal before mirror')
 // Dock right menu preserves revealed drawer, no extra terminal resizing.
 await menu('Dock sidebar right')
 const right=await state('right overlay no reflow',x=>x.side==='right'&&!x.hidden&&x.drawer.x+x.drawer.w<=x.rail.x+1&&Math.abs(x.main.w-left.main.w)<1&&Math.abs(x.terminal.w-left.terminal.w)<1)
 await activateFocus(true)
 await state('focus mode hides mounted tree and rail',x=>x.inert&&x.hidden&&!x.rail)
 await activateFocus(false)
 await state('focus exit restores same revealed drawer',x=>!x.hidden&&x.expanded==='true'&&x.side==='right'&&x.query==='WD-RC8-SAME')
 await dockTrustedClick(pin,'pin exact rail control')
 await state('rail gone/pinned right',x=>!x.rail&&!x.overlay&&!x.inert&&x.pin==='true'&&x.side==='right')
 // Restore old pinned tree and its left side with previous width.
 await dockTo(false)
 await dockTrustedClick(treeSearch,'clear previous filter')
 await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
 await state('pinned left restored',x=>!x.rail&&!x.hidden&&!x.inert&&x.pin==='true'&&x.side==='left'&&x.query===''&&Math.abs(x.main.w-initial.main.w)<1)
 await delay(300);await noTx();assert.ok((await readFile(configFile)).equals(config),'auto-hide mutated saved config')
 evidence.pass=true;evidence.peerCount=peerIds.length;evidence.zeroTX=true;evidence.configUnchanged=true;evidence.expansion=hidden.main.w-initial.main.w;evidence.revealWidthDelta=left.main.w-hidden.main.w;evidence.mirrorWidthDelta=right.main.w-left.main.w
 await shot('rc34-autohide-pinned-restored.png')
 return evidence
}
