import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { XModemSender, SUB, SOH } from '../src/xmodemSender.ts'
const peer = process.env.XMODEM_PEER_PATH
for (const [mode,length,corrupt] of [[1,513,false],[0,384,false],[1,32905,false],[1,257,true]]) {
    test('Python xmodem 0.4.7 interop mode=' + mode + ' bytes=' + length + ' corrupt=' + corrupt,{skip:!peer, timeout:12000},async()=>{
        const dir=await mkdtemp(join(tmpdir(),'xmodem-peer-')), file=join(dir,'out.bin')
        const child=spawn('python3',[fileURLToPath(new URL('./pythonXmodemPeer.py', import.meta.url)),file,String(mode)],{
            stdio:['pipe','pipe','pipe'],env:{...process.env,PYTHONPATH:peer}
        })
        let stderr='',sent=0
        child.stderr.on('data',b=>stderr+=b)
        const exited=new Promise((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>resolve({code,signal}))})
        const source=Buffer.from(Array.from({length},(_,i)=>(i*33+7)%256))
        source[source.length-1]=SUB // do not strip a legitimate final 0x1A
        const sender=new XModemSender({handshakeTimeoutMs:4000,responseTimeoutMs:2000,transportTimeoutMs:3000,maxRetries:3,
            write: async packet=>{
                const bytes=Buffer.from(packet)
                if(corrupt&&sent===0&&bytes[0]===SOH)bytes[12]^=1
                if(bytes[0]===SOH)sent++
                await new Promise((resolve,reject)=>child.stdin.write(bytes,e=>e?reject(e):resolve()))
            }
        })
        child.stdout.on('data',b=>sender.receive(b))
        try {
            const result=await sender.send(source)
            assert.equal(result.status,'success',JSON.stringify(result))
            child.stdin.end()
            const exit=await exited
            assert.equal(exit.code,0,stderr)
            const received=await readFile(file)
            assert.equal(received.length,Math.ceil(source.length/128)*128)
            assert.deepEqual(received.subarray(0,source.length),source)
            assert.ok(received.subarray(source.length).every(x=>x===SUB))
            assert.equal(sent,Math.ceil(source.length/128)+(corrupt?1:0))
        } finally {child.kill();await rm(dir,{recursive:true,force:true})}
    })
}
