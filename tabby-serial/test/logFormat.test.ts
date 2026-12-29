import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,readdir,readFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DailySessionLog, logFilenamePreview, logTimestampPreview } from '../../tabby-terminal/src/recording/dailySessionLog'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording'
import { saveProfileRecordingSettings } from '../../tabby-terminal/src/recording/profileRecordingSettings'
const temp=async(fn:(dir:string)=>Promise<void>)=>{const dir=await mkdtemp(join(tmpdir(),'winddeck-log-format-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}
const before=new Date(2026,11,29,23,59,58,123), after=new Date(2026,11,30,0,0,1,456)
test('custom filename and timestamp in real writer, capture time not write time; exact RAW size and midnight',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog({...opts,maxSegmentBytes:3},notify,{sessionId:'exact',now:()=>before}))
    assert.equal(c.start({directory:dir,filenamePattern:'%n_%Y-%m-%d_%H-%M-%S_%e_%%',timestampText:true,timestampFormat:'[%H:%M:%S.%e] %v'},'Board','COM3'),true)
    assert.ok(c.append(Buffer.from('a\nb'),false,before))
    assert.ok(c.append(Buffer.from('c\nd\ne'),false,after))
    const state=await c.stop()
    assert.equal(state.state,'closed');assert.equal(state.rawPendingBytes,0)
    const files=(await readdir(dir)).filter(x=>x.endsWith('.raw')).sort()
    assert.deepEqual(files,['Board_2026-12-29_23-59-58_123_%-exact-0001.raw','Board_2026-12-30_00-00-01_456_%-exact-0002.raw','Board_2026-12-30_00-00-01_456_%-exact-0003.raw'])
    assert.equal(Buffer.concat(await Promise.all(files.map(n=>readFile(join(dir,n))))).toString(),'a\nbc\nd\ne')
    assert.equal(await readFile(join(dir,files[0].replace(/\.raw$/,'.log')),'utf8'),'[23:59:58.123] a\n[23:59:58.123] b')
    assert.equal(await readFile(join(dir,files[1].replace(/\.raw$/,'.log')),'utf8'),'[00:00:01.456] c\n[00:00:01.456] d')
}))
test('legacy brace pattern preserves literal percent; unknown modern tokens and unsafe paths rejected',()=>temp(async dir=>{
    const log=new DailySessionLog({directory:dir,profile:'A',port:'COM3',filenamePattern:'{date}-literal%foo'},undefined,{sessionId:'legacy'})
    log.append(Buffer.from('x'),true,before)
    await log.close()
    assert.deepEqual(await readdir(dir),['2026-12-29-literal%foo-legacy-0001.raw'])
    for(const pattern of ['../%Y-%m-%d','%Y-%m-%d:%H','%Y-%m','%Y-%m-%d-%q','%Y-%m-%d-%v','%Y-%m-%d-%'])assert.match(logFilenamePreview(pattern),/^Invalid:/)
    for(const pattern of ['%Y','%v %v','%%v','%v %%v','%q %v','a\n%v'])assert.match(logTimestampPreview(pattern),/^Invalid:/)
}))
test('custom prefix expansion is bounded before admission and leaves RAW explicit failure accounting',()=>temp(async dir=>{
    const log=new DailySessionLog({directory:dir,profile:'A',port:'COM3',timestampText:true,timestampFormat:'中'.repeat(150)+'%v',maxPendingBytes:1000})
    assert.equal(log.append(Buffer.from('a\nb\n'),true,before),false)
    const state=await log.close()
    assert.equal(state.state,'failed');assert.equal(state.acceptedBytes,0);assert.equal(state.rejectedBytes,4)
}))
test('saved settings carry format, invalid format is rejected without profile mutation',()=>temp(async dir=>{
    const old={directory:dir,autoStart:true,timestampText:true}
    const profile={type:'ssh',id:'saved',options:{recording:old}}
    let saves=0
    const config={store:{profiles:[profile]},save:async()=>{saves++}}
    assert.match((await saveProfileRecordingSettings(config,profile,{...old,timestampFormat:'%v %v'}))!,/^Invalid:/)
    assert.equal(profile.options.recording,old)
    assert.equal(await saveProfileRecordingSettings(config,profile,{...old,filenamePattern:'%n_%Y-%m-%d_%H-%M-%S',timestampFormat:'[%H:%M:%S.%e] %v'}),null)
    assert.equal(saves,1)
    assert.equal((profile.options.recording as any).timestampFormat,'[%H:%M:%S.%e] %v')
}))
