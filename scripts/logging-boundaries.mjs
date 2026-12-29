import { stripTypeScriptTypes } from 'node:module'
import {createHash} from 'node:crypto'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdir,mkdtemp,readFile,readdir,writeFile,appendFile,rm,rename,stat} from 'node:fs/promises'
import {join,dirname,basename} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
const paths = ['tabby-terminal/src/recording/dailySessionLog.ts', 'tabby-terminal/src/recording/serialRecording.ts']
const src = await Promise.all(paths.map(p=>readFile(new URL('../'+p,import.meta.url),'utf8')))
const uri=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64')
const compile=s=>stripTypeScriptTypes(s,{mode:'transform'})
const daily=uri(compile(src[0]))
const {DailySessionLog}=await import(daily)
const {SerialRecordingController}=await import(uri(compile(src[1]).replace("'./dailySessionLog'",JSON.stringify(daily))))
const sha=b=>createHash('sha256').update(b).digest('hex')
const base={commit:'7d5535406d1ac3bd76b3450c807d6eb60767f74e',sourceSHA256:Object.fromEntries(paths.map((p,i)=>[p,sha(src[i])]))}
const sample=(id,i,size=256)=>{const b=Buffer.alloc(size);b.writeUInt32LE(id,0);b.writeUInt32LE(i,4);for(let k=8;k<size;k++)b[k]=(id*31+i*23+k*7)&255;return b}
const clock=new Date(2026,11,29,23,59,30).getTime()
const options=directory=>({directory,profile:'..\\../../CON:bad',port:'COM6/host:22',filenamePattern:'{profile}-{port}-{date}',maxSegmentBytes:16*1024,timestampText:true})
if(process.argv[2]==='crash-child'){
 const dir=process.argv[3], w=new DailySessionLog(options(dir))
 for(let i=0;i<100;i++) assert(w.append(sample(1,i),true,new Date(clock+i*1000)))
 const durable=await w.flush()
 assert.equal(durable.writtenRawBytes,25600);process.send({kind:'durable',status:durable})
 for(let i=100;i<250;i++)assert(w.append(sample(1,i),true,new Date(clock+i*1000)))
 process.send({kind:'queued',status:w.snapshot()})
 setInterval(()=>{},1000)
} else if(process.argv[2]==='wall'){
 const seconds=Number(process.argv[3]), report=process.argv[4]
 assert(Number.isInteger(seconds)&&seconds>0&&report)
 const dir=await mkdtemp(join(tmpdir(),'wd-rc7-wall-'))
 const states=[], pending=[], hashes=[], expected=[]
 for(let i=0;i<3;i++){
  const list=[];const controller=new SerialRecordingController(s=>{if(s.rawPath&&!list.includes(s.rawPath))list.push(s.rawPath)})
  controller.start({directory:dir,filenamePattern:'{profile}-{date}',maxFileSizeMiB:1,timestampText:i!==1},'Same name','SYNTHETIC-ONLY')
  states.push({controller,list});hashes.push(createHash('sha256'));pending.push(0);expected.push(0)
 }
 const start=performance.now();let seq=0;let peakRss=process.memoryUsage().rss;let nextCheckpoint=60000
 const save=async data=>{const row={...base,...data};await writeFile(report+'.tmp',JSON.stringify(row,null,2)+'\n');await rename(report+'.tmp',report);await appendFile(report+'.jsonl',JSON.stringify(row)+'\n');console.log(JSON.stringify(row))}
 await save({phase:'running',wallElapsedSeconds:0,seq,expectedBytes:[...expected],peakRss,peakPending:[...pending]})
 try{
  while(performance.now()-start<seconds*1000){
   await new Promise(r=>setTimeout(r,100))
   for(let i=0;i<states.length;i++){
    const s=states[i],data=sample(i+1,seq,512)
    // actual elapsed time, independently simulated local date boundary at halfway and one rollback.
    let at=clock+performance.now()-start
    if(seq>=seconds*5&&seq<seconds*5+50)at-=3600000
    assert(s.controller.append(data,false,new Date(at)))
    hashes[i].update(data);expected[i]+=data.length
    pending[i]=Math.max(pending[i],s.controller.status.pendingBytes)
   }
   seq++;peakRss=Math.max(peakRss,process.memoryUsage().rss)
   if(performance.now()-start>=nextCheckpoint) {
    const status=await Promise.all(states.map(s=>s.controller.flush()))
    await save({phase:'running',wallElapsedSeconds:(performance.now()-start)/1000,seq,status,expectedBytes:[...expected],peakRss,peakPending:[...pending]})
    while(nextCheckpoint<=performance.now()-start)nextCheckpoint+=60000
   }
  }
  const results=[]
  for(let i=0;i<states.length;i++){
   const s=states[i],status=await s.controller.stop(), h=createHash('sha256')
   let n=0
   for(const p of s.list){const b=await readFile(p);h.update(b);n+=b.length}
   const actual=h.digest('hex'),want=hashes[i].digest('hex')
   assert.equal(actual,want);assert.equal(n,expected[i]);assert.equal(status.pendingBytes,0);assert.equal(status.state,'closed');assert.equal(status.acceptedBytes,expected[i]);assert.equal(status.writtenRawBytes,expected[i]);assert.equal(status.uncertainRawBytes,0)
   results.push({expected:expected[i],bytes:n,actual,want,files:s.list.length,status})
  }
  assert(performance.now()-start>=seconds*1000)
  await save({phase:'complete',wallElapsedSeconds:(performance.now()-start)/1000,seq,results,peakRss,peakPending:[...pending],samplesPerSession:seq,allRawSHAExact:true})
 }finally{await rm(dir,{recursive:true,force:true})}
} else {
 const dir=await mkdtemp(join(tmpdir(),'wd-rc6-crash-'))
 try{
  const result={...base}
  const work=join(dir,'crash')
  const child=spawn(process.execPath,[new URL(import.meta.url).pathname,'crash-child',work],{stdio:['ignore','ignore','inherit','ipc']})
  let committed,queued
  child.on('message',m=>{if(m.kind==='durable')committed=m.status;if(m.kind==='queued'){queued=m.status;child.kill('SIGKILL')}})
  const [code,signal]=await once(child,'exit')
  assert.equal(signal,'SIGKILL');assert.equal(committed.writtenRawBytes,25600);assert.equal(queued.acceptedBytes,64000)
  const files=(await readdir(work)).filter(p=>p.endsWith('.raw')).sort((a,b)=>Number(a.match(/-(\d+)\.raw$/)[1])-Number(b.match(/-(\d+)\.raw$/)[1]))
  const before=new Map(),ordered=[]
  for(const p of files){const b=await readFile(join(work,p));before.set(p,sha(b));ordered.push(b)}
  const data=Buffer.concat(ordered)
  const first=Buffer.concat(Array.from({length:250},(_,i)=>sample(1,i)))
  assert(data.equals(first.subarray(0,data.length)));assert(data.length>=25600&&data.length<=64000)
  // A second process/session gets wholly new names despite identical profile, same local day and data.
  const w=new DailySessionLog(options(work))
  for(let i=0;i<100;i++)assert(w.append(sample(2,i),true,new Date(clock+i*1000)))
  const s=await w.close();assert.equal(s.writtenRawBytes,25600)
  for(const [p,h] of before)assert.equal(sha(await readFile(join(work,p))),h)
  const fresh=(await readdir(work)).filter(p=>p.endsWith('.raw')&&!before.has(p)).sort((a,b)=>Number(a.match(/-(\d+)\.raw$/)[1])-Number(b.match(/-(\d+)\.raw$/)[1]))
  assert.equal(sha(Buffer.concat(await Promise.all(fresh.map(p=>readFile(join(work,p)))))),sha(Buffer.concat(Array.from({length:100},(_,i)=>sample(2,i)))))
  assert(files.every(p=>basename(p)===p&&!p.includes('/')&&!p.includes('\\')&&!p.includes(':')))
  result.crash={checkpointSyncedBytes:25600,acceptedBeforeKill:queued.acceptedBytes,writtenSnapshotBeforeKill:queued.writtenRawBytes,recoveredBytes:data.length,unconfirmedTailBytes:64000-data.length,oldFiles:files.length,newFiles:fresh.length,oldFilesUnchanged:true,restartSHAExact:true}
  // Actual FS path failure and explicit manual restart: no silent overwrite, no accepted bytes misreported.
  const fault=join(dir,'fault'), displaced=join(dir,'displaced')
  const controller=new SerialRecordingController()
  const cfg={directory:fault,maxFileSizeMiB:1,filenamePattern:'{profile}-{date}',timestampText:true}
  assert(controller.start(cfg,'Same name','COM6'));assert(controller.append(sample(3,0),false,new Date(clock)));await controller.flush()
  const prior=controller.status.rawPath;const old=await readFile(prior)
  await rename(fault,displaced);await writeFile(fault,'not a directory')
  assert(controller.append(sample(3,1),false,new Date(clock+60000)))
  const failed=await controller.flush();assert.equal(failed.state,'failed');assert.equal(failed.uncertainRawBytes,256);assert.equal(failed.writtenRawBytes,256)
  assert.equal(controller.append(sample(3,2)),false)
  await controller.stop();await rm(fault);await rename(displaced,fault)
  assert(controller.start(cfg,'Same name','COM6'));assert(controller.append(sample(3,3),false,new Date(clock+60000)));const restored=await controller.stop()
  assert.equal(restored.state,'closed');assert.equal(restored.writtenRawBytes,256);assert.equal(sha(await readFile(prior)),sha(old))
  result.actualPathIOFault={state:failed.state,accepted:failed.acceptedBytes,written:failed.writtenRawBytes,uncertain:failed.uncertainRawBytes,rejected:256,restartState:restored.state,restartBytes:restored.writtenRawBytes,priorUnchanged:true}
  console.log(JSON.stringify(result,null,2))
 }finally{await rm(dir,{recursive:true,force:true})}
}
