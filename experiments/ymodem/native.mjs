/** Linux-only self-allocated PTYs. No actual COM or external serial port. */
import assert from 'node:assert/strict'
import { registerHooks, createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join, isAbsolute } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
assert.equal(process.platform,'linux')
const kind=process.argv[2]??'python';assert.ok(['python','lrzsz','lrzsz-direct'].includes(kind))
if(kind==='python')assert.ok(process.env.YMODEM_PEER_PATH&&isAbsolute(process.env.YMODEM_PEER_PATH),'Point to pinned Python peer 1.5.3')
else assert.ok(process.env.LRZSZ_RB&&isAbsolute(process.env.LRZSZ_RB),'Point to verified GNU rb binary')
registerHooks({resolve(specifier,context,next){return next(specifier==='../../tabby-serial/src/xmodemSender'?specifier+'.ts':specifier,context)}})
const {YModemUpload}=await import('./ymodemUpload.ts')
const require=createRequire(import.meta.url),{autoDetect}=require('@serialport/bindings-cpp'),{SerialPortStream}=require('@serialport/stream')
const cases=kind==='python'?[[1,0],[1025,1],[263111,2]]:[[1,0],[1025,0],[263111,0],[263111,0],[263111,0]]
let failures=0
const deadline=async(p,ms,label)=>{let timer;try{return await Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(label+' timeout')),ms)})])}finally{clearTimeout(timer)}}
for(const [size,style] of cases){
 const dir=await mkdtemp(join(tmpdir(),'wd-ymodem-peer-')),name='synthetic.bin',source=Buffer.from(Array.from({length:size},(_,i)=>(i*31+7)%256));source[size-1]=0x1a
 const script=fileURLToPath(new URL(kind==='python'?'./peer.py':kind==='lrzsz'?'./lrzsz_relay_peer.py':'./lrzsz_peer.py',import.meta.url))
 const child=spawn('python3',[script,dir,String(style)],{env:{...process.env,...kind==='python'?{PYTHONPATH:process.env.YMODEM_PEER_PATH}:{} }})
 child.stderr.pipe(process.stderr)
 const done=once(child,'exit'),stream=createInterface({input:child.stdout})[Symbol.asyncIterator]();let port,txFrames=0,rx=0,lastRx=[]
 try{
   const path=(await deadline(stream.next(),5000,'owned PTY allocation')).value;assert.match(path,/^\/dev\/pts\/\d+$/)
   port=new SerialPortStream({path,binding:autoDetect(),baudRate:115200,autoOpen:false})
   await new Promise((r,j)=>port.open(e=>e?j(e):r()))
   const sender=new YModemUpload({handshakeTimeoutMs:5000,responseTimeoutMs:4000,write:b=>new Promise((r,j)=>{txFrames++;port.write(Buffer.from(b),e=>e?j(e):port.drain(e=>e?j(e):r()))})});port.on('data',b=>{rx+=b.length;lastRx.push(...b);lastRx=lastRx.slice(-12);sender.receive(b)})
   const result=sender.send(name,source);assert.equal(txFrames,0,'Pre-handshake TX');child.stdin.write('go\n')
   const out=await deadline(result,60000,'bounded transfer');const peer=JSON.parse((await deadline(stream.next(),5000,'owned receiver result')).value);assert.equal(peer.ok,true);assert.deepEqual(peer.files,[name]);const actual=await readFile(join(dir,name));assert.deepEqual(actual,source)
   console.log(JSON.stringify({size,style,txFrames,receivedResponses:rx,lastRx:Buffer.from(lastRx).toString('hex'),actualHash:createHash('sha256').update(actual).digest('hex'),exact:true,sender:out,peer}))
   if(out.status!=='success'){failures++;assert.equal(out.requiresClose,true);if(kind!=='lrzsz-direct')throw Error('Unexpected failed peer acceptance')}
   else {assert.deepEqual(out,{status:'success',acknowledged:size,requiresClose:false});if(kind==='lrzsz'){assert.equal(peer.rbEmittedBytes,rx);assert.ok(peer.lastRbBytes.endsWith('06'))}}
 }finally{ if(port?.isOpen)await new Promise(r=>port.close(()=>r()));child.stdin.end();if(child.exitCode===null)child.kill();await Promise.race([done,new Promise(r=>{const timer=setTimeout(r,3000);timer.unref()})]);await rm(dir,{recursive:true,force:true})}
}
assert.equal(failures,0,'At least one final ACK was missing; never report transfer success')
