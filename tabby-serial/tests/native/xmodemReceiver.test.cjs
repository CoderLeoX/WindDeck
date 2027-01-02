const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const load = (name, dependencies = {}) => {
    const filename = path.join(__dirname, '../../src', name+'.ts')
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
    const module = { exports: {} }
    new Function('require', 'module', 'exports', code)(n => dependencies[n] ?? require(n), module, module.exports)
    return module.exports
}
const sender = load('xmodemSender')
const { XModemSender, makeFrame, ACK, NAK, CRC_REQUEST, EOT, CAN, SOH, STX } = sender
const { XModemReceiver } = load('xmodemReceiver', { './xmodemSender': sender })
const sleep = ms => new Promise(r => setTimeout(r, ms))
const until = async condition => {
    for (let n=0; n<100; n++) { if(condition())return; await sleep(2) }
    throw Error('control not received')
}
for (const [mode, size, blockSize] of [['crc', 32905, 128], ['crc', 263111, 1024], ['checksum', 513, 1024]]) {
    test('production sender/receiver pair preserves padded bytes, '+mode+' '+size,async () => {
        const src = Buffer.from(Array.from({length:size}, (_,i)=>(i*31+7)%256))
        const controls = [], progress = []
        let tx, rx
        tx = new XModemSender({ blockSize, write: async packet => {
            // Native RX can split anywhere, including immediately after header.
            for(let i=0;i<packet.length;i+=17)assert.equal(rx.receive(packet.subarray(i,i+17)),Math.min(17,packet.length-i))
        }})
        rx = new XModemReceiver({ mode, write: async bytes => { controls.push(...bytes); tx.receive(bytes) }, onProgress: p => progress.push(p) })
        const transfer = tx.send(src)
        const received = await rx.download()
        const sent = await transfer
        assert.equal(received.status,'success',JSON.stringify(received))
        assert.equal(sent.status,'success',JSON.stringify(sent))
        assert.deepEqual(Buffer.from(received.bytes.subarray(0,size)),src)
        assert.equal(received.bytes.length, Math.ceil(size/128)*128)
        assert.ok(received.bytes.subarray(size).every(b=>b===0x1a))
        assert.equal(progress.at(-1),received.bytes.length)
        assert.equal(controls[0],mode==='crc'?CRC_REQUEST:NAK)
    })
}
const fixture = (options = {}) => {
    const controls=[], rx = new XModemReceiver({ responseTimeoutMs:100, maxRetries:3, write: async bytes=>controls.push(...bytes), ...options })
    const result = rx.download()
    const next = async (byte, index)=> { await until(()=>controls.length>index);assert.equal(controls[index],byte) }
    return { controls,rx,result,next }
}
test('invalid CRC and wrong sequence NAK; exact duplicate ACK without duplicated payload; suffix preserved', async () => {
    const f=fixture(); await f.next(CRC_REQUEST,0)
    const frame=makeFrame(1,Uint8Array.of(5),'crc')
    const bad=Uint8Array.from(frame);bad[10]^=1
    f.rx.receive(bad);await f.next(NAK,1)
    f.rx.receive(makeFrame(2,Uint8Array.of(7),'crc'));await f.next(NAK,2)
    f.rx.receive(frame);await f.next(ACK,3)
    f.rx.receive(frame);await f.next(ACK,4)
    const conflicting=makeFrame(1,Uint8Array.of(6),'crc')
    f.rx.receive(conflicting);await f.next(NAK,5)
    const second=makeFrame(2,Uint8Array.of(7),'crc')
    f.rx.receive(second);await f.next(ACK,6)
    assert.equal(f.rx.receive(Uint8Array.of(EOT,62,32)),1)
    const r=await f.result;assert.equal(r.status,'success');assert.equal(r.bytes.length,256)
    assert.equal(r.bytes[0],5);assert.equal(r.bytes[128],7);await f.next(ACK,7)
})
test('EOT after invalid frame is a failure, never ACKs a truncated file',async()=>{
    const f=fixture();await f.next(CRC_REQUEST,0)
    const bad=makeFrame(2,Uint8Array.of(0),'crc')
    f.rx.receive(bad);await f.next(NAK,1);f.rx.receive(Uint8Array.of(EOT))
    const r=await f.result;assert.equal(r.status,'failed');assert.equal(r.requiresClose,true);assert.deepEqual(f.controls,[CRC_REQUEST,NAK])
})
test('CAN CAN stops remotely and leaves prompt untouched',async()=>{
    const f=fixture();await f.next(CRC_REQUEST,0)
    assert.equal(f.rx.receive(Uint8Array.of(CAN)),1)
    assert.equal(f.rx.receive(Uint8Array.of(CAN,62,32)),1)
    const r=await f.result;assert.equal(r.status,'remote-cancelled');assert.equal(r.requiresClose,false);assert.deepEqual(f.controls,[CRC_REQUEST])
})
test('local cancel and disconnect are quarantined; no new controls',async()=>{
    for(const action of ['cancel','disconnected']){
        const f=fixture();await f.next(CRC_REQUEST,0);f.rx[action]()
        const r=await f.result;assert.equal(r.status,action==='cancel'?'cancelled':'failed');assert.equal(r.requiresClose,true);assert.deepEqual(f.controls,[CRC_REQUEST])
    }
})
test('size bound refuses a frame before acknowledging it',async()=>{
    const f=fixture({maxBytes:128});await f.next(CRC_REQUEST,0)
    f.rx.receive(makeFrame(1,Uint8Array.of(1),'crc',1024));const r=await f.result
    assert.equal(r.status,'failed');assert.match(r.error,/size limit/);assert.deepEqual(f.controls,[CRC_REQUEST])
})
test('partial frame timeout quarantines late binary CAN/EOT, never ACKs or returns data',async()=>{
    const f=fixture({responseTimeoutMs:20});await f.next(CRC_REQUEST,0)
    const frame=makeFrame(1,Uint8Array.of(5, CAN, CAN, EOT),'crc')
    f.rx.receive(frame.subarray(0,4))
    const r=await f.result;assert.equal(r.status,'failed');assert.equal(r.requiresClose,true)
    assert.match(r.error,/Incomplete XMODEM frame timed out/)
    assert.equal(f.rx.receive(frame.subarray(4)),0)
    assert.deepEqual(f.controls,[CRC_REQUEST]);assert.equal('bytes' in r,false)
})
test('retry budget and transport timeout terminate without data',async()=>{
    const f=fixture({responseTimeoutMs:5,maxRetries:1});const r=await f.result
    assert.equal(r.status,'failed');assert.match(r.error,/retries exhausted/);assert.deepEqual(f.controls,[CRC_REQUEST,CRC_REQUEST])
    const hang=new XModemReceiver({transportTimeoutMs:5,write:()=>new Promise(()=>{})})
    const timed=await hang.download();assert.equal(timed.status,'failed');assert.equal(timed.requiresClose,true)
})
test('remote CAN during stuck control write still requires stream closure',async()=>{
    let writing=false
    const rx=new XModemReceiver({transportTimeoutMs:20,write:()=>{writing=true;return new Promise(()=>{})}})
    const result=rx.download();await until(()=>writing)
    assert.equal(rx.receive(Uint8Array.of(CAN,CAN,62)),2)
    const r=await result;assert.equal(r.status,'remote-cancelled');assert.equal(r.requiresClose,true)
})

test('out-of-order EOT in same native chunk never writes ACK/NAK into restored shell',async()=>{
    const f=fixture();await f.next(CRC_REQUEST,0)
    const frame=makeFrame(1,Uint8Array.of(9),'crc')
    const chunk=Buffer.concat([Buffer.from(frame),Buffer.from([EOT,62,32])])
    assert.equal(f.rx.receive(chunk),chunk.length)
    const r=await f.result;assert.equal(r.status,'failed');assert.equal(r.requiresClose,true)
    assert.deepEqual(f.controls,[CRC_REQUEST]);assert.equal('bytes' in r,false)
})
test('EOT in a microtask before frame ACK commit quarantines: no ACK, no successful data',async()=>{
    const f=fixture();await f.next(CRC_REQUEST,0)
    f.rx.receive(makeFrame(1,Uint8Array.of(42),'crc'))
    let consumed
    queueMicrotask(()=>{consumed=f.rx.receive(Uint8Array.of(EOT,62,32))})
    const r=await f.result
    assert.equal(consumed,3);assert.equal(r.status,'failed');assert.equal(r.requiresClose,true)
    assert.deepEqual(f.controls,[CRC_REQUEST]);assert.equal('bytes' in r,false)
})
test('remote CAN during a committed but undrained ACK quarantines even if drain resolves',async()=>{
    const controls=[];let release
    const rx=new XModemReceiver({responseTimeoutMs:100,write:async bytes=>{
        controls.push(...bytes)
        if(bytes[0]===ACK)await new Promise(r=>release=r)
    }})
    const result=rx.download();await until(()=>controls.length===1)
    rx.receive(makeFrame(1,Uint8Array.of(7),'crc'));await until(()=>!!release)
    rx.receive(Uint8Array.of(CAN,CAN,62,32));assert.equal(rx.receiveQuarantined,true)
    release();const r=await result
    assert.equal(r.status,'remote-cancelled');assert.equal(r.requiresClose,true)
    assert.deepEqual(controls,[CRC_REQUEST,ACK]);assert.equal('bytes' in r,false)
})
test('local cancellation during final EOT ACK drain holds stream closed and suppresses data result',async()=>{
    const controls=[];let release
    const rx=new XModemReceiver({responseTimeoutMs:100,write:async bytes=>{
        controls.push(...bytes)
        if(controls.length===3)await new Promise(r=>release=r)
    }})
    const result=rx.download();await until(()=>controls.length===1)
    rx.receive(makeFrame(1,Uint8Array.of(11),'crc'));await until(()=>controls.length===2)
    rx.receive(Uint8Array.of(EOT));await until(()=>!!release)
    assert.equal(rx.ownsReceive,false);rx.cancel();assert.equal(rx.receiveQuarantined,true)
    release();const r=await result
    assert.equal(r.status,'cancelled');assert.equal(r.requiresClose,true);assert.equal('bytes' in r,false)
    assert.deepEqual(controls,[CRC_REQUEST,ACK,ACK])
})
test('damaged prior duplicate may recover only with exact retransmission, without resetting retry budget',async()=>{
    for(const failure of ['damaged-prior','damaged-new','conflicting-prior','retry-limit']){
        const f=fixture(failure==='retry-limit'?{maxRetries:1}:{})
        await f.next(CRC_REQUEST,0)
        const first=makeFrame(1,Uint8Array.of(5),'crc')
        f.rx.receive(first);await f.next(ACK,1)
        const bad=failure==='damaged-new'?makeFrame(2,Uint8Array.of(6),'crc'):failure==='conflicting-prior'?makeFrame(1,Uint8Array.of(6),'crc'):Uint8Array.from(first)
        if(failure!=='conflicting-prior')bad[4]^=1
        f.rx.receive(bad);await f.next(NAK,2)
        f.rx.receive(first)
        if(failure==='retry-limit'){
            const r=await f.result;assert.equal(r.status,'failed');assert.equal(r.requiresClose,true)
            assert.deepEqual(f.controls,[CRC_REQUEST,ACK,NAK]);continue
        }
        await f.next(ACK,3);f.rx.receive(Uint8Array.of(EOT));const r=await f.result
        if(failure==='damaged-prior'){
            assert.equal(r.status,'success');assert.equal(r.bytes.length,128);assert.deepEqual(r.bytes,first.subarray(3,131));assert.deepEqual(f.controls,[CRC_REQUEST,ACK,NAK,ACK,ACK])
        }else{
            assert.equal(r.status,'failed');assert.equal(r.requiresClose,true);assert.equal('bytes' in r,false);assert.deepEqual(f.controls,[CRC_REQUEST,ACK,NAK,ACK])
        }
    }
})
test('controller quarantine spans terminal-parser transition through final ACK drain',async()=>{
    const {SerialXModemController}=load('xmodemSession',{'./xmodemSender':sender,'./xmodemReceiver':{XModemReceiver},'./ymodemUpload':load('ymodemUpload',{'./xmodemSender':sender}),'./ymodemReceive':load('ymodemReceive',{'./xmodemSender':sender}),'./zmodemReceive':load('zmodemReceive',{'./xmodemSender':sender,'./zmodemUpload':load('zmodemUpload',{'./xmodemSender':sender})}),'./zmodemUpload':load('zmodemUpload',{'./xmodemSender':sender})})
    const c=new SerialXModemController(),controls=[];let release
    const result=c.receiveFile({responseTimeoutMs:100,write:async b=>{
        controls.push(...b);if(controls.length===3)await new Promise(r=>release=r)
    }})
    await until(()=>controls.length===1);c.splitReceive(makeFrame(1,Uint8Array.of(1),'crc'));await until(()=>controls.length===2)
    c.splitReceive(Uint8Array.of(EOT));await until(()=>!!release);assert.equal(c.active,true)
    c.cancel();const suffix=c.splitReceive(Uint8Array.of(62,32));assert.equal(suffix.ordinary.length,0)
    release();const r=await result;assert.equal(r.status,'cancelled');assert.equal(r.requiresClose,true);assert.equal('bytes' in r,false)
    assert.equal(c.active,false);assert.equal(c.blocksOrdinaryInput,true)
})
test('late frame at response-timeout boundary is quarantined before retry write commit',async()=>{
    const controls=[],frame=makeFrame(1,Uint8Array.of(2),'crc')
    const realTimeout=global.setTimeout
    const rx=new XModemReceiver({responseTimeoutMs:13,write:async b=>controls.push(...b)})
    let injected=false
    global.setTimeout=(fn,ms,...args)=>realTimeout(()=>{
        fn(...args)
        if(ms===13&&!injected){injected=true;queueMicrotask(()=>rx.receive(frame))}
    },ms)
    try{
        const r=await rx.download();assert.equal(injected,true);assert.equal(r.status,'failed');assert.equal(r.requiresClose,true)
        assert.deepEqual(controls,[CRC_REQUEST]);assert.equal('bytes' in r,false)
    }finally{global.setTimeout=realTimeout}
})
test('frame before initial handshake commit does not trigger a control write or result',async()=>{
    const controls=[];const rx=new XModemReceiver({write:async b=>controls.push(...b)})
    const result=rx.download();rx.receive(makeFrame(1,Uint8Array.of(1),'crc'))
    const r=await result;assert.equal(r.status,'failed');assert.equal(r.requiresClose,true)
    assert.deepEqual(controls,[]);assert.equal('bytes' in r,false)
})
