import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { XModemSender } from '../../src/xmodemSender.ts'
const require=createRequire(import.meta.url)
const {autoDetect}=require('@serialport/bindings-cpp')
const {SerialPortStream}=require('@serialport/stream')
for (const [crc,size,blockSize] of [[1,32905,128],[1,263111,1024],[0,513,1024]]) {
 const dir=await mkdtemp(join(tmpdir(),'winddeck-native-peer-')), out=join(dir,'received.bin'),child=spawn('python3',[fileURLToPath(new URL('./xmodemPeer.py',import.meta.url)),out,String(crc)],{env:{...process.env,PYTHONPATH:process.env.XMODEM_PEER_PATH}})
 child.stderr.pipe(process.stderr)
 const done=once(child,'exit'), lines=createInterface({input:child.stdout}), stream=lines[Symbol.asyncIterator]()
 const path=(await stream.next()).value
 assert.match(path,/^\/dev\/pts\/\d+$/)
 const port=new SerialPortStream({binding:autoDetect(),path,baudRate:115200,autoOpen:false})
 const close=()=>new Promise((r,j)=>port.close(e=>e?j(e):r()))
 try {
   await new Promise((r,j)=>port.open(e=>e?j(e):r()))
   let frames=0, bytes=0
   const source=Buffer.from(Array.from({length:size},(_,i)=>(i*31+7)%256))
   source[size-1]=0x1a
   const sender=new XModemSender({blockSize, handshakeTimeoutMs:5000,responseTimeoutMs:3000,write:packet=>new Promise((r,j)=>{if(packet[0]===1||packet[0]===2)frames++;bytes+=packet.length;port.write(Buffer.from(packet),e=>e?j(e):port.drain(e=>e?j(e):r()))})})
   port.on('data',buf=>sender.receive(buf))
   port.on('error',err=>console.error('serial error:',err.message))
   const transfer=sender.send(source);child.stdin.write('GO\n')
   const result=await transfer;assert.equal(result.status,'success',JSON.stringify(result))
   const report=(await stream.next()).value; assert.match(report,/^PEER /)
   const received=await readFile(out); assert.deepEqual(received.subarray(0,size),source)
   assert.ok(received.subarray(size).every(b=>b===0x1a))
   assert.equal(received.length,Math.ceil(size/128)*128)
   assert.equal(createHash('sha256').update(received).digest('hex'),report.split(' ')[2])
   console.log(JSON.stringify({crc,size,blockSize,frames,wireBytes:bytes,sourceSha256:createHash('sha256').update(source).digest('hex'),paddedBytes:received.length,peerSha256:report.split(' ')[2],acknowledged:result.bytesAcknowledged}))
   if(port.isOpen)await close()
   assert.equal((await done)[0],0)
 }finally{if(port.isOpen)await close();child.kill();await rm(dir,{recursive:true,force:true})}
}
