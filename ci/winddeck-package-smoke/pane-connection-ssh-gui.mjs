import assert from 'node:assert/strict'
import {poll,delay} from './smoke-lib.mjs'
import {writeFile} from 'node:fs/promises'
import {join} from 'node:path'
const js=JSON.stringify
const visible='e=>!!e&&e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden"'
export async function verifyPaneConnectionSSH(cdp,{status,control,evidenceDir,password}) {
 const e={pass:false,syntheticLoopbackOnly:true,physicalDevice:false,witnesses:[],steps:[]}
 const wait=(label,fn,timeout=20000)=>poll(fn,timeout,100).catch(err=>{throw Error(label+': '+err.message)})
 const q=s=>`document.querySelector(${js(s)})`
 const text=(s,t)=>`[...document.querySelectorAll(${js(s)})].find(e=>(${visible})(e)&&e.textContent.trim()===${js(t)})`
 const row=s=>`(()=>{const g=${text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-'+s)};const e=g?.nextElementSibling;return e?.matches('.profile-row')&&e.querySelector('.no-wrap')?.textContent.trim()==='WD-RC8-SAME'?e:null})()`
 const launch=s=>`(${row(s)})?.querySelector('a.tree-item')`
 const badge=s=>`(${row(s)})?.querySelector('button.profile-open-switch')`
 const target='window.__wdPaneConnectionTarget'
 const btn=t=>`[...(${target})?.querySelectorAll('terminal-toolbar button')??[]].find(e=>(${visible})(e)&&e.textContent.trim()===${js(t)})`
 const snap=async()=> (await status())?.sessions??{}
 const ids=async()=>Object.keys(await snap()).sort()
 const tx=s=>Buffer.from(s?.tx??'','base64')
 async function click(expr,count=1,witnessLabel){
  const point=()=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)
  const p=await wait('stable actual hit '+(witnessLabel??expr),async()=>{const a=await point();if(!a)return false;await delay(80);const b=await point();return b&&Math.abs(a.x-b.x)<.5&&Math.abs(a.y-b.y)<.5?b:false})
  await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await delay(100)
  const h=await point();assert.ok(h&&Math.abs(h.x-p.x)<.5&&Math.abs(h.y-p.y)<.5)
  if(witnessLabel)assert.equal(await cdp.eval(`(()=>{const e=${expr};window.__wdPaneConnectWitness=null;e.addEventListener('click',ev=>window.__wdPaneConnectWitness={trusted:ev.isTrusted,within:e.contains(ev.target),button:ev.button,label:e.textContent.trim()},{capture:true,once:true});return true})()`),true)
  for(let i=1;i<=count;i++){await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',buttons:1,clickCount:i});await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',buttons:0,clickCount:i})}
  if(witnessLabel){const w=await wait('actual trusted '+witnessLabel,()=>cdp.eval('window.__wdPaneConnectWitness'));assert.deepEqual(w,{trusted:true,within:true,button:0,label:witnessLabel});e.witnesses.push(w)}
 }
 async function key(k,code,n){await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:n});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:n})}
 const ready=async s=>wait('actual SSH peer '+s,async()=>{
  const prompt=await cdp.eval(`(()=>{const e=document.querySelector('ngb-modal-window input[type=password]');return !!e&&e.getClientRects().length>0})()`)
  if(prompt){await click(q('ngb-modal-window input[type=password]'));await cdp.call('Input.insertText',{text:password});await key('Enter','Enter',13)}
  const r=(await snap())[s];return r?.events?.includes('ready-sent')&&r.rx>=3&&!r.closed&&r
 },30000)
 const anchored=()=>cdp.eval(`!!${target}?.isConnected`)
 const render=s=>wait('rendered new peer '+s,()=>cdp.eval(`(${target})?.querySelector('.xterm-rows')?.textContent.includes(${js('WD_RX_'+s+'_')})`))
 const closed=s=>wait('old peer actually closed '+s,async()=> (await snap())[s]?.closed===true)
 const noTx=async peers=>{await delay(200);const v=await snap();for(const s of peers){assert.ok(v[s]);assert.equal(tx(v[s]).length,0,'unintended peer TX '+s)}}
 const screen=async name=>{if(!evidenceDir)return;await cdp.call('Page.enable');const b=Buffer.from((await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');assert.ok(b.length>1000);await writeFile(join(evidenceDir,name),b)}
 try {
  await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setContentSize(1280,800);return true})()`)
  await wait('two saved profile group rows',()=>cdp.eval(`!!(${row('A')})&&!!(${row('B')})`))
  await click(launch('A'),2);await ready('A1')
  await click(launch('B'),2);await ready('B1')
  await click(badge('A'))
  await wait('exact A1 visible pane',()=>cdp.eval(`(()=>{const leaves=[...document.querySelectorAll('tab-body.active ssh-tab')].filter(x=>(${visible})(x)&&x.querySelector('.xterm-rows')?.textContent.includes('WD_RX_A1_'));if(leaves.length!==1)return false;window.__wdPaneConnectionTarget=leaves[0];return true})()`))
  await render('A1');assert.deepEqual(await ids(),['A1','B1'])
  const beforeB=(await snap()).B1.rx
  await noTx(['A1','B1'])
  await click(btn('Disconnect'),1,'Disconnect');await closed('A1');assert.ok(await anchored())
  await wait('same pane exposes enabled Connect',()=>cdp.eval(`(()=>{const a=${btn('Connect')},b=${btn('Disconnect')};return !!a&&!a.disabled&&!b})()`))
  assert.deepEqual(await ids(),['A1','B1']);assert.equal((await snap()).B1.closed,false);await screen('pane-ssh-disconnected.png')
  e.steps.push({action:'Disconnect',closed:'A1',samePane:true,otherPeerLive:true})
  await click(btn('Connect'),1,'Connect');await ready('A2');await render('A2')
  assert.deepEqual(await ids(),['A1','A2','B1']);assert.ok(await anchored());await noTx(['A1','A2','B1'])
  e.steps.push({action:'Connect',opened:'A2',samePane:true,peerAuthenticated:true})
  await wait('same pane enables Reconnect',()=>cdp.eval(`(()=>{const a=${btn('Reconnect')};return !!a&&!a.disabled})()`))
  await click(btn('Reconnect'),1,'Reconnect');await closed('A2');await ready('A3');await render('A3')
  assert.deepEqual(await ids(),['A1','A2','A3','B1']);assert.ok(await anchored());await noTx(['A1','A2','A3','B1'])
  await wait('unselected B1 RX continues',async()=>{const r=(await snap()).B1;return !r.closed&&r.rx>beforeB})
  e.steps.push({action:'Reconnect',closed:'A2',opened:'A3',samePane:true,otherPeerLive:true})
  await screen('pane-ssh-reconnected.png')
  await click(btn('Disconnect'),1,'Disconnect');await closed('A3')
  // B1 is left live throughout A's three operations and then deliberately closed.
  await click(badge('B'))
  await wait('exact B1 pane visible',()=>cdp.eval(`(()=>{const leaves=[...document.querySelectorAll('tab-body.active ssh-tab')].filter(x=>(${visible})(x)&&x.querySelector('.xterm-rows')?.textContent.includes('WD_RX_B1_'));if(leaves.length!==1)return false;window.__wdPaneConnectionTarget=leaves[0];return true})()`))
  await click(btn('Disconnect'),1,'Disconnect');await closed('B1')
  await noTx(['A1','A2','A3','B1']);assert.deepEqual(await ids(),['A1','A2','A3','B1'])
  e.peerSummary=Object.fromEntries(Object.entries(await snap()).map(([s,v])=>[s,{events:v.events,closed:v.closed,rx:v.rx,txBytes:tx(v).length}]))
  for(const v of Object.values(e.peerSummary)){assert.ok(v.events.includes('password-auth')&&v.events.includes('session-channel')&&v.events.includes('pty')&&v.events.includes('shell')&&v.events.includes('ready-sent'));assert.equal(v.closed,true);assert.equal(v.txBytes,0)}
  e.zeroTX=true;e.pass=true
  if(evidenceDir)await writeFile(join(evidenceDir,'pane-connection-ssh-gui.json'),JSON.stringify(e,null,2))
  return e
 }catch(err){e.failure=String(err?.message??err);if(evidenceDir)await writeFile(join(evidenceDir,'pane-connection-ssh-gui.json'),JSON.stringify(e,null,2));throw err}
 finally{await writeFile(control,'STOP')}
}
