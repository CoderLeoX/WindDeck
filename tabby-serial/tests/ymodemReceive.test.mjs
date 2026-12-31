import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
registerHooks({resolve(s,c,n){return n(s==='./xmodemSender'?s+'.ts':s,c)}})
const {YModemReceive}=await import('../src/ymodemReceive.ts')
const {crc16,makeFrame,SOH,STX,EOT,ACK,NAK,CAN,CRC_REQUEST:C}=await import('../src/xmodemSender.ts')
const CAP=64*1024*1024,frame=(seq,data,size=128)=>makeFrame(seq,data,'crc',size)
const u=(...x)=>Uint8Array.of(...x),txt=s=>new TextEncoder().encode(s),concat=(...x)=>Uint8Array.from(Buffer.concat(x.map(y=>Buffer.from(y))))
const meta=(name='sample.bin',size='5',suffix=0)=>{const p=new Uint8Array(128);p.set(txt(name+'\0'+size+' 0 0 0'));p[126]=suffix>>8;p[127]=suffix&255;return frame(0,p)}
const blank=(legacy=0)=>{const p=new Uint8Array(128);p[126]=legacy>>8;p[127]=legacy&255;return frame(0,p)}
const content=u(0,0x04,0x18,0x18,0xff),data=frame(1,content)
const corrupt=p=>{const b=Uint8Array.from(p);b[4]^=1;return b}
const endPlan=(trailer=blank())=>[[[ACK],u(EOT)],[[NAK],u(EOT)],[[ACK,C],trailer],[[ACK],null]]
async function scripted(plan,opts={}){
 let rx,tx=[],i=0
 rx=new YModemReceive({responseTimeoutMs:20,transportTimeoutMs:30,maxRetries:3,...opts,write:async b=>{
  tx.push(Array.from(b));const item=plan[i++];assert.ok(item,'unexpected TX '+Array.from(b));assert.deepEqual(Array.from(b),item[0]);const payload=item[1]
  if(typeof payload==='function')return payload(rx)
  for(const p of Array.isArray(payload)?payload:[payload])if(p)assert.equal(rx.receive(p),p.length)
 }})
 const result=await rx.download();assert.equal(i,plan.length,'missing expected TX')
 return {rx,result,tx}
}
const success=r=>{assert.equal(r.result.status,'success',r.result.error);assert.deepEqual(r.result.bytes,content);assert.equal(r.result.requiresClose,false);assert.equal(r.rx.receive(txt('ordinary after success')),0)}
const failed=(r,match)=>{assert.notEqual(r.result.status,'success');assert.match(r.result.error,new RegExp(match.source,match.flags.includes('i')?match.flags:match.flags+'i'));assert.equal(r.result.bytes,undefined);assert.equal(r.result.requiresClose,true);assert.equal(r.rx.receive(u(EOT,SOH,CAN,CAN)),4)}
test('CRC reference, unarmed RX untouched, no automatic writes',async()=>{
 assert.equal(crc16(txt('123456789')),0x31c3);let tx=0;const rx=new YModemReceive({write:async()=>{tx++}})
 assert.equal(rx.receive(concat(meta(),u(EOT,CAN,CAN))),0);rx.cancel();assert.equal(tx,0)
})
test('explicit fragmented header/data, native-style final legacy suffix, exact declared bytes',async()=>{
 const h=meta('sample.bin','5',1);const r=await scripted([[[C],[h.subarray(0,3),h.subarray(3)]],[[ACK,C],[data.subarray(0,7),data.subarray(7)]],...endPlan(blank(0xabcd))]);success(r)
})
test('header/data CRC retry, exact duplicate idempotent, no extra progress',async()=>{
 const h=meta(),p=[];const r=await scripted([[[C],corrupt(h)],[[NAK],h],[[ACK,C],h],[[ACK,C],corrupt(data)],[[NAK],data],[[ACK],data],...endPlan()],{onProgress:n=>p.push(n)});success(r);assert.deepEqual(p,[5])
})
test('bad final CRC retried before final ACK',async()=>{
 const r=await scripted([[[C],meta()],[[ACK,C],data],[[ACK],u(EOT)],[[NAK],u(EOT)],[[ACK,C],corrupt(blank())],[[NAK],blank()],[[ACK],null]]);success(r)
})
test('metadata requires safe basename, exact nonzero capped size and valid legacy suffix',async()=>{
 for(const [h,re] of [[meta('../evil.bin'),/unsafe or unsupported remote filename/],[meta('C:\\evil.bin'),/unsafe or unsupported remote filename/],[meta('CON.txt'),/unsafe or unsupported remote filename/],[meta('f','0'),/size limit/],[meta('f','n/a'),/length/],[meta('f',String(CAP+1)),/size limit/],[meta('f','5',2),/record count/]]){
  failed(await scripted([[[C],h]]),re)
 }
 failed(await scripted([[[C],meta('f','5')]],{maxBytes:4}),/size limit/)
})
test('premature EOT and unresolved corrupt frame never finalize',async()=>{
 failed(await scripted([[[C],meta()],[[ACK,C],u(EOT)]]),/premature/)
 failed(await scripted([[[C],meta()],[[ACK,C],corrupt(data)],[[NAK],u(EOT)]]),/unresolved/)
})
test('extra data beyond exact length rejected, and nonempty second file never accepted',async()=>{
 failed(await scripted([[[C],meta()],[[ACK,C],data],[[ACK],frame(2,u(1))]]),/extra YMODEM data/)
 failed(await scripted([[[C],meta()],[[ACK,C],data],[[ACK],u(EOT)],[[NAK],u(EOT)],[[ACK,C],meta('second.bin')]]),/batch/)
})
test('partial binary frame containing CAN/EOT cannot masquerade as terminal acknowledgement',async()=>{
 failed(await scripted([[[C],meta()],[[ACK,C],data.subarray(0,9)]]),/incomplete YMODEM frame timed out/)
})
test('coalesced two frames before control committed is fail closed',async()=>{
 failed(await scripted([[[C],concat(meta(),data)]]),/protocol order/)
})
test('duplicate metadata after lost ACK+C and repeated EOT after lost ACK+C bounded',async()=>{
 const h=meta();const r=await scripted([[[C],h],[[ACK,C],h],[[ACK,C],data],[[ACK],u(EOT)],[[NAK],u(EOT)],[[ACK,C],u(EOT)],[[ACK,C],blank()],[[ACK],null]]);success(r)
})
test('remote double CAN outside packet quarantines with no extra TX',async()=>{
 const r=await scripted([[[C],meta()],[[ACK,C],u(CAN,CAN)]]);failed(r,/remote-cancelled/);assert.equal(r.result.status,'remote-cancelled')
})
test('local Cancel before committed handshake yields zero TX',async()=>{
 let tx=0;const rx=new YModemReceive({write:async()=>{tx++}});const p=rx.download();rx.cancel();const r=await p;assert.equal(r.status,'cancelled');assert.equal(tx,0);assert.equal(r.requiresClose,true)
})
test('active Cancel and disconnect during final ACK drain reject finalization, no more TX',async()=>{
 for(const why of ['cancel','disconnected']){
  const r=await scripted([[[C],meta()],[[ACK,C],data],[[ACK],u(EOT)],[[NAK],u(EOT)],[[ACK,C],blank()],[[ACK],async rx=>{rx[why]();await Promise.resolve()}]])
  failed(r,/cancelled|disconnected/)
 }
})
test('bounded transport deadline, no more TX while committed drain is held',async()=>{
 let writes=0;const rx=new YModemReceive({transportTimeoutMs:5,responseTimeoutMs:10,write:()=>{writes++;return new Promise(()=>{})}});const r=await rx.download();assert.equal(r.status,'failed');assert.match(r.error,/drain timed out/i);assert.equal(writes,1);assert.equal(rx.receive(u(EOT)),1)
})
test('bounded total deadline and retry limit',async()=>{
 let writes=[];const rx=new YModemReceive({maxDurationMs:8,responseTimeoutMs:50,transportTimeoutMs:50,write:async()=>{writes.push(performance.now())}});const r=await rx.download();assert.equal(r.status,'failed');assert.match(r.error,/total deadline/i);assert.ok(writes.length>=1&&writes.length<=2&&writes.every(at=>at<=rx.deadline+0.5),'no post-deadline TX')
 failed(await scripted([[[C],meta()],[[ACK,C],corrupt(data)],[[NAK],corrupt(data)],[[NAK],corrupt(data)],[[NAK],corrupt(data)]]),/retry limit/)
})

test('cancellation while previously queued ordinary writes drain sends zero initial control',async()=>{
 let release,writes=0;const rx=new YModemReceive({beforeInitialControl:()=>new Promise(r=>{release=r}),write:async()=>{writes++}});const p=rx.download();await new Promise(r=>setImmediate(r));assert.equal(typeof release,'function');rx.cancel();release();const r=await p;assert.equal(r.status,'cancelled');assert.equal(writes,0);assert.equal(rx.receive(u(EOT,CAN)),2)
})

test('real allocation uses one capped declared-length buffer, rejects over-cap before allocation',async()=>{
 let bytesAtMetadata=0,rx
 // Frames are synthesized before the baseline so the measurement isolates
 // the actual receiver allocation rather than the test packet.
 const good=meta('large.bin',String(CAP)),bad=meta('large.bin',String(CAP+1))
 global.gc?.()
 const before=process.memoryUsage().arrayBuffers
 rx=new YModemReceive({write:async b=>{
  if(b[0]===C){rx.receive(good);return}
  assert.deepEqual([...b],[ACK,C]);bytesAtMetadata=process.memoryUsage().arrayBuffers-before;rx.cancel()
 }})
 const result=await rx.download();assert.equal(result.status,'cancelled');assert.equal(result.bytes,undefined)
 assert.ok(bytesAtMetadata>=CAP-1024*1024&&bytesAtMetadata<=CAP+1024*1024,'one actual bounded receiver ArrayBuffer allocation: '+bytesAtMetadata)
 global.gc?.()
 const beforeBad=process.memoryUsage().arrayBuffers;let peak=beforeBad
 rx=new YModemReceive({write:async()=>{rx.receive(bad);peak=Math.max(peak,process.memoryUsage().arrayBuffers)}})
 const rejected=await rx.download();peak=Math.max(peak,process.memoryUsage().arrayBuffers);assert.equal(rejected.status,'failed');assert.equal(rejected.bytes,undefined);assert.match(rejected.error,/size limit/);assert.ok(peak-beforeBad<1024*1024)
 assert.throws(()=>new YModemReceive({maxBytes:CAP+1,write:async()=>{}}),/bounds/)
})

test('final ACK drain accepts plain prompt but refuses all ambiguous framing without another ACK',async()=>{
 const prefix=[[[C],meta()],[[ACK,C],data],[[ACK],u(EOT)],[[NAK],u(EOT)],[[ACK,C],blank()]]
 success(await scripted([...prefix,[[ACK],rx=>assert.equal(rx.receive(txt('> ')),0)]]))
 for(const fragments of [[blank()],[blank().subarray(0,1),blank().subarray(1)],[corrupt(blank())],[u(STX)],[u(EOT)],[u(CAN,CAN)],[concat(txt('> '),blank())]]){
  const r=await scripted([...prefix,[[ACK],rx=>{
   assert.equal(rx.receive(txt('plain prompt')),0)
   for(const p of fragments)assert.equal(rx.receive(p),p.length)
   assert.equal(rx.receive(txt('quarantined')),11)
  }]])
  failed(r,/framing during final ACK drain/)
 }
})
