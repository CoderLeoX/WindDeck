import { stripTypeScriptTypes } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, open, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
// Load the real source from this checkout. No copied logger implementation.
const paths=['tabby-terminal/src/recording/dailySessionLog.ts','tabby-terminal/src/recording/serialRecording.ts','tabby-ssh/src/session/shellReceive.ts','tabby-serial/src/api.ts','tabby-serial/src/serialPayload.ts']
const source=Object.fromEntries(await Promise.all(paths.map(async path=>[path,await readFile(new URL('../'+path,import.meta.url),'utf8')])))
const args=process.argv.slice(2)
const wall=args.includes('--wall')
const checkpointArg=args.indexOf('--checkpoint')
const checkpoint=checkpointArg===-1?undefined:args[checkpointArg+1]
if(args.some((arg,i)=>arg!=='--wall'&&arg!=='--checkpoint'&&!(checkpointArg!==-1&&i===checkpointArg+1))||checkpointArg!==-1&&(!wall||!checkpoint||checkpoint.startsWith('--')))throw Error('Usage: node scripts/logging-soak.mjs [--wall [--checkpoint FILE]]')

const uri = code => 'data:text/javascript;base64,' + Buffer.from(code).toString('base64')
const compile = s => stripTypeScriptTypes(s,{mode:'transform'})
const daily = uri(compile(source['tabby-terminal/src/recording/dailySessionLog.ts']))
const { DailySessionLog } = await import(daily)
const controller = uri(compile(source['tabby-terminal/src/recording/serialRecording.ts']).replace("'./dailySessionLog'",JSON.stringify(daily)).replace('"./dailySessionLog"',JSON.stringify(daily)))
const {SerialRecordingController}=await import(controller)
const {receiveSSHShellData}=await import(uri(compile(source['tabby-ssh/src/session/shellReceive.ts'])))
const serialCode=source['tabby-serial/src/api.ts']
const serialMethod=serialCode.slice(serialCode.indexOf('    private handleReceivedBytes ('),serialCode.indexOf('\n    start (): Promise<void>'))
const {dispatchSerialReceiveChunk}=await import(uri(compile(source['tabby-serial/src/serialPayload.ts'])))
const Serial=new Function('dispatchSerialReceiveChunk',compile('class Serial {'+serialMethod+'}\n')+'\nreturn Serial')(dispatchSerialReceiveChunk)
const result={baselineCommit:'f72b1a0be88e0521e1d7e7cbf12ae8d1bf48d330',baselineTree:'7276e667527c1590c0161620d1617221c953cdae',kind:wall?'actual wall-clock synthetic RX stress (120s target)':'virtual-time native-file-handle stress (not 24h wall clock)',runtime:process.version,timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,sourceSHA256:Object.fromEntries(paths.map(path=>[path,createHash('sha256').update(source[path]).digest('hex')]))}
const directory=await mkdtemp(join(tmpdir(),'winddeck-long-log-'))
try {
const block=wall?1024:128, n=wall?1200:86400, start=new Date(2026,11,29,12,0,0).getTime()
let peakRss=process.memoryUsage().rss, startRss=peakRss, peakHeap=process.memoryUsage().heapUsed, fsHandles=0, peakHandles=0, openedHandles=0
function wrappedStorage({gate,failAfter,failSync}={}) {
 let written=0
 return {mkdir:async p=>{await mkdir(p,{recursive:true})},openExclusive:async p=>{
   const handle=await open(p,'ax',0o600);fsHandles++;openedHandles++;peakHandles=Math.max(peakHandles,fsHandles)
   let closed=false
   return {write:async (data,offset,length,position)=>{
     if(gate)await gate
     if(failAfter!==undefined&&written>=failAfter)throw Error('synthetic ENOSPC')
     const size=failAfter!==undefined?Math.min(length,failAfter-written):length
     const got=await handle.write(data,offset,size,position);written+=got.bytesWritten;return got
   },sync:async()=>{if(failSync)throw Error('synthetic fsync EIO');await handle.sync()},close:async()=>{if(!closed){closed=true;try{await handle.close()}finally{fsHandles--}}}}
 }}
}
function sample(id,seq,at){const b=Buffer.alloc(block);b.writeUInt32LE(id,0);b.writeUInt32LE(seq,4);b.writeBigInt64LE(BigInt(at),8);for(let k=16;k<block;k++)b[k]=(id*43+seq*31+k*17)&255;return b}
function setup(id,type,text){const seen=[];let peakPending=0;let displayed=0;let reconnects=0;const hash=createHash('sha256');const controller=new SerialRecordingController(status=>{if(status.rawPath&&!seen.includes(status.rawPath))seen.push(status.rawPath)},(opt,notify)=>new DailySessionLog(opt,notify,{storage:wrappedStorage()}))
 const config={autoStart:true,directory,filenamePattern:'{profile}-{date}',timestampText:text,maxFileSizeMiB:1,recordProtocolRx:true}
 const endpoint=type==='ssh'?'test.synthetic:22':'COM47';const serial=new Serial()
 serial.recording=controller;serial.closingRequested=false;serial.protocolOwnedAtClose=false;serial.rxHexDumpEnabled=false;serial.emitOutput=bytes=>{displayed+=bytes.length};serial.xmodem={splitReceive:data=>{if(data.readUInt32LE(4)%100===0)return {protocol:data.subarray(0,8),ordinary:data.subarray(8)};return {protocol:Buffer.alloc(0),ordinary:data}}}
 return {id,type,text,controller,config,endpoint,seen,hash,prepare:()=>controller.prepareConnection(config,'Same name',endpoint),rx:(bytes,receivedAt)=>{
 hash.update(bytes)
 if(type==='ssh')receiveSSHShellData(bytes,b=>displayed+=b.length,controller,receivedAt)
 else serial.handleReceivedBytes(bytes,receivedAt)
 bytes.fill(0xaa)
 const s=controller.status;peakPending=Math.max(peakPending,s.pendingBytes)
 },reconnect:async()=>{await controller.flush();await controller.prepareConnection(config,'Same name',endpoint);reconnects++},stats:()=>({peakPending,displayed,reconnects})}
}
const sessions=[setup(1,'serial',true),setup(2,'serial',false),setup(3,'ssh',true)]
for(const s of sessions)await s.prepare()
const began=performance.now()
for(let i=0;i<n;i++){
 if(wall)await new Promise(resolve=>setTimeout(resolve,100))
 let clock=wall?Date.now():start+1000*i
 if(!wall&&i>=50000&&i<65000)clock-=6*3600*1000 // explicit day rollback and re-entry
 for(const s of sessions)s.rx(sample(s.id,i,clock),new Date(clock))
 if(i===n/4||i===n/2||i===n*3/4)await Promise.all(sessions.map(s=>s.reconnect()))
 if(wall?i%100===99:i%256===255){await Promise.all(sessions.map(s=>s.controller.flush()));const m=process.memoryUsage();peakRss=Math.max(peakRss,m.rss);peakHeap=Math.max(peakHeap,m.heapUsed);if(checkpoint)await writeFile(checkpoint,JSON.stringify({baselineCommit:result.baselineCommit,elapsedSeconds:(performance.now()-began)/1000,recordsPerSession:i+1,acceptedBytes:sessions.map(s=>s.controller.status.acceptedBytes),pendingBytes:sessions.map(s=>s.controller.status.pendingBytes),status:sessions.map(s=>s.controller.status.state),rss:m.rss,files:sessions.map(s=>s.seen.length)},null,2))}
}
result.sessions=[]
const allPaths=[]
for(const s of sessions){
 const status=await s.controller.stop()
 assert.equal(status.state,'closed');assert.equal(status.acceptedBytes,n*block);assert.equal(status.writtenRawBytes,n*block);assert.equal(status.uncertainRawBytes,0);assert.equal(status.rejectedBytes,0);assert.equal(status.rawPendingBytes,0);assert.equal(status.pendingBytes,0)
 const actualHash=createHash('sha256');let next=0, bytes=0, duplicateOrWrong=0;const dates=[]
 for(const p of s.seen){const raw=await readFile(p);allPaths.push(p);bytes+=raw.length;assert.ok(raw.length>0&&raw.length<=1024*1024);assert.equal(raw.length%block,0);actualHash.update(raw);dates.push(p.match(/\d{4}-\d{2}-\d{2}/)?.[0]);for(let i=0;i<raw.length;i+=block){if(raw.readUInt32LE(i)!==s.id||raw.readUInt32LE(i+4)!==next)duplicateOrWrong++;next++}}
 const expected=s.hash.digest('hex'), actual=actualHash.digest('hex')
 assert.equal(actual,expected);assert.equal(next,n);assert.equal(duplicateOrWrong,0)
 await s.controller.prepareConnection(s.config,'Same name',s.endpoint);assert.equal(s.controller.append(Buffer.from('manual-stop-late')),false)
 result.sessions.push({id:s.id,type:s.type,timestampText:s.text,expectedBytes:n*block,writtenBytes:bytes,expectedSHA256:expected,actualSHA256:actual,rawFiles:s.seen.length,distinctDates:[...new Set(dates)],dayOrder:dates.filter((d,i)=>i===0||d!==dates[i-1]),missingRecords:n-next,duplicateOrWrongRecords:duplicateOrWrong,status:{state:status.state,pending:status.pendingBytes,uncertain:status.uncertainRawBytes,rejected:status.rejectedBytes},...s.stats()})
}
assert.equal(new Set(allPaths).size,allPaths.length);assert.equal(fsHandles,0)
result.elapsedWallClockSeconds=(performance.now()-began)/1000;result.nativeFiles={raw:allPaths.length,text:(await readdir(directory)).filter(p=>p.endsWith('.log')).length,collisionCount:allPaths.length-new Set(allPaths).size,openHandlesAfterClose:fsHandles,peakOpenHandles:peakHandles,openedHandles}
result.memory={startRss,peakRss,peakHeap,configuredQueueLimit:16*1024*1024}
if(!wall){
const faults=[]
async function fault(type,opts,feed){
 const paths=[];const writer=new DailySessionLog({directory,profile:type,port:'synthetic',maxPendingBytes:65536,maxSegmentBytes:8192},s=>{if(s.rawPath&&!paths.includes(s.rawPath))paths.push(s.rawPath)},{storage:wrappedStorage(opts)})
 const accepted=await feed(writer);const closed=await writer.close();let stored=0;for(const p of paths)stored+=(await readFile(p)).length
 assert.equal(closed.state,'failed');assert.equal(closed.acceptedBytes,accepted);assert.equal(closed.acceptedBytes,closed.writtenRawBytes+closed.uncertainRawBytes);assert.equal(closed.writtenRawBytes,stored);assert.equal(closed.pendingBytes,0);assert.equal(closed.rawPendingBytes,0);assert.equal(fsHandles,0)
 faults.push({type,storedBytes:stored,files:paths.length,acceptedBytes:accepted,writtenRawBytes:closed.writtenRawBytes,uncertainRawBytes:closed.uncertainRawBytes,rejectedBytes:closed.rejectedBytes,error:closed.error,openHandles:fsHandles})
}
await fault('ENOSPC partial write',{failAfter:32},async w=>{w.append(Buffer.alloc(128,1));w.append(Buffer.alloc(128,2));return 256})
await fault('fsync EIO',{failSync:true},async w=>{w.append(Buffer.alloc(128,1));await w.flush();return 128})
let gateRelease;const gate=new Promise(r=>gateRelease=r)
await fault('blocked disk bounded admission',{gate},async w=>{let accepted=0;let peak=0;for(let i=0;i<12;i++){if(w.append(Buffer.alloc(8192,i)))accepted+=8192;peak=Math.max(peak,w.snapshot().pendingBytes)}assert.ok(peak<=65536);result.faultQueuePeak=peak;gateRelease();return accepted})
result.faults=faults
const faultPaths=[],goodPaths=[]
function watch(list){return status=>{if(status.rawPath&&!list.includes(status.rawPath))list.push(status.rawPath)}}
const failed=new DailySessionLog({directory,profile:'isolated-fault',port:'synthetic',maxSegmentBytes:1024},watch(faultPaths),{storage:wrappedStorage({failAfter:127})})
const good=new DailySessionLog({directory,profile:'isolated-healthy',port:'synthetic',maxSegmentBytes:1024},watch(goodPaths),{storage:wrappedStorage()})
const expected=createHash('sha256')
for(let i=0;i<400;i++){const b=Buffer.alloc(128,i);expected.update(b);good.append(b);if(i<3)failed.append(b);if(i%10===0)await Promise.all([failed.flush(),good.flush()])}
const [fs,gs]=await Promise.all([failed.close(),good.close()])
const actual=createHash('sha256');for(const p of goodPaths)actual.update(await readFile(p));const a=actual.digest('hex'),e=expected.digest('hex')
assert.equal(a,e);assert.equal(gs.state,'closed');assert.equal(gs.writtenRawBytes,51200);assert.equal(fs.state,'failed');assert.equal(fs.writtenRawBytes,127);assert.equal(fsHandles,0)
result.isolation={healthySHA:a,expectedSHA:e,healthyBytes:gs.writtenRawBytes,healthyFiles:goodPaths.length,healthyRejected:gs.rejectedBytes,failedState:fs.state,failedWritten:fs.writtenRawBytes,failedUncertain:fs.uncertainRawBytes,failedRejected:fs.rejectedBytes,openHandlesAfterClose:fsHandles}
}
result.diskCleanup={directory,filesBeforeCleanup:(await readdir(directory)).length}
} finally {
    await rm(directory,{recursive:true,force:true})
}
result.diskCleanup.removed=true
console.log(JSON.stringify(result,null,2))
