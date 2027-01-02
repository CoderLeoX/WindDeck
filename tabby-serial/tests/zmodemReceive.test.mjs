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
