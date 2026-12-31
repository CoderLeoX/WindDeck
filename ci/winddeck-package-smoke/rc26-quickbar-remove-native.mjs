import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {delay} from './smoke-lib.mjs'

const js=JSON.stringify

// Additive after RC24 gates close their own peers; no changes to their saved
// groups, evidence or synthetic streams. This fixture owns one unique group.
export async function verifyRC26QuickBarRemove(cdp,ctx){
 const {wait,click,key,command,status,connections,tx,exact,focusS,focusTextarea,pane,focused,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick}=ctx
 const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async k=>[k,await tx(k)])))
 assert.ok(Object.values((await status()).sessions).every(s=>s.closed),'previous fixture peers must be closed')
 const group='RC26 Remove fixture '+nonce,oldTitle='Remove this one',newTitle='Keep this one',otherTitle='Keep this one'
 const oldMarker='WD_RC26_REMOVE_'+nonce,newMarker='QUICKBAR_SMOKE_ESCAPE_'+nonce+'_RC26_KEEP'
 const original={title:group,commands:[{title:oldTitle,text:oldMarker+'\\x03',appendCR:false},{title:otherTitle,text:newMarker+'\\x03',appendCR:false,escaped:true}]}
 const imported={kind:'winddeck.quickbar.group',version:1,group:original}
 const updated={title:group,commands:[original.commands[1]]}
 const send=title=>q('button.quickbar-command[aria-label="'+group+': '+title+'"]')
 const pencil=title=>q('button.quickbar-modify[aria-label="Modify saved command: '+group+': '+title+'"]')
 const editor='quickbar-command-editor',editorRoot=q(editor)
 const field=label=>`[...document.querySelectorAll(${js(editor+' label')})].find(e=>e.querySelector('span')?.textContent.trim()===${js(label)})?.querySelector('input')`
 const title=field('Command name'),body=field('Command text (single line)'),intent=field('Remove this saved command')
 const button=label=>text(editor+' button',label)
 const globalModal='ngb-modal-window',globalButton=label=>text(globalModal+' button',label)
 const globalField=label=>`[...document.querySelectorAll(${js(globalModal+' label')})].find(e=>e.querySelector('span')?.textContent.trim()===${js(label)})?.querySelector('textarea')`
 const modalVisible=()=>wait('RC26 exact local Modify dialog',()=>cdp.eval(`!!(${editorRoot})&&document.querySelector(${js(editor+' .modal-title')})?.textContent.trim()==='Modify saved command'`))
 const modalClosed=()=>wait('RC26 Modify dialog removed',()=>cdp.eval(`!(${editorRoot})`))
 const scrollClick=async(expr,label)=>{await wait('RC26 control scrolled '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return !!e.getClientRects().length})()`));await delay(150);await dockTrustedClick(expr,'RC26 '+label)}
 const fill=async(expr,value,label)=>{await scrollClick(expr,label);await wait('RC26 actual control focus '+label,()=>cdp.eval(`document.activeElement===${expr}`));await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:value});await wait('RC26 exact local draft '+label,()=>cdp.eval(`(${expr})?.value===${js(value)}`))}
 const chooseRemove=async()=>{assert.equal(await cdp.eval(`(${intent})?.checked`),false);await scrollClick(intent,'explicit remove intent');await wait('RC26 named removal intent, edit fields disabled',()=>cdp.eval(`(${intent})?.checked===true&&(${title})?.disabled===true&&(${body})?.disabled===true&&(${editorRoot})?.innerText.includes('Save will remove the original command:')&&(${editorRoot})?.innerText.includes(${js(oldTitle)})`))}
 const oldConfig=await readFile(configFile)
 // Set up only a uniquely named disposable data fixture, via the already
 // accepted global group import workflow (not a product config injection).
 await command('Edit QuickBar')
 await wait('RC26 global QuickBar editor open',()=>cdp.eval(`!!(${text(globalModal+' .modal-title','Edit QuickBar')})`))
 await scrollClick(globalButton('Import group'),'open group import')
 await fill(globalField('QuickBar group JSON'),JSON.stringify(imported),'fixture group JSON')
 await scrollClick(globalButton('Add to draft'),'append fixture draft')
 await scrollClick(globalButton('Save'),'save isolated fixture group')
 await wait('RC26 original button and pencil visible offline',()=>cdp.eval(`!!(${send(oldTitle)})&&(${send(oldTitle)})?.disabled===true&&!!(${pencil(oldTitle)})&&(${pencil(oldTitle)})?.disabled===false`))
 const baseline=await wait('RC26 fixture persisted',async()=>{const b=await readFile(configFile);return !b.equals(oldConfig)&&b.toString().includes(group)&&b.toString().includes(oldMarker)?b:null})
 await scrollClick(pencil(oldTitle),'offline exact Modify');await modalVisible()
 assert.equal(await cdp.eval(`(${body})?.value`),original.commands[0].text)
 await chooseRemove();assert.ok((await readFile(configFile)).equals(baseline))
 await scrollClick(button('Cancel'),'cancel offline draft');await modalClosed()
 assert.ok((await readFile(configFile)).equals(baseline));assert.deepEqual(await connections(),prior)
 for(const p of prior)await exact(p,priorTx[p])
 // Fresh real localhost SSH peers, no existing or production connection.
 const openPeer=async name=>{const before=await connections();await click(launch(name),2);const p=await wait('fresh RC26 '+name,async()=>{const ids=(await connections()).filter(s=>!before.includes(s));return ids.length===1&&ids[0].startsWith(name)?ids[0]:null});await ctx.ready(p);return p}
 const a=await openPeer('A'),b=await openPeer('B')
 const baseA=await tx(a),baseB=await tx(b),live=[a,b]
 const noTX=async()=>{await exact(a,baseA);await exact(b,baseB);assert.deepEqual(await connections(),[...prior,...live].sort())}
 await ctx.select('A',a);await focusTextarea(a)
 const liveBaseline=await readFile(configFile)
 assert.ok(liveBaseline.toString().includes(group)&&liveBaseline.toString().includes(oldMarker))
 // Actual right-click on the send button opens only its local editor.
 await cdp.eval(`(${send(oldTitle)})?.scrollIntoView({block:'nearest',inline:'nearest'})`)
 const rightHit=()=>cdp.eval(`(()=>{const e=${send(oldTitle)};if(!e||e.disabled)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`)
 const right=await wait('RC26 stable send button pointer hit after hover',async()=>{const p=await rightHit();if(!p)return null;await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none',buttons:0});await delay(150);const z=await rightHit();return z&&Math.abs(z.x-p.x)<.5&&Math.abs(z.y-p.y)<.5?z:null})
 assert.equal(await cdp.eval(`(()=>{const e=${send(oldTitle)};if(!e||!e.isConnected||!e.contains(document.elementFromPoint(${right.x},${right.y})))return false;window.__wdRC26Right=null;e.addEventListener('contextmenu',ev=>{window.__wdRC26Right={trusted:ev.isTrusted,button:ev.button,target:e.isConnected&&e.contains(ev.target)}},{once:true,capture:true});return true})()`),true)
 await cdp.call('Input.dispatchMouseEvent',{...right,type:'mousePressed',button:'right',buttons:2,clickCount:1})
 await cdp.call('Input.dispatchMouseEvent',{...right,type:'mouseReleased',button:'right',buttons:0,clickCount:1})
 await modalVisible();assert.deepEqual(await cdp.eval('window.__wdRC26Right'),{trusted:true,button:2,target:true})
 assert.equal(await cdp.eval(`(${body})?.value`),original.commands[0].text);await noTX()
 await scrollClick(button('Cancel'),'right-click draft Cancel');await modalClosed();await noTX()
 // Earlier printable x and physical Enter both belong to the local pencil;
 // opening the editor transfers both, not only the opener.
 // Capture at document level before xterm consumes keys, exact focused target.
 const stop=()=>cdp.eval(`(()=>{const w=window.__wdRC26Keys;if(w){for(const t of w.types)document.removeEventListener(t,w.observe,true);delete window.__wdRC26Keys}return true})()`)
 const down=(k,code,num,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:num,autoRepeat:repeat})
 const up=(k,code,num)=>cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num})
 // Programmatic focus identifies the same actual existing keyboard control;
 // the activation itself is trusted CDP keyboard, never DOM click.
 await cdp.eval(`(()=>{const e=${pencil(oldTitle)};e?.scrollIntoView({block:'nearest',inline:'nearest'});e?.focus();return true})()`)
 await wait('RC26 pencil keyboard focus',()=>cdp.eval(`document.activeElement===${pencil(oldTitle)}`))
 await stop();assert.equal(await cdp.eval(`(()=>{const pencil=${pencil(oldTitle)},helper=(${pane(a)})?.querySelector('.xterm-helper-textarea');if(!pencil||!helper)return false;const w={types:['keydown','keyup'],rows:[]};w.observe=e=>{if(['Enter','KeyX'].includes(e.code))w.rows.push({type:e.type,code:e.code,trusted:e.isTrusted,repeat:e.repeat,target:e.target===pencil?'pencil':e.target===helper?'terminal':e.target?.closest?.(${js(editor)})?'editor':'other',focused:e.target===document.activeElement})};window.__wdRC26Keys=w;for(const t of w.types)document.addEventListener(t,w.observe,true);return true})()`),true)
 let heldWitness
 try{
  await down('x','KeyX',88);await down('Enter','Enter',13);await modalVisible();await chooseRemove()
  await scrollClick(button('Save'),'held opener blocks Save');await modalVisible()
  await focusTextarea(a)
  await wait('RC26 adversarial actual terminal focus while Modify mounted',()=>cdp.eval(`document.activeElement===(${pane(a)})?.querySelector('.xterm-helper-textarea')`))
  await down('Enter','Enter',13,true);await up('Enter','Enter',13);await modalVisible();await noTX()
  await scrollClick(button('Save'),'earlier held pencil key still blocks Save');await modalVisible()
  await focusTextarea(a);await down('x','KeyX',88,true);await up('x','KeyX',88);await modalVisible();await noTX()
  heldWitness=await cdp.eval('window.__wdRC26Keys.rows')
  assert.deepEqual(heldWitness,[{type:'keydown',code:'KeyX',trusted:true,repeat:false,target:'pencil',focused:true},{type:'keydown',code:'Enter',trusted:true,repeat:false,target:'pencil',focused:true},{type:'keydown',code:'Enter',trusted:true,repeat:true,target:'terminal',focused:true},{type:'keyup',code:'Enter',trusted:true,repeat:false,target:'terminal',focused:true},{type:'keydown',code:'KeyX',trusted:true,repeat:true,target:'terminal',focused:true},{type:'keyup',code:'KeyX',trusted:true,repeat:false,target:'terminal',focused:true}])
 }finally{await stop()}
 await cdp.eval(`(()=>{const e=${button('Cancel')};e?.focus();return !!e})()`);await wait('RC26 Cancel exact local focus',()=>cdp.eval(`document.activeElement===${button('Cancel')}`));await key('Escape','Escape',27);await modalClosed();await noTX()
 assert.ok((await readFile(configFile)).equals(liveBaseline),'held opener/cancel altered saved config')
 // Explicit removal changes only the saved command and never transmits.
 await scrollClick(pencil(oldTitle),'explicit original removal');await modalVisible();await chooseRemove()
 await noTX();assert.ok((await readFile(configFile)).equals(liveBaseline))
 await scrollClick(button('Save'),'explicit removal Save');await modalClosed()
 const persisted=await wait('RC26 exact removal persisted',async()=>{const raw=await readFile(configFile);return !raw.equals(liveBaseline)&&raw.toString().includes(newMarker)&&!raw.toString().includes(oldMarker)?raw:null})
 await wait('RC26 removed button and pencil absent while survivor remains',()=>cdp.eval(`!!(${send(newTitle)})&&!(${send(oldTitle)})&&!(${pencil(oldTitle)})`));await noTX()
 // Read-only exported group proves the saved payload and untouched peer item.
 await command('Edit QuickBar')
 const card=`[...document.querySelectorAll('ngb-modal-window .card')].find(e=>e.querySelector('input[type="text"]')?.value===${js(group)})`
 const exportButton=`[...((${card})?.querySelectorAll('button')??[])].find(e=>e.textContent.trim()==='Export group')`
 await scrollClick(exportButton,'read-only verification export')
 const exported=await wait('RC26 exact exported updated group',()=>cdp.eval(`(()=>{const e=${globalField('Exported group JSON (copy manually)')};return e?.readOnly&&e.value?e.value:null})()`))
 assert.deepEqual(JSON.parse(exported),{kind:imported.kind,version:1,group:updated})
 await scrollClick(globalButton('Cancel'),'close verification export')
 await wait('RC26 global editor closed after export',()=>cdp.eval('!document.querySelector("ngb-modal-window")'))
 assert.ok((await readFile(configFile)).equals(persisted));await noTX()
 // Native owner-bound confirmation remains default Cancel and exact intended
 // SSH peer only. Updated command bytes are never auto-executed by Save.
 const endpoint='127.0.0.1:'+(await status()).ports.A
 const native=async action=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc20-quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Marker',newMarker,'-Endpoint',endpoint,'-Mode','Escaped','-Action',action],{windowsHide:true,timeout:25000});const x=JSON.parse(stdout.trim());assert.ok(x.pass&&x.defaultCancel&&x.matchingCommandText&&x.matchingEndpoint);return x}
 await ctx.select('A',a);await scrollClick(send(newTitle),'updated exact target Cancel');const cancelled=await native('Cancel');await noTX()
 await ctx.select('A',a);await scrollClick(send(newTitle),'updated exact target Send');const approved=await native('Send')
 const bytes=Buffer.concat([Buffer.from(newMarker),Buffer.of(3)]),afterA=Buffer.concat([baseA,bytes]);await exact(a,afterA);await exact(b,baseB)
 assert.ok((await readFile(configFile)).equals(persisted));await shot('rc26-quickbar-direct-remove-native.png')
 await ctx.select('A',a);await command('Close focused pane');await wait('RC26 A closed',async()=>(await status()).sessions[a].closed);await exact(a,afterA)
 await ctx.select('B',b);await command('Close focused pane');await wait('RC26 B closed',async()=>(await status()).sessions[b].closed);await exact(b,baseB)
 await ctx.n(0,0);assert.ok(Object.values((await status()).sessions).every(s=>s.closed));for(const p of prior)await exact(p,priorTx[p])
 return {group,oldTitle,newTitle,otherTitle,otherText:original.commands[1].text,newMarker,oldMarker,offlineCancelNoWrite:true,rightClickOnlyLocal:true,heldOpenerNoTX:true,heldRemovalIntentNoWrite:true,outsideARepeatZeroTX:true,earlierPencilPrintableZeroTX:true,heldWitness,explicitRemovalSaveZeroTX:true,survivorExact:true,exportExact:true,cancelled,approved,exactTargetHex:bytes.toString('hex'),otherPeerZero:true,priorPeersUnchanged:true,configSha256:createHash('sha256').update(persisted).digest('hex')}
}

export async function verifyRC26QuickBarRemoveAfterRestart(cdp,{poll,configFile,evidence}){
 const {group,oldTitle,newTitle,otherTitle,otherText,newMarker,oldMarker}=evidence
 const label=group+': '+newTitle,pencil='Modify saved command: '+label
 const state=await poll(()=>cdp.eval(`(()=>{const buttons=[...document.querySelectorAll('button.quickbar-command')],edits=[...document.querySelectorAll('button.quickbar-modify')],after=buttons.find(e=>e.getAttribute('aria-label')===${js(label)}),edit=edits.find(e=>e.getAttribute('aria-label')===${js(pencil)}),before=buttons.find(e=>e.getAttribute('aria-label')===${js(group+': '+oldTitle)}),other=buttons.find(e=>e.getAttribute('aria-label')===${js(group+': '+otherTitle)});return after?.disabled&&edit&&!edit.disabled&&!before&&!edits.some(e=>e.getAttribute('aria-label')===${js('Modify saved command: '+group+': '+oldTitle)})&&other?.disabled&&document.querySelectorAll('ssh-tab,serial-tab').length===0?{survivor:after.getAttribute('aria-label'),editableOffline:true,removedAbsent:true,otherRetained:true,noAutoSession:true}:null})()`),20000)
 const raw=await readFile(configFile,'utf8');assert.ok(raw.includes(newMarker)&&raw.includes(group)&&raw.includes(otherTitle)&&raw.includes(otherText)&&!raw.includes(oldMarker))
 return {...state,actualNewProcess:true}
}
