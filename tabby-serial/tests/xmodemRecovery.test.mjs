import { registerHooks } from 'node:module'
registerHooks({resolve(specifier, context, nextResolve) {return nextResolve(['./xmodemSender','./xmodemReceiver','./ymodemUpload','./ymodemReceive','./zmodemUpload','./zmodemReceive'].includes(specifier) ? specifier+'.ts' : specifier, context)}})
import test from 'node:test'
import assert from 'node:assert/strict'
const { XModemSender, makeFrame, crc16, SOH, STX, EOT, ACK, NAK, CAN, CRC_REQUEST, SUB } = await import('../src/xmodemSender.ts')
const { SerialXModemController } = await import('../src/xmodemSession.ts')
const tick = () => new Promise(r=>setImmediate(r))
const opts = {handshakeTimeoutMs:50,responseTimeoutMs:30,transportTimeoutMs:100,maxRetries:2,quietMs:1}
function fixture(handler, extra={}) {
    const sent=[]
    let sender
    sender = new XModemSender({...opts,...extra,write: async packet=>{sent.push([...packet]); await handler?.(packet,sender)}})
    return {sender,sent}
}
async function begin(f,data,mode=CRC_REQUEST) {
    const result=f.sender.send(Uint8Array.from(data))
    f.sender.receive(Uint8Array.of(mode))
    return result
}
test('CRC16 known vector',()=>assert.equal(crc16(Buffer.from('123456789')),0x31c3))
test('frame CRC exact padding, legitimate SUB',()=> {
    const frame=makeFrame(257,Uint8Array.of(0,255,SUB),'crc')
    assert.deepEqual([...frame.slice(0,6)],[SOH,1,254,0,255,SUB])
    assert.equal(frame.length,133)
    assert.ok(frame.slice(6,131).every(x=>x===SUB))
    assert.equal(frame[131]*256+frame[132],crc16(frame.slice(3,131)))
})
test('checksum exact',()=> {
    const frame=makeFrame(255,Uint8Array.of(0,255),'checksum')
    assert.equal(frame.length,132); assert.equal(frame[2],0)
    assert.equal(frame[131],(255+126*SUB)&255)
})
for(const mode of [CRC_REQUEST,NAK]) test('binary exact '+mode,async()=>{
    const source=Buffer.from(Array.from({length:513},(_,i)=>i%256))
    const f=fixture((p,s)=>s.receive(Uint8Array.of(ACK)))
    const r=await begin(f,source,mode)
    assert.equal(r.status,'success')
    assert.equal(r.bytesAcknowledged,513)
    assert.deepEqual(Buffer.from(f.sent.slice(0,-1).flatMap(p=>p.slice(3,131))).subarray(0,513),source)
    assert.deepEqual(f.sent.at(-1),[EOT])
})
test('zero-length file still needs EOT ACK',async()=>{
    const f=fixture((p,s)=>s.receive(Uint8Array.of(ACK)))
    assert.equal((await begin(f,[])).status,'success');assert.deepEqual(f.sent,[[EOT]])
})
test('sequence wrap',async()=>{
    const f=fixture((p,s)=>s.receive(Uint8Array.of(ACK)))
    assert.equal((await begin(f,Buffer.alloc(128*257))).status,'success')
    assert.equal(f.sent[254][1],255);assert.equal(f.sent[255][1],0);assert.equal(f.sent[256][1],1)
})
test('NAK retries byte-identical',async()=>{
    let n=0
    const f=fixture((p,s)=>s.receive(Uint8Array.of(n++===0?NAK:ACK)))
    assert.equal((await begin(f,[1,2,3])).status,'success'); assert.deepEqual(f.sent[0],f.sent[1])
})
test('EOT NAK then EOT ACK',async()=>{
    let count=0
    const f=fixture((p,s)=>s.receive(Uint8Array.of(p[0]===EOT&&++count===1?NAK:ACK)))
    assert.equal((await begin(f,[1])).status,'success');assert.deepEqual(f.sent.slice(-2),[[EOT],[EOT]])
})
test('EOT exhaustion not success',async()=>{
    const f=fixture((p,s)=>s.receive(Uint8Array.of(p[0]===SOH?ACK:NAK)))
    const r=await begin(f,[1])
    assert.equal(r.status,'failed');assert.deepEqual(f.sent.slice(1),[[EOT],[EOT],[EOT],[CAN,CAN]])
})
test('block retry bound',async()=>{
    const f=fixture((_,s)=>s.receive(Uint8Array.of(NAK)))
    assert.equal((await begin(f,[1])).status,'failed')
    assert.equal(f.sent.length,4);assert.deepEqual(f.sent.at(-1),[CAN,CAN])
})
test('noise does not extend handshake deadline',async()=>{
    const f=fixture(()=>{}, {handshakeTimeoutMs:20})
    const timer=setInterval(()=>f.sender.receive(Uint8Array.of(0x99)),1)
    try { assert.equal((await f.sender.send(Uint8Array.of(1))).status,'failed') } finally { clearInterval(timer) }
    assert.deepEqual(f.sent,[])
})
test('timeout and delayed ACK on retry',async()=>{
    let count=0
    const f=fixture((p,s)=>{if(++count===2||p[0]===EOT)setTimeout(()=>s.receive(Uint8Array.of(ACK)),5)})
    assert.equal((await begin(f,[1])).status,'success')
    assert.deepEqual(f.sent[0],f.sent[1])
})
test('remote cancel across chunks preserves prompt',async()=>{
    const f=fixture((p,s)=>{if(p[0]===SOH){assert.equal(s.receive(Uint8Array.of(CAN)),1);assert.equal(s.receive(Uint8Array.of(CAN,0x3e,0x20)),1)}})
    assert.equal((await begin(f,[1])).status,'remote-cancelled');assert.equal(f.sent.length,1)
})
for(const data of [[1],[]]) test('remote cancel before first frame '+data.length,async()=>{
    let release
    const f=fixture(()=>{}, {beforeFirstFrame:()=>new Promise(r=>release=r)})
    const result=begin(f,data);await tick()
    assert.equal(f.sender.receive(Uint8Array.of(CAN,CAN,0x3e,0x20)),2)
    release();assert.equal((await result).status,'remote-cancelled');assert.equal(f.sent.length,0)
})
test('stale ACK before first frame ignored',async()=>{
    let release
    const f=fixture(()=>{}, {beforeFirstFrame:()=>new Promise(r=>release=r)})
    const result=begin(f,[1]);await tick()
    f.sender.receive(Uint8Array.of(ACK));release()
    assert.equal((await result).status,'failed');assert.equal(f.sent.filter(p=>p[0]===SOH).length,3)
})
test('local cancel before first frame only sends CAN',async()=>{
    let release
    const f=fixture(()=>{}, {beforeFirstFrame:()=>new Promise(r=>release=r)})
    const result=begin(f,[1]);await tick();f.sender.cancel();release()
    assert.equal((await result).status,'cancelled');assert.deepEqual(f.sent,[[CAN,CAN]])
})
test('EOT ACK and normal prompt same chunk',async()=>{
    const f=fixture((p,s)=>assert.equal(s.receive(p[0]===EOT?Uint8Array.of(ACK,0x3e,0x20):Uint8Array.of(ACK)),1))
    assert.equal((await begin(f,[1])).status,'success')
})
test('local cancel prompt during cleanup',async()=>{
    const f=fixture((p,s)=>{
        if(p[0]===SOH)s.cancel()
        else assert.equal(s.receive(Uint8Array.of(CAN,ACK,0x3e,0x20)),2)
    })
    assert.equal((await begin(f,[1])).status,'cancelled')
})
test('remote cancel during acknowledged SOH drain prevents EOT',async()=>{
    const f=fixture((p,s)=>{s.receive(Uint8Array.of(ACK));s.receive(Uint8Array.of(CAN,CAN))})
    assert.equal((await begin(f,[1])).status,'remote-cancelled');assert.equal(f.sent.length,1)
})
test('transport failure requires close and does not send new frames',async()=>{
    const f=fixture(()=>{throw Error('io')})
    const result=await begin(f,[1]);assert.equal(result.status,'failed');assert.equal(result.requiresClose,true);assert.equal(f.sent.length,1)
})
test('transport stuck requires close',async()=>{
    const f=fixture(()=>new Promise(()=>{}),{transportTimeoutMs:5})
    assert.equal((await begin(f,[1])).requiresClose,true);assert.equal(f.sent.length,1)
})
test('controller owns ordinary input and splits ACK prompt',async()=>{
    const c=new SerialXModemController()
    const result=c.start(Uint8Array.of(0),{...opts,write:async p=>{
        const r=c.splitReceive(Buffer.from(p[0]===EOT?[ACK,62,32]:[ACK]))
        assert.deepEqual([...r.protocol],[ACK]);assert.deepEqual([...r.ordinary],p[0]===EOT?[62,32]:[])
    }})
    assert.equal(c.blocksOrdinaryInput,true)
    assert.deepEqual([...c.splitReceive(Buffer.from([CRC_REQUEST])).protocol],[CRC_REQUEST])
    assert.equal((await result).status,'success');assert.equal(c.blocksOrdinaryInput,false)
})
test('controller quarantine after transport failure',async()=>{
    const c=new SerialXModemController()
    const promise=c.start(Uint8Array.of(0),{...opts,write:async()=>{throw Error('io')}})
    c.splitReceive(Uint8Array.of(CRC_REQUEST));assert.equal((await promise).requiresClose,true)
    assert.equal(c.blocksOrdinaryInput,true);await assert.rejects(c.start(Uint8Array.of(0),{write:async()=>{}}))
})
test('controller disconnected stays quarantine',()=>{const c=new SerialXModemController();c.disconnected();assert.equal(c.blocksOrdinaryInput,true)})

test('local cancel after final ACK during drain never sends CAN into prompt', async()=>{
    const f=fixture((packet,s)=> {
        s.receive(Uint8Array.of(ACK))
        if(packet[0]===EOT)s.cancel()
    })
    assert.equal((await begin(f,[1])).status,'success')
    assert.deepEqual(f.sent.at(-1),[EOT])
})

test('cancel before receiver handshake sends zero bytes and preserves immediate prompt',async()=>{
    const f=fixture(()=>{})
    const p=f.sender.send(Uint8Array.of(1))
    f.sender.cancel()
    assert.equal(f.sender.receive(Uint8Array.of(62,32)),0)
    assert.equal((await p).status,'cancelled');assert.deepEqual(f.sent,[])
})
test('cancel synchronously after handshake sends CAN only',async()=>{
    const f=fixture(()=>{})
    const p=f.sender.send(Uint8Array.of(1))
    f.sender.receive(Uint8Array.of(CRC_REQUEST));f.sender.cancel()
    assert.equal((await p).status,'cancelled');assert.deepEqual(f.sent,[[CAN,CAN]])
})
test('early ACK with write/drain longer than response timeout succeeds',async()=>{
    const f=fixture(async (p,s)=>{
        await new Promise(r=>setTimeout(r,35))
        s.receive(Uint8Array.of(ACK))
        await new Promise(r=>setTimeout(r,5))
    },{responseTimeoutMs:10,transportTimeoutMs:100})
    assert.equal((await begin(f,[1,2,3])).status,'success')
    assert.equal(f.sent.length,2)
})
test('ACK after slow drain gets a full response deadline',async()=>{
    const f=fixture(async (p,s)=>{
        await new Promise(r=>setTimeout(r,40))
        setTimeout(()=>s.receive(Uint8Array.of(ACK)),5)
    },{responseTimeoutMs:15,transportTimeoutMs:100})
    assert.equal((await begin(f,[1,2,3])).status,'success')
    assert.equal(f.sent.length,2)
})
test('payload snapshotted before await',async()=>{
    const f=fixture((p,s)=>s.receive(Uint8Array.of(ACK)))
    const bytes=Uint8Array.of(1,2,3), result=f.sender.send(bytes)
    bytes.fill(255);f.sender.receive(Uint8Array.of(CRC_REQUEST))
    assert.equal((await result).status,'success')
    assert.deepEqual(f.sent[0].slice(3,6),[1,2,3])
})
test('successful retransmission quiet drops late duplicate ACK before next frame',async()=>{
    let count=0
    const f=fixture((p,s)=>{
        if(p[0]===SOH&&p[1]===1){
            if(++count===1)s.receive(Uint8Array.of(NAK))
            else {s.receive(Uint8Array.of(ACK));setTimeout(()=>s.receive(Uint8Array.of(ACK)),4)}
        }
        // Block 2 is deliberately unacknowledged.
    },{responseTimeoutMs:15,quietMs:12,maxRetries:1})
    assert.equal((await begin(f,Buffer.alloc(129))).status,'failed')
    assert.equal(f.sent.filter(p=>p[0]===SOH&&p[1]===2).length,2)
    assert.equal(f.sent.some(p=>p[0]===EOT),false)
})

test('local cancel overtaken by remote double CAN during prior drain sends zero bytes',async()=>{
    let release
    const f=fixture(()=>{}, {beforeFirstFrame:()=>new Promise(r=>release=r)})
    const result=begin(f,[1]);await tick()
    f.sender.cancel()
    assert.equal(f.sender.receive(Uint8Array.of(CAN)),1)
    assert.equal(f.sender.receive(Uint8Array.of(CAN,62,32)),1)
    release()
    assert.equal((await result).status,'remote-cancelled');assert.deepEqual(f.sent,[])
})
test('remote CAN echo after local CAN committed preserves local cancellation outcome',async()=>{
    const f=fixture((p,s)=>{
        if(p[0]===SOH)s.cancel()
        else if(p[0]===CAN)assert.equal(s.receive(Uint8Array.of(CAN,CAN,62,32)),2)
    })
    assert.equal((await begin(f,[1])).status,'cancelled')
    assert.deepEqual(f.sent.at(-1),[CAN,CAN])
})

test('local cancel overtaken by ordinary prompt during prior drain never sends CAN into shell',async()=>{
    let release
    const f=fixture(()=>{}, {beforeFirstFrame:()=>new Promise(r=>release=r)})
    const result=begin(f,[1]);await tick()
    f.sender.cancel()
    // The peer ended its receive mode without emitting a double CAN.
    // Once ordinary output has been returned, we must not commit protocol TX.
    assert.equal(f.sender.receive(Uint8Array.of(62,32)),0)
    assert.equal(f.sender.ownsReceive,false)
    release()
    assert.equal((await result).status,'cancelled')
    assert.deepEqual(f.sent,[])
})

test('1K CRC frame uses STX, full 1024-byte data checksum and sequence complement',()=>{
    const bytes=Buffer.from(Array.from({length:1024},(_,i)=>i&255))
    const frame=makeFrame(256,bytes,'crc',1024)
    assert.equal(frame.length,1029)
    assert.deepEqual([...frame.subarray(0,3)],[STX,0,255])
    assert.deepEqual(Buffer.from(frame.subarray(3,1027)),bytes)
    assert.equal(frame[1027]*256+frame[1028],crc16(bytes))
    assert.throws(()=>makeFrame(1,bytes,'checksum',1024),/requires CRC/)
})
test('opt-in 1K CRC retains 128-byte tail and advances only by acknowledged data',async()=>{
    const progress=[]
    const source=Buffer.alloc(2050,0xff)
    source[source.length-1]=SUB
    const f=fixture((_,s)=>s.receive(Uint8Array.of(ACK)),{blockSize:1024,onProgress:n=>progress.push(n)})
    assert.equal((await begin(f,source)).status,'success')
    assert.deepEqual(f.sent.map(p=>p[0]),[STX,STX,SOH,EOT])
    assert.deepEqual(f.sent.slice(0,-1).map(p=>p[1]),[1,2,3])
    assert.deepEqual(progress,[1024,2048,2050])
    const received=Buffer.concat(f.sent.slice(0,-1).map(p=>Buffer.from(p.slice(3,-2))))
    assert.deepEqual(received.subarray(0,source.length),source)
    assert.equal(received.length-source.length,126)
    assert.ok(received.subarray(source.length).every(b=>b===SUB))
})
test('1K selection with checksum handshake sends only compatible 128-byte frames',async()=>{
    const f=fixture((_,s)=>s.receive(Uint8Array.of(ACK)),{blockSize:1024})
    const source=Buffer.alloc(1025,0x5a)
    assert.equal((await begin(f,source,NAK)).status,'success')
    assert.equal(f.sent.filter(p=>p[0]===SOH).length,9)
    assert.ok(f.sent.slice(0,-1).every(p=>p.length===132))
    assert.equal(f.sent.some(p=>p[0]===STX),false)
})
test('1K receiver rejecting STX never silently changes size or commits payload progress',async()=>{
    const progress=[]
    const f=fixture((p,s)=>{if(p[0]===STX)s.receive(Uint8Array.of(NAK))},{blockSize:1024,onProgress:n=>progress.push(n)})
    const r=await begin(f,Buffer.alloc(1300,1))
    assert.equal(r.status,'failed')
    assert.equal(r.bytesAcknowledged,0)
    assert.deepEqual(progress,[])
    assert.deepEqual(f.sent.map(p=>p[0]),[STX,STX,STX,CAN])
    assert.deepEqual(f.sent[0],f.sent[1])
    assert.deepEqual(f.sent[1],f.sent[2])
    assert.deepEqual(f.sent.at(-1),[CAN,CAN])
})
