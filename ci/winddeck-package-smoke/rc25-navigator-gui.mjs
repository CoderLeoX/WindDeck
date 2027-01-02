import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'

const catalogName='ZZZ-WD-RC25-CATALOG'
const catalogId='wd-rc25-navigator-catalog'
const serialId='serial:custom:wd-rc25-navigator-serial'
const name=n=>'ZZZ-RC25-CATALOG-'+String(n).padStart(3,'0')
const catalogProfileId=n=>'ssh:custom:wd-rc25-navigator-'+String(n).padStart(3,'0')
const opener='.workspace-address-navigator'
const modal='workspace-session-navigator-modal'
const rows=modal+' .workspace-navigator-row'
const search='#workspace-navigator-search'
const scope='#workspace-navigator-scope'
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))

// Disposable CI config only: 205 saved entries and a deliberately unopened serial
// profile. Existing same-title A/B synthetic peers remain the only live endpoints.
export function seedRC25NavigatorProfiles(profiles,groups){
 const a=profiles.find(p=>p.id==='ssh:custom:wd-rc8-A')
 assert.ok(a?.options?.port)
 groups.push({id:catalogId,name:catalogName})
 profiles.push({id:serialId,name:'ZZ-RC25-SERIAL-NO-CONNECT',group:'wd-rc8-A',type:'serial',options:{port:'COM192',baudRate:115200}})
 for(let n=0;n<205;n++)profiles.push({id:catalogProfileId(n),name:name(n),group:catalogId,type:'ssh',disableDynamicTitle:true,options:{host:'127.0.0.1',port:a.options.port,user:a.options.user,auth:'password',reuseSession:false}})
}

// Setup only, before all pre-existing interaction gates, so the synthetic catalog
// does not alter their physical sidebar hit geometry.
export async function prepareRC25NavigatorCatalog(cdp,{wait,click,text}){
 const group=text('profile-tree a.tree-item[data-tree-depth]',catalogName)
 await wait('RC25 catalog group exists',()=>cdp.eval('!!('+group+')'))
 await cdp.eval('('+group+').scrollIntoView({block:"nearest"})')
 if(await cdp.eval('('+group+').getAttribute("aria-expanded")==="true"')) await click(group)
 await wait('RC25 catalog initially collapsed',()=>cdp.eval('('+group+').getAttribute("aria-expanded")==="false"'))
 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
}

export async function verifyRC25Navigator(cdp,ctx){
 const {wait,click,key,keyLetter,command,status,connections,tx,ready,focusS,focusTextarea,focused,launch,select,q,text,shot,configFile,progress,app,run}=ctx
 const out={scopeCounts:{},actions:{},keyboard:{},checks:{}}
 progress?.(out)
 const js=JSON.stringify
 const snapshot=async()=>Object.fromEntries(Object.entries((await status()).sessions).map(([id,value])=>[id,Buffer.from(value.tx??'','base64').toString('hex')]))
 const connected=await connections()
 assert.ok(Object.values((await status()).sessions).every(s=>s.closed),'old synthetic peers should be closed')
 async function openFresh(label){
  const before=await connections()
  await click(launch(label),2)
  const id=await wait('RC25 explicit fresh '+label,async()=>{const x=(await connections()).filter(p=>!before.includes(p));return x.length===1&&x[0].startsWith(label)?x[0]:null})
  await ready(id);await focusS(id);return id
 }
 // Prior native gates may have collapsed fixture groups. Expand the two
 // known saved groups explicitly and return to the top before new sessions.
 for(const label of ['A','B']){
  const g=text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-'+label)
  await cdp.eval('('+g+').scrollIntoView({block:"nearest"})')
  if(await cdp.eval('('+g+').getAttribute("aria-expanded")==="false"'))await click(g)
  await wait('RC25 fixture group open '+label,()=>cdp.eval('('+g+').getAttribute("aria-expanded")==="true"'))
 }
 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
 const a=await openFresh('A'),b=await openFresh('B')
 await select('A',a);await focusTextarea(a);await focusS(a)
 const allIds=await connections()
 assert.deepEqual(allIds.filter(id=>!connected.includes(id)).sort(),[a,b].sort())
 const beforeTx=await snapshot()
 const beforeConfig=await readFile(configFile)
 const beforeCollapse=await cdp.eval('localStorage.profileGroupCollapsed')
 const isOpen=()=>cdp.eval('!!document.querySelector('+js(modal)+')')
 // A detached modal's old hidden/finally cleanup still owns its launcher for
 // a turn. The actual Angular fixture proved 40/40 detaches before release,
 // with two ignored immediate trusted clicks in twenty repetitions. Wait for
 // ordinary UI clearance and a stable real hit before the single positive click;
 // never retry a dispatched click or bypass any held-key refusal below.
 const open=async()=>{
  const sample=begin=>cdp.eval(`(()=>{const e=document.querySelector(${js(opener)});if(!e||!e.isConnected||e.disabled||e.closest('[inert]')||!e.getClientRects().length||document.querySelector('ngb-modal-window,ngb-modal-backdrop'))return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;if(!e.contains(document.elementFromPoint(x,y)))return null;if(${begin})window.__wdNavigatorOpenerCandidate=e;return {same:window.__wdNavigatorOpenerCandidate===e,x,y,w:r.width,h:r.height}})()`)
  const observed=await wait('exact stable modal-free Browse sessions launcher',async()=>{
   const before=await sample(true);if(!before?.same)return null
   const started=Date.now()
   await cdp.call('Input.dispatchMouseEvent',{x:before.x,y:before.y,type:'mouseMoved',button:'none',buttons:0});await delay(120)
   const after=await sample(false);if(!after?.same||Date.now()-started<100||['x','y','w','h'].some(k=>Math.abs(before[k]-after[k])>=.5))return null
   return {before,after,stableMs:Date.now()-started}
  })
  const p=observed.after
  assert.equal(await cdp.eval(`(()=>{const e=document.querySelector(${js(opener)});if(!e||e!==window.__wdNavigatorOpenerCandidate||!e.isConnected||e.disabled||e.closest('[inert]')||document.querySelector('ngb-modal-window,ngb-modal-backdrop'))return false;const r=e.getBoundingClientRect();if(Math.abs(r.x+r.width/2-${p.x})>=.5||Math.abs(r.y+r.height/2-${p.y})>=.5||!e.contains(document.elementFromPoint(${p.x},${p.y})))return false;window.__wdNavigatorClick=null;e.addEventListener('click',ev=>{window.__wdNavigatorClick={trusted:ev.isTrusted,exact:e.contains(ev.target),button:ev.button}},{capture:true,once:true});return true})()`),true)
  await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mousePressed',button:'left',buttons:1,clickCount:1})
  await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  const trusted=await wait('actual trusted exact Browse sessions launcher click',()=>cdp.eval('window.__wdNavigatorClick'))
  assert.deepEqual(trusted,{trusted:true,exact:true,button:0})
  out.openReadiness??=[];out.openReadiness.push({...observed,trusted})
  await wait('actual Browse sessions modal',isOpen);await wait('RC25 search initial focus',()=>cdp.eval('document.activeElement===document.querySelector('+js(search)+')'))
 }
 const close=async()=>{await key('Escape','Escape',27);await wait('Browse sessions closed',async()=>!(await isOpen()))}
 const describe=()=>cdp.eval('[...document.querySelectorAll('+js(rows)+')].map(e=>({title:e.querySelector(".open-finder-title")?.textContent.trim(),detail:e.querySelector(".open-finder-detail")?.textContent.trim(),action:e.querySelector(".text-bg-primary")?.textContent.trim(),active:e.getAttribute("aria-current")==="true",disabled:e.disabled}))')
 const filter=async value=>{
  await click(q(search));await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
  if(value)await cdp.call('Input.insertText',{text:value})
  await wait('filter value '+value,()=>cdp.eval('document.querySelector('+js(search)+')?.value==='+js(value)))
 }
 const chooseScope=async value=>{
  const index=['folder','level','protocol','all'].indexOf(value)
  await cdp.eval('document.querySelector('+js(scope)+').focus()')
  await key('Home','Home',36)
  for(let i=0;i<index;i++)await key('ArrowDown','ArrowDown',40)
  await wait('native scope '+value,()=>cdp.eval('document.querySelector('+js(scope)+')?.value==='+js(value)))
 }
 const matching=async()=>cdp.eval('[...document.querySelectorAll('+js(modal+' [role=status]')+')].map(e=>e.textContent.trim()).find(t=>/^[0-9]+ matching sessions$/.test(t))')
 const uniqueRow=({title,detail,action})=>'[...document.querySelectorAll('+js(rows)+')].filter(e=>e.querySelector(".open-finder-title")?.textContent.trim()==='+js(title)+'&&e.querySelector(".open-finder-detail")?.textContent.includes('+js(detail)+')&&e.querySelector(".text-bg-primary")?.textContent.trim()==='+js(action)+').length===1?[...document.querySelectorAll('+js(rows)+')].find(e=>e.querySelector(".open-finder-title")?.textContent.trim()==='+js(title)+'&&e.querySelector(".open-finder-detail")?.textContent.includes('+js(detail)+')&&e.querySelector(".text-bg-primary")?.textContent.trim()==='+js(action)+'):null'
 const savedRow=id=>q('.profile-row[data-saved-profile-id="'+id+'"]')
 const locateWitness=async id=>wait('actual saved row visible '+id,()=>cdp.eval('(()=>{const a='+savedRow(id)+',t=document.querySelector("profile-tree .profile-tree");if(!a||!t)return null;const r=a.getBoundingClientRect(),b=t.getBoundingClientRect();return r.top>=b.top-1&&r.bottom<=b.bottom+1&&a.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))?{id:a.dataset.savedProfileId,type:a.dataset.savedProfileType}:null})()'))
 const noTx=async label=>{await delay(200);assert.deepEqual(await connections(),allIds,label+' unexpectedly connected');assert.deepEqual(await snapshot(),beforeTx,label+' unexpectedly sent terminal bytes')}
 await open()
 const folder=await describe()
 assert.equal(folder.length,3)
 assert.equal(folder.filter(x=>x.action==='Focus'&&x.active).length,1)
 assert.equal(folder.filter(x=>x.detail.includes('COM192')&&x.action==='Locate').length,1)
 out.scopeCounts.folder=folder
 await chooseScope('level')
 assert.equal((await describe()).length,200)
 out.scopeCounts.level=await matching()
 await chooseScope('protocol')
 const protocol=await describe()
 assert.equal(protocol.length,200);assert.ok(protocol.every(x=>x.detail.startsWith('ssh')))
 out.scopeCounts.protocol=await matching()
 await chooseScope('all')
 const all=await describe();assert.equal(all.length,200)
 const count=Number((await matching())?.split(' ')[0]);assert.ok(count>200)
 assert.equal(await cdp.eval('document.querySelector('+js(modal)+').textContent.includes("Showing the first 200 matches.")'),true)
 out.scopeCounts.all={count,rendered:all.length}
 await filter(name(204));await wait('last catalog entry uniquely found',async()=>{const x=await describe();return x.length===1&&x[0].title===name(204)&&x[0].action==='Locate'})
 await click(uniqueRow({title:name(204),detail:catalogName,action:'Locate'}))
 await wait('Locate closed modal',async()=>!(await isOpen()))
 out.actions.catalog=await locateWitness(catalogProfileId(204));await focusS(a);await noTx('catalog Locate')
 assert.equal(await cdp.eval('localStorage.profileGroupCollapsed'),beforeCollapse)
 assert.ok((await readFile(configFile)).equals(beforeConfig),'Locate persisted configuration')
 // Exact B saved profile remains a distinct Locate action even though both live
 // tabs have the same title. It never opens a duplicate SSH session.
 await open();await chooseScope('all');await filter('WD-RC8-GROUP-B')
 const bRows=await describe();assert.equal(bRows.filter(x=>x.title==='WD-RC8-SAME'&&x.action==='Locate').length,1)
 await click(uniqueRow({title:'WD-RC8-SAME',detail:'WD-RC8-GROUP-B',action:'Locate'}))
 await wait('saved B Locate closed',async()=>!(await isOpen()))
 out.actions.savedB=await locateWitness('ssh:custom:wd-rc8-B');await focusS(a);await noTx('same-title saved B')
 await open();await filter('COM192');await click(uniqueRow({title:'ZZ-RC25-SERIAL-NO-CONNECT',detail:'COM192',action:'Locate'}))
 await wait('saved serial Locate closed',async()=>!(await isOpen()))
 out.actions.serial=await locateWitness(serialId);await focusS(a);await noTx('serial Locate-only')
 await open();await chooseScope('all');await filter('WD-RC8-GROUP-B')
 await click(uniqueRow({title:'WD-RC8-SAME',detail:'WD-RC8-GROUP-B',action:'Focus'}))
 await wait('live B Focus closes modal',async()=>!(await isOpen()));await focusS(b);await noTx('same-title live B');out.actions.liveB=b
 // Filtered session tree: saved Locate is disabled without clearing the user's
 // filter, whereas exact live navigation remains available.
 const treeFilter='profile-tree input[placeholder="Search sessions"]'
 await click(q(treeFilter));await cdp.call('Input.insertText',{text:'WD-RC8-SAME'})
 await open();await filter('WD-RC8-GROUP-B')
 const filtered=await describe();assert.ok(filtered.some(x=>x.action==='Locate'&&x.disabled));assert.ok(filtered.some(x=>x.action==='Focus'&&!x.disabled));await close()
 assert.equal(await cdp.eval('document.querySelector('+js(treeFilter)+').value'),'WD-RC8-SAME')
 await click(q(treeFilter));await key('a','KeyA',65,2);await key('Backspace','Backspace',8)
 out.checks.filterPreserved=true
 const layout=q('.workspace-layout-menu button.workspace-menu-button')
 const treeToggle=text('.workspace-layout-menu .dropdown-menu.show button','Session tree')
 await click(layout);await click(treeToggle);await wait('RC25 tree hidden',()=>cdp.eval('!document.querySelector("profile-tree")'))
 await open();await filter('WD-RC8-GROUP-B')
 const hidden=await describe();assert.ok(hidden.some(x=>x.action==='Locate'&&x.disabled));assert.ok(hidden.some(x=>x.action==='Focus'&&!x.disabled));await close()
 await click(layout);await click(treeToggle);await wait('RC25 tree restored',()=>cdp.eval('!!document.querySelector("profile-tree")'))
 out.checks.hiddenLocateDisabled=true
 const physical=async(type,k,code,num,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type,key:k,code,windowsVirtualKeyCode:num,autoRepeat:repeat})
 const downX=repeat=>physical('rawKeyDown','x','KeyX',88,repeat)
 const upX=()=>physical('keyUp','x','KeyX',88)
 for(const action of ['escape','mouse']){
  await open();await downX(false)
  if(action==='escape')await key('Escape','Escape',27);else await click(text(modal+' button','Cancel'))
  assert.equal(await isOpen(),true,'held printable must prevent close')
  await focusTextarea(b);await downX(true);await upX()
  await noTx('held printable '+action)
  await cdp.eval('document.querySelector('+js(search)+').focus()');await close()
  out.keyboard[action]=true
 }
 // Even if an asynchronous terminal focus lands inside xterm while the modal
 // owns a physical key, repeat/release must stay local to that key.
 await cdp.eval('document.querySelector('+js(opener)+').focus()')
 await downX(false);await key('Enter','Enter',13);assert.equal(await isOpen(),false)
 await click(q(opener));assert.equal(await isOpen(),false)
 await focusTextarea(b);await downX(true);await upX();await noTx('held launcher key')
 await cdp.eval('document.querySelector('+js(opener)+').focus()');await key('Enter','Enter',13)
 await wait('fresh launcher Enter opens',isOpen);await close()
 out.keyboard.launcher=true
 // Positive terminal route after released quarantine: only exact selected B.
 await focusTextarea(b);const prior=await tx(b);await keyLetter('v')
 await wait('deliberate terminal byte',async()=>{const x=await tx(b);return x.length>=prior.length+1})
 await delay(200);const expected={...beforeTx,[b]:beforeTx[b]+'76'}
 assert.deepEqual(await snapshot(),expected);assert.deepEqual(await connections(),allIds)
 out.checks.noUnintendedTX=true;out.checks.noDuplicateConnections=true;out.actions.deliberate={peer:b,hex:'76'}
 await shot('rc25-native-session-navigator.png')

 // RC34 explicitly launch exact saved SSH, separate from Focus/Locate.
 // All earlier no-connect/no-TX assertions remain unchanged.
 const recentBefore=await cdp.eval('localStorage.recentProfiles??null')
 const configBeforeConnect=await readFile(configFile)
 const targetPort=(await status()).ports.A,endpoint='ssh://127.0.0.1:'+targetPort
 const connectButton=`(${uniqueRow({title:'WD-RC8-SAME',detail:'WD-RC8-GROUP-A',action:'Locate'})})?.parentElement?.querySelector('button.workspace-navigator-connect')`
 const native=async action=>{
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc34-navigator-connect-native.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Endpoint',endpoint,'-Group','A','-Action',action],{windowsHide:true,timeout:25000})
  const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.defaultCancel&&r.matchingDisclosure&&r.matchingEndpoint);return r
 }
 const openConnect=async()=>{
  await open();await chooseScope('all');await filter('WD-RC8-GROUP-A')
  const button=await wait('unique exact saved A Connect action',()=>cdp.eval(`(()=>{const b=${connectButton};return b&&!b.disabled&&b.textContent.trim()==='Connect saved SSH'?{label:b.getAttribute('aria-label')}:null})()`))
  assert.ok(button.label.includes('WD-RC8-SAME')&&button.label.includes('127.0.0.1:'+targetPort))
  await click(connectButton);await wait('explicit Connect dismissed navigator before native confirmation',async()=>!(await isOpen()))
 }
 await open();await chooseScope('all');await filter('COM192')
 assert.equal(await cdp.eval(`document.querySelectorAll('${modal} .workspace-navigator-connect').length`),0,'Serial row incorrectly exposes Connect')
 await close();assert.deepEqual(await snapshot(),expected);assert.deepEqual(await connections(),allIds)
 await openConnect();const inspected=await native('Inspect');assert.deepEqual(await connections(),allIds);assert.deepEqual(await snapshot(),expected)
 const cancelled=await native('Cancel');await delay(300);assert.deepEqual(await connections(),allIds);assert.deepEqual(await snapshot(),expected)
 assert.ok((await readFile(configFile)).equals(configBeforeConnect));assert.equal(await cdp.eval('localStorage.recentProfiles??null'),recentBefore)
 await focusS(b);await openConnect();const accepted=await native('Connect')
 const fresh=await wait('exact saved A endpoint establishes one new real SSH connection',async()=>{const diff=(await connections()).filter(x=>!allIds.includes(x));return diff.length===1&&diff[0].startsWith('A')?diff[0]:null})
 await ready(fresh);await focusS(fresh)
 assert.deepEqual(await connections(),[...allIds,fresh].sort())
 assert.deepEqual(await snapshot(),{...expected,[fresh]:''},'saved Connect unexpectedly sends bytes or changes existing peer')
 assert.equal(await cdp.eval('localStorage.recentProfiles??null'),recentBefore,'saved Connect appended Recent profile')
 assert.ok((await readFile(configFile)).equals(configBeforeConnect),'saved Connect changed config')
 await command('Close focused pane');await wait('exact new saved-session peer closed',async()=>(await status()).sessions[fresh].closed)
 assert.deepEqual(await snapshot(),{...expected,[fresh]:''})
 out.rc34SavedConnect={pass:true,serialNoConnect:true,inspected,cancelled,accepted,newPeer:fresh,exactEndpoint:endpoint,originalPeersUnchanged:true,noRecent:true,configUnchanged:true,zeroTX:true}
 await shot('rc34-native-saved-connect.png')

 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
 for(const [label,id] of [['A',a],['B',b]]){await select(label,id);await focusTextarea(id);await focusS(id);await command('Close focused pane');await wait('RC25 explicit peer closed '+id,async()=>(await status()).sessions[id]?.closed===true)}
 await wait('all RC25 peers closed',async()=>Object.values((await status()).sessions).every(s=>s.closed))
 out.checks.closed=true
 return out
}
