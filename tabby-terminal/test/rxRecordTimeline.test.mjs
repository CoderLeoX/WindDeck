import test from 'node:test'
import assert from 'node:assert/strict'
import ts from 'typescript'
import { readFileSync } from 'node:fs'
const source = readFileSync(new URL('../src/recording/rxRecordTimeline.ts', import.meta.url), 'utf8')
const { RxRecordTimeline, RxRecordCapture, escapeRxRecord, findRxRecords } = await import('data:text/javascript;base64,'+Buffer.from(ts.transpile(source, {target:ts.ScriptTarget.ES2016, module:ts.ModuleKind.ESNext})).toString('base64'))
const at = Date.UTC(2027,0,1,0,0,1,250)
const withoutTime = text => text.split('\n').map(line=>line.replace(/^\[[^\]]+\] /,''))

test('LF completion is the receipt timestamp; fragmented CRLF, Unicode and identical text remain distinct',()=>{
    const t=new RxRecordTimeline()
    t.receive('同\ud83d',at);t.receive('\ude42\r',at+200);assert.equal(t.snapshot().records,0)
    t.receive('\n重复\r\n重复\r',at+500);t.receive('\n',at+1500)
    const s=t.snapshot();assert.equal(s.records,3);assert.equal(s.partialUnits,0)
    assert.deepEqual(withoutTime(s.text),['[capture boundary] 同🙂','重复','重复'])
    const lines=s.text.split('\n');assert.match(lines[0],/01\.750 [+-]/);assert.match(lines[1],/01\.750 [+-]/);assert.match(lines[2],/02\.750 [+-]/)
})

test('bare CR, tab, escapes, terminal controls, bidi and isolated surrogate are explicit',()=>{
    assert.equal(escapeRxRecord('x\\y\u001b[31m\r\t\x00\u009b\u202e\ud800🙂'), 'x\\\\y\\x1b[31m\\r\\t\\x00\\x9b\\u202e\\ud800🙂')
    const t=new RxRecordTimeline();t.receive('a\rb\r\n',at)
    assert.deepEqual(withoutTime(t.snapshot().text),['[capture boundary] a\\rb'])
})

test('long records truncate exactly, preserve UTF-16 pair integrity, cap oversized input',()=>{
    const t=new RxRecordTimeline();t.receive('a'.repeat(4095)+'🙂xyz\r',at);t.receive('\n',at)
    let s=t.snapshot();assert.equal(s.records,1);assert.equal(s.omittedLongUnits,5);assert.match(s.text,/\[5 UTF-16 units truncated\]$/);assert.ok(!s.text.includes('\\ud83d'))
    t.receive('x'.repeat(4096)+'\r\n',at);s=t.snapshot();assert.equal(s.omittedLongUnits,5)
    t.receive('q'.repeat(80000)+'\n',at);s=t.snapshot();assert.ok(s.omittedInputUnits>=14465);assert.equal(s.records,3);assert.ok(s.text.length<20000)
})

test('ring eviction, byte-like escape expansion, empty records and sustained RX remain bounded',()=>{
    const t=new RxRecordTimeline();t.receive('\n'.repeat(100000),at);let s=t.snapshot();assert.equal(s.records,1024);assert.equal(s.evictedRecords,65536-1024);assert.equal(s.omittedInputUnits,100000-65536)
    for(let i=0;i<400;i++)t.receive('\x1b'.repeat(4096)+'\n',at+i)
    s=t.snapshot();assert.ok(s.records<=16);assert.ok(s.text.length<=262144+16*100);assert.ok(s.evictedRecords>65000)
})

test('pause skips and discards incomplete boundaries; reset isolates new session while honoring pause',()=>{
    const t=new RxRecordTimeline();t.receive('one\nnot complete',at);t.setPaused(true);t.receive('private paused\n',at);let s=t.snapshot();assert.equal(s.records,1);assert.equal(s.omittedInputUnits,12);assert.equal(s.pausedUnits,15);assert.ok(!s.text.includes('private'))
    t.setPaused(false);t.receive('two\nthree\n',at);s=t.snapshot();assert.deepEqual(withoutTime(s.text),['[capture boundary] one','[capture boundary] two','three'])
    t.setPaused(true);t.reset();t.receive('new paused\n',at);s=t.snapshot();assert.equal(s.records,0);assert.equal(s.pausedUnits,11);assert.equal(s.evictedRecords,0)
    t.setPaused(false);t.receive('new only\n',at);assert.deepEqual(withoutTime(t.snapshot().text),['[capture boundary] new only'])
})

test('1 MiB mixed representative input and adversarial LF event time and memory are bounded',()=>{
    const t=new RxRecordTimeline(),line='[IPC] CMD17 completed 中文🙂 '
    const data=(line.repeat(8)+'\r\n').repeat(16)
    const costs=[];for(let i=0;i<400;i++){const start=performance.now();t.receive(data,at+i);costs.push(performance.now()-start)}
    const start=performance.now();t.receive('\n'.repeat(65536),at);const lfCost=performance.now()-start
    const before=performance.now(),s=t.snapshot(),snapshotCost=performance.now()-before
    assert.ok(s.records<=1024);assert.ok(s.text.length<400000);assert.ok(s.evictedRecords>60000)
    console.log(JSON.stringify({units:data.length*400,receiveP95MS:costs.sort((a,b)=>a-b)[Math.floor(costs.length*.95)],adversarialLFMS:lfCost,snapshotMS:snapshotCost,records:s.records,renderedUnits:s.text.length}))
})

test('actual SSH/serial UTF8 splitter protects fragmented wire text before record admission',()=>{
    const splitSrc=readFileSync(new URL('../../tabby-core/src/utfSplitter.ts',import.meta.url),'utf8')
    // Compile the actual shared splitter, not an invented decoder.
    const js=ts.transpile(splitSrc,{target:ts.ScriptTarget.ES2016,module:ts.ModuleKind.CommonJS})
    const exports={};new Function('exports','Buffer',js)(exports,Buffer)
    const splitter=new exports.UTF8Splitter(),t=new RxRecordTimeline(),raw=Buffer.from('甲🙂乙\r\n丙\r\n')
    for(let i=0;i<raw.length;i++)t.receive(splitter.write(raw.subarray(i,i+1)).toString(),at+i)
    assert.deepEqual(withoutTime(t.snapshot().text),['[capture boundary] 甲🙂乙','丙']);assert.equal(splitter.flush().length,0)
})


test('receive decoder handles every UTF-8 fragment, exact LF timestamp, pauses, prefix omission and stale reset',()=>{
    const cap=new RxRecordCapture(),raw=Buffer.from('甲🙂乙\r\n重复\r\n')
    for(let i=0;i<raw.length;i++)cap.receive(raw.subarray(i,i+1),at+i)
    let s=cap.snapshot();assert.deepEqual(withoutTime(s.text),['[capture boundary] 甲🙂乙','重复']);assert.equal(s.pendingUTF8Bytes,0)
    cap.receive(Buffer.from([0xe4]),at);assert.equal(cap.snapshot().pendingUTF8Bytes,1)
    cap.setPaused(true);cap.receive(Buffer.from('NOT CAPTURED\n'),at,100);s=cap.snapshot();assert.equal(s.omittedReceiveBytes,1);assert.equal(s.pausedReceiveBytes,113);assert.equal(s.pendingUTF8Bytes,0);assert.ok(!s.text.includes('NOT CAPTURED'))
    cap.setPaused(false);cap.receive(Buffer.from('uncertain boundary\n'),at,500);s=cap.snapshot();assert.equal(s.omittedReceiveBytes,501);assert.match(s.text,/\[capture boundary\] uncertain boundary$/)
    cap.reset();cap.receive(Buffer.from([0xff,0x0a]),at);s=cap.snapshot();assert.equal(s.records,1);assert.match(s.text,/�$/);assert.equal(s.omittedReceiveBytes,0);assert.equal(s.pausedReceiveBytes,0)
})


test('bounded literal record find selects full immutable timestamps, not match occurrences or folded offsets',()=>{
    const cap=new RxRecordCapture(),rows=['INFO 中文🙂','error ERROR [x]*?','ERROR İSTANBUL','empty','info 中文🙂']
    rows.forEach((row,i)=>cap.receive(Buffer.from(row+'\r\n'),at+i))
    const text=cap.snapshot().text
    const selected=(q,c=false)=>findRxRecords(text,q,c).map(m=>({index:m.recordIndex,record:text.slice(m.start,m.end)}))
    assert.deepEqual(selected('error').map(x=>x.index),[1,2])
    assert.deepEqual(selected('error',true).map(x=>x.index),[1])
    assert.deepEqual(selected('中文🙂').map(x=>x.index),[0,4])
    assert.deepEqual(selected('[x]*?').map(x=>x.index),[1])
    assert.match(selected('i̇stanbul')[0].record,/ERROR İSTANBUL$/)
    assert.deepEqual(selected('missing'),[])
    assert.deepEqual(selected(''),[])
    assert.deepEqual(selected('a'.repeat(129)),[])
    assert.deepEqual(selected('error\nERROR'),[])
    assert.deepEqual(selected('\ud83d'),[])
    assert.ok(selected('error')[0].record.startsWith('['))
    assert.equal(cap.snapshot().text,text)
})

test('find cost and retained offsets are bounded by 1024 real records',()=>{
    const cap=new RxRecordCapture()
    cap.receive(Buffer.from('EARLY\n'),at)
    for(let i=0;i<1100;i++)cap.receive(Buffer.from('VALUE '+i+' 中文🙂 '+'x'.repeat(180)+'\n'),at+i)
    const snapshot=cap.snapshot();assert.equal(snapshot.records,1024)
    assert.equal(findRxRecords(snapshot.text,'EARLY',true).length,0)
    const costs=[]
    for(let i=0;i<30;i++){const started=performance.now(),matches=findRxRecords(snapshot.text,i%2?'VALUE':'x',true);costs.push(performance.now()-started);assert.equal(matches.length,1024);assert.equal(matches[0].recordIndex,0);assert.equal(matches[1023].recordIndex,1023);assert.match(snapshot.text.slice(matches[1023].start,matches[1023].end),/VALUE 1099/)}
    assert.equal(findRxRecords(snapshot.text,'[.*]',true).length,0)
    console.log(JSON.stringify({findRecords:snapshot.records,findUnits:snapshot.text.length,findP95MS:costs.sort((a,b)=>a-b)[28]}))
})

test('timestamp modes preserve record identity, signed clock delta, escaped controls and find offsets',()=>{
    const cap=new RxRecordCapture()
    cap.receive(Buffer.from('同'),at-50)
    cap.receive(Buffer.from('🙂\r'),at)
    cap.receive(Buffer.from('\n'),at+250)
    cap.receive(Buffer.from('同🙂\x1b[31m\n'),at+1250)
    cap.receive(Buffer.from('backwards\n'),at-250)
    const local=cap.snapshot()
    const utc=cap.snapshot('utc')
    const elapsed=cap.snapshot('elapsed')
    const hidden=cap.snapshot('hidden')
    assert.equal(utc.text.split('\n')[0], '[2027-01-01T00:00:01.500Z] [capture boundary] 同🙂')
    assert.deepEqual(elapsed.text.split('\n'),['[+0.000s] [capture boundary] 同🙂','[+1.000s] 同🙂\\x1b[31m','[-0.500s] backwards'])
    assert.deepEqual(hidden.text.split('\n'),['[capture boundary] 同🙂','同🙂\\x1b[31m','backwards'])
    for(const s of [local,utc,elapsed,hidden]){
        assert.equal(s.records,3)
        const matches=findRxRecords(s.text,'同🙂',false)
        assert.deepEqual(matches.map(m=>m.recordIndex),[0,1])
        assert.ok(matches.every(m=>s.text.slice(m.start,m.end).includes('同🙂')))
    }
    assert.deepEqual(cap.snapshot(),local)
})

test('elapsed origin survives eviction and capture boundaries, resets only for a new generation',()=>{
    const cap=new RxRecordCapture()
    cap.receive(Buffer.from('origin\n'),at)
    for(let i=1;i<=1024;i++)cap.receive(Buffer.from('line '+i+'\n'),at+i*1000)
    let s=cap.snapshot('elapsed')
    assert.equal(s.records,1024)
    assert.equal(s.evictedRecords,1)
    assert.match(s.text,/^\[\+1\.000s\] line 1\n/)
    assert.match(s.text,/\[\+1024\.000s\] line 1024$/)
    cap.setPaused(true)
    cap.receive(Buffer.from('skipped\n'),at+1025000)
    cap.setPaused(false)
    cap.receive(Buffer.from('resume\n'),at+1026000)
    assert.match(cap.snapshot('elapsed').text,/\[\+1026\.000s\] \[capture boundary\] resume$/)
    cap.reset()
    cap.receive(Buffer.from('new\n'),at+2000000)
    assert.equal(cap.snapshot('elapsed').text,'[+0.000s] [capture boundary] new')
})
