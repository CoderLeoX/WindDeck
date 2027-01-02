import assert from 'node:assert/strict'
import {writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {delay} from './smoke-lib.mjs'

// Windows OS clipboard, actual released keyboard chord, actual native
// confirmation and synthetic isolated SSH bytes. Never use real endpoints.
export async function verifyRC33Clipboard(cdp,{wait,click,key,command,status,control,connections,tx,exact,pane,launch,ready,focusS,clipboard,shot,app,run,q,text,dockTrustedClick,nonce,mode='fixed',progress=async()=>{}}){
 assert.equal(process.platform,'win32')
 const prior=await connections(),priorTx=Object.fromEntries(await Promise.all(prior.map(async s=>[s,await tx(s)])))
 const open=async g=>{const prev=await connections();await click(launch(g),2);const s=await wait('clipboard fresh synthetic '+g,async()=>{const diff=(await connections()).filter(x=>!prev.includes(x));return diff.length===1&&diff[0].startsWith(g)?diff[0]:null});await ready(s);await focusS(s);assert.equal(await cdp.eval(`(()=>{window.__wdClipPanes??={};window.__wdClipPanes[${JSON.stringify(s)}]=${pane(s)};return !!window.__wdClipPanes[${JSON.stringify(s)}]})()`),true);return s}
 // Old tests may leave either saved group collapsed. Restore only disposable
 // fixture groups explicitly, never infer a hidden concrete saved row.
 for(const g of ['A','B']){
  const group=text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-'+g)
  await cdp.eval(`(${group})?.scrollIntoView({block:'nearest'});true`)
  if(await cdp.eval(`(${group})?.getAttribute('aria-expanded')==='false'`))await click(group)
  await wait('synthetic clipboard saved group expanded '+g,()=>cdp.eval(`(${group})?.getAttribute('aria-expanded')==='true'`))
 }
 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
 const a=await open('A'),b=await open('B')
 const base={[a]:await tx(a),[b]:await tx(b)}
 const diagnostics={stage:'peers-open',peers:[a,b],nativeDialogs:[],eventWitnesses:[],triggerWitnesses:[],wire:[]}
 const persist=async stage=>{diagnostics.stage=stage;await progress(diagnostics)}
 await persist('peers-open')
 const witness=async()=>{for(const s of [a,b,...prior]){const expected=base[s]??priorTx[s],actual=await tx(s);diagnostics.wire.push({peer:s,expectedBytes:expected.length,actualBytes:actual.length,matchesAtCapture:expected.equals(actual)});await persist('checking-wire');await exact(s,expected)}}

 const anchor=s=>`window.__wdClipPanes[${JSON.stringify(s)}]`,terminal=s=>`(${anchor(s)})?.querySelector('.xterm-helper-textarea')`
 const focus=async s=>{
  // Select exact existing tab via verified saved profile badge (no launch),
  // or click the actual visible terminal after switching.
  if(!await cdp.eval(`!!document.querySelector('tab-body.active')?.contains(${anchor(s)})`)){
   await click(q('.profile-row[data-saved-profile-id="ssh:custom:wd-rc8-'+s[0]+'"] button.profile-open-switch'))
  }
  await wait('exact target terminal visible',()=>cdp.eval(`!!document.querySelector('tab-body.active')?.contains(${anchor(s)})&&!!(${anchor(s)})?.getClientRects().length`))
  await dockTrustedClick(`(${anchor(s)})?.querySelector('.xterm-screen')`,'clipboard exact synthetic terminal')
  await wait('exact target textarea',()=>cdp.eval(`document.activeElement===${terminal(s)}`))
 }
 const setMode=async(s,which)=>{
  await writeFile(control,'CLIP_MODE_'+s+'_'+which)
  await wait('actual peer mode '+which,async()=>(await status()).sessions[s].events.includes('rc33-clip-'+which))
  await wait('actual rendered peer mode marker '+which,()=>cdp.eval(`(${anchor(s)})?.querySelector('.xterm-rows')?.textContent.includes(${JSON.stringify('WD_CLIP_MODE_'+s+'_'+which)})`))
 }
 const trigger=async(s,payload)=>{
  await focus(s);await clipboard(payload)
  assert.equal(await cdp.eval(`(()=>{const e=${terminal(s)};if(!e||e!==document.activeElement)return false;window.__wdPasteEvents=[];window.__wdPasteWatch=v=>{window.__wdPasteEvents.push({type:v.type,trusted:v.isTrusted,target:v.target===e,active:document.activeElement===e,key:v.key??null,code:v.code??null,keyCode:v.keyCode??null,ctrl:v.ctrlKey??null,shift:v.shiftKey??null})};for(const k of ['paste','keydown','keyup'])window.addEventListener(k,window.__wdPasteWatch,true);return true})()`),true)
  await persist('focused-exact-textarea-before-native-trigger')
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc33-clipboard-send-hotkey.ps1',import.meta.url)),'-OwnerPid',String(app.pid)],{windowsHide:true,timeout:15000})
  const result=JSON.parse(stdout.trim());diagnostics.triggerWitnesses.push(result);await persist('native-keyboard-triggered');assert.ok(result.pass&&result.ownedForeground&&result.scanCodes?.length===3&&result.scanCodes.every(n=>n>0))
 }
 const events=async()=>{const r=await cdp.eval(`(()=>{const x=window.__wdPasteEvents;for(const k of ['paste','keydown','keyup'])window.removeEventListener(k,window.__wdPasteWatch,true);return x})()`);diagnostics.eventWitnesses.push(r);await persist('captured-actual-events-before-assert');assert.ok(r.some(x=>x.type==='keydown'&&x.code==='KeyV'&&x.trusted&&x.target&&x.ctrl&&x.shift),'missing actual CtrlShiftV target witness');return r}
 const native=async(action,kind,marker)=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc33-control-paste-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-CommandText',marker,'-Action',action,'-Kind',kind],{windowsHide:true,timeout:25000});const r=JSON.parse(stdout.trim());diagnostics.nativeDialogs.push(r);await persist('observed-native-dialog-'+action);assert.ok(r.pass&&r.defaultCancel&&r.matchingCommandText&&r.kind===kind);return r}
 const marker='WD_PASTE_'+nonce
 const payload=marker+'\x03safe'
 const framed=p=>Buffer.from('\x1b[200~'+p+'\x1b[201~')
 for(const s of [a,b]){await writeFile(control,'PAUSE_UTF8_'+s);await wait('clipboard peer paused '+s,async()=>(await status()).sessions[s].searchPaused)}
 await setMode(b,'raw');await focus(a);await setMode(a,'raw')
 if(mode==='baseline'){
  // Diagnostic-only vulnerable predecessor. Never a release acceptance.
  await trigger(a,payload)
  const raw=await wait('unsafe baseline peer received unapproved control bytes',async()=>{const x=await tx(a);return x.length>base[a].length?x:null},5000)
  await delay(500);const final=(await tx(a)).subarray(base[a].length)
  assert.ok(final.length>0&&final.includes(Buffer.from(payload)), 'expected vulnerable raw peer witness')
  const witness={expectedVulnerability:true,rawHex:final.toString('hex'),copies:final.length/Buffer.byteLength(payload),trusted:await events()}
  for(const s of prior)await exact(s,priorTx[s]);await exact(b,base[b])
  for(const s of [a,b]){await focus(s);await command('Close focused pane');await wait('baseline isolated peer closed',async()=>(await status()).sessions[s].closed)}
  return witness
 }
 const hotkeyRow=`[...document.querySelectorAll('hotkey-settings-tab .row')].find(e=>e.querySelector('.hotkey-name-cell')?.textContent.trim()==='Paste from clipboard')`
 const nativeBind=`[...((${hotkeyRow})?.querySelectorAll('multi-hotkey-input .item')??[])].find(e=>e.querySelector('.stroke')?.textContent.replace(/[+\\-\\s]/g,'').toLowerCase()==='ctrlshiftv')`
 const bindValue=()=>cdp.eval(`!!(${nativeBind})`)
 const settings=async()=>{
  await command('Settings');await wait('clipboard real Settings tab',()=>cdp.eval('!!document.querySelector("settings-tab")'))
 }
 const editBinding=async(enabled)=>{
  await settings();await click(text('settings-tab .nav-pills a span','Hotkeys'))
  const search=q('hotkey-settings-tab input[type=search]')
  await click(search);await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:'Paste from clipboard'})
  await wait('actual clipboard hotkey row',()=>cdp.eval(`!!(${hotkeyRow})`))
  if(enabled){
   assert.equal(await bindValue(),false)
   await click(`(${hotkeyRow})?.querySelector('.add')`)
   await wait('actual hotkey input modal',()=>cdp.eval('!!document.querySelector("hotkey-input-modal")'))
   await key('V','KeyV',86,10)
   await wait('actual configured clipboard chord restored',async()=>await bindValue()&&!await cdp.eval('!!document.querySelector("hotkey-input-modal")'))
  }else{
   assert.equal(await bindValue(),true)
   await click(`(${nativeBind})?.querySelector('.remove')`)
   await wait('actual configured clipboard chord removed',async()=>!(await bindValue()))
  }
  await command('Close tab');await witness()
 }
 const warn=async enabled=>{
  await settings();await click(text('settings-tab .nav-pills a span','Terminal'))
  // TerminalSettingsTabComponent has no component selector: it is created
  // dynamically by settings-tab-body as ng-component. Scope to the selected
  // real settings body, exact title and unique enabled checkbox.
  const toggle=`(()=>{const nav=[...document.querySelectorAll('settings-tab .nav-pills a.active')].find(e=>e.querySelector('span')?.textContent.trim()==='Terminal');if(!nav)return null;const rows=[...document.querySelectorAll('settings-tab settings-tab-body .form-line')].filter(e=>e.getClientRects().length&&e.querySelector('.title')?.textContent.trim()==='Warn on multi-line paste');if(rows.length!==1)return null;const inputs=rows[0].querySelectorAll('toggle input[type="checkbox"]');return inputs.length===1&&inputs[0].getClientRects().length&&!inputs[0].disabled?inputs[0]:null})()`
  diagnostics.settings??=[]
  const priorValue=await wait('actual warning checkbox',async()=>{const v=await cdp.eval(`(()=>{const e=${toggle};return {checked:e?.checked??null,found:!!e,activeNav:[...document.querySelectorAll('settings-tab .nav-pills a.active')].map(e=>e.innerText.trim()),titles:[...document.querySelectorAll('settings-tab settings-tab-body .form-line .title')].map(e=>e.textContent.trim())}})()`);diagnostics.settings.push(v);await persist('actual-warning-checkbox-search');return v.found?v:null})
  assert.equal(priorValue.checked,!enabled,'Expected fixture warning setting before explicit UI change')
  await cdp.eval(`(${toggle})?.scrollIntoView({block:'center'});true`)
  await dockTrustedClick(toggle,'actual multiline warning checkbox')
  await wait('actual warning set '+enabled,()=>cdp.eval(`(${toggle})?.checked===${enabled}`))
  diagnostics.settings.push({before:priorValue.checked,after:enabled,actualTrustedClick:true});await persist('actual-warning-checkbox-changed')
  await command('Close tab');await witness()
 }
 const evidence={nativeDialogs:[],eventWitnesses:[],exactWrites:[]}
 const confirmed=async(s,kind,raw,result,expected)=>{
  await trigger(s,raw);const obs=await native('Observe',kind,marker);evidence.nativeDialogs.push(obs);await witness()
  const ack=await native(result,kind,marker);evidence.nativeDialogs.push(ack)
  if(expected){base[s]=Buffer.concat([base[s],expected]);evidence.exactWrites.push(expected.toString('hex'))}
  await witness();evidence.eventWitnesses.push(await events())
 }
 // Actual configured shortcut, native dialog cancellation and exact ordinary
 // approval; no duplicated Chromium native paste.
 await confirmed(a,'Controls',payload,'Cancel')
 await confirmed(a,'Controls',payload,'Paste',Buffer.from(payload))
 await editBinding(false)
 // Unmapped native OS paste event still must take the same guarded path.
 await confirmed(a,'Controls',payload,'Cancel')
 assert.ok(evidence.eventWitnesses.at(-1).some(e=>e.type==='paste'&&e.trusted&&e.target))
 await warn(false);await focus(a);await setMode(a,'alternate')
 await confirmed(a,'Controls',payload,'Paste',Buffer.from(payload))
 assert.ok(evidence.eventWitnesses.at(-1).some(e=>e.type==='paste'&&e.trusted&&e.target))
 await setMode(a,'normal');await warn(true)
 await focus(a)
 // Reject both explicit terminators before any transport writes.
 for(const markerEnd of ['\x1b[201~','\x9b201~']){
  await trigger(a,marker+markerEnd+'tail')
  const notice=`[...document.querySelectorAll('.toast,.toast-message,[role="alert"]')].some(e=>e.getClientRects().length&&e.textContent.includes('Clipboard contains an embedded bracketed-paste end marker; paste refused'))`
  await wait('visible bracketed refusal',()=>cdp.eval(notice))
  await witness();evidence.eventWitnesses.push(await events());await wait('first refusal expired before next literal',()=>cdp.eval(`!(${notice})`),20000)
 }
 await editBinding(true)
 await confirmed(a,'Multiline',marker+'\nnext','Paste',framed(marker+'\rnext'))
 await trigger(a,marker+'ordinary');base[a]=Buffer.concat([base[a],framed(marker+'ordinary')]);await witness();evidence.eventWitnesses.push(await events())
 await focus(a);await trigger(a,payload);evidence.nativeDialogs.push(await native('Observe','Controls',marker));await witness()
 await writeFile(control,'RC33_CLOSE_'+a);await wait('old SSH peer closed before approval',async()=>(await status()).sessions[a].closed)
 // If native dialog was kept visible, explicitly approve stale snapshot; must
 // not redirect to B or any new peer. Bridge closes only the old connection.
 evidence.nativeDialogs.push(await native('Paste','Controls',marker));await witness();evidence.eventWitnesses.push(await events())
 const afterPeers=await connections();assert.deepEqual(afterPeers,[...prior,a,b].sort())
 // A future connection cannot inherit stale pending clipboard bytes. If the
 // original pane survived disconnection, exercise actual reconnect on that
 // pane; otherwise use one explicit fresh saved fixture launch.
 let replacement,actualReconnect=false
 await writeFile(control,'')
 if(await cdp.eval(`!!(${anchor(a)})?.isConnected`)){
  await focus(a)
  const reconnect=`[...document.querySelectorAll('.workspace-toolbar button')].find(e=>!e.hasAttribute('aria-label')&&e.textContent.trim()==='Reconnect'&&!e.disabled)`
  const connect=`[...document.querySelectorAll('.workspace-toolbar button')].find(e=>!e.hasAttribute('aria-label')&&e.textContent.trim()==='Connect'&&!e.disabled)`
  const button=await cdp.eval(`!!(${reconnect})`)?reconnect:connect
  await wait('actual disconnected pane reconnect control',()=>cdp.eval(`!!(${button})`))
  await dockTrustedClick(button,'explicit replacement connection')
  replacement=await wait('exact replacement A peer created',async()=>{const d=(await connections()).filter(s=>!afterPeers.includes(s));return d.length===1&&d[0].startsWith('A')?d[0]:null})
  await ready(replacement);await focusS(replacement)
  actualReconnect=true
 }else replacement=await open('A')
 const replacementBase=await tx(replacement);assert.equal(replacementBase.length,0)
 await delay(350);await exact(replacement,replacementBase);await witness()
 await command('Close focused pane');await wait('replacement A peer closed',async()=>(await status()).sessions[replacement].closed)
 await exact(replacement,replacementBase);await witness()
 evidence.staleReplacement={peer:replacement,actualReconnect,zeroTX:true}

 // Close both exact session tabs using saved-profile focus instead of launch.
 for(const s of [a,b]){
  if(await cdp.eval(`!!(${anchor(s)})?.isConnected`)){await focus(s);await command('Close focused pane')}
  await wait('exact clipboard peer closed',async()=>(await status()).sessions[s].closed)
  await exact(s,base[s])
 }
 await shot('rc33-clipboard-native-after.png')
 return {...evidence,pass:true,mappedAndNativePaths:true,readableDefaultCancel:true,exactSinglePayload:true,alternateWarningDisabled:true,embeddedTerminatorBothRejected:true,normalAndMultilineFramesExact:true,staleApprovalZeroTX:true,peerBZeroTX:true}
}
