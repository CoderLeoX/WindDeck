import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {delay} from './smoke-lib.mjs'
const js=JSON.stringify

// Isolated nonce-only command group and fresh true loopback SSH peers.
// Existing 83 native checks, fixtures, and peer streams remain untouched.
export async function verifyRC28QuickBarMultiline(cdp,ctx){
 const {wait,click,key,command,status,connections,tx,exact,focusTextarea,pane,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick,ready,select,n,progress}=ctx
 const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async id=>[id,await tx(id)])))
 assert.ok(Object.values((await status()).sessions).every(s=>s.closed))
 const group='RC28 Multiline fixture '+nonce,titleValue='Literal lines',otherTitle='Untouched RC28'
 const marker='QUICKBAR_SMOKE_ESCAPE_'+nonce+'_RC28_LINES',oldMarker='WD_RC28_OLD_'+nonce,otherText='WD_RC28_OTHER_'+nonce
 const first=marker+' literal \\n',second='中文🙂',last='last\\'
 const literal=[first,second,last,''].join('\n'),payload=[first,second,last,''].join('\r\n')
 const encoded=literal.replace(/\\/g,'\\\\').replace(/\n/g,'\\r\\n')
 const bytes=Buffer.from(payload,'utf8'),hex=[...bytes].map(x=>x.toString(16).padStart(2,'0').toUpperCase()).join(' ')
 const original={title:group,commands:[{title:titleValue,text:oldMarker,appendCR:false},{title:otherTitle,text:otherText,appendCR:false}]}
 const updated={title:group,commands:[{title:titleValue,text:encoded,appendCR:false,escaped:true},original.commands[1]]}
 const transfer={kind:'winddeck.quickbar.group',version:1,group:original}
 const send=name=>q('button.quickbar-command[aria-label="'+group+': '+name+'"]'),pencil=name=>q('button.quickbar-modify[aria-label="Modify saved command: '+group+': '+name+'"]')
 const editor='quickbar-command-editor',root=q(editor),global='ngb-modal-window'
 const field=(label,tag='input')=>`[...document.querySelectorAll(${js(editor+' label')})].find(e=>e.querySelector('span')?.textContent.trim()===${js(label)})?.querySelector(${js(tag)})`
 const area=field('Multiline literal text','textarea'),ending=field('Line ending for every newline','select'),body=field('Command text (single line)')
 const code=label=>field(label,'code'),button=name=>text(editor+' button',name),globalButton=name=>text(global+' button',name)
 const globalField=label=>`[...document.querySelectorAll(${js(global+' label')})].find(e=>e.querySelector('span')?.textContent.trim()===${js(label)})?.querySelector('textarea')`
 const sc=async(expr,label)=>{await wait('RC28 scroll '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return !!e.getClientRects().length})()`));await delay(150);await dockTrustedClick(expr,'RC28 '+label)}
 const actualFocus=async(expr,label)=>{await sc(expr,label);await wait('RC28 exact local focus '+label,()=>cdp.eval(`document.activeElement===${expr}`))}
 const fill=async(expr,value,label)=>{await actualFocus(expr,label);await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:value});await wait('RC28 exact draft '+label,()=>cdp.eval(`(${expr})?.value===${js(value)}`))}
 const visible=()=>wait('RC28 local editor visible',()=>cdp.eval(`!!(${root})&&document.querySelector(${js(editor+' .modal-title')})?.textContent.trim()==='Modify saved command'`))
 const closed=()=>wait('RC28 local editor closed',()=>cdp.eval(`!(${root})`))
 const open=async()=>{await sc(pencil(titleValue),'open exact local command');await visible();assert.equal(await cdp.eval(`(${body})?.value`),oldMarker);await sc(button('Compose multiline literal'),'open local composer');await wait('RC28 raw Save and Apply disabled without mode',()=>cdp.eval(`!!(${area})&&(${button('Save')})?.disabled&&(${button('Apply multiline to draft')})?.disabled&&(${ending})?.value==='' `))}
 // Choose by a real trusted keyboard on the actual native select, not DOM
 // value mutation. RC28 local guard permits normal select navigation.
 const chooseCRLF=async()=>{assert.equal(await cdp.eval(`(()=>{const e=${ending};e?.scrollIntoView({block:'nearest'});e?.focus();return !!e})()`),true);await wait('RC28 line-ending select focused',()=>cdp.eval(`document.activeElement===${ending}`));await key('ArrowDown','ArrowDown',40);await wait('RC28 first explicit LF option',()=>cdp.eval(`(${ending})?.value==='lf'`));await key('ArrowDown','ArrowDown',40);await wait('RC28 exact CRLF mode',()=>cdp.eval(`(${ending})?.value==='crlf'`))}
 const preview=async()=>{await fill(area,literal,'literal multiline editor');assert.equal(await cdp.eval(`(${button('Apply multiline to draft')})?.disabled`),true);await chooseCRLF();await wait('RC28 exact full byte preview',()=>cdp.eval(`(${code('Stored escaped text')})?.textContent===${js(encoded)}&&(${code('Decoded bytes as escaped text')})?.textContent===${js(JSON.stringify(payload))}&&(${code('Exact UTF-8 hex bytes')})?.textContent===${js(hex)}&&(${root})?.innerText.includes(${js('4 lines · '+bytes.length+' UTF-8 bytes')})`))}
 const before=await readFile(configFile)
 await command('Edit QuickBar');await wait('RC28 full editor open',()=>cdp.eval(`!!(${text(global+' .modal-title','Edit QuickBar')})`))
 await sc(globalButton('Import group'),'group import');await fill(globalField('QuickBar group JSON'),JSON.stringify(transfer),'fixture group JSON')
 await sc(globalButton('Add to draft'),'append fixture draft');await sc(globalButton('Save'),'persist fixture only')
 const baseline=await wait('RC28 fixture persisted',async()=>{const raw=await readFile(configFile);return !raw.equals(before)&&raw.toString().includes(group)&&raw.toString().includes(oldMarker)?raw:null})
 await wait('RC28 offline pencil',()=>cdp.eval(`(${send(titleValue)})?.disabled===true&&(${pencil(titleValue)})?.disabled===false`))
 // Explicit local editor Enter is a real newline, not Save. No mode yet.
 await open();await actualFocus(area,'local textarea');await cdp.call('Input.insertText',{text:'first'});await key('Enter','Enter',13,0,'\r');await cdp.call('Input.insertText',{text:'second'})
 await wait('RC28 actual textarea Enter inserted newline',()=>cdp.eval(`(${area})?.value==='first\\nsecond'&&(${button('Save')})?.disabled`))
 await sc(button('Cancel'),'cancel offline composer');await closed();assert.ok((await readFile(configFile)).equals(baseline));assert.deepEqual(await connections(),prior)
 const connect=async name=>{const old=await connections();await click(launch(name),2);const id=await wait('RC28 fresh '+name,async()=>{const ids=(await connections()).filter(x=>!old.includes(x));return ids.length===1&&ids[0].startsWith(name)?ids[0]:null});await ready(id);return id}
 const a=await connect('A'),b=await connect('B'),baseA=await tx(a),baseB=await tx(b)
 const noTX=async()=>{await exact(a,baseA);await exact(b,baseB);assert.deepEqual(await connections(),[...prior,a,b].sort())}
 await select('A',a);await open();await preview();const liveBaseline=await readFile(configFile);await noTX()
 const down=(k,code,num,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:num,autoRepeat:repeat})
 const up=(k,code,num)=>cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num})
 const stop=()=>cdp.eval(`(()=>{const w=window.__wdRC28Keys;if(w){for(const t of w.types)window.removeEventListener(t,w.observe,true);delete window.__wdRC28Keys}return true})()`)
 await actualFocus(area,'multiline textarea for held-key challenge');await stop()
 assert.equal(await cdp.eval(`(()=>{const local=${area},peer=(${pane(a)})?.querySelector('.xterm-helper-textarea');if(!local||!peer)return false;const w={types:['keydown','keyup'],rows:[]};w.observe=e=>{if(['Enter','KeyX'].includes(e.code))w.rows.push({type:e.type,code:e.code,trusted:e.isTrusted,repeat:e.repeat,target:e.target===local?'local':e.target===peer?'terminal':'other',focused:e.target===document.activeElement})};window.__wdRC28Keys=w;for(const t of w.types)window.addEventListener(t,w.observe,true);return true})()`),true)
 let heldWitness
 // The production editor installs a document capture guard at ngOnInit.
 // A late document observer cannot see its stopImmediatePropagation events;
 // an ancestor window capture observer sees the same real physical event
 // without changing its default action or weakening the target assertions.
 const heldDiagnostic={rows:[],peerTX:[],configUnchanged:false,configBeforeSha256:createHash('sha256').update(liveBaseline).digest('hex')}
 progress(heldDiagnostic)
 const snapshotHeld=async()=>{
  heldWitness=await cdp.eval('window.__wdRC28Keys.rows')
  heldDiagnostic.rows=heldWitness
  const raw=await readFile(configFile);heldDiagnostic.configAfterSha256=createHash('sha256').update(raw).digest('hex');heldDiagnostic.configUnchanged=raw.equals(liveBaseline)
  heldDiagnostic.connectionsExact=JSON.stringify(await connections())===JSON.stringify([...prior,a,b].sort())
  heldDiagnostic.peerTX=[]
  for(const [id,want] of [[a,baseA],[b,baseB],...prior.map(id=>[id,priorTx[id]])]){const actual=await tx(id);heldDiagnostic.peerTX.push({peer:id,expected:want.toString('hex'),actual:actual.toString('hex'),exact:actual.equals(want)})}
  progress(heldDiagnostic)
 }
 try{
  await down('x','KeyX',88);await down('Enter','Enter',13);await visible()
  await sc(button('Apply multiline to draft'),'held keys block Apply');assert.equal(await cdp.eval(`!!(${area})`),true)
  await focusTextarea(a);await wait('RC28 actual xterm focus',()=>cdp.eval(`document.activeElement===(${pane(a)})?.querySelector('.xterm-helper-textarea')`));await down('Enter','Enter',13,true);await up('Enter','Enter',13)
  await sc(button('Discard multiline draft'),'earlier held key blocks Discard');assert.equal(await cdp.eval(`!!(${area})`),true)
  await focusTextarea(a);await wait('RC28 second actual xterm focus',()=>cdp.eval(`document.activeElement===(${pane(a)})?.querySelector('.xterm-helper-textarea')`));await down('x','KeyX',88,true);await up('x','KeyX',88)
  await snapshotHeld();await noTX();assert.ok(heldDiagnostic.configUnchanged&&heldDiagnostic.connectionsExact&&heldDiagnostic.peerTX.every(x=>x.exact));assert.equal(await cdp.eval(`!!(${area})`),true)
  assert.deepEqual(heldWitness,[{type:'keydown',code:'KeyX',trusted:true,repeat:false,target:'local',focused:true},{type:'keydown',code:'Enter',trusted:true,repeat:false,target:'local',focused:true},{type:'keydown',code:'Enter',trusted:true,repeat:true,target:'terminal',focused:true},{type:'keyup',code:'Enter',trusted:true,repeat:false,target:'terminal',focused:true},{type:'keydown',code:'KeyX',trusted:true,repeat:true,target:'terminal',focused:true},{type:'keyup',code:'KeyX',trusted:true,repeat:false,target:'terminal',focused:true}])
 }finally{try{await snapshotHeld()}finally{await stop()}}
 await sc(button('Cancel'),'cancel held local composer');await closed();await noTX();assert.ok((await readFile(configFile)).equals(liveBaseline))
 // Reopen, exact preview, Apply only changes local draft; separate Save.
 await open();await preview();await noTX();await shot('rc28-quickbar-exact-multiline-preview.png')
 await sc(button('Apply multiline to draft'),'explicit Apply local draft')
 await wait('RC28 applied but not saved',()=>cdp.eval(`!(${area})&&(${body})?.value===${js(encoded)}&&(${field('Interpret escape sequences')})?.checked===true&&(${field('Append Enter')})?.checked===false`))
 await noTX();assert.ok((await readFile(configFile)).equals(liveBaseline))
 await sc(button('Save'),'explicit Save only');await closed()
 const persisted=await wait('RC28 updated group persisted',async()=>{const raw=await readFile(configFile);return !raw.equals(liveBaseline)&&raw.toString().includes(marker)&&!raw.toString().includes(oldMarker)?raw:null})
 await noTX()
 await command('Edit QuickBar');const card=`[...document.querySelectorAll('ngb-modal-window .card')].find(e=>e.querySelector('input[type="text"]')?.value===${js(group)})`
 const exportButton=`[...((${card})?.querySelectorAll('button')??[])].find(e=>e.textContent.trim()==='Export group')`
 await sc(exportButton,'read-only exact encoded group export')
 const exported=await wait('RC28 export exact saved group',()=>cdp.eval(`(()=>{const e=${globalField('Exported group JSON (copy manually)')};return e?.readOnly&&e.value?e.value:null})()`))
 assert.deepEqual(JSON.parse(exported),{kind:transfer.kind,version:1,group:updated});await sc(globalButton('Cancel'),'close export');await wait('RC28 global editor closed',()=>cdp.eval('!document.querySelector("ngb-modal-window")'))
 assert.ok((await readFile(configFile)).equals(persisted));await noTX()
 const endpoint='127.0.0.1:'+(await status()).ports.A
 const native=async action=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc20-quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Marker',marker,'-Endpoint',endpoint,'-Mode','Multiline','-ExpectedCommandUtf8Base64',Buffer.from(JSON.stringify(payload),'utf8').toString('base64'),'-Action',action],{windowsHide:true,timeout:25000});const out=JSON.parse(stdout.trim());assert.ok(out.pass&&out.defaultCancel&&out.matchingCommandText&&out.matchingEndpoint);return out}
 await select('A',a);await sc(send(titleValue),'multiline exact target Cancel');const cancelled=await native('Cancel');await noTX()
 await select('A',a);await sc(send(titleValue),'multiline exact target Send');const approved=await native('Send')
 const afterA=Buffer.concat([baseA,bytes]);await exact(a,afterA);await exact(b,baseB);await shot('rc28-quickbar-multiline-native.png')
 await select('A',a);await command('Close focused pane');await wait('RC28 A closed',async()=>(await status()).sessions[a].closed);await exact(a,afterA)
 await select('B',b);await command('Close focused pane');await wait('RC28 B closed',async()=>(await status()).sessions[b].closed);await exact(b,baseB)
 await n(0,0);assert.ok(Object.values((await status()).sessions).every(s=>s.closed));for(const p of prior)await exact(p,priorTx[p])
 return {group,titleValue,otherTitle,oldMarker,marker,otherText,encoded,byteLength:bytes.length,hex,offlineCancelNoWrite:true,actualTextareaEnter:true,explicitCRLFPreviewExact:true,heldWitness,heldDraftNoTX:true,applyNoWriteOrTX:true,explicitSaveZeroTX:true,exportExact:true,cancelled,approved,exactTargetHex:bytes.toString('hex'),otherPeerZero:true,priorPeersUnchanged:true,configSha256:createHash('sha256').update(persisted).digest('hex')}
}

export async function verifyRC28QuickBarMultilineAfterRestart(cdp,{poll,configFile,evidence}){
 const {group,titleValue,otherTitle,marker,otherText,oldMarker}=evidence
 const label=group+': '+titleValue,pencil='Modify saved command: '+label
 const state=await poll(()=>cdp.eval(`(()=>{const buttons=[...document.querySelectorAll('button.quickbar-command')],edits=[...document.querySelectorAll('button.quickbar-modify')],cmd=buttons.find(e=>e.getAttribute('aria-label')===${js(label)}),edit=edits.find(e=>e.getAttribute('aria-label')===${js(pencil)}),other=buttons.find(e=>e.getAttribute('aria-label')===${js(group+': '+otherTitle)});return cmd?.disabled&&edit&&!edit.disabled&&other?.disabled&&document.querySelectorAll('ssh-tab,serial-tab').length===0?{commandOffline:true,editableOffline:true,otherRetained:true,noAutoSession:true}:null})()`),20000)
 const raw=await readFile(configFile,'utf8');assert.ok(raw.includes(group)&&raw.includes(marker)&&raw.includes(otherText)&&!raw.includes(oldMarker))
 return {...state,actualNewProcess:true}
}
