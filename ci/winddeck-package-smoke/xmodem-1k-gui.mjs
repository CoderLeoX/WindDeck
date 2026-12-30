// CI-only actual packaged Angular renderer, replacing ONLY the native serial
// binding with a bounded in-memory peer. Never invoke on a user machine.
// Source-level independent Python peer remains a separate mandatory gate.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile, unlink, readdir, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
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
        listCalls: 0, opens: [], active: null, transfers: [], faults: [],
        snapshot () {
            return { listCalls: this.listCalls, opens: this.opens, active: !!this.active, transfers: this.transfers, faults: this.faults }
        },
        begin (mode) {
            assert(this.active && !this.active.transfer, 'Synthetic port not ready')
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
            assert(!this.active, 'Synthetic port remains open')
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
async function click (cdp, sel, txt) {
    const expr=txt===undefined?`document.querySelector(${js(sel)})`:visible(sel,txt)
    const point=await wait(txt??sel,()=>cdp.eval(`(()=>{const e=${expr};if(!e||e.disabled||!e.getClientRects().length)return false;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||(!e.contains(h)&&!h.contains(e)))return false;return{x,y}})()`))
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})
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
export async function verifyXmodem1kGui(cdp,{configFile,evidenceDir}) {
    assert.equal(process.platform,'win32')
    assert.equal(process.env.GITHUB_ACTIONS,'true','Disposable CI only')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(configFile && samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
    assert.match(dirname(configFile),/[\\/]data-winddeck$/i)
    const initial=await readFile(configFile,'utf8')
    assert.ok(initial.includes(profile)&&!initial.includes(path),'Run after successful deny-only Ask fixture')
    const file=join(dirname(configFile),'WD-SYNTHETIC-XMODEM-1025.bin')
    const evidence={physicalSerialOpenTested:false,physicalSerialRxTxTested:false,syntheticNativeBoundary:true,fixturePayloadSha256:sha(payload)}
    await writeFile(file,payload,{flag:'wx'})
    try {
        assert.ok(await cdp.eval('('+installXmodemPeer.toString()+')('+[key,path,[...payload]].map(js).join(',')+')'))
        await click(cdp,'.workspace-toolbar button.workspace-action','Serial')
        await click(cdp,'selector-modal a.list-group-item .title',profile)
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
            const pos=await cdp.eval(`(()=>{const e=${timestamp};if(!e)return null;const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
            assert.ok(pos);await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mousePressed',button:'left',clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...pos,type:'mouseReleased',button:'left',clickCount:1})
        }
        await click(cdp,serialPane+' button','Start recording')
        const rawPath=await wait('zero-RX actual serial raw file',async()=>{try{const nn=(await readdir(serialLogDir)).filter(n=>n.endsWith('.raw'));if(nn.length!==1)return false;const p=join(serialLogDir,nn[0]);return (await stat(p)).size===0?p:false}catch{return false}})
        const serialRX=Buffer.from('WD_SERIAL_LOG_RX_A\r\nWD_SERIAL_LOG_RX_B\r\n')
        assert.ok(await fixture(cdp,`f.active.inject(${js([...serialRX])}),true`))
        await wait('ordinary exact serial RX disk bytes',async()=> (await readFile(rawPath)).equals(serialRX))
        const logPath=rawPath.replace(/\.raw$/,'.log')
        assert.ok((await readFile(logPath,'utf8')).includes('WD_SERIAL_LOG_RX_A'))
        assert.ok(await cdp.eval(`document.querySelector('serial-recording-panel')?.textContent.includes(${js(rawPath)})`),'serial raw path not shown')
        await shot(cdp,evidenceDir,'rc9-serial-recording-real-gui.png')
        await click(cdp,serialPane+' button','Stop recording and flush');await wait('ordinary serial flush status',()=>cdp.eval(`document.querySelector('serial-recording-panel [role=status]')?.textContent.includes('Stopped')`))
        assert.ok(await fixture(cdp,`f.active.inject(${js([...Buffer.from('WD_AFTER_STOP\r\n')])}),true`))
        await delay(250);assert.ok((await readFile(rawPath)).equals(serialRX),'serial recorder wrote after Stop')
        evidence.serialOrdinaryRecording={pass:true,zeroRXRaw:true,exactRawSHA256:sha(serialRX),bytes:serialRX.length,readableText:true,actualPathVisible:true,noFurtherWritesAfterStop:true,syntheticNativeBoundary:true,physicalCOM:false}
        const serialTraffic=()=>cdp.eval(`document.querySelector('.serial-traffic-status')?.textContent`)
        await wait('serial status physical configuration',async()=> (await serialTraffic())?.includes('115200 · 8N1 · No flow control'))
        const expectedRx=serialRX.length+Buffer.byteLength('WD_AFTER_STOP\r\n')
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
        await click(cdp,toolbar,'XMODEM')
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
                await wait('reconnected synthetic port',async()=> (await stats(cdp)).opens.length===2)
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
        await click(cdp,toolbar,'Disconnect')
        await wait('synthetic transport closed',async()=> !(await stats(cdp)).active)
        await click(cdp,'tab-header.active .buttons button','×')
        await wait('serial tab closed',()=>cdp.eval('!document.querySelector("serial-tab")'))
        const final=await stats(cdp)
        assert.deepEqual(final.faults,[]);assert.equal(final.transfers.length,3);assert.equal(final.opens.length,2)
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
    } finally { await unlink(file).catch(()=>undefined) }
}
