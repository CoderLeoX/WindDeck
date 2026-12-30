import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, open, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DailySessionLog, type DailyLogStatus, type LogStorage } from '../../tabby-terminal/src/recording/dailySessionLog'
import { SerialRecordingController, type SerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording'
import { CurrentLogOpener } from '../../tabby-terminal/src/recording/currentLogOpener'

const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>resolve=r);return {resolve,promise}}
const at=(day:number)=>new Date(2026,11,day,0,0,1)
const temp=async(fn:(dir:string)=>Promise<void>)=>{const dir=await mkdtemp(join(tmpdir(),'open-current-log-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
const start=(controller:SerialRecordingController,dir:string,extra:Partial<SerialRecordingSettings>={})=>controller.prepareConnection({directory:dir,autoStart:true,...extra},'fixture','COM6')
function panel(controller:SerialRecordingController,override:{
    openPath?:(path:string)=>string|void|Promise<string>,
    showItemInFolder?:(path:string)=>void,
}={},timeoutMs=5000){
    let current=controller
    const calls:{open:string[],reveal:string[]}={open:[],reveal:[]}
    const platform={
        openPath:async (path:string)=>{calls.open.push(path);return await override.openPath?.(path)??''},
        showItemInFolder:(path:string)=>{calls.reveal.push(path);override.showItemInFolder?.(path)},
    }
    const p=new CurrentLogOpener(platform,()=>current,timeoutMs)
    return {p,calls,switchTo:(value:SerialRecordingController)=>{current=value}}
}

test('no recording consent: open action remains inert even with a configured directory',()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    await c.prepareConnection({directory:dir,autoStart:false},'fixture','COM6')
    try{
        assert.equal(c.currentLogPath,null)
        await p.open()
        assert.deepEqual(calls,{open:[],reveal:[]})
        assert.deepEqual(await readdir(dir),[])
    }finally{await c.dispose()}
}))
test('actual rollover flush chooses the new current text log, never the stale previous date',()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    await start(c,dir,{timestampText:true})
    try{
        c.append(Buffer.from('day-one\n'),false,at(27))
        await c.flush()
        const old=c.currentLogPath!
        assert.match(old,/2026-12-27.*\.log$/)
        c.append(Buffer.from('day-two\n'),false,at(28))
        // No explicit wait after appending; opener must flush queued rollover.
        await p.open()
        assert.equal(p.label,'Open current text log')
        assert.equal(p.error,null)
        assert.equal(calls.open.length,1)
        const actual=calls.open[0]
        assert.notEqual(actual,old)
        assert.match(actual,/2026-12-28.*\.log$/)
        assert.equal(actual,c.currentLogPath)
        assert.match(await readFile(actual,'utf8'),/day-two\n$/)
        assert.doesNotMatch(await readFile(actual,'utf8'),/day-one/)
        assert.deepEqual(calls.reveal,[])
    }finally{await c.dispose()}
}))
test('raw-only current and last recorded files use exact writer-created path',()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    await start(c,dir)
    try{
        c.append(Buffer.from([0,255,129,6]),false,at(27))
        await c.flush()
        assert.equal(p.label,'Open current raw log')
        await p.open()
        assert.match(calls.open[0],/\.raw$/)
        assert.equal(calls.open[0],c.currentLogPath)
        assert.deepEqual(await readFile(calls.open[0]),Buffer.from([0,255,129,6]))
        await c.stop()
        assert.equal(p.label,'Open last available raw log')
        await p.open()
        assert.deepEqual(calls.open,[c.currentLogPath,c.currentLogPath])
    }finally{await c.dispose()}
}))
test('failed midnight creation never silently opens previous day on current-log click',async()=>{
    let opens=0
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>{
        if(++opens===2)throw Error('ENOSPC synthetic rollover')
        return {write:async(_d,_o,n)=>({bytesWritten:n}),sync:async()=>{},close:async()=>{}}
    }}
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{storage,now:()=>at(27)}))
    const {p,calls}=panel(c)
    await start(c,tmpdir())
    try{
        c.append(Buffer.from('before'),false,at(27));await c.flush()
        const previous=c.currentLogPath
        c.append(Buffer.from('after'),false,at(28))
        await p.open()
        assert.deepEqual(calls.open,[])
        assert.equal(p.label,'Open last available raw log')
        assert.match(p.error!,/Recording failed before the current file could be verified/)
        // Explicit second click for the clearly-labelled last available file.
        await p.open()
        assert.deepEqual(calls.open,[previous])
        assert.match(p.error!,/may be incomplete/)
    }finally{await c.dispose()}
})
test('OS open failure reveals exact file and never displays raw OS error containing private data',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    const {p,calls}=panel(c,{openPath:()=> 'private path/secret-token'})
    await start(c,dir)
    try{
        c.append(Buffer.from('test'),false,at(27));await c.flush()
        const actual=c.currentLogPath
        await p.open()
        assert.deepEqual(calls.open,[actual])
        assert.deepEqual(calls.reveal,[actual])
        assert.match(p.error!,/Could not open the log directly/)
        assert.doesNotMatch(p.error!,/secret-token/)
    }finally{await c.dispose()}
}))
test('platform rejection and unavailable reveal preserve generic error and folder fallback',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    const {p,calls}=panel(c,{openPath:()=>{throw Error('secret-token')},showItemInFolder:()=>{throw Error('secret-token')}})
    await start(c,dir)
    try{
        c.append(Buffer.from('test'),false,at(27));await c.flush()
        await p.open()
        assert.equal(p.opening,false)
        assert.equal(calls.open[0],c.currentLogPath)
        assert.equal(calls.reveal[0],c.currentLogPath)
        assert.match(p.error!,/Open log directory/)
        assert.doesNotMatch(p.error!,/secret-token/)
    }finally{await c.dispose()}
}))
function blockedWriter(){
    const entered=deferred(),gate=deferred()
    let block=false
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({
        write:async(_d,_o,n)=>{if(block){entered.resolve();await gate.promise}return {bytesWritten:n}},
        sync:async()=>{},close:async()=>{},
    })}
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{storage}))
    return {c,entered,gate,block:()=>{block=true}}
}
test('slow flush times out without opening stale path or stopping recording; later retry works',async()=>{
    const {c,entered,gate,block}=blockedWriter(),{p,calls}=panel(c,{},10)
    await start(c,tmpdir())
    try{
        c.append(Buffer.from('first'),false,at(27));await c.flush()
        block();c.append(Buffer.from('tail'),false,at(28));await entered.promise
        await p.open()
        assert.equal(p.opening,false)
        assert.deepEqual(calls.open,[])
        assert.match(p.error!,/still draining/)
        assert.equal(c.status.state,'recording')
        gate.resolve();await c.flush()
        await p.open()
        assert.equal(calls.open[0],c.currentLogPath)
        assert.match(calls.open[0],/2026-12-28.*\.raw$/)
    }finally{gate.resolve();await c.dispose()}
})
test('destroyed panel and changed recorder never launch a late-open action',async()=>{
    for(const destroy of [true,false]){
        const {c,entered,gate,block}=blockedWriter(),{p,calls,switchTo}=panel(c)
        const other=new SerialRecordingController()
        await start(c,tmpdir())
        try{
            c.append(Buffer.from('first'),false,at(27));await c.flush()
            block();c.append(Buffer.from('tail'),false,at(28));await entered.promise
            const pending=p.open()
            if(destroy)p.destroy();else switchTo(other)
            gate.resolve();await pending
            assert.deepEqual(calls,{open:[],reveal:[]})
        }finally{gate.resolve();await c.dispose();await other.dispose()}
    }
})
test('duplicate click while system open is pending produces only one platform call',()=>temp(async dir=>{
    const c=new SerialRecordingController(),gate=deferred(),entered=deferred()
    const {p,calls}=panel(c,{openPath:async()=>{entered.resolve();await gate.promise;return ''}})
    await start(c,dir)
    try{
        c.append(Buffer.from('content'),false,at(27));await c.flush()
        const first=p.open();await entered.promise
        assert.equal(p.opening,true)
        await p.open()
        assert.equal(calls.open.length,1)
        gate.resolve();await first
        assert.equal(p.opening,false)
    }finally{gate.resolve();await c.dispose()}
}))
test('current path getter rejects external, relative and non-log paths; unrelated text is never selected',()=>{
    const c=new SerialRecordingController()
    // Simulate corrupted in-memory status, not an imported path or real file.
    const state=c as unknown as {currentStatus:DailyLogStatus}
    for(const rawPath of ['https://example.invalid/out.raw','../outside.raw','/tmp/file.exe',null]){
        state.currentStatus={...c.status,rawPath,textPath:'/tmp/something.log'}
        assert.equal(c.currentLogPath,null)
        assert.equal(c.currentRawLogPath,null)
    }
    state.currentStatus={...c.status,rawPath:'/tmp/created.raw',textPath:'/tmp/unrelated.log'}
    assert.equal(c.currentLogPath,'/tmp/created.raw')
    state.currentStatus={...c.status,rawPath:'/tmp/created.raw',textPath:'/tmp/created.log'}
    assert.equal(c.currentLogPath,'/tmp/created.log')
    assert.equal(c.currentRawLogPath,'/tmp/created.raw')
})

for(const recordProtocolRx of [true,false])test('midnight XMODEM bytes and ordinary prompt choose matching text and exact raw; protocol='+recordProtocolRx,()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    try{
        await c.prepareConnection({directory:dir,autoStart:true,timestampText:true,recordProtocolRx},'fixture','COM-FAKE')
        c.append(Buffer.from('old\n'),false,at(27));await c.flush()
        c.append(Buffer.from([0x43,0x06,0x04]),true,at(28))
        c.append(Buffer.from('=> '),false,at(28));await p.open()
        assert.equal(calls.open.length,1);assert.match(calls.open[0],/2026-12-28.*\.log$/)
        assert.equal(calls.open[0],c.status.textPath)
        assert.equal(c.status.rawPath,c.status.textPath!.replace(/\.log$/,'.raw'))
        assert.match(await readFile(c.status.textPath!,'utf8'),/=> $/)
        const raw=await readFile(c.status.rawPath!)
        assert.deepEqual(raw,recordProtocolRx?Buffer.from([0x43,0x06,0x04,0x3d,0x3e,0x20]):Buffer.from('=> '))
        assert.equal(c.protocolExcludedBytes,recordProtocolRx?0:3)
    }finally{await c.dispose()}
}))
const deferredString=()=>{let resolve!:(value:string)=>void;const promise=new Promise<string>(r=>resolve=r);return {resolve,promise}}
test('restart same controller while native file chooser is pending prevents stale fallback',()=>temp(async dir=>{
    const c=new SerialRecordingController(),gate=deferredString(),entered=deferred()
    const {p,calls}=panel(c,{openPath:()=>{entered.resolve();return gate.promise}})
    try{
        await c.prepareConnection({directory:dir,autoStart:true},'first','COM-FAKE')
        c.append(Buffer.from('old'),false,at(27));await c.flush()
        const old=c.currentLogPath,action=p.open();await entered.promise
        await c.stop()
        c.start({directory:dir},'second','COM-FAKE')
        c.append(Buffer.from('new'),false,at(28));await c.flush()
        assert.notEqual(c.currentLogPath,old)
        gate.resolve('synthetic OS failure');await action
        assert.deepEqual(calls.open,[old]);assert.deepEqual(calls.reveal,[]);assert.equal(p.error,null)
    }finally{gate.resolve('');await c.dispose()}
}))
test('writer generation protects even an identical synthetic path after restart',async()=>{
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({
        write:async(_d,_o,n)=>({bytesWritten:n}),sync:async()=>{},close:async()=>{},
    })}
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{storage,sessionId:'fixed'}))
    const gate=deferredString(),entered=deferred(),{p,calls}=panel(c,{openPath:()=>{entered.resolve();return gate.promise}})
    try{
        await start(c,tmpdir())
        c.append(Buffer.from('old'),false,at(27));await c.flush()
        const old=c.currentLogPath,oldGeneration=c.recordingGeneration
        const action=p.open();await entered.promise
        await c.stop()
        assert.equal(c.recordingGeneration,oldGeneration,'Stopping preserves last-log identity')
        assert.equal(c.start({directory:tmpdir()},'fixture','COM6'),true)
        c.append(Buffer.from('new'),false,at(27));await c.flush()
        assert.equal(c.currentLogPath,old)
        assert.notEqual(c.recordingGeneration,oldGeneration)
        gate.resolve('synthetic OS failure');await action
        assert.deepEqual(calls.open,[old]);assert.deepEqual(calls.reveal,[]);assert.equal(p.error,null)
    }finally{gate.resolve('');await c.dispose()}
})
test('late viewer failure within one writer never reveals file after a midnight rollover',()=>temp(async dir=>{
    const c=new SerialRecordingController(),gate=deferredString(),entered=deferred()
    const {p,calls}=panel(c,{openPath:()=>{entered.resolve();return gate.promise}})
    try{
        await start(c,dir)
        c.append(Buffer.from('old'),false,at(27));await c.flush()
        const old=c.currentLogPath,generation=c.recordingGeneration
        const action=p.open();await entered.promise
        c.append(Buffer.from('new'),false,at(28));await c.flush()
        assert.equal(c.recordingGeneration,generation)
        assert.notEqual(c.currentLogPath,old)
        gate.resolve('synthetic OS failure');await action
        assert.deepEqual(calls.open,[old]);assert.deepEqual(calls.reveal,[]);assert.equal(p.error,null)
    }finally{gate.resolve('');await c.dispose()}
}))
test('late completion of old generation does not clear the new click busy state',()=>temp(async dir=>{
    const c=new SerialRecordingController(),gates=[deferredString(),deferredString()],entered=[deferred(),deferred()]
    let count=0
    const {p,calls}=panel(c,{openPath:()=>{const n=count++;entered[n].resolve();return gates[n].promise}})
    try{
        await start(c,dir)
        c.append(Buffer.from('old'),false,at(27));await c.flush()
        const old=c.currentLogPath,first=p.open();await entered[0].promise
        assert.equal(p.opening,true)
        await c.stop();assert.equal(c.start({directory:dir},'new','COM6'),true)
        c.append(Buffer.from('new'),false,at(28));await c.flush()
        const current=c.currentLogPath
        assert.equal(p.opening,false,'An old generation must not block a new explicit click')
        const second=p.open();await entered[1].promise
        assert.equal(p.opening,true)
        gates[0].resolve('old failure');await first
        assert.equal(p.opening,true,'Old finally must not clear new busy state')
        assert.deepEqual(calls.reveal,[]);assert.equal(p.error,null)
        gates[1].resolve('');await second
        assert.equal(p.opening,false)
        assert.deepEqual(calls.open,[old,current]);assert.equal(p.error,null)
    }finally{for(const gate of gates)gate.resolve('');await c.dispose()}
}))
test('last-incomplete warning from failed writer is not displayed on new recording',async()=>{
    let opens=0
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>{
        if(++opens===2)throw Error('ENOSPC synthetic rollover')
        return {write:async(_d,_o,n)=>({bytesWritten:n}),sync:async()=>{},close:async()=>{}}
    }}
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{storage}))
    const gate=deferredString(),entered=deferred(),{p,calls}=panel(c,{openPath:()=>{entered.resolve();return gate.promise}})
    try{
        await start(c,tmpdir())
        c.append(Buffer.from('old'),false,at(27));await c.flush()
        c.append(Buffer.from('failed'),false,at(28));assert.equal((await c.flush()).state,'failed')
        const action=p.open();await entered.promise
        assert.match(p.error!,/may be incomplete/)
        await c.stop();assert.equal(c.start({directory:tmpdir()},'new','COM6'),true)
        c.append(Buffer.from('new'),false,at(28));await c.flush()
        assert.equal(p.error,null)
        gate.resolve('old failure');await action
        assert.deepEqual(calls.reveal,[]);assert.equal(p.error,null)
    }finally{gate.resolve('');await c.dispose()}
})

test('explicit RAW locator stays inert before consent, explains active empty RAW, and preserves stopped empty reveal',()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    try{
        await c.prepareConnection({directory:dir,autoStart:false},'fixture','COM-FAKE')
        assert.equal(c.currentRawLogPath,null)
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[]})
        assert.deepEqual(await readdir(dir),[])
        assert.equal(c.start({directory:dir,timestampText:true},'fixture','COM-FAKE'),true)
        await c.flush()
        const raw=c.currentRawLogPath
        assert.equal(p.rawLabel,'Reveal current RAW file')
        assert.equal(c.status.writtenRawBytes,0)
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[]})
        assert.match(p.error!,/Wait for RX.*Open log directory/)
        assert.equal(p.opening,false)
        assert.equal(c.status.state,'recording')
        assert.equal((await readFile(raw!)).length,0)
        await p.openDirectory()
        assert.deepEqual(calls,{open:[dir],reveal:[]})
        assert.equal(p.error,null)
        await c.stop()
        assert.equal(p.rawLabel,'Reveal last available RAW file')
        await p.revealRaw()
        assert.deepEqual(calls,{open:[dir],reveal:[raw]})
        assert.equal(p.error,null)
        assert.equal((await readFile(raw!)).length,0)
    }finally{await c.dispose()}
}))

test('first RX queued during a real active empty file click is drained and revealed without mutating it',()=>temp(async dir=>{
    const entered=deferred(),gate=deferred()
    const unicodeDir=join(dir,'日志 录像')
    const c=new SerialRecordingController(undefined,(options,notify)=>new DailySessionLog(options,notify,{
        now:()=>at(27),storage:{mkdir:async path=>{await mkdir(path,{recursive:true})},openExclusive:async path=>{
            const handle=await open(path,'ax')
            return {write:async(data,offset,length,position)=>{
                if(path.endsWith('.raw')){entered.resolve();await gate.promise}
                return await handle.write(data,offset,length,position)
            },sync:()=>handle.sync(),close:()=>handle.close()}
        }}
    }))
    const {p,calls}=panel(c)
    try{
        await start(c,unicodeDir,{timestampText:true})
        await c.flush()
        const raw=c.currentRawLogPath!
        assert.equal((await readFile(raw)).length,0)
        await p.revealRaw()
        assert.match(p.error!,/Wait for RX.*Open log directory/)
        assert.deepEqual(calls,{open:[],reveal:[]})
        const bytes=Buffer.from([0,255,128,10])
        assert.equal(c.append(bytes,false,at(27)),true)
        await entered.promise
        const pending=p.revealRaw()
        assert.equal(p.opening,true)
        assert.deepEqual(calls,{open:[],reveal:[]})
        gate.resolve()
        await pending
        assert.equal(c.currentRawLogPath,raw)
        assert.deepEqual(calls,{open:[],reveal:[raw]})
        assert.deepEqual(await readFile(raw),bytes)
        assert.equal(c.status.writtenRawBytes,bytes.length)
        assert.equal(p.error,null)
        await c.stop()
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[raw,raw]})
        assert.deepEqual(await readFile(raw),bytes)
    }finally{gate.resolve();await c.dispose()}
}))

test('RAW locator tracks queued size and day rollover despite independent readable-text slices',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(options,notify)=>new DailySessionLog(
        {...options,maxSegmentBytes:8,maxTextSegmentBytes:12},notify,{now:()=>at(27)}))
    const {p,calls}=panel(c)
    try{
        await start(c,dir,{timestampText:true})
        c.append(Buffer.from('old'),false,at(27));await c.flush()
        const first=c.currentRawLogPath
        c.append(Buffer.from('1234567890ABCDE'),false,at(27))
        await p.revealRaw()
        const sizeSlice=c.currentRawLogPath!
        assert.notEqual(sizeSlice,first)
        assert.equal(calls.reveal[0],sizeSlice)
        assert.deepEqual(await readFile(sizeSlice),Buffer.from('DE'))
        assert.equal(calls.open.length,0)
        c.append(Buffer.from([0,255,10]),false,at(28))
        await p.revealRaw()
        const daySlice=c.currentRawLogPath!
        assert.notEqual(daySlice,sizeSlice)
        assert.match(daySlice,/2026-12-28.*\.raw$/)
        assert.equal(calls.reveal[1],daySlice)
        assert.deepEqual(await readFile(daySlice),Buffer.from([0,255,10]))
        assert.notEqual(c.currentLogPath,daySlice)
        assert.match(c.currentLogPath!,/\.log$/)
        assert.equal(c.status.state,'recording')
        await p.open()
        assert.deepEqual(calls.open,[c.currentLogPath],'Ordinary Open still prefers the same text sidecar')
        assert.equal(p.error,null)
    }finally{await c.dispose()}
}))

test('RAW locator rejects missing or non-regular local files and never launches an association',()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    try{
        await start(c,dir,{timestampText:true})
        c.append(Buffer.from('exact RAW'),false,at(27));await c.stop()
        const path=c.currentRawLogPath!
        await rm(path)
        await p.revealRaw()
        assert.match(p.error!,/Could not reveal the RAW file/)
        assert.deepEqual(calls,{open:[],reveal:[]})
        await mkdir(path)
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[]})
        await rm(path,{recursive:true})
        if(process.platform!=='win32'){
            const target=join(dir,'other.raw')
            await writeFile(target,'do not reveal')
            await symlink(target,path)
            await p.revealRaw()
            assert.deepEqual(calls,{open:[],reveal:[]})
        }
    }finally{await c.dispose()}
}))

test('RAW locator uses one exact long Unicode writer path; OS failure is generic',()=>temp(async dir=>{
    const longDir=join(dir,'日志-'+('a'.repeat(72)),'串口-'+('b'.repeat(32)))
    const c=new SerialRecordingController(),{p,calls}=panel(c,{showItemInFolder:()=>{throw Error('private path secret-token')}})
    try{
        c.start({directory:longDir,timestampText:true,filenamePattern:'%n_%Y-%m-%d'},'设备-'+('中'.repeat(20)),'COM-FAKE')
        c.append(Buffer.from([1,2,3]),false,at(27));await c.flush()
        const exact=c.currentRawLogPath!
        assert.ok(exact.startsWith(longDir))
        assert.deepEqual(await readFile(exact),Buffer.from([1,2,3]))
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[exact]})
        assert.match(p.error!,/Could not reveal the RAW file/)
        assert.doesNotMatch(p.error!,/secret-token|private path/)
        assert.equal(p.opening,false)
        c.append(Buffer.from([4]),false,at(27));await c.flush()
        assert.deepEqual(await readFile(exact),Buffer.from([1,2,3,4]))
    }finally{await c.dispose()}
}))

test('failed current rollover never reveals yesterday automatically; explicit last RAW is allowed',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(options,notify)=>new DailySessionLog(options,notify,{
        now:()=>at(27),storage:{mkdir:async path=>{await mkdir(path,{recursive:true})},openExclusive:async path=>{
            if(path.includes('2026-12-28'))throw Error('ENOSPC private token')
            return await open(path,'ax')
        }},
    }))
    const {p,calls}=panel(c)
    try{
        await start(c,dir,{timestampText:true})
        c.append(Buffer.from('first'),false,at(27));await c.flush()
        const old=c.currentRawLogPath
        c.append(Buffer.from('next'),false,at(28));await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[]})
        assert.equal(p.rawLabel,'Reveal last available RAW file')
        assert.match(p.error!,/Recording failed before the current file could be verified/)
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[old]})
        assert.match(p.error!,/may be incomplete/)
    }finally{await c.dispose()}
}))

test('pending RAW locator times out or ignores different recorder/destroyed panel, without opening files',async()=>{
    for(const action of ['timeout','switch','destroy']){
        const {c,entered,gate,block}=blockedWriter(),{p,calls,switchTo}=panel(c,{},action==='timeout'?10:5000)
        const other=new SerialRecordingController()
        try{
            await start(c,tmpdir())
            c.append(Buffer.from('first'),false,at(27));await c.flush()
            block();c.append(Buffer.from('tail'),false,at(28));await entered.promise
            const pending=p.revealRaw()
            if(action==='switch')switchTo(other)
            if(action==='destroy')p.destroy()
            if(action!=='timeout')gate.resolve()
            await pending
            assert.deepEqual(calls,{open:[],reveal:[]})
            assert.equal(p.opening,false)
            if(action==='timeout'){assert.match(p.error!,/still draining/);assert.equal(c.status.state,'recording')}
        }finally{gate.resolve();await c.dispose();await other.dispose()}
    }
})

test('stopped RAW pending lstat is invalidated by same-controller next generation',()=>temp(async dir=>{
    const c=new SerialRecordingController(),{p,calls}=panel(c)
    try{
        await start(c,dir)
        c.append(Buffer.from('first'),false,at(27));await c.stop()
        const first=c.currentRawLogPath
        const pending=p.revealRaw()
        // Let flush resolve and the file existence request start; no await of lstat
        // completion. A new admitted recording invalidates this selection.
        await Promise.resolve();await Promise.resolve()
        assert.equal(c.start({directory:dir},'next','COM-FAKE'),true)
        c.append(Buffer.from('new'),false,at(28));await c.flush()
        await pending
        assert.deepEqual(calls,{open:[],reveal:[]})
        assert.notEqual(c.currentRawLogPath,first)
        await p.revealRaw()
        assert.deepEqual(calls,{open:[],reveal:[c.currentRawLogPath]})
        assert.equal(p.error,null)
    }finally{await c.dispose()}
}))

test('same writer generation rejects a pending old-session or old-profile open, while explicit last-log browsing still works',()=>temp(async dir=>{
    const c=new SerialRecordingController(),calls:string[]=[]
    let session:object|null={},profile={id:'A',name:'Board'}
    const p=new CurrentLogOpener({openPath:async path=>{calls.push(path);return ''},showItemInFolder:path=>calls.push(path)},()=>c,5000,()=>[session,profile,profile.id,profile.name])
    const realFlush=c.flush.bind(c)
    let gate=deferred()
    try {
        await start(c,dir);c.append(Buffer.from('board text'));await realFlush()
        const epoch=c.recordingGeneration,path=c.currentLogPath!
        c.flush=async()=>{await gate.promise;return realFlush()}
        const oldSession=p.open();session={}
        assert.equal(c.recordingGeneration,epoch)
        gate.resolve();await oldSession;assert.deepEqual(calls,[])
        gate=deferred();const oldProfile=p.revealRaw();profile={id:'A',name:'Board'}
        assert.equal(c.recordingGeneration,epoch)
        gate.resolve();await oldProfile;assert.deepEqual(calls,[])
        // Explicitly reopening the same retained log in the new/disconnected
        // leaf is allowed. Only an old pending request is rejected.
        session=null;await p.open();assert.deepEqual(calls,[path]);assert.equal(p.error,null)
    }finally{gate.resolve();c.flush=realFlush;await c.dispose()}
}))
