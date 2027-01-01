import assert from 'node:assert/strict'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { vectors,installZUploadPeer } from './zmodem-upload-gui.mjs'
const v=await vectors(promisify(execFile),process.env.WD_FIXTURE_PYTHON??(process.platform==='win32'?'python.exe':'python3'))
const port='COM297',key='__wdZOwnedTest',opts={path:port,baudRate:115200,dataBits:8,stopBits:1,parity:'none',xon:false,xoff:false,xany:false}
const read=async p=>{const buffer=Buffer.alloc(4096);const {bytesRead}=await p.read(buffer,0,buffer.length);return [...buffer.subarray(0,bytesRead)]}
function owned(){
 const denied=()=>{throw Error('Original native boundary must never be used')},binding={list:denied,open:denied}
 globalThis.window={nodeRequire:name=>{assert.equal(name,'@serialport/bindings-cpp');return {autoDetect:()=>binding}}}
 assert.ok(installZUploadPeer(key,port));return {binding,f:window[key],restore:()=>{window[key].dispose();assert.equal(binding.list,denied);assert.equal(binding.open,denied);delete globalThis.window}}
}
test('Independent vectors exact size, CRC widths, ZFILE protect and rewind plan',()=>{
 assert.equal(v.sha,'da32dd07522cdf12e6486bced6ef6a956730382210ad4193f0112a9c76b15436')
 assert.equal(v.payload.length,1025);assert.equal(v.payload.at(-1),26)
 const p16=v.plans['rewind-crc16'],p32=v.plans['rewind-crc32']
 assert.deepEqual(p16.steps[0].out.slice(0,3),[42,24,65]);assert.deepEqual(p32.steps[0].out.slice(0,3),[42,24,67])
 assert.notDeepEqual(p16.steps[0].out,p32.steps[0].out)
 assert.deepEqual(p16.steps.filter(s=>s.offset!==null).map(s=>s.offset),[0,0,0,1024])
 assert.deepEqual(p32.steps.filter(s=>s.offset!==null).map(s=>s.offset),[0,0,0,1024])
 assert.equal(p32.steps[4].delay,180)
 assert.deepEqual(p32.steps.at(-1).out,[79,79]);assert.equal(v.plans.protect.steps.length,1)
})
test('Native cache deny-only COM297, wrong port/config/concurrency denied; deliberate ordinary TX',async()=>{
 const {binding,f,restore}=owned()
 assert.deepEqual((await binding.list()).map(x=>x.path),[port])
 await assert.rejects(binding.open({...opts,path:'COM6'}),/Unexpected native path/)
 await assert.rejects(binding.open({...opts,baudRate:9600}),/configuration/)
 const p=await binding.open(opts);await assert.rejects(binding.open(opts),/concurrent/)
 f.injectUnarmed(v.plans['rewind-crc32'].init);assert.deepEqual(await read(p),v.plans['rewind-crc32'].init);f.unarmedComplete()
 f.expectOrdinary([13]);await p.write(Buffer.of(13));assert.deepEqual(f.snapshot().ordinaryTx,[[13]])
 await p.close();restore()
})
test('Pre-existing held native drain: no replay, fresh receiver only, negative unsolicited TX',async()=>{
 const {binding,f,restore}=owned(),p=await binding.open(opts),plan=v.plans['rewind-crc16'];f.arm('rewind-crc16',plan,true)
 const drained=p.drain();assert.ok(f.snapshot().scenarios[0].preDrainHeld)
 f.probePreDrain();assert.deepEqual(await read(p),plan.init);assert.equal(f.snapshot().scenarios[0].step,0)
 f.releasePreDrain();await drained;assert.equal(f.snapshot().scenarios[0].step,0)
 await assert.rejects(p.write(Buffer.from(plan.steps[0].out)),/Unsolicited TX/)
 assert.equal(f.snapshot().scenarios[0].step,0);f.start();assert.deepEqual(await read(p),plan.init)
 await p.close();restore()
})
for(const name of Object.keys(v.plans))test('Independent synthetic native ledger '+name,async()=>{
 const {binding,f,restore}=owned(),p=await binding.open(opts),plan=v.plans[name];f.arm(name,plan)
 f.start();assert.deepEqual(await read(p),plan.init)
 for(const s of plan.steps){await p.write(Buffer.from(s.out));if(s.rx.length)assert.deepEqual(await read(p),s.rx)}
 const held=['cancel-button','cancel-ctrlc','late','drain-failure'].includes(name)
 if(held){const pending=p.drain();assert.ok(f.snapshot().scenarios[0].heldDrain);f.injectLate([42]);assert.deepEqual(await read(p),[42]);f.injectLate([24,1]);assert.deepEqual(await read(p),[24,1]);f.releaseDrain(name==='drain-failure');if(name==='drain-failure')await assert.rejects(pending,/OO drain failed/);else await pending}
 const t=f.snapshot().scenarios[0];assert.deepEqual(t.wire,plan.steps.map(s=>s.out))
 if(plan.complete){assert.deepEqual(Buffer.from(t.received),v.payload);assert.ok(t.finalOO)}else{assert.equal(Buffer.from(t.protected).toString(),'PRESERVE-Z');assert.equal(t.received.length,0);assert.equal(t.finalOO,false)}
 if(plan.complete&&!held)f.end()
 await p.close();assert.equal(f.snapshot().active,false);restore()
})
