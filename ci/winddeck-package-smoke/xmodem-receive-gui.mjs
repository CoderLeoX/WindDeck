// CI-only real packaged Angular + native Windows save/confirmation dialogs.
// Replace ONLY the cached serial binding with an independent bounded peer;
// never open or list a physical COM device. No product code is injected.
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFile, writeFile, readdir, mkdir, rm, rmdir, lstat, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { poll, delay, samePath } from './smoke-lib.mjs'

const key='__wdRc22ReceivePeer'
const port='COM294'
const profile='WD-RC6-SERIAL-ASK'
const toolbar='serial-tab terminal-toolbar button'
const receivePanel='serial-tab .serial-payload-panel:has(select[aria-label="XMODEM receive mode"])'
const receiveButtons=receivePanel+' button'
const js=JSON.stringify
const sha=b=>createHash('sha256').update(b).digest('hex')

// The independent Python standard library produces the frame CRC, not the
// WindDeck XModemSender or XModemReceiver. This JS peer enforces stop-and-wait.
async function independentFrames (run,python) {
    const script=`
import binascii,json
payload=bytes((i*71+13)&255 for i in range(1025))
def frame(seq,part,size):
    data=part+bytes([26])*(size-len(part))
    crc=binascii.crc_hqx(data,0)
    return (bytes([2 if size==1024 else 1,seq,255^seq])+data+crc.to_bytes(2,'big')).hex()
print(json.dumps({'payload':payload.hex(),'frames':[frame(1,payload[:1024],1024),frame(2,payload[1024:],128)],'small':[frame(1,bytes([0,255,26]),128)]}))
`
    const {stdout}=await run(python,['-c',script],{windowsHide:true,timeout:10000})
    const x=JSON.parse(stdout.trim())
    const payload=Buffer.from(x.payload,'hex'),frames=x.frames.map(s=>[...Buffer.from(s,'hex')]),small=x.small.map(s=>[...Buffer.from(s,'hex')])
    assert.equal(payload.length,1025);assert.deepEqual(frames.map(f=>f.length),[1029,133]);assert.deepEqual(small.map(f=>f.length),[133])
    return {payload,frames,small}
}

// Serialized into the exact packaged renderer. No actual native list/open
// call-through is permitted after the boundary has been installed.
export function installReceivePeer (key,path) {
    const nativeRequire=window.nodeRequire || (typeof require==='function'?require:window.require)
    const module=nativeRequire('@serialport/bindings-cpp')
    const binding=module.autoDetect()
    if(window[key]||!binding||binding!==module.autoDetect())throw Error('Unsafe synthetic receive boundary')
    const descriptors=Object.fromEntries(['list','open'].map(k=>[k,Object.getOwnPropertyDescriptor(binding,k)]))
    const restore=()=>{for(const k of ['list','open']){if(descriptors[k])Object.defineProperty(binding,k,descriptors[k]);else delete binding[k]}}
    const check=(cond,message)=>{if(!cond)throw Error(message)}
    const state={
        listCalls:0,opens:[],active:null,scenarios:[],faults:[],unexpectedTx:[],unarmedBytes:0,unarmedDelivered:0,unarmedActive:false,
        snapshot(){return {listCalls:this.listCalls,opens:this.opens,active:!!this.active,scenarios:this.scenarios.map(t=>({name:t.name,controls:t.controls,framesSent:t.framesSent,acknowledged:t.acknowledged,eotSent:t.eotSent,finalAck:t.finalAck,heldEot:t.heldEot,heldDrain:t.heldDrain,releasedDrain:t.releasedDrain,closed:t.closed,lateBytes:t.lateBytes??0,lateDelivered:t.lateDelivered??0})),faults:this.faults,unexpectedTx:this.unexpectedTx,unarmedBytes:this.unarmedBytes,unarmedDelivered:this.unarmedDelivered}},
        injectUnarmed(bytes){
            check(this.active&&!this.active.transfer&&this.unarmedBytes+bytes.length<=256,'No bounded unarmed synthetic receive session')
            this.unarmedActive=true;this.unarmedBytes+=bytes.length;this.active.inject(bytes)
        },
        unarmedComplete(){check(this.unarmedActive&&this.unarmedDelivered===this.unarmedBytes,'Unarmed probe not completely delivered');this.unarmedActive=false},
        arm(name,frames,holdEot=false,holdDrain=false){
            check(this.active&&!this.active.transfer,'No free synthetic receive session')
            check(!this.scenarios.some(t=>t.name===name)&&['success','race','cancel-button','cancel-ctrlc'].includes(name),'Invalid scenario')
            check(Array.isArray(frames)&&frames.length>=1&&frames.length<=2&&frames.every(f=>Array.isArray(f)&&[133,1029].includes(f.length)&&f.every(b=>Number.isInteger(b)&&b>=0&&b<=255)),'Invalid independent frames')
            const t={name,frames,controls:[],framesSent:0,acknowledged:0,eotSent:false,finalAck:false,heldEot:false,heldDrain:false,releasedDrain:false,closed:false,holdEot,holdDrain}
            this.scenarios.push(t);this.active.transfer=t
        },
        end(){
            const t=this.active?.transfer
            check(t?.finalAck&&!t.holdDrain,'Synthetic receive scenario not complete')
            this.active.transfer=null
        },
        releaseEot(){
            const t=this.active?.transfer;check(t?.heldEot&&!t.eotSent,'No held EOT')
            t.eotSent=true;this.active.inject([4])
        },
        injectLate(){
            const p=this.active,t=p?.transfer
            check(t?.heldDrain&&t.finalAck&&!t.releasedDrain,'No held final ACK drain')
            // This binary tail includes apparent SOH, EOT, CAN and visible
            // marker. Cancellation must quarantine it, not render it.
            const bytes=[1,4,24,24,255,...Array.from('WD_RC22_LATE_BINARY',c=>c.charCodeAt(0))]
            t.lateBytes=bytes.length;t.lateDelivered=0;p.inject(bytes)
        },
        releaseDrain(){
            const t=this.active?.transfer;check(t?.heldDrain&&t.lateDelivered===t.lateBytes&&!t.releasedDrain,'Late bytes not delivered before drain release')
            t.releasedDrain=true;t.resolveDrain?.()
        },
        dispose(){check(!this.active,'Synthetic receive port remains open');restore();delete window[key]},
    }
    const list=async()=>{state.listCalls++;return [{path,manufacturer:'Synthetic WindDeck XMODEM receive peer'}]}
    const open=async options=>{
        check(options.path===path&&!state.active,'Unexpected native path or overlapping receive open')
        check(options.baudRate===115200&&options.dataBits===8&&options.stopBits===1&&options.parity==='none'&&!options.xon&&!options.xoff&&!options.xany,'Unexpected synthetic line configuration')
        state.opens.push({path:options.path,baudRate:options.baudRate})
        let pending=null,queue=[]
        const disconnected=()=>Object.assign(Error('Synthetic receive port closed'),{canceled:true})
        const pump=()=>{
            if(!pending||!queue.length)return
            const {buffer,offset,length,resolve}=pending;pending=null
            const chunk=queue.splice(0,length);buffer.set(chunk,offset);if(p.transfer?.lateBytes)p.transfer.lateDelivered+=chunk.length;if(state.unarmedActive)state.unarmedDelivered+=chunk.length;resolve({bytesRead:chunk.length,buffer})
        }
        const p={
            isOpen:true,transfer:null,
            inject(bytes){check(this.isOpen&&queue.length+bytes.length<=4096,'Synthetic receive queue overflow');queue.push(...bytes);pump()},
            read(buffer,offset,length){if(!this.isOpen)return Promise.reject(disconnected());check(!pending,'Overlapping synthetic read');return new Promise((resolve,reject)=>{pending={buffer,offset,length,resolve,reject};pump()})},
            async write(buffer){
                check(this.isOpen,'Write after native close')
                if(!buffer.length)return
                const t=this.transfer,b=Array.from(buffer)
                try{
                    if(!t)state.unexpectedTx.push(b.slice(0,256))
                    check(t&&b.length===1,'Unexpected non-control TX')
                    t.controls.push(b[0])
                    if(t.controls.length===1){
                        check(b[0]===0x43,'Expected explicit CRC receive request')
                        this.inject(t.frames[t.framesSent++]);return
                    }
                    check(b[0]===0x06,'Unexpected receive protocol byte')
                    if(t.eotSent){
                        check(!t.finalAck&&t.acknowledged===t.frames.length,'Unexpected EOT ACK')
                        t.finalAck=true;return
                    }
                    check(t.acknowledged<t.framesSent,'ACK before independent frame')
                    t.acknowledged++
                    if(t.framesSent<t.frames.length){this.inject(t.frames[t.framesSent++]);return}
                    if(t.holdEot){t.heldEot=true;return}
                    t.eotSent=true;this.inject([4])
                }catch(e){state.faults.push(String(e));throw e}
            },
            async drain(){
                const t=this.transfer
                if(t?.holdDrain&&t.finalAck&&!t.releasedDrain){
                    check(!t.heldDrain,'Overlapping held ACK drain')
                    t.heldDrain=true
                    await new Promise(resolve=>{t.resolveDrain=resolve})
                }
            },
            async flush(){queue=[]},
            async update(){throw Error('Unexpected synthetic baud mutation')},
            async close(){
                this.isOpen=false
                if(pending){const {reject}=pending;pending=null;reject(disconnected())}
                if(this.transfer){this.transfer.closed=true;this.transfer.resolveDrain?.();this.transfer=null}
                queue=[];state.active=null
            },
        }
        state.active=p;return p
    }
    try{
        for(const [k,v] of Object.entries({list,open}))Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v})
        if(module.autoDetect().open!==open||module.autoDetect().list!==list)throw Error('Synthetic receive boundary not enforced')
        Object.defineProperty(window,key,{configurable:true,value:state})
    }catch(e){restore();throw e}
    return true
}

const fixture=(cdp,expr)=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing receive fixture');return ${expr}})()`)
const stats=cdp=>fixture(cdp,'f.snapshot()')
async function wait(label,fn,ms=20000){try{return await poll(fn,ms)}catch{throw Error('RC22 receive GUI: timeout '+label)}}
// Pre-click geometry may move on hover or in a layout transition. Re-sample
// the exact unique visible target and actual hit without sending any click
// until the same DOM node has settled; never retry a dispatched click.
async function click(cdp,selector,text,trace){
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdRc22Candidate=e;":"if(window.__wdRc22Candidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdRc22Click=null;e.addEventListener('click',ev=>{window.__wdRc22Click={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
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
    assert.ok(point,'RC22 receive GUI: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdRc22Click'))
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
const enabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=t=>[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()===t);return !!p&&b('Receive file')?.disabled===false&&b('Cancel')?.disabled===true})()`)
const heldCancelEnabled=cdp=>cdp.eval(`(()=>{const p=document.querySelector(${js(receivePanel)}),b=[...p?.querySelectorAll('button')??[]].find(e=>e.textContent.trim()==='Cancel');return !!b&&!b.disabled})()`)

export async function verifyXmodemReceiveGui(cdp,{configFile,evidenceDir,appPid,exe,run,python}) {
    assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true','Disposable Windows CI only')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(configFile&&samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
    assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
    const initial=await readFile(configFile,'utf8')
    assert.ok(initial.includes(profile)&&!initial.includes(port),'Exact existing Ask profile and unused synthetic port required')
    // Match the product's fs.realpath of the chosen parent, including Windows junction ancestors.
    const parent=await realpath(dirname(configFile))
    const leaf='WD-RC22-RECEIVE-'+randomBytes(8).toString('hex')
    const created=join(parent,leaf)
    await mkdir(created)
    const destinationRoot=await realpath(created)
    assert.ok(samePath(destinationRoot,created)&&samePath(dirname(destinationRoot),parent),'Synthetic canonical root must retain exact leaf and parent')
    const paths=Object.fromEntries(['chooser-cancel','confirm-cancel','success','race','cancel-button','cancel-ctrlc'].map(n=>[n,join(destinationRoot,n+'.bin')]))
    const vectors=await independentFrames(run,python)
    const evidence={pass:false,physicalSerialOpenTested:false,physicalSerialRxTxTested:false,syntheticNativeBoundary:true,independentPythonCrc:true,nativeDialogs:[],clickAttempts:[],checks:{}}
    const guiClick=(selector,text)=>click(cdp,selector,text,evidence.clickAttempts)
    const clean=async()=>{const x=await stats(cdp);assert.deepEqual(x.faults,[]);assert.deepEqual(x.unexpectedTx,[]);return x}
    const scenario=async name=>(await stats(cdp)).scenarios.find(t=>t.name===name)
    const native=async(action,file)=>{
        let stdout
        try{({stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc22-receive-native-dialog.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Root',destinationRoot,'-Destination',file,'-Action',action],{windowsHide:true,timeout:30000}))}catch(e){console.error('RC22_NATIVE_DIALOG_ERROR '+String(e.stderr??'').slice(0,4000));throw e}
        const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.action===action&&r.owned&&(action==='SaveCancel'?r.cancelled:r.exactDestination))
        if(action==='SaveSelect')assert.ok(r.ownedFocusedEdit&&r.nativePointerFocus&&r.keyboardInput&&r.singleEnter&&[1001,1148,1152].includes(r.nativeIdentity?.editId)&&r.nativeIdentity?.pointer?.edit===r.nativeIdentity?.edit&&samePath(r.nativeEditValue,file),'Exact real native keyboard-selected path required')
        if(action.startsWith('Confirm'))assert.ok(r.defaultCancel&&r.exactEndpoint&&r.exactPrompt)
        evidence.nativeDialogs.push(r);return r
    }
    const choose=async(name,approve=true)=>{
        await guiClick(receiveButtons,'Receive file')
        await native('SaveSelect',paths[name])
        await native(approve?'ConfirmReceive':'ConfirmCancel',paths[name])
    }
    const openPanel=async()=>{
        if(!await cdp.eval(`!!document.querySelector(${js(receivePanel)})`))await guiClick(toolbar,'File transfer')
        await wait('receive control available',()=>enabled(cdp))
        const mode=await cdp.eval(`(()=>{const e=document.querySelector('select[aria-label="XMODEM receive mode"]');return {index:e?.selectedIndex,label:e?.options[0]?.textContent.trim()}})()`)
        assert.equal(mode.index,0);assert.match(mode.label,/CRC/)
    }
    try{
        assert.ok(await cdp.eval('('+installReceivePeer.toString()+')('+[key,port].map(js).join(',')+')'))
        await guiClick('.workspace-toolbar button.workspace-action','Serial')
        // Explicitly choose the saved serial profile, not its Recent alias (fa-history).
        await guiClick('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
        await wait('deny-only synthetic list',async()=>(await stats(cdp)).listCalls>0)
        await wait('sole-port baud selector',()=>cdp.eval(`[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.getAttribute('placeholder')==='Baud rate')`))
        await guiClick('selector-modal a.list-group-item .title','115200')
        await wait('synthetic port opened',async()=>(await stats(cdp)).opens.length===1)
        assert.deepEqual((await stats(cdp)).opens,[{path:port,baudRate:115200}])
        // A real unarmed serial session must treat a remote protocol-shaped
        // sequence as ordinary input, not as an invitation to transfer.
        const marker=Buffer.from('2a2a184230303030303030303030303030300d0a11','hex')
        const parts=[marker.subarray(0,3),marker.subarray(3),Buffer.from('C'),marker,Buffer.from('WD_ZMODEM_UNARMED_END\r\n')]
        for(const part of parts){await fixture(cdp,`(f.injectUnarmed(${js([...part])}),true)`);await delay(150)}
        const probeBytes=parts.reduce((n,x)=>n+x.length,0)
        await wait('unarmed serial bytes delivered',async()=>{const v=await stats(cdp);return v.unarmedBytes===probeBytes&&v.unarmedDelivered===probeBytes})
        await wait('unarmed serial ordinary end marker',()=>cdp.eval(`document.querySelector('serial-tab .xterm-rows')?.textContent.includes('WD_ZMODEM_UNARMED_END')??false`))
        await delay(500);await clean();await fixture(cdp,'(f.unarmedComplete(),true)')
        evidence.checks.unarmedZmodemSerialZeroTX=true;evidence.unarmedSerial={bytes:probeBytes,unexpectedTX:0}
        await openPanel()

        await guiClick(receiveButtons,'Receive file');await native('SaveCancel',paths['chooser-cancel'])
        await wait('chooser cancel returns without TX',()=>enabled(cdp))
        assert.equal((await clean()).scenarios.length,0);await absent(paths['chooser-cancel'])
        evidence.checks.chooserCancelZeroTX=true

        await choose('confirm-cancel',false);await wait('confirmation cancel returns',()=>enabled(cdp))
        assert.equal((await clean()).scenarios.length,0);await absent(paths['confirm-cancel'])
        evidence.checks.confirmCancelDefaultZeroTX=true

        await fixture(cdp,`(f.arm('success',${js(vectors.frames)},false,false),true)`)
        await choose('success')
        await wait('actual receive complete',async()=>/Received file saved/.test(await statusText(cdp)))
        const contents=await readFile(paths.success),expected=Buffer.concat([vectors.payload,Buffer.alloc(1152-vectors.payload.length,26)])
        assert.ok(contents.equals(expected),'Atomic destination corrupted or wrong padded length')
        const success=await scenario('success');assert.deepEqual(success.controls,[67,6,6,6]);assert.equal(success.finalAck,true)
        await fixture(cdp,'(f.end(),true)');await clean();await shot(cdp,evidenceDir,'rc22-receive-success.png')
        evidence.checks.independentCrc1kAnd128AtomicFileExact=true
        evidence.success={originalBytes:vectors.payload.length,paddedBytes:contents.length,sha256:sha(contents),originalSha256:sha(vectors.payload),controls:success.controls}

        await fixture(cdp,`(f.arm('race',${js(vectors.small)},true,false),true)`)
        await choose('race')
        await wait('held EOT after block ack',async()=>(await scenario('race'))?.heldEot)
        await writeFile(paths.race,'PRESERVE-RC22',{flag:'wx'})
        await fixture(cdp,'(f.releaseEot(),true)')
        await wait('destination collision explicitly refused',async()=>/Destination already exists/i.test(await statusText(cdp)))
        assert.equal(await readFile(paths.race,'utf8'),'PRESERVE-RC22')
        const race=await scenario('race');assert.deepEqual(race.controls,[67,6,6]);assert.equal(race.finalAck,true)
        await fixture(cdp,'(f.end(),true)');await clean();await shot(cdp,evidenceDir,'rc22-receive-existing-file-preserved.png')
        evidence.checks.destinationRaceNoOverwrite=true

        for(const name of ['cancel-button','cancel-ctrlc']){
            if(name==='cancel-ctrlc'){
                await guiClick(toolbar,'Connect')
                await wait('same synthetic port reconnected',async()=>(await stats(cdp)).opens.length===2&&(await stats(cdp)).active)
                await openPanel()
            }
            await fixture(cdp,`(f.arm(${js(name)},${js(vectors.small)},false,true),true)`)
            await choose(name)
            await wait('final ACK native drain held',async()=>(await scenario(name))?.heldDrain===true)
            assert.ok(await heldCancelEnabled(cdp),'Cancel was disabled before final ACK drain')
            await shot(cdp,evidenceDir,'rc22-receive-'+name+'-held.png')
            if(name==='cancel-button')await guiClick(receiveButtons,'Cancel')
            else{
                // Real single-session terminal key event; no direct session
                // calls, and no clipboard or global keyboard manipulation.
                await guiClick('serial-tab .xterm-screen')
                await wait('actual terminal textarea focus',()=>cdp.eval(`document.activeElement?.matches('serial-tab .xterm-helper-textarea')===true`))
                await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})
                await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2})
            }
            // Button cancellation has a visible status. Ctrl+C cancellation is
            // independently proven by no file, final close and exact wire bytes.
            if(name==='cancel-button')await wait('visible local cancel action',async()=>/Cancelling/.test(await statusText(cdp)))
            await delay(100)
            await fixture(cdp,'(f.injectLate(),true)')
            await wait('late native tail delivered while final drain remains held',async()=>{const t=await scenario(name);return t.lateBytes>0&&t.lateDelivered===t.lateBytes&&!t.releasedDrain})
            await delay(100)
            assert.equal(await cdp.eval(`document.querySelector('serial-tab .xterm')?.textContent.includes('WD_RC22_LATE_BINARY')??false`),false)
            await fixture(cdp,'(f.releaseDrain(),true)')
            await wait('cancel closes quarantined session',async()=>!(await stats(cdp)).active)
            const t=await scenario(name);assert.deepEqual(t.controls,[67,6,6]);assert.equal(t.closed,true);assert.equal(t.releasedDrain,true);assert.ok(t.lateBytes>0);assert.equal(t.lateDelivered,t.lateBytes)
            await absent(paths[name]);assert.equal(await cdp.eval(`document.querySelector('serial-tab .xterm')?.textContent.includes('WD_RC22_LATE_BINARY')??false`),false)
            await clean();await shot(cdp,evidenceDir,'rc22-receive-'+name+'-closed.png')
            evidence.checks[name==='cancel-button'?'cancelButtonFinalAckDrainNoFileNoExtraTx':'ctrlCFinalAckDrainNoFileNoExtraTx']=true
        }
        await guiClick('tab-header.active .buttons button','×')
        await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
        const final=await clean();assert.deepEqual(final.opens,[{path:port,baudRate:115200},{path:port,baudRate:115200}])
        assert.deepEqual((await readdir(destinationRoot)).sort(),['race.bin','success.bin'])
        // Real Windows filesystem must release every handle after commit.
        for(const [n,expected] of [['race',Buffer.from('PRESERVE-RC22')],['success',contents]]){
            assert.ok((await readFile(paths[n])).equals(expected))
            const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$f=[IO.File]::Open($env:WD_RC22_EXCLUSIVE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);try{$f.Length}finally{$f.Dispose()}"],{env:{...process.env,WD_RC22_EXCLUSIVE:paths[n]},windowsHide:true,timeout:10000})
            assert.equal(Number(stdout.trim()),expected.length,'Windows exclusive file handle probe failed')
            await rm(paths[n])
        }
        await rmdir(destinationRoot);await fixture(cdp,'(f.dispose(),true)')
        evidence.peer=final;evidence.checks.cleanupNativeFilesAndDenyBoundary=true;evidence.pass=true
        if(evidenceDir)await writeFile(join(evidenceDir,'rc22-xmodem-receive-gui.json'),JSON.stringify(evidence,null,2))
        return evidence
    }catch(error){
        evidence.failure=String(error?.message??error).slice(0,400)
        try{evidence.peer=await stats(cdp)}catch{}
        if(evidenceDir){await shot(cdp,evidenceDir,'rc22-receive-failure.png').catch(()=>undefined);await writeFile(join(evidenceDir,'rc22-xmodem-receive-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)}
        // Keep the deny boundary in place until the exact-package outer runner
        // terminates its owned app; don't open physical serial on failure.
        throw error
    }
}
