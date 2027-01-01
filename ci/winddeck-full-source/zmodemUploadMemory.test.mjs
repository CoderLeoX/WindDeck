import {test} from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
registerHooks({resolve(s,c,n){return n(s==='./xmodemSender'?s+'.ts':s,c)}})
const {ZModemUpload,zmodemHexHeader}=await import('../src/zmodemUpload.ts')
// V8 releases ArrayBuffer backing stores asynchronously after collection.
async function settleGC(){if(global.gc){for(let i=0;i<2;i++){global.gc();await new Promise(r=>setTimeout(r,5))}}}

test('actual full 64MiB encoding retains bounded wire/response memory with synthetic ACKs',{timeout:120000},async()=>{
 const CAP=64*1024*1024,source=new Uint8Array(CAP)
 // Touch all pages; alternating binary values include all escaped controls.
 const pattern=Uint8Array.from({length:256},(_,i)=>i)
 for(let i=0;i<CAP;i+=256)source.set(pattern,i)
 await settleGC();const baseline=process.memoryUsage()
 let count=0,maxWire=0,maxArrays=0,maxHeap=0,offset=0,sender
 const samples=[]
 sender=new ZModemUpload({maxDurationMs:90000,responseTimeoutMs:1000,write:async b=>{
  count++;maxWire=Math.max(maxWire,b.length)
  if(count%1024===0||count===1){
   const m=process.memoryUsage()
   maxArrays=Math.max(maxArrays,m.arrayBuffers-baseline.arrayBuffers);maxHeap=Math.max(maxHeap,m.heapUsed-baseline.heapUsed)
   if(global.gc){await settleGC();const q=process.memoryUsage();samples.push(q.arrayBuffers-baseline.arrayBuffers)}
  }
  if(count===1)sender.receive(zmodemHexHeader(9))
  else if(offset<CAP){offset=Math.min(offset+1024,CAP);sender.receive(zmodemHexHeader(3,offset))}
  else if(b.length===21&&b[4]===48&&b[5]===98)sender.receive(zmodemHexHeader(1,0x23000000))
  else if(b.length===20&&b[4]===48&&b[5]===56)sender.receive(zmodemHexHeader(8))
  else assert.deepEqual(b,Uint8Array.of(79,79))
 }})
 const p=sender.send('cap.bin',source);sender.receive(zmodemHexHeader(1,0x23000000))
 const result=await p;assert.equal(result.status,'success',result.error);assert.equal(result.acknowledged,CAP);assert.equal(count,CAP/1024+4);assert.ok(maxWire<=2100)
 // Per-frame overhead is bounded; after collection no source-sized retained copy.
 if(global.gc){assert.ok(Math.max(...samples)<1024*1024,'post-GC protocol array buffers retain a source-sized copy')}
 await settleGC();const end=process.memoryUsage()
 if(global.gc){assert.ok(end.arrayBuffers-baseline.arrayBuffers<1024*1024,'final post-GC protocol array buffers retain a source-sized copy')}
 console.log('ZMODEM_MEMORY '+JSON.stringify({sourceBytes:CAP,writeCount:count,maxWireBytes:maxWire,peakSampledAdditionalArrayBuffers:maxArrays,peakSampledAdditionalHeap:maxHeap,gcMeasured:!!global.gc,peakSettledAdditionalArrayBuffers:global.gc?Math.max(...samples):null,postGCArrayBuffers:end.arrayBuffers-baseline.arrayBuffers,scope:'synthetic ACK provider; source allocation excluded; not UART throughput or whole app memory'}))
})
