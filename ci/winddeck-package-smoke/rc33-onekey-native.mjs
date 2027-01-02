import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
const js=JSON.stringify
export async function verifyRC33OneKey(cdp,{wait,click,key,command,status,control,connections,tx,exact,pane,launch,q,text,shot,configFile,nonce,app,run,dockTrustedClick,ready,select,n,progress=async()=>{}}){
 const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async id=>[id,await tx(id)])))
 assert.ok(Object.values((await status()).sessions).every(s=>s.closed))
 const group='RC33 OneKey fixture '+nonce,marker='QUICKBAR_SMOKE_ESCAPE_'+nonce+'_ONEKEY'
 const title='One-key sequence',first=marker+' literal',second='中文🙂',payload=first+'\r'+second+'\r',encoded=first+'\\r'+second+'\\r',bytes=Buffer.from(payload)
 const original={title:group,commands:[{title:'A',text:first,appendCR:true},{title:'B',text:second,appendCR:true}]}
 const send=q('button.quickbar-command[aria-label="'+group+': '+title+'"]')
 const modal='ngb-modal-window',mb=t=>text(modal+' button',t),field=label=>`[...document.querySelectorAll(${js(modal+' label')})].find(e=>e.querySelector('span')?.textContent.trim()===${js(label)})?.querySelector('textarea')`
 const card=`[...document.querySelectorAll('ngb-modal-window .card')].find(e=>e.querySelector('input[type="text"]')?.value===${js(group)})`
 const groupButton=t=>`[...((${card})?.querySelectorAll('button')??[])].find(e=>e.textContent.trim()===${js(t)})`
 const sc=async(expr,label)=>{await wait('RC33 scroll '+label,()=>cdp.eval(`(()=>{const e=${expr};if(!e)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});return !!e.getClientRects().length})()`));await dockTrustedClick(expr,'RC33 '+label)}
 const fill=async(expr,value,label)=>{await sc(expr,label);await wait('RC33 focused field',()=>cdp.eval(`document.activeElement===${expr}`));await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:value});await wait('RC33 draft text',()=>cdp.eval(`(${expr})?.value===${js(value)}`))}
 const open=async()=>{await command('Edit QuickBar');await wait('RC33 editor',()=>cdp.eval(`!!(${text(modal+' .modal-title','Edit QuickBar')})`))}
 const close=async()=>wait('RC33 editor closed',()=>cdp.eval('!document.querySelector("ngb-modal-window")'))
 const before=await readFile(configFile)
 await open();await sc(mb('Import group'),'import fixture');await fill(field('QuickBar group JSON'),js({kind:'winddeck.quickbar.group',version:1,group:original}),'fixture JSON')
 await sc(mb('Add to draft'),'append group');await sc(groupButton('Create one-key sequence'),'compose exact two commands')
 // The global editor renders the entire safety-labelled quickCommandPreview,
 // not the bare JSON used by the local multi-line authoring component.
 const expectedPreview='Escaped input (decoded, controls shown escaped): '+js(payload)
 const expectedRows=[{title:'A',text:first,escaped:false,appendCR:true,preview:null},{title:'B',text:second,escaped:false,appendCR:true,preview:null},{title,text:encoded,escaped:true,appendCR:false,preview:expectedPreview}]
 const checkDraft=async()=>{
  const rows=await cdp.eval(`(()=>{const c=${card};return [...c?.querySelectorAll('.border-top')??[]].map(r=>{const inputs=[...r.querySelectorAll('input')],fields=inputs.filter(x=>x.type==='text'),checks=inputs.filter(x=>x.type==='checkbox');return {title:fields[0]?.value??null,text:fields[1]?.value??null,escaped:checks[0]?.checked??null,appendCR:checks[1]?.checked??null,preview:r.querySelector('code')?.textContent.trim()??null}})})()`)
  await progress({phase:'actual-sequence-draft',rows,expectedRows})
  return js(rows)===js(expectedRows)
 }
 await wait('actual sequence preview and exact bytes',checkDraft)
 assert.ok((await readFile(configFile)).equals(before));assert.deepEqual(await connections(),prior)
 await sc(mb('Save'),'explicit save only');await close()
 const saved=await wait('RC33 combined group saved',async()=>{const r=await readFile(configFile);return !r.equals(before)&&r.toString().includes(group)&&r.toString().includes(title)?r:null})
 await wait('offline sequence disabled',()=>cdp.eval(`(${send})?.disabled===true`))
 await open();await sc(groupButton('Export group'),'verify originals and combined sequence')
 const exported=await wait('RC33 exact group export',()=>cdp.eval(`(${field('Exported group JSON (copy manually)')})?.value`))
 assert.deepEqual(JSON.parse(exported),{kind:'winddeck.quickbar.group',version:1,group:{title:group,commands:[...original.commands,{title,text:encoded,appendCR:false,escaped:true}]}})
 await sc(mb('Cancel'),'close editor');await close();assert.ok((await readFile(configFile)).equals(saved))
 const connect=async name=>{const old=await connections();await click(launch(name),2);const id=await wait('RC33 fresh '+name,async()=>{const ids=(await connections()).filter(i=>!old.includes(i));return ids.length===1&&ids[0].startsWith(name)?ids[0]:null});await ready(id);return id}
 const a=await connect('A'),b=await connect('B'),baseA=await tx(a),baseB=await tx(b)
 const noTX=async()=>{await exact(a,baseA);await exact(b,baseB);for(const s of prior)await exact(s,priorTx[s])}
 const endpoint='127.0.0.1:'+(await status()).ports.A
 const native=async action=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc20-quickbar-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Marker',marker,'-Endpoint',endpoint,'-Mode','OneKey','-ExpectedCommandUtf8Base64',Buffer.from(js(payload)).toString('base64'),'-Action',action],{windowsHide:true,timeout:25000});const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.defaultCancel&&r.matchingCommandText&&r.matchingEndpoint);return r}
 await select('A',a);await sc(send,'exact sequence cancel');const cancel=await native('Cancel');await noTX()
 // A disposable peer independently vanishes while the native approval
 // dialog is open. Late approval must never use B or a replacement session.
 await select('A',a);await sc(send,'stale sequence destination');await writeFile(control,'RC33_CLOSE_'+a)
 await wait('independent target disconnected',async()=>(await status()).sessions[a].closed)
 const stale=await native('Send');await noTX();await writeFile(control,'')
 const stalePane=await cdp.eval(`!!(${pane(a)})`)
 if(stalePane){assert.ok(await cdp.eval(`document.querySelector('tab-body.active')?.contains(${pane(a)})`));await command('Close focused pane')}
 await wait('exact stale A pane closed',()=>cdp.eval(`document.querySelectorAll('ssh-tab').length===1&&!!(${pane(b)})`))
 const a2=await connect('A'),baseA2=await tx(a2)
 await select('A',a2);await sc(send,'fresh exact sequence send');const approved=await native('Send')
 await exact(a2,Buffer.concat([baseA2,bytes]));await noTX();await shot('rc33-onekey-native-exact.png')
 await select('A',a2);await command('Close focused pane');await wait('fresh A closed',async()=>(await status()).sessions[a2].closed)
 await select('B',b);await command('Close focused pane');await wait('B closed',async()=>(await status()).sessions[b].closed)
 await n(0,0);await noTX();await exact(a2,Buffer.concat([baseA2,bytes]));assert.ok(Object.values((await status()).sessions).every(s=>s.closed));assert.ok((await readFile(configFile)).equals(saved))
 return {explicitPreview:true,originalRowsPreserved:true,creatingSaveNoTX:true,cancel,stale,approved,exactTXHex:bytes.toString('hex'),otherPeerZero:true,priorPeersUnchanged:true}
}
