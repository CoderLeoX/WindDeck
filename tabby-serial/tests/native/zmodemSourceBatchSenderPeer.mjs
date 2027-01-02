/** Source-only opt-in independent lrzsz receiver peer, no serial device. */
import {registerHooks} from 'node:module'
registerHooks({resolve(s,c,n){return n(s==='./xmodemSender'?s+'.ts':s,c)}})
const {ZModemUpload}=await import('../../src/zmodemUpload.ts')
const sizes=[1025,4097,16385],names=['first.bin','second.bin','third.bin']
const files=sizes.map((n,j)=>({name:names[j],bytes:Uint8Array.from({length:n},(_,i)=>(i*71+13+j*17)&255)}))
const fragment=Number(process.argv[2]),crc16=process.argv[3]==='16'
if(!Number.isSafeInteger(fragment)||fragment<1||fragment>1024)throw Error('invalid test fragment')
const sender=new ZModemUpload({responseTimeoutMs:5000,handshakeTimeoutMs:5000,maxDurationMs:20000,crc16Only:crc16,
 write:bytes=>new Promise((resolve,reject)=>process.stdout.write(bytes,e=>e?reject(e):resolve())),
})
process.stdin.on('data',data=>{for(let i=0;i<data.length;i+=fragment)sender.receive(data.subarray(i,i+fragment))})
const result=await sender.sendBatch(files)
console.error('WD_RESULT '+JSON.stringify(result))
process.stdin.pause()
process.exitCode=result.status==='success'?0:1
