import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {readFile,writeFile,mkdir,rm,rmdir,realpath} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {poll,delay,samePath} from './smoke-lib.mjs'
const js=JSON.stringify,sha=b=>createHash('sha256').update(b).digest('hex'),port='COM293',key='__wdRc34Batch'
const panel='serial-tab .serial-payload-panel:has(input[aria-label="ZMODEM batch files"])'
export function installBatchPeer(key,path){
 const req=window.nodeRequire||(typeof require==='function'?require:window.require),binding=req('@serialport/bindings-cpp').autoDetect(),check=(b,m)=>{if(!b)throw Error(m)},same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
 check(!window[key]&&path==='COM293','Unsafe batch synthetic boundary')
 const desc=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)]))
 const restore=()=>{for(const k of ['list','open']){if(desc[k])Object.defineProperty(binding,k,desc[k]);else delete binding[k]}}
 const state={opens:[],active:null,listCalls:0,scenarios:[],faults:[],ordinaryRx:0,unarmedExpected:0,remoteDisconnects:0,
  snapshot(){return {opens:this.opens,listCalls:this.listCalls,active:!!this.active,scenarios:this.scenarios.map(t=>({name:t.name,step:t.step,writes:t.writes,wire:t.wire,received:t.received,metadata:t.metadata,eofs:t.eofs,finalOO:t.finalOO,closed:t.closed})),faults:this.faults,ordinaryRx:this.ordinaryRx,unarmedExpected:this.unarmedExpected,remoteDisconnects:this.remoteDisconnects}},
  unarmed(bytes){check(this.active&&!this.active.transfer&&this.ordinaryRx===this.unarmedExpected,'Unsafe prearm');this.unarmedExpected+=bytes.length;this.active.inject(bytes)},
  disconnectUnarmed(){check(this.active&&!this.active.transfer,'Unarmed native peer not ready');this.remoteDisconnects++;this.active.disconnect()},
  arm(name,plan){check(this.active&&!this.active.transfer&&!this.scenarios.some(x=>x.name===name)&&['crc16','crc32','skip','cancel','blur','ctrlc'].includes(name),'Unavailable synthetic transfer');const t={name,plan,step:0,writes:[],wire:[],received:[[],[],[]],metadata:[],eofs:[],started:false,closed:false,finalOO:false};this.scenarios.push(t);this.active.transfer=t},
  start(){const t=this.active?.transfer;check(t&&!t.started&&!t.step,'Bad fresh receiver boundary');t.started=true;this.active.inject(t.plan.init)},
  end(){const t=this.active?.transfer;check(t?.finalOO&&t.step===t.plan.steps.length,'Batch incomplete');this.active.transfer=null},
  dispose(){check(!this.active,'Synthetic port not released');restore();delete window[key]}
 }
 const list=async()=>{state.listCalls++;return [{path,manufacturer:'Synthetic ordered ZMODEM batch peer'}]}
 const open=async opts=>{
  check(opts.path===path&&!state.active&&opts.baudRate===115200&&opts.dataBits===8&&opts.stopBits===1&&opts.parity==='none'&&!opts.xon&&!opts.xoff&&!opts.xany,'Unexpected serial open')
  state.opens.push({path:opts.path,baudRate:opts.baudRate});let pending,queue=[]
  const err=()=>Object.assign(Error('Synthetic closed'),{canceled:true})
  const pump=()=>{if(!pending||!queue.length)return;const {buffer,length,offset,resolve}=pending;pending=null;const b=queue.splice(0,length);buffer.set(b,offset);if(!p.transfer)state.ordinaryRx+=b.length;resolve({buffer,bytesRead:b.length})}
  const decode=(bytes,w)=>{
   check(bytes[0]===42&&bytes[1]===24&&bytes[2]===(w===16?65:67),'Invalid actual binary header');let i=3
   const read=()=>{let x=bytes[i++];check(x!==undefined,'Truncated packet');if(x===24){const e=bytes[i++];x=e===108?127:e===109?255:e^64}return x}
   const header=Array.from({length:5+w/8},read),type=header[0],value=(header[1]|header[2]<<8|header[3]<<16|header[4]<<24)>>>0,out=[]
   while(!(bytes[i]===24&&bytes[i+1]===107)){check(i<bytes.length&&out.length<2048,'Invalid actual payload');out.push(read())};i+=2;for(let n=0;n<w/8;n++)read()
   check(bytes[i]===17&&i===bytes.length-1,'Invalid tail');return {type,value,out}
  }
  const p={isOpen:true,transfer:null,remoteGone:false,
   disconnect(){check(this.isOpen&&!this.remoteGone&&!this.transfer,'Synthetic remote already disconnected or active');this.remoteGone=true;if(pending){const {reject}=pending;pending=null;reject(Error('Synthetic remote disconnected'))}},
   inject(b){check(this.isOpen&&queue.length+b.length<8192,'Unsafe receive');queue.push(...b);pump()},
   read(buffer,offset,length){if(!this.isOpen)return Promise.reject(err());if(this.remoteGone)return Promise.reject(Error('Synthetic remote disconnected'));check(!pending,'Concurrent read');return new Promise((resolve,reject)=>{pending={buffer,offset,length,resolve,reject};pump()})},
   async write(buffer){
    try{const b=[...buffer],t=this.transfer;if(!b.length)return;check(t?.started,'TX before explicit fresh receiver')
     const s=t.plan.steps[t.step];check(s&&same(b,s.out),'Independent CRC/wire mismatch '+t.step);t.step++;t.writes.push(b.length);t.wire.push(b)
     if(s.kind==='data'||s.kind==='metadata'){const d=decode(b,t.plan.width);if(s.kind==='data'){check(d.type===10&&d.value===s.offset&&t.received[s.index].length===d.value,'Bad ordered offset');t.received[s.index].push(...d.out)}else{check(d.type===4&&d.value===0x01070000,'Bad protection metadata');t.metadata.push({index:s.index,bytes:d.out})}}
     if(s.kind==='eof'){t.eofs.push(s.index)}
     if(s.kind==='oo'){check(t.step===t.plan.steps.length,'Premature final OO');t.finalOO=true}
     if(s.rx.length)this.inject(s.rx)
    }catch(e){state.faults.push(String(e));throw e}
   },
   async drain(){},async flush(){queue=[]},async update(){throw Error('Unexpected baud change')},
   async close(){this.isOpen=false;if(pending){pending.reject(err());pending=null};queue=[];if(this.transfer){this.transfer.closed=true;this.transfer=null};state.active=null}
  };state.active=p;return p
 }
 try{for(const [k,v] of Object.entries({list,open}))Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v});check(req('@serialport/bindings-cpp').autoDetect().open===open,'Native deny boundary failed');Object.defineProperty(window,key,{configurable:true,value:state})}catch(e){restore();throw e}
 return true
}
const fixture=(cdp,expr)=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing synthetic batch fixture');return ${expr}})()`)
const stats=cdp=>fixture(cdp,'f.snapshot()')
const wait=(label,fn,timeout=20000)=>poll(fn,timeout).catch(()=>{throw Error('RC34 batch '+label)})
const action=(t)=>`[...document.querySelectorAll(${js(panel+' button')})].find(e=>e.textContent.trim()===${js(t)})`
const statusText=cdp=>cdp.eval(`document.querySelector(${js(panel+' [role="status"]')})?.textContent.trim()??''`)
async function click(cdp,selector,text,trace){
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdRc34BatchCandidate=e;":"if(window.__wdRc34BatchCandidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdRc34BatchClick=null;e.addEventListener('click',ev=>{window.__wdRc34BatchClick={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
        +"return {state:'hit',x,y}})()")
    const stable=(a,b)=>a?.state==='hit'&&b?.state==='hit'&&Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1
    const row={label,attempts:[],dispatched:false}
    trace.push(row)
    const deadline=Date.now()+20000
    let point=null
    for(let n=1;n<=80&&Date.now()<deadline;n++){
        const p=await locate('start')
        const attempt={n,p};row.attempts.push(attempt)
        if(p.state!=='hit'){await delay(120);continue}
        await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mouseMoved',button:'none'})
        await delay(120)
        const q=attempt.q=await locate('sample')
        if(!stable(p,q)){await delay(120);continue}
        await delay(80)
        const r=attempt.r=await locate('sample')
        if(!stable(q,r)){await delay(120);continue}
        const a=attempt.arm=await locate('arm',{x:r.x,y:r.y})
        if(!stable(r,a)){await delay(120);continue}
        point={x:r.x,y:r.y};break
    }
    assert.ok(point,'RC34 ZMODEM batch: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdRc34BatchClick'))
    row.proof=proof
    assert.deepEqual(proof,{trusted:true,within:true})
}
export async function verifyRC34ZBatch(cdp,{configFile,evidenceDir,appPid,exe,run,python}){
 assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
 assert.ok(samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
 const root=join(await realpath(dirname(configFile)),'WD-RC34-ZBATCH-'+randomBytes(8).toString('hex'));await mkdir(root)
 const {stdout}=await run(python,[fileURLToPath(new URL('./rc34-zbatch-peer.py',import.meta.url))],{windowsHide:true,timeout:60000,maxBuffer:1024*1024})
 const v=JSON.parse(stdout),manifest=v.manifest;assert.equal(sha(Buffer.from(manifest)),v.batchSha256)
 const paths=[]
 for(const f of v.files){const b=Buffer.from(f.data);assert.equal(sha(b),f.sha256);const p=join(root,f.name);await writeFile(p,b,{flag:'wx'});paths.push(p)}
 const evidence={pass:false,checks:{},physicalSerialOpenTested:false,physicalSerialRxTxTested:false,independentPythonCrc:true,clicks:[],nativeDialogs:[],batchSha256:v.batchSha256}
 const guiClick=(selector,label)=>click(cdp,selector,label,evidence.clicks)
 const clean=async()=>{const t=await stats(cdp);assert.deepEqual(t.faults,[]);return t}
 const scenario=async n=>(await stats(cdp)).scenarios.find(x=>x.name===n)
 const runNative=async(action)=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc34-zbatch-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Root',root,'-ManifestUtf8Base64',Buffer.from(manifest).toString('base64'),'-Sha256',v.batchSha256,'-Action',action],{windowsHide:true,timeout:60000});return JSON.parse(stdout.trim())}
 const native=async(action)=>{const z=await runNative(action);assert.ok(z.pass&&z.owned&&z.exactEndpoint&&z.exactFile&&z.exactHash&&z.exactPrompt&&z.defaultCancel&&z.action===action);evidence.nativeDialogs.push(z)}
 const expectedNames=v.files.map(f=>f.name+' ('+f.data.length+' bytes)')
 const selectFiles=async()=>{if(!await cdp.eval(`!!document.querySelector(${js(panel)})`))await guiClick('serial-tab terminal-toolbar button','File transfer')
  const d=await cdp.call('DOM.getDocument',{depth:0}),r=await cdp.call('DOM.querySelector',{nodeId:d.root.nodeId,selector:panel+' input[aria-label="ZMODEM batch files"]'});assert.ok(r.nodeId);await cdp.call('DOM.setFileInputFiles',{nodeId:r.nodeId,files:paths})
  const selection=await wait('exact ordered visible three-file selection with cleared native picker',()=>cdp.eval(`(()=>{const e=document.querySelector(${js(panel+' input[aria-label="ZMODEM batch files"]')}),names=[...document.querySelectorAll(${js(panel+' .text-break')})].map(n=>n.textContent.trim()),button=${action('Upload batch with ZMODEM')};return e&&e.multiple&&e.files.length===0&&JSON.stringify(names)===JSON.stringify(${js(expectedNames)})&&button&&!button.disabled?{names,pickerCleared:true}:null})()`))
  assert.deepEqual(selection,{names:expectedNames,pickerCleared:true});(evidence.selections??=[]).push(selection)
 }
 const reconnect=async()=>{const n=(await stats(cdp)).opens.length;await guiClick('serial-tab terminal-toolbar button','Connect');await wait('exact synthetic reconnect',async()=>{const x=await stats(cdp);return x.active&&x.opens.length===n+1})}
 const start=async n=>{await selectFiles();await guiClick(panel+' button','Upload batch with ZMODEM');await native('Probe');await clean();await native('ConfirmUpload');await wait('fresh manual receiver',async()=>/Waiting for a fresh ZMODEM receiver/.test(await statusText(cdp)));await fixture(cdp,`(f.arm(${js(n)},${js(v.plans[n])}),true)`);await fixture(cdp,'(f.start(),true)')}
 const exactWire=async n=>{const t=await scenario(n),p=v.plans[n];assert.equal(t.step,p.steps.length);assert.deepEqual(t.wire,p.steps.map(x=>x.out));assert.deepEqual(t.writes,p.steps.map(x=>x.out.length));return t}
 try{
  assert.ok(await cdp.eval('('+installBatchPeer.toString()+')('+[key,port].map(js).join(',')+')'))
  await guiClick('.workspace-toolbar button.workspace-action','Serial')
  await guiClick('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title','WD-RC6-SERIAL-ASK')
  await wait('synthetic native list',async()=>(await stats(cdp)).listCalls>0)
  await guiClick('selector-modal a.list-group-item .title','115200');await wait('sole COM293 open',async()=>(await stats(cdp)).opens.length===1)
  await selectFiles();await guiClick(panel+' button','Upload batch with ZMODEM');await native('Probe')
  await fixture(cdp,`(f.unarmed(${js(v.plans.crc32.init)}),true)`);await wait('unarmed negotiation delivered but no writes',async()=>{const t=await stats(cdp);return t.ordinaryRx===t.unarmedExpected})
  await clean();await native('ConfirmCancel');await wait('real Cancel status',async()=>/cancelled; no bytes sent/i.test(await statusText(cdp)))
  assert.equal((await clean()).scenarios.length,0);evidence.checks.defaultCancelAndPrearmZeroTX=true
  // Simulate a genuine native remote loss while the actual process-owned
  // consent dialog remains held; late explicit Upload must be useless.
  await selectFiles();await guiClick(panel+' button','Upload batch with ZMODEM');await native('Probe')
  await fixture(cdp,'(f.disconnectUnarmed(),true)');await wait('real stale remote disconnect while dialog pending',async()=>!(await stats(cdp)).active)
  await native('ConfirmUpload')
  await wait('stale dialog release without starting transfer',()=>cdp.eval(`! (${action('Cancel')})||(${action('Cancel')})?.disabled`))
  const stale=await clean();assert.equal(stale.remoteDisconnects,1);assert.equal(stale.scenarios.length,0);assert.equal(stale.opens.length,1)
  await reconnect();await delay(150);assert.equal((await clean()).scenarios.length,0);evidence.checks.staleNativeConsentAfterRemoteDisconnectZeroTX=true
  for(const n of ['crc16','crc32']){
   await start(n);await wait('exact complete '+n,async()=>/ZMODEM batch acknowledged by receiver/.test(await statusText(cdp)),30000);const t=await exactWire(n)
   assert.deepEqual(t.eofs,[0,1,2]);assert.equal(t.metadata.length,3);assert.equal(t.finalOO,true);assert.deepEqual(t.received,v.files.map(f=>f.data))
   await fixture(cdp,'(f.end(),true)');await clean()
   evidence.checks[n]=true;evidence[n]={fileHashes:t.received.map(b=>sha(Buffer.from(b))),writes:t.writes,completedFiles:t.eofs,oneFinalOO:t.wire.filter(b=>b.length===2&&b[0]===79&&b[1]===79).length===1}
  }
  await start('skip');await wait('remote skip closes serial queue',async()=>!(await stats(cdp)).active);const skip=await exactWire('skip')
  assert.deepEqual(skip.eofs,[0]);assert.equal(skip.metadata.length,2);assert.deepEqual(skip.received,[v.files[0].data,[],[]]);assert.equal(skip.finalOO,false);assert.equal(skip.closed,true);evidence.checks.remoteSecondFileSkipStopsQueue=true
  await reconnect()
  await start('cancel');await wait('first file EOF observed before receiving RINIT',async()=>(await scenario('cancel')).eofs.length===1)
  const beforeCancel=await exactWire('cancel');assert.equal(beforeCancel.metadata.length,1);await guiClick(panel+' button','Cancel')
  await wait('actual cancellation closes synthetic session',async()=>!(await stats(cdp)).active)
  const cancelled=await exactWire('cancel');assert.equal(cancelled.finalOO,false);assert.equal(cancelled.closed,true);assert.deepEqual(cancelled.received,[v.files[0].data,[],[]]);evidence.checks.cancelStopsRemainingFilesAndCloses=true
  await reconnect()
  await start('blur');await wait('first EOF held before actual tab blur',async()=>(await scenario('blur')).eofs.length===1)
  const preBlur=await exactWire('blur');assert.equal(preBlur.metadata.length,1)
  await guiClick('.workspace-toolbar button[aria-label="Settings"]')
  await wait('actual other local Settings tab focused',()=>cdp.eval('!!document.querySelector("tab-body.active settings-tab")'))
  await wait('active batch closes after actual tab blur',async()=>!(await stats(cdp)).active)
  const blurred=await exactWire('blur');assert.equal(blurred.closed,true);assert.equal(blurred.finalOO,false);assert.deepEqual(blurred.received,[v.files[0].data,[],[]])
  evidence.checks.actualTabBlurStopsRemainingFiles=true
  await guiClick('tab-header.active .buttons button','×');await wait('local Settings closed without reopening serial',()=>cdp.eval('!document.querySelector("settings-tab")&&!!document.querySelector("tab-body.active serial-tab")'))

  await reconnect()
  await start('ctrlc');await wait('first EOF held for actual clipboard and physical Ctrl+C',async()=>(await scenario('ctrlc')).eofs.length===1)
  const held=await exactWire('ctrlc');assert.equal(held.metadata.length,1)
  await guiClick('tab-body.active serial-tab .xterm-screen');await wait('actual terminal textarea focused',()=>cdp.eval(`document.activeElement?.matches('tab-body.active serial-tab .xterm-helper-textarea')===true`))
  // An owned CI clipboard containing exactly ETX must not open a modal or
  // cancel a leased transfer. Explicit keyboard Ctrl+C retains cancellation.
  const setClipboard=async(clear=false)=>{
   const cmd=clear?"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;[Windows.Forms.Clipboard]::Clear()":"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;[Windows.Forms.Clipboard]::SetText([string][char]3);[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText()))"
   const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',cmd],{windowsHide:true,timeout:10000});if(!clear)assert.equal(stdout.trim(),'Aw==')
  }
  await setClipboard()
  try{
   assert.equal(await cdp.eval(`(()=>{const e=document.activeElement;if(!e?.matches('tab-body.active serial-tab .xterm-helper-textarea'))return false;window.__wdBatchClipboardKeys=[];window.__wdBatchClipboardWatch=v=>{if(v.code==='KeyV')window.__wdBatchClipboardKeys.push({type:v.type,trusted:v.isTrusted,target:v.target===e,ctrl:v.ctrlKey,shift:v.shiftKey})};for(const type of ['keydown','keyup'])document.addEventListener(type,window.__wdBatchClipboardWatch,true);return true})()`),true)
   await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'V',code:'KeyV',windowsVirtualKeyCode:86,modifiers:10})
   await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'V',code:'KeyV',windowsVirtualKeyCode:86,modifiers:10})
   const clipboardGuard=await runNative('AssertNoClipboard')
   assert.ok(clipboardGuard.pass&&clipboardGuard.owned&&clipboardGuard.noClipboardDialog&&clipboardGuard.action==='AssertNoClipboard')
   const keys=await cdp.eval(`(()=>{for(const type of ['keydown','keyup'])document.removeEventListener(type,window.__wdBatchClipboardWatch,true);return window.__wdBatchClipboardKeys})()`)
   assert.ok(keys.some(k=>k.type==='keydown'&&k.trusted&&k.target&&k.ctrl&&k.shift),'missing trusted focused paste chord')
   assert.equal((await clean()).active,true);assert.deepEqual(await exactWire('ctrlc'),held)
   evidence.clipboardGuard={...clipboardGuard,keys,clipboardBase64:'Aw==',noExtraTX:true}
   evidence.checks.clipboardETXDoesNotCancelLeasedBatch=true
  }finally{await setClipboard(true)}
  assert.equal(await cdp.eval(`(()=>{const e=document.activeElement;if(!e?.matches('tab-body.active serial-tab .xterm-helper-textarea'))return false;window.__wdBatchCtrlCWitness=[];for(const type of ['keydown','keyup'])document.addEventListener(type,v=>{if(v.code==='KeyC')window.__wdBatchCtrlCWitness.push({type:v.type,trusted:v.isTrusted,target:v.target===e,ctrl:v.ctrlKey})},{capture:true,once:true});return true})()`),true)
  await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})
  await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})
  await wait('physical Ctrl+C closes partially completed batch and cancels queue',async()=>!(await stats(cdp)).active)
  const ctrlc=await exactWire('ctrlc');assert.equal(ctrlc.closed,true);assert.equal(ctrlc.finalOO,false);assert.deepEqual(ctrlc.received,[v.files[0].data,[],[]])
  const ctrlKeys=await cdp.eval('window.__wdBatchCtrlCWitness');assert.ok(ctrlKeys.some(k=>k.type==='keydown'&&k.trusted&&k.target&&k.ctrl),'missing trusted focused physical Ctrl+C')
  evidence.physicalCtrlC={keys:ctrlKeys,noExtraTX:true};evidence.checks.physicalCtrlCStopsRemainingBatch=true
  await guiClick('tab-header.active .buttons button','×');await wait('batch serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
  const final=await clean();assert.equal(final.active,false);assert.deepEqual(final.opens,Array.from({length:5},()=>({path:port,baudRate:115200})));evidence.peer=final
  for(let i=0;i<paths.length;i++){assert.equal(sha(await readFile(paths[i])),v.files[i].sha256);await rm(paths[i])};await rmdir(root);await fixture(cdp,'(f.dispose(),true)')
  evidence.checks.cleanupAndOriginalBytesExact=true;evidence.pass=true
  if(evidenceDir)await writeFile(join(evidenceDir,'rc34-zbatch-native.json'),JSON.stringify(evidence,null,2))
  return evidence
 }catch(error){evidence.error=String(error?.message??error);try{evidence.peer=await stats(cdp)}catch{};if(evidenceDir)await writeFile(join(evidenceDir,'rc34-zbatch-native.json'),JSON.stringify(evidence,null,2));throw error}
}
