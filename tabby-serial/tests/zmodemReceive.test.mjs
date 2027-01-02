import {registerHooks} from 'node:module';import assert from 'node:assert/strict';
import {test} from 'node:test';
registerHooks({resolve(s,c,n){return n(['./xmodemSender','./zmodemUpload'].includes(s)?s+'.ts':s,c)}})
const {ZModemReceive:recv}=await import('../src/zmodemReceive.ts')
const u=(...x)=>Uint8Array.of(...x), cat=(...x)=>Uint8Array.from(Buffer.concat(x)),txt=x=>new TextEncoder().encode(x);
function crc16(s){let c=0;for(const x of s){c^=x<<8;for(let i=0;i<8;i++)c=((c<<1)^((c&0x8000)?0x1021:0))&65535}return c}
function zmodemCRC32(s){let c=0xffffffff;for(const x of s){c^=x;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0)}return (c^0xffffffff)>>>0}
function fcs(b,width){let c=width===16?crc16(b):zmodemCRC32(b);return width===16?u(c>>8,c&255):u(c&255,c>>>8&255,c>>>16&255,c>>>24)}
function body(t,v){return u(t,v&255,v>>>8&255,v>>>16&255,v>>>24)}
function zmodemHexHeader(t,v){let b=body(t,v);return cat(u(42,42,24,66),txt(Buffer.from(cat(b,fcs(b,16))).toString('hex')),u(13,10),t===3||t===8?u():u(17))}
function zmodemMetadata(n,k){if(!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(n)||n.includes('..')||n.endsWith('.')||/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(n))throw new Error('unsafe');if(k<1||k>67108864)throw new Error('size')}
function escape(b){let a=[];for(const x of b){if(x===127||x===255)a.push(24,x===127?108:109);else if((x&0x60)===0)a.push(24,x^64);else a.push(x)}return u(...a)}
function head(t,v,w){let b=body(t,v);return cat(u(42,24,w===16?65:67),escape(cat(b,fcs(b,w))))}
function packet(b,w,end=107,corrupt=false){let c=fcs(cat(b,u(end)),w);if(corrupt)c[0]^=1;return cat(escape(b),u(24,end),escape(c))}
const bytes=Uint8Array.from({length:1500},(_,i)=>i&255);
const parse=b=>Buffer.from(b.subarray(4,18)).toString('ascii'); 
async function run(w,bad=false,name='abc.bin',canceled=false){
 let i=0,r,tx=[];const send=(x)=>{for(const b of x)r.receive(u(b))};
 r=new recv({responseTimeoutMs:200,maxDurationMs:2000,write:async b=>{
 const h=Buffer.from(parse(b),'hex'), t=h[0];tx.push(t);
 switch(t){case 1:if(i++===0){if(canceled){r.cancel();return}send(cat(head(4,0x01070000,w),packet(txt(name+'\0'+bytes.length+' 0 0 0\0'),w)))}else send(zmodemHexHeader(8,0));break;
 case 9:if(bad){bad=false;send(cat(head(10,0,w),packet(bytes.subarray(0,1024),w,107,true)))}else send(cat(head(10,0,w),packet(bytes.subarray(0,1024),w)));break;
 case 3:let pos=h.readUInt32LE(1);if(pos===bytes.length)send(zmodemHexHeader(11,pos));else send(cat(head(10,pos,w),packet(bytes.subarray(pos),w)));break;
 case 8:send(txt('OO'));break;default:throw new Error('unexpected '+t)
 }}});assert.equal(r.receive(u(24,42)),0);assert.equal(tx.length,0);const d=await r.download();return {d,tx,r};}
for(const w of [16,32])test('independent fragmented CRC'+w+' peer',async()=>{const {d}=await run(w);assert.equal(d.status,'success',d.error);assert.deepEqual(d.bytes,bytes)})
test('recover corrupt packet with bounded rewind',async()=>{const retry=await run(32,true);assert.equal(retry.d.status,'success',retry.d.error);assert.deepEqual(retry.tx,[1,9,9,3,3,1,8])})
test('reject traversal and quarantine',async()=>{const unsafe=await run(32,false,'../x');assert.equal(unsafe.d.status,'failed');assert.equal(unsafe.r.receive(u(1,2,3)),3)})
test('cancel explicitly armed session',async()=>{const cancel=await run(32,false,'abc.bin',true);assert.equal(cancel.d.status,'cancelled')})

async function duplicatePeer(change=false){
 let r, phase=0, count=0, tx=[]
 r=new recv({responseTimeoutMs:200,maxDurationMs:2000,write:async b=>{
    const h=Buffer.from(parse(b),'hex'), t=h[0], v=h.readUInt32LE(1)
    tx.push([t,v])
    const send=(x)=>{for(let i=0;i<x.length;i+=7)r.receive(x.subarray(i,i+7))}
    if(t===1 && phase===0){phase++;send(cat(head(4,0x01070000,32),packet(txt('duplicate.bin\0'+bytes.length+' 0 0 0\0'),32)));return}
    if(t===9){send(cat(head(10,0,32),packet(bytes.subarray(0,1024),32)));return}
    if(t===3&&count++===0){assert.equal(v,1024);const dup=bytes.subarray(0,1024).slice();if(change)dup[14]^=1;send(cat(head(10,0,32),packet(dup,32)));return}
    if(t===3&&v===1024){send(cat(head(10,1024,32),packet(bytes.subarray(1024),32,104),zmodemHexHeader(11,bytes.length)));return}
    if(t===1&&phase===1){phase++;send(zmodemHexHeader(8,0));return}
    if(t===8){assert.equal(r.receive(txt('OOprompt')),2);return}
    throw Error('unexpected '+t+' '+v)
 }})
 return {d:await r.download(),tx,r}
}
test('lost ACK exact backward replay, final CRCE and ordinary prompt split',async()=>{
 const {d,tx}=await duplicatePeer();assert.equal(d.status,'success',d.error);assert.deepEqual(d.bytes,bytes);assert.deepEqual(tx.map(x=>x[0]),[1,9,3,3,1,8])
})
test('CRC-valid but changed replay rejected; no overwrite or further ACK',async()=>{
 const {d,tx,r}=await duplicatePeer(true);assert.equal(d.status,'failed');assert.match(d.error,/Replayed/);assert.deepEqual(tx.map(x=>x[0]),[1,9,3]);assert.equal(r.receive(u(1,2)),2)
})
test('cancel while native pre-drain blocked: no protocol TX even after drain',async()=>{
 let resolve,tx=0
 const gate=new Promise(r=>{resolve=r})
 const r=new recv({beforeInitialControl:()=>gate,write:async()=>{tx++}})
 const p=r.download();r.cancel();resolve();const d=await p
 assert.equal(d.status,'cancelled');assert.equal(tx,0)
})
test('remote metadata with excessive declared length cannot allocate or ACK',async()=>{
 let tx=[]
 const r=new recv({maxBytes:1024,responseTimeoutMs:200,write:async b=>{
   const h=Buffer.from(parse(b),'hex');tx.push(h[0]);
   r.receive(cat(head(4,0x01070000,32),packet(txt('large.bin\0'+'1025 0 0 0\0'),32)))
 }})
 const d=await r.download();assert.equal(d.status,'failed');assert.match(d.error,/size limit/);assert.deepEqual(tx,[1])
})

test('repeated backwards packets exhausted after retry budget, no final save',async()=>{
 let r, tx=[], count=0
 r=new recv({maxRetries:1,responseTimeoutMs:200,write:async b=>{
   const h=Buffer.from(parse(b),'hex'), type=h[0];tx.push(type)
   if(type===1){r.receive(cat(head(4,0x01070000,32),packet(txt('repeat.bin\0'+bytes.length+' 0 0 0\0'),32)));return}
   if(type===9||type===3){count++;r.receive(cat(head(10,0,32),packet(bytes.subarray(0,1024),32)));return}
   throw new Error('unexpected')
 }})
 const d=await r.download();assert.equal(d.status,'failed');assert.match(d.error,/recovery limit/);assert.deepEqual(tx,[1,9,3,3]);assert.equal(count,3)
})
test('cancel while ACK is draining, ignore all later peer packets with no further TX',async()=>{
 let r, tx=[], release, armed
 const pending=new Promise(x=>{release=x})
 const entered=new Promise(x=>{armed=x})
 r=new recv({responseTimeoutMs:200,write:async b=>{
    const h=Buffer.from(parse(b),'hex'),t=h[0];tx.push(t)
    if(t===1)r.receive(cat(head(4,0x01070000,32),packet(txt('cancel.bin\0'+bytes.length+' 0 0 0\0'),32)))
    else if(t===9)r.receive(cat(head(10,0,32),packet(bytes.subarray(0,1024),32)))
    else if(t===3){armed();await pending}
 }})
 const p=r.download();await entered;r.cancel();assert.equal(r.receive(cat(head(10,1024,32),packet(bytes.subarray(1024),32))),head(10,1024,32).length+packet(bytes.subarray(1024),32).length);release()
 const d=await p;assert.equal(d.status,'cancelled');assert.deepEqual(tx,[1,9,3])
})

test('crossed initial ZRQINIT does not send duplicate ZRINIT; escaped sender init',async()=>{
 let r, tx=[], stage=0
 r=new recv({responseTimeoutMs:200,write:async b=>{
   const h=Buffer.from(parse(b),'hex'),type=h[0]
   tx.push(type)
   if(type===1&&stage===0){stage++;r.receive(cat(zmodemHexHeader(0,0),head(2,0x40000000,32),packet(u(0),32)));return}
   if(type===3&&stage===1){stage++;r.receive(cat(head(4,0x01070000,32),packet(txt('escape.bin\0'+bytes.length+' 0 0 0\0'),32)));return}
   if(type===9){r.receive(cat(head(10,0,32),packet(bytes,32,104),zmodemHexHeader(11,bytes.length)));return}
   if(type===1&&stage===2){r.receive(zmodemHexHeader(8,0));return}
   if(type===8){r.receive(txt('OO'));return}
   throw new Error('duplicate or unexpected control')
 }})
 const d=await r.download();assert.equal(d.status,'success',d.error);assert.deepEqual(d.bytes,bytes);assert.deepEqual(tx,[1,3,9,1,8])
})

test('lost initial ZRINIT retries only after timeout, no crossed handshake deadlock',async()=>{
 let r, tx=[], stage=0
 r=new recv({responseTimeoutMs:25,maxDurationMs:500,write:async b=>{
   const h=Buffer.from(parse(b),'hex'),type=h[0];tx.push(type)
   if(type===1&&stage===0){stage++;r.receive(zmodemHexHeader(0,0));return}
   if(type===1&&stage===1){stage++;r.receive(cat(head(4,0x01070000,32),packet(txt('retry.bin\0'+bytes.length+' 0 0 0\0'),32)));return}
   if(type===9){r.receive(cat(head(10,0,32),packet(bytes,32,104),zmodemHexHeader(11,bytes.length)));return}
   if(type===1&&stage===2){r.receive(zmodemHexHeader(8,0));return}
   if(type===8){r.receive(txt('OO'));return}
   throw Error('unexpected control')
 }})
 const d=await r.download();assert.equal(d.status,'success',d.error);assert.deepEqual(d.bytes,bytes);assert.deepEqual(tx,[1,1,9,1,8])
})
