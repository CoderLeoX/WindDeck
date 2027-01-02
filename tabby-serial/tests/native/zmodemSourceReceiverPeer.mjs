/** Source-only opt-in independent lrzsz peer relay, no physical serial port. */
import {registerHooks} from 'node:module'
import {createHash} from 'node:crypto'
registerHooks({resolve(s,c,n){return n(['./xmodemSender','./zmodemUpload'].includes(s)?s+'.ts':s,c)}})
const {ZModemReceive}=await import('../../src/zmodemReceive.ts')
const fragment=Number(process.argv[2]??1)
if(!Number.isSafeInteger(fragment)||fragment<1||fragment>1024)throw Error('invalid test fragment')
const r=new ZModemReceive({
 responseTimeoutMs:1500,transportTimeoutMs:3000,maxDurationMs:12000,
 write:bytes=>new Promise((resolve,reject)=>process.stdout.write(bytes,e=>e?reject(e):resolve())),
})
process.stdin.on('data',data=>{
 for(let i=0;i<data.length;i+=fragment)r.receive(data.subarray(i,i+fragment))
})
const result=await r.download()
const evidence=result.status==='success'?{
 status:result.status, size:result.bytes.length, sha256:createHash('sha256').update(result.bytes).digest('hex'), requiresClose:result.requiresClose,
}:result
console.error('WD_RESULT '+JSON.stringify(evidence))
process.stdin.pause()
if(result.status==='success')result.bytes.fill(0)
process.exitCode=result.status==='success'?0:1
