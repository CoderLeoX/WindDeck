import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rename, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DailySessionLog } from '../../tabby-terminal/src/recording/dailySessionLog'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording'
import { LogTailPreview, logPreviewLimit } from '../../tabby-terminal/src/recording/logTailPreview'

const before=new Date(2026,11,30,23,59,59), after=new Date(2026,11,31,0,0,1)
const temp=async(fn:(dir:string)=>Promise<void>)=>{const dir=await mkdtemp(join(tmpdir(),'log-preview-'));try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}}

test('no raw preview or implicit start, explicit latest text preview follows admitted RX',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    const p=new LogTailPreview(c)
    assert.equal(p.available,false);await p.refresh();assert.equal(p.result,undefined)
    assert.ok(c.start({directory:dir},'raw','port'))
    assert.ok(c.append(Buffer.from('raw')));await c.flush()
    assert.equal(p.available,false);await p.refresh();assert.equal(p.result,undefined);await c.stop()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    assert.ok(c.append(Buffer.from('早上好\n')))
    await c.flush();assert.ok(p.available)
    await p.refresh();assert.equal(p.result?.text,'早上好\n')
    assert.equal(p.result?.path,c.currentLogPath)
    assert.equal(p.result?.omittedBytes,0)
    assert.ok(c.append(Buffer.from('later')))
    assert.equal(p.result?.text,'早上好\n')
    await p.refresh();assert.equal(p.result?.text,'早上好\nlater')
    await c.stop()
    await p.refresh();assert.equal(p.result?.text,'早上好\nlater')
    p.close();assert.equal(p.result,undefined)
}))

test('bounded UTF-8 tail never creates a replacement at the left cut and does not modify files',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    const prefix=Buffer.from('中')
    // Cut occurs in the middle of the initial three-byte character.
    assert.ok(c.append(prefix));await c.flush()
    const payload=Buffer.alloc(logPreviewLimit-1,0x41)
    assert.ok(c.append(payload));await c.stop()
    const raw=c.currentRawLogPath!, text=c.currentLogPath!
    const p=new LogTailPreview(c);await p.refresh()
    assert.equal(p.result?.omittedBytes,3)
    assert.equal(p.result?.text,'A'.repeat(logPreviewLimit-1))
    assert.equal(p.result?.pendingUTF8,false)
    assert.deepEqual(await readFile(raw),Buffer.concat([prefix,payload]))
    assert.deepEqual(await readFile(text),Buffer.concat([prefix,payload]))
}))

test('midnight rotation chooses current writer path, hides stale snapshot; Pause stops RX; Stop is stable',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opt,notify)=>new DailySessionLog(opt,notify,{now:()=>before}))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    assert.ok(c.append(Buffer.from('before\n'),false,before));await c.flush()
    const p=new LogTailPreview(c);await p.refresh()
    const old=p.result!.path
    assert.equal(p.result?.text,'before\n')
    assert.ok(c.pause());assert.ok(c.append(Buffer.from('hidden'),false,after));await p.refresh()
    assert.equal(p.result?.path,old);assert.equal(p.result?.text,'before\n')
    assert.ok(c.resume());assert.ok(c.append(Buffer.from('after\n'),false,after));await c.flush()
    assert.equal(p.result,undefined);await p.refresh()
    assert.equal(p.result?.text,'after\n');assert.notEqual(p.result?.path,old)
    await c.stop();await p.refresh();assert.equal(p.result?.text,'after\n')
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'second','port'))
    assert.equal(p.result,undefined);await c.stop()
}))

test('file replacement by a directory or symlink is rejected',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    c.append(Buffer.from('allowed'));await c.stop()
    const path=c.currentLogPath!, original=path+'.original', unrelated=join(dir,'unrelated')
    await rename(path,original);await writeFile(unrelated,'must-not-read')
    await mkdir(path)
    const p=new LogTailPreview(c);await p.refresh()
    assert.equal(p.result,undefined);assert.match(p.error!,/Could not preview/)
    await rm(path,{recursive:true})
    if(process.platform!=='win32'){
        await symlink(unrelated,path);await p.refresh()
        assert.equal(p.result,undefined);assert.match(p.error!,/Could not preview/)
    }
}))

test('closed preview during pending flush never reveals stale data',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    c.append(Buffer.from('old'));await c.flush()
    let release!:()=>void
    const gate=new Promise<void>(r=>release=r)
    const flush=c.flush.bind(c)
    c.flush=async()=>{await gate;return flush()}
    const p=new LogTailPreview(c)
    const read=p.refresh();assert.equal(p.opening,true)
    await p.refresh();p.close()
    const reopened=new LogTailPreview(c)
    assert.equal(reopened.opening,true);await reopened.refresh()
    assert.equal(reopened.result,undefined)
    release();await read
    assert.equal(p.result,undefined);assert.equal(reopened.opening,false)
    await reopened.refresh();assert.equal(reopened.result?.text,'old')
    await c.stop()
}))

test('independent readable-text size slices choose the latest part rather than the first',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opt,notify)=>new DailySessionLog({...opt,maxTextSegmentBytes:4},notify))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    c.append(Buffer.from('abcde'));await c.flush()
    const p=new LogTailPreview(c);await p.refresh()
    assert.equal(p.result?.text,'e');assert.match(p.result!.path,/-text-0002\.log$/)
    await c.stop()
}))


test('generation changes during pending flush discard old result and never preview replacement session',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'old','port'))
    c.append(Buffer.from('old'));await c.flush()
    let release!:()=>void
    const gate=new Promise<void>(r=>release=r)
    const flush=c.flush.bind(c)
    c.flush=async()=>{await gate;return flush()}
    const p=new LogTailPreview(c),read=p.refresh()
    await c.stop()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'new','port'))
    c.append(Buffer.from('new'))
    release();await read
    assert.equal(p.result,undefined)
    await p.refresh();assert.equal(p.result?.text,'new')
    await c.stop()
}))

test('invalid/no-text preview performs no writer flush; repeated click while busy only flushes once',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    const p=new LogTailPreview(c)
    let calls=0
    const flush=c.flush.bind(c)
    c.flush=()=>{calls++;return flush()}
    await p.refresh();assert.equal(calls,0)
    assert.ok(c.start({directory:dir},'raw','port'));await flush()
    await p.refresh();assert.equal(calls,0);await c.stop()
    assert.ok(c.start({directory:dir,timestampText:true},'text','port'));await flush()
    await Promise.all([p.refresh(),p.refresh(),p.refresh()])
    assert.equal(calls,1);await c.stop()
}))

test('preview does not fabricate a replacement character for concurrently incomplete trailing UTF-8',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'text','port'))
    c.append(Buffer.from('tail'));await c.stop()
    const path=c.currentLogPath!
    await writeFile(path,Buffer.concat([Buffer.from('tail'),Buffer.from([0xe4,0xb8])]))
    const p=new LogTailPreview(c);await p.refresh()
    assert.equal(p.result?.text,'tail');assert.equal(p.result?.pendingUTF8,true)
    await writeFile(path,Buffer.from('tail中'));await p.refresh()
    assert.equal(p.result?.text,'tail中');assert.equal(p.result?.pendingUTF8,false)
}))

test('literal Find uses native textarea UTF-16 offsets, case and bounded matches', async () => {
    const {findLogTailMatches}=await import('../../tabby-terminal/src/recording/logTailFind')
    const text='x\r\n中文🙂 a.B a.b\rK K ß ss'
    const normalized=text.replace(/\r\n?/g,'\n')
    const selected=(q:string, matchCase=false)=>findLogTailMatches(text,q,matchCase).matches.map(({start,end})=>normalized.slice(start,end))
    assert.deepEqual(selected('中文🙂'),['中文🙂'])
    assert.deepEqual(selected('a.b'),['a.B','a.b'])
    assert.deepEqual(selected('a.b',true),['a.b'])
    assert.deepEqual(selected('k'),['K','K'])
    assert.deepEqual(selected('ss'),['ss'])
    assert.deepEqual(selected('.*'),[])
    for (const q of ['', 'x\n','x'.repeat(129),'\ud800','\udfff'])assert.equal(findLogTailMatches(text,q).matches.length,0)
    const capped=findLogTailMatches('a'.repeat(logPreviewLimit),'a')
    assert.equal(capped.matches.length,4096);assert.equal(capped.capped,true)
    assert.equal(findLogTailMatches('a'.repeat(4096),'a').capped,false)
})
