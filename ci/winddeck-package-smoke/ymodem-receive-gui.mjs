// CI-only real packaged Angular + native Windows save/confirmation dialogs.
// Replace ONLY the cached serial binding with an independent bounded peer;
// never open or list a physical COM device. No product code is injected.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, readdir, mkdir, rm, rmdir, lstat, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { poll, delay, samePath } from './smoke-lib.mjs'

const key='__wdRc27YReceivePeer'
const port='COM296'
const profile='WD-RC6-SERIAL-ASK'
const toolbar='serial-tab terminal-toolbar button'
const receivePanel='serial-tab .serial-payload-panel:has(select[aria-label="XMODEM receive mode"])'
const receiveButtons=receivePanel+' button'
const js=JSON.stringify
const sha=b=>createHash('sha256').update(b).digest('hex')

// Independent Python stdlib CRC and payload; never import production protocol code.
export async function vectors(run,python) {
 const script=String.raw`
import binascii,json,hashlib
payload=bytes([(i*71+13)&255 for i in range(1024)]+[26])
def frame(seq,part,size=128):
    data=part+bytes([26])*(size-len(part))
    crc=binascii.crc_hqx(data,0)
    return bytes([2 if size==1024 else 1,seq,255^seq])+data+crc.to_bytes(2,'big')
def meta(size):
    return frame(0,(('remote.bin\0%d 0 0 0'%size).encode()).ljust(128,b'\0'))
bad=bytearray(frame(1,payload[:1024],1024));bad[7]^=1
print(json.dumps({'payload':payload.hex(),'sha':hashlib.sha256(payload).hexdigest(),'header':meta(len(payload)).hex(),'smallHeader':meta(3).hex(),'data':[frame(1,payload[:1024],1024).hex(),frame(2,payload[1024:]).hex()],'bad':bytes(bad).hex(),'small':frame(1,bytes([0,255,26])).hex(),'trailer':frame(0,bytes(128)).hex(),'overcap':meta(64*1024*1024+1).hex()}))
`
 const {stdout}=await run(python,['-c',script],{windowsHide:true,timeout:60000})
 const v=JSON.parse(stdout.trim()),decode=s=>[...Buffer.from(s,'hex')]
 const payload=Buffer.from(v.payload,'hex')
 assert.equal(payload.length,1025);assert.equal(sha(payload),v.sha);assert.equal(payload.at(-1),26)
 return {payload,header:decode(v.header),smallHeader:decode(v.smallHeader),data:v.data.map(decode),bad:decode(v.bad),small:decode(v.small),trailer:decode(v.trailer),overcap:decode(v.overcap)}
}
export function plan(v,name) {
 const step=(out,rx=[])=>({out,rx})
 const c=[67],ack=[6],ac=[6,67],nak=[21],eot=[4]
 if(name==='overcap')return [step(c,v.overcap)]
 const prefix=name==='success'?[step(c,v.header),step(ac,v.bad),step(nak,v.data[0]),step(ack,v.data[1]),step(ack,eot)]:
  [step(c,v.smallHeader),step(ac,v.small),step(ack,eot)]
 return [...prefix,step(nak,eot),step(ac,name==='race'?[]:v.trailer),step(ack)]
}

// Cached native serial module boundary; explicit one synthetic path only.
export function installYReceivePeer(key,path) {
 const req=window.nodeRequire||(typeof require==='function'?require:window.require),module=req('@serialport/bindings-cpp'),binding=module.autoDetect()
 if(window[key]||!binding||binding!==module.autoDetect())throw Error('Unsafe synthetic receive boundary')
 const descriptors=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)]))
 const restore=()=>{for(const k of ['list','open']){if(descriptors[k])Object.defineProperty(binding,k,descriptors[k]);else delete binding[k]}}
 const check=(cond,message)=>{if(!cond)throw Error(message)}
 const same=(a,b)=>a.length===b.length&&a.every((x,i)=>x===b[i])
 const state={listCalls:0,opens:[],active:null,scenarios:[],faults:[],unexpectedTx:[],unarmedBytes:0,unarmedDelivered:0,unarmedActive:false,ordinaryExpected:[],ordinaryTx:[],
  snapshot(){return {listCalls:this.listCalls,opens:this.opens,active:!!this.active,scenarios:this.scenarios.map(t=>({name:t.name,controls:t.controls,writes:t.writes,framesSent:t.framesSent,step:t.step,finalAck:t.finalAck,heldTrailer:t.heldTrailer,heldDrain:t.heldDrain,releasedDrain:t.releasedDrain,closed:t.closed,lateBytes:t.lateBytes,lateDelivered:t.lateDelivered,drainFailed:t.drainFailed})),faults:this.faults,unexpectedTx:this.unexpectedTx,unarmedBytes:this.unarmedBytes,unarmedDelivered:this.unarmedDelivered,ordinaryTx:this.ordinaryTx}},
  injectUnarmed(bytes){check(this.active&&!this.active.transfer&&this.unarmedBytes+bytes.length<=256,'No bounded unarmed synthetic receive session');this.unarmedActive=true;this.unarmedBytes+=bytes.length;this.active.inject(bytes)},
  unarmedComplete(){check(this.unarmedActive&&this.unarmedDelivered===this.unarmedBytes,'Unarmed probe not completely delivered');this.unarmedActive=false},
  expectOrdinary(bytes){check(this.active&&!this.active.transfer&&!this.ordinaryExpected.length,'Ordinary expectation unsafe');this.ordinaryExpected=bytes},
  arm(name,steps,trailer){check(this.active&&!this.active.transfer&&!this.ordinaryExpected.length,'No free synthetic receive session');check(!this.scenarios.some(t=>t.name===name)&&['success','race','cancel-button','cancel-ctrlc','late','overcap','drain-failure'].includes(name),'Invalid scenario')
   const byte=b=>Number.isInteger(b)&&b>=0&&b<=255
   check(Array.isArray(steps)&&steps.length>=1&&steps.length<=12&&steps.every(s=>Array.isArray(s.out)&&s.out.length>=1&&s.out.length<=2&&s.out.every(byte)&&Array.isArray(s.rx)&&s.rx.length<=1029&&s.rx.every(byte))&&Array.isArray(trailer)&&trailer.length===133&&trailer.every(byte),'Invalid independent vector plan')
   const t={name,steps,trailer,controls:[],writes:[],framesSent:0,step:0,finalAck:false,heldTrailer:false,heldDrain:false,releasedDrain:false,closed:false,lateBytes:0,lateDelivered:0,drainFailed:false}
   this.scenarios.push(t);this.active.transfer=t
  },
  end(){const t=this.active?.transfer;check(t?.finalAck&&t.step===t.steps.length&&!t.heldDrain,'Synthetic receive scenario incomplete');this.active.transfer=null},
  releaseTrailer(){const t=this.active?.transfer;check(t?.heldTrailer,'No held trailer');t.heldTrailer=false;this.active.inject(t.trailer);t.framesSent++},
  injectLate(bytes){const t=this.active?.transfer;check(t?.heldDrain&&!t.releasedDrain&&t.lateBytes+bytes.length<=512,'No bounded final-drain probe');t.lateBytes+=bytes.length;this.active.inject(bytes)},
  releaseDrain(fail=false){const t=this.active?.transfer;check(t?.heldDrain&&t.lateDelivered===t.lateBytes&&!t.releasedDrain,'Pending tail before drain release');t.releasedDrain=true;t.drainFailed=fail;fail?t.rejectDrain(Error('Synthetic final native drain failure')):t.resolveDrain()},
  dispose(){check(!this.active&&!this.ordinaryExpected.length,'Synthetic receive port remains open');restore();delete window[key]},
 }
 const list=async()=>{state.listCalls++;return [{path,manufacturer:'Synthetic WindDeck YMODEM receive peer'}]}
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
     if(t.step===t.steps.length&&t.name!=='overcap'){t.finalAck=true;return}
     if(t.name==='race'&&t.step===t.steps.length-1){t.heldTrailer=true;return}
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
async function wait(label,fn,ms=20000){try{return await poll(fn,ms)}catch{throw Error('RC27 receive GUI: timeout '+label)}}
// Pre-click geometry may move on hover or in a layout transition. Re-sample
// the exact unique visible target and actual hit without sending any click
// until the same DOM node has settled; never retry a dispatched click.
async function click(cdp,selector,text,trace){
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdRc27Candidate=e;":"if(window.__wdRc27Candidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdRc27Click=null;e.addEventListener('click',ev=>{window.__wdRc27Click={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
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
    assert.ok(point,'RC27 receive GUI: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdRc27Click'))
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
const enabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=t=>[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()===t);return !!p&&b('Receive with YMODEM')?.disabled===false&&b('Cancel')?.disabled===true})()`)
const heldCancelEnabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Cancel');return !!b&&!b.disabled})()`)

export async function verifyYmodemReceiveGui(cdp,{configFile,evidenceDir,appPid,exe,run,python}) {
    assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true','Disposable Windows CI only')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(configFile&&samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
    assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
    const initial=await readFile(configFile,'utf8')
    assert.ok(initial.includes(profile)&&!initial.includes(port),'Exact existing Ask profile and unused synthetic port required')
    const parent=await realpath(dirname(configFile)),created=join(parent,'WD-RC27-YRECEIVE-'+randomBytes(8).toString('hex'))
    await mkdir(created);const destinationRoot=await realpath(created)
    assert.ok(samePath(destinationRoot,created)&&samePath(dirname(destinationRoot),parent),'Synthetic canonical root must retain exact leaf and parent')
    const paths=Object.fromEntries(['chooser-cancel','confirm-cancel','success','race','cancel-button','cancel-ctrlc','late','overcap','drain-failure'].map(n=>[n,join(destinationRoot,n+'.bin')]))
    const v=await vectors(run,python),evidence={pass:false,physicalSerialOpenTested:false,physicalSerialRxTxTested:false,syntheticNativeBoundary:true,independentPythonCrc:true,nativeDialogs:[],clickAttempts:[],keyWitness:{focusAttempts:[],dispatches:[],timeline:[]},checks:{}}
    const guiClick=(selector,text)=>click(cdp,selector,text,evidence.clickAttempts)
    const clean=async()=>{const x=await stats(cdp);assert.deepEqual(x.faults,[]);assert.deepEqual(x.unexpectedTx,[]);return x}
    const scenario=async name=>(await stats(cdp)).scenarios.find(t=>t.name===name)
    const native=async(action,file)=>{
        let stdout
        try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc27-ymodem-receive-native-dialog.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Root',destinationRoot,'-Destination',file,'-Action',action],{windowsHide:true,timeout:60000}))}catch(e){console.error('RC27_NATIVE_DIALOG_ERROR '+String(e.stderr??'').slice(0,4000));throw e}
        const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.action===action&&r.owned&&(action==='SaveCancel'?r.cancelled:r.exactDestination))
        if(action==='SaveSelect')assert.ok(r.ownedFocusedEdit&&r.nativePointerFocus&&r.keyboardInput&&r.singleEnter&&[1001,1148,1152].includes(r.nativeIdentity?.editId)&&r.nativeIdentity?.pointer?.edit===r.nativeIdentity?.edit&&samePath(r.nativeEditValue,file),'Exact real native keyboard-selected path required')
        if(action.startsWith('Confirm'))assert.ok(r.defaultCancel&&r.exactEndpoint&&r.exactPrompt)
        evidence.nativeDialogs.push(r)
    }
    const choose=async(name,approve=true)=>{await guiClick(receiveButtons,'Receive with YMODEM');await native('SaveSelect',paths[name]);await native(approve?'ConfirmReceive':'ConfirmCancel',paths[name])}
    const openPanel=async()=>{if(!await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer');await wait('YMODEM receive control enabled',()=>enabled(cdp))}
    // Observe real trusted DOM key events before the dynamically installed
    // product custody guard. Never synthesize DOM key events, clear custody,
    // or retry any dispatched key. Focus re-acquisition is pre-key only.
    const witnessKey='__wdRc28YReceiveKeyWitness'
    const witness=(expr)=>cdp.eval(`(()=>{const w=window[${js(witnessKey)}];if(!w)throw Error('Missing strict key witness');return ${expr}})()`)
    const installWitness=async()=>assert.ok(await cdp.eval(`(()=>{const key=${js(witnessKey)};if(window[key])throw Error('Duplicate key witness');
        const events=[],ids=new WeakMap();let serial=0;
        const id=e=>{if(!e||typeof e!=='object')return null;if(!ids.has(e))ids.set(e,++serial);return ids.get(e)}
        const button=()=>{const a=[...document.querySelectorAll(${js(receiveButtons)})].filter(e=>e.isConnected&&!e.disabled&&e.getClientRects().length&&e.textContent.trim()==='Receive with YMODEM');return a.length===1?a[0]:null}
        const kind=e=>e===button()?'launcher':e?.matches?.('serial-tab .xterm-helper-textarea')?'terminal':'other'
        const node=e=>({id:id(e),kind:kind(e),tag:e?.tagName??null,connected:!!e?.isConnected,disabled:!!e?.disabled})
        const active=()=>({...node(document.activeElement),hasFocus:document.hasFocus(),cursor:events.length})
        const append=e=>{if(events.length>=256)throw Error('Key witness bound exceeded');events.push(e)}
        const keys=e=>append({type:e.type,key:e.key,code:e.code,trusted:e.isTrusted,repeat:e.repeat,modifier:!!(e.ctrlKey||e.altKey||e.metaKey||e.shiftKey||e.isComposing),target:node(e.target),active:active()})
        const focus=e=>append({type:e.type,focused:document.hasFocus(),target:node(e.target),related:node(e.relatedTarget),active:active()})
        document.addEventListener('keydown',keys,true);document.addEventListener('keyup',keys,true)
        document.addEventListener('focusout',focus,true);document.addEventListener('focusin',focus,true)
        window.addEventListener('blur',focus);window.addEventListener('focus',focus)
        const w={active,events,focusButton(){const b=button();if(!b)return false;b.scrollIntoView({block:'center'});b.focus();return document.activeElement===b},dispose(){document.removeEventListener('keydown',keys,true);document.removeEventListener('keyup',keys,true);document.removeEventListener('focusout',focus,true);document.removeEventListener('focusin',focus,true);window.removeEventListener('blur',focus);window.removeEventListener('focus',focus);delete window[key]}}
        Object.defineProperty(window,key,{value:w,configurable:true});return true})()`))
    let expectedFocus=null
    const exact=(x,kind,id)=>x?.kind===kind&&x?.id!==null&&(id===undefined||x.id===id)&&x.connected&&!x.disabled&&x.hasFocus
    const settleFocus=async(kind,reacquire)=>{
        const deadline=Date.now()+8000,row={kind,reacquire,attempts:[]};evidence.keyWitness.focusAttempts.push(row)
        while(Date.now()<deadline&&row.attempts.length<24){
            if(reacquire)await witness('w.focusButton()')
            const p=await witness('w.active()')
            await delay(125);const q=await witness('w.active()')
            await delay(125);const r=await witness('w.active()')
            row.attempts.push({p,q,r})
            if(exact(p,kind)&&exact(q,kind,p.id)&&exact(r,kind,p.id)&&p.cursor===q.cursor&&q.cursor===r.cursor){expectedFocus={kind,id:r.id};return true}
            await delay(100)
        }
        throw Error('RC28 exact pre-dispatch '+kind+' focus never settled')
    }
    const focusButton=()=>settleFocus('launcher',true)
    const focusTerminal=async()=>{await guiClick('serial-tab .xterm-screen');await settleFocus('terminal',false)}
    const keyEvent=async(type,key,code,vk,autoRepeat=false)=>{
        const before=await witness('w.active()'),row={type,key,code,autoRepeat,expected:expectedFocus,before};evidence.keyWitness.dispatches.push(row)
        assert.ok(expectedFocus&&exact(before,expectedFocus.kind,expectedFocus.id),'Exact pre-key active element changed: '+JSON.stringify(row))
        row.dispatched=true
        await cdp.call('Input.dispatchKeyEvent',{type,key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,autoRepeat,...(type==='keyDown'&&key.length===1?{text:key,unmodifiedText:key}:{})})
        // Wait only for evidence of this one already dispatched key; never send again.
        await poll(async()=>{const a=await witness('w.events.slice('+before.cursor+')');return a.some(e=>e.type==='keydown'||e.type==='keyup')},1500)
        const observed=await witness('w.events.slice('+before.cursor+')')
        row.observed=observed;evidence.keyWitness.timeline=await witness('w.events')
        const keys=observed.filter(x=>x.type==='keydown'||x.type==='keyup')
        assert.equal(keys.length,1,'Exactly one trusted DOM event per CDP key required: '+JSON.stringify(row))
        const e=keys[0];row.event=e
        assert.equal(e.type,type==='keyUp'?'keyup':'keydown');assert.equal(e.key,key);assert.equal(e.code,code);assert.equal(e.repeat,autoRepeat);assert.equal(e.trusted,true);assert.equal(e.modifier,false)
        assert.equal(e.target.id,expectedFocus.id);assert.equal(e.target.kind,expectedFocus.kind);assert.ok(exact(e.active,expectedFocus.kind,expectedFocus.id),'Actual event active focus changed')
        // Any focus transition before the matching event invalidates this
        // witness. Focus may leave only AFTER keyup (native chooser).
        assert.equal(observed.slice(0,observed.indexOf(e)).filter(x=>x.type==='focusout'||x.type==='blur').length,0,'Focus moved before actual key')
        return e
    }
    const reconnect=async()=>{const n=(await stats(cdp)).opens.length;await guiClick(toolbar,'Connect');await wait('same synthetic port reconnect',async()=>{const x=await stats(cdp);return x.active&&x.opens.length===n+1});await openPanel()}
    const arm=async name=>fixture(cdp,`(f.arm(${js(name)},${js(plan(v,name))},${js(v.trailer)}),true)`)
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
        assert.equal(count,plan(v,'late').reduce((n,x)=>n+x.rx.length,0)+v.trailer.length,'Exact actual protocol exclusion counter')
        await guiClick(logPane+' button','Stop recording and flush')
        await wait('real log Stop flush',()=>cdp.eval("document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')"))
        const raw=await readLogs('.raw'),text=(await readLogs('.log')).toString('utf8')
        assert.deepEqual(raw,expected);assert.equal(text.replace(/\[[^\]]+\] /g,''),expected.toString('utf8'))
        evidence.logging={rawBytes:raw.length,rawSHA256:sha(raw),protocolExcludedBytes:count,textSHA256:sha(Buffer.from(text)),exactOrdinary:true}
        const files=(await readdir(logDir)).sort();assert.ok(files.length>=2&&files.every(x=>/\.(?:raw|log)$/.test(x)));assert.deepEqual(files.filter(n=>n.endsWith('.raw')).map(n=>n.replace(/\.raw$/,'.log')),files.filter(n=>n.endsWith('.log')))
        for(const file of files.map(n=>join(logDir,n))){const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC27_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC27_EXCLUSIVE:file},windowsHide:true,timeout:60000});assert.equal(Number(stdout.trim()),(await readFile(file)).length);await rm(file)}
        await rmdir(logDir)
    }
    try{
        assert.ok(await cdp.eval('('+installYReceivePeer.toString()+')('+[key,port].map(js).join(',')+')'))
        await guiClick('.workspace-toolbar button.workspace-action','Serial')
        await guiClick('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
        await wait('deny-only synthetic list',async()=>(await stats(cdp)).listCalls>0)
        await wait('sole-port baud selector',()=>cdp.eval(`[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.getAttribute('placeholder')==='Baud rate')`))
        await guiClick('selector-modal a.list-group-item .title','115200');await wait('synthetic COM296 opened',async()=>(await stats(cdp)).opens.length===1)
        assert.deepEqual((await stats(cdp)).opens,[{path:port,baudRate:115200}])
        const unarmed=[67,1,24,24,4,...Buffer.from('WD_Y_UNARMED_END\r\n')]
        await fixture(cdp,`(f.injectUnarmed(${js(unarmed)}),true)`);await wait('unarmed RX exact count',async()=>(await stats(cdp)).unarmedDelivered===unarmed.length)
        await wait('unarmed ordinary marker rendered',()=>cdp.eval("document.querySelector('serial-tab .xterm-rows')?.textContent.includes('WD_Y_UNARMED_END')"))
        await clean();await fixture(cdp,'(f.unarmedComplete(),true)');evidence.checks.unarmedZeroTX=true;evidence.unarmedBytes=unarmed.length
        await openPanel()
        await installWitness()
        // Real release-only activation: keyboard hold + pointer cannot open
        // chooser, nor can later physical repeats reach the selected xterm.
        assert.ok(await focusButton());await keyEvent('rawKeyDown','Enter','Enter',13);await keyEvent('rawKeyDown','Enter','Enter',13,true);await delay(100)
        assert.ok(await enabled(cdp));await guiClick(receiveButtons,'Receive with YMODEM');await delay(150);assert.ok(await enabled(cdp))
        await focusTerminal();await keyEvent('rawKeyDown','Enter','Enter',13,true);await keyEvent('keyUp','Enter','Enter',13);await delay(100);await clean()
        assert.ok(await focusButton());await keyEvent('keyDown','x','KeyX',88);await keyEvent('rawKeyDown','Enter','Enter',13);await keyEvent('keyUp','Enter','Enter',13)
        assert.ok(await enabled(cdp));await guiClick(receiveButtons,'Receive with YMODEM');await delay(150);assert.ok(await enabled(cdp))
        await focusTerminal();await keyEvent('keyDown','x','KeyX',88,true);await keyEvent('keyUp','x','KeyX',88);await clean()
        // Deliberate fresh native Enter on the actual xterm reaches the peer once.
        await fixture(cdp,'(f.expectOrdinary([13]),true)');await keyEvent('rawKeyDown','Enter','Enter',13);await keyEvent('keyUp','Enter','Enter',13);await wait('deliberate ordinary fresh Enter',async()=>JSON.stringify((await stats(cdp)).ordinaryTx)==='[[13]]')
        assert.ok(await focusButton());const freshDown=await keyEvent('rawKeyDown','Enter','Enter',13);assert.ok(await enabled(cdp))
        const freshUp=await keyEvent('keyUp','Enter','Enter',13)
        const freshTrace=evidence.keyWitness.timeline,di=freshTrace.findIndex((e,i)=>i>=freshDown.active.cursor&&e.type==='keydown'&&e.key==='Enter'&&e.target.id===freshDown.target.id),ui=freshTrace.findIndex((e,i)=>i>di&&e.type==='keyup'&&e.key==='Enter'&&e.target.id===freshUp.target.id)
        assert.ok(di>=0&&ui>di&&freshDown.target.id===freshUp.target.id)
        assert.equal(freshTrace.slice(di+1,ui).filter(e=>e.type==='focusout'||e.type==='blur').length,0,'Fresh exact launcher focus lost before release')
        evidence.keyWitness.freshPair={downIndex:di,upIndex:ui,sameTarget:true,noInterveningBlur:true}
        evidence.keyWitness.statusAfterFreshRelease=await statusText(cdp)
        // No retry or pointer fallback: exact real key pair but no actual
        // native chooser is a product activation blocker, not a fixture pass.
        await native('SaveCancel',paths['chooser-cancel']);await wait('release-only native chooser cancelled',()=>enabled(cdp));await absent(paths['chooser-cancel']);await clean()
        evidence.keyWitness.timeline=await witness('w.events');await witness('(w.dispose(),true)')

        evidence.checks.heldLocalKeysZeroTXAndReleaseOnly=true
        await choose('confirm-cancel',false);await wait('real default Cancel returns',()=>enabled(cdp));await absent(paths['confirm-cancel']);assert.equal((await clean()).scenarios.length,0);evidence.checks.confirmCancelZeroTX=true
        await arm('success');await choose('success')
        await wait('actual exact YMODEM file saved',async()=>/YMODEM received file saved.*Exact declared byte count/.test(await statusText(cdp)))
        const contents=await readFile(paths.success);assert.deepEqual(contents,v.payload);assert.equal(contents.length,1025);assert.equal(contents.at(-1),26)
        const success=await checkWire('success');assert.equal(success.finalAck,true);await fixture(cdp,'(f.end(),true)');await clean()
        evidence.checks.independentCrcRetryExactFile=true;evidence.success={bytes:contents.length,sha256:sha(contents),controls:success.controls,writes:success.writes}
        await shot(cdp,evidenceDir,'rc27-ymodem-receive-success.png')
        await arm('race');await choose('race');await wait('held final trailer',async()=>(await scenario('race'))?.heldTrailer)
        await writeFile(paths.race,'PRESERVE-RC27',{flag:'wx'});await fixture(cdp,'(f.releaseTrailer(),true)')
        await wait('destination collision refused',async()=>/Destination already exists/i.test(await statusText(cdp)))
        assert.equal(await readFile(paths.race,'utf8'),'PRESERVE-RC27');await checkWire('race');await fixture(cdp,'(f.end(),true)');await clean();evidence.checks.destinationRaceNoOverwrite=true
        await arm('overcap');await choose('overcap');await wait('overcap quarantines connection',async()=>!(await stats(cdp)).active)
        await absent(paths.overcap);const oversize=await checkWire('overcap');assert.equal(oversize.closed,true);evidence.checks.overcapNoFile=true
        for(const name of ['cancel-button','cancel-ctrlc','drain-failure','late']){
            await reconnect()
            if(name==='late')await startLog()
            if(name==='late'){await fixture(cdp,`(f.active.inject(${js([...Buffer.from('WD_Y_BEFORE\r\n')])}),true)`);await wait('ordinary pretransfer exact log',async()=> (await readLogs('.raw')).equals(Buffer.from('WD_Y_BEFORE\r\n')))}
            await arm(name);await choose(name);await wait('held final ACK drain '+name,async()=>(await scenario(name))?.heldDrain)
            assert.ok(await heldCancelEnabled(cdp))
            if(name==='cancel-button'){await guiClick(receiveButtons,'Cancel');await wait('visible Cancel',async()=>/Cancelling/.test(await statusText(cdp)))}
            if(name==='cancel-ctrlc'){
                // The bounded launcher witness was disposed after the real
                // release-only chooser; later native Ctrl+C uses the original
                // exact xterm focus witness, not the now-absent launcher trace.
                await guiClick('serial-tab .xterm-screen')
                await wait('native terminal focus',()=>cdp.eval("document.activeElement?.matches('serial-tab .xterm-helper-textarea')===true"))
                await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})}
            if(name==='late'){const prompt=[...Buffer.from('WD_Y_HELD_PROMPT\r\n')];await fixture(cdp,`(f.injectLate(${js(prompt)}),true)`);await wait('separate legitimate prompt retained',async()=> (await readLogs('.raw')).equals(Buffer.from('WD_Y_BEFORE\r\nWD_Y_HELD_PROMPT\r\n')));await fixture(cdp,`(f.injectLate(${js(v.trailer.slice(0,1))}),true)`);await delay(100);await fixture(cdp,`(f.injectLate(${js(v.trailer.slice(1))}),true)`)}
            else if(name!=='drain-failure')await fixture(cdp,`(f.injectLate(${js([1,4,24,24,...Buffer.from('WD_Y_LATE_BINARY')])}),true)`)
            await wait('tail drained at native boundary',async()=>{const t=await scenario(name);return t.heldDrain&&t.lateDelivered===t.lateBytes&&!t.releasedDrain})
            await fixture(cdp,`(f.releaseDrain(${name==='drain-failure'}),true)`);await wait('quarantined connection closed '+name,async()=>!(await stats(cdp)).active)
            const t=await checkWire(name);assert.ok(t.closed&&t.releasedDrain&&t.finalAck);assert.equal(t.drainFailed,name==='drain-failure');await absent(paths[name]);await clean()
            assert.equal(await cdp.eval("document.querySelector('serial-tab .xterm')?.textContent.includes('WD_Y_LATE_BINARY')??false"),false)
            evidence.checks[name]=true
        }
        await endLog(Buffer.from('WD_Y_BEFORE\r\nWD_Y_HELD_PROMPT\r\n'));evidence.checks.protocolExcludedRawAndTextExact=true
        await guiClick('tab-header.active .buttons button','×');await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
        const final=await clean();assert.equal(final.active,false);assert.equal(final.opens.length,5);assert.ok(final.opens.every(x=>x.path===port&&x.baudRate===115200));assert.equal(final.scenarios.length,7)
        assert.deepEqual((await readdir(destinationRoot)).sort(),['race.bin','success.bin'])
        for(const [name,expected] of [['race',Buffer.from('PRESERVE-RC27')],['success',contents]]){
            assert.deepEqual(await readFile(paths[name]),expected)
            const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC27_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC27_EXCLUSIVE:paths[name]},windowsHide:true,timeout:60000})
            assert.equal(Number(stdout.trim()),expected.length);await rm(paths[name])
        }
        await rmdir(destinationRoot);await fixture(cdp,'(f.dispose(),true)');evidence.peer=final;evidence.checks.cleanupNativeFilesAndDenyBoundary=true;evidence.pass=true
        if(evidenceDir)await writeFile(join(evidenceDir,'rc27-ymodem-receive-gui.json'),JSON.stringify(evidence,null,2))
        return evidence
    }catch(error){evidence.failure=String(error?.message??error).slice(0,400);try{evidence.keyWitness.timeline=await witness('w.events');evidence.keyWitness.lastActive=await witness('w.active()')}catch{};try{evidence.peer=await stats(cdp)}catch{};if(evidenceDir){await shot(cdp,evidenceDir,'rc27-ymodem-receive-failure.png').catch(()=>undefined);await writeFile(join(evidenceDir,'rc27-ymodem-receive-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)}throw error}
}
