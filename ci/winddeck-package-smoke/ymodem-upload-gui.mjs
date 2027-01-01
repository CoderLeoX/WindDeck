// Inactive disposable-Windows QA fixture, not a product hook. No physical COM.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, readdir, mkdir, rm, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { poll, delay, samePath } from './smoke-lib.mjs'
const key='__wdRc23YmodemPeer',port='COM295',profile='WD-RC6-SERIAL-ASK'
const toolbar='serial-tab terminal-toolbar button',panel='serial-tab .serial-payload-panel:has(select[aria-label="XMODEM block size"])'
const buttons=panel+' button',fileSelector=panel+' input[aria-label="XMODEM file"]',sha=b=>createHash('sha256').update(b).digest('hex'),js=JSON.stringify

async function independentVectors(run,python){
    const p=`import binascii,json
payload=bytes((i*67+11)&255 for i in range(1024))+bytes([26])
def frame(seq,data,n,pad):
 d=data+bytes([pad])*(n-len(data));return (bytes([2 if n==1024 else 1,seq,255^seq])+d+binascii.crc_hqx(d,0).to_bytes(2,'big')).hex()
metadata=b'synthetic.bin\\0'+str(len(payload)).encode()+b' 0 0 0'
print(json.dumps({'payload':payload.hex(),'metadata':frame(0,metadata,128,0),'data':[frame(1,payload[:1024],1024,26),frame(2,payload[1024:],128,26)],'end':frame(0,b'',128,0)}))`
    const {stdout}=await run(python,['-c',p],{windowsHide:true,timeout:10000}),v=JSON.parse(stdout.trim())
    const payload=Buffer.from(v.payload,'hex'),frame=s=>[...Buffer.from(s,'hex')],frames=[frame(v.metadata),...v.data.map(frame),[4],[4],frame(v.end)]
    assert.equal(payload.length,1025);assert.deepEqual(frames.map(x=>x.length),[133,1029,133,1,1,133]);return {payload,frames}
}

// Serialized into the exact packaged renderer, replacing ONLY cached native
// serial list/open with an independently framed bounded peer. No product calls.
export function installYmodemPeer(key,path,frames){
    const load=window.nodeRequire||(typeof require==='function'?require:window.require),module=load('@serialport/bindings-cpp'),binding=module.autoDetect()
    const check=(v,m)=>{if(!v)throw Error(m)}
    check(!window[key]&&binding===module.autoDetect(),'Unsafe synthetic native boundary')
    check(Array.isArray(frames)&&JSON.stringify(frames.map(x=>x.length))===JSON.stringify([133,1029,133,1,1,133])&&frames.every(f=>f.every(x=>Number.isInteger(x)&&x>=0&&x<=255)),'Invalid independent binary frames')
    const descriptors=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)])),restore=()=>{for(const k of ['list','open']){if(descriptors[k])Object.defineProperty(binding,k,descriptors[k]);else delete binding[k]}}
    const state={listCalls:0,opens:[],active:null,scenarios:[],faults:[],unexpectedTx:[],unarmedDelivered:0,remoteDisconnects:0,
        snapshot(){return {listCalls:this.listCalls,opens:this.opens,active:!!this.active,scenarios:this.scenarios.map(t=>({name:t.name,tx:t.tx,controls:t.controls,started:t.started,finalAck:t.finalAck,heldDrain:t.heldDrain,released:t.released,closed:t.closed,lateBytes:t.lateBytes,lateDelivered:t.lateDelivered})),faults:this.faults,unexpectedTx:this.unexpectedTx,unarmedDelivered:this.unarmedDelivered,remoteDisconnects:this.remoteDisconnects}},
        probeUnarmed(){check(this.active&&!this.active.transfer,'Unarmed serial not available');this.active.unarmed=true;this.active.inject([67])},
        disconnectUnarmed(){check(this.active&&!this.active.transfer,'Unarmed native peer not ready');this.remoteDisconnects++;this.active.disconnect()},
        arm(name,holdDrain){check(this.active&&!this.active.transfer&&!this.scenarios.some(t=>t.name===name)&&['success','cancel-button','cancel-ctrlc'].includes(name),'Invalid scenario');const t={name,holdDrain,started:false,tx:[],controls:[],finalAck:false,heldDrain:false,released:false,closed:false,lateBytes:0,lateDelivered:0};this.scenarios.push(t);this.active.transfer=t},
        start(){const t=this.active?.transfer;check(t&&!t.started&&!t.tx.length,'No fresh explicitly confirmed receiver');t.started=true;t.controls.push(67);this.active.inject([67])},
        end(){const t=this.active?.transfer;check(t?.finalAck&&!t.holdDrain,'Transfer incomplete');this.active.transfer=null},
        injectLate(){const t=this.active?.transfer;check(t?.heldDrain&&!t.released,'No held final native drain');const bytes=[1,4,24,255,...Array.from('WD_RC23_Y_LATE_BINARY',c=>c.charCodeAt(0))];t.lateBytes=bytes.length;this.active.inject(bytes)},
        release(){const t=this.active?.transfer;check(t?.heldDrain&&!t.released&&t.lateBytes>0&&t.lateDelivered===t.lateBytes,'Late tail not delivered');t.released=true;t.resolveDrain?.()},
        dispose(){check(!this.active,'Synthetic port remains open');restore();delete window[key]},
    }
    const list=async()=>{state.listCalls++;return [{path,manufacturer:'Synthetic WindDeck YMODEM CRC receiver'}]}
    const open=async opts=>{
        check(opts.path===path&&!state.active,'Unexpected native path or concurrent open')
        check(opts.baudRate===115200&&opts.dataBits===8&&opts.stopBits===1&&opts.parity==='none'&&!opts.xon&&!opts.xoff&&!opts.xany,'Unexpected line configuration')
        state.opens.push({path:opts.path,baudRate:opts.baudRate})
        let pending=null,queue=[];const disconnected=()=>Object.assign(Error('Synthetic port closed'),{canceled:true})
        const pump=()=>{if(!pending||!queue.length)return;const {buffer,offset,length,resolve}=pending;pending=null;const bytes=queue.splice(0,length);buffer.set(bytes,offset);if(p.unarmed){state.unarmedDelivered+=bytes.length;p.unarmed=false}if(p.transfer?.lateBytes)p.transfer.lateDelivered+=bytes.length;resolve({buffer,bytesRead:bytes.length})}
        const p={isOpen:true,transfer:null,unarmed:false,remoteGone:false,
            disconnect(){check(this.isOpen&&!this.remoteGone,'Synthetic remote already disconnected');this.remoteGone=true;if(pending){const {reject}=pending;pending=null;reject(Error('Synthetic remote disconnected'))}},
            inject(bytes){check(this.isOpen&&queue.length+bytes.length<=4096,'Synthetic RX overflow');queue.push(...bytes);pump()},
            read(buffer,offset,length){if(!this.isOpen)return Promise.reject(disconnected());if(this.remoteGone)return Promise.reject(Error('Synthetic remote disconnected'));check(!pending,'Concurrent native read');return new Promise((resolve,reject)=>{pending={buffer,offset,length,resolve,reject};pump()})},
            async write(buffer){check(this.isOpen,'Write after synthetic close');if(!buffer.length)return;const t=this.transfer,b=[...buffer];try{
                if(!t?.started)state.unexpectedTx.push(b.slice(0,256));check(t?.started,'Unexpected bytes before explicit receiver')
                const want=frames[t.tx.length];check(want&&b.length===want.length&&b.every((x,i)=>x===want[i]),'Incorrect independent frame, duplicate or extra data');t.tx.push(b.length)
                const reply=[[6,67],[6],[6],[21],[6,67],[6]][t.tx.length-1];t.controls.push(...reply)
                if(t.tx.length===frames.length){t.finalAck=true;if(!t.holdDrain)this.inject([...reply,...Array.from('WD_RC23_Y_END',c=>c.charCodeAt(0))]);else this.inject(reply)}else this.inject(reply)
            }catch(e){state.faults.push(String(e));throw e}},
            async drain(){const t=this.transfer;if(t?.holdDrain&&t.finalAck&&!t.released){check(!t.heldDrain,'Duplicate held native drain');t.heldDrain=true;await new Promise(resolve=>{t.resolveDrain=resolve})}},
            async flush(){queue=[]},async update(){throw Error('Unexpected native baud change')},
            async close(){this.isOpen=false;if(pending){const {reject}=pending;pending=null;reject(disconnected())}if(this.transfer){this.transfer.closed=true;this.transfer.resolveDrain?.();this.transfer=null}queue=[];state.active=null},
        };state.active=p;return p
    }
    try{for(const [k,v] of Object.entries({list,open}))Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v});check(module.autoDetect().open===open&&module.autoDetect().list===list,'Native deny boundary not verified');Object.defineProperty(window,key,{configurable:true,value:state})}catch(e){restore();throw e}
    return true
}
const fixture=(cdp,expr)=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing YMODEM fixture');return ${expr}})()`)
const stats=cdp=>fixture(cdp,'f.snapshot()')
async function wait(label,fn,ms=20000){try{return await poll(fn,ms)}catch{throw Error('RC23 YMODEM GUI: timeout '+label)}}
// Pre-click geometry may move on hover or in a layout transition. Re-sample
// the exact unique visible target and actual hit without sending any click
// until the same DOM node has settled; never retry a dispatched click.
async function click(cdp,selector,text,trace){
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdRc23YCandidate=e;":"if(window.__wdRc23YCandidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdRc23YClick=null;e.addEventListener('click',ev=>{window.__wdRc23YClick={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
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
    assert.ok(point,'RC23 YMODEM GUI: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdRc23YClick'))
    row.proof=proof
    assert.deepEqual(proof,{trusted:true,within:true})
}
async function shot(cdp,dir,name){if(!dir)return;const {data}=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});const b=Buffer.from(data,'base64');assert.ok(b.length>1000&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])));await writeFile(join(dir,name),b)}
const status=cdp=>cdp.eval(`document.querySelector(${js(panel+' [role="status"]')})?.textContent.trim()??''`)
const uploadEnabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(panel)}),b=[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Upload with YMODEM');return !!b&&!b.disabled})()`)
const cancelEnabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(panel)}),b=[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Cancel');return !!b&&!b.disabled})()`)

export async function verifyYmodemUploadGui(cdp,{configFile,evidenceDir,appPid,exe,run,python}) {
    assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(configFile&&samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")));assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
    const initial=await readFile(configFile,'utf8');assert.ok(initial.includes(profile)&&!initial.includes(port),'Existing exact Ask profile and new synthetic port required')
    const root=join(dirname(configFile),'WD-RC23-YMODEM-'+randomBytes(8).toString('hex'));await mkdir(root);const source=join(root,'synthetic.bin'),vectors=await independentVectors(run,python),hash=sha(vectors.payload);await writeFile(source,vectors.payload,{flag:'wx'})
    const evidence={pass:false,physicalSerialOpenTested:false,physicalSerialRxTxTested:false,independentPythonCrc:true,nativeDialogs:[],clickAttempts:[],checks:{},source:{bytes:vectors.payload.length,sha256:hash}}
    const guiClick=(selector,text)=>click(cdp,selector,text,evidence.clickAttempts)
    const clean=async()=>{const s=await stats(cdp);assert.deepEqual(s.faults,[]);assert.deepEqual(s.unexpectedTx,[]);return s}
    const scenario=async name=>(await stats(cdp)).scenarios.find(t=>t.name===name)
    const native=async action=>{let stdout;try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc23-ymodem-native-confirm.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Root',root,'-Source',source,'-Sha256',hash,'-Action',action],{windowsHide:true,timeout:30000}))}catch(e){console.error('RC23_NATIVE_CONFIRM '+String(e.stderr??'').slice(0,3000));throw e}const z=JSON.parse(stdout.trim());assert.ok(z.pass&&z.owned&&z.exactEndpoint&&z.exactFile&&z.exactHash&&z.exactPrompt&&z.defaultCancel&&z.action===action);evidence.nativeDialogs.push(z);return z}
    async function selectFile(){const {root}=await cdp.call('DOM.getDocument',{depth:0}),{nodeId}=await cdp.call('DOM.querySelector',{nodeId:root.nodeId,selector:fileSelector});assert.ok(nodeId);await cdp.call('DOM.setFileInputFiles',{nodeId,files:[source]});await wait('upload button enabled',()=>uploadEnabled(cdp))}
    const openPanel=async()=>{if(!await cdp.eval(`!!document.querySelector(${js(panel)})`))await guiClick(toolbar,'File transfer');await selectFile()}
    const start=async(name,hold)=>{await fixture(cdp,`(f.arm(${js(name)},${js(hold)}),true)`);await guiClick(buttons,'Upload with YMODEM');await native('ConfirmUpload');await wait('explicit CRC receiver wait',async()=>/Waiting for YMODEM CRC receiver/.test(await status(cdp)));await fixture(cdp,'(f.start(),true)')}
    try{
        assert.ok(await cdp.eval('('+installYmodemPeer.toString()+')('+[key,port,vectors.frames].map(js).join(',')+')'))
        await guiClick('.workspace-toolbar button.workspace-action','Serial');await guiClick('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
        await wait('synthetic list',async()=>(await stats(cdp)).listCalls>0);await wait('baud choices',()=>cdp.eval(`[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.getAttribute('placeholder')==='Baud rate')`));await guiClick('selector-modal a.list-group-item .title','115200')
        await wait('synthetic port opened',async()=>(await stats(cdp)).opens.length===1);await openPanel()
        await guiClick(buttons,'Upload with YMODEM');await native('Probe');await fixture(cdp,'(f.probeUnarmed(),true)');await wait('pre-confirm RX C delivered',async()=>(await stats(cdp)).unarmedDelivered===1);await clean();await native('ConfirmCancel');await wait('cancelled upload idle',()=>uploadEnabled(cdp));assert.equal((await clean()).scenarios.length,0);evidence.checks.unarmedAndDefaultCancelZeroTX=true
        // Native remote loss while the real confirmation remains outstanding.
        // A late intentional Upload must not start on the dead or replacement session.
        await guiClick(buttons,'Upload with YMODEM');await native('Probe');await fixture(cdp,'(f.disconnectUnarmed(),true)')
        await wait('remote disconnected while modal pending',async()=>!(await stats(cdp)).active);await native('ConfirmUpload')
        await wait('stale confirmation cancelled',async()=>!await cancelEnabled(cdp));const stale=await clean();assert.equal(stale.remoteDisconnects,1);assert.equal(stale.scenarios.length,0)
        await guiClick(toolbar,'Connect');await wait('reopened after stale confirmation',async()=>(await stats(cdp)).opens.length===2&&(await stats(cdp)).active);await openPanel();evidence.checks.staleConfirmationAfterRemoteDisconnectZeroTX=true
        await start('success',false);await wait('explicit upload acknowledged',async()=>/YMODEM upload acknowledged by receiver/.test(await status(cdp)));await wait('ordinary prompt visible',()=>cdp.eval(`document.querySelector('serial-tab .xterm-rows')?.textContent.includes('WD_RC23_Y_END')??false`));const success=await scenario('success');assert.deepEqual(success.tx,[133,1029,133,1,1,133]);assert.deepEqual(success.controls,[67,6,67,6,6,21,6,67,6]);assert.ok(success.finalAck);await fixture(cdp,'(f.end(),true)');await clean();await shot(cdp,evidenceDir,'rc23-ymodem-upload-success.png');evidence.checks.independentMetadataLengthAndCRC=true
        for(const name of ['cancel-button','cancel-ctrlc']){
            if(name==='cancel-ctrlc'){await guiClick(toolbar,'Connect');await wait('same port reopened',async()=>(await stats(cdp)).opens.length===3&&(await stats(cdp)).active);await openPanel()}
            await start(name,true);await wait('final ACK drain held',async()=>(await scenario(name))?.heldDrain===true);assert.ok(await cancelEnabled(cdp))
            if(name==='cancel-button')await guiClick(buttons,'Cancel');else{await guiClick('serial-tab .xterm-screen');await wait('terminal textarea focused',()=>cdp.eval(`document.activeElement?.matches('serial-tab .xterm-helper-textarea')===true`));await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})}
            if(name==='cancel-button')await wait('visible cancelling status',async()=>/Cancelling/.test(await status(cdp)))
            await delay(100);await fixture(cdp,'(f.injectLate(),true)');await wait('late native binary delivered while drain held',async()=>{const t=await scenario(name);return t.lateBytes>0&&t.lateDelivered===t.lateBytes&&!t.released});await delay(100);assert.equal(await cdp.eval(`document.querySelector('serial-tab .xterm')?.textContent.includes('WD_RC23_Y_LATE_BINARY')??false`),false)
            await fixture(cdp,'(f.release(),true)');await wait('quarantined serial lease closed',async()=>!(await stats(cdp)).active);const t=await scenario(name);assert.deepEqual(t.tx,[133,1029,133,1,1,133]);assert.ok(t.closed&&t.released&&t.lateDelivered===t.lateBytes);assert.doesNotMatch(await status(cdp),/acknowledged by receiver/);await clean();evidence.checks[name==='cancel-button'?'buttonFinalAckCancelZeroExtraTX':'ctrlCFinalAckCancelZeroExtraTX']=true
        }
        await guiClick('tab-header.active .buttons button','×');await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
        assert.deepEqual(await readdir(root),['synthetic.bin']);assert.ok((await readFile(source)).equals(vectors.payload));const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$f=[IO.File]::Open($env:WD_RC23_SOURCE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC23_SOURCE:source},windowsHide:true,timeout:10000});assert.equal(Number(stdout.trim()),vectors.payload.length)
        const final=await clean();assert.deepEqual(final.opens,[{path:port,baudRate:115200},{path:port,baudRate:115200},{path:port,baudRate:115200}]);await rm(source);await rmdir(root);await fixture(cdp,'(f.dispose(),true)');evidence.peer=final;evidence.checks.sourceReadOnlyAndNoLeakedHandles=true;evidence.pass=true
        if(evidenceDir)await writeFile(join(evidenceDir,'rc23-ymodem-upload-gui.json'),JSON.stringify(evidence,null,2));return evidence
    }catch(error){evidence.failure=String(error?.message??error).slice(0,400);try{evidence.peer=await stats(cdp)}catch{}if(evidenceDir){await shot(cdp,evidenceDir,'rc23-ymodem-upload-failure.png').catch(()=>undefined);await writeFile(join(evidenceDir,'rc23-ymodem-upload-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)}throw error}
}
