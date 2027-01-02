import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp,readdir,readFile,rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join,basename } from 'node:path'
import { DailySessionLog, logFilenamePreview, logTimestampPreview, logFilenamePresets, logTimestampPresets, defaultTimestampFormat } from '../../tabby-terminal/src/recording/dailySessionLog'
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

test('independent UTF-8 text size cap retains raw segment count and exactly the rendered content',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog({...opts,maxSegmentBytes:1024,maxTextSegmentBytes:16},notify,{sessionId:'txt',now:()=>before}))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'[%H:%M:%S.%e] %v'},'Board','COM3'))
    const payload=Buffer.from('中🙂文\n甲乙丙\nA\n')
    assert.ok(c.append(payload,false,before));await c.flush()
    const current=c.currentLogPath!
    assert.match(current,/-text-\d+\.log$/)
    assert.equal(current,c.status.textPath)
    await c.stop()
    const files=(await readdir(dir)).filter(x=>x.endsWith('.log'))
    const base=files.find(x=>!x.includes('-text-'))!
    const parts=[base,...files.filter(x=>x.includes('-text-')).sort()]
    const slices=await Promise.all(parts.map(p=>readFile(join(dir,p))))
    assert.ok(slices.length>1);assert.ok(slices.every(b=>b.length>0&&b.length<=16))
    assert.ok(slices.every(b=>!b.toString('utf8').includes('\ufffd')))
    assert.equal(Buffer.concat(slices).toString(),'[23:59:58.123] 中🙂文\n[23:59:58.123] 甲乙丙\n[23:59:58.123] A\n')
    const raw=(await readdir(dir)).filter(n=>n.endsWith('.raw'));assert.equal(raw.length,1)
    assert.deepEqual(await readFile(join(dir,raw[0])),payload)
}))
test('independent text and raw size both combine with midnight, no overwrite or text empty trailing slice',()=>temp(async dir=>{
    const log=new DailySessionLog({directory:dir,profile:'dual',port:'COM3',timestampText:true,timestampFormat:'%v',maxSegmentBytes:6,maxTextSegmentBytes:4},undefined,{sessionId:'dual'})
    log.append(Buffer.from('你好'),true,before);log.append(Buffer.from('abcdef'),true,after)
    const state=await log.close();assert.equal(state.state,'closed')
    const files=await readdir(dir)
    const raw=files.filter(x=>x.endsWith('.raw')).sort()
    assert.deepEqual(await Promise.all(raw.map(async x=>(await readFile(join(dir,x))).toString('utf8'))),['你好','abcdef'])
    for(const [i,x] of raw.entries()){
        const stem=x.slice(0,-4)
        const parts=[stem+'.log',...files.filter(n=>n.startsWith(stem+'-text-')).sort()]
        const data=await Promise.all(parts.map(p=>readFile(join(dir,p))))
        assert.ok(data.every(b=>b.length<=4&&b.length>0));assert.equal(Buffer.concat(data).toString('utf8'),i?'abcdef':'你好')
    }
    const another=new DailySessionLog({directory:dir,profile:'dual',port:'COM3',timestampText:true,timestampFormat:'%v',maxSegmentBytes:6,maxTextSegmentBytes:4},undefined,{sessionId:'dual'})
    another.append(Buffer.from('new'),true,before)
    assert.equal((await another.close()).state,'failed')
    assert.equal((await readFile(join(dir,raw[0]))).toString(),'你好')
}))
test('text exclusive collision preserves old file and accounts committed RAW; close decoder at final UTF8 boundary',()=>temp(async dir=>{
    const log=new DailySessionLog({directory:dir,profile:'collision',port:'COM3',timestampText:true,timestampFormat:'%v',maxTextSegmentBytes:4},undefined,{sessionId:'fixed'})
    log.append(Buffer.from('1234'),true,before);await log.flush()
    const raw=log.snapshot().rawPath!, existing=raw.slice(0,-4)+'-text-0002.log'
    const {writeFile}=await import('node:fs/promises')
    await writeFile(existing,'OLD')
    log.append(Buffer.from('x'),true,before)
    const state=await log.close();assert.equal(state.state,'failed');assert.equal(state.writtenRawBytes,5);assert.equal(state.uncertainRawBytes,0)
    assert.equal((await readFile(existing)).toString(),'OLD');assert.equal((await readFile(raw)).toString(),'1234x')
    const ending=new DailySessionLog({directory:dir,profile:'ending',port:'COM3',timestampText:true,timestampFormat:'%v',maxTextSegmentBytes:4},undefined,{sessionId:'end'})
    ending.append(Buffer.from([0x31,0x32,0x33,0x34,0xe4]),true,before)
    const final=await ending.close();assert.equal(final.state,'closed');assert.equal((await readFile(final.textPath!)).toString(),'\ufffd')
}))
test('text rotation handles actual partial writes, subsequent text failure does not miscount committed raw',()=>temp(async dir=>{
    const fs=await import('node:fs/promises')
    let fail=false
    let textWrites=0
    const storage={
        mkdir:async(path:string)=>{await fs.mkdir(path,{recursive:true})},
        openExclusive:async(path:string)=>{
            const file=await fs.open(path,'ax')
            return {
                write:async(data:Buffer,offset:number,length:number,position:null)=>{
                    if(path.endsWith('.log')){
                        textWrites++
                        if(fail&&path.includes('-text-'))throw Error('ENOSPC text')
                        return file.write(data,offset,Math.min(2,length),position)
                    }
                    return file.write(data,offset,length,position)
                },
                sync:()=>file.sync(),close:()=>file.close(),
            }
        },
    }
    const log=new DailySessionLog({directory:dir,profile:'partial',port:'COM3',timestampText:true,timestampFormat:'%v',maxTextSegmentBytes:4},undefined,{storage,sessionId:'partial'})
    log.append(Buffer.from('abcde'),true,before);await log.flush()
    assert.ok(textWrites>=3)
    const raw=log.snapshot().rawPath!
    assert.equal((await readFile(raw.slice(0,-4)+'.log')).toString(),'abcd')
    assert.equal((await readFile(log.snapshot().textPath!)).toString(),'e')
    fail=true
    log.append(Buffer.from('next'),true,before)
    const s=await log.close()
    assert.equal(s.state,'failed');assert.match(s.error!,/ENOSPC text/)
    assert.equal(s.writtenRawBytes,9);assert.equal(s.rawPendingBytes,0);assert.equal(s.uncertainRawBytes,0)
    assert.equal((await readFile(raw)).toString(),'abcdenext')
}))

test('every new format preset validates; legacy default and raw bytes unchanged; plain text omits timestamps',()=>temp(async dir=>{
    assert.equal(logFilenamePresets.find(p=>p.label==='Standard')?.pattern,'{profile}-{port}-{date}-{session}')
    assert.equal(logTimestampPresets.find(p=>p.label==='With time zone (default)')?.pattern,defaultTimestampFormat)
    for(const preset of logFilenamePresets)assert.doesNotMatch(logFilenamePreview(preset.pattern),/^Invalid:/)
    for(const preset of logTimestampPresets)assert.doesNotMatch(logTimestampPreview(preset.pattern),/^Invalid:/)
    const log=new DailySessionLog({directory:dir,profile:'Preset',port:'COM3',filenamePattern:logFilenamePresets[0].pattern,timestampText:true,timestampFormat:logTimestampPresets.find(p=>p.label==='Plain text')!.pattern},undefined,{sessionId:'presets'})
    const rx=Buffer.from('串口🙂\r\n')
    log.append(rx,true,before);const state=await log.close()
    assert.equal(state.state,'closed')
    assert.deepEqual(await readFile(state.rawPath!),rx)
    assert.deepEqual(await readFile(state.textPath!),rx)
}))

test('WindTerm date/time flags expand deterministically across midnight and preserve RAW',()=>temp(async dir=>{
    const log=new DailySessionLog({directory:dir,profile:'Board',port:'COM3',filenamePattern:'%n_%a_%A_%C-%b-%d_%B_%I-%M-%S_%p',timestampText:true,timestampFormat:'[%a %A %b %B %C %I:%M:%S.%e %p] %v'},undefined,{sessionId:'flags'})
    const a=Buffer.from('late\n'), b=Buffer.from('early\n')
    assert.ok(log.append(a,true,before));assert.ok(log.append(b,true,after))
    assert.equal((await log.close()).state,'closed')
    const first='Board_Tue_Tuesday_26-Dec-29_December_11-59-58_PM-flags-0001'
    const second='Board_Wed_Wednesday_26-Dec-30_December_12-00-01_AM-flags-0002'
    assert.deepEqual(await readFile(join(dir,first+'.raw')),a)
    assert.deepEqual(await readFile(join(dir,second+'.raw')),b)
    assert.equal(await readFile(join(dir,first+'.log'),'utf8'),'[Tue Tuesday Dec December 26 11:59:58.123 PM] late\n')
    assert.equal(await readFile(join(dir,second+'.log'),'utf8'),'[Wed Wednesday Dec December 26 12:00:01.456 AM] early\n')
    assert.doesNotMatch(logFilenamePreview('%C-%B-%d'),/^Invalid:/)
    assert.match(logFilenamePreview('%a-%I-%p'),/^Invalid:/)
    assert.match(logFilenamePreview('%C-%d'),/^Invalid:/)
    assert.match(logFilenamePreview('%C-%m-%d/%I'),/^Invalid:/)
}))

test('manual pause excludes only paused RX, keeps generation and writer, breaks UTF8 boundary and respects stop',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{sessionId:'pause',now:()=>before}))
    assert.equal(c.pause(),false);assert.equal(c.resume(),false)
    assert.ok(c.start({directory:dir,filenamePattern:'%n_%Y-%m-%d',timestampText:true,timestampFormat:'%v'},'Board','COM3'))
    const generation=c.recordingGeneration
    const prefix=Buffer.from([0x41,0xe4]);const suffix=Buffer.from([0xbd,0xa0,0x42])
    assert.ok(c.append(prefix,false,before));await c.flush()
    const path=c.currentRawLogPath!
    assert.equal(c.pause(),true);assert.equal(c.pause(),false);assert.equal(c.isPaused,true)
    assert.ok(c.append(Buffer.from('hidden'),false,before))
    assert.ok(c.append(Buffer.from([0,255]),true,before))
    assert.equal(c.pausedExcludedBytes,8)
    await c.flush();assert.deepEqual(await readFile(path),prefix)
    assert.equal(c.resume(),true);assert.equal(c.resume(),false)
    assert.equal(c.recordingGeneration,generation)
    assert.ok(c.append(suffix,false,before));await c.flush()
    assert.equal(c.currentRawLogPath,path)
    assert.equal(c.pause(),true)
    c.freezeStart();assert.equal(c.resume(),false);c.resumeStart()
    const status=await c.stop()
    assert.equal(c.isPaused,false);assert.equal(status.state,'closed')
    assert.equal(status.rejectedBytes,0);assert.equal(status.writtenRawBytes,5)
    assert.deepEqual(await readFile(path),Buffer.concat([prefix,suffix]))
    assert.equal(await readFile(status.textPath!,'utf8'),'A\ufffd\ufffd\ufffdB')
    assert.equal(c.pausedExcludedBytes,8)
    assert.ok(c.start({directory:dir},'New','COM3'));assert.equal(c.pausedExcludedBytes,0);await c.stop()
}))
test('pause across local midnight creates no empty slices and resumes with normal size rotation',()=>temp(async dir=>{
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog({...opts,maxSegmentBytes:3},notify,{sessionId:'pause-midnight',now:()=>before}))
    assert.ok(c.start({directory:dir,filenamePattern:'%n_%Y-%m-%d',timestampText:true,timestampFormat:'%v'},'Board','COM3'))
    assert.ok(c.append(Buffer.from('A'),false,before))
    const generation=c.recordingGeneration
    assert.ok(c.pause());assert.ok(c.append(Buffer.from('HIDDEN'),false,after));await c.flush()
    assert.deepEqual((await readdir(dir)).filter(n=>n.endsWith('.raw')),['Board_2026-12-29-pause-midnight-0001.raw'])
    assert.ok(c.resume());assert.ok(c.append(Buffer.from('BCDE'),false,after));await c.stop()
    assert.equal(c.recordingGeneration,generation);assert.equal(c.pausedExcludedBytes,6)
    const paths=(await readdir(dir)).filter(n=>n.endsWith('.raw')).sort()
    assert.deepEqual(paths,['Board_2026-12-29-pause-midnight-0001.raw','Board_2026-12-30-pause-midnight-0002.raw','Board_2026-12-30-pause-midnight-0003.raw'])
    assert.deepEqual(await Promise.all(paths.map(async n=>(await readFile(join(dir,n))).toString())),['A','BCD','E'])
}))

test('pause/resume and Stop interleave with an outstanding real raw write and preserve admission order',()=>temp(async dir=>{
    const fs=await import('node:fs/promises')
    let allowWrite!:()=>void,entered!:()=>void
    const gate=new Promise<void>(r=>allowWrite=r), started=new Promise<void>(r=>entered=r)
    let delayed=false
    const storage={
        mkdir:async(path:string)=>{await fs.mkdir(path,{recursive:true})},
        openExclusive:async(path:string)=>{
            const f=await fs.open(path,'ax')
            return {write:async(data:Buffer,offset:number,length:number,position:null)=>{
                if(path.endsWith('.raw')&&!delayed){delayed=true;entered();await gate}
                return f.write(data,offset,length,position)
            },sync:()=>f.sync(),close:()=>f.close()}
        },
    }
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{storage,sessionId:'pause-race',now:()=>before}))
    assert.ok(c.start({directory:dir,timestampText:true,timestampFormat:'%v'},'Board','COM3'))
    assert.ok(c.append(Buffer.from('PRE'),false,before));await started
    assert.ok(c.pause());assert.ok(c.append(Buffer.from('SKIP'),false,before))
    // A pause flush cannot overtake later admitted data when the user resumes
    // before the storage barrier has finished.
    assert.ok(c.resume());assert.ok(c.append(Buffer.from('POST'),false,before))
    await c.prepareConnection({directory:dir,autoStart:true},'Board','COM3')
    assert.ok(c.pause());assert.ok(c.append(Buffer.from('X'),true,before))
    c.freezeStart();const close=c.stop();assert.equal(c.resume(),false);assert.equal(c.pause(),false)
    assert.equal(c.append(Buffer.from('AFTER STOP'),false,before),false)
    allowWrite();const result=await close
    assert.equal(result.state,'closed');assert.equal(result.writtenRawBytes,7);assert.equal(result.rawPendingBytes,0)
    assert.equal(c.pausedExcludedBytes,5);assert.equal(result.rejectedBytes,0)
    assert.deepEqual(await readFile(result.rawPath!),Buffer.from('PREPOST'))
    assert.equal(await readFile(result.textPath!,'utf8'),'PREPOST')
}))

test('contextual endpoint/profile sample is exact real writer filename and timestamp, safe and one-pass',()=>temp(async dir=>{
    const at=new Date(2026,11,30,12,34,56,789)
    const pattern=logFilenamePresets.find(p=>p.label==='Endpoint + date/time')!.pattern
    const profile='../../板:卡%Y'
    const timestampFormat='[%n %Y-%m-%d %H:%M:%S.%e] %v'
    for(const [port,safe] of [['192.0.2.33:2222','192.0.2.33_2222'],['2001:db8::1:2222','2001_db8__1_2222'],['/dev/ttyUSB0','_dev_ttyUSB0'],['COM3','COM3']]){
        const log=new DailySessionLog({directory:dir,profile,port,filenamePattern:pattern,timestampText:true,timestampFormat},undefined,{sessionId:'0123456789abcdef',now:()=>at})
        const payload=Buffer.from('Sample RX\n')
        assert.ok(log.append(payload,true,at));const state=await log.close();assert.equal(state.state,'closed')
        const example=logFilenamePreview(pattern,profile,port)
        assert.equal(example,safe+'_2026-12-30_12-34-56-0123456789abcdef-0001.raw')
        assert.equal(basename(state.rawPath!),example)
        assert.deepEqual(await readFile(state.rawPath!),payload)
        assert.equal(await readFile(state.textPath!,'utf8'),logTimestampPreview(timestampFormat,profile)+'\n')
        assert.match(logTimestampPreview(timestampFormat,profile),/板_卡%Y/)
    }
    assert.equal(logFilenamePreview('{profile}-{port}-{date}-{session}'),'Session-COM3-2026-12-30-0123456789abcdef-0001.raw')
    assert.match(logFilenamePreview('CON.%Y-%m-%d'),/^Invalid:/)
    assert.match(logFilenamePreview('../%Y-%m-%d'),/^Invalid:/)
    assert.equal((await readdir(dir)).length,8)
}))
test('endpoint preset uses local-day and size segments, keeps exact bytes and exclusive collision refusal',()=>temp(async dir=>{
    const pattern=logFilenamePresets.find(p=>p.label==='Endpoint + date/time')!.pattern
    const opts={directory:dir,profile:'Board',port:'2001:db8::1:2222',filenamePattern:pattern,timestampText:true,timestampFormat:'%v',maxSegmentBytes:5,maxTextSegmentBytes:4}
    const log=new DailySessionLog(opts,undefined,{sessionId:'endpoint'})
    assert.ok(log.append(Buffer.from('a\n'),true,before));assert.ok(log.append(Buffer.from('bcdefg'),true,after))
    assert.equal((await log.close()).state,'closed')
    const files=await readdir(dir), raw=files.filter(n=>n.endsWith('.raw')).sort()
    assert.deepEqual(raw,['2001_db8__1_2222_2026-12-29_23-59-58-endpoint-0001.raw','2001_db8__1_2222_2026-12-30_00-00-01-endpoint-0002.raw','2001_db8__1_2222_2026-12-30_00-00-01-endpoint-0003.raw'])
    const original=Buffer.from('a\nbcdefg')
    assert.deepEqual(Buffer.concat(await Promise.all(raw.map(n=>readFile(join(dir,n))))),original)
    const text=raw.flatMap(n=>[n.slice(0,-4)+'.log',...files.filter(p=>p.startsWith(n.slice(0,-4)+'-text-')).sort()])
    assert.deepEqual(Buffer.concat(await Promise.all(text.map(n=>readFile(join(dir,n))))),original)
    const old=await Promise.all(files.map(n=>readFile(join(dir,n))))
    const collision=new DailySessionLog(opts,undefined,{sessionId:'endpoint'})
    collision.append(Buffer.from('collision'),true,before)
    assert.equal((await collision.close()).state,'failed')
    assert.deepEqual(await Promise.all(files.map(n=>readFile(join(dir,n)))),old)
}))
