import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import {installBootstrapSerialPeer} from './serial-bootstrap-peer.mjs'
const expected=[65,66,67],ready=[82,13,10],echo=[69,65,66,67,13,10],port='COM293',key='fixture'
const options={path:port,baudRate:115200,dataBits:8,stopBits:1,parity:'none',xon:false,xoff:false,xany:false,rtscts:false}
function load(){
 let real=0;const originals={list:async()=>{real++;throw Error('Never real list')},open:async()=>{real++;throw Error('Never real open')}}
 const binding={...originals},module={autoDetect:()=>binding},window={nodeRequire:n=>{assert.equal(n,'@serialport/bindings-cpp');return module}}
 const install=(...a)=>vm.runInNewContext('('+installBootstrapSerialPeer.toString()+')(...args)',{window,args:a})
 assert.equal(install(key,port,expected,ready,echo),true)
 const f=window[key];const snapshot=()=>JSON.parse(JSON.stringify(f.snapshot()));return {binding,originals,window,f,snapshot,real:()=>real,install}
}
const readExact=async(p,n)=>{const buf=new Uint8Array(n);const {bytesRead}=await p.read(buf,0,n);return [...buf.subarray(0,bytesRead)]}
test('synthetic native exact bounded ordinary input produces one exact echo; close restores descriptors',async()=>{
 const {binding,originals,window,f,snapshot,real}=load();const ports=await binding.list();assert.equal(ports.length,1);assert.equal(ports[0].path,port)
 const p=await binding.open(options);assert.equal(snapshot().active,true);f.startReady();assert.deepEqual(await readExact(p,ready.length),ready);f.arm()
 await p.write(Uint8Array.from(expected.slice(0,1)));assert.equal(snapshot().echoSent,false);await p.write(Uint8Array.from(expected.slice(1)));assert.equal(snapshot().echoSent,true);assert.deepEqual(await readExact(p,echo.length),echo)
 assert.deepEqual(snapshot().tx,expected);assert.deepEqual(snapshot().writes,[1,2]);assert.deepEqual(snapshot().rxDelivered,[...ready,...echo]);assert.deepEqual(snapshot().faults,[])
 const pending=p.read(new Uint8Array(1),0,1);await p.close();await assert.rejects(pending,/Synthetic serial port closed/);assert.equal(snapshot().closes,1);f.dispose();assert.equal(window[key],undefined);assert.equal(binding.list,originals.list);assert.equal(binding.open,originals.open);assert.equal(real(),0)
})
test('denies physical or wrong configuration before invoking original open',async()=>{
 for(const o of [{...options,path:'COM6'},{...options,baudRate:9600},{...options,xon:true}]){const {binding,snapshot,real}=load();await assert.rejects(binding.open(o),/Refusing|Unexpected/);assert.equal(snapshot().active,false);assert.equal(snapshot().opens.length,0);assert.equal(snapshot().faults.length,1);assert.equal(real(),0)}
})
test('denies ordinary bytes before explicit arm and refuses unsafe restoration',async()=>{
 const {binding,f,snapshot,real}=load();const p=await binding.open(options);await assert.rejects(p.write(Uint8Array.from(expected)),/Unexpected TX/);assert.equal(snapshot().echoSent,false);assert.throws(()=>f.dispose(),/Cannot restore/);assert.equal(real(),0);await p.close();assert.throws(()=>f.dispose(),/Cannot restore/)
})
test('wrong or duplicate bytes cannot create a second echo and retain denied boundary',async()=>{
 const {binding,f,snapshot,real}=load();const p=await binding.open(options);f.startReady();assert.deepEqual(await readExact(p,ready.length),ready);f.arm();await assert.rejects(p.write(Uint8Array.of(67)),/Wrong\/duplicate/);assert.equal(snapshot().echoSent,false);await p.write(Uint8Array.from(expected));assert.deepEqual(await readExact(p,echo.length),echo);await assert.rejects(p.write(Uint8Array.from(expected)),/Unexpected TX/);assert.deepEqual(snapshot().tx,expected);assert.equal(snapshot().faults.length,2);assert.equal(real(),0);await p.close();assert.throws(()=>f.dispose(),/Cannot restore/)
})
