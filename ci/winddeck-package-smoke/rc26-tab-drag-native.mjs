import assert from 'node:assert/strict'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const js=JSON.stringify
const strip='.tab-bar .tabs'
const headers=strip+' > tab-header'
const ids={A:'ssh:custom:wd-rc8-A',B:'ssh:custom:wd-rc8-B'}

// Trusted Chromium/CDP pointer interaction on the installed app, CDK's real
// drag preview/placeholder, exact session identities, no internal mutations.
export async function verifyRC26TabDrag(cdp,ctx){
 const {wait,click,keyLetter,command,status,connections,tx,ready,focusS,focusTextarea,launch,q,text,shot,progress}=ctx
 const out={checks:{},gestures:[],orders:[]};progress?.(out)
 const old=await connections()
 assert.ok(Object.values((await status()).sessions).every(s=>s.closed),'prior disposable peers must be closed')
 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
 for(const label of ['A','B']){
  const g=text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-'+label)
  await cdp.eval('('+g+').scrollIntoView({block:"nearest"})')
  if(await cdp.eval('('+g+').getAttribute("aria-expanded")==="false"'))await click(g)
 }
 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
 const open=async label=>{
  const before=await connections();await click(launch(label),2)
  const peer=await wait('RC26 explicit fresh '+label,async()=>{const added=(await connections()).filter(s=>!before.includes(s));return added.length===1&&added[0].startsWith(label)?added[0]:null})
  await ready(peer);await focusS(peer);return peer
 }
 const a=await open('A'),b=await open('B'),c=await open('A')
 const expectedPeers=[a,b,c],all=await connections()
 assert.deepEqual(all.filter(s=>!old.includes(s)).sort(),[...expectedPeers].sort())
 const snapshots=async()=>Object.fromEntries(Object.entries((await status()).sessions).map(([id,v])=>[id,Buffer.from(v.tx??'','base64').toString('hex')]))
 const beforeTX=await snapshots()
 const modalMenu=q('.workspace-layout-menu button.workspace-menu-button')
 const location=async side=>{
  await click(modalMenu);await click(q('.workspace-layout-menu .dropdown-menu.show button[aria-label="Tabs: '+side+'"]'))
  const cls=side==='left'?'tabs-on-left':'tabs-on-top:not(.tabs-on-left):not(.tabs-on-right)'
  await wait('actual tabs layout '+side,()=>cdp.eval('!!document.querySelector(".content.main.'+cls+' .tab-bar")'))
 }
 await location('top')
 const initial=await wait('exact three roots',()=>cdp.eval('document.querySelectorAll('+js(headers)+').length===3'))
 assert.ok(initial)
 await cdp.eval('window.__wdRC26Anchors=[...document.querySelectorAll('+js(headers)+')];window.__wdRC26Mouse=[];window.__wdRC26MouseListener=e=>{if(e.type!=="mousemove"||e.buttons)window.__wdRC26Mouse.push({type:e.type,trusted:e.isTrusted,buttons:e.buttons,x:e.clientX,y:e.clientY})};for(const type of ["mousedown","mousemove","mouseup"])document.addEventListener(type,window.__wdRC26MouseListener,true)')
 const anchor=n=>'window.__wdRC26Anchors['+n+']'
 const order=()=>cdp.eval('[...document.querySelectorAll('+js(headers)+')].map(e=>window.__wdRC26Anchors.indexOf(e))')
 const recovery=()=>cdp.eval('(()=>{const ids=t=>t?.profile?.id?[t.profile.id]:(t?.children??[]).flatMap(ids);return JSON.parse(localStorage.tabsRecovery??"[]").map(t=>({ids:ids(t),pinned:!!t.tabPinned}))})()')
 const expectedRecovery=(order,pins=[])=>order.map(n=>({ids:[ids[n===1?'B':'A']],pinned:pins.includes(n)}))
 const verifyOrder=async(label,want,pins=[])=>{
  const actual=await wait(label+' exact mounted root order',async()=>{const x=await order();return JSON.stringify(x)===JSON.stringify(want)?x:null})
  const persisted=await wait(label+' exact recovery token order',async()=>{const x=await recovery();return JSON.stringify(x)===JSON.stringify(expectedRecovery(want,pins))?x:null},20000)
  await focusS(c);await pause(200);assert.deepEqual(await connections(),all);assert.deepEqual(await snapshots(),beforeTX)
  out.orders.push({label,actual,persisted,active:c})
 }
 const sourcePoint=async n=>wait('actual draggable name hit '+n,()=>cdp.eval('(()=>{const h='+anchor(n)+',e=h?.querySelector(".name");if(!h?.isConnected||!e)return null;const r=e.getBoundingClientRect();for(const dx of [5,9,15,r.width/2]){const x=r.left+dx,y=r.top+r.height/2;if(x>=r.right||x<0||x>=innerWidth||y<0||y>=innerHeight)continue;const hit=document.elementFromPoint(x,y);if(e.contains(hit)&&!hit.closest(".buttons"))return {x,y}}return null})()'))
 const targetPoint=async (n,direction,vertical)=>wait('actual mounted target header '+n,()=>cdp.eval('(()=>{const h='+anchor(n)+';if(!h?.isConnected)return null;const r=h.getBoundingClientRect();const x='+(!vertical?'( '+js(direction)+'==="earlier"?r.left+4:r.right-4)':'r.left+Math.min(10,r.width/2)')+',y='+(vertical?'('+js(direction)+'==="earlier"?r.top+4:r.bottom-4)':'r.top+r.height/2')+';return x>=0&&x<innerWidth&&y>=0&&y<innerHeight?{x,y}:null})()'))
 const neutral=()=>wait('actual safe outside strip noninteractive menu region',()=>cdp.eval('(()=>{const nav=document.querySelector("nav.workspace-menubar");if(!nav)return null;const r=nav.getBoundingClientRect();for(let y=r.top+3;y<r.bottom-1;y+=4)for(let x=r.left+3;x<r.right-2;x+=5){const h=document.elementFromPoint(x,y);if(h&&nav.contains(h)&&!h.closest("button,a,input,select,textarea,[role=button],.tabs,split-tab-drop-zone"))return {x,y,tag:h.tagName}}return null})()'))
 const move=async(from,to,held=true)=>{
  for(let i=1;i<=16;i++)await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'none',buttons:held?1:0,x:from.x+(to.x-from.x)*i/16,y:from.y+(to.y-from.y)*i/16})
 }
 async function gesture(label,source,target,direction,{vertical=false,outside=false,same=false}={}){
  // Anchor the exact original header before CDK creates temporary clones.
  const from=await sourcePoint(source),dest=same?from:await targetPoint(target,direction,vertical),exit=outside?await neutral():null
  await cdp.call('Input.dispatchMouseEvent',{type:'mouseMoved',button:'none',x:from.x,y:from.y})
  const hovered=await sourcePoint(source)
  assert.ok(Math.abs(hovered.x-from.x)<=2&&Math.abs(hovered.y-from.y)<=2,'hovered name hit changed')
  const eventStart=await cdp.eval('window.__wdRC26Mouse.length')
  await cdp.call('Input.dispatchMouseEvent',{type:'mousePressed',button:'left',buttons:1,clickCount:1,x:from.x,y:from.y})
  let last=from,up=false
  try{
   const first={x:from.x+(vertical?0:9),y:from.y+(vertical?9:0)}
   await move(from,first);last=first
   await wait('real CDK preview and placeholder '+label,()=>cdp.eval('!!document.querySelector(".cdk-drag-preview")&&!!document.querySelector('+js(strip+' .cdk-drag-placeholder')+')'))
   await move(first,dest);last=dest
   if(exit){await move(dest,exit);last=exit}
   await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:last.x,y:last.y});up=true
   await wait('CDK preview cleanup '+label,()=>cdp.eval('!document.querySelector(".cdk-drag-preview")&&!document.querySelector(".cdk-drag-placeholder")'))
  }finally{if(!up)await cdp.call('Input.dispatchMouseEvent',{type:'mouseReleased',button:'left',buttons:0,clickCount:1,x:last.x,y:last.y}).catch(()=>{})}
  const events=await cdp.eval('window.__wdRC26Mouse.slice('+eventStart+')')
  assert.ok(events.length>=4&&events.every(e=>e.trusted)&&events.some(e=>e.type==='mousedown'&&e.buttons===1)&&events.some(e=>e.type==='mouseup'&&e.buttons===0))
  out.gestures.push({label,source,target,vertical,outside,same,preview:true,from,dest,exit,events})
 }
 try{
  await verifyOrder('initial',[0,1,2])
  await gesture('horizontal-inactive-left',1,0,'earlier');await verifyOrder('horizontal-inactive-left',[1,0,2])
  await gesture('horizontal-outside-cancel',1,2,'later',{outside:true});await verifyOrder('horizontal-outside-cancel',[1,0,2])
  await gesture('same-slot-noop',1,1,'earlier',{same:true});await verifyOrder('same-slot-noop',[1,0,2])
  // Pin the active, exact third root through the public Session menu. Then
  // dragging the first unpinned root into pinned prefix cannot cross it.
  const session=text('nav.workspace-menubar .workspace-menu > button','Session')
  const pin=text('nav.workspace-menubar .workspace-menu .dropdown-menu.show button','Pin tab')
  await click(session);await click(pin)
  await wait('exact active root pinned',()=>cdp.eval('!!('+anchor(2)+')?.querySelector(".pin-indicator")'))
  await verifyOrder('pin-active-third',[2,1,0],[2])
  await gesture('unpinned-boundary-cancel',1,2,'earlier');await verifyOrder('unpinned-boundary-cancel',[2,1,0],[2])
  await gesture('single-pinned-boundary-cancel',2,0,'later');await verifyOrder('single-pinned-boundary-cancel',[2,1,0],[2])
  await click(session);await click(pin);await wait('unpin exact active root',()=>cdp.eval('!('+anchor(2)+')?.querySelector(".pin-indicator")'))
  await verifyOrder('unpin-before-vertical',[2,1,0])
  await location('left')
  await gesture('vertical-inactive-earlier',1,2,'earlier',{vertical:true});await verifyOrder('vertical-inactive-earlier',[1,2,0])
  await gesture('vertical-outside-cancel',1,0,'later',{vertical:true,outside:true});await verifyOrder('vertical-outside-cancel',[1,2,0])
  await location('top');await verifyOrder('restored-top',[1,2,0])
  await focusTextarea(c);await focusS(c);const prior=await tx(c);await keyLetter('v')
  await wait('deliberate exact active peer byte',async()=>(await tx(c)).length===prior.length+1)
  await pause(250);assert.deepEqual(await snapshots(),{...beforeTX,[c]:beforeTX[c]+'76'});assert.deepEqual(await connections(),all)
  out.checks={horizontal:true,outside:true,noop:true,pinnedBoundary:true,vertical:true,noUnintendedTX:true,noDuplicateConnections:true,exactRecovery:true,deliberate:{peer:c,hex:'76'}}
  await shot('rc26-native-tab-drag.png')
  for(const [n,peer] of [[0,a],[1,b],[2,c]]){
   await click(anchor(n));await focusS(peer);await command('Close focused pane');await wait('RC26 explicit peer closed '+peer,async()=>(await status()).sessions[peer]?.closed===true)
  }
  await wait('RC26 empty restored recovery',async()=>{const r=await recovery();return r.length===0&&Object.values((await status()).sessions).every(s=>s.closed)})
  out.checks.closed=true;return out
 }finally{await cdp.eval('for(const type of ["mousedown","mousemove","mouseup"])document.removeEventListener(type,window.__wdRC26MouseListener,true);delete window.__wdRC26Anchors;delete window.__wdRC26Mouse;delete window.__wdRC26MouseListener').catch(()=>{})}
}
