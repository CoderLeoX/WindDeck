import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
registerHooks({resolve(s,c,n){return n(s==='./xmodemSender'?s+'.ts':s,c)}})
const {ZModemUpload}=await import('../src/zmodemUpload.ts')
const u=(...x)=>Uint8Array.of(...x),cat=(...x)=>Uint8Array.from(Buffer.concat(x)),txt=x=>new TextEncoder().encode(x)
function crc16(s){let c=0;for(const b of s){c^=b<<8;for(let i=0;i<8;i++)c=((c<<1)^((c&0x8000)?0x1021:0))&65535}return c}
function crc32(s){let c=0xffffffff;for(const b of s){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0}
function fcs(b,w){const n=w===16?crc16(b):crc32(b);return w===16?u(n>>>8,n&255):u(n&255,n>>>8&255,n>>>16&255,n>>>24)}
function hex(t,v=0){const b=u(t,v&255,v>>>8&255,v>>>16&255,v>>>24);return cat(u(42,42,24,66),txt(Buffer.from(cat(b,fcs(b,16))).toString('hex')),u(13,10),t===3||t===8?u():u(17))}
function decode(b){
 if(b[0]===79){assert.deepEqual(b,txt('OO'));return {t:'OO'}}
 if(b[1]===42){const h=Buffer.from(Buffer.from(b.subarray(4,18)).toString(),'hex');assert.deepEqual(h.subarray(5),Buffer.from(fcs(h.subarray(0,5),16)));return {t:h[0],v:h.readUInt32LE(1)}}
 assert.equal(b[0],42);assert.equal(b[1],24);const w=b[2]===67?32:16;let i=3
 const read=()=>{const x=b[i++];if(x!==24)return x;const e=b[i++];return e===108?127:e===109?255:e^64}
 const h=u(...Array.from({length:5+w/8},read));assert.deepEqual(h.subarray(5),fcs(h.subarray(0,5),w))
 const payload=[]
 while(i<b.length&&!(b[i]===24&&b[i+1]===107))payload.push(read())
 assert.equal(b[i++],24);assert.equal(b[i++],107);const check=u(...Array.from({length:w/8},read))
 assert.deepEqual(check,fcs(cat(u(...payload),u(107)),w));assert.equal(b[i++],17);assert.equal(i,b.length)
 return {t:h[0],v:Buffer.from(h).readUInt32LE(1),payload:u(...payload),w}
}
const init=0x23000400
const input=()=>[{name:'first.bin',bytes:Uint8Array.from({length:1025},(_,i)=>(i*13)&255)},{name:'second.bin',bytes:u(1,2,3,4)},{name:'third.bin',bytes:u(5,6)}]
const pause=()=>new Promise(r=>setImmediate(r))
async function run(mode='normal', width=32){
 const files=input(), expected=files.map(f=>f.bytes.slice()), names=[], data=[], writes=[],progress=[]
 let sender,file=-1,offset=0,staleSent=false
 const reply=(t,v)=>{for(const b of hex(t,v))sender.receive(u(b))}
 sender=new ZModemUpload({responseTimeoutMs:250,transportTimeoutMs:250,maxDurationMs:3000,write:async b=>{
  const d=decode(b);writes.push(d.t)
  if(d.t===4){file++;offset=0;const parts=Buffer.from(d.payload).toString().split('\0');names.push(parts[0]);assert.equal(d.v,0x01070000);assert.equal(d.w,width);assert.equal(Number(parts[1].split(' ')[0]),expected[file].length);data.push([])
   if(file===1&&mode==='skip'){reply(5,0);return}
   if(file===1&&mode==='staleMetadata'){reply(3,expected[0].length);return}
   reply(9,0)
  }else if(d.t===10){assert.equal(d.v,offset);data[file].push(...d.payload);offset+=d.payload.length;reply(3,offset)}
  else if(d.t===11){assert.equal(d.v,offset);assert.deepEqual(u(...data[file]),expected[file]);reply(1,width===16?init&~0x20000000:init)
   if(file===0&&mode==='cancel')setTimeout(()=>sender.cancel(),20)
   if(file===0&&mode==='staleQuiet')setTimeout(()=>{staleSent=true;reply(3,expected[0].length);reply(1,width===16?init&~0x20000000:init)},20)
  }else if(d.t===8)reply(8,0)
  else assert.equal(d.t,'OO')
 },onProgress:(ack,total)=>progress.push([ack,total])})
 assert.equal(sender.receive(hex(1,init)),0);assert.equal(writes.length,0)
 const p=sender.sendBatch(files)
 files[1].bytes.fill(99) // snapshot must retain originally approved bytes
 await pause();reply(1,width===16?init&~0x20000000:init)
 const result=await p;assert.equal(files[1].bytes[0],99)
 return {result,expected,data,names,writes,progress,staleSent,sender}
}
for(const width of [16,32])test('exact three-file batch CRC'+width+' preserves order and snapshot',async()=>{
 const r=await run('normal',width);assert.equal(r.result.status,'success',r.result.error);assert.deepEqual(r.names,['first.bin','second.bin','third.bin'])
 assert.deepEqual(r.data.map(a=>u(...a)),r.expected);assert.equal(r.result.acknowledged,1031);assert.deepEqual(r.progress.at(-1),[1031,1031])
 assert.equal(r.writes.filter(t=>t===8).length,1);assert.equal(r.writes.at(-1),'OO')
})
test('stray previous-file ACK and RINIT in quiet interval are bounded and ignored',async()=>{
 const r=await run('staleQuiet');assert.equal(r.result.status,'success',r.result.error);assert.equal(r.staleSent,true);assert.deepEqual(r.data.map(a=>u(...a)),r.expected)
})
test('stale ACK during next metadata is not allowed to seed second-file data',async()=>{
 const r=await run('staleMetadata');assert.equal(r.result.status,'failed');assert.equal(r.result.requiresClose,true);assert.equal(r.result.acknowledged,1025);assert.deepEqual(r.names,['first.bin','second.bin']);assert.equal(r.data[1].length,0)
})
test('cancel between files stops queue before second metadata; late traffic quarantined',async()=>{
 const r=await run('cancel');assert.equal(r.result.status,'cancelled');assert.deepEqual(r.names,['first.bin']);assert.equal(r.result.acknowledged,1025);assert.equal(r.sender.receive(hex(1,init)),21)
})
test('remote protect/skip stops all remaining files',async()=>{
 const r=await run('skip');assert.equal(r.result.status,'failed');assert.match(r.result.error,/protected/);assert.deepEqual(r.names,['first.bin','second.bin']);assert.equal(r.result.acknowledged,1025);assert.ok(!r.writes.includes(8))
})
test('invalid names, duplicates, count and aggregate size reject before TX',async()=>{
 const sender=new ZModemUpload({write:async()=>assert.fail('unexpected TX')})
 for(const files of [
 [],[{name:'a',bytes:u(1)}],
 [{name:'A.bin',bytes:u(1)},{name:'a.bin',bytes:u(2)}],
 [{name:'foo.bin',bytes:u(1)},{name:'../evil',bytes:u(2)}],
 [{name:'foo.bin',bytes:u(1)},{name:'zero',bytes:u()}],
 Array.from({length:17},(_,i)=>({name:'f'+i,bytes:u(1)})),
 [{name:'a',bytes:new Uint8Array(33*1024*1024)},{name:'b',bytes:new Uint8Array(32*1024*1024)}],
 ])await assert.rejects(sender.sendBatch(files))
 assert.equal(sender.receive(hex(1,init)),0)
})
