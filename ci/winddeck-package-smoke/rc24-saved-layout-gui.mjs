import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {delay} from './smoke-lib.mjs'

const js=JSON.stringify
export const layoutProfileID='ssh:custom:wd-rc24-layout'
export const layoutFolderID='wd-rc24-layout-folder'
const parentFolder='ZZ-WD-RC24-LAYOUT'
const childFolder='Nested templates'
const profileName='WD-RC24-LOOPBACK-LAYOUT'
const menuTitle='Save layout as profile'

// Additional fixture only; no credentials embedded or stored. All original
// A/B fixture groups and row ordering stay untouched.
export function seedRC24LayoutProfile(profiles,groups){
 const seed=profiles.find(p=>p.id==='ssh:custom:wd-rc8-A')
 assert.ok(seed&&seed.options.host==='127.0.0.1')
 const {password:discarded,...options}=seed.options
 profiles.push({...seed,id:layoutProfileID,name:profileName,group:'wd-rc24-layout-parent',options:{...options,recording:{...options.recording,autoStart:false}}})
 groups.push({id:'wd-rc24-layout-parent',name:parentFolder},{id:layoutFolderID,name:childFolder,parentGroupId:'wd-rc24-layout-parent'})
 assert.equal(typeof profiles.at(-1).options.password,'undefined')
}

const shapeExpr=`function shape(t){if(t?.type==='app:split-tab')return {type:t.type,orientation:t.orientation,ratios:t.ratios,children:t.children.map(shape)};return {type:t?.type,id:t?.profile?.id}}`
async function templateState(cdp,configFile,name,secret){
 // Access the exact disposable config serialization through the package's
 // own js-yaml dependency. Only a safe shape/hash and booleans leave renderer.
 return cdp.eval(`(()=>{const fs=require('node:fs'),req=require('node:module').createRequire(require('node:path').join(require('@electron/remote').app.getAppPath(),'package.json')),yaml=req('js-yaml'),crypto=require('node:crypto'),raw=fs.readFileSync(${js(configFile)},'utf8'),cfg=yaml.load(raw),p=cfg?.profiles?.filter(p=>p.name===${js(name)})??[];if(p.length!==1)return {count:p.length};const v=p[0],t=v.options?.recoveryToken;const serialized=JSON.stringify(t),leaves=[];function collect(x){if(x?.type==='app:split-tab')x.children.forEach(collect);else leaves.push(x)};collect(t);${shapeExpr};return {count:1,id:v.id,name:v.name,type:v.type,group:v.group,shape:shape(t),hash:crypto.createHash('sha256').update(serialized).digest('hex'),hasInlinePassword:leaves.some(l=>typeof l?.profile?.options?.password==='string'),hasHistory:leaves.some(l=>!!l?.savedState)||serialized.includes('WD_RX_'),hasSecret:serialized.includes(${js(secret)}),sourceProfiles:leaves.map(l=>({id:l?.profile?.id,host:l?.profile?.options?.host,port:l?.profile?.options?.port,auth:l?.profile?.options?.auth}))}})()`)
}

export async function verifyRC24SavedLayout(cdp,ctx){
 const {wait,click,key,keyLetter,command,status,connections,tx,rx,exact,focusS,focusTextarea,pane,focused,launch,q,text,shot,configFile,password,nonce}=ctx
 const name='WD-RC24-SAVED-LAYOUT-'+nonce,rejected=name+'-REJECTED',cancelled=name+'-CANCELLED'
 const evidence={name,negative:{},keys:[],prompts:0,initial:null,restored:null};ctx.progress(evidence)
 const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async s=>[s,await tx(s)])))
 const modal=q('save-layout-modal'),input=q('save-layout-modal #layout-name'),folder=q('save-layout-modal #layout-folder')
 const save=text('save-layout-modal button','Save'),cancel=text('save-layout-modal button','Cancel')
 const isOpen=()=>cdp.eval(`!!(${modal})&&(${modal})?.closest('ngb-modal-window')?.classList.contains('show')`)
 const closeModal=()=>wait('RC24 actual save modal closed',()=>cdp.eval(`!(${modal})&&!document.querySelector('ngb-modal-window')`))
 const state=()=>templateState(cdp,configFile,name,password)
 async function menu(which,label){
  await click(text('.workspace-menubar button.workspace-menu-button',which))
  const item=text('.workspace-menubar .dropdown-menu.show button',label)
  const p=await wait('RC24 actual menu hit '+label,()=>cdp.eval(`(()=>{const e=${item};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;window.__wdLayoutMenuWitness=null;e.addEventListener('click',v=>{window.__wdLayoutMenuWitness={trusted:v.isTrusted,exact:e.contains(v.target),label:e.textContent.trim()}},{capture:true,once:true});return {x,y}})()`))
  await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0})
  await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  assert.deepEqual(await wait('RC24 trusted menu click '+label,()=>cdp.eval('window.__wdLayoutMenuWitness')),{trusted:true,exact:true,label})
 }
 async function newPeers(before,count,credentialFree){
  const submitted=[] // Only safe prompt observations, never password evidence
  await wait('RC24 fixture initializes prompt observer',()=>cdp.eval(`(window.__wdLayoutAuthPrompts=new WeakSet(),true)`))
  const result=await wait('RC24 exact new authenticated loopback peers '+count,async()=>{
   const fresh=(await connections()).filter(s=>!before.includes(s))
   assert.ok(fresh.length<=count,'RC24 unexpected duplicate loopback connection')
   if(credentialFree){
    const p=await cdp.eval(`(()=>{const e=[...document.querySelectorAll('ngb-modal-window.show input[type=password]')].at(-1);if(!e||window.__wdLayoutAuthPrompts.has(e))return null;const remember=e.closest('ngb-modal-window')?.querySelector('checkbox input[type=checkbox]');if(!remember||remember.checked||e.value)throw Error('RC24 auth prompt not credential-free');const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;e.focus();if(document.activeElement!==e)return null;window.__wdLayoutAuthPrompts.add(e);return {rememberUnchecked:true,empty:true}})()`)
    if(p){submitted.push(p);evidence.prompts++;await cdp.call('Input.insertText',{text:password});await key('Enter','Enter',13);await delay(150)}
   }
   const peers=(await status())?.sessions??{}
   return fresh.length===count&&fresh.every(s=>s.startsWith('A')&&peers[s]?.events?.includes('password-auth')&&peers[s]?.events?.includes('ready-sent')&&peers[s]?.rx>=3&&!peers[s]?.closed)?fresh:null
  },45000)
  assert.equal(submitted.length,credentialFree?count:0,'expected exact native credential-free prompt for each peer')
  for(const p of result)await exact(p,Buffer.alloc(0))
  return result
 }
 async function openLayout(value){
  await menu('View',menuTitle)
  await wait('RC24 actual NgbModal and autofocus',()=>cdp.eval(`!!(${modal})&&(${modal})?.closest('ngb-modal-window')?.classList.contains('show')&&document.activeElement===${input}`))
  await delay(200)
  await cdp.call('Input.insertText',{text:value})
  await wait('RC24 exact entered layout name',()=>cdp.eval(`(${input})?.value===${js(value)}`))
 }
 async function guard(peers,base){
  assert.deepEqual(await connections(),[...prior,...peers].sort())
  for(const p of peers){assert.equal((await status()).sessions[p].closed,false);await exact(p,Buffer.alloc(0))}
  for(const p of prior)await exact(p,priorTx[p])
  if(base)assert.ok((await readFile(configFile)).equals(base),'layout operation unexpectedly changed config')
 }
 async function closeRoot(peers,pinned=false){
  if(pinned){await menu('Session','Pin tab');await wait('RC24 root unpinned before explicit close',()=>cdp.eval(`!document.querySelector('tab-header.active .pin-indicator')`))}
  await menu('Session','Close tab')
  await wait('RC24 disposable peers closed',async()=>{const sessions=(await status()).sessions;return peers.every(p=>sessions[p]?.closed===true)})
  await wait('RC24 no live SSH tabs',()=>cdp.eval(`document.querySelectorAll('ssh-tab').length===0`))
 }
 // Inline password negative on ordinary original profile, after old gates.
 const negativeA=await connections();await click(launch('A'),2);const [negA]=await newPeers(negativeA,1,false);await focusS(negA)
 const beforeNegSplit=await connections();await menu('View','Split to the right');const [negB]=await newPeers(beforeNegSplit,1,false);await focusS(negB)
 const negativePeers=[negA,negB],beforeReject=await readFile(configFile)
 await openLayout(rejected);await click(save);await closeModal()
 const toast=await wait('RC24 exact inline credential refusal',()=>cdp.eval(`[...document.querySelectorAll('.toast-message')].find(e=>e.textContent.trim()==='This layout contains an inline SSH password. Use the credential store before saving a new layout.')?.textContent.trim()??null`))
 assert.ok(!toast.includes(password));assert.equal((await templateState(cdp,configFile,rejected,password)).count,0);await guard(negativePeers,beforeReject)
 evidence.negative={inlinePasswordRefused:true,zeroTX:true,configUnchanged:true,noticeContainsSecret:false}
 await closeRoot(negativePeers)
 const oldPeers=await connections()
 const freshRow=q(`.profile-row[data-saved-profile-id="${layoutProfileID}"][data-saved-profile-type="ssh"]`)
 if(!await cdp.eval(`!!(${freshRow})`)){const parent=text('profile-tree a.tree-item[data-tree-depth]',parentFolder);await cdp.eval(`(${parent})?.scrollIntoView({block:'nearest'})`);await click(parent)}
 await wait('RC24 credential-free exact saved row',()=>cdp.eval(`(${freshRow})?.querySelector('.no-wrap')?.textContent.trim()===${js(profileName)}`))
 const freshLaunch=`(${freshRow})?.querySelector('a.tree-item')`
 await cdp.eval(`(${freshLaunch})?.scrollIntoView({block:'nearest'})`)
 await wait('RC24 exact credential-free row hit',()=>cdp.eval(`(()=>{const e=${freshLaunch};if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`))
 await click(freshLaunch,2);const [p0]=await newPeers(oldPeers,1,true);await focusS(p0)
 let before=await connections();await menu('View','Split to the right');const [p1]=await newPeers(before,1,true);await focusS(p1)
 before=await connections();await menu('View','Split down');const [p2]=await newPeers(before,1,true);await focusS(p2)
 const live=[p0,p1,p2]
 const allBefore=[...oldPeers,...live].sort()
 const zero=async(base)=>{assert.deepEqual(await connections(),allBefore);for(const p of live){assert.equal((await status()).sessions[p].closed,false);await exact(p,Buffer.alloc(0))}for(const p of oldPeers)await exact(p,priorTx[p]??Buffer.alloc(0));if(base)assert.ok((await readFile(configFile)).equals(base))}
 const geometry=async peers=>cdp.eval(`(()=>{const all=[...document.querySelectorAll('tab-body.active ssh-tab')].filter(e=>e.getClientRects().length);if(all.length!==3)return null;const box=e=>{const b=e.getBoundingClientRect();return {x:b.x,y:b.y,w:b.width,h:b.height}};const rows=all.map(e=>({peer:e.querySelector('.xterm-rows')?.textContent.match(/WD_RX_(A[0-9]+)_/)?.[1]??null,...box(e)}));if(new Set(rows.map(r=>r.peer)).size!==3||!rows.every(r=>${js(peers)}.includes(r.peer)))return null;rows.sort((a,b)=>a.x-b.x||a.y-b.y);return rows})()`)
 const nested=g=>g&&g.length===3&&g.every(v=>Math.min(v.w,v.h)>50)&&g[0].x+g[0].w/2<g[1].x&&Math.abs(g[1].x-g[2].x)<3&&g[1].y+g[1].h/2<g[2].y
 const original=await wait('RC24 actual three-pane nested horizontal/vertical geometry',async()=>{const g=await geometry(live);return nested(g)?g:null})
 assert.deepEqual(original.map(g=>g.peer),live)
 const rootShape=await wait('RC24 real ordinary recovery token has nested root',()=>cdp.eval(`(()=>{${shapeExpr};const tokens=JSON.parse(localStorage.tabsRecovery??'[]');const t=tokens.find(t=>t.type==='app:split-tab'&&t.children?.length===2&&t.children[1]?.type==='app:split-tab'&&t.children[0]?.profile?.id===${js(layoutProfileID)});return t?shape(t):null})()`),20000)
 assert.equal(rootShape.orientation,'h');assert.equal(rootShape.children[1].orientation,'v')
 assert.deepEqual([rootShape.children[0].id,...rootShape.children[1].children.map(l=>l.id)],[layoutProfileID,layoutProfileID,layoutProfileID])
 assert.ok(rootShape.ratios.every(v=>Number.isFinite(v)&&v>0)&&rootShape.children[1].ratios.every(v=>Number.isFinite(v)&&v>0))
 await menu('Session','Pin tab');await wait('RC24 active split root pinned',()=>cdp.eval(`!!document.querySelector('tab-header.active .pin-indicator')`))
 const activeBefore=await focused();assert.equal(activeBefore,p2)
 const stableProof=async(base)=>{await zero(base);assert.equal(await focused(),activeBefore);assert.equal(await cdp.eval(`!!document.querySelector('tab-header.active .pin-indicator')`),true);assert.ok(nested(await geometry(live)))}
 const stableConfig=await readFile(configFile)
 const rxBefore=Object.fromEntries(await Promise.all(live.map(async p=>[p,await rx(p)])))
 // The actual modal never writes or transmits while held/chord remains.
 async function focus(expr){await wait('RC24 exact local control focus',()=>cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.focus();return document.activeElement===e})()`))}
 const specs={Escape:{key:'Escape',code:'Escape',windowsVirtualKeyCode:27},Enter:{key:'Enter',code:'Enter',windowsVirtualKeyCode:13},Space:{key:' ',code:'Space',windowsVirtualKeyCode:32}}
 async function watchKeys(){
  await cdp.eval(`(()=>{window.__wdLayoutKeys=[];const f=e=>{if(['Escape','Enter',' '].includes(e.key))window.__wdLayoutKeys.push({type:e.type,key:e.key,trusted:e.isTrusted,repeat:e.repeat,target:e.target?.closest('save-layout-modal')?'modal':e.target?.matches('.xterm-helper-textarea')?'terminal':'other'})};if(window.__wdLayoutKeyObserver){for(const t of ['keydown','keyup'])window.removeEventListener(t,window.__wdLayoutKeyObserver,true)}window.__wdLayoutKeyObserver=f;for(const t of ['keydown','keyup'])window.addEventListener(t,f,true);return true})()`)
 }
 const down=(k,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',...specs[k],autoRepeat:repeat})
 const up=k=>cdp.call('Input.dispatchKeyEvent',{type:'keyUp',...specs[k]})
 async function assertHeld(){await delay(120);assert.equal(await isOpen(),true);assert.equal((await state()).count,0);await zero(stableConfig)}
 async function saveWitness(label){const events=await cdp.eval('window.__wdLayoutKeys');assert.ok(events.length>=4&&events.every(e=>e.trusted),'RC24 real trusted closing key witness missing');evidence.keys.push({label,events})}
 // Genuine native BrowserWindow blur is required, not a fabricated JS event.
 await openLayout(cancelled);await focus(input);await watchKeys();await down('Enter')
 await cdp.eval(`(()=>{window.__wdLayoutBlur=null;window.addEventListener('blur',e=>window.__wdLayoutBlur={trusted:e.isTrusted},{once:true});require('@electron/remote').getCurrentWindow().blur();return true})()`)
 const blur=await wait('RC24 actual native trusted window blur',()=>cdp.eval('window.__wdLayoutBlur?.trusted?window.__wdLayoutBlur:null'),8000)
 await cdp.eval(`require('@electron/remote').getCurrentWindow().focus();true`);await wait('RC24 native foreground restored',()=>cdp.eval('document.hasFocus()&&require("@electron/remote").getCurrentWindow().isFocused()'));await focus(input)
 await down('Escape');await up('Escape');await assertHeld();await down('Enter',true);await up('Enter');await assertHeld();await saveWitness('Enter-blur-Escape');await key('Escape','Escape',27);await closeModal();await stableProof(stableConfig)
 evidence.nativeBlur=blur
 // Other held chord and real terminal focus race: use actual xterm textarea.
 await openLayout(cancelled);await focus(save);await watchKeys();await down('Space');await down('Escape');await up('Escape');await assertHeld();await down('Space',true);await up('Space');await assertHeld();await saveWitness('Space-Escape');await key('Escape','Escape',27);await closeModal();await stableProof(stableConfig)
 await openLayout(cancelled);await focus(input);await watchKeys();await down('Enter');await focusTextarea(p2)
 assert.equal(await cdp.eval(`document.activeElement===((${pane(p2)})?.querySelector('.xterm-helper-textarea'))`),true)
 await down('Enter',true);await up('Enter');await assertHeld();await focus(input);await down('Escape');await up('Escape');await closeModal();await saveWitness('held-Enter-outside-terminal');await stableProof(stableConfig)
 // Cancel via mouse while held is blocked, then a trusted release permits cancel.
 await openLayout(cancelled);await focus(input);await watchKeys();await down('Escape');await click(cancel);await assertHeld();await down('Escape',true);await up('Escape');await assertHeld();await focus(cancel);await key('Enter','Enter',13);await closeModal();await saveWitness('held-Escape-mouse-cancel');await stableProof(stableConfig)
 await openLayout(name);await focus(folder)
 const groups=await cdp.eval(`[...(${folder}).options].map(e=>({value:e.value,label:e.textContent.trim()}))`)
 const option=groups.find(v=>v.value===layoutFolderID);assert.deepEqual(option,{value:layoutFolderID,label:parentFolder+' / '+childFolder})
 // Actual native-select Home + ArrowDown traversal, no DOM change dispatch.
 await key('Home','Home',36);const steps=groups.findIndex(v=>v.value===layoutFolderID)
 for(let i=0;i<steps;i++)await key('ArrowDown','ArrowDown',40)
 await wait('RC24 exact nested destination selected',()=>cdp.eval(`(${folder})?.value===${js(layoutFolderID)}`))
 await focus(save);await watchKeys();await down('Enter');await assertHeld();await up('Enter');await closeModal()
 const saved=await wait('RC24 exact real persisted layout DTO',async()=>{const v=await state();return v.count===1?v:null})
 assert.equal(saved.type,'split-layout');assert.equal(saved.group,layoutFolderID);assert.equal(saved.name,name);assert.match(saved.id,/^split-layout:custom:/);assert.deepEqual(saved.shape,rootShape)
 assert.equal(saved.hasInlinePassword,false);assert.equal(saved.hasHistory,false);assert.equal(saved.hasSecret,false);assert.equal(saved.sourceProfiles.length,3)
 for(const p of saved.sourceProfiles)assert.deepEqual(p,{id:layoutProfileID,host:'127.0.0.1',port:(await status()).ports.A,auth:'password'})
 await stableProof();await wait('RC24 RX progressed on all three while modal used',async()=>{for(const p of live)if(await rx(p)<=rxBefore[p])return false;return true})
 evidence.initial={saved,geometry:original,active:p2,pinned:true,rxContinued:true,zeroTX:true,noAutoConnections:true,folder:layoutFolderID}
 await shot('rc24-native-saved-layout.png')
 // A live resize followed by an ordinary config save cannot mutate the
 // already-saved template's ratio array. Save two actual sidebar toggles.
 await command('Increase horizontal split size')
 const changed=await wait('RC24 actual live geometry changed after save',async()=>{const g=await geometry(live);return nested(g)&&Math.abs(g[0].w-original[0].w)>3?g:null})
 const configAtSave=await readFile(configFile)
 await menu('View','Session tree');await wait('RC24 actual sidebar hidden',()=>cdp.eval('!document.querySelector("profile-tree")'))
 await wait('RC24 ordinary configuration write after live resize',async()=>!(await readFile(configFile)).equals(configAtSave))
 assert.deepEqual(await state(),saved)
 await menu('View','Session tree');await wait('RC24 actual sidebar restored',()=>cdp.eval('!!document.querySelector("profile-tree")'))
 assert.deepEqual(await state(),saved)
 evidence.initial.changedGeometry=changed;evidence.initial.snapshotIndependentAfterConfigSave=true
 await closeRoot(live,true);const afterClose=await connections()
 // Open exact saved layout row only with deliberate double-click; success
 // requires actual 3 independent new loopback peers, no automatic opens.
 const nestedRow=q(`.profile-row[data-saved-profile-id="${saved.id}"][data-saved-profile-type="split-layout"]`)
 if(!await cdp.eval(`!!(${nestedRow})`)){const group=text('profile-tree a.tree-item[data-tree-depth]',childFolder);await cdp.eval(`(${group})?.scrollIntoView({block:'nearest'})`);await click(group)}
 const savedLaunch=`(${nestedRow})?.querySelector('a.tree-item')`
 await wait('RC24 exact saved template row',()=>cdp.eval(`(${nestedRow})?.querySelector('.no-wrap')?.textContent.trim()===${js(name)}`))
 await cdp.eval(`(${savedLaunch})?.scrollIntoView({block:'nearest'})`)
 await wait('RC24 exact saved template row hit',()=>cdp.eval(`(()=>{const e=${savedLaunch};if(!e)return false;const r=e.getBoundingClientRect();return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})()`))
 await click(savedLaunch);await delay(250);assert.deepEqual(await connections(),afterClose)
 await click(savedLaunch,2);const restored=await newPeers(afterClose,3,true)
 const restoredGeometry=await wait('RC24 genuinely recovered nested layout geometry',async()=>{const g=await geometry(restored);return nested(g)?g:null})
 for(let i=0;i<3;i++)for(const field of ['x','y','w','h'])assert.ok(Math.abs(restoredGeometry[i][field]-original[i][field])<5,'RC24 restored geometry differs from original saved arrangement')
 assert.equal(await cdp.eval(`!!document.querySelector('tab-header.active .pin-indicator')`),false,'saved layout should open a fresh unpinned root')
 assert.deepEqual(await state(),saved);for(const p of restored)await exact(p,Buffer.alloc(0))
 // Positive deliberate terminal byte exactly one selected new peer.
 const deliberate=restoredGeometry[2].peer;await focusTextarea(deliberate);await keyLetter('z');await exact(deliberate,Buffer.from('z'))
 for(const p of restored.filter(p=>p!==deliberate))await exact(p,Buffer.alloc(0))
 for(const p of afterClose)await exact(p,priorTx[p]??Buffer.alloc(0))
 evidence.restored={geometry:restoredGeometry,peerCount:restored.length,actualNewPeers:true,onlyExplicitLaunch:true,noWrongTX:true,positiveByte:'7a',sameSnapshot:true,unpinnedFreshRoot:true}
 await shot('rc24-native-saved-layout-restored.png');await closeRoot(restored);assert.deepEqual(await state(),saved)
 await wait('RC24 ordinary recovery state empty after all exact roots closed',()=>cdp.eval(`JSON.parse(localStorage.tabsRecovery??'[]').length===0`))
 return evidence
}

// Native full-process restart proves the saved profile survives in the exact
// isolated portable config. Existing fixture stops peers before the restart,
// so do not manufacture a new live recovery or claim connected restart.
export async function verifyRC24SavedLayoutAfterRestart(cdp,{configFile,password,evidence,poll}){
 const saved=evidence.initial.saved
 const persisted=await templateState(cdp,configFile,evidence.name,password);assert.deepEqual(persisted,saved)
 const row=await poll(()=>cdp.eval(`(()=>{const e=[...document.querySelectorAll('.profile-row[data-saved-profile-type="split-layout"]')].find(e=>e.dataset.savedProfileId===${js(saved.id)});return e?.querySelector('.no-wrap')?.textContent.trim()===${js(evidence.name)}?{id:e.dataset.savedProfileId,type:e.dataset.savedProfileType,name:e.querySelector('.no-wrap').textContent.trim()}:null})()`),20000)
 assert.equal(await cdp.eval('document.querySelectorAll("ssh-tab,serial-tab").length'),0)
 return {...row,actualNewProcess:true,exactSnapshot:true,noAutoSession:true}
}
