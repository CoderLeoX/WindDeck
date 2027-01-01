// Disposable Windows QA only. Exact packaged SerialTab, native confirmation,
// and a deny-only cached serial binding with an independent Python ledger.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, readdir, mkdir, rm, rmdir, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { poll, delay, samePath } from './smoke-lib.mjs'
const key='__wdRc29ZUploadPeer',port='COM297',profile='WD-RC6-SERIAL-ASK'
const toolbar='serial-tab terminal-toolbar button'
const receivePanel='serial-tab .serial-payload-panel:has(select[aria-label="XMODEM block size"])'
const receiveButtons=receivePanel+' button',fileSelector=receivePanel+' input[aria-label="XMODEM file"]'
const js=JSON.stringify,sha=b=>createHash('sha256').update(b).digest('hex')
export async function vectors(run,python){
 const {stdout}=await run(python,[fileURLToPath(new URL('./rc29-zmodem-peer.py',import.meta.url))],{windowsHide:true,timeout:60000,maxBuffer:1024*1024})
 const v=JSON.parse(stdout.trim()),payload=Buffer.from(v.payload)
 assert.equal(payload.length,1025);assert.equal(payload.at(-1),26);assert.equal(sha(payload),v.sha)
 return {...v,payload}
}
// Independently generated entire expected binary write vectors are compared
// at actual native binding boundary; only exact validated data enter peer file.
export function installZUploadPeer(key,path){
 const req=window.nodeRequire||(typeof require==='function'?require:window.require),module=req('@serialport/bindings-cpp'),binding=module.autoDetect()
 const check=(v,m)=>{if(!v)throw Error(m)},same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
 check(!window[key]&&binding===module.autoDetect()&&path==='COM297','Unsafe synthetic ZMODEM boundary')

 // Decode accepted bytes from actual native writes, not from the expected
 // source array. The preceding whole-wire comparison verifies independent
 // Python CRC and framing. Offsets are also decoded from actual headers.
 const decodeData=(wire,width)=>{
  check(wire[0]===42&&wire[1]===24&&wire[2]===(width===16?65:67),'Expected binary wire')
  let j=3
  const byte=()=>{check(j<wire.length,'Truncated actual wire');let x=wire[j++];if(x===24){check(j<wire.length,'Truncated actual escape');const y=wire[j++];x=y===108?127:y===109?255:y^64}return x}
  const h=Array.from({length:5+(width===16?2:4)},byte)
  check(h[0]===10,'Expected actual ZDATA')
  const offset=(h[1]|h[2]<<8|h[3]<<16|h[4]<<24)>>>0,out=[]
  while(!(wire[j]===24&&wire[j+1]===107)){check(j<wire.length&&out.length<1024,'Actual frame payload overflow');out.push(byte())}
  j+=2
  for(let i=0;i<(width===16?2:4);i++)byte()
  check(wire[j]===17&&j+1===wire.length,'Unexpected actual frame tail')
  return {offset,out}
 }

 const descriptors=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)]))
 const restore=()=>{for(const k of ['list','open']){if(descriptors[k])Object.defineProperty(binding,k,descriptors[k]);else delete binding[k]}}
 const state={listCalls:0,opens:[],active:null,scenarios:[],faults:[],unexpectedTx:[],ordinaryExpected:[],ordinaryTx:[],unarmedBytes:0,unarmedDelivered:0,unarmedActive:false,
  snapshot(){return {listCalls:this.listCalls,opens:this.opens,active:!!this.active,scenarios:this.scenarios.map(t=>({name:t.name,step:t.step,started:t.started,preDrainHeld:t.preDrainHeld,preDrainReleased:t.preDrainReleased,writes:t.writes,wire:t.wire,received:t.received,offsets:t.offsets,accepted:t.accepted,finalOO:t.finalOO,heldDrain:t.heldDrain,releasedDrain:t.releasedDrain,drainFailed:t.drainFailed,closed:t.closed,lateBytes:t.lateBytes,lateDelivered:t.lateDelivered,protocolRX:t.protocolRX,staleProbeBytes:t.staleProbeBytes,staleProbeDelivered:t.staleProbeDelivered,protected:t.protected})),faults:this.faults,unexpectedTx:this.unexpectedTx,ordinaryTx:this.ordinaryTx,unarmedBytes:this.unarmedBytes,unarmedDelivered:this.unarmedDelivered}},
  injectUnarmed(bytes){check(this.active&&!this.active.transfer&&this.unarmedBytes+bytes.length<=512,'Unsafe unarmed inject');this.unarmedActive=true;this.unarmedBytes+=bytes.length;this.active.inject(bytes)},
  unarmedComplete(){check(this.unarmedActive&&this.unarmedDelivered===this.unarmedBytes,'Unarmed RX incomplete');this.unarmedActive=false},
  expectOrdinary(bytes){check(this.active&&!this.active.transfer&&!this.ordinaryExpected.length,'Unsafe ordinary TX expectation');this.ordinaryExpected=bytes},
  arm(name,plan,holdPreDrain=false){check(this.active&&!this.active.transfer&&!this.ordinaryExpected.length&&!this.scenarios.some(t=>t.name===name),'Unavailable synthetic transfer')
   check(['rewind-crc16','rewind-crc32','protect','cancel-button','cancel-ctrlc','late','drain-failure'].includes(name),'Wrong ZMODEM scenario')
   const byte=x=>Number.isInteger(x)&&x>=0&&x<=255,vec=(x,max)=>Array.isArray(x)&&x.length<=max&&x.every(byte)
   check(vec(plan.init,64)&&plan.init.length>0&&[16,32].includes(plan.width)&&Array.isArray(plan.steps)&&plan.steps.length>=1&&plan.steps.length<=12&&plan.steps.every(s=>vec(s.out,4096)&&s.out.length>0&&vec(s.rx,128)&&(s.offset===null||(Number.isInteger(s.offset)&&s.offset>=0&&s.offset<=1025))&&(s.accepted===null||vec(s.accepted,1024))&&[0,180].includes(s.delay)),'Invalid independent vector plan')
   const t={name,plan,holdPreDrain,started:false,preDrainHeld:false,preDrainReleased:false,step:0,writes:[],wire:[],received:[],offsets:[],accepted:[],finalOO:false,heldDrain:false,releasedDrain:false,drainFailed:false,closed:false,lateBytes:0,lateDelivered:0,protocolRX:0,staleProbeBytes:0,staleProbeDelivered:0,protected:name==='protect'?[...Array.from('PRESERVE-Z',c=>c.charCodeAt(0))]:null}
   this.scenarios.push(t);this.active.transfer=t
  },
  probePreDrain(){const t=this.active?.transfer;check(t?.preDrainHeld&&!t.preDrainReleased&&!t.started&&!t.step,'No unarmed held pre-drain');t.staleProbeBytes=t.plan.init.length;this.active.inject(t.plan.init)},
  releasePreDrain(){const t=this.active?.transfer;check(t?.preDrainHeld&&!t.preDrainReleased&&t.staleProbeDelivered===t.staleProbeBytes&&!t.step,'Stale receiver not fully delivered');t.preDrainReleased=true;t.resolvePreDrain()},
  start(){const t=this.active?.transfer;check(t&&!t.started&&!t.step&&(!t.holdPreDrain||t.preDrainReleased),'Not a fresh manually started receiver');t.started=true;t.protocolRX+=t.plan.init.length;this.active.inject(t.plan.init)},
  end(){const t=this.active?.transfer;check(t?.finalOO&&!t.heldDrain&&t.step===t.plan.steps.length&&t.received.length===1025,'Synthetic upload incomplete');this.active.transfer=null},
  injectLate(bytes){const t=this.active?.transfer;check(t?.heldDrain&&!t.releasedDrain&&t.lateBytes+bytes.length<=256,'Invalid bounded held OO probe');t.lateBytes+=bytes.length;this.active.inject(bytes)},
  releaseDrain(fail=false){const t=this.active?.transfer;check(t?.heldDrain&&t.lateDelivered===t.lateBytes&&!t.releasedDrain,'Incomplete held tail');t.releasedDrain=true;t.drainFailed=fail;fail?t.rejectDrain(Error('Synthetic OO drain failed')):t.resolveDrain()},
  dispose(){check(!this.active&&!this.ordinaryExpected.length,'Synthetic port not closed');restore();delete window[key]},
 }
 const list=async()=>{state.listCalls++;return [{path,manufacturer:'Synthetic WindDeck manual ZMODEM receiver'}]}
 const open=async options=>{
  check(options.path===path&&!state.active,'Unexpected native path or concurrent open')
  check(options.baudRate===115200&&options.dataBits===8&&options.stopBits===1&&options.parity==='none'&&!options.xon&&!options.xoff&&!options.xany,'Unexpected serial configuration')
  state.opens.push({path:options.path,baudRate:options.baudRate});let pending=null,queue=[]
  const disconnected=()=>Object.assign(Error('Synthetic port closed'),{canceled:true})
  const pump=()=>{if(!pending||!queue.length)return;const {buffer,offset,length,resolve}=pending;pending=null;const b=queue.splice(0,length);buffer.set(b,offset);const t=p.transfer;if(state.unarmedActive)state.unarmedDelivered+=b.length;if(t?.preDrainHeld&&!t.preDrainReleased)t.staleProbeDelivered+=b.length;if(t?.heldDrain)t.lateDelivered+=b.length;resolve({buffer,bytesRead:b.length})}
  const p={isOpen:true,transfer:null,
   inject(bytes){check(this.isOpen&&queue.length+bytes.length<=4096,'Synthetic RX overflow');queue.push(...bytes);pump()},
   read(buffer,offset,length){if(!this.isOpen)return Promise.reject(disconnected());check(!pending,'Concurrent native read');return new Promise((resolve,reject)=>{pending={buffer,offset,length,resolve,reject};pump()})},
   async write(buffer){check(this.isOpen,'Write after close');const b=[...buffer];if(!b.length)return;const t=this.transfer
    try{
     if(!t?.started){if(!t&&state.ordinaryExpected.length&&same(b,state.ordinaryExpected)){state.ordinaryTx.push(b);state.ordinaryExpected=[];return}state.unexpectedTx.push(b.slice(0,256));throw Error('Unsolicited TX before fresh receiver')}
     const s=t.plan.steps[t.step];check(s&&same(b,s.out),'Unexpected independently framed ZMODEM wire step '+t.step)
     t.step++;t.writes.push(b.length);t.wire.push(b)
     if(s.offset!==null){const decoded=decodeData(b,t.plan.width);check(decoded.offset===s.offset,'Actual wire offset mismatch');t.offsets.push(decoded.offset)
      if(s.accepted!==null){check(decoded.offset===t.received.length&&same(decoded.out,s.accepted),'Actual decoded receiver byte/offset mismatch');t.received.push(...decoded.out);t.accepted.push(t.received.length)}}
     if(same(b,[79,79])){check(t.step===t.plan.steps.length&&t.received.length===1025,'Premature OO');t.finalOO=true}
     if(s.rx.length){const send=()=>{if(!this.isOpen||this.transfer!==t)return;t.protocolRX+=s.rx.length;this.inject(s.rx)};if(s.delay)setTimeout(send,s.delay);else send()}
    }catch(e){state.faults.push(String(e));throw e}},
   async drain(){const t=this.transfer;if(t?.holdPreDrain&&!t.started&&!t.preDrainReleased){check(!t.preDrainHeld,'Duplicate pre-drain');t.preDrainHeld=true;await new Promise(resolve=>{t.resolvePreDrain=resolve});return}
    if(t?.finalOO&&['cancel-button','cancel-ctrlc','late','drain-failure'].includes(t.name)&&!t.releasedDrain){check(!t.heldDrain,'Duplicate held OO drain');t.heldDrain=true;await new Promise((resolve,reject)=>{t.resolveDrain=resolve;t.rejectDrain=reject})}},
   async flush(){queue=[]},async update(){throw Error('Unexpected native baud change')},
   async close(){this.isOpen=false;if(pending){const {reject}=pending;pending=null;reject(disconnected())}if(this.transfer){this.transfer.closed=true;this.transfer.resolvePreDrain?.();this.transfer.resolveDrain?.();this.transfer=null}queue=[];state.active=null},
  };state.active=p;return p
 }
 try{for(const [k,v] of Object.entries({list,open}))Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v});check(module.autoDetect().open===open&&module.autoDetect().list===list,'Native deny boundary not verified');Object.defineProperty(window,key,{configurable:true,value:state})}catch(e){restore();throw e}
 return true
}
const fixture=(cdp,expr)=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing receive fixture');return ${expr}})()`)
const stats=cdp=>fixture(cdp,'f.snapshot()')
async function wait(label,fn,ms=20000){try{return await poll(fn,ms)}catch{throw Error('RC29 Z upload GUI: timeout '+label)}}
// Pre-click geometry may move on hover or in a layout transition. Re-sample
// the exact unique visible target and actual hit without sending any click
// until the same DOM node has settled; never retry a dispatched click.
async function click(cdp,selector,text,trace){
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdRc29Candidate=e;":"if(window.__wdRc29Candidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdRc29Click=null;e.addEventListener('click',ev=>{window.__wdRc29Click={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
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
    assert.ok(point,'RC29 Z upload GUI: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdRc29Click'))
    row.proof=proof
    assert.deepEqual(proof,{trusted:true,within:true})
}
async function shot(cdp,evidenceDir,name){
    if(!evidenceDir)return
    const {data}=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})
    const b=Buffer.from(data,'base64');assert.ok(b.length>1000&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    await writeFile(join(evidenceDir,name),b)
}
const statusText=cdp=>cdp.eval(`document.querySelector(${js(receivePanel+' [role="status"]')})?.textContent.trim()??''`)
const enabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=t=>[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()===t);return !!p&&b('Upload with ZMODEM')?.disabled===false&&b('Cancel')?.disabled===true})()`)
const heldCancelEnabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Cancel');return !!b&&!b.disabled})()`)

export async function verifyZmodemUploadGui(cdp,{configFile,evidenceDir,appPid,exe,run,python}){
 assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
 assert.ok(configFile&&samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")));assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
 const initial=await readFile(configFile,'utf8');assert.ok(initial.includes(profile)&&!initial.includes(port),'Existing exact Ask profile and new synthetic port required')
 const root=join(await realpath(dirname(configFile)),'WD-RC29-ZMODEM-'+randomBytes(8).toString('hex'));await mkdir(root)
 const source=join(root,'synthetic.bin'),v=await vectors(run,python);await writeFile(source,v.payload,{flag:'wx'})
 const evidence={pass:false,physicalSerialOpenTested:false,physicalSerialRxTxTested:false,independentPythonCrc:true,nativeDialogs:[],clickAttempts:[],checks:{},source:{bytes:v.payload.length,sha256:v.sha}}
 const guiClick=(selector,text)=>click(cdp,selector,text,evidence.clickAttempts)
 const clean=async()=>{const s=await stats(cdp);assert.deepEqual(s.faults,[]);assert.deepEqual(s.unexpectedTx,[]);return s}
 const scenario=async name=>(await stats(cdp)).scenarios.find(t=>t.name===name)
 const native=async action=>{
  let stdout;try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc29-zmodem-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Root',root,'-Source',source,'-Sha256',v.sha,'-Action',action],{windowsHide:true,timeout:60000}))}catch(e){console.error('RC29_NATIVE_CONFIRM '+String(e.stderr??'').slice(0,3000));throw e}
  const z=JSON.parse(stdout.trim());assert.ok(z.pass&&z.owned&&z.exactEndpoint&&z.exactFile&&z.exactHash&&z.exactPrompt&&z.defaultCancel&&z.action===action);evidence.nativeDialogs.push(z)
 }
 const selectFile=async()=>{const {root}=await cdp.call('DOM.getDocument',{depth:0}),{nodeId}=await cdp.call('DOM.querySelector',{nodeId:root.nodeId,selector:fileSelector});assert.ok(nodeId);await cdp.call('DOM.setFileInputFiles',{nodeId,files:[source]});await wait('Z upload enabled',()=>enabled(cdp))}
 const openPanel=async()=>{if(!await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer');await selectFile()}
 const keyEvent=(type,key,code,vk,autoRepeat=false)=>cdp.call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,autoRepeat,...(type==='keyDown'&&key.length===1?{text:key,unmodifiedText:key}:{})})
 const focusButton=()=>cdp.eval(`(()=>{const b=[...document.querySelectorAll(${js(receiveButtons)})].filter(e=>!e.disabled&&e.getClientRects().length&&e.textContent.trim()==='Upload with ZMODEM');if(b.length!==1)return false;b[0].scrollIntoView({block:'center'});b[0].focus();return document.activeElement===b[0]})()`)
 const focusTerminal=async()=>{await guiClick('serial-tab .xterm-screen');await wait('native terminal focus',()=>cdp.eval("document.activeElement?.matches('serial-tab .xterm-helper-textarea')===true"))}
 const reconnect=async()=>{const n=(await stats(cdp)).opens.length;await guiClick(toolbar,'Connect');await wait('same synthetic port reconnect',async()=>{const x=await stats(cdp);return x.active&&x.opens.length===n+1});await openPanel()}
 const start=async(name,hold=false)=>{
  await fixture(cdp,`(f.arm(${js(name)},${js(v.plans[name])},${js(hold)}),true)`)
  await guiClick(receiveButtons,'Upload with ZMODEM');await native('ConfirmUpload')
  await wait('explicit manual receiver wait',async()=>/Waiting for a fresh ZMODEM receiver/.test(await statusText(cdp)))
  if(hold){await wait('pre-existing native TX drain held',async()=>(await scenario(name))?.preDrainHeld)
   await fixture(cdp,'(f.probePreDrain(),true)');await wait('pre-arm ZRINIT all delivered',async()=>{const t=await scenario(name);return t.staleProbeBytes>0&&t.staleProbeDelivered===t.staleProbeBytes})
   await clean();assert.equal((await scenario(name)).step,0)
   await fixture(cdp,'(f.releasePreDrain(),true)');await delay(250);await clean();assert.equal((await scenario(name)).step,0);evidence.checks.preDrainNoReplay=true
  }else{await delay(200);await clean();assert.equal((await scenario(name)).step,0)}
  await fixture(cdp,'(f.start(),true)')
 }
 const checkWire=async name=>{const t=await scenario(name),p=v.plans[name];assert.deepEqual(t.wire,p.steps.map(x=>x.out));assert.deepEqual(t.writes,p.steps.map(x=>x.out.length));assert.equal(t.step,p.steps.length);assert.deepEqual(t.offsets,p.steps.filter(s=>s.offset!==null).map(s=>s.offset));if(p.complete){assert.ok(t.finalOO);assert.deepEqual(Buffer.from(t.received),v.payload);assert.equal(sha(Buffer.from(t.received)),v.sha)}return t}
    const logDir=join(root,'recording'),logPane='serial-recording-panel'
    const checkbox=(label)=>cdp.eval(`(()=>{const a=[...document.querySelectorAll('serial-recording-panel .form-line')].filter(e=>e.querySelector('.title')?.textContent.trim().startsWith(${js(label)})).map(e=>e.querySelector('input[type=checkbox]')).filter(Boolean);return a.length===1?{checked:a[0].checked,disabled:a[0].disabled}:null})()`)
    const setBox=async(label,wanted)=>{
        const val=await checkbox(label);assert.ok(val&&!val.disabled)
        if(val.checked!==wanted){
            const selector=await cdp.eval(`(()=>{const a=[...document.querySelectorAll('serial-recording-panel .form-line')].filter(e=>e.querySelector('.title')?.textContent.trim().startsWith(${js(label)}));if(a.length!==1)return null;const e=a[0],i=[...e.parentElement.children].filter(x=>x.tagName===e.tagName).indexOf(e);const sel='serial-recording-panel .form-line:nth-of-type('+(i+1)+') input[type=checkbox]';const found=[...document.querySelectorAll(sel)];return found.length===1&&found[0]===e.querySelector('input[type=checkbox]')?sel:null})()`)
            assert.ok(selector,'Exact unique semantic checkbox missing')
            await guiClick(selector)
        }
        await wait('exact checkbox '+label,async()=>(await checkbox(label))?.checked===wanted)
    }
    let logRaw
    const readLogs=async suffix=>Buffer.concat(await Promise.all((await readdir(logDir)).filter(n=>n.endsWith(suffix)).sort().map(n=>readFile(join(logDir,n)))))
    const startLog=async()=>{
        await mkdir(logDir)
        if(await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer')
        await guiClick(toolbar,'Logs (idle)')
        const sel='serial-recording-panel input[aria-label="Log directory"]'
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(sel)});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.focus();e.select();return document.activeElement===e})()`))
        await cdp.call('Input.insertText',{text:logDir});await wait('exact isolated logging directory',()=>cdp.eval(`document.querySelector(${js(sel)})?.value===${js(logDir)}`))
        await setBox('Timestamped text alongside raw',true);await setBox('Include file-transfer protocol RX in raw log',false)
        const stamp='serial-recording-panel input[aria-label="Log timestamp format"]',pattern='[%Y-%m-%d %H:%M:%S.%e] %v'
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(stamp)});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.focus();e.select();return document.activeElement===e})()`))
        await cdp.call('Input.insertText',{text:pattern});await wait('exact timestamp format',()=>cdp.eval(`document.querySelector(${js(stamp)})?.value===${js(pattern)}`))
        await guiClick(logPane+' button','Start recording')
        logRaw=await wait('real zero-byte RAW opened',async()=>{const files=(await readdir(logDir)).filter(n=>n.endsWith('.raw'));if(files.length!==1)return false;const file=join(logDir,files[0]);return (await readFile(file)).length===0?file:false})
        await guiClick(toolbar,'Logs (recording)');await openPanel()
    }
    const endLog=async(expected,expectedExcluded)=>{
        if(await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer')
        await guiClick(toolbar,'Logs (recording)')
        assert.equal((await checkbox('Include file-transfer protocol RX in raw log'))?.checked,false)
        const count=await cdp.eval(`(()=>{const text=document.querySelector('serial-recording-panel')?.textContent??'';const m=text.match(/Protocol RX excluded: (\\d+) bytes/);return m?Number(m[1]):0})()`)
        assert.equal(count,expectedExcluded,'Exact actual protocol exclusion counter')
        await guiClick(logPane+' button','Stop recording and flush')
        await wait('real log Stop flush',()=>cdp.eval("document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')"))
        const raw=await readLogs('.raw'),text=(await readLogs('.log')).toString('utf8')
        assert.deepEqual(raw,expected);assert.equal(text.replace(/\[[^\]]+\] /g,''),expected.toString('utf8'))
        evidence.logging={rawBytes:raw.length,rawSHA256:sha(raw),protocolExcludedBytes:count,textSHA256:sha(Buffer.from(text)),exactOrdinary:true}
        const files=(await readdir(logDir)).sort();assert.ok(files.length>=2&&files.every(x=>/\.(?:raw|log)$/.test(x)));assert.deepEqual(files.filter(n=>n.endsWith('.raw')).map(n=>n.replace(/\.raw$/,'.log')),files.filter(n=>n.endsWith('.log')))
        for(const file of files.map(n=>join(logDir,n))){const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC29_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC29_EXCLUSIVE:file},windowsHide:true,timeout:60000});assert.equal(Number(stdout.trim()),(await readFile(file)).length);await rm(file)}
        await rmdir(logDir)
    }
 try{
  assert.ok(await cdp.eval('('+installZUploadPeer.toString()+')('+[key,port].map(js).join(',')+')'))
  await guiClick('.workspace-toolbar button.workspace-action','Serial')
  await guiClick('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
  await wait('deny-only synthetic list',async()=>(await stats(cdp)).listCalls>0)
  await wait('sole-port baud selector',()=>cdp.eval(`[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.getAttribute('placeholder')==='Baud rate')`))
  await guiClick('selector-modal a.list-group-item .title','115200');await wait('COM297 opened',async()=>(await stats(cdp)).opens.length===1)
  const unarmed=[...v.plans['rewind-crc32'].init,...Buffer.from('WD_Z_UNARMED_END\r\n')]
  await fixture(cdp,`(f.injectUnarmed(${js(unarmed)}),true)`);await wait('unarmed exact delivered',async()=>(await stats(cdp)).unarmedDelivered===unarmed.length)
  await wait('ordinary unarmed marker',()=>cdp.eval("document.querySelector('serial-tab .xterm-rows')?.textContent.includes('WD_Z_UNARMED_END')"))
  await clean();await fixture(cdp,'(f.unarmedComplete(),true)');evidence.unarmedBytes=unarmed.length;evidence.checks.unarmedZeroTX=true
  await openPanel()
  assert.ok(await focusButton());await keyEvent('rawKeyDown','Enter','Enter',13);await keyEvent('rawKeyDown','Enter','Enter',13,true);await delay(100)
  assert.ok(await enabled(cdp));await guiClick(receiveButtons,'Upload with ZMODEM');await delay(150);assert.ok(await enabled(cdp))
  await focusTerminal();await keyEvent('rawKeyDown','Enter','Enter',13,true);await keyEvent('keyUp','Enter','Enter',13);await clean()
  assert.ok(await focusButton());await keyEvent('keyDown','x','KeyX',88);await keyEvent('rawKeyDown','Enter','Enter',13);await keyEvent('keyUp','Enter','Enter',13)
  assert.ok(await enabled(cdp));await guiClick(receiveButtons,'Upload with ZMODEM');await delay(150);assert.ok(await enabled(cdp))
  await focusTerminal();await keyEvent('keyDown','x','KeyX',88,true);await keyEvent('keyUp','x','KeyX',88);await clean()
  await fixture(cdp,'(f.expectOrdinary([13]),true)');await keyEvent('rawKeyDown','Enter','Enter',13);await keyEvent('keyUp','Enter','Enter',13);await wait('deliberate fresh ordinary Enter',async()=>JSON.stringify((await stats(cdp)).ordinaryTx)==='[[13]]')
  assert.ok(await focusButton());await keyEvent('rawKeyDown','Enter','Enter',13);assert.ok(await enabled(cdp));await keyEvent('keyUp','Enter','Enter',13)
  await native('Probe');await fixture(cdp,`(f.injectUnarmed(${js(v.plans['rewind-crc16'].init)}),true)`);await wait('preconfirm ZRINIT delivered',async()=>(await stats(cdp)).unarmedDelivered===(await stats(cdp)).unarmedBytes)
  await clean();await native('ConfirmCancel');await wait('native default Cancel returns',()=>enabled(cdp));await fixture(cdp,'(f.unarmedComplete(),true)');assert.equal((await clean()).scenarios.length,0)
  evidence.checks.heldReleaseOnlyDefaultCancelZeroTX=true
  for(const name of ['rewind-crc16','rewind-crc32']){
   await start(name,name==='rewind-crc16');await wait('actual exact ZMODEM acknowledged '+name,async()=>/ZMODEM upload acknowledged by receiver/.test(await statusText(cdp)))
   const t=await checkWire(name);assert.deepEqual(t.offsets,[0,0,0,1024]);assert.deepEqual(t.accepted,[1024,1025]);await fixture(cdp,'(f.end(),true)');await clean()
   evidence.checks[name]=true
  }
  await shot(cdp,evidenceDir,'rc29-zmodem-upload-success.png')
  await start('protect');await wait('simulated remote existing-file protection',async()=>!(await stats(cdp)).active)
  const protect=await checkWire('protect');assert.equal(Buffer.from(protect.protected).toString(),'PRESERVE-Z');assert.equal(protect.received.length,0);assert.equal(protect.finalOO,false);assert.ok(protect.closed);assert.doesNotMatch(await statusText(cdp),/acknowledged by receiver/);evidence.checks.remoteProtectRequestAndNoOverwriteSimulation=true
  for(const name of ['cancel-button','cancel-ctrlc','drain-failure','late']){
   await reconnect()
   if(name==='late'){await startLog();await fixture(cdp,`(f.active.inject(${js([...Buffer.from('WD_Z_BEFORE\r\n')])}),true)`);await wait('ordinary pretransfer exact log',async()=>(await readLogs('.raw')).equals(Buffer.from('WD_Z_BEFORE\r\n')))}
   await start(name);await wait('held final OO native drain '+name,async()=>(await scenario(name))?.heldDrain);assert.ok(await heldCancelEnabled(cdp))
   if(name==='cancel-button'){await guiClick(receiveButtons,'Cancel');await wait('visible Cancel',async()=>/Cancelling/.test(await statusText(cdp)))}
   if(name==='cancel-ctrlc'){await focusTerminal();await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})}
   const tail=[...v.plans[name].init,...Buffer.from('WD_Z_LATE_BINARY')]
   if(name==='late'){
    const prompt=[...Buffer.from('WD_Z_HELD_PROMPT\r\n')];await fixture(cdp,`(f.injectLate(${js(prompt)}),true)`);await wait('legitimate held prompt retained',async()=>(await readLogs('.raw')).equals(Buffer.from('WD_Z_BEFORE\r\nWD_Z_HELD_PROMPT\r\n')))
    await fixture(cdp,`(f.injectLate(${js(tail.slice(0,1))}),true)`);await delay(100);await fixture(cdp,`(f.injectLate(${js(tail.slice(1))}),true)`)
   }else if(name!=='drain-failure')await fixture(cdp,`(f.injectLate(${js(tail)}),true)`)
   await wait('held tail native delivered',async()=>{const t=await scenario(name);return t.heldDrain&&t.lateDelivered===t.lateBytes&&!t.releasedDrain})
   await fixture(cdp,`(f.releaseDrain(${name==='drain-failure'}),true)`);await wait('quarantine closed '+name,async()=>!(await stats(cdp)).active)
   const t=await checkWire(name);assert.ok(t.closed&&t.releasedDrain&&t.finalOO);assert.equal(t.drainFailed,name==='drain-failure');assert.doesNotMatch(await statusText(cdp),/acknowledged by receiver/);await clean()
   assert.equal(await cdp.eval("document.querySelector('serial-tab .xterm')?.textContent.includes('WD_Z_LATE_BINARY')??false"),false)
   if(name==='late')await endLog(Buffer.from('WD_Z_BEFORE\r\nWD_Z_HELD_PROMPT\r\n'),t.protocolRX+tail.length)
   evidence.checks[name]=true
  }
  await guiClick('tab-header.active .buttons button','×');await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
  const final=await clean();assert.equal(final.active,false);assert.equal(final.opens.length,5);assert.ok(final.opens.every(x=>x.path===port&&x.baudRate===115200));assert.equal(final.scenarios.length,7)
  assert.deepEqual(final.ordinaryTx,[[13]]);assert.equal(final.unarmedBytes,final.unarmedDelivered)
  assert.deepEqual(await readdir(root),['synthetic.bin']);assert.deepEqual(await readFile(source),v.payload)
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC29_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC29_EXCLUSIVE:source},windowsHide:true,timeout:60000});assert.equal(Number(stdout.trim()),v.payload.length)
  await rm(source);await rmdir(root);await fixture(cdp,'(f.dispose(),true)');evidence.peer=final;evidence.checks.cleanupSourceNativeHandlesAndDenyBoundary=true;evidence.pass=true
  if(evidenceDir)await writeFile(join(evidenceDir,'rc29-zmodem-upload-gui.json'),JSON.stringify(evidence,null,2));return evidence
 }catch(error){evidence.failure=String(error?.message??error).slice(0,400);try{evidence.peer=await stats(cdp)}catch{}if(evidenceDir){await shot(cdp,evidenceDir,'rc29-zmodem-upload-failure.png').catch(()=>undefined);await writeFile(join(evidenceDir,'rc29-zmodem-upload-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)}throw error}
}
