import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {StringDecoder} from 'node:string_decoder'
import {scanThroughput,frame,CAP_BYTES,dayFiles,dayBytes,assertFrozenDay} from './serial-soak-scan.mjs'
const nonce='SMOKE_0123456789abcdef',ts='[2026-12-30 08:55:00.000 +00:00] '
const stem='WD-SOAK-B-COM293-2026-12-30-0123456789abcdef'
const sha=b=>createHash('sha256').update(b).digest('hex')
const data=(id,n)=>Buffer.concat(Array.from({length:n},(_,i)=>frame(id,i+1,nonce)))
const pre=1001,newCount=1200,old=data('B1',pre),fresh=data('B2',newCount),all=Buffer.concat([old,fresh]),st={sessions:{B1:{rx:pre,closed:true,paused:true,txBytes:0,events:[],sentSHA256:sha(old)},B2:{rx:newCount,paused:true,txBytes:0,events:[],sentSHA256:sha(fresh)}}}
async function seed(d,{midnight=false}={}){
 const out=[],decoder=new StringDecoder('utf8');let i=0,seg=1
 const transition=midnight? 700*512+Buffer.from('WD_SOAK_B1_000701_'+nonce+'_').length+1:Infinity
 while(i<all.length){
  const date=i<transition?'2026-12-30':'2026-12-31'
  const size=Math.min(CAP_BYTES,all.length-i,i<transition?transition-i:Infinity)
  const b=all.subarray(i,i+size),base=stem.replace('2026-12-30',date)+'-'+String(seg).padStart(4,'0')
  await writeFile(join(d,base+'.raw'),b)
  const text=Buffer.from(decoder.write(b).split(/(?<=\n)/).filter(Boolean).map(l=>ts.replace('2026-12-30',date)+l).join(''))
  for(let j=0,part=1;j<text.length;part++){
   let end=Math.min(text.length,j+CAP_BYTES);while(end>j&&end<text.length&&(text[end]&0xc0)===0x80)end--
   const n=base+(part===1?'':'-text-'+String(part).padStart(4,'0'))+'.log';await writeFile(join(d,n),text.subarray(j,end));out.push(n);j=end
  }
  i+=size;seg++
 }
 assert.equal(decoder.end(),'')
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

test('natural two-day fixture model: RAW boundary inside Unicode scalar and text line, exact global generation and date proof',async()=>{
 const d=await mkdtemp(join(tmpdir(),'throughput-audit-'))
 try{
  const names=await seed(d,{midnight:true})
  const x=await scanThroughput(d,st,async()=>st,nonce,{finalIds:['B1','B2']})
  assert.equal(x.B1.rawSHA256,sha(old));assert.equal(x.B2.rawSHA256,sha(fresh));assert.equal(x.B1.textCount,pre);assert.equal(x.B2.textCount,newCount)
  assert.deepEqual(x.calendar.B.dates,['2026-12-30','2026-12-31']);assert.equal(x.calendar.B.dateBoundaries.length,1);assert.ok(x.calendar.B.dateBoundaries[0].streamOffset%512>0)
  assert.equal(x.B1.sessionKey,x.B2.sessionKey)
  const freeze=Object.fromEntries(['B1','B2'].map(id=>[id,{count:x[id].count,sha:x[id].rawSHA256,textSHA:x[id].textSHA}]))
  await scanThroughput(d,st,async()=>st,nonce,{freeze})
  // An unchanged date would make that short prior segment illegal.
  const n=names.find(n=>n.includes('2026-12-31'))
  const buf=await import('node:fs/promises').then(fs=>fs.readFile(join(d,n)))
  await writeFile(join(d,n),Buffer.from(buf.toString('utf8').replaceAll('2026-12-31','2026-12-30')))
  await assert.rejects(scanThroughput(d,st,async()=>st,nonce,{finalIds:['B1','B2']}),/timestamp\/filename day mismatch/)
 }finally{await rm(d,{recursive:true,force:true})}
})

test('completed local day exact file set and bytes frozen, new date grows; reject mutation/deletion/addition',async()=>{
 const d=await mkdtemp(join(tmpdir(),'serial-midnight-audit-'))
 try{
  await seed(d,{midnight:true});const x=await scanThroughput(d,st,async()=>st,nonce,{finalIds:['B1','B2']});const oldDay='2026-12-30',newDay='2026-12-31',frozen=dayFiles(x.fileProof,oldDay);assert.ok(Object.keys(frozen).length>=2);assert.ok(dayBytes(dayFiles(x.fileProof,newDay))>0);assertFrozenDay(x.fileProof,oldDay,frozen)
  assert.deepEqual(x.calendar.B.dayStamps[oldDay],{first:Date.parse('2026-12-30T08:55:00.000+00:00'),last:Date.parse('2026-12-30T08:55:00.000+00:00')});assert.equal(x.calendar.B.dayStamps[newDay].first,Date.parse('2026-12-31T08:55:00.000+00:00'))
  const n=Object.keys(frozen)[0],changed={...x.fileProof,[n]:{...frozen[n],sha256:'bad'}};assert.throws(()=>assertFrozenDay(changed,oldDay,frozen),/completed local-day files changed/)
  const deleted={...x.fileProof};delete deleted[n];assert.throws(()=>assertFrozenDay(deleted,oldDay,frozen),/completed local-day files changed/)
  assert.throws(()=>assertFrozenDay({...x.fileProof,extra:frozen[n]},oldDay,frozen),/completed local-day files changed/)
  const next=Object.entries(dayFiles(x.fileProof,newDay))[0];assertFrozenDay({...x.fileProof,[next[0]]:{...next[1],bytes:next[1].bytes+512}},oldDay,frozen)
 }finally{await rm(d,{recursive:true,force:true})}
})
