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

test('anchored older/newer/tail pages read only current 64KiB windows with UTF-8 literal overlap and no extra flush',()=>temp(async dir=>{
    const {logPreviewOverlap}=await import('../../tabby-terminal/src/recording/logTailPreview')
    const {findLogTailMatches}=await import('../../tabby-terminal/src/recording/logTailFind')
    const {appendFile,stat}=await import('node:fs/promises')
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'pages','port'));c.append(Buffer.from('seed'));await c.stop()
    const path=c.currentLogPath!,step=logPreviewLimit-logPreviewOverlap,size=logPreviewLimit+step*2+100
    const bytes=Buffer.alloc(size,0x41),literal='中'.repeat(128),encoded=Buffer.from(literal)
    const tailStart=size-logPreviewLimit,markerOffset=tailStart-190
    encoded.copy(bytes,markerOffset);bytes.write('EARLIEST',0);bytes.write('TAIL',size-4)
    // The older page's right edge cuts a four-byte scalar. The overlapping
    // tail page carries it intact, without an invented replacement character.
    Buffer.from('🙂').copy(bytes,size-step-2)
    await writeFile(path,bytes)
    let flushes=0;const flush=c.flush.bind(c);c.flush=()=>{flushes++;return flush()}
    const p=new LogTailPreview(c);await p.refresh();const anchor=p.result!.anchor
    assert.equal(flushes,1);assert.equal(p.result!.page,0);assert.equal(p.result!.lastPage,3)
    assert.deepEqual([p.result!.readStart,p.result!.readEnd],[tailStart,size])
    assert.ok(!p.result!.text.includes('\ufffd'));assert.equal(findLogTailMatches(p.result!.text,literal,true).matches.length,0)
    assert.ok(p.result!.text.includes('🙂'));assert.ok(p.result!.text.endsWith('TAIL'))
    const oldRead=p.page('older');await p.page('older');await oldRead
    assert.equal(p.result!.page,1);assert.equal(p.result!.anchor,anchor)
    assert.deepEqual([p.result!.readStart,p.result!.readEnd],[Math.max(0,size-step-logPreviewLimit),size-step])
    assert.equal(p.result!.pendingUTF8,true);assert.ok(!p.result!.text.includes('\ufffd'))
    const found=findLogTailMatches(p.result!.text,literal,true).matches
    assert.equal(found.length,1);assert.equal(p.result!.text.slice(found[0].start,found[0].end),literal)
    await appendFile(path,'APPENDED')
    await p.page('older');assert.equal(p.result!.page,2);assert.equal(p.result!.anchor,anchor)
    await p.page('older');assert.equal(p.result!.page,3);assert.equal(p.result!.readStart,0)
    assert.ok(p.result!.text.startsWith('EARLIEST'));const first=p.result
    await p.page('older');assert.equal(p.result,first);await p.page('newer');assert.equal(p.result!.page,2)
    await p.page('tail');assert.equal(p.result!.page,0);assert.equal(p.result!.anchor,anchor)
    assert.ok(p.result!.text.endsWith('TAIL'));assert.ok(!p.result!.text.includes('APPENDED'));assert.equal(flushes,1)
    await p.refresh();assert.notEqual(p.result!.anchor,anchor);assert.ok(p.result!.text.endsWith('TAILAPPENDED'));assert.equal(flushes,2)
    assert.equal((await stat(path)).size,size+8);assert.deepEqual(await readFile(path),Buffer.concat([bytes,Buffer.from('APPENDED')]))
}))

test('paging refuses replaced file, same-size edit, shrink and shrink after observed append',()=>temp(async dir=>{
    const {appendFile,open,truncate,utimes}=await import('node:fs/promises')
    for(const [i,kind] of ['replacement','same-size','shrink','append-shrink'].entries()){
        const c=new SerialRecordingController()
        assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'changed-'+i,'port'));c.append(Buffer.from('seed'));await c.stop()
        const path=c.currentLogPath!,bytes=Buffer.alloc(logPreviewLimit*3,0x41)
        await writeFile(path,bytes)
        const p=new LogTailPreview(c);await p.refresh();assert.ok(p.result)
        if(kind==='replacement'){await rename(path,path+'.old');await writeFile(path,Buffer.alloc(bytes.length,0x42))}
        if(kind==='same-size'){const file=await open(path,'r+');try{await file.write(Buffer.of(0x42),0,1,0)}finally{await file.close()};await utimes(path,new Date(2000,0,1),new Date(2000,0,1))}
        if(kind==='shrink')await truncate(path,bytes.length-1)
        if(kind==='append-shrink'){await appendFile(path,'new bytes');await p.page('older');assert.ok(p.result);await truncate(path,bytes.length+1)}
        await p.page('older');assert.equal(p.result,undefined);assert.match(p.error!,/Could not preview/)
        p.close()
    }
}))

test('paging a large sparse writer-owned slice is bounded and close during pending page discards stale result',()=>temp(async dir=>{
    const {open,stat}=await import('node:fs/promises')
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'sparse','port'));c.append(Buffer.from('seed'));await c.stop()
    const path=c.currentLogPath!,size=process.platform==='linux'?4*1024*1024*1024+19:1024*1024+19
    const file=await open(path,'r+')
    try{await file.truncate(size);await file.write(Buffer.from('TAIL'),0,4,size-4);await file.write(Buffer.from('OLDER'),0,5,size-logPreviewLimit-20)}finally{await file.close()}
    const p=new LogTailPreview(c);await p.refresh();assert.equal(p.result!.anchor.size,size)
    assert.ok(p.result!.text.endsWith('TAIL'));assert.equal(p.result!.readEnd-p.result!.readStart,logPreviewLimit)
    await p.page('older');assert.ok(p.result!.text.includes('OLDER'));assert.equal(p.result!.readEnd-p.result!.readStart,logPreviewLimit)
    const pending=p.page('older');assert.equal(p.opening,true);p.close()
    const reopened=new LogTailPreview(c);assert.equal(reopened.opening,true);await reopened.refresh();assert.equal(reopened.result,undefined)
    await pending;assert.equal(p.result,undefined);assert.equal(reopened.opening,false)
    await reopened.refresh();assert.equal(reopened.result!.page,0);assert.equal(reopened.result!.anchor.size,size)
    const st=await stat(path);assert.equal(st.size,size)
    if(process.platform==='linux')assert.ok(st.blocks*512<1024*1024,'sparse fixture must not physically occupy 4GiB')
}))

test('rotation during an outstanding page invalidates the old file/generation and never falls back to new path',()=>temp(async dir=>{
    const {appendFile}=await import('node:fs/promises')
    const c=new SerialRecordingController(undefined,(opt,notify)=>new DailySessionLog(opt,notify,{now:()=>before}))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'rotate-pages','port'))
    c.append(Buffer.alloc(logPreviewLimit*2,0x41),false,before);await c.flush()
    const p=new LogTailPreview(c);await p.refresh();const path=p.result!.path
    const reading=p.page('older')
    c.append(Buffer.from('rotated-new-file\n'),false,after);await c.flush();await reading
    assert.notEqual(c.currentLogPath,path);assert.equal(p.result,undefined)
    await p.page('older');assert.equal(p.result,undefined)
    await p.refresh();assert.equal(p.result!.text,'rotated-new-file\n');assert.equal(p.result!.page,0)
    await c.stop();await appendFile(path,'unrelated old append')
    assert.equal(p.result!.text,'rotated-new-file\n')
}))

test('explicit one-based page jump uses the same anchor, one bounded sparse window, and rejects stale/invalid input',()=>temp(async dir=>{
    const {open,stat}=await import('node:fs/promises')
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'jump','port'));c.append(Buffer.from('seed'));await c.stop()
    const path=c.currentLogPath!,size=process.platform==='linux'?4*1024*1024*1024+19:1024*1024+19
    const file=await open(path,'r+')
    try{await file.truncate(size);await file.write(Buffer.from('FIRST'),0,5,0);await file.write(Buffer.from('TAIL'),0,4,size-4)}finally{await file.close()}
    let flushes=0;const flush=c.flush.bind(c);c.flush=()=>{flushes++;return flush()}
    const p=new LogTailPreview(c);await p.refresh();const original=p.result!,anchor=original.anchor,last=original.lastPage
    assert.ok(last>2);assert.equal(flushes,1);assert.ok(original.text.endsWith('TAIL'))
    for(const invalid of ['', '0', '-1', '+2', '2.5', '2e0', ' 2', '02', '２', '9007199254740993', String(last+2),'1']){
        assert.equal(p.canJump(invalid,anchor),false);await p.jump(invalid,anchor);assert.equal(p.result,original);assert.equal(p.opening,false)
    }
    const target=String(last+1);assert.equal(p.canJump(target,anchor),true)
    const read=p.jump(target,anchor);assert.equal(p.opening,true);assert.equal(p.canJump('2',anchor),false)
    await p.jump('2',anchor);await read
    assert.equal(p.result!.page,last);assert.equal(p.result!.anchor,anchor);assert.equal(p.result!.readStart,0)
    assert.ok(p.result!.text.startsWith('FIRST'));assert.ok(p.result!.readEnd<=logPreviewLimit);assert.equal(flushes,1)
    await p.jump('1',anchor);assert.equal(p.result!.page,0);assert.equal(p.result!.anchor,anchor);assert.ok(p.result!.text.endsWith('TAIL'))
    await p.refresh();const fresh=p.result!;assert.notEqual(fresh.anchor,anchor)
    await p.jump(target,anchor);assert.equal(p.result,fresh);assert.equal(flushes,2)
    const pending=p.jump(target,fresh.anchor);assert.equal(p.opening,true);p.close();await pending;assert.equal(p.result,undefined)
    const st=await stat(path);assert.equal(st.size,size)
    if(process.platform==='linux')assert.ok(st.blocks*512<1024*1024)
    const replacement=new LogTailPreview(c);await replacement.refresh();const replacementAnchor=replacement.result!.anchor
    await rename(path,path+'.old');await writeFile(path,'not the owned file')
    await replacement.jump(target,replacementAnchor);assert.equal(replacement.result,undefined);assert.match(replacement.error!,/Could not preview/)
}))

test('bounded cross-page Find locates UTF8 overlap, preserves exact writer files and avoids extra flushes',()=>temp(async dir=>{
    const {logPreviewOverlap,logPreviewScanPages}=await import('../../tabby-terminal/src/recording/logTailPreview')
    const {findLogTailMatches}=await import('../../tabby-terminal/src/recording/logTailFind')
    const {createHash}=await import('node:crypto')
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'scan','port'))
    const step=logPreviewLimit-logPreviewOverlap,size=logPreviewLimit+step*20+100
    const bytes=Buffer.alloc(size,0x41),literal='中'.repeat(126)+'🙂',encoded=Buffer.from(literal)
    const markerOffset=size-logPreviewLimit-190
    encoded.copy(bytes,markerOffset);bytes.write('FIRST',0);bytes.write('TAIL',size-4)
    for(let offset=0;offset<bytes.length;offset+=32768){assert.ok(c.append(bytes.subarray(offset,offset+32768)));await c.flush()}
    await c.stop()
    const path=c.currentLogPath!,raw=c.currentRawLogPath!
    const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
    const original=sha(bytes)
    assert.equal(sha(await readFile(path)),original);assert.equal(sha(await readFile(raw)),original)
    let flushes=0;const flush=c.flush.bind(c);c.flush=()=>{flushes++;return flush()}
    const p=new LogTailPreview(c);await p.refresh();const anchor=p.result!.anchor,tail=p.result
    assert.equal(findLogTailMatches(tail!.text,literal,true).matches.length,0)
    for(const q of ['', 'x\n','\ud800','x'.repeat(129)]){assert.equal(p.canScan('older',q,anchor),false);assert.equal(await p.scan('older',q,false,anchor),undefined)}
    assert.equal(p.result,tail)
    const pending=p.scan('older',literal,true,anchor)
    assert.equal(p.opening,true);assert.equal(p.canScan('older','FIRST',anchor),false)
    assert.equal(await p.scan('older','FIRST',true,anchor),undefined)
    await p.page('older');assert.equal(p.result,tail,'no intermediate page publication')
    assert.deepEqual(await pending,{examined:1,found:true,exhausted:false})
    const first=p.result!;assert.equal(first.page,1);assert.equal(first.anchor,anchor)
    assert.equal(findLogTailMatches(first.text,literal,true).matches.length,1)
    assert.ok(!first.text.includes('\ufffd'))
    let scan=await p.scan('older','FIRST',true,anchor)
    assert.deepEqual(scan,{examined:logPreviewScanPages,found:false,exhausted:false});assert.equal(p.result!.page,1+logPreviewScanPages)
    assert.equal(findLogTailMatches(p.result!.text,'FIRST',true).matches.length,0)
    scan=await p.scan('older','FIRST',true,anchor)
    assert.deepEqual(scan,{examined:4,found:true,exhausted:true});assert.equal(p.result!.readStart,0)
    assert.ok(p.result!.text.startsWith('FIRST'))
    assert.equal(p.canScan('older','FIRST',anchor),false)
    assert.deepEqual(await p.scan('newer','TAIL',true,anchor),{examined:16,found:false,exhausted:false})
    assert.deepEqual(await p.scan('newer','TAIL',true,anchor),{examined:5,found:true,exhausted:true})
    assert.ok(p.result!.text.endsWith('TAIL'));assert.equal(flushes,1)
    assert.equal(sha(await readFile(path)),original);assert.equal(sha(await readFile(raw)),original)
}))

test('16-page absent literal scan on sparse multi-GiB file has fixed work and direct jump stays bounded',()=>temp(async dir=>{
    const {open,stat}=await import('node:fs/promises')
    const {logPreviewScanPages}=await import('../../tabby-terminal/src/recording/logTailPreview')
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'scan-sparse','port'));c.append(Buffer.from('seed'));await c.stop()
    const path=c.currentLogPath!,size=process.platform==='linux'?4*1024*1024*1024+19:8*1024*1024+19
    const file=await open(path,'r+');try{await file.truncate(size);await file.write(Buffer.from('FIRST'),0,5,0);await file.write(Buffer.from('TAIL'),0,4,size-4)}finally{await file.close()}
    const p=new LogTailPreview(c);await p.refresh();const anchor=p.result!.anchor,last=p.result!.lastPage
    const jumpMS:number[]=[],scanMS:number[]=[]
    for(let i=0;i<12;i++){
        let t=performance.now();await p.jump(String(last+1),anchor);jumpMS.push(performance.now()-t);assert.ok(p.result!.text.startsWith('FIRST'))
        await p.jump('1',anchor)
        t=performance.now();const found=await p.scan('older','MISSING 😀 [literal]',true,anchor);scanMS.push(performance.now()-t)
        assert.deepEqual(found,{examined:logPreviewScanPages,found:false,exhausted:false})
        assert.equal(p.result!.page,logPreviewScanPages);assert.equal(p.result!.readEnd-p.result!.readStart,logPreviewLimit)
        await p.jump('1',anchor)
    }
    const p95=(ms:number[])=>ms.sort((a,b)=>a-b)[Math.ceil(ms.length*.95)-1]
    console.log(JSON.stringify({sparseBytes:size,directJumpP95MS:p95(jumpMS),scan1MiBP95MS:p95(scanMS),maxReadBytes:logPreviewScanPages*logPreviewLimit,iterations:12}))
    const current=await stat(path);assert.equal(current.size,size)
    if(process.platform==='linux')assert.ok(current.blocks*512<1024*1024)
}))

test('scan no-match edge, close/reopen, active rotation and stale anchor do not publish previous or new slice',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opt,notify)=>new DailySessionLog(opt,notify,{now:()=>before}))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'scan-rotate','port'))
    for(let i=0;i<4;i++){c.append(Buffer.alloc(logPreviewLimit,0x41),false,before);await c.flush()}
    const p=new LogTailPreview(c);await p.refresh();const anchor=p.result!.anchor,oldPath=p.result!.path
    const noMatch=await p.scan('older','missing',true,anchor)
    assert.equal(noMatch?.found,false);assert.equal(noMatch?.exhausted,true);assert.equal(p.result!.readStart,0)
    await p.page('tail')
    const reading=p.scan('older','missing',true,anchor);assert.equal(p.opening,true)
    p.close();const reopened=new LogTailPreview(c);assert.equal(reopened.opening,true)
    await reopened.refresh();assert.equal(reopened.result,undefined)
    assert.equal(await reading,undefined);assert.equal(reopened.opening,false);await reopened.refresh()
    assert.notEqual(reopened.result!.anchor,anchor);assert.equal(await reopened.scan('older','missing',true,anchor),undefined)
    const reading2=reopened.scan('older','missing',true,reopened.result!.anchor)
    assert.ok(c.append(Buffer.from('NEW text after rotation\n'),false,after));await c.flush()
    await reading2;assert.notEqual(c.currentLogPath,oldPath);assert.equal(reopened.result,undefined)
    await reopened.refresh();assert.equal(reopened.result!.text,'NEW text after rotation\n')
    assert.equal(reopened.result!.page,0);assert.equal(reopened.canScan('older','missing',reopened.result!.anchor),false)
    await c.stop()
}))

test('scan rejects replacement and same-size mutation using original file identity',()=>temp(async dir=>{
    for(const mutation of ['replacement','same-size']){
        const {open,utimes}=await import('node:fs/promises')
        const c=new SerialRecordingController()
        assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'scan-'+mutation,'port'));c.append(Buffer.alloc(logPreviewLimit*2,0x41));await c.stop()
        const p=new LogTailPreview(c);await p.refresh();const anchor=p.result!.anchor,path=p.result!.path
        if(mutation==='replacement'){await rename(path,path+'.old');await writeFile(path,'forbidden')}
        else{const f=await open(path,'r+');try{await f.write(Buffer.of(0x42),0,1,0)}finally{await f.close()};await utimes(path,new Date(2000,0,1),new Date(2000,0,1))}
        assert.equal(await p.scan('older','forbidden',true,anchor),undefined)
        assert.equal(p.result,undefined);assert.match(p.error!,/Could not preview/)
    }
}))

test('session generation replacement while scan is awaiting I/O cannot publish either generation',()=>temp(async dir=>{
    const c=new SerialRecordingController()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'scan-generation-old','port'))
    c.append(Buffer.alloc(logPreviewLimit*3,0x41));await c.flush()
    const p=new LogTailPreview(c);await p.refresh();const old=p.result!.anchor
    const pending=p.scan('older','NEW',true,old);assert.equal(p.opening,true)
    await c.stop()
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'scan-generation-new','port'))
    c.append(Buffer.from('NEW generation only\n'));await c.flush()
    await pending;assert.equal(p.result,undefined)
    await p.refresh();assert.equal(p.result!.text,'NEW generation only\n')
    assert.notEqual(p.result!.anchor,old)
    assert.equal(await p.scan('older','NEW',true,old),undefined)
    assert.equal(p.result!.text,'NEW generation only\n')
    await c.stop()
}))
