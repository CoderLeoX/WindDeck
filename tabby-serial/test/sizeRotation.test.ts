import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,readdir,readFile,writeFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DailySessionLog, type LogStorage } from '../../tabby-terminal/src/recording/dailySessionLog'
import { SerialRecordingController, normalizeSerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording'

const day=(d:number)=>new Date(2026,11,d,0,0,1)
const temp=async(fn:(dir:string)=>Promise<void>)=>{const dir=await mkdtemp(join(tmpdir(),'serial-size-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
const opts=(directory:string)=>({directory,profile:'fixture',port:'COM-FAKE'})
async function rawParts(dir:string) {
    const names=(await readdir(dir)).filter(x=>x.endsWith('.raw')).sort()
    return {names,parts:await Promise.all(names.map(x=>readFile(join(dir,x))))}
}
test('oversized binary chunk splits exactly, keeps ordering and does not create empty segment',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:4})
    const data=Buffer.from([0,255,128,6,11,21,4,0,5,7,8,9])
    log.append(data,true,day(27))
    const s=await log.flush()
    assert.equal(s.state,'recording');assert.equal(s.writtenRawBytes,data.length)
    const a=await rawParts(dir)
    assert.deepEqual(a.parts.map(x=>x.length),[4,4,4])
    assert.deepEqual(Buffer.concat(a.parts),data)
    assert.equal(s.rawPath,join(dir,a.names[2]))
    await log.close()
    assert.equal((await rawParts(dir)).parts.length,3)
}))
test('size and capture-day rollover coexist; an exact-size segment never opens an empty next file',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:3})
    log.append(Buffer.from('ab'),true,day(27))
    log.append(Buffer.from('c'),true,day(27))
    log.append(Buffer.from('defg'),true,day(28))
    log.append(Buffer.from('hi'),true,day(28))
    await log.close()
    const {names,parts}=await rawParts(dir)
    assert.deepEqual(parts.map(x=>x.toString()),['abc','def','ghi'])
    assert.match(names[0],/2026-12-27/);assert.match(names[1],/2026-12-28/);assert.match(names[2],/2026-12-28/)
}))
test('disabled size limit keeps legacy one file per capture-day',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:0})
    log.append(Buffer.alloc(12345,255),true,day(27))
    log.append(Buffer.alloc(50,0),true,day(27))
    log.append(Buffer.alloc(8,1),true,day(28))
    await log.close()
    assert.deepEqual((await rawParts(dir)).parts.map(x=>x.length),[12395,8])
}))
test('strict profile size normalization preserves opt-in and only valid numeric MiB',()=>{
    for(const bad of [undefined,null,true,false,'1','0',-1,1.5,NaN,Infinity,4097,{},[]])assert.equal(normalizeSerialRecordingSettings({maxFileSizeMiB:bad}).maxFileSizeMiB,0)
    for(const valid of [0,1,24,4096])assert.equal(normalizeSerialRecordingSettings({maxFileSizeMiB:valid}).maxFileSizeMiB,valid)
    assert.equal(normalizeSerialRecordingSettings({maxFileSizeMiB:1}).autoStart,false)
})
test('protocol raw inclusion/exclusion counts actual captured bytes and preserves same-port reconnect',()=>temp(async dir=>{
    for(const included of [false,true]){
        const root=await mkdtemp(join(dir,'protocol-'))
        const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{now:()=>day(27)}))
        await c.prepareConnection({directory:root,autoStart:true,maxFileSizeMiB:1,recordProtocolRx:included},'fixture','COM-FAKE')
        const ordinary=Buffer.alloc(1024*1024,0x41),protocol=Buffer.from([0x43,0x06,0x04])
        assert.ok(c.append(ordinary,false,day(27)));await c.flush()
        assert.ok(c.append(protocol,true,day(27)));await c.flush()
        await c.prepareConnection({directory:root,maxFileSizeMiB:2},'fixture','COM-FAKE')
        assert.ok(c.append(Buffer.from('>'),false,day(27)));const s=await c.stop()
        const {parts}=await rawParts(root)
        assert.deepEqual(parts.map(x=>x.length),[ordinary.length,included?4:1])
        assert.deepEqual(Buffer.concat(parts),Buffer.concat([ordinary,...(included?[protocol]:[]),Buffer.from('>')]))
        assert.equal(c.protocolExcludedBytes,included?0:3)
        assert.equal(s.writtenRawBytes,ordinary.length+(included?4:1))
    }
}))
test('raw limit is independent of text expansion; each segment has corresponding sidecar and protocol gap is hidden',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:3,timestampText:true})
    log.append(Buffer.from('ab'),true,day(27))
    log.append(Buffer.from([0x06,0x15]),false,day(27))
    log.append(Buffer.from('cd'),true,day(27))
    await log.close()
    const {names,parts}=await rawParts(dir)
    assert.deepEqual(Buffer.concat(parts),Buffer.from([97,98,6,21,99,100]))
    assert.deepEqual(parts.map(x=>x.length),[3,3])
    const texts=await Promise.all(names.map(x=>readFile(join(dir,x.replace(/\.raw$/,'.log')),'utf8')))
    assert.ok(texts.every(x=>!x.includes('\x06')&&!x.includes('\x15')))
    assert.deepEqual(texts.map(x=>x.replace(/\[[^\]]+\] /g,'')),['ab','cd'])
    assert.ok(texts[0].length>3)
}))
test('short raw writes across size boundary preserve known/uncertain accounting on later ENOSPC',async()=>{
    let opens=0
    const written:Buffer[]=[]
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>{
        if(++opens===2)throw Error('ENOSPC synthetic new segment')
        return {write:async(d,o,n)=>{const count=Math.min(n,2);written.push(Buffer.from(d.subarray(o,o+count)));return {bytesWritten:count}},sync:async()=>{},close:async()=>{}}
    }}
    const log=new DailySessionLog({...opts(tmpdir()),maxSegmentBytes:3},undefined,{storage})
    assert.ok(log.append(Buffer.from('abcdefg'),true,day(27)))
    const s=await log.close()
    assert.equal(s.state,'failed');assert.match(s.error!,/ENOSPC/)
    assert.equal(s.acceptedBytes,7);assert.equal(s.writtenRawBytes,3);assert.equal(s.rawPendingBytes,0);assert.equal(s.uncertainRawBytes,4)
    assert.equal(s.pendingBytes,0);assert.equal(Buffer.concat(written).toString(),'abc')
})
test('bounded slow writer spans multiple segments without silently discarding accepted bytes',async()=>{
    let resume!:()=>void,started!:()=>void
    const gate=new Promise<void>(r=>resume=r),entered=new Promise<void>(r=>started=r)
    const files:Buffer[][]=[]
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>{
        const parts:Buffer[]=[];files.push(parts)
        return {write:async(d,o,n)=>{started();await gate;parts.push(Buffer.from(d.subarray(o,o+n)));return {bytesWritten:n}},sync:async()=>{},close:async()=>{}}
    }}
    const log=new DailySessionLog({...opts(tmpdir()),maxSegmentBytes:3,maxPendingBytes:300},undefined,{storage})
    assert.ok(log.append(Buffer.from('abcde'),true,day(27)));await entered
    assert.ok(log.append(Buffer.from('fghij'),true,day(27)))
    assert.equal(log.append(Buffer.from('k'),true,day(27)),false)
    resume()
    const s=await log.close()
    assert.equal(s.state,'failed');assert.equal(s.writtenRawBytes,10);assert.equal(s.rejectedBytes,1);assert.equal(s.uncertainRawBytes,0)
    assert.deepEqual(files.map(x=>Buffer.concat(x).toString()),['abc','def','ghi','j'])
})
test('same day concurrent sessions and local date rollback never overwrite size slices',()=>temp(async dir=>{
    const a=new DailySessionLog({...opts(dir),maxSegmentBytes:2}),b=new DailySessionLog({...opts(dir),maxSegmentBytes:2})
    for(const [i,d] of [27,28,27].entries()) {a.append(Buffer.alloc(3,10+i),true,day(d));b.append(Buffer.alloc(3,20+i),true,day(d))}
    await Promise.all([a.close(),b.close()])
    const {names,parts}=await rawParts(dir)
    assert.equal(names.length,12);assert.equal(new Set(names).size,12)
    const all=Buffer.concat(parts)
    for(const n of [10,11,12,20,21,22])assert.equal(all.filter(x=>x===n).length,3)
}))
test('size segment exclusive collision never overwrites pre-existing file',()=>temp(async dir=>{
    const existing=join(dir,'fixture-COM-FAKE-2026-12-27-fixed-0002.raw')
    await writeFile(existing,'preserve')
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:3},undefined,{sessionId:'fixed'})
    log.append(Buffer.from('abcdef'),true,day(27))
    const s=await log.close()
    assert.equal(s.state,'failed');assert.match(s.error!,/EEXIST/)
    assert.equal(s.writtenRawBytes,3);assert.equal(s.uncertainRawBytes,3)
    assert.equal(await readFile(existing,'utf8'),'preserve')
    assert.equal(await readFile(join(dir,'fixture-COM-FAKE-2026-12-27-fixed-0001.raw'),'utf8'),'abc')
}))
test('UTF-8 text stays valid across RAW size boundaries while raw bytes remain exact',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:2,timestampText:true})
    const input=Buffer.from('€a')
    log.append(input,true,day(27));await log.close()
    const {names,parts}=await rawParts(dir)
    assert.deepEqual(Buffer.concat(parts),input)
    const texts=await Promise.all(names.map(x=>readFile(join(dir,x.replace(/\.raw$/,'.log')),'utf8')))
    assert.equal(texts[0],'');assert.match(texts[1],/€a$/)
    assert.ok(texts.every(x=>!x.includes('�')))
}))


test('fragmented UTF-8 crosses midnight and multiple one-byte RAW files, completing in the receiving segment',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:1,timestampText:true,timestampFormat:'%v'})
    const input=Buffer.from('中文🙂\n')
    log.append(input.subarray(0,1),true,day(27))
    log.append(input.subarray(1),true,day(28))
    assert.equal((await log.close()).state,'closed')
    const {names,parts}=await rawParts(dir)
    assert.deepEqual(Buffer.concat(parts),input)
    assert.equal(names.length,input.length)
    const texts=await Promise.all(names.map(x=>readFile(join(dir,x.replace(/\.raw$/,'.log')),'utf8')))
    assert.equal(texts.join(''),input.toString('utf8'))
    assert.equal(texts[0],'')
    assert.equal(texts[2],'中')
    assert.equal(texts[5],'文')
    assert.equal(texts[9],'🙂')
}))

test('pause/protocol boundary still prevents UTF-8 joining across RAW rollover; Stop flushes incomplete tail',()=>temp(async dir=>{
    const log=new DailySessionLog({...opts(dir),maxSegmentBytes:2,timestampText:true,timestampFormat:'%v'})
    const left=Buffer.from([0xe4]), right=Buffer.from([0xb8,0xad])
    log.append(left,true,day(27))
    log.breakTextDecoder()
    log.append(right,true,day(28))
    log.append(left,true,day(28))
    assert.equal((await log.close()).state,'closed')
    const {names,parts}=await rawParts(dir)
    assert.deepEqual(Buffer.concat(parts),Buffer.concat([left,right,left]))
    const texts=await Promise.all(names.map(x=>readFile(join(dir,x.replace(/\.raw$/,'.log')),'utf8')))
    assert.equal(texts.join(''),'����')
    assert.ok(!texts.join('').includes('中'))
}))

test('real recording controller preserves multilingual RX at configured 1 MiB limit',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{now:()=>day(27)}))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v',maxFileSizeMiB:1},'Board','COM-FAKE'))
    const limit=1024*1024
    // Use paced 16 KiB chunks, as a real session might, to keep the
    // conservative bounded queue independent of total file length.
    for(let i=0;i<63;i++){
        assert.ok(c.append(Buffer.alloc(16*1024,0x61),false,day(27)))
        assert.equal((await c.flush()).state,'recording')
    }
    const crossing=Buffer.from('中文🙂\n')
    const lead=Buffer.alloc(16*1024-1,0x61)
    assert.ok(c.append(Buffer.concat([lead,crossing]),false,day(27)))
    const state=await c.stop()
    assert.equal(state.state,'closed')
    const {names,parts}=await rawParts(dir)
    assert.deepEqual(parts.map(x=>x.length),[limit,crossing.length-1])
    assert.deepEqual(Buffer.concat(parts),Buffer.concat([Buffer.alloc(limit-1,0x61),crossing]))
    const texts=await Promise.all(names.map(x=>readFile(join(dir,x.replace(/\.raw$/,'.log')),'utf8')))
    assert.equal(texts[0],'a'.repeat(limit-1))
    assert.equal(texts[1],crossing.toString('utf8'))
}))
