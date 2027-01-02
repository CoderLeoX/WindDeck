// CI-only real packaged Angular + native Windows save/confirmation dialogs.
// Replace ONLY the cached serial binding with an independent bounded peer;
// never open or list a physical COM device. No product code is injected.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, readdir, mkdir, rm, rmdir, lstat, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { poll, delay, samePath } from './smoke-lib.mjs'

const key='__wdRc32ZReceivePeer'
const port='COM298'
const profile='WD-RC6-SERIAL-ASK'
const toolbar='serial-tab terminal-toolbar button'
const receivePanel='serial-tab .serial-payload-panel:has(select[aria-label="XMODEM receive mode"])'
const receiveButtons=receivePanel+' button'
const js=JSON.stringify
const sha=b=>createHash('sha256').update(b).digest('hex')

// Independent Python stdlib CRC/framing; no production transfer code used.
export async function vectors(run,python) {
 const script=String.raw`
import binascii,hashlib,struct,zlib,json
payload=bytes([(i*71+13)&255 for i in range(1024)]+[26])
def hdr(typ,value):return struct.pack('<BI',typ,value)
def crc(data,width):return struct.pack('>H',binascii.crc_hqx(data,0)) if width==16 else struct.pack('<I',zlib.crc32(data))
def esc(data):
 out=bytearray()
 for n in data:
  if n in (127,255):out.extend((24,108 if n==127 else 109))
  elif (n&0x60)==0:out.extend((24,n^0x40))
  else:out.append(n)
 return bytes(out)
def hexh(typ,value=0):
 h=hdr(typ,value);return b'**\x18B'+(h+crc(h,16)).hex().encode()+b'\r\n'+(b'' if typ in (3,8) else b'\x11')
def packet(typ,offset,width,data,bad=False):
 h=hdr(typ,offset);fcs=crc(data+b'k',width)
 if bad:fcs=bytes([fcs[0]^1])+fcs[1:]
 return bytes((42,24,65 if width==16 else 67))+esc(h+crc(h,width))+esc(data)+b'\x18k'+esc(fcs)+b'\x11'
def plan(width,retry):
 def step(out,rx=b''):return {'out':list(out),'rx':list(rx)}
 boot=hexh(1,0x20000400);pos=hexh(9,0);fin=hexh(8)
 m=packet(4,0,width,b'remote.bin\x001025 0 0 0\x00');first=packet(10,0,width,payload[:1024]);last=packet(10,1024,width,payload[1024:])
 steps=[step(boot,m)]
 if retry:steps.append(step(pos,packet(10,0,width,payload[:1024],True)))
 steps.extend([step(pos,first),step(hexh(3,1024),last),step(hexh(3,1025),hexh(11,1025)),step(boot,fin),step(fin,b'OO')])
 return steps
def replay_plan(conflict,overlap=False):
 def step(out,rx=b''):return {'out':list(out),'rx':list(rx)}
 w=32;boot=hexh(1,0x20000400);pos=hexh(9,0);fin=hexh(8);ack=hexh(3,1024)
 meta=packet(4,0,w,b'remote.bin\x001025 0 0 0\x00')
 first=packet(10,0,w,payload[:1024])
 duplicate=packet(10,512 if overlap else 0,w,payload[512:] if overlap else ((bytes([payload[0]^1])+payload[1:1024]) if conflict else payload[:1024]))
 steps=[step(boot,meta),step(pos,first),step(ack,duplicate)]
 if conflict:return steps  # CRC valid but bytes contradict validated content; must NOT ACK
 if not overlap:steps.append(step(ack,packet(10,1024,w,payload[1024:])))
 steps.extend([step(hexh(3,1025),hexh(11,1025)),step(boot,fin),step(fin,b'OO')])
 return steps
print(json.dumps({'payload':list(payload),'sha':hashlib.sha256(payload).hexdigest(),'plans':{'success16':plan(16,True),'success32':plan(32,True),'race':plan(32,False),'replay':replay_plan(False),'conflict':replay_plan(True),'overlap':replay_plan(False,True)}}))
`
 const {stdout}=await run(python,['-c',script],{windowsHide:true,timeout:60000})
 const v=JSON.parse(stdout.trim());v.payload=Buffer.from(v.payload)
 assert.equal(v.payload.length,1025);assert.equal(sha(v.payload),v.sha);return v
}
export const plan=(v,name)=>v.plans[name]

// Cached native serial module boundary; explicit one synthetic path only.
export function installZReceivePeer(key,path) {
 const req=window.nodeRequire||(typeof require==='function'?require:window.require),module=req('@serialport/bindings-cpp'),binding=module.autoDetect()
 if(window[key]||!binding||binding!==module.autoDetect())throw Error('Unsafe synthetic receive boundary')
 const descriptors=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)]))
 const restore=()=>{for(const k of ['list','open']){if(descriptors[k])Object.defineProperty(binding,k,descriptors[k]);else delete binding[k]}}
 const check=(cond,message)=>{if(!cond)throw Error(message)}
 const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
 const state={listCalls:0,opens:[],active:null,scenarios:[],faults:[],unexpectedTx:[],unarmedBytes:0,unarmedDelivered:0,unarmedActive:false,ordinaryExpected:[],ordinaryTx:[],
  snapshot(){return {listCalls:this.listCalls,opens:this.opens,active:!!this.active,scenarios:this.scenarios.map(t=>({name:t.name,controls:t.controls,writes:t.writes,framesSent:t.framesSent,step:t.step,finalAck:t.finalAck,heldTrailer:t.heldTrailer,trailerHeldEver:t.trailerHeldEver,trailerReleased:t.trailerReleased,heldDrain:t.heldDrain,releasedDrain:t.releasedDrain,closed:t.closed,lateBytes:t.lateBytes,lateDelivered:t.lateDelivered,drainFailed:t.drainFailed})),faults:this.faults,unexpectedTx:this.unexpectedTx,unarmedBytes:this.unarmedBytes,unarmedDelivered:this.unarmedDelivered,ordinaryTx:this.ordinaryTx}},
  injectUnarmed(bytes){check(this.active&&!this.active.transfer&&this.unarmedBytes+bytes.length<=256,'No bounded unarmed synthetic receive session');this.unarmedActive=true;this.unarmedBytes+=bytes.length;this.active.inject(bytes)},
  unarmedComplete(){check(this.unarmedActive&&this.unarmedDelivered===this.unarmedBytes,'Unarmed probe not completely delivered');this.unarmedActive=false},
  expectOrdinary(bytes){check(this.active&&!this.active.transfer&&!this.ordinaryExpected.length,'Ordinary expectation unsafe');this.ordinaryExpected=bytes},
  arm(name,steps,trailer){check(this.active&&!this.active.transfer&&!this.ordinaryExpected.length,'No free synthetic receive session');check(!this.scenarios.some(t=>t.name===name)&&['success16','success32','race','replay','conflict','overlap'].includes(name),'Invalid scenario')
   const byte=b=>Number.isInteger(b)&&b>=0&&b<=255
   check(Array.isArray(steps)&&steps.length>=1&&steps.length<=12&&steps.every(s=>Array.isArray(s.out)&&s.out.length>=1&&s.out.length<=64&&s.out.every(byte)&&Array.isArray(s.rx)&&s.rx.length<=4096&&s.rx.every(byte))&&Array.isArray(trailer)&&trailer.length===2&&trailer.every(byte),'Invalid independent vector plan')
   const t={name,steps,trailer,controls:[],writes:[],framesSent:0,step:0,finalAck:false,heldTrailer:false,trailerHeldEver:false,trailerReleased:false,heldDrain:false,releasedDrain:false,closed:false,lateBytes:0,lateDelivered:0,drainFailed:false}
   this.scenarios.push(t);this.active.transfer=t
  },
  end(){const t=this.active?.transfer;check(t?.finalAck&&t.step===t.steps.length&&!t.heldDrain,'Synthetic receive scenario incomplete');if(t.name==='race')check(t.trailerHeldEver&&t.trailerReleased&&!t.heldTrailer,'Collision trailer was not held and released');this.active.transfer=null},
  releaseTrailer(){const t=this.active?.transfer;check(t?.name==='race'&&t.heldTrailer&&t.trailerHeldEver&&!t.trailerReleased,'No held trailer');t.heldTrailer=false;this.active.inject(t.trailer);t.framesSent++;t.trailerReleased=true},
  injectLate(bytes){const t=this.active?.transfer;check(t?.heldDrain&&!t.releasedDrain&&t.lateBytes+bytes.length<=512,'No bounded final-drain probe');t.lateBytes+=bytes.length;this.active.inject(bytes)},
  releaseDrain(fail=false){const t=this.active?.transfer;check(t?.heldDrain&&t.lateDelivered===t.lateBytes&&!t.releasedDrain,'Pending tail before drain release');t.releasedDrain=true;t.drainFailed=fail;fail?t.rejectDrain(Error('Synthetic final native drain failure')):t.resolveDrain()},
  dispose(){check(!this.active&&!this.ordinaryExpected.length,'Synthetic receive port remains open');restore();delete window[key]},
 }
 const list=async()=>{state.listCalls++;return [{path,manufacturer:'Synthetic WindDeck ZMODEM receive peer'}]}
 const open=async options=>{
  check(options.path===path&&!state.active,'Unexpected native path or overlapping receive open')
  check(options.baudRate===115200&&options.dataBits===8&&options.stopBits===1&&options.parity==='none'&&!options.xon&&!options.xoff&&!options.xany,'Unexpected synthetic line configuration')
  state.opens.push({path:options.path,baudRate:options.baudRate});let pending=null,queue=[]
  const disconnected=()=>Object.assign(Error('Synthetic receive port closed'),{canceled:true})
  const pump=()=>{if(!pending||!queue.length)return;const {buffer,offset,length,resolve}=pending;pending=null;const chunk=queue.splice(0,length);buffer.set(chunk,offset);if(p.transfer?.heldDrain)p.transfer.lateDelivered+=chunk.length;if(state.unarmedActive)state.unarmedDelivered+=chunk.length;resolve({bytesRead:chunk.length,buffer})}
  const p={isOpen:true,transfer:null,
   inject(bytes){check(this.isOpen&&queue.length+bytes.length<=4096,'Synthetic receive queue overflow');queue.push(...bytes);pump()},
   read(buffer,offset,length){if(!this.isOpen)return Promise.reject(disconnected());check(!pending,'Overlapping native read');return new Promise((resolve,reject)=>{pending={buffer,offset,length,resolve,reject};pump()})},
   async write(buffer){check(this.isOpen,'Write after native close');const b=[...buffer];if(!b.length)return;const t=this.transfer
    try{
     if(!t){if(state.ordinaryExpected.length&&same(b,state.ordinaryExpected)){state.ordinaryTx.push(b);state.ordinaryExpected=[];return}state.unexpectedTx.push(b.slice(0,256));throw Error('Unsolicited ordinary TX')}
     const s=t.steps[t.step];check(s&&same(b,s.out),'Unexpected protocol control '+b+' step '+t.step);t.controls.push(...b);t.writes.push(b.length);t.step++
     if(t.step===t.steps.length){t.finalAck=t.name!=='conflict';if(t.name==='race'){check(!t.trailerHeldEver&&!t.trailerReleased,'Overlapping trailer hold');t.heldTrailer=true;t.trailerHeldEver=true;return}}
     if(s.rx.length){this.inject(s.rx);t.framesSent++}
    }catch(e){state.faults.push(String(e));throw e}
   },
   async drain(){const t=this.transfer;if(t&&['cancel-button','cancel-ctrlc','late','drain-failure'].includes(t.name)&&t.finalAck&&!t.releasedDrain){check(!t.heldDrain,'Overlapping held ACK drain');t.heldDrain=true;await new Promise((resolve,reject)=>{t.resolveDrain=resolve;t.rejectDrain=reject})}},
   async flush(){queue=[]},async update(){throw Error('Unexpected synthetic baud mutation')},
   async close(){this.isOpen=false;if(pending){const {reject}=pending;pending=null;reject(disconnected())}if(this.transfer){this.transfer.closed=true;this.transfer.resolveDrain?.();this.transfer=null}queue=[];state.active=null},
  };state.active=p;return p
 }
 try{for(const [k,v] of Object.entries({list,open}))Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v});check(module.autoDetect().open===open&&module.autoDetect().list===list,'Synthetic native deny not enforced');Object.defineProperty(window,key,{configurable:true,value:state})}catch(e){restore();throw e}
 return true
}

const fixture=(cdp,expr)=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing receive fixture');return ${expr}})()`)
const stats=cdp=>fixture(cdp,'f.snapshot()')
async function wait(label,fn,ms=20000){try{return await poll(fn,ms)}catch{throw Error('RC32 receive GUI: timeout '+label)}}
// Pre-click geometry may move on hover or in a layout transition. Re-sample
// the exact unique visible target and actual hit without sending any click
// until the same DOM node has settled; never retry a dispatched click.
async function click(cdp,selector,text,trace){
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdRc32Candidate=e;":"if(window.__wdRc32Candidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdRc32Click=null;e.addEventListener('click',ev=>{window.__wdRc32Click={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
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
    assert.ok(point,'RC32 receive GUI: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdRc32Click'))
    row.proof=proof
    assert.deepEqual(proof,{trusted:true,within:true})
}
async function shot(cdp,evidenceDir,name){
    if(!evidenceDir)return
    const {data}=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})
    const b=Buffer.from(data,'base64');assert.ok(b.length>1000&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    await writeFile(join(evidenceDir,name),b)
}
const absent=async p=>{await assert.rejects(lstat(p),{code:'ENOENT'})}
const statusText=cdp=>cdp.eval(`document.querySelector(${js(receivePanel+' [role="status"]')})?.textContent.trim()??''`)
const enabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=t=>[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()===t);return !!p&&b('Receive with ZMODEM')?.disabled===false&&b('Cancel')?.disabled===true})()`)
const heldCancelEnabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Cancel');return !!b&&!b.disabled})()`)

export async function verifyZmodemReceiveGui(cdp,{configFile,evidenceDir,appPid,exe,run,python}) {
    assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true','Disposable Windows CI only')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(configFile&&samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
    assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
    const initial=await readFile(configFile,'utf8')
    assert.ok(initial.includes(profile)&&!initial.includes(port),'Exact existing Ask profile and unused synthetic port required')
    const parent=await realpath(dirname(configFile)),created=join(parent,'WD-RC32-ZRECEIVE-'+randomBytes(8).toString('hex'))
    await mkdir(created);const destinationRoot=await realpath(created)
    assert.ok(samePath(destinationRoot,created)&&samePath(dirname(destinationRoot),parent),'Synthetic canonical root must retain exact leaf and parent')
    const paths=Object.fromEntries(['confirm-cancel','success16','success32','race','replay','conflict','overlap'].map(n=>[n,join(destinationRoot,n+'.bin')]))
    const v=await vectors(run,python),evidence={pass:false,physicalSerialOpenTested:false,physicalSerialRxTxTested:false,syntheticNativeBoundary:true,independentPythonCrc:true,nativeDialogs:[],clickAttempts:[],checks:{}}
    const guiClick=(selector,text)=>click(cdp,selector,text,evidence.clickAttempts)
    const clean=async()=>{const x=await stats(cdp);assert.deepEqual(x.faults,[]);assert.deepEqual(x.unexpectedTx,[]);return x}
    const scenario=async name=>(await stats(cdp)).scenarios.find(t=>t.name===name)
    const native=async(action,file)=>{
        let stdout
        try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc32-zmodem-receive-native-dialog.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Root',destinationRoot,'-Destination',file,'-Action',action],{windowsHide:true,timeout:60000}))}catch(e){console.error('RC32_NATIVE_DIALOG_ERROR '+String(e.stderr??'').slice(0,4000));throw e}
        const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.action===action&&r.owned&&(action==='SaveCancel'?r.cancelled:r.exactDestination))
        if(action==='SaveSelect')assert.ok(r.ownedFocusedEdit&&r.nativePointerFocus&&r.keyboardInput&&r.singleEnter&&[1001,1148,1152].includes(r.nativeIdentity?.editId)&&r.nativeIdentity?.pointer?.edit===r.nativeIdentity?.edit&&samePath(r.nativeEditValue,file),'Exact real native keyboard-selected path required')
        if(action.startsWith('Confirm'))assert.ok(r.defaultCancel&&r.exactEndpoint&&r.exactPrompt)
        evidence.nativeDialogs.push(r)
    }
    const choose=async(name,approve=true)=>{await guiClick(receiveButtons,'Receive with ZMODEM');await native('SaveSelect',paths[name]);await native(approve?'ConfirmReceive':'ConfirmCancel',paths[name])}
    const openPanel=async()=>{if(!await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer');await wait('ZMODEM receive control enabled',()=>enabled(cdp))}
    const arm=async name=>fixture(cdp,`(f.arm(${js(name)},${js(plan(v,name))},${js([79,79])}),true)`)
    const wire=name=>plan(v,name).flatMap(s=>s.out)
    const checkWire=async name=>{const t=await scenario(name);assert.deepEqual(t.controls,wire(name));assert.deepEqual(t.writes,plan(v,name).map(x=>x.out.length));assert.equal(t.step,plan(v,name).length);return t}
    const logDir=join(destinationRoot,'recording'),logPane='serial-recording-panel'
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
    const endLog=async expected=>{
        if(await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer')
        await guiClick(toolbar,'Logs (recording)')
        assert.equal((await checkbox('Include file-transfer protocol RX in raw log'))?.checked,false)
        const count=await cdp.eval(`(()=>{const text=document.querySelector('serial-recording-panel')?.textContent??'';const m=text.match(/Protocol RX excluded: (\\d+) bytes/);return m?Number(m[1]):0})()`)
        assert.equal(count,['success16','success32','race'].flatMap(n=>plan(v,n)).reduce((n,x)=>n+x.rx.length,0),'Exact actual protocol exclusion counter')
        await guiClick(logPane+' button','Stop recording and flush')
        await wait('real log Stop flush',()=>cdp.eval("document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')"))
        const raw=await readLogs('.raw'),text=(await readLogs('.log')).toString('utf8')
        assert.deepEqual(raw,expected);assert.equal(text.replace(/\[[^\]]+\] /g,''),expected.toString('utf8'))
        evidence.logging={rawBytes:raw.length,rawSHA256:sha(raw),protocolExcludedBytes:count,textSHA256:sha(Buffer.from(text)),exactOrdinary:true}
        const files=(await readdir(logDir)).sort();assert.ok(files.length>=2&&files.every(x=>/\.(?:raw|log)$/.test(x)));assert.deepEqual(files.filter(n=>n.endsWith('.raw')).map(n=>n.replace(/\.raw$/,'.log')),files.filter(n=>n.endsWith('.log')))
        for(const file of files.map(n=>join(logDir,n))){const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC32_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC32_EXCLUSIVE:file},windowsHide:true,timeout:60000});assert.equal(Number(stdout.trim()),(await readFile(file)).length);await rm(file)}
        await rmdir(logDir)
    }
    try{
        assert.ok(await cdp.eval('('+installZReceivePeer.toString()+')('+[key,port].map(js).join(',')+')'))
        await guiClick('.workspace-toolbar button.workspace-action','Serial')
        await guiClick('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
        await wait('deny-only synthetic list',async()=>(await stats(cdp)).listCalls>0)
        await wait('sole-port baud selector',()=>cdp.eval(`[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.getAttribute('placeholder')==='Baud rate')`))
        await guiClick('selector-modal a.list-group-item .title','115200');await wait('synthetic COM298 opened',async()=>(await stats(cdp)).opens.length===1)
        assert.deepEqual((await stats(cdp)).opens,[{path:port,baudRate:115200}])
        const unarmed=[42,42,24,66,...Buffer.from('WD_Z_RX_UNARMED_END\r\n')]
        await fixture(cdp,`(f.injectUnarmed(${js(unarmed)}),true)`);await wait('unarmed RX exact count',async()=>(await stats(cdp)).unarmedDelivered===unarmed.length)
        await wait('unarmed ordinary marker rendered',()=>cdp.eval("document.querySelector('serial-tab .xterm-rows')?.textContent.includes('WD_Z_RX_UNARMED_END')"))
        await clean();await fixture(cdp,'(f.unarmedComplete(),true)');evidence.checks.unarmedZeroTX=true;evidence.unarmedBytes=unarmed.length
        await openPanel()

        await choose('confirm-cancel',false);await wait('real default Cancel returns',()=>enabled(cdp));await absent(paths['confirm-cancel']);assert.equal((await clean()).scenarios.length,0);evidence.checks.confirmCancelZeroTX=true
        await startLog()
        const before=Buffer.from('WD_Z_RX_BEFORE\r\n'),after=Buffer.from('WD_Z_RX_AFTER\r\n')
        await fixture(cdp,`(f.active.inject(${js([...before])}),true)`);await wait('ordinary pretransfer RAW exact',async()=>(await readLogs('.raw')).equals(before))
        for(const name of ['success16','success32']){
            await arm(name);await choose(name)
            await wait('actual exact ZMODEM saved '+name,async()=>/ZMODEM received file saved.*Exact declared byte count/.test(await statusText(cdp)))
            const contents=await readFile(paths[name]);assert.deepEqual(contents,v.payload)
            const proof=await checkWire(name);assert.equal(proof.finalAck,true);await fixture(cdp,'(f.end(),true)');await clean()
            evidence.checks[name]=true;evidence[name]={bytes:contents.length,sha256:sha(contents),controls:proof.controls,writes:proof.writes}
            await shot(cdp,evidenceDir,'rc32-zmodem-receive-'+name+'.png')
        }
        await arm('race');await choose('race');await wait('held final OO',async()=>(await scenario('race'))?.heldTrailer)
        const heldRace=await scenario('race');assert.ok(heldRace.heldTrailer&&heldRace.trailerHeldEver&&!heldRace.trailerReleased)
        await writeFile(paths.race,'PRESERVE-RC32',{flag:'wx'});await fixture(cdp,'(f.releaseTrailer(),true)')
        await wait('destination collision refused',async()=>/Destination already exists/i.test(await statusText(cdp)))
        assert.equal(await readFile(paths.race,'utf8'),'PRESERVE-RC32');const raceProof=await checkWire('race');assert.ok(raceProof.trailerHeldEver&&raceProof.trailerReleased&&!raceProof.heldTrailer);await fixture(cdp,'(f.end(),true)');await clean();evidence.checks.destinationRaceNoOverwrite=true
        await fixture(cdp,`(f.active.inject(${js([...after])}),true)`);await wait('ordinary posttransfer RAW exact',async()=>(await readLogs('.raw')).equals(Buffer.concat([before,after])))
        await endLog(Buffer.concat([before,after]));evidence.checks.protocolExcludedRawAndTextExact=true
        // RC33 benign replay has identical CRC-valid data at a prior offset.
        // Confirm exact duplicate ACK then exact final file, without duplicate bytes.
        await openPanel();await arm('replay');await choose('replay')
        await wait('replayed ZMODEM exact file saved',async()=>/ZMODEM received file saved.*Exact declared byte count/.test(await statusText(cdp)))
        assert.deepEqual(await readFile(paths.replay),v.payload);const replay=await checkWire('replay');assert.equal(replay.finalAck,true)
        await fixture(cdp,'(f.end(),true)');await clean();evidence.checks.duplicateReplayExactNoDuplicateBytes=true;evidence.replay={controls:replay.controls,sha256:sha(v.payload),bytes:v.payload.length}
        await arm('overlap');await choose('overlap')
        await wait('overlap extension exact file saved',async()=>/ZMODEM received file saved.*Exact declared byte count/.test(await statusText(cdp)))
        assert.deepEqual(await readFile(paths.overlap),v.payload);const overlap=await checkWire('overlap');assert.equal(overlap.finalAck,true)
        await fixture(cdp,'(f.end(),true)');await clean();evidence.checks.partialOverlapValidatedAndOnlyTailAppended=true;evidence.overlap={controls:overlap.controls,sha256:sha(v.payload),bytes:v.payload.length}
        await arm('conflict');await choose('conflict');await wait('conflicting CRC-valid replay quarantines port',async()=>!(await stats(cdp)).active)
        await absent(paths.conflict);const conflict=await checkWire('conflict');assert.equal(conflict.finalAck,false);assert.equal(conflict.closed,true)
        assert.match(await statusText(cdp),/Replayed ZMODEM bytes differ from validated content/i);await clean();evidence.checks.conflictingReplayRejectedNoFileNoAck=true
        await guiClick('tab-header.active .buttons button','×');await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
        const final=await clean();assert.equal(final.active,false);assert.deepEqual(final.opens,[{path:port,baudRate:115200}]);assert.equal(final.scenarios.length,6)
        assert.deepEqual((await readdir(destinationRoot)).sort(),['overlap.bin','race.bin','replay.bin','success16.bin','success32.bin'])
        for(const [name,expected] of [['race',Buffer.from('PRESERVE-RC32')],['success16',v.payload],['success32',v.payload],['replay',v.payload],['overlap',v.payload]]){
            assert.deepEqual(await readFile(paths[name]),expected)
            const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC32_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC32_EXCLUSIVE:paths[name]},windowsHide:true,timeout:60000})
            assert.equal(Number(stdout.trim()),expected.length);await rm(paths[name])
        }
        await rmdir(destinationRoot);await fixture(cdp,'(f.dispose(),true)');evidence.peer=final;evidence.checks.cleanupNativeFilesAndDenyBoundary=true;evidence.pass=true
        if(evidenceDir)await writeFile(join(evidenceDir,'rc32-zmodem-receive-gui.json'),JSON.stringify(evidence,null,2))
        return evidence
    }catch(error){evidence.failure=String(error?.message??error).slice(0,400);try{evidence.peer=await stats(cdp)}catch{};if(evidenceDir){await shot(cdp,evidenceDir,'rc32-zmodem-receive-failure.png').catch(()=>undefined);await writeFile(join(evidenceDir,'rc32-zmodem-receive-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)}throw error}
}
