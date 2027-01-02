import { verifyIntelligentCtrlCNative } from './intelligent-ctrlc-native-gui.mjs'
import { createNativeLogMenu, verifyNativeLogCycle, verifyNativeLogCancel } from './native-log-menu.mjs'
// CI-only actual packaged Angular renderer, replacing ONLY the native serial
// binding with a bounded in-memory peer. Never invoke on a user machine.
// Source-level independent Python peer remains a separate mandatory gate.
import assert from 'node:assert/strict'
import {contextualLogRequired,chooseEndpointPreset,assertLogExamples,profileStamp,rendererClock,restoreRendererClock} from './context-log-native.mjs'
import { createHash } from 'node:crypto'
import { readFile, writeFile, unlink, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { createNativeRawReveal } from './native-raw-reveal.mjs'
import { poll, delay, samePath } from './smoke-lib.mjs'

const key = '__winddeckXmodem1kFixture'
const path = 'COM293'
const profile = 'WD-RC6-SERIAL-ASK'
const label = 'select[aria-label="XMODEM block size"]'
const fileSelector = 'input[aria-label="XMODEM file"]'
const js = JSON.stringify
const payload = Buffer.from(Array.from({ length: 1025 }, (_, i) => (i * 73 + 19) & 255))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

// Serialized into the existing renderer. No production open/list call-through.
export function installXmodemPeer (key, path, expected) {
    const nativeRequire = window.nodeRequire || (typeof require === 'function' ? require : window.require)
    const module = nativeRequire('@serialport/bindings-cpp')
    const binding = module.autoDetect()
    if (window[key] || !binding || binding !== module.autoDetect()) throw Error('Unsafe synthetic boundary')
    const descriptors = Object.fromEntries(['list', 'open'].map(k => [k, Object.getOwnPropertyDescriptor(binding, k)]))
    const restore = () => {
        for (const k of ['list', 'open']) {
            if (descriptors[k]) Object.defineProperty(binding, k, descriptors[k])
            else delete binding[k]
        }
    }
    const assert = (condition, message) => { if (!condition) throw Error(message) }
    const state = {
        listCalls: 0, opens: [], active: null, transfers: [], faults: [], unexpectedTx: [], manualPhases: [], manual: null,
        snapshot () {
            return { listCalls: this.listCalls, opens: this.opens, active: !!this.active, transfers: this.transfers, faults: this.faults, unexpectedTx: this.unexpectedTx, manualPhases: this.manualPhases, manualActive: !!this.manual }
        },
        // Deny every ordinary byte unless a finite exact frame list was explicitly armed.
        beginManual (name, frames) {
            assert(this.active && !this.active.transfer && !this.manual, 'Synthetic manual phase not ready')
            assert(['complete', 'cancel', 'browse', 'disconnect', 'xmodem', 'home-end', 'intelligent-ctrlc'].includes(name), 'Unknown manual phase')
            assert(!this.manualPhases.some(x => x.name===name), 'Manual phase cannot be replayed')
            assert(Array.isArray(frames) && frames.length>=1 && frames.length<=3 && frames.every(f=>Array.isArray(f)&&f.length>=1&&f.length<=256&&f.every(b=>Number.isInteger(b)&&b>=0&&b<=255)), 'Invalid manual test frames')
            const m={ name, expected:frames.map(f=>[...f]), actual:[], times:[], complete:false }
            this.manual=m;this.manualPhases.push(m)
        },
        endManual () {
            const m=this.manual
            assert(m && m.actual.length===m.expected.length && m.actual.every((f,i)=>f.length===m.expected[i].length&&f.every((b,j)=>b===m.expected[i][j])), 'Missing/wrong manual frames')
            m.complete=true;this.manual=null
        },
        begin (mode) {
            assert(this.active && !this.active.transfer && !this.manual, 'Synthetic port not ready')
            assert(['crc', 'checksum', 'disconnect'].includes(mode), 'Unknown protocol mode')
            const t = { mode, frames: [], data: [], eot: 0, held: false, complete: false, released: false, unexpected: [] }
            this.active.transfer = t
            this.transfers.push(t)
            this.active.inject([mode === 'checksum' ? 0x15 : 0x43])
        },
        release () {
            const p = this.active, t = p?.transfer
            assert(t?.held && !t.released, 'No held data frame')
            t.released = true
            p.inject([6])
        },
        dispose () {
            assert(!this.active && !this.manual, 'Synthetic port or manual phase remains active')
            restore()
            delete window[key]
        },
    }
    const crc = bytes => {
        let value = 0
        for (const byte of bytes) {
            value ^= byte << 8
            for (let bit=0;bit<8;bit++) value = ((value << 1) ^ ((value & 32768) ? 4129 : 0)) & 65535
        }
        return value
    }
    const list = async () => { state.listCalls++; return [{ path, manufacturer: 'Synthetic WindDeck XMODEM peer' }] }
    const open = async options => {
        assert(options.path === path && !state.active, 'Unexpected path or overlapping synthetic open')
        assert(options.baudRate === 115200 && options.dataBits === 8 && options.stopBits === 1 && options.parity === 'none', 'Unexpected fixture line configuration')
        assert(!options.xon && !options.xoff && !options.xany, 'Unexpected software flow control')
        state.opens.push({ path: options.path, baudRate: options.baudRate })
        let pending = null
        let queue = []
        const disconnected = () => Object.assign(Error('Synthetic port closed'), { canceled:true })
        const pump = () => {
            if (!pending || !queue.length) return
            const { buffer, offset, length, resolve } = pending
            pending = null
            const chunk = queue.splice(0, length)
            buffer.set(chunk, offset)
            resolve({ bytesRead: chunk.length, buffer })
        }
        const p = {
            isOpen: true, transfer: null,
            inject (bytes) { assert(queue.length + bytes.length <= 4096, 'Synthetic RX queue overflow'); queue.push(...bytes); pump() },
            read (buffer, offset, length) {
                if (!this.isOpen) return Promise.reject(disconnected())
                assert(!pending, 'Overlapping synthetic read')
                return new Promise((resolve,reject) => { pending={buffer,offset,length,resolve,reject}; pump() })
            },
            async write (buffer) {
                assert(this.isOpen, 'Write after synthetic close')
                if (!buffer.length) return
                const t = this.transfer
                try {
                    if (!t && state.manual) {
                        const m=state.manual,want=m.expected[m.actual.length],bytes=Array.from(buffer)
                        assert(want && bytes.length===want.length && bytes.every((b,i)=>b===want[i]), 'Unexpected/duplicate manual bytes: '+m.name)
                        m.actual.push(bytes);m.times.push(performance.now());return
                    }
                    if(!t)state.unexpectedTx.push(Array.from(buffer).slice(0,256))
                    assert(t, 'Unexpected bytes before explicit receiver handshake')
                    if (buffer.length === 1 && buffer[0] === 4) {
                        assert(t.data.length >= expected.length && t.data.length < expected.length + 128 && t.data.slice(0,expected.length).every((v,i)=>v===expected[i]) && t.data.slice(expected.length).every(v=>v===26), 'Corrupt payload or padding at EOT')
                        t.eot++
                        t.complete=true
                        this.transfer=null
                        this.inject([6])
                        return
                    }
                    const size = buffer[0]===2 ? 1024 : buffer[0]===1 ? 128 : 0
                    const mode = t.mode==='checksum' ? 'checksum' : 'crc'
                    assert(size && buffer.length===size+3+(mode==='crc'?2:1), 'Unexpected frame size or control byte')
                    assert(mode!=='checksum' || size===128, 'STX during checksum mode')
                    assert(buffer[1]===((t.frames.length+1)&255) && buffer[2]===(255^buffer[1]), 'Bad sequence')
                    const bytes=Array.from(buffer.subarray(3,3+size))
                    const check=mode==='crc' ? crc(bytes) : bytes.reduce((n,v)=>(n+v)&255,0)
                    assert(check===(mode==='crc' ? (buffer[3+size]<<8)|buffer[4+size] : buffer[3+size]), 'Bad checksum/CRC')
                    t.frames.push(size);t.data.push(...bytes)
                    if (!t.released && t.frames.length===1) t.held=true
                    else { assert(t.released, 'Frame arrived before ACK'); this.inject([6]) }
                } catch (error) { state.faults.push(String(error)); throw error }
            },
            async drain () {},
            async flush () { queue=[] },
            async update () { throw Error('Unexpected synthetic baud mutation') },
            async close () {
                this.isOpen=false
                if (pending) { const {reject}=pending; pending=null; reject(disconnected()) }
                if (this.transfer) { this.transfer.closed=true; this.transfer=null }
                queue=[];state.active=null
            },
        }
        state.active=p
        return p
    }
    try {
        for (const [k,v] of Object.entries({list,open})) Object.defineProperty(binding,k,{configurable:true,writable:true,enumerable:true,value:v})
        if (module.autoDetect().open !== open || module.autoDetect().list !== list) throw Error('Cannot verify synthetic native boundary')
        Object.defineProperty(window,key,{configurable:true,value:state})
    } catch(error) { restore(); throw error }
    return true
}
const fixture = (cdp, expr) => cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing XMODEM fixture');return ${expr}})()`)
const stats = cdp => fixture(cdp,'f.snapshot()')
const visible = (sel, txt) => `[...document.querySelectorAll(${js(sel)})].find(e=>e.getClientRects().length&&e.textContent.trim()===${js(txt)})`
async function wait (name, fn, ms=15000) {
    try { return await poll(fn,ms) } catch { throw Error('XMODEM GUI: timed out waiting for '+name) }
}
// Pre-click geometry may move on hover or in a layout transition. Re-sample
// the exact unique visible target and actual hit without sending any click
// until the same DOM node has settled; never retry a dispatched click.
const clickTraceByCdp=new WeakMap()
async function click(cdp,selector,text){
    const trace=clickTraceByCdp.get(cdp);assert.ok(trace,'Missing isolated legacy click trace')
    const label=text??selector
    const filter=text===undefined?'true':"e.textContent.trim()==="+js(text)
    const resolve="[...document.querySelectorAll("+js(selector)+")].filter(e=>e.isConnected&&!e.disabled&&e.getAttribute('aria-disabled')!=='true'&&e.getClientRects().length&&("+filter+"))"
    const locate=(mode,point)=>cdp.eval("(()=>{const a="+resolve+";if(a.length!==1)return {state:'not-unique',count:a.length};const e=a[0];"
        +(mode==='start'?"e.scrollIntoView({block:'center'});window.__wdLegacySerialCandidate=e;":"if(window.__wdLegacySerialCandidate!==e)return {state:'changed-node'};")
        +"const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};"
        +(mode==='arm'?"const q="+js(point)+";if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1)return {state:'moved',x,y};const hit=document.elementFromPoint(q.x,q.y);if(!hit||!e.contains(hit))return {state:'old-point-not-hit',x,y};window.__wdLegacySerialClick=null;e.addEventListener('click',ev=>{window.__wdLegacySerialClick={trusted:ev.isTrusted,within:e.contains(ev.target)}},{capture:true,once:true});":"")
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
    assert.ok(point,'Legacy serial GUI: exact pointer target did not settle before click '+label)
    // One trusted physical-like press/release only. No retry past this point.
    row.dispatched=true;row.point=point
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
    const proof=await wait('actual trusted click '+label,()=>cdp.eval('window.__wdLegacySerialClick'))
    row.proof=proof
    assert.deepEqual(proof,{trusted:true,within:true})
}
const controls = cdp => cdp.eval(`(()=>{const s=document.querySelector(${js(label)}),f=document.querySelector(${js(fileSelector)}),panel=s?.closest('.serial-payload-panel');if(!s||!f||!panel)return null;const b=t=>[...panel.querySelectorAll('button')].find(e=>e.textContent.trim()===t);return {index:s.selectedIndex,options:[...s.options].map(o=>o.textContent.trim()),disabled:s.disabled,fileDisabled:f.disabled,startDisabled:b('Start')?.disabled,cancelDisabled:b('Cancel')?.disabled,status:panel.querySelector('[role="status"]')?.textContent.trim()}})()`)
async function choose1k(cdp) {
    // Dispatch the actual select control's ordinary change event (not internal Angular methods).
    assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(label)});if(!e||e.disabled||e.options.length!==2)return false;e.selectedIndex=1;e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`))
    await wait('1K selected',async()=> (await controls(cdp))?.index===1)
}
async function selectFile(cdp, file) {
    const {root}=await cdp.call('DOM.getDocument',{depth:0})
    const {nodeId}=await cdp.call('DOM.querySelector',{nodeId:root.nodeId,selector:fileSelector})
    assert.ok(nodeId)
    await cdp.call('DOM.setFileInputFiles',{nodeId,files:[file]})
    await wait('file selected / Start enabled',async()=> (await controls(cdp))?.startDisabled===false)
}
async function shot(cdp, dir, name) {
    if(!dir)return
    const {data}=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})
    const bytes=Buffer.from(data,'base64')
    assert.ok(bytes.length>1000 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    await writeFile(join(dir,name),bytes)
}
const toolbar='serial-tab terminal-toolbar button'
const panel='serial-tab .serial-payload-panel button'
const senderPanel='serial-tab .serial-payload-panel:has(input[aria-label="Send text line by line"])'
const pacedCheck='input[aria-label="Send text line by line"]'
const pacedInterval='input[aria-label="Line send interval in milliseconds"]'
const pacedCancel='button[aria-label="Cancel paced serial send"]'
const xmodemPanelButtons='serial-tab .serial-payload-panel:has(select[aria-label="XMODEM block size"]) button'
async function verifyPacedGui(cdp,file,evidenceDir) {
    const senderStatus=()=>cdp.eval(`document.querySelector(${js(senderPanel+' [role="status"]')})?.textContent??''`)
    const senderButton=senderPanel+' button'
    const enabled=()=>cdp.eval(`!!document.querySelector(${js(pacedCheck)})?.checked`)
    const manual=async (name, frames)=>fixture(cdp,`(f.beginManual(${js(name)},${js(frames.map(x=>[...Buffer.from(x)]))}),true)`)
    const phase=async name=>(await stats(cdp)).manualPhases.find(x=>x.name===name)
    const count=async (name,n)=>wait('manual peer exact frame count '+name+'/'+n,async()=> (await phase(name))?.actual.length===n)
    const exact=async name=>{
        await fixture(cdp,'(f.endManual(),true)');const m=await phase(name)
        assert.equal(m.complete,true);assert.deepEqual(m.actual,m.expected);assert.deepEqual((await stats(cdp)).faults,[])
        return {frames:m.actual.map(f=>Buffer.from(f).toString('hex')),timesMs:m.times,complete:m.complete}
    }
    const inputValue=async (selector,text)=>{
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});if(!e||e.disabled)return false;e.focus();e.select();return true})()`))
        await cdp.call('Input.insertText',{text})
    }
    const numberValue=async value=>{
        // Real number input and ordinary Angular input/change events; never call component internals.
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(pacedInterval)});if(!e||e.disabled)return false;e.value=${js(String(value))};e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value===${js(String(value))}})()`))
    }
    const planText='WD_LINE_1_测试\nWD_LINE_2\nWD_LINE_3'
    const expected=['WD_LINE_1_测试\r\n','WD_LINE_2\r\n','WD_LINE_3\r\n']
    const selectCRLF=async()=>{
        const c=senderPanel+' select[aria-label="Line ending"]'
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(c)});if(!e||e.disabled)return false;e.value='crlf';e.dispatchEvent(new Event('change',{bubbles:true}));return e.value==='crlf'})()`))
    }
    const start=async (name,frames,interval)=>{
        await numberValue(interval);await manual(name,frames)
        if(name==='xmodem'){
            // The real chooser and dual workbench layout settle asynchronously.
            // One trusted click at a stable hit-tested Send lines center; never
            // reissue a potentially transmitted command when the peer is late.
            const expr=visible(senderButton,'Send lines')
            const get=()=>cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled||!e.getClientRects().length)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return h&&(e===h||e.contains(h))?{x,y,label:e.textContent.trim()}:null})()`)
            const p=await wait('stable paced Send lines after XMODEM file chooser',async()=>{const a=await get();if(!a)return false;await delay(300);const b=await get();return b&&b.label===a.label&&Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1?b:false})
            await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mouseMoved',button:'none'});await delay(200)
            const q=await get();assert.ok(q&&q.label===p.label&&Math.abs(q.x-p.x)<1&&Math.abs(q.y-p.y)<1)
            await cdp.eval('(()=>{window.__wdPacedXmodemClick=null;document.addEventListener("click",e=>{window.__wdPacedXmodemClick={trusted:e.isTrusted,label:e.target.closest("button")?.textContent.trim()}},{capture:true,once:true});return true})()')
            await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mousePressed',button:'left',buttons:1,clickCount:1})
            await cdp.call('Input.dispatchMouseEvent',{x:p.x,y:p.y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
            assert.deepEqual(await cdp.eval('window.__wdPacedXmodemClick'),{trusted:true,label:'Send lines'})
        }else await click(cdp,senderButton,'Send lines')
        await count(name,1)
    }
    const waitStopped=async()=>wait('paced controls idle',()=>cdp.eval(`document.querySelector(${js(pacedCancel)})?.disabled===true`))
    const checkPause=async (name,ms)=>{await delay(ms);assert.equal((await phase(name)).actual.length,1);return exact(name)}
    const out={physicalCOM:false,syntheticNativeBoundary:true}
    await click(cdp,toolbar,'Send bytes')
    await wait('paced checkbox present',()=>cdp.eval(`!!document.querySelector(${js(pacedCheck)})`))
    assert.equal(await enabled(),false,'Paced mode was not default off');out.defaultOff=true
    await click(cdp,pacedCheck);await wait('paced option explicitly enabled',enabled)
    await inputValue(senderPanel+' textarea',planText);await selectCRLF()
    await start('complete',expected,100);await count('complete',3);await waitStopped();await delay(250)
    const completed=await exact('complete');const intervals=completed.timesMs.slice(1).map((v,i)=>v-completed.timesMs[i]);assert.ok(intervals.every(v=>v>=90&&v<=2500),`Synthetic native pacing intervals invalid ${intervals}`)
    assert.match(await senderStatus(),/Queued 3 lines/);const queuedBytes=expected.reduce((n,x)=>n+Buffer.byteLength(x),0);await wait('paced status exact queued TX total',()=>cdp.eval(`document.querySelector('.serial-traffic-status')?.textContent.includes(${js('TX queued '+queuedBytes+' B')})`));out.complete={...completed,intervalsMs:intervals,queuedBytes};await shot(cdp,evidenceDir,'rc11-paced-complete.png')
    await start('cancel',[expected[0]],2000);await click(cdp,pacedCancel);await waitStopped();assert.match(await senderStatus(),/Cancelled: 1\/3/)
    out.cancel=await checkPause('cancel',2150);await shot(cdp,evidenceDir,'rc11-paced-cancel.png')
    // Lock via actual command palette. Long interval separates the UI action from next native write.
    await start('browse',[expected[0]],10000)
    await click(cdp,'.workspace-menubar button.workspace-menu-button','Tools');await click(cdp,'.workspace-menubar .dropdown-menu.show button','Commands')
    await wait('actual serial command palette',()=>cdp.eval(`!!document.querySelector('selector-modal input.form-control')`))
    await cdp.eval(`(()=>{const e=document.querySelector('selector-modal input.form-control');e.focus();return document.activeElement===e})()`);await cdp.call('Input.insertText',{text:'Browse logs with manual input locked'})
    await click(cdp,'selector-modal a.list-group-item .title','Browse logs with manual input locked')
    await wait('actual serial browse lock',()=>cdp.eval(`!!document.querySelector('serial-tab .log-browse-resume')`));await waitStopped()
    assert.ok(await cdp.eval(`(()=>{const p=document.querySelector(${js(senderPanel)});return [...p.querySelectorAll('button')].find(b=>b.textContent.trim()==='Send lines')?.disabled})()`))
    await click(cdp,'serial-tab .log-browse-resume');await wait('actual browse unlocked',()=>cdp.eval(`!document.querySelector('serial-tab .log-browse-resume')`))
    out.browse=await checkPause('browse',10200)
    await start('disconnect',[expected[0]],3000);await click(cdp,toolbar,'Disconnect');await wait('paced disconnect closes synthetic native boundary',async()=>!(await stats(cdp)).active);await waitStopped()
    await click(cdp,toolbar,'Connect');await wait('paced disconnect/reconnect opened same synthetic peer',async()=> (await stats(cdp)).opens.length===2&& (await stats(cdp)).active)
    out.disconnect=await checkPause('disconnect',3200)
    // Opening XMODEM file picker must not transmit; actual Start takes ownership and stops pacing.
    await click(cdp,toolbar,'File transfer');await selectFile(cdp,file)
    await start('xmodem',[expected[0]],4000);await click(cdp,xmodemPanelButtons,'Start')
    await wait('XMODEM owns session and waits for receiver',async()=>/Waiting for receiver/.test((await controls(cdp))?.status??''));await waitStopped()
    await click(cdp,xmodemPanelButtons,'Cancel');await wait('XMODEM cancellation clears busy controls',async()=> (await controls(cdp))?.cancelDisabled===true)
    out.xmodem=await checkPause('xmodem',4200)
    // Restore the exact pre-existing old XMODEM default-file gate, not a weaker assertion.
    const {root}=await cdp.call('DOM.getDocument',{depth:0})
    const {nodeId}=await cdp.call('DOM.querySelector',{nodeId:root.nodeId,selector:fileSelector})
    assert.ok(nodeId);await cdp.call('DOM.setFileInputFiles',{nodeId,files:[]})
    // Empty CDP file lists may retain the native chooser value and fail to emit change.
    // The HTML file input permits explicit empty assignment; fire the ordinary
    // DOM input/change events so Angular receives the same cleared FileList.
    assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(fileSelector)});if(!e||e.disabled)return false;e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value===''&&e.files.length===0})()`))
    await wait('XMODEM selected-file state cleared',async()=> (await controls(cdp))?.startDisabled===true)
    await click(cdp,toolbar,'File transfer');await click(cdp,toolbar,'Send bytes')
    assert.deepEqual((await stats(cdp)).faults,[]);assert.equal((await stats(cdp)).transfers.length,0)
    out.pass=true;return out
}

// RC14: ordinary Send bytes editor navigation must be local native editing,
// never terminal input. Keep the existing synthetic COM deny-by-default;
// do not arm a manual phase or XMODEM receiver in this test.
async function verifyDraftTextareaSafety(cdp,evidenceDir) {
    const mode='serial-tab select[aria-label="Payload format"]'
    const draftFormat={
        text:{selector:'serial-tab textarea[placeholder="Text payload"]',full:'WD_DRAFT abc',prefix:'WD_DRAFT '},
        hex:{selector:'serial-tab textarea[placeholder="00 FF 41"]',full:'00 FF 41',prefix:'00 FF '},
    }
    const prior=await stats(cdp)
    assert.ok(prior.active&&!prior.manualActive)
    assert.deepEqual(prior.unexpectedTx,[])
    const run=promisify(execFile)
    // Only this disposable synthetic Windows CI job owns the generated
    // clipboard sentinel, not a user's clipboard. Clear it on exit.
    const clipboard=async (action,text='')=>{
        const b64=Buffer.from(text).toString('base64')
        const statements={
            set:`$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64}'));[Windows.Forms.Clipboard]::SetText($s)`,
            get:'$s=[Windows.Forms.Clipboard]::GetText();[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($s))',
            clear:'[Windows.Forms.Clipboard]::Clear()',
        }
        const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;"+statements[action]],{windowsHide:true,timeout:10000})
        return action==='get'?Buffer.from(stdout.trim(),'base64').toString('utf8'):null
    }
    const read=sel=>cdp.eval(`(()=>{const e=document.querySelector(${js(sel)});return e?{focused:document.activeElement===e,value:e.value,start:e.selectionStart,end:e.selectionEnd,disabled:e.disabled,readOnly:e.readOnly}:null})()`)
    const focused=async sel=>assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(sel)});if(!e||e.disabled||!e.getClientRects().length)return false;e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(h===e||e.contains(h)))return false;e.focus();return document.activeElement===e})()`))
    const key=async (sel,k,code,vk,ctrl=false)=>{
        assert.ok((await read(sel))?.focused,'ordinary editor lost focus before key '+k)
        if(ctrl){await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,nativeVirtualKeyCode:17,modifiers:2});await delay(70)}
        const fields={key:k,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers:ctrl?2:0}
        await cdp.call('Input.dispatchKeyEvent',{...fields,type:'rawKeyDown'});await delay(80)
        await cdp.call('Input.dispatchKeyEvent',{...fields,type:'keyUp'})
        if(ctrl)await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,nativeVirtualKeyCode:17,modifiers:0})
        await delay(100)
    }
    const zero=async phase=>{
        await delay(250)
        const curr=await stats(cdp)
        assert.equal(curr.active,true,'ordinary draft disconnected peer in '+phase+': '+JSON.stringify(curr.unexpectedTx))
        assert.deepEqual(curr.unexpectedTx,[],phase+' unexpected wire bytes')
        assert.deepEqual(curr.faults,prior.faults,phase+' synthetic peer faults')
        assert.deepEqual(curr.opens,prior.opens);assert.deepEqual(curr.transfers,prior.transfers);assert.deepEqual(curr.manualPhases,prior.manualPhases);assert.equal(curr.manualActive,false)
        assert.ok((await cdp.eval(`document.querySelector('.serial-traffic-status')?.textContent`)).includes('TX queued 0 B'))
    }
    const choose=async (wanted,edge,vk)=>{
        await focused(mode);await key(mode,edge,edge,vk)
        await wait('native payload format '+wanted,()=>cdp.eval(`document.querySelector(${js(mode)})?.value===${js(wanted)}`))
        await zero('format '+wanted)
    }
    const result={pass:false,physicalCOM:false,syntheticNativeBoundary:true,zeroTX:false,drafts:[]}
    try {
        await click(cdp,toolbar,'Send bytes')
        await wait('native payload format selector visible',()=>cdp.eval(`!!document.querySelector(${js(mode)})`))
        for(const [kind,edge,vk] of [['text','Home',36],['hex','End',35]]){
            await choose(kind,edge,vk)
            const {selector,full,prefix}=draftFormat[kind]
            await wait('visible exact '+kind+' ordinary textarea',()=>cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});return !!e&&!e.disabled&&!e.readOnly&&!e.classList.contains('xterm-helper-textarea')&&!!e.getClientRects().length})()`))
            await focused(selector)
            await cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});e.select();return document.activeElement===e})()`)
            await cdp.call('Input.insertText',{text:full})
            await wait('actual native '+kind+' draft insertion',async()=> (await read(selector))?.value===full)
            await zero(kind+' insertion')
            await cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});window.__wdDraftKeyWitness=[];for(const type of ['keydown','keyup','copy','input'])e.addEventListener(type,event=>{const row={type,key:event.key,ctrl:event.ctrlKey===true,trusted:event.isTrusted,within:event.target===e,inputType:event.inputType};setTimeout(()=>{row.prevented=event.defaultPrevented;window.__wdDraftKeyWitness.push(row)},0)});return true})()`)
            await key(selector,'Home','Home',36)
            await wait(kind+' native Home caret start',async()=>{const a=await read(selector);return a?.focused&&a.value===full&&a.start===0&&a.end===0})
            await zero(kind+' Home')
            await key(selector,'End','End',35)
            await wait(kind+' native End caret end',async()=>{const a=await read(selector);return a?.focused&&a.value===full&&a.start===full.length&&a.end===full.length})
            await zero(kind+' End')
            await key(selector,'a','KeyA',65,true)
            await wait(kind+' native Select All',async()=>{const a=await read(selector);return a?.focused&&a.value===full&&a.start===0&&a.end===full.length})
            const sentinel='WD_DRAFT_COPY_SENTINEL_'+kind
            await clipboard('set',sentinel);assert.equal(await clipboard('get'),sentinel)
            await key(selector,'c','KeyC',67,true)
            await wait(kind+' native clipboard Ctrl+C exact',async()=> (await clipboard('get'))===full)
            await zero(kind+' Ctrl+C')
            await key(selector,'End','End',35)
            await wait(kind+' native End after copy',async()=>{const a=await read(selector);return a?.focused&&a.start===full.length&&a.end===full.length})
            await key(selector,'Backspace','Backspace',8,true)
            await wait(kind+' native Ctrl+Backspace deletes previous word',async()=>{const a=await read(selector);return a?.focused&&a.value===prefix&&a.start===prefix.length&&a.end===prefix.length})
            await zero(kind+' Ctrl+Backspace')
            const witnesses=await cdp.eval('window.__wdDraftKeyWitness')
            const down=witnesses.filter(x=>x.type==='keydown'&&x.key!=='Control')
            assert.deepEqual(down.map(x=>[x.key,x.ctrl]),[['Home',false],['End',false],['a',true],['c',true],['End',false],['Backspace',true]])
            assert.ok(down.every(x=>x.trusted&&x.within&&x.prevented===false),kind+' ordinary keyboard was consumed')
            assert.ok(witnesses.some(x=>x.type==='copy'&&x.trusted&&x.within&&x.prevented===false))
            assert.ok(witnesses.some(x=>x.type==='input'&&x.trusted&&x.within),kind+' missing trusted native word deletion input')
            result.drafts.push({kind,homeCaret:0,endCaret:full.length,copyExact:true,wordDeleted:true,after:prefix,zeroTX:true,witnesses})
            await shot(cdp,evidenceDir,'rc14-draft-'+kind+'-editing.png')
            // Remove generated draft through native keyboard, restoring the
            // exact preceding empty Send and layout smoke initial state.
            await key(selector,'a','KeyA',65,true);await key(selector,'Backspace','Backspace',8)
            await wait(kind+' draft cleared through native editing',async()=> (await read(selector))?.value==='')
            await zero(kind+' clear')
        }
        await choose('text','Home',36)
        await wait('text payload was restored empty',async()=> (await read(draftFormat.text.selector))?.value==='')
        await click(cdp,toolbar,'Send bytes')
        await wait('draft panel closed',()=>cdp.eval(`!document.querySelector(${js(mode)})`))
        await zero('closed editor')
        result.zeroTX=true;result.pass=true;return result
    } catch(error) {
        result.failure=String(error?.message??error).slice(0,500)
        try { result.peer=await stats(cdp);result.witnesses=await cdp.eval('window.__wdDraftKeyWitness??[]');result.text=await read(draftFormat.text.selector);result.hex=await read(draftFormat.hex.selector) } catch {}
        await shot(cdp,evidenceDir,'rc14-draft-edit-failure.png').catch(()=>undefined)
        throw error
    } finally {
        await clipboard('clear').catch(()=>undefined)
        if(evidenceDir)await writeFile(join(evidenceDir,'rc14-draft-edit-gui.json'),JSON.stringify(result,null,2)).catch(()=>undefined)
    }
}

// Additional RC12 package-only layout gate. Keep the native peer deny-by-default;
// no manual phase is armed and no protocol handshake is injected during this gate.
async function verifyNarrowSerialGui(cdp,{configFile,file,evidenceDir}) {
    const original=await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();return {bounds:w.getBounds(),maximized:w.isMaximized()}})()`)
    const prior=await stats(cdp), evidence={pass:false,physicalCOM:false,syntheticNativeBoundary:true,sizes:[]}
    const serialPane='serial-recording-panel', workbench='serial-tab .serial-workbench-panel'
    const geometry=()=>cdp.eval(`(()=>{
        const h=document.querySelector('serial-tab'), b=h?.closest('tab-body'), p=h?.querySelector('.serial-workbench-panel'), t=h?.querySelector('terminal-toolbar'), c=h?.querySelector(':scope > .content'), tree=document.querySelector('profile-tree')
        if(!h||!b||!p||!t||!c)return null
        const rect=e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}}
        const shape=e=>({client:e.clientWidth,scroll:e.scrollWidth,left:e.scrollLeft,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,top:e.scrollTop,rect:rect(e)})
        const buttons=[...t.querySelectorAll('button')].filter(e=>e.getClientRects().length).map(e=>{const r=rect(e),ar=t.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return {name:e.textContent.trim(),contained:r.left>=ar.left-1&&r.right<=ar.right+1&&r.top>=ar.top-1&&r.bottom<=ar.bottom+1,reachable:e.disabled||!!h&&(h===e||e.contains(h))}})
        const fields=[...p.querySelectorAll('button,input,select,textarea')].filter(e=>e.getClientRects().length).map(e=>({name:e.getAttribute('aria-label')||e.textContent.trim()||e.placeholder,...rect(e)}))
        const br=rect(b),name=e=>e.tagName.toLowerCase()+[...e.classList].map(x=>'.'+x).join('').slice(0,180), describe=e=>{const cs=getComputedStyle(e),r=rect(e);return {name:name(e),...r,scrollWidth:e.scrollWidth,clientWidth:e.clientWidth,overflowX:cs.overflowX,overflowY:cs.overflowY,position:cs.position,transform:cs.transform,visibility:cs.visibility,opacity:cs.opacity,boxShadow:cs.boxShadow,parents:(()=>{const a=[];for(let n=e.parentElement;n&&n!==b;n=n.parentElement){const cs=getComputedStyle(n);a.push({name:name(n),overflowX:cs.overflowX,position:cs.position,...rect(n)})}return a})()}}
        const overflow=[...b.querySelectorAll('*')].filter(e=>{const r=rect(e);return r.width>0&&(r.right>br.right+1||r.left<br.left-1||e.scrollWidth>e.clientWidth+1)}).map(describe).slice(0,80)
        const children=[...b.children].map(describe)
        const originalLeft=b.scrollLeft, intended=b.scrollWidth-b.clientWidth;b.scrollLeft=intended;const probeLeft=b.scrollLeft, afterProbeHost=rect(h),afterProbeFields=[...p.querySelectorAll('button,input,select,textarea')].filter(e=>e.getClientRects().length).map(rect);b.scrollLeft=originalLeft
        return {innerWidth,innerHeight,sidebarWidth:tree?rect(tree).width:0,sidebarPresent:!!tree,pinned:h.classList.contains('toolbar-pinned'),revealed:h.classList.contains('toolbar-revealed'),toolbarPosition:getComputedStyle(t).position,terminalTop:rect(c).top,body:shape(b),host:shape(h),panel:shape(p),toolbar:shape(t),buttons,fields,overflow,children,scrollProbe:{originalLeft,intended,probeLeft,afterProbeHost,afterProbeFields,restored:b.scrollLeft}}
    })()`)
    const assertHorizontal=(g,label)=>{
        assert.ok(g,`${label}: missing actual serial layout geometry`)
        // Production canShowWindowsProfileTree hides the tree below 840px
        // (640px work area + 200px tree). Preserve the 840px boundary test.
        if(g.innerWidth>=840){assert.ok(g.sidebarPresent&&g.sidebarWidth>=199,`${label}: no visible sidebar fixture`);assert.ok(g.body.rect.left>=g.sidebarWidth-1,`${label}: serial pane overlaps sidebar`)}
        else{assert.equal(g.sidebarPresent,false,`${label}: narrow responsive sidebar should be absent`);assert.equal(g.sidebarWidth,0);assert.ok(Math.abs(g.body.rect.left)<=1&&Math.abs(g.body.client-g.innerWidth)<=1,`${label}: compact serial pane must use entire width`)}
        for(const k of ['body','host','panel','toolbar']){assert.ok(g[k].client>0,`${label}: missing width ${k}`);assert.ok(g[k].scroll<=g[k].client+1,`${label}: ${k} horizontal overflow ${g[k].scroll}/${g[k].client}`);assert.equal(g[k].left,0,`${label}: ${k} unexpectedly scrolled horizontally`)}
        assert.ok(g.fields.every(r=>r.left>=g.body.rect.left-1&&r.right<=g.body.rect.right+1),`${label}: panel field clipped horizontally`)
        assert.ok(g.buttons.every(r=>r.contained&&r.reachable),`${label}: toolbar clipped ${JSON.stringify(g.buttons.filter(x=>!x.contained||!x.reachable))}`)
        for(const required of ['Send bytes','File transfer','RX hex'])assert.ok(g.buttons.some(r=>r.name===required&&r.reachable),`${label}: missing ${required}`)
        assert.ok(g.buttons.some(r=>r.name.startsWith('Logs (')&&r.reachable),`${label}: Logs unavailable`)
    }
    const assertFieldsReachable=async()=>{
        // The pane may scroll vertically at short heights. Each actual control
        // must come into view with no horizontal scroll of the terminal/host/panel.
        const results=await cdp.eval(`(()=>{const p=document.querySelector(${js(workbench)}),h=p.parentElement,b=h.closest('tab-body');return [...p.querySelectorAll('button,input,select,textarea')].filter(e=>e.getClientRects().length).map(e=>{
            e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2),label=e.getAttribute('aria-label')||e.textContent.trim()||e.placeholder;
            return {label,disabled:e.disabled,reachable:e.disabled||!!hit&&(hit===e||e.contains(hit)),bodyLeft:b.scrollLeft,hostLeft:h.scrollLeft,panelLeft:p.scrollLeft}
        })})()`)
        assert.ok(results.length>=8&&results.every(v=>v.reachable&&!v.bodyLeft&&!v.hostLeft&&!v.panelLeft),`Panel controls not reachable ${JSON.stringify(results)}`)
        return results
    }
    const point=async expression=>wait('actual hover/control target',()=>cdp.eval(`(()=>{const e=${expression};if(!e||!e.getClientRects().length)return false;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return h&&(h===e||e.contains(h))?{x,y}:false})()`))
    const move=async expression=>cdp.call('Input.dispatchMouseEvent',{...await point(expression),type:'mouseMoved',button:'none'})
    const pinState=()=>cdp.eval(`(()=>{const h=document.querySelector('serial-tab'),t=h.querySelector('terminal-toolbar'),cs=getComputedStyle(t),r=t.getBoundingClientRect(),hr=h.getBoundingClientRect();const ty=cs.transform==='none'?0:new DOMMatrixReadOnly(cs.transform).m42;return {pinned:h.classList.contains('toolbar-pinned'),revealed:h.classList.contains('toolbar-revealed'),opacity:Number(cs.opacity),ty,toolbarTop:r.top,toolbarBottom:r.bottom,hostTop:hr.top,hostBottom:hr.bottom}})()`)
    // Opacity changes before the 250ms translate animation has completed.
    // Only wait for the real position, not hit-testing: strict reachability
    // still has to pass independently and can fail a genuinely obscured button.
    const revealedReady=s=>s.revealed&&s.opacity===1&&Math.abs(s.ty)<.5&&Math.abs(s.toolbarTop-s.hostTop)<=1&&s.toolbarBottom<=s.hostBottom+1
    const hiddenReady=s=>!s.revealed&&s.opacity===0&&Math.abs(s.ty+100)<.5&&s.toolbarBottom<=s.hostTop+1
    const pinInitially=(await pinState()).pinned
    const size=async(width,height)=>{
        await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setContentSize(${width},${height});return true})()`)
        await wait('actual serial window '+width+'x'+height,()=>cdp.eval(`Math.abs(innerWidth-${width})<=2&&Math.abs(innerHeight-${height})<=2&&(${width}!==840||innerWidth>=840)`))
        await wait('actual responsive tree mounted for window width',()=>cdp.eval(`(()=>{const t=document.querySelector('profile-tree');return innerWidth>=840?!!t&&t.getBoundingClientRect().width>=199:!t})()`))
        // Observe actual xterm canvas/viewport and pane dimensions; require
        // stable geometry across at least three separate renderer probes.
        let last='', stable=0; await wait('xterm canvas/viewport stable after resize',async()=>{
            const state=await cdp.eval(`(()=>{const h=document.querySelector('serial-tab'),b=h?.closest('tab-body'),p=h?.querySelector('.serial-workbench-panel'),c=h?.querySelector('.content'),x=h?.querySelector('.xterm'),v=x?.querySelector('.xterm-viewport');if(!h||!b||!p||!c||!x)return null;return [b,h,p,c,x,v,...x.querySelectorAll('canvas')].filter(Boolean).map(e=>{const r=e.getBoundingClientRect();return [r.width,r.height,r.left,r.top,e.clientWidth,e.scrollWidth,e.clientHeight,e.scrollHeight,e.width,e.height]})})()`)
            if(!state){stable=0;return false}const sig=JSON.stringify(state);stable=sig===last?stable+1:0;last=sig;await delay(120);return stable>=2
        })
    }
    const clearFile=async()=>{
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(fileSelector)});if(!e||e.disabled)return false;e.value='';e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return e.value===''&&e.files.length===0})()`))
        await wait('default XMODEM file state restored',async()=> (await controls(cdp))?.startDisabled===true)
    }
    try{
        if(!pinInitially){await move(`document.querySelector('serial-tab .toolbar-pin-button')`);await wait('toolbar revealed to pin',async()=>{const s=await pinState();return revealedReady(s)});await click(cdp,toolbar,'Pin');await wait('toolbar pinned',async()=>{const s=await pinState();return s.pinned&&Math.abs(s.ty)<.5&&Math.abs(s.toolbarTop-s.hostTop)<=1})}
        await click(cdp,toolbar,'Send bytes');await click(cdp,toolbar,'File transfer');await selectFile(cdp,file)
        evidence.preflight=[]
        for(const [width,height] of [[1280,762],[1024,762],[840,762],[800,762],[800,600]]){
            await size(width,height);const g=await geometry(),xterm=await cdp.eval(`(()=>{const h=document.querySelector('serial-tab');return [...h.querySelectorAll('.xterm,.xterm-screen,.xterm-viewport,canvas')].map(e=>{const r=e.getBoundingClientRect(),cs=getComputedStyle(e);return{tag:e.tagName,cls:e.className,rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height},attrWidth:e.width,attrHeight:e.height,clientWidth:e.clientWidth,scrollWidth:e.scrollWidth,overflowX:cs.overflowX,position:cs.position}})})()`)
            evidence.preflight.push({width,height,geometry:g,xterm});await shot(cdp,evidenceDir,`rc12-preflight-${width}x${height}.png`)
        }
        for(const [width,height] of [[1280,762],[1024,762],[840,762],[800,762]]){
            await size(width,height)
            const before=await geometry();assertHorizontal(before,`${width} pinned`);assert.equal(before.toolbarPosition,'static');assert.ok(before.toolbar.rect.bottom<=before.terminalTop+1,`${width}: pinned toolbar overlaps terminal`)
            const fieldHits=await assertFieldsReachable();const after=await geometry();assertHorizontal(after,`${width} after scrollIntoView`)
            await move(visible(toolbar,'Unpin'));await click(cdp,toolbar,'Unpin');await wait('actual serial unpinned/revealed',async()=>{const s=await pinState();return !s.pinned&&revealedReady(s)})
            const revealed=await geometry();assertHorizontal(revealed,`${width} hover overlay`);assert.equal(revealed.toolbarPosition,'absolute')
            // Moving off the overlay must restore hidden state and not resize the terminal.
            await cdp.call('Input.dispatchMouseEvent',{x:12,y:12,type:'mouseMoved',button:'none'});await wait('actual serial hover hidden',async()=>{const s=await pinState();return hiddenReady(s)})
            await move(`document.querySelector('serial-tab .toolbar-pin-button')`);await wait('actual serial hover revealed',async()=>{const s=await pinState();return revealedReady(s)})
            const hover=await geometry();assertHorizontal(hover,`${width} reveal after mouse hover`)
            await click(cdp,toolbar,'Pin');await wait('actual serial pinned again',async()=>{const s=await pinState();return s.pinned&&Math.abs(s.ty)<.5&&Math.abs(s.toolbarTop-s.hostTop)<=1})
            // Real toolbar toggles must remain reachable; no actual transport input.
            await click(cdp,toolbar,'RX hex');await wait('actual RX hex panel shown',()=>cdp.eval(`!!document.querySelector('serial-tab .serial-rx-hex-panel')`));await click(cdp,toolbar,'RX hex');await wait('actual RX hex panel hidden',()=>cdp.eval(`!document.querySelector('serial-tab .serial-rx-hex-panel')`))
            await click(cdp,toolbar,'Logs (closed)');await wait('actual Logs panel shown',()=>cdp.eval(`!!document.querySelector('serial-recording-panel')`));assert.ok(await cdp.eval(`(()=>{const e=${visible(serialPane+' button','Start recording')};if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});return true})()`));await point(visible(serialPane+' button','Start recording'));await click(cdp,toolbar,'Logs (closed)');await wait('actual Logs panel hidden',()=>cdp.eval(`!document.querySelector('serial-recording-panel')`))
            await click(cdp,toolbar,'Send bytes');await wait('actual Sender closed',()=>cdp.eval(`!document.querySelector(${js(senderPanel)})`));await click(cdp,toolbar,'Send bytes');await wait('actual Sender opened',()=>cdp.eval(`!!document.querySelector(${js(senderPanel)})`))
            await click(cdp,toolbar,'File transfer');await wait('actual XMODEM closed',()=>cdp.eval(`!document.querySelector(${js(fileSelector)})`));await click(cdp,toolbar,'File transfer');await wait('actual XMODEM opened',()=>cdp.eval(`!!document.querySelector(${js(fileSelector)})`));await selectFile(cdp,file)
            const final=await geometry();assertHorizontal(final,`${width} after all toolbar actions`)
            evidence.sizes.push({width,height,before,after,revealed,hover,final,fieldHits});await shot(cdp,evidenceDir,`rc12-serial-narrow-${width}.png`)
        }
        // At narrow 800px, exercise real empty-send error and XMODEM pre-handshake
        // cancellation. No manual phase/handshake is armed, so any wire TX fails.
        // The old generic click resolved a valid rectangle but recorded no
        // trusted click witness. Require the SAME exact enabled Send control,
        // stable hit point and a single native click before enforcing the
        // original empty-send error and deny-by-default peer gate.
        const emptySendLocate=()=>cdp.eval(`(()=>{
            const p=document.querySelector(${js(senderPanel)}),field=p?.querySelector('textarea'),mode=p?.querySelector('select[aria-label="Payload format"]'),paced=p?.querySelector('input[aria-label="Send text line by line"]')
            const e=[...(p?.querySelectorAll('button')||[])].find(x=>x.textContent.trim()==='Send')
            if(!field||field.value!==''||mode?.value!=='text'||!paced||paced.checked||!e||e.disabled||!e.getClientRects().length)return false
            const prior=window.__wdEmptySendTarget
            if(prior&&prior!==e)return false
            window.__wdEmptySendTarget=e
            e.scrollIntoView({block:'center',inline:'nearest'})
            const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y)
            return hit&&(hit===e||e.contains(hit))?{x,y,w:r.width,h:r.height}:false
        })()`)
        const closePoint=(a,b)=>!!a&&!!b&&['x','y','w','h'].every(k=>Math.abs(a[k]-b[k])<0.5)
        const firstEmpty=await wait('exact empty Send initial hit',emptySendLocate)
        const target=await wait('same empty Send stable after hover',async()=>{
            const a=await emptySendLocate();if(!a)return false
            await cdp.call('Input.dispatchMouseEvent',{x:a.x,y:a.y,type:'mouseMoved',button:'none',buttons:0})
            await delay(120);const b=await emptySendLocate()
            return closePoint(a,b)?b:false
        })
        const emptyState=()=>cdp.eval(`(()=>{
            const p=document.querySelector(${js(senderPanel)}),e=window.__wdEmptySendTarget,field=p?.querySelector('textarea')
            return {value:field?.value,status:p?.querySelector('[role="status"]')?.textContent??null,enabled:e?.disabled===false,
                activeTag:document.activeElement?.tagName??null,activeText:document.activeElement?.textContent?.trim().slice(0,60)??null,
                targetFocused:document.activeElement===e,documentFocused:document.hasFocus()}
        })()`)
        evidence.emptySendClick={initial:firstEmpty,target,before:await emptyState(),witness:[]}
        assert.ok(await cdp.eval(`(()=>{
            const e=window.__wdEmptySendTarget;if(!e||!e.isConnected||e.disabled)return false
            window.__wdEmptySendWitness=[]
            for(const type of ['mousedown','mouseup','click'])e.addEventListener(type,event=>window.__wdEmptySendWitness.push({
                type:event.type,trusted:event.isTrusted,within:event.target===e||e.contains(event.target),button:event.button,buttons:event.buttons,at:performance.now()
            }),{capture:true,once:true})
            return true
        })()`))
        await cdp.call('Input.dispatchMouseEvent',{x:target.x,y:target.y,type:'mousePressed',button:'left',buttons:1,clickCount:1})
        await cdp.call('Input.dispatchMouseEvent',{x:target.x,y:target.y,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
        const witnessed=await wait('trusted exact empty Send click',async()=>{
            const rows=await cdp.eval('window.__wdEmptySendWitness??[]')
            evidence.emptySendClick.witness=rows
            return rows.length===3?rows:false
        })
        assert.deepEqual(witnessed.map(x=>x.type),['mousedown','mouseup','click'])
        assert.ok(witnessed.every(x=>x.trusted&&x.within&&x.button===0))
        await wait('empty Send remains safely rejected',async()=>{
            evidence.emptySendClick.after=await emptyState()
            return evidence.emptySendClick.after.status?.includes('Enter text to send')
        })
        const emptyPeer=await stats(cdp)
        assert.ok(emptyPeer.active&&!emptyPeer.manualActive)
        assert.deepEqual(emptyPeer.unexpectedTx,prior.unexpectedTx)
        assert.deepEqual(emptyPeer.faults,prior.faults)
        assert.deepEqual(emptyPeer.manualPhases,prior.manualPhases)
        assert.deepEqual(emptyPeer.transfers,prior.transfers)
        evidence.emptySendClick.errorVisible=true;evidence.emptySendClick.zeroTX=true
        await click(cdp,xmodemPanelButtons,'Start');await wait('narrow XMODEM waits for receiver',async()=>/Waiting for receiver/.test((await controls(cdp))?.status??''));await click(cdp,xmodemPanelButtons,'Cancel');await wait('narrow XMODEM Cancel restored',async()=> (await controls(cdp))?.cancelDisabled===true);await delay(250)
        await clearFile();await size(800,600);evidence.shortDual=await geometry();assertHorizontal(evidence.shortDual,'800x600 pinned dual panel');evidence.shortDualFieldHits=await assertFieldsReachable()
        // At short height keep both sender/XMODEM open while exercising actual
        // Logs Start/Stop; layout must make them reachable without horizontal movement.
        await click(cdp,toolbar,'Logs (closed)');const directory=join(dirname(configFile),'WD-RC12-Narrow-Serial 日志'),logDir=serialPane+' input[aria-label="Log directory"]'
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(logDir)});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.focus();e.select();return true})()`));await cdp.call('Input.insertText',{text:directory});const scrollLog=async(label)=>{assert.ok(await cdp.eval(`(()=>{const e=${visible(serialPane+' button',label)};if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});return true})()`));await point(visible(serialPane+' button',label));const g=await geometry();assertHorizontal(g,'800x600 '+label);const log=await cdp.eval(`(()=>{const e=document.querySelector('serial-recording-panel'),r=e.getBoundingClientRect();return {client:e.clientWidth,scroll:e.scrollWidth,left:e.scrollLeft,clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,top:e.scrollTop,rect:{left:r.left,right:r.right,top:r.top,bottom:r.bottom}}})()`);assert.ok(log.client>0&&log.clientHeight>20&&log.scroll<=log.client+1&&log.left===0,`Log panel unreachable/overflow ${JSON.stringify(log)}`);g.logPanel=log;return g};evidence.narrowLogStart=await scrollLog('Start recording');await click(cdp,serialPane+' button','Start recording')
        const rawPath=await wait('narrow real zero-RX file',async()=>{try{const nn=(await readdir(directory)).filter(n=>n.endsWith('.raw'));if(nn.length!==1)return false;const p=join(directory,nn[0]);return (await stat(p)).size===0?p:false}catch{return false}})
        const rx=Buffer.from('WD_RC12_NARROW_RX\r\n');await fixture(cdp,`(f.active.inject(${js([...rx])}),true)`);await wait('narrow real raw exact bytes',async()=> (await readFile(rawPath)).equals(rx))
        evidence.narrowLogStop=await scrollLog('Stop recording and flush');await click(cdp,serialPane+' button','Stop recording and flush');await wait('narrow Stop status',()=>cdp.eval(`document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')`));await fixture(cdp,`(f.active.inject([90,90]),true)`);await delay(250);assert.ok((await readFile(rawPath)).equals(rx));evidence.narrowRecording={sha256:sha(rx),bytes:rx.length,noFurtherWritesAfterStop:true}
        await shot(cdp,evidenceDir,'rc12-narrow-serial-stop.png');await click(cdp,toolbar,'Logs (closed)');await click(cdp,toolbar,'File transfer');await click(cdp,toolbar,'Send bytes')
        assert.ok(await cdp.eval(`!document.querySelector(${js(workbench)})&&!document.querySelector('serial-recording-panel')`), 'layout gates did not restore closed panels')
        assert.ok((await cdp.eval(`document.querySelector('.serial-traffic-status')?.textContent`)).includes('TX queued 0 B'),'narrow layout gates transmitted bytes')
        const final=await stats(cdp);assert.deepEqual(final.opens,prior.opens);assert.deepEqual(final.transfers,prior.transfers);assert.deepEqual(final.manualPhases,prior.manualPhases);assert.deepEqual(final.faults,prior.faults);assert.equal(final.manualActive,false)
        evidence.zeroTX=true;evidence.pass=true;return evidence
    } catch(error) {
        evidence.failure=String(error?.message??error).slice(0,1000)
        try { evidence.lastGeometry=await geometry() } catch {}
        if(evidenceDir)await shot(cdp,evidenceDir,'rc12-narrow-layout-failure.png').catch(()=>undefined)
        throw error
    } finally {
        if(evidenceDir)await writeFile(join(evidenceDir,'rc12-narrow-serial-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)
        await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setBounds(${js(original.bounds)});${original.maximized?'w.maximize();':''}return true})()`).catch(()=>undefined)
        await delay(300)
        // Keep the inherited fixture's toolbar pin state for the subsequent old gates.
        if(!pinInitially&&(await pinState().catch(()=>({pinned:false}))).pinned)await click(cdp,toolbar,'Unpin').catch(()=>undefined)
    }
}

export async function verifyXmodem1kGui(cdp,{configFile,evidenceDir,appPid,exe,run}) {
    assert.equal(process.platform,'win32')
    assert.equal(process.env.GITHUB_ACTIONS,'true','Disposable CI only')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(configFile && samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
    assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
    const initial=await readFile(configFile,'utf8')
    assert.ok(initial.includes(profile)&&!initial.includes(path),'Run after successful deny-only Ask fixture')
    const file=join(dirname(configFile),'WD-SYNTHETIC-XMODEM-1025.bin')
    const evidence={physicalSerialOpenTested:false,physicalSerialRxTxTested:false,syntheticNativeBoundary:true,fixturePayloadSha256:sha(payload),clickAttempts:[]}
    clickTraceByCdp.set(cdp,evidence.clickAttempts)
    await writeFile(file,payload,{flag:'wx'})
    try {
        assert.ok(await cdp.eval('('+installXmodemPeer.toString()+')('+[key,path,[...payload]].map(js).join(',')+')'))
        await click(cdp,'.workspace-toolbar button.workspace-action','Serial')
        await click(cdp,'selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
        await wait('actual synthetic enumeration before open',async()=> (await stats(cdp)).listCalls>0)
        // The product directly selects the sole enumerated port; actual
        // RC7 evidence showed the Baud rate selector, with zero native opens.
        // Require that selector rather than trying to click a nonexistent
        // single-port chooser. The synthetic native boundary independently
        // rejects any non-COM293 path or non-115200/8N1 configuration.
        await wait('sole-port auto-select reaches real Baud rate selector',()=>cdp.eval(`[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.getAttribute('placeholder')==='Baud rate')`))
        await click(cdp,'selector-modal a.list-group-item .title','115200')
        await wait('synthetic open',async()=> (await stats(cdp)).opens.length===1)
        assert.deepEqual((await stats(cdp)).opens,[{path,baudRate:115200}])
        evidence.uniquePortAutoSelected=true
        await wait('connected toolbar',()=>cdp.eval(`!!(${visible(toolbar,'Disconnect')})`))
        // Actual packaged ordinary serial logging on the already-denied native boundary.
        // Only the synthetic COM293 peer is active; no OS serial device is opened.
        const serialLogDir=join(dirname(configFile),'WD-Serial 日志')
        await click(cdp,toolbar,'Logs (idle)')
        const serialPane='serial-recording-panel'
        const logDir=serialPane+' input[aria-label="Log directory"]'
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(logDir)});if(!e||e.disabled)return false;e.focus();e.select();return true})()`))
        await cdp.call('Input.insertText',{text:serialLogDir})
        const timestamp=`[...document.querySelectorAll('serial-recording-panel .form-line')].find(e=>e.querySelector('.title')?.textContent.includes('Timestamped text alongside raw'))?.querySelector('input[type=checkbox]')`
        if(!await cdp.eval(`(${timestamp})?.checked`)){
            // The real recording form is now an independent scroll region.
            // Resolve the exact checkbox, scroll it into view and sample its
            // actual hit target; never click an offscreen bounding rectangle.
            const locate=()=>cdp.eval(`(()=>{const e=${timestamp};if(!e||e.disabled||e.checked)return false;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return document.elementFromPoint(x,y)===e?{x,y}:false})()`)
            const pos=await wait('actual timestamp checkbox stable and reachable',async()=>{const a=await locate();if(!a)return false;await delay(120);const b=await locate();return b&&Math.abs(a.x-b.x)<.5&&Math.abs(a.y-b.y)<.5?b:false})
            await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mouseMoved',button:'none'});await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mousePressed',button:'left',clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mouseReleased',button:'left',clickCount:1})
        }
        await wait('actual timestamp text opt-in and format shown before Start',()=>cdp.eval(`(()=>{const e=${timestamp},f=document.querySelector('serial-recording-panel input[aria-label="Log timestamp format"]');return !!e&&e.checked&&!e.disabled&&!!f&&!f.disabled})()`))
        evidence.ordinaryTimestampEnabledBeforeStart=true
        // RC13 native keyboard preset interaction in the real serial panel.
        const presetFields=()=>cdp.eval(`(()=>{const p=document.querySelector('serial-recording-panel');const a=t=>p?.querySelector('input[aria-label="'+t+'"]')?.value;const checkbox=t=>[...p.querySelectorAll('.form-line')].find(x=>x.querySelector('.title')?.textContent.trim().startsWith(t))?.querySelector('input[type=checkbox]')?.checked;return {name:a('Log file name pattern'),stamp:a('Log timestamp format'),directory:a('Log directory'),raw:a('Maximum raw log size in MiB'),text:a('Maximum text log size in MiB'),timestamp:checkbox('Timestamped text alongside raw'),auto:checkbox('Auto-start recording'),protocol:checkbox('Include file-transfer protocol RX in raw log')}})()`)
        const presetDisabled=disabled=>cdp.eval(`(()=>{const p=document.querySelector('serial-recording-panel'),a=p?.querySelector('select[aria-label="Log file name preset"]'),b=p?.querySelector('select[aria-label="Log timestamp preset"]');return !!a&&!!b&&a.disabled===${disabled}&&b.disabled===${disabled}})()`)
        const assertPresetNoTX=async phase=>{await delay(150);const s=await stats(cdp);assert.equal(s.active,true,`serial disconnected during ${phase}: ${JSON.stringify(s.unexpectedTx)}`);assert.deepEqual(s.faults,[]);assert.deepEqual(s.unexpectedTx,[])}
        const nativeReveal=createNativeRawReveal({run,getOwnerPid:()=>appPid,exe,recordingDir:serialLogDir,evidenceDir,scope:'serial'})
        evidence.nativeRawReveal=[]
        async function verifyNativeRawReveal(label,rawPath,state,waiting=false){
            await wait('RAW path and status displayed',()=>cdp.eval(`(()=>{const p=document.querySelector('serial-recording-panel');return !!p&&p.textContent.includes(${js(rawPath)})&&[...p.querySelectorAll('[role=status]')].some(x=>x.textContent.trim()===${js(state)})})()`))
            const actualClick=async()=>{
                const locate=()=>cdp.eval(`(()=>{const e=${visible(serialPane+' button',label)};if(!e||e.disabled||!e.getClientRects().length)return false;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return h&&(h===e||e.contains(h))?{x,y}:false})()`)
                const xy=await wait('actual RAW button stable and hit',async()=>{const a=await locate();if(!a)return false;await delay(150);const b=await locate();return b&&Math.abs(a.x-b.x)<.5&&Math.abs(a.y-b.y)<.5?b:false})
                await cdp.call('Input.dispatchMouseEvent',{...xy,type:'mouseMoved',button:'none'});await delay(150)
                const hit=await locate();assert.ok(hit&&Math.abs(hit.x-xy.x)<.5&&Math.abs(hit.y-xy.y)<.5,'RAW button moved before click')
                await cdp.eval(`(()=>{window.__wdSerialRawReveal=null;document.addEventListener('click',e=>{window.__wdSerialRawReveal={trusted:e.isTrusted,label:e.target.closest('button')?.textContent.trim()}},{capture:true,once:true});return true})()`)
                await cdp.call('Input.dispatchMouseEvent',{...xy,type:'mousePressed',button:'left',buttons:1,clickCount:1})
                await cdp.call('Input.dispatchMouseEvent',{...xy,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
                assert.deepEqual(await cdp.eval('window.__wdSerialRawReveal'),{trusted:true,label})
            }
            if(waiting){
                assert.ok(await cdp.eval("!document.querySelector('serial-recording-panel [role=alert]')"))
                const result=await nativeReveal.verifyWaiting(rawPath,label,actualClick,()=>wait('serial empty RAW waiting for RX feedback',async()=>{
                    const message=await cdp.eval("document.querySelector('serial-recording-panel [role=alert]')?.textContent.trim()")
                    return /Wait for RX.*Open log directory/.test(message??'')?message:false
                }))
                assert.ok(await cdp.eval(`[...document.querySelectorAll('serial-recording-panel [role=status]')].some(x=>x.textContent.trim()===${js(state)})`))
                await assertPresetNoTX(label)
                evidence.nativeRawWaiting={...result,state,trustedClick:true,zeroUnintendedTX:true}
                return
            }
            const result=await nativeReveal.verify(rawPath,label,actualClick)
            await cdp.eval("(()=>{const w=require('@electron/remote').getCurrentWindow();w.show();w.focus();return true})()")
            await wait('serial RAW action without alert',()=>cdp.eval("!document.querySelector('serial-recording-panel [role=alert]')"))
            await assertPresetNoTX(label)
            evidence.nativeRawReveal.push({...result,state,trustedClick:true,zeroUnintendedTX:true})
        }

        async function choosePreset(aria,field,value,edge='Home'){
            const sel=`${serialPane} select[aria-label="${aria}"]`,input=`${serialPane} input[aria-label="${field}"]`
            await wait('select actual visible '+aria,()=>cdp.eval(`(()=>{const e=document.querySelector(${js(sel)});if(!e||e.disabled||e.value!==''||!e.getClientRects().length)return false;e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(e===h||e.contains(h)))return false;e.focus();return document.activeElement===e})()`))
            await cdp.eval(`(()=>{const e=document.querySelector(${js(sel)});window.__wdSerialPresetTrusted=false;e.addEventListener('change',event=>window.__wdSerialPresetTrusted=event.isTrusted,{once:true});return true})()`)
            await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:edge,code:edge,windowsVirtualKeyCode:edge==='Home'?36:35})
            await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:edge,code:edge,windowsVirtualKeyCode:edge==='Home'?36:35})
            await wait('actual serial preset from trusted keyboard',()=>cdp.eval(`window.__wdSerialPresetTrusted===true&&document.querySelector(${js(sel)})?.value===''&&document.querySelector(${js(input)})?.value===${js(value)}`))
            await assertPresetNoTX(aria+' '+edge)
        }
        const originalPresetFields=await presetFields()
        const serialPresetName='%n_%Y-%m-%d',serialPresetTimestamp='[%Y-%m-%d %H:%M:%S.%e] %v'
        assert.equal(originalPresetFields.timestamp,true);assert.equal(originalPresetFields.directory,serialLogDir)
        await wait('both serial presets editable',()=>presetDisabled(false))
        await assertPresetNoTX('initial form')
        await choosePreset('Log file name preset','Log file name pattern',serialPresetName)
        assert.deepEqual(await presetFields(),{...originalPresetFields,name:serialPresetName})
        const beforeTimestamp=await presetFields()
        await choosePreset('Log timestamp preset','Log timestamp format','[%Y-%m-%d %H:%M:%S.%e %z] %v','End')
        assert.deepEqual(await presetFields(),{...beforeTimestamp,stamp:'[%Y-%m-%d %H:%M:%S.%e %z] %v'})
        await choosePreset('Log timestamp preset','Log timestamp format',serialPresetTimestamp)
        const selectedPresetFields={...originalPresetFields,name:serialPresetName,stamp:serialPresetTimestamp}
        assert.deepEqual(await presetFields(),selectedPresetFields)
        const customName=serialPane+' input[aria-label="Log file name pattern"]'
        assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(customName)});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.focus();e.select();return true})()`))
        await cdp.call('Input.insertText',{text:'CUSTOM_%n_%Y-%m-%d'})
        await wait('custom filename remains manually editable',async()=> (await presetFields()).name==='CUSTOM_%n_%Y-%m-%d')
        await assertPresetNoTX('manual filename')
        await choosePreset('Log file name preset','Log file name pattern',serialPresetName)
        assert.deepEqual(await presetFields(),selectedPresetFields)
        if(contextualLogRequired)await assertLogExamples(cdp,serialPane,profile,path,serialPresetName,serialPresetTimestamp)
        else assert.ok(await cdp.eval(`document.querySelector(${js(serialPane)}).textContent.includes('Example: Session_')&&document.querySelector(${js(serialPane)}).textContent.includes('Sample RX')`))
        await shot(cdp,evidenceDir,'rc13-preset-serial-online.png')
        await click(cdp,serialPane+' button','Start recording')
        const rawPath=await wait('zero-RX actual serial raw file',async()=>{try{const nn=(await readdir(serialLogDir)).filter(n=>n.endsWith('.raw'));if(nn.length!==1)return false;const p=join(serialLogDir,nn[0]);return (await stat(p)).size===0?p:false}catch{return false}})
        await wait('recording disables serial presets',()=>presetDisabled(true))
        assert.match(rawPath.replaceAll('\\','/').split('/').at(-1),/^.+_\d{4}-\d{2}-\d{2}-[a-f0-9]+-0001\.raw$/)
        await verifyNativeRawReveal('Reveal current RAW file',rawPath,'Recording · waiting for RX',true)
        const serialRX=Buffer.from('WD_SERIAL_LOG_RX_A\r\nWD_SERIAL_LOG_RX_B\r\n')
        assert.ok(await fixture(cdp,`f.active.inject(${js([...serialRX])}),true`))
        await wait('ordinary exact serial RX disk bytes',async()=> (await readFile(rawPath)).equals(serialRX))
        await verifyNativeRawReveal('Reveal current RAW file',rawPath,'Recording RX')
        const logPath=rawPath.replace(/\.raw$/,'.log')
        const ordinaryText=await wait('actual timestamped text contains both serial markers exactly once',async()=>{try{const b=await readFile(logPath);const t=b.toString('utf8');return (t.match(/WD_SERIAL_LOG_RX_A\r?\n/g)||[]).length===1&&(t.match(/WD_SERIAL_LOG_RX_B\r?\n/g)||[]).length===1&&t.indexOf('WD_SERIAL_LOG_RX_A')<t.indexOf('WD_SERIAL_LOG_RX_B')?b:false}catch(e){if(e.code==='ENOENT')return false;throw e}})
        await wait('actual recording UI displays both exact raw and text paths',()=>cdp.eval(`(()=>{const p=document.querySelector('serial-recording-panel');return !!p&&p.textContent.includes(${js(rawPath)})&&p.textContent.includes(${js(logPath)})})()`))
        await shot(cdp,evidenceDir,'rc9-serial-recording-real-gui.png')
        await click(cdp,serialPane+' button','Stop recording and flush');await wait('ordinary serial flush status',()=>cdp.eval(`document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')`))
        const stoppedText=await readFile(logPath);assert.ok(stoppedText.equals(ordinaryText),'text output changed on final Stop after complete lines')
        await wait('serial presets editable after Stop',()=>presetDisabled(false))
        await assertPresetNoTX('stopped recording')
        await verifyNativeRawReveal('Reveal last available RAW file',rawPath,'Stopped · flushed')
        const lines=ordinaryText.toString('utf8').split(/(?<=\n)/).filter(Boolean)
        assert.equal(lines.length,2)
        for(const line of lines)assert.match(line,/^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}\] WD_SERIAL_LOG_RX_[AB]\r?\n$/)
        const restored=lines.map(line=>line.replace(/^\[.*?\] /,'')).join('')
        assert.ok(Buffer.from(restored).equals(serialRX),'serial preset text payload differs from exact raw')
        evidence.serialLogPresetGui={pass:true,trustedKeyboard:true,selectedPresetFields,disabledDuringRecording:true,manualEdit:true,preview:true,rawName:rawPath.replaceAll('\\','/').split('/').at(-1),rawBytes:serialRX.length,rawSHA256:sha(serialRX),textSHA256:sha(ordinaryText),textBytes:ordinaryText.length,exactTimestampedPayload:true}

        assert.ok(await fixture(cdp,`f.active.inject(${js([...Buffer.from('WD_AFTER_STOP\r\n')])}),true`))
        await delay(250);assert.ok((await readFile(rawPath)).equals(serialRX),'serial recorder wrote raw after Stop');assert.ok((await readFile(logPath)).equals(stoppedText),'serial recorder wrote text after Stop')
        evidence.serialOrdinaryRecording={pass:true,zeroRXRaw:true,exactRawSHA256:sha(serialRX),bytes:serialRX.length,readableText:true,textSHA256:sha(stoppedText),timestampEnabledBeforeStart:true,actualPathVisible:true,bothPathsVisible:true,noFurtherWritesAfterStop:true,syntheticNativeBoundary:true,physicalCOM:false}
        // The restriction applies ONLY while the empty writer is active.
        // A second, fixture-owned generation with no admitted RX is stopped
        // explicitly and must still ask native Explorer to select its exact file.
        const priorRawNames=(await readdir(serialLogDir)).filter(n=>n.endsWith('.raw'))
        await click(cdp,serialPane+' button','Start recording')
        const emptyLast=await wait('new active zero RX file',async()=>{
            const fresh=(await readdir(serialLogDir)).filter(n=>n.endsWith('.raw')&&!priorRawNames.includes(n))
            if(fresh.length!==1)return false
            const p=join(serialLogDir,fresh[0]);return (await stat(p)).size===0?p:false
        })
        await click(cdp,serialPane+' button','Stop recording and flush')
        await wait('closed no RX recording state',()=>cdp.eval(`[...document.querySelectorAll('serial-recording-panel [role=status]')].some(e=>e.textContent.trim()==='Stopped · no RX recorded')`))
        await verifyNativeRawReveal('Reveal last available RAW file',emptyLast,'Stopped · no RX recorded')
        assert.equal((await readFile(emptyLast)).length,0)
        assert.ok((await readFile(rawPath)).equals(serialRX),'closed empty test changed previous RAW bytes')
        await assertPresetNoTX('closed empty RAW')
        let contextRXBytes=0
        if(contextualLogRequired){
            const oldNames=new Set(await readdir(serialLogDir))
            await chooseEndpointPreset(cdp,serialPane)
            const field=serialPane+' input[aria-label="Log timestamp format"]'
            assert.ok(await cdp.eval(`(()=>{const e=document.querySelector(${js(field)});if(!e||e.disabled)return false;e.scrollIntoView({block:'center'});e.focus();e.select();return true})()`))
            await cdp.call('Input.insertText',{text:profileStamp})
            const examples=await assertLogExamples(cdp,serialPane,profile,path)
            await assertPresetNoTX('contextual preset')
            try{
                const frames=[Buffer.from('WD_CONTEXT_SERIAL_A\r\n'),Buffer.from('WD_CONTEXT_SERIAL_B\r\n')]
                const names=async()=> (await readdir(serialLogDir)).filter(n=>n.endsWith('.raw')&&!oldNames.has(n)).sort()
                await rendererClock(cdp,1)
                await click(cdp,serialPane+' button','Start recording')
                await wait('contextual actual serial first raw',async()=>(await names()).length===1)
                assert.ok(await fixture(cdp,`f.active.inject(${js([...frames[0]])}),true`))
                await wait('contextual exact first serial RX',async()=> (await readFile(join(serialLogDir,(await names())[0]))).equals(frames[0]))
                await rendererClock(cdp,2)
                assert.ok(await fixture(cdp,`f.active.inject(${js([...frames[1]])}),true`))
                await wait('contextual actual serial second raw',async()=> (await names()).length===2)
                await click(cdp,serialPane+' button','Stop recording and flush')
                await wait('contextual serial stopped',()=>cdp.eval(`document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')`))
                const raw=await names(),p1=path+'_2030-01-01_23-59-50-',p2=path+'_2030-01-02_00-00-10-'
                const id=raw[0].slice(p1.length,-'-0001.raw'.length)
                assert.match(id,/^[a-f0-9]+$/)
                assert.deepEqual(raw,[p1+id+'-0001.raw',p2+id+'-0002.raw'])
                for(let i=0;i<2;i++){
                    assert.deepEqual(await readFile(join(serialLogDir,raw[i])),frames[i])
                    assert.deepEqual(await readFile(join(serialLogDir,raw[i].replace(/\.raw$/,'.log'))),Buffer.from('['+profile+'] '+frames[i].toString()))
                    contextRXBytes+=frames[i].length
                }
                assert.ok((await readFile(rawPath)).equals(serialRX));assert.ok((await readFile(logPath)).equals(stoppedText));assert.equal((await readFile(emptyLast)).length,0)
                await assertPresetNoTX('contextual serial rollover and Stop')
                evidence.contextLogLiveSerial={pass:true,examples,raw,rawSHA256:frames.map(sha),bytes:contextRXBytes,midnight:true,zeroTX:true,priorFilesUnchanged:true,syntheticNativeBoundary:true,physicalCOM:false}
            }finally{await restoreRendererClock(cdp)}
        }
        const serialTraffic=()=>cdp.eval(`document.querySelector('.serial-traffic-status')?.textContent`)
        await wait('serial status physical configuration',async()=> (await serialTraffic())?.includes('115200 · 8N1 · No flow control'))
        const expectedRx=serialRX.length+Buffer.byteLength('WD_AFTER_STOP\r\n')+contextRXBytes
        await wait('serial status exact RX, zero TX',async()=> (await serialTraffic())?.includes('RX '+expectedRx+' B · TX queued 0 B'))
        const beforeReset=await stats(cdp)
        await click(cdp,'button[aria-label="Reset serial traffic counters"]')
        await wait('reset counters exact zero',async()=> (await serialTraffic())?.includes('RX 0 B · TX queued 0 B'))
        await click(cdp,toolbar,'Logs (closed)')
        await click(cdp,toolbar,'RX hex')
        assert.ok(await fixture(cdp,`f.active.inject([65,66,67,68]),true`))
        await wait('post-reset traffic count',async()=> (await serialTraffic())?.includes('RX 4 B · TX queued 0 B'))
        const hx=()=>cdp.eval(`document.querySelector('.serial-rx-hex-panel pre')?.textContent??null`)
        await wait('actual hex bytes shown',async()=>/41\s+42\s+43\s+44/i.test((await hx())??''))
        await click(cdp,'button[aria-label="Clear RX hex view"]')
        await wait('hex view cleared',async()=>!/41\s+42\s+43\s+44/i.test((await hx())??''))
        assert.ok((await serialTraffic()).includes('RX 4 B · TX queued 0 B'))
        assert.deepEqual((await stats(cdp)).faults,beforeReset.faults)
        assert.deepEqual((await stats(cdp)).transfers,beforeReset.transfers)
        evidence.serialTrafficStatus={pass:true,configuration:'115200 · 8N1 · No flow control',beforeReset:expectedRx,afterReset:0,newRX:4,txQueued:0,hexClearDoesNotResetTraffic:true,syntheticNativeBoundary:true}
        await shot(cdp,evidenceDir,'rc10-serial-traffic-counters.png')
        await click(cdp,toolbar,'RX hex')
        // RC16 same-package pause/resume over the existing deny-by-default synthetic COM.
        // Execute after old exact traffic count and reset checks; never change those gates.
        await click(cdp,toolbar,'Logs (closed)')
        const priorPauseSettings=await presetFields()
        const setLogField=async(label,value)=>{
            const selector=serialPane+' input[aria-label="'+label+'"]'
            assert.ok(await cdp.eval('(()=>{const e=document.querySelector('+js(selector)+');if(!e||e.disabled)return false;e.scrollIntoView({block:"center"});e.focus();e.select();return document.activeElement===e})()'))
            await cdp.call('Input.insertText',{text:value})
        }
        const newSerialPattern='SERPAUSE_%n_%a_%C-%B-%d_%I-%M-%S_%p'
        const newSerialStamp='[%a %A %b %B %C %I:%M:%S.%e %p] %v'
        await setLogField('Log file name pattern',newSerialPattern);await setLogField('Log timestamp format',newSerialStamp)
        assert.equal((await presetFields()).name,newSerialPattern);assert.equal((await presetFields()).stamp,newSerialStamp)
        const seqClock=async(day)=>cdp.eval('(()=>{if(!window.__wdPauseNativeDate){window.__wdPauseNativeDate=Date;const N=Date;window.Date=class extends N{constructor(...a){super(...(a.length?a:[window.__wdPauseEpoch]))}}};const N=window.__wdPauseNativeDate;window.__wdPauseEpoch=new N(2030,0,'+day+','+(day===1?23:0)+','+(day===1?59:0)+','+(day===1?50:10)+').getTime();return true})()')
        const restorePauseClock=()=>cdp.eval('(()=>{if(window.__wdPauseNativeDate){window.Date=window.__wdPauseNativeDate;delete window.__wdPauseNativeDate;delete window.__wdPauseEpoch}return true})()')
        const pauseState=prefix=>wait('serial pause state '+prefix,()=>cdp.eval('[...document.querySelectorAll("serial-recording-panel .d-flex.flex-wrap.gap-2 [role=status]")].some(e=>e.textContent.trim().startsWith('+js(prefix)+'))'))
        try{
            await seqClock(1);await click(cdp,serialPane+' button','Start recording');await pauseState('Recording · waiting for RX')
            const serialPauseFiles=async()=>(await readdir(serialLogDir)).filter(n=>n.startsWith('SERPAUSE_')&&n.endsWith('.raw')).sort()
            const firstPause=await wait('new-format serial empty RAW',async()=>{const f=await serialPauseFiles();return f.length===1&&await stat(join(serialLogDir,f[0])).then(x=>x.size===0)?f[0]:false})
            assert.match(firstPause,/^SERPAUSE_.+_Tue_30-January-01_11-59-50_PM-[a-f0-9]+-0001\.raw$/)
            const startBytes=Buffer.from('WD_SERIAL_PREPAUSE\r\n'),hiddenBytes=Buffer.from('WD_SERIAL_PAUSED\r\n'),resumeBytes=Buffer.from('WD_SERIAL_RESUMED\r\n'),midnightHidden=Buffer.from('WD_SERIAL_NEXTDAY_PAUSED\r\n'),day2=Buffer.from('WD_SERIAL_NEXTDAY_RESUMED\r\n')
            const inject=async b=>assert.ok(await fixture(cdp,'f.active.inject('+js([...b])+'),true'))
            const pauseClick=async label=>{await cdp.eval('(()=>{window.__wdSerialPause=null;document.addEventListener("click",e=>{window.__wdSerialPause={trusted:e.isTrusted,label:e.target.closest("button")?.textContent.trim()}},{capture:true,once:true});return true})()');await click(cdp,serialPane+' button',label);assert.deepEqual(await cdp.eval('window.__wdSerialPause'),{trusted:true,label})}
            // Sample this same synthetic serial leaf before pausing. A blank
            // terminal before Pause is a distinct fixture/rendering problem.
            const terminalObservation=()=>cdp.eval(`(()=>{const root=document.querySelector('serial-tab'),list=[...document.querySelectorAll('serial-tab')],term=root?.querySelector('.xterm'),rows=root?.querySelector('.xterm-rows'),helper=root?.querySelector('.xterm-helper-textarea'),rect=e=>e?{width:e.getBoundingClientRect().width,height:e.getBoundingClientRect().height,scrollTop:e.scrollTop}:null;return {leaves:list.length,visibleLeaves:list.filter(e=>e.getClientRects().length).length,focused:document.activeElement?.className??null,root:rect(root),term:rect(term),rows:rect(rows),rowCount:rows?.childElementCount??0,text:rows?.textContent?.slice(-1000)??null,helper:rect(helper),traffic:root?.querySelector('.serial-traffic-status')?.textContent??null,ngType:typeof window.ng,ngContext:typeof root?.__ngContext__}})()`)
            const observed=(label,marker)=>wait(label,()=>cdp.eval('document.querySelector("serial-tab .xterm-rows")?.textContent.includes('+js(marker)+')')).then(()=>true,()=>false)
            const stableTerminalViewport=async label=>{
                let previous=null,stable=0
                return wait(label,async()=>{const d=await terminalObservation();const geometry=d.leaves===1&&d.visibleLeaves===1&&typeof d.focused==='string'&&d.focused.includes('xterm-helper-textarea')&&d.rowCount>=3&&d.rows?.height>=66&&d.term?.height>=66?JSON.stringify([d.term.width,d.term.height,d.rows.width,d.rows.height,d.rowCount]):null;if(!geometry){previous=null;stable=0;return false}stable=previous===geometry?stable+1:0;previous=geometry;if(stable<3){await delay(150);return false}return d},20000)
            }
            const trustedLogToggle=async label=>{await cdp.eval('(()=>{window.__wdLogToolbarTrusted=false;document.addEventListener("click",e=>{window.__wdLogToolbarTrusted=e.isTrusted},{capture:true,once:true});return true})()');await click(cdp,toolbar,label);assert.equal(await cdp.eval('window.__wdLogToolbarTrusted'),true)}
            await trustedLogToggle('Logs (recording)');await wait('recording log panel closed',()=>cdp.eval('!document.querySelector("serial-recording-panel")'))
            // Select the actual terminal surface (ordinary trusted pointer).
            await click(cdp,'serial-tab .xterm-screen')
            evidence.serialPauseRenderObservation={before:await stableTerminalViewport('ordinary serial terminal stable before RX')}
            await inject(startBytes);const p1=join(serialLogDir,firstPause)
            await wait('serial pre-pause raw exact',async()=>(await readFile(p1)).equals(startBytes))
            const prePauseVisible=await observed('pre-pause real serial RX visible','WD_SERIAL_PREPAUSE')
            evidence.serialPauseRenderObservation.beforePause={visible:prePauseVisible,dom:await terminalObservation()}
            await shot(cdp,evidenceDir,'rc16-serial-before-pause-terminal.png')
            await trustedLogToggle('Logs (recording)');await pauseState('Recording RX')
            await pauseClick('Pause recording');await pauseState('Paused · RX not recorded')
            await trustedLogToggle('Logs (paused)')
            await wait('paused serial log panel closed',()=>cdp.eval('!document.querySelector("serial-recording-panel")'))
            await click(cdp,'serial-tab .xterm-screen')
            evidence.serialPauseRenderObservation.beforePausedRX=await stableTerminalViewport('paused serial terminal stable before RX')
            await inject(hiddenBytes)
            const pausedVisible=await observed('paused serial RX still rendered','WD_SERIAL_PAUSED')
            evidence.serialPauseRenderObservation.paused={visible:pausedVisible,dom:await terminalObservation()}
            await shot(cdp,evidenceDir,'rc16-serial-paused-terminal.png')
            await trustedLogToggle('Logs (paused)');await pauseState('Paused · RX not recorded')
            await wait('serial skipped byte count explicit',()=>cdp.eval('document.querySelector("serial-recording-panel")?.textContent.includes('+js('Paused RX excluded: '+hiddenBytes.length+' bytes')+')'))
            assert.ok((await readFile(p1)).equals(startBytes));assert.deepEqual(await serialPauseFiles(),[firstPause])
            await pauseClick('Resume recording');await pauseState('Recording RX')
            await inject(resumeBytes);const sameDay=Buffer.concat([startBytes,resumeBytes])
            await wait('serial resumed same raw filename',async()=>(await readFile(p1)).equals(sameDay))
            await pauseClick('Pause recording');await pauseState('Paused · RX not recorded')
            await seqClock(2);await inject(midnightHidden)
            const skipped=hiddenBytes.length+midnightHidden.length
            await wait('serial paused across midnight count',()=>cdp.eval('document.querySelector("serial-recording-panel")?.textContent.includes('+js('Paused RX excluded: '+skipped+' bytes')+')'))
            assert.deepEqual(await serialPauseFiles(),[firstPause]);assert.ok((await readFile(p1)).equals(sameDay))
            await pauseClick('Resume recording');await inject(day2)
            const secondPause=await wait('serial day rotate after resume',async()=>{const f=await serialPauseFiles();return f.length===2?f.find(n=>n!==firstPause):false})
            assert.match(secondPause,/^SERPAUSE_.+_Wed_30-January-02_12-00-10_AM-[a-f0-9]+-0002\.raw$/)
            assert.equal(firstPause.match(/-([a-f0-9]+)-0001\.raw$/)[1],secondPause.match(/-([a-f0-9]+)-0002\.raw$/)[1])
            const p2=join(serialLogDir,secondPause)
            await wait('serial actual resumed next-day exact raw',async()=>(await readFile(p2)).equals(day2))
            await click(cdp,serialPane+' button','Stop recording and flush');await pauseState('Stopped · flushed')
            const t1=p1.replace(/\.raw$/,'.log'),t2=p2.replace(/\.raw$/,'.log')
            assert.equal((await readFile(t1)).toString('utf8'),'[Tue Tuesday Jan January 30 11:59:50.000 PM] '+startBytes.toString()+'[Tue Tuesday Jan January 30 11:59:50.000 PM] '+resumeBytes.toString())
            assert.equal((await readFile(t2)).toString('utf8'),'[Wed Wednesday Jan January 30 12:00:10.000 AM] '+day2.toString())
            const paths=[p1,t1,p2,t2],hashes=await Promise.all(paths.map(async p=>sha(await readFile(p))))
            await inject(Buffer.from('WD_SERIAL_STOPPED\r\n'));await delay(350)
            assert.deepEqual(await Promise.all(paths.map(async p=>sha(await readFile(p)))),hashes)
            const releaseScript='$ErrorActionPreference="Stop"; $paths=ConvertFrom-Json $env:WD_PAUSE_VERIFY_PATHS; foreach($path in $paths){$f=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);$f.Dispose()}; Write-Output "PAUSE_FILE_RELEASE_OK"'
            const released=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',releaseScript],{env:{...process.env,WD_PAUSE_VERIFY_PATHS:JSON.stringify(paths)},windowsHide:true,timeout:15000})
            assert.match(released.stdout,/PAUSE_FILE_RELEASE_OK/)
            await assertPresetNoTX('Pause/Resume/Stop');assert.ok((await serialTraffic()).includes('TX queued 0 B'))
            evidence.serialPauseResume={pass:true,physicalCOM:false,syntheticNativeBoundary:true,trustedClicks:4,explicitSkippedBytes:skipped,zeroTX:true,continuedTerminalRX:prePauseVisible&&pausedVisible,sameGeneration:true,rawFiles:[firstPause,secondPause],rawBytes:[sameDay.length,day2.length],pathHashes:hashes,fileRelease:true,stopFrozen:true,calendarBoundary:'simulated renderer day rollover'}
            await shot(cdp,evidenceDir,'rc16-serial-pause-resume-stopped.png')
            assert.ok(prePauseVisible&&pausedVisible,'Serial xterm visibility gate failed before and/or during Pause; inspect serialPauseRenderObservation')
            // Direct native terminal-body Log menu, preserving old true
            // Pause/Resume, traffic counters and all later paced/XMODEM gates.
            const nativeMenu=createNativeLogMenu(cdp,{run,appPid,exe})
            const nativeTarget=()=> 'document.querySelector("serial-tab .xterm-screen")'
            const menuFiles=async()=>Promise.all((await readdir(serialLogDir)).filter(n=>n.endsWith('.raw')).sort().map(async name=>({name,bytes:await readFile(join(serialLogDir,name)),text:await readFile(join(serialLogDir,name.replace(/\.raw$/,'.log'))).catch(()=>null)})))
            const closeNativePanel=async()=>{if(await cdp.eval('!!document.querySelector("serial-recording-panel")')){await click(cdp,toolbar,'Logs (closed)');await wait('native Log serial panel closed',()=>cdp.eval('!document.querySelector("serial-recording-panel")'))}}
            assert.ok(await cdp.eval('(()=>{const e=document.querySelector("serial-recording-panel input[aria-label=\\"Log directory\\"]");if(!e||e.disabled)return false;e.focus();e.select();return document.activeElement===e})()'))
            await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8})
            await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Backspace',code:'Backspace',windowsVirtualKeyCode:8})
            await wait('direct native serial picker blank path',()=>cdp.eval('document.querySelector("serial-recording-panel input[aria-label=\\"Log directory\\"]")?.value===""'))
            await closeNativePanel()
            const nativePickerCancel=async()=>{const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./logging-native-folder.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Action','Cancel','-Directory',serialLogDir],{windowsHide:true,timeout:25000});return JSON.parse(stdout.trim())}
            evidence.nativeLogCancel=await verifyNativeLogCancel({menu:nativeMenu,target:nativeTarget,header:false,files:menuFiles,nativePickerCancel,assertNotRecording:async()=>{await click(cdp,toolbar,'Logs (closed)');await pauseState('Stopped · flushed');await closeNativePanel()},assertNoTX:()=>assertPresetNoTX('native Log picker cancel')})
            await click(cdp,toolbar,'Logs (closed)');await setLogField('Log directory',serialLogDir);await closeNativePanel()
            const menuReceive=async label=>{await click(cdp,'serial-tab .xterm-screen');await stableTerminalViewport('native Log actual terminal ready '+label)
                const msg='WD_NATIVE_MENU_SERIAL_'+label;const bytes=Buffer.from(msg+'\r\n')
                await inject(bytes)
                await wait('native Log actual serial xterm '+label,()=>cdp.eval('document.querySelector("serial-tab .xterm-rows")?.textContent.includes('+js(msg)+')'))
                return bytes
            }
            evidence.nativeLogMenu=await verifyNativeLogCycle({menu:nativeMenu,target:nativeTarget,header:false,files:menuFiles,receive:menuReceive,assertNoTX:()=>assertPresetNoTX('native Log menu cycle'),
                observePaused:async()=>{await click(cdp,toolbar,'Logs (paused)');await pauseState('Paused · RX not recorded');const n=await cdp.eval('Number(document.querySelector("serial-recording-panel")?.textContent.match(/Paused RX excluded: (\\d+) bytes/)?.[1])');await click(cdp,toolbar,'Logs (paused)');return n},
                observeStopped:async()=>{await click(cdp,toolbar,'Logs (closed)');await pauseState('Stopped · flushed');await closeNativePanel()},
                verifyReveal:(name,clickNative)=>nativeReveal.verify(join(serialLogDir,name),'Native Log > Reveal RAW file',clickNative)})
            await click(cdp,toolbar,'Logs (closed)')
            await shot(cdp,evidenceDir,'rc18-serial-native-log-menu.png')

        }finally{await restorePauseClock()}
        await setLogField('Log file name pattern',priorPauseSettings.name);await setLogField('Log timestamp format',priorPauseSettings.stamp)
        await click(cdp,toolbar,'Logs (closed)')
        evidence.draftTextareaSafety=await verifyDraftTextareaSafety(cdp,evidenceDir)
        evidence.narrowSerial=await verifyNarrowSerialGui(cdp,{configFile,file,evidenceDir})
        evidence.pacedSerial=await verifyPacedGui(cdp,file,evidenceDir)
        await click(cdp,toolbar,'File transfer')
        let c=await wait('default XMODEM controls',()=>controls(cdp))
        assert.equal(c.index,0); assert.deepEqual(c.options,['128 bytes (compatible default)','1K (CRC receiver only)'])
        assert.equal(c.disabled,false); assert.equal(c.startDisabled,true);assert.equal(c.cancelDisabled,true)
        evidence.default128=true
        for (const mode of ['crc','checksum','disconnect']) {
            await choose1k(cdp)
            await selectFile(cdp,file)
            await click(cdp,panel,'Start')
            await wait('receiver waiting',async()=> /Waiting for receiver/.test((await controls(cdp))?.status??''))
            await fixture(cdp,`(f.begin(${js(mode)}),true)`)
            await wait('first frame held by peer',async()=> (await stats(cdp)).transfers.at(-1)?.held)
            c=await controls(cdp)
            assert.equal(c.index,1); assert.equal(c.disabled,true);assert.equal(c.fileDisabled,true);assert.equal(c.startDisabled,true);assert.equal(c.cancelDisabled,false)
            if(mode==='crc')await shot(cdp,evidenceDir,'xmodem-1k-active.png')
            if(mode==='disconnect') {
                await click(cdp,toolbar,'Disconnect')
                await wait('port closed and size reset',async()=> {const s=await stats(cdp),c=await controls(cdp);return !s.active&&s.transfers.at(-1)?.closed&&c?.index===0&&!c.disabled&&c.startDisabled})
                evidence.disconnectReset128=true
                await click(cdp,toolbar,'Connect')
                await wait('reconnected synthetic port',async()=> (await stats(cdp)).opens.length===3)
                await wait('reconnected default128',async()=> (await controls(cdp))?.index===0)
                break
            }
            await fixture(cdp,'(f.release(),true)')
            await wait('acknowledged completion / reset128',async()=> {const c=await controls(cdp);return c?.index===0&&!c.disabled&&/Transfer acknowledged by receiver/.test(c.status)})
            const t=(await stats(cdp)).transfers.at(-1)
            assert.equal(t.complete,true);assert.equal(t.eot,1)
            assert.deepEqual(t.frames,mode==='crc'?[1024,128]:Array(9).fill(128))
            assert.equal(sha(Buffer.from(t.data.slice(0,payload.length))),evidence.fixturePayloadSha256)
            evidence[mode]={frames:t.frames,payloadSha256:evidence.fixturePayloadSha256,reset128:true}
        }
        // Keep all original five manual phases; explicitly arm only the two
        // normal terminal key sequences after the existing XMODEM tests.
        const priorManual=(await stats(cdp)).manualPhases
        assert.equal(priorManual.length,5);assert.ok(priorManual.every(m=>m.complete))
        await click(cdp,toolbar,'File transfer')
        await wait('normal focused serial textarea',()=>cdp.eval(`(()=>{const e=document.querySelector('serial-tab .xterm-helper-textarea');if(!e)return false;e.focus();return document.activeElement===e})()`))
        await fixture(cdp,`(f.beginManual('home-end',[[27,91,72],[27,91,70]]),true)`)
        for(const [i,k,v] of [[1,'Home',36],[2,'End',35]]){
            await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code:k,windowsVirtualKeyCode:v})
            await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,windowsVirtualKeyCode:v})
            await wait('normal serial '+k+' exact TX',async()=> (await stats(cdp)).manualPhases.at(-1)?.actual.length===i)
        }
        await fixture(cdp,'(f.endManual(),true)')
        const normalNav=(await stats(cdp)).manualPhases.at(-1)
        assert.deepEqual(normalNav.actual,[[27,91,72],[27,91,70]]);assert.ok(normalNav.complete)
        evidence.serialLogPresetGui.formTXBytes=0;evidence.serialLogPresetGui.ordinaryTerminalTXHex='1b5b481b5b46'
        evidence.intelligentCtrlC=await verifyIntelligentCtrlCNative(cdp,{fixture,stats,wait,click,run,evidenceDir,draftSafety:evidence.draftTextareaSafety});assert.ok(evidence.intelligentCtrlC.pass)
        await click(cdp,toolbar,'Disconnect')
        await wait('synthetic transport closed',async()=> !(await stats(cdp)).active)
        await click(cdp,'tab-header.active .buttons button','×')
        await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
        const final=await stats(cdp)
        assert.deepEqual(final.faults,[]);assert.equal(final.transfers.length,3);assert.equal(final.opens.length,3);assert.equal(final.manualPhases.length,7);assert.equal(final.manualPhases.filter(m=>!['home-end','intelligent-ctrlc'].includes(m.name)).length,5);assert.ok(final.manualPhases.some(m=>m.name==='intelligent-ctrlc'&&JSON.stringify(m.actual)==='[[3],[3]]'));assert.ok(final.manualPhases.every(m=>m.complete));assert.deepEqual(final.unexpectedTx,[])
        evidence.opens=final.opens;evidence.pass=true
        await fixture(cdp,'(f.dispose(),true)')
        if(evidenceDir)await writeFile(join(evidenceDir,'xmodem-1k-gui.json'),JSON.stringify(evidence,null,2))
        return evidence
    } catch(error) {
        evidence.pass=false;evidence.failure=String(error?.message??error).slice(0,300)
        try { evidence.peer=await stats(cdp) } catch {}
        if(evidenceDir) {
            await shot(cdp,evidenceDir,'xmodem-1k-gui-failure.png').catch(()=>undefined)
            await writeFile(join(evidenceDir,'xmodem-1k-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)
        }
        // Retain deny-by-default synthetic boundary until caller kills renderer.
        throw error
    } finally { clickTraceByCdp.delete(cdp);await unlink(file).catch(()=>undefined) }
}
