import assert from 'node:assert/strict'
import {test} from 'node:test'
import {promisify} from 'node:util'
import {execFile} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {vectors,plan,installYReceivePeer} from './ymodem-receive-gui.mjs'
const run=promisify(execFile),python=process.env.WD_FIXTURE_PYTHON??(process.platform==='win32'?'python.exe':'python3')
const v=await vectors(run,python)
const key='__ownedTestYRx',port='COM296'
const opts={path:port,baudRate:115200,dataBits:8,stopBits:1,parity:'none',xon:false,xoff:false,xany:false}
function owned(){
 const denied=()=>{throw Error('Original native boundary must not be called')},binding={list:denied,open:denied}
 globalThis.window={nodeRequire:name=>{assert.equal(name,'@serialport/bindings-cpp');return {autoDetect:()=>binding}}}
 assert.ok(installYReceivePeer(key,port));return {binding,f:window[key],restore:()=>{window[key].dispose();assert.equal(binding.list,denied);assert.equal(binding.open,denied);delete globalThis.window}}
}
const read=async p=>{const buffer=Buffer.alloc(4096);const {bytesRead}=await p.read(buffer,0,buffer.length);return [...buffer.subarray(0,bytesRead)]}
test('independent vector payload, metadata, CRC retry and exact control plan',()=>{
 assert.equal(v.payload.length,1025);assert.equal(v.payload.at(-1),26);assert.equal(v.header.length,133);assert.equal(v.trailer.length,133)
 assert.equal(v.data[0].length,1029);assert.equal(v.data[1].length,133);assert.equal(v.bad.filter((b,i)=>b!==v.data[0][i]).length,1)
 assert.equal(Buffer.from(v.header.slice(3,-2)).subarray(0,20).toString(),'remote.bin\x001025 0 0 ')
 assert.deepEqual(plan(v,'success').flatMap(x=>x.out),[67,6,67,21,6,6,21,6,67,6])
 assert.deepEqual(plan(v,'overcap').flatMap(x=>x.out),[67])
})
test('synthetic COM denies unknown path/config, never calls actual native, ordinary expectation exact',async()=>{
 const {binding,f,restore}=owned();assert.deepEqual(await binding.list(),[{path:port,manufacturer:'Synthetic WindDeck YMODEM receive peer'}])
 await assert.rejects(binding.open({...opts,path:'COM6'}),/Unexpected native path/);await assert.rejects(binding.open({...opts,baudRate:9600}),/line configuration/)
 const p=await binding.open(opts);await assert.rejects(binding.open(opts),/overlapping/)
 f.injectUnarmed([67,1,24,24,4]);assert.deepEqual(await read(p),[67,1,24,24,4]);f.unarmedComplete();assert.equal(f.snapshot().unarmedDelivered,5)
 f.expectOrdinary([13]);await p.write(Buffer.of(13));assert.deepEqual(f.snapshot().ordinaryTx,[[13]])
 await p.close();restore()
})
for(const name of ['success','race','cancel-button','cancel-ctrlc','late','overcap','drain-failure']){
 test('fixture bounded control plan '+name,async()=>{
  const {binding,f,restore}=owned(),p=await binding.open(opts),steps=plan(v,name);f.arm(name,steps,v.trailer)
  for(const [i,s] of steps.entries()){
   await p.write(Uint8Array.from(s.out))
   if(s.rx.length)assert.deepEqual(await read(p),s.rx)
   if(name==='race'&&i===steps.length-2){assert.ok(f.snapshot().scenarios[0].heldTrailer);f.releaseTrailer();assert.deepEqual(await read(p),v.trailer)}
  }
  if(['cancel-button','cancel-ctrlc','late','drain-failure'].includes(name)){
   const drain=p.drain();assert.ok(f.snapshot().scenarios[0].heldDrain)
   if(name!=='drain-failure'){f.injectLate(v.trailer.slice(0,1));assert.deepEqual(await read(p),v.trailer.slice(0,1));f.injectLate(v.trailer.slice(1));assert.deepEqual(await read(p),v.trailer.slice(1))}
   if(name==='drain-failure'){const done=assert.rejects(drain,/Synthetic final native drain failure/);f.releaseDrain(true);await done}
   else{f.releaseDrain(false);await drain}
  }else if(name!=='overcap')f.end()
  assert.deepEqual(f.snapshot().scenarios[0].controls,steps.flatMap(x=>x.out));assert.deepEqual(f.snapshot().faults,[]);assert.deepEqual(f.snapshot().unexpectedTx,[])
  await p.close();restore()
 })
}

test('launcher key witness has bounded scope; later native Ctrl+C has its own exact focus',async()=>{
 const source=await readFile(new URL('./ymodem-receive-gui.mjs',import.meta.url),'utf8')
 const disposed=source.indexOf("await witness('(w.dispose(),true)')")
 assert.ok(disposed>0)
 const normal=source.slice(disposed+"await witness('(w.dispose(),true)')".length,source.indexOf('}catch(error)',disposed))
 assert.doesNotMatch(normal,/\b(?:witness|settleFocus|focusTerminal|focusButton|keyEvent)\(/,'No disposed witness after the initial native chooser')
 const cancel=normal.slice(normal.indexOf("if(name==='cancel-ctrlc'){"),normal.indexOf("if(name==='late'){",normal.indexOf("if(name==='cancel-ctrlc'){")))
 assert.match(cancel,/await guiClick\('serial-tab \.xterm-screen'\)/)
 assert.match(cancel,/document\.activeElement\?\.matches\('serial-tab \.xterm-helper-textarea'\)===true/)
 assert.match(cancel,/type:'rawKeyDown',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2/)
 assert.match(cancel,/type:'keyUp',key:'c',code:'KeyC',windowsVirtualKeyCode:67,modifiers:2/)
})
