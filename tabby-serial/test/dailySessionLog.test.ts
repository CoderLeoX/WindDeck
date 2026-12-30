import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readdir,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DailySessionLog, type LogStorage} from '../../tabby-terminal/src/recording/dailySessionLog'
import {SerialRecordingController,waitForSerialRecordingClose} from '../../tabby-terminal/src/recording/serialRecording'
const day=(d:number,h:number,m:number)=>new Date(2026,11,d,h,m)
const opts=(directory:string)=>({directory,profile:'IPC',port:'COM6'})
const deferred=()=>{let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r});return {resolve,promise}}
const tmp=async(fn:(dir:string)=>Promise<void>)=>{const dir=await mkdtemp(join(tmpdir(),'m2-recovery-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
test('raw binary preserved across local midnight during delayed writer',()=>tmp(async dir=>{
    const log=new DailySessionLog(opts(dir))
    log.append(Buffer.from([0,255,1]),true,day(27,23,59))
    log.append(Buffer.from([2,128]),true,day(28,0,0))
    const state=await log.close()
    assert.equal(state.state,'closed');assert.equal(state.acceptedBytes,5)
    const files=(await readdir(dir)).sort()
    assert.equal(files.length,2)
    assert.match(files[0],/2026-12-27/);assert.match(files[1],/2026-12-28/)
    assert.deepEqual(await readFile(join(dir,files[0])),Buffer.from([0,255,1]))
    assert.deepEqual(await readFile(join(dir,files[1])),Buffer.from([2,128]))
}))
test('repeated local date after clock rollback never overwrites',()=>tmp(async dir=>{
    const log=new DailySessionLog(opts(dir))
    for(const [i,d] of [27,28,27].entries())log.append(Buffer.from([i]),true,day(d,0,0))
    await log.close()
    const names=await readdir(dir);assert.equal(names.length,3)
    assert.equal(new Set(names).size,3)
    const bytes=await Promise.all(names.map(n=>readFile(join(dir,n))))
    assert.deepEqual(bytes.map(x=>x[0]).sort(),[0,1,2])
}))
test('concurrent sessions same profile/port do not overwrite',()=>tmp(async dir=>{
    const a=new DailySessionLog(opts(dir)), b=new DailySessionLog(opts(dir))
    a.append(Buffer.from('a'));b.append(Buffer.from('b'))
    await Promise.all([a.close(),b.close()])
    const names=await readdir(dir);assert.equal(names.length,2)
    assert.deepEqual((await Promise.all(names.map(n=>readFile(join(dir,n),'utf8')))).sort(),['a','b'])
}))
test('timestamps are optional and protocol bytes only in raw',()=>tmp(async dir=>{
    const log=new DailySessionLog({...opts(dir),timestampText:true})
    log.append(Buffer.from('abc'),true,day(27,23,59))
    log.append(Buffer.from([6,21]),false,day(27,23,59))
    log.append(Buffer.from('\n> '),true,day(27,23,59))
    const state=await log.close()
    assert.deepEqual(await readFile(state.rawPath!),Buffer.concat([Buffer.from('abc'),Buffer.from([6,21]),Buffer.from('\n> ')]))
    assert.equal((await readFile(state.textPath!,'utf8')).replace(/\[[^\]]+\] /g,''),'abc\n> ')
}))
test('bounded queue rejection is visible but already accepted bytes drain',async()=>{
    const gate=deferred(),entered=deferred(),writes:Buffer[]=[]
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({write:async(data,offset,length)=>{entered.resolve();await gate.promise;writes.push(Buffer.from(data.subarray(offset,offset+length)));return {bytesWritten:length}},sync:async()=>{},close:async()=>{}})}
    const log=new DailySessionLog({...opts(tmpdir()),maxPendingBytes:300},undefined,{storage})
    assert.equal(log.append(Buffer.alloc(10,1)),true)
    await entered.promise
    assert.equal(log.append(Buffer.alloc(10,2)),true)
    assert.equal(log.append(Buffer.alloc(10,3)),false)
    assert.equal(log.snapshot().state,'failed')
    gate.resolve();const state=await log.close()
    assert.equal(state.writtenRawBytes,20);assert.equal(state.rejectedBytes,10)
    assert.equal(state.rawPendingBytes,0);assert.equal(state.pendingBytes,0)
    assert.deepEqual(Buffer.concat(writes),Buffer.concat([Buffer.alloc(10,1),Buffer.alloc(10,2)]))
})
test('partial write then error accounts exact known/uncertain bytes',async()=>{
    let n=0
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({write:async()=>{if(!n++)return {bytesWritten:2};throw Error('EIO')},sync:async()=>{},close:async()=>{}})}
    const log=new DailySessionLog(opts(tmpdir()),undefined,{storage})
    log.append(Buffer.alloc(5));const s=await log.close()
    assert.equal(s.state,'failed');assert.equal(s.writtenRawBytes,2);assert.equal(s.uncertainRawBytes,3)
    assert.equal(s.acceptedBytes,s.writtenRawBytes+s.rawPendingBytes+s.uncertainRawBytes)
})
test('sync failure visible; close resolves idempotently',async()=>{
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({write:async(_d,_o,n)=>({bytesWritten:n}),sync:async()=>{throw Error('sync EIO')},close:async()=>{}})}
    const log=new DailySessionLog(opts(tmpdir()),undefined,{storage})
    log.append(Buffer.from('abc'));const p=log.close();assert.equal(log.close(),p)
    const s=await p;assert.equal(s.state,'failed');assert.match(s.error!,/sync EIO/)
})
test('high frequency flush requests coalesce and newer barrier includes newer data',async()=>{
    const gate=deferred(),entered=deferred(),writes:Buffer[]=[]
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({write:async(d,o,n)=>{entered.resolve();await gate.promise;writes.push(Buffer.from(d.subarray(o,o+n)));return {bytesWritten:n}},sync:async()=>{},close:async()=>{}})}
    const log=new DailySessionLog(opts(tmpdir()),undefined,{storage})
    log.append(Buffer.from('a'));await entered.promise
    const p=log.flush()
    for(let i=0;i<1000;i++)assert.equal(log.flush(),p)
    log.append(Buffer.from('b'))
    assert.equal(log.flush(),p)
    gate.resolve()
    const s=await p;assert.equal(s.writtenRawBytes,2);await log.close()
})
test('pending memory includes raw completed while text blocked',async()=>{
    const gate=deferred(),entered=deferred()
    let files=0
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>{const text=!!files++;return {write:async(_d,_o,n)=>{if(text){entered.resolve();await gate.promise}return {bytesWritten:n}},sync:async()=>{},close:async()=>{}}}}
    const log=new DailySessionLog({...opts(tmpdir()),timestampText:true},undefined,{storage})
    log.append(Buffer.from('hello'));await entered.promise
    const s=log.snapshot();assert.equal(s.writtenRawBytes,5);assert.equal(s.rawPendingBytes,0);assert.ok(s.pendingBytes>0)
    gate.resolve();await log.close()
})
test('controller auto opt-in, manual freeze and stop without silent reconnect restart',()=>tmp(async dir=>{
    const c=new SerialRecordingController()
    await c.prepareConnection({directory:dir},'fixture','COM6')
    assert.equal(c.status.state,'idle')
    c.freezeStart();assert.equal(c.start({directory:dir},'fixture','COM6'),false)
    c.resumeStart();assert.equal(c.start({directory:dir},'fixture','COM6'),true)
    c.append(Buffer.from('x'));await c.stop()
    await c.prepareConnection({directory:dir,autoStart:true},'fixture','COM6');assert.equal(c.needsClose,false)
}))
test('protocol exclusion explicit, reconnect same port retains recorder',()=>tmp(async dir=>{
    const c=new SerialRecordingController()
    await c.prepareConnection({directory:dir,autoStart:true,recordProtocolRx:false},'fixture','COM6')
    c.append(Buffer.from([6]),true);c.append(Buffer.from('a'));await c.flush()
    await c.prepareConnection({directory:dir},'fixture','COM6');c.append(Buffer.from('b'))
    const s=await c.stop();assert.equal(c.protocolExcludedBytes,1);assert.equal(await readFile(s.rawPath!,'utf8'),'ab')
}))
test('slow close timeout does not cancel writes or release logger start',async()=>{
    const gate=deferred(),entered=deferred()
    const storage:LogStorage={mkdir:async()=>{},openExclusive:async()=>({write:async(_d,_o,n)=>{entered.resolve();await gate.promise;return {bytesWritten:n}},sync:async()=>{},close:async()=>{}})}
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{storage}))
    c.start({directory:tmpdir()},'fixture','COM6');c.append(Buffer.from('a'));await entered.promise
    assert.equal((await waitForSerialRecordingClose(c,5)).result,'timeout');assert.equal(c.canStart,false)
    gate.resolve();assert.equal((await waitForSerialRecordingClose(c)).result,'closed');assert.equal(c.canStart,true)
})

import {SerialRecordingClosePreparation} from '../../tabby-terminal/src/recording/serialRecording'
import {runPreparedClose,type ClosePreparationOwner} from '../../tabby-core/src/closePreparation'
test('actual recording close ownership keeps A freeze when independent B vetoes',()=>tmp(async dir=>{
    const a=new SerialRecordingController(),b=new SerialRecordingController()
    const gate=deferred(),entered=deferred()
    const callbacks={closeNative:async()=>{},confirmIncomplete:async()=>false,cancelNotice:()=>{},error:()=>{}}
    const prepA=new SerialRecordingClosePreparation(a,callbacks)
    b.start({directory:dir},'fixture','COM7');b.append(Buffer.from('b'))
    const prepB=new SerialRecordingClosePreparation(b,{...callbacks,closeNative:async()=>{entered.resolve();await gate.promise}})
    const wrap=(p:SerialRecordingClosePreparation)=>({
        canClose:async()=>true,
        getClosePreparationChildren:()=>null,
        prepareForClose:(owner:ClosePreparationOwner)=>p.prepare(owner),
        cancelPreparedClose:(owner:ClosePreparationOwner)=>{p.cancel(owner)},
    })
    const leaf=wrap(prepA), slow=wrap(prepB)
    let committed=false
    const transaction=runPreparedClose(()=>[leaf,slow],owner=>{
        assert.equal(prepA.isPrepared(owner),true)
        assert.equal(a.canStart,false)
        committed=true
    })
    await entered.promise
    assert.equal(await runPreparedClose(()=>[leaf],()=>assert.fail('foreign close committed')),false)
    assert.equal(a.start({directory:dir},'fixture','COM6'),false)
    gate.resolve();assert.equal(await transaction,true);assert.equal(committed,true)
    await a.dispose();await b.dispose()
}))

import {normalizeSerialRecordingSettings} from '../../tabby-terminal/src/recording/serialRecording'
test('malformed imported auto-start values never create a writer, open a path or record RX',()=>tmp(async dir=>{
    // Regression: the YAML value "false" was truthy and silently recorded
    // 12 synthetic bytes as though auto-record had been explicitly enabled.
    for(const autoStart of ['false','true',1,0,null,{},[],undefined,false]){
        let constructed=0
        const controller=new SerialRecordingController(undefined,(options,notify)=>{
            constructed++
            return new DailySessionLog(options,notify)
        })
        await controller.prepareConnection({autoStart,directory:dir} as any,'fixture','COM6')
        assert.equal(controller.append(Buffer.from('synthetic-rx')),false)
        const status=await controller.stop()
        assert.equal(constructed,0)
        assert.equal(status.acceptedBytes,0)
        assert.equal(status.writtenRawBytes,0)
        assert.equal(status.rawPath,null)
        assert.equal(controller.actualDirectory,null)
        assert.equal(status.state,'idle')
    }
    assert.deepEqual(await readdir(dir),[])
    const enabled=new SerialRecordingController()
    await enabled.prepareConnection({autoStart:true,directory:dir},'fixture','COM6')
    assert.equal(enabled.append(Buffer.from('synthetic-rx')),true)
    const recorded=await enabled.stop()
    assert.equal(recorded.writtenRawBytes,12)
    assert.equal(await readFile(recorded.rawPath!,'utf8'),'synthetic-rx')
    assert.equal(recorded.textPath,null)
}))
test('imported path, template and mode values are constrained; explicit boolean options stay intact',()=>{
    const config=normalizeSerialRecordingSettings({autoStart:1,directory:{path:'/synthetic-logger'},filenamePattern:[],timestampText:'false',recordProtocolRx:'true'})
    assert.deepEqual(config,{autoStart:false,directory:'',filenamePattern:'{profile}-{port}-{date}-{session}',maxFileSizeMiB:0,maxTextFileSizeMiB:0,timestampText:false,timestampFormat:'[%Y-%m-%d %H:%M:%S.%e %z] %v',captureHealth:false,recordProtocolRx:false})
    assert.equal(normalizeSerialRecordingSettings().recordProtocolRx,true)
    assert.equal(normalizeSerialRecordingSettings({recordProtocolRx:false}).recordProtocolRx,false)
    assert.equal(normalizeSerialRecordingSettings({recordProtocolRx:true}).recordProtocolRx,true)
    assert.equal(normalizeSerialRecordingSettings({timestampText:true}).timestampText,true)
    assert.equal(normalizeSerialRecordingSettings({timestampText:false}).timestampText,false)
    assert.equal(normalizeSerialRecordingSettings({filenamePattern:'{date}-{port}',directory:'/valid'}).filenamePattern,'{date}-{port}')
    assert.equal(normalizeSerialRecordingSettings('false').autoStart,false)
})
test('invalid imported directory cannot create a writer even with explicit auto-start true',async()=>{
    let created=0
    const controller=new SerialRecordingController(undefined,(options,notify)=>{created++;return new DailySessionLog(options,notify)})
    await controller.prepareConnection({autoStart:true,directory:42} as any,'fixture','COM6')
    assert.equal(created,0)
    assert.equal(controller.status.state,'failed')
    assert.equal(controller.status.rawPath,null)
    assert.equal(controller.status.writtenRawBytes,0)
})
test('protocol gap breaks incomplete ordinary UTF-8 whether protocol RX is included or excluded from raw',()=>tmp(async dir=>{
    for(const recordProtocolRx of [true,false]){
        const controller=new SerialRecordingController()
        await controller.prepareConnection({directory:dir,autoStart:true,timestampText:true,recordProtocolRx},'fixture','COM6')
        // Without a reset, these ordinary fragments together form EURO SIGN.
        // They are not contiguous; protocol RX sat between them.
        const a=Buffer.from([0xE2,0x82]),protocol=Buffer.from([0x06,0x15]),b=Buffer.from([0xAC,0x0A])
        controller.append(a)
        controller.append(protocol,true)
        controller.append(b)
        const ended=await controller.stop()
        assert.equal(ended.state,'closed')
        const raw=await readFile(ended.rawPath!)
        assert.deepEqual(raw,Buffer.concat(recordProtocolRx?[a,protocol,b]:[a,b]))
        assert.equal(controller.protocolExcludedBytes,recordProtocolRx?0:2)
        const text=(await readFile(ended.textPath!,'utf8')).replace(/\[[^\]]+\] /g,'')
        assert.equal(text,'\uFFFD\uFFFD\n')
        assert.ok(!text.includes('\u20AC'))
    }
}))
test('ordinary fragmented UTF-8 still decodes normally without protocol gap',()=>tmp(async dir=>{
    const controller=new SerialRecordingController()
    await controller.prepareConnection({directory:dir,autoStart:true,timestampText:true},'fixture','COM6')
    controller.append(Buffer.from([0xE2,0x82]))
    controller.append(Buffer.from([0xAC,0x0A]))
    const ended=await controller.stop()
    assert.equal((await readFile(ended.textPath!,'utf8')).replace(/\[[^\]]+\] /g,''),'\u20AC\n')
}))
