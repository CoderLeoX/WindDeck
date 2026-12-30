import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {scanThroughput,frame,CAP_BYTES} from './throughput-scan.mjs'
const nonce='SMOKE_0123456789abcdef',ts='[2026-12-30 08:55:00.000 +00:00] '
const stem='WD-SOAK-B-12345-2026-12-30-0123456789abcdef'
const sha=b=>createHash('sha256').update(b).digest('hex')
const data=(id,n)=>Buffer.concat(Array.from({length:n},(_,i)=>frame(id,i+1,nonce)))
const pre=1001,newCount=1200,old=data('B1',pre),fresh=data('B2',newCount),all=Buffer.concat([old,fresh]),st={sessions:{B1:{rx:pre,closed:true,paused:true,txBytes:0,events:[],sentSHA256:sha(old)},B2:{rx:newCount,paused:true,txBytes:0,events:[],sentSHA256:sha(fresh)}}}
async function seed(d){
 const out=[]
 for(let i=0,seg=1;i<all.length;i+=CAP_BYTES,seg++){
  const b=all.subarray(i,i+CAP_BYTES),base=stem+'-'+String(seg).padStart(4,'0')
  await writeFile(join(d,base+'.raw'),b)
  const text=Buffer.from(b.toString('ascii').split(/(?<=\n)/).filter(Boolean).map(l=>ts+l).join(''))
  for(let j=0,part=1;j<text.length;j+=CAP_BYTES,part++){const n=base+(part===1?'':'-text-'+String(part).padStart(4,'0'))+'.log';await writeFile(join(d,n),text.subarray(j,j+CAP_BYTES));out.push(n)}
 }
 return out
}
test('independent text split inside a line + two RAW slices + same endpoint B1/B2 all exact',async()=>{
 const d=await mkdtemp(join(tmpdir(),'throughput-audit-'))
 try{const names=await seed(d);assert.ok(names.some(n=>n.includes('-text-0002')))
 const x=await scanThroughput(d,st,async()=>st,nonce,{finalIds:['B1','B2']})
 assert.equal(x.B1.rawSHA256,sha(old));assert.equal(x.B2.rawSHA256,sha(fresh));assert.equal(x.B2.textCount,newCount);assert.equal(x.B1.sessionKey,x.B2.sessionKey)
 assert.equal(Object.values(x.fileProof).filter(y=>y.kind==='raw').length,2)
 assert.equal(Object.values(x.fileProof).filter(y=>y.kind==='log'&&y.part>1).length,1)
 const freeze={B1:{count:x.B1.count,sha:x.B1.rawSHA256,textSHA:x.B1.textSHA},B2:{count:x.B2.count,sha:x.B2.rawSHA256,textSHA:x.B2.textSHA}}
 const stopped={sessions:{...st.sessions,B2:{...st.sessions.B2,rx:newCount+1,postStopSent:true,sentSHA256:'different after post-stop'}}}
 const after=await scanThroughput(d,stopped,async()=>stopped,nonce,{freeze});assert.equal(after.B2.count,newCount)
 }finally{await rm(d,{recursive:true,force:true})}
})
test('reject missing or corrupted independent text part',async()=>{
 const d=await mkdtemp(join(tmpdir(),'throughput-audit-'))
 try{const names=await seed(d);await writeFile(join(d,names.find(n=>n.includes('-text-0002'))),Buffer.from('invalid'))
 await assert.rejects(scanThroughput(d,st,async()=>st,nonce,{finalIds:['B1','B2']}))
 }finally{await rm(d,{recursive:true,force:true})}
})
test('reject modified nonce / payload even if frame sequences unchanged',async()=>{
 const d=await mkdtemp(join(tmpdir(),'throughput-audit-'))
 try{await seed(d);const b=Buffer.from(all.subarray(0,CAP_BYTES));b[100]^=1;await writeFile(join(d,stem+'-0001.raw'),b)
 await assert.rejects(scanThroughput(d,st,async()=>st,nonce,{finalIds:['B1','B2']}),/RAW exact payload mismatch/)
 }finally{await rm(d,{recursive:true,force:true})}
})
