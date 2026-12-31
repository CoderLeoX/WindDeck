import { mkdtemp,readdir,readFile,rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { DailySessionLog } from '../../tabby-terminal/src/recording/dailySessionLog.ts'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording.ts'
const dates=[new Date(2026,11,30,23,59,59),new Date(2026,11,31,0,0,1)]
const text='甲🙂A€中\n第一行\r\n终点'
const buf=Buffer.from(text)
const temp=async fn=>{const p=await mkdtemp(join(tmpdir(),'rc20-matrix-'));try{await fn(p)}finally{await rm(p,{recursive:true,force:true})}}
async function content(dir, prefix) {
  const names=(await readdir(dir)).filter(x=>x.endsWith('.raw')&&(!prefix||x.startsWith(prefix))).sort((a,b)=>Number(a.match(/-(\d+)\.raw$/)[1])-Number(b.match(/-(\d+)\.raw$/)[1]))
  const raw=Buffer.concat(await Promise.all(names.map(n=>readFile(join(dir,n)))))
  const text=(await Promise.all(names.map(n=>readFile(join(dir,n.replace(/\.raw$/,'.log')),'utf8')))).join('')
  return {raw,text}
}
let count=0
for(let segment=1;segment<=9;segment++){
  for(let chunk=1;chunk<=7;chunk++){
    for(const cut of [0,1,2,3,4,buf.length-1]){
      await temp(async dir=>{
        const log=new DailySessionLog({directory:dir, profile:'matrix',port:'none',timestampText:true,timestampFormat:'%v',maxSegmentBytes:segment},undefined,{now:()=>dates[0],sessionId:'matrix'})
        for(let i=0;i<buf.length;){
          const end=Math.min(i+chunk, i<cut?cut:buf.length,buf.length)
          assert.ok(log.append(buf.subarray(i,end),true,i<cut?dates[0]:dates[1]))
          i=end
        }
        assert.equal((await log.close()).state,'closed')
        assert.deepEqual(await content(dir),{raw:buf,text})
      })
      count++
    }
  }
}
for(const mode of ['pause','protocol-excluded','protocol-included']) {
  await temp(async dir=>{
    let generation=0
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog({...opts,maxSegmentBytes:2},notify,{now:()=>dates[0],sessionId:'gen'+ ++generation}))
    const settings={directory:dir,timestampText:true,timestampFormat:'%v',recordProtocolRx:mode==='protocol-included'}
    assert.ok(c.start(settings,'first','COM-FAKE'))
    const oldGen=c.recordingGeneration
    assert.ok(c.append(Buffer.from([0xe4,0xb8]),false,dates[0]))
    if(mode==='pause')assert.ok(c.pause())
    assert.ok(c.append(Buffer.from('HIDE'),mode!=='pause',dates[1]))
    if(mode==='pause'){assert.equal(c.pausedExcludedBytes,4);assert.ok(c.resume())}
    assert.ok(c.append(Buffer.from([0xad]),false,dates[1]))
    assert.ok(c.append(Buffer.from([0xe4]),false,dates[1]))
    assert.equal((await c.stop()).state,'closed')
    const first=await content(dir,'first-')
    assert.equal(first.text,'���')
    assert.deepEqual(first.raw,Buffer.concat([Buffer.from([0xe4,0xb8]),mode==='protocol-included'?Buffer.from('HIDE'):Buffer.alloc(0),Buffer.from([0xad,0xe4])]))
    assert.ok(c.start(settings,'second','COM-FAKE'))
    assert.notEqual(c.recordingGeneration,oldGen)
    assert.ok(c.append(Buffer.from([0xb8,0xad]),false,dates[1]))
    assert.ok(c.append(Buffer.from('中'),false,dates[1]))
    assert.equal((await c.stop()).state,'closed')
    assert.equal((await content(dir,'second-')).text,'��中')
  })
  count++
}
console.log(count+' independent UTF8 rotation/controller continuity scenarios PASS')
