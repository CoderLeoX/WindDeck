import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
registerHooks({resolve(s,c,n){return n(s==='./xmodemSender'?s+'.ts':s,c)}})
const {ZModemUpload,zmodemMetadata,zmodemCRC32,zmodemHexHeader,zmodemBinaryHeader,zmodemDataPacket,zmodemEscape}=await import('../src/zmodemUpload.ts')
const u=(...v)=>Uint8Array.of(...v),txt=s=>new TextEncoder().encode(s),cat=(...v)=>Uint8Array.from(Buffer.concat(v.map(b=>Buffer.from(b))))
const init=0x23000000
// Independent bitwise CRC16, not the production helper.
function crc(b){let r=0;for(const x of b){r^=x<<8;for(let i=0;i<8;i++)r=((r<<1)^((r&0x8000)?0x1021:0))&0xffff}return r}
function hex(t,p=0){const b=u(t,p&255,p>>>8&255,p>>>16&255,p>>>24);const c=crc(b);return cat(txt('**'),u(24,66),txt(Buffer.from(cat(b,u(c>>>8,c&255))).toString('hex')),u(13,0x8a),t===3||t===8?u():u(17))}
function unescape(b){const out=[];for(let i=0;i<b.length;i++){let x=b[i];if(x===24){const y=b[++i];assert.notEqual(y,undefined);x=y===108?127:y===109?255:y^64}out.push(x)}return Uint8Array.from(out)}
const payload=Uint8Array.from({length:4097},(_,i)=>(i*71+13)&255)
const metaHeader=width=>zmodemBinaryHeader(4,0x01070000,width)
const metadata=zmodemMetadata('owned.bin',payload.length)
const frame=(start,end,width=32)=>cat(zmodemBinaryHeader(10,start,width),zmodemDataPacket(payload.subarray(start,end),width))
const file=width=>cat(metaHeader(width),zmodemDataPacket(metadata,width))
const eof=()=>zmodemHexHeader(11,payload.length)
const fin=()=>zmodemHexHeader(8)
const oo=txt('OO')
const fragments=(b)=>Array.from(b,x=>u(x))
const normal=(width=32)=>[[file(width),hex(9)],...[0,1024,2048,3072,4096].map(pos=>[frame(pos,Math.min(pos+1024,payload.length),width),hex(3,Math.min(pos+1024,payload.length))]),[eof(),hex(1,init)],[fin(),hex(8)],[oo,null]]
const pause=()=>new Promise(r=>setImmediate(r))
async function scripted(steps,opts={},initial=hex(1,init),data=payload){
 let tx=[],i=0,sender
 sender=new ZModemUpload({responseTimeoutMs:60,transportTimeoutMs:100,handshakeTimeoutMs:80,maxDurationMs:500,...opts,write:async bytes=>{
   tx.push(bytes.slice());const item=steps[i++];assert.ok(item,'unexpected TX '+i);assert.deepEqual(bytes,item[0])
   const response=item[1]
   if(typeof response==='function'){await response(sender);return}
   for(const p of Array.isArray(response)?response:[response])if(p)assert.equal(sender.receive(p),p.length)
 }})
 assert.equal(sender.receive(hex(1,init)),0)
 const promise=sender.send('owned.bin',data)
 await pause()
 for(const p of Array.isArray(initial)?initial:[initial])if(p)sender.receive(p)
 const result=await promise;assert.equal(i,steps.length);return {sender,result,tx}
}
const success=r=>{assert.equal(r.result.status,'success',r.result.error);assert.equal(r.result.acknowledged,payload.length);assert.equal(r.result.requiresClose,false);assert.equal(r.sender.receive(txt('ordinary after success')),0)}
const failure=(r,re)=>{assert.notEqual(r.result.status,'success');assert.match(r.result.error,re);assert.equal(r.result.requiresClose,true);assert.equal(r.sender.receive(u(24,42,42)),3)}
test('reference CRC16/32, all 256 bytes escape, strict metadata, prearm inert',async()=>{
 assert.equal(crc(txt('123456789')),0x31c3);assert.equal(zmodemCRC32(txt('123456789')),0xcbf43926);assert.deepEqual(zmodemHexHeader(1,init),cat(txt('**'),u(24,66),txt('0100000023be50'),u(13,10,17)))
 const all=Uint8Array.from({length:256},(_,i)=>i);assert.deepEqual(unescape(zmodemEscape(all)),all)
 assert.equal(Buffer.from(metadata).toString(),'owned.bin\0'+'4097 0 0 0\0')
 assert.throws(()=>zmodemMetadata('../evil',1));assert.throws(()=>zmodemMetadata('CON.bin',1));assert.throws(()=>zmodemMetadata('ok.bin',64*1024*1024+1))
 let tx=0;const s=new ZModemUpload({write:async()=>{tx++}});assert.equal(s.receive(hex(1,init)),0);s.cancel();assert.equal(tx,0)
})
test('actual CRC32 and CRC16 segmented upload, fragmented headers, exact terminal prompt after success',async()=>{
 success(await scripted(normal(),{},fragments(hex(1,init))))
 success(await scripted(normal(16),{crc16Only:true}))
 success(await scripted(normal(16),{},hex(1,0x03000000)))
})
test('repeated actual rewind positions, last ZRPOS equals end, duplicate old ACK bounded',async()=>{
 const steps=[[file(32),hex(9)],[frame(0,1024),hex(3,1024)],[frame(1024,2048),hex(9,1024)],[frame(1024,2048),hex(9,1024)],
 [frame(1024,2048),cat(hex(3,1024),hex(3,2048))],[frame(2048,3072),hex(3,3072)],[frame(3072,4096),hex(3,4096)],[frame(4096,4097),hex(9,4097)],[eof(),hex(1,init)],[fin(),hex(8)],[oo,null]]
 const progress=[];success(await scripted(steps,{onProgress:n=>progress.push(n)}));assert.ok(progress.includes(1024));assert.equal(progress.at(-1),4097)
 // Old ACK coalesced after accepted response belongs to old epoch and is discarded.
 const old=normal();old[1]=[frame(0,1024),cat(hex(3,1024),hex(3,1024))];success(await scripted(old))
})
test('new post-drain initial receiver response; pending/pre-drain raw RX not replayed',async()=>{
 let release,s,tx=0;const gate=new Promise(r=>{release=r})
 s=new ZModemUpload({beforeFirstFrame:()=>gate,write:async()=>{tx++},handshakeTimeoutMs:20,maxDurationMs:200})
 const p=s.send('owned.bin',payload);await pause();assert.equal(s.receive(hex(1,init)),0);release()
 const r=await p;assert.equal(r.status,'failed');assert.match(r.error,/response timed out/);assert.equal(tx,0)
})
test('initial remote nonzero resume, unsafe protocol command, wrong CRC, protect/skip stop before data',async()=>{
 failure(await scripted([[file(32),hex(9,1)]]),/nonzero/)
 failure(await scripted([],{},hex(18)),/manually started/)
 const bad=hex(1,init);bad[17]^=1;failure(await scripted([],{},bad),/CRC|Malformed/)
 failure(await scripted([[file(32),hex(5)]]),/skipped\/protected/)
})
test('forward/partial ACK, out-of-range and unsigned offset, invalid EOF/FIN',async()=>{
 for(const h of [hex(3,1),hex(3,1025),hex(9,1025),hex(9,0xffffffff)])failure(await scripted([[file(32),hex(9)],[frame(0,1024),h]]),/acknowledgement|rewind/)
 const badEOF=normal().slice(0,-3);badEOF.push([eof(),hex(9,4098)]);failure(await scripted(badEOF),/EOF/)
 const badFIN=normal().slice(0,-2);badFIN.push([fin(),hex(8,1)]);failure(await scripted(badFIN),/finish/)
})
test('queued future response and partial old framing cannot advance a new epoch',async()=>{
 failure(await scripted([[file(32),cat(hex(9),hex(3,1024))]]),/Unexpected queued/)
 failure(await scripted([[file(32),cat(hex(9),u(42))]]),/partial response/)
 failure(await scripted([[file(32),cat(hex(9),hex(9),hex(9),hex(9),hex(9),hex(9))]]),/overflow/)
})
test('valid old ack only, stale storm and retry limits are bounded',async()=>{
 const stale=cat(...Array.from({length:4},()=>hex(3,1024)))
 failure(await scripted([[file(32),hex(9)],[frame(0,1024),hex(3,1024)],[frame(1024,2048),stale]],{maxRetries:2}),/stale response limit/)
 failure(await scripted([[file(32),hex(9)],[frame(0,1024),hex(9)],[frame(0,1024),hex(9)]],{maxRetries:1}),/recovery limit/)
})
test('remote fragmented five CAN, bounded receiver noise, handshake timeout',async()=>{
 failure(await scripted([[file(32),[u(24),u(24,24),u(24,24)]]]),/remote-cancelled/)
 failure(await scripted([],{},new Uint8Array(5000)),/noise limit/)
 failure(await scripted([],{},null),/response timed out/)
})
test('cancel/disconnect/native write failure/final response lost sends no further bytes',async()=>{
 for(const stop of ['cancel','disconnected'])failure(await scripted([[file(32),s=>s[stop]()]]),/cancelled|disconnected/)
 failure(await scripted([[file(32),()=>{throw Error('partial native write')}]]),/partial native write/)
 failure(await scripted(normal().slice(0,-1).map((x,i,a)=>i===a.length-1?[fin(),null]:x)),/response timed out/)
})
test('final native OO drain: plain prompt ordinary, protocol/mixed/fragmented marker quarantined and failure',async()=>{
 const plan=normal().slice(0,-1)
 success(await scripted([...plan,[oo,s=>assert.equal(s.receive(txt('> ')),0)]]))
 for(const bad of [u(42),u(24),hex(8),cat(txt('> '),hex(8))]){
   failure(await scripted([...plan,[oo,s=>{assert.equal(s.receive(txt('plain')),0);assert.equal(s.receive(bad),bad.length);assert.equal(s.receive(txt('late')),4)}]]),/framing during final/)
 }
 failure(await scripted([...plan,[oo,s=>s.cancel()]]),/cancelled/)
 failure(await scripted([...plan,[oo,()=>{throw Error('native OO drain failed')}]]),/native OO drain failed/)
})
test('full file cap validation and fixed packet bound',()=>{
 assert.ok(zmodemMetadata('owned.bin',64*1024*1024).length<128);assert.throws(()=>zmodemMetadata('owned.bin',64*1024*1024+1))
 const worst=new Uint8Array(1024);assert.ok(zmodemDataPacket(worst,32).length<=2059);assert.throws(()=>zmodemDataPacket(new Uint8Array(1025),32))
})
