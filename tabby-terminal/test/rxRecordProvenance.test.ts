import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BaseSession, ReceivedOutputChunk } from '../src/session.ts'
import { TerminalStreamProcessor, InputMode } from '../src/middleware/streamProcessing.ts'
import { RxRecordCapture } from '../src/recording/rxRecordTimeline.ts'

const logger = { debug () {}, info () {}, warn () {}, error () {}, log () {} } as any
const delay = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))
class TestSession extends BaseSession {
    tx: Buffer[] = []
    constructor () { super(logger); this.open = true }
    async start (): Promise<void> { }
    resize (): void { }
    write (data: Buffer): void { this.tx.push(Buffer.from(data)) }
    kill (): void { }
    async gracefullyKillProcess (): Promise<void> { }
    supportsWorkingDirectory (): boolean { return false }
    async getWorkingDirectory (): Promise<string|null> { return null }
    remote (data: Buffer, receivedAt: number): void { this.emitOutput(data, receivedAt) }
    generated (data: Buffer): void { this.emitOutput(data) }
}
const at = Date.UTC(2027,0,1,0,0,1,250)

for (const [mode, force] of [[null, false], ['local-echo', false], ['readline', false], [null, true]] as [InputMode, boolean][]) {
    test(`actual middleware ${String(mode)} forceEcho=${force}: local TX remains display-only, tagged remote frames only in timeline`, async () => {
        const s = new TestSession()
        const processor = new TerminalStreamProcessor({inputMode:mode,inputNewlines:null,outputMode:null,outputNewlines:null})
        processor.forceEcho = force
        s.middleware.push(processor)
        if (mode === 'readline') processor.start()
        s.releaseInitialDataBuffer()
        const display: string[] = []
        s.output$.subscribe(data => display.push(data))
        const cap = new RxRecordCapture()
        const received: ReceivedOutputChunk[] = []
        const subscription = s.receivedOutput$.subscribe(chunk => {received.push(chunk);cap.receive(chunk.data,chunk.receivedAt,chunk.omittedPrefixBytes)})
        const local = 'WD_SYNTHETIC_LOCAL_INPUT'
        s.feedFromTerminal(Buffer.from(local+'\n'))
        await delay(650) // let actual readline prompt/debounce settle
        assert.equal(cap.snapshot().records,0)
        assert.equal(received.length,0)
        assert.equal(display.join('').includes(local),mode==='local-echo'||mode==='readline'||force)
        assert.ok(Buffer.concat(s.tx).includes(local))
        s.generated(Buffer.from('LOCAL_GENERATED_ONLY\n'))
        const remote = Buffer.from('WD_SYNTHETIC_REMOTE_RX\r\n')
        s.remote(remote,at)
        await delay(650)
        assert.equal(received.length,1)
        assert.equal(received[0].receivedAt,at)
        assert.deepEqual(Buffer.from(received[0].data),remote)
        assert.match(cap.snapshot().text,/WD_SYNTHETIC_REMOTE_RX$/)
        assert.ok(!cap.snapshot().text.includes(local)&&!cap.snapshot().text.includes('LOCAL_GENERATED_ONLY'))
        assert.ok(display.join('').includes('WD_SYNTHETIC_REMOTE_RX'))
        subscription.unsubscribe()
        await s.destroy()
    })
}

test('non-replayed ingress, bounded copy only while observed, same immutable original rendering and close',async()=>{
    const s=new TestSession()
    const display: Buffer[]=[]
    s.binaryOutput$.subscribe(b=>display.push(Buffer.from(b)))
    s.remote(Buffer.from('BEFORE OPEN\n'),at)
    const rx: ReceivedOutputChunk[]=[]
    let completed=false
    const sub=s.receivedOutput$.subscribe({next:c=>rx.push(c),complete:()=>completed=true})
    assert.equal(rx.length,0)
    s.releaseInitialDataBuffer()
    assert.equal(rx.length,0,'initial display buffer must not replay into RX view')
    const large=Buffer.alloc(4*1024*1024,0x41)
    large.set(Buffer.from('RX\n'),large.length-3)
    // Deliberate viewer mutation must not change the bytes routed to middleware.
    const hostile=s.receivedOutput$.subscribe(c=>c.data.fill(0x77))
    s.remote(large,at+1)
    assert.equal(rx.length,1);assert.equal(rx[0].data.length,64*1024);assert.equal(rx[0].omittedPrefixBytes,large.length-64*1024);assert.equal(rx[0].receivedAt,at+1)
    assert.deepEqual(display[1],large)
    assert.equal(large[large.length-1],0x0a)
    hostile.unsubscribe()
    await s.destroy()
    assert.equal(completed,true)
    assert.equal(sub.closed,true)
    s.remote(Buffer.from('AFTER CLOSE\n'),at+2)
    assert.equal(rx.length,1)
})

test('subscriber opened during display of an older frame receives no retroactive RX',async()=>{
    const s=new TestSession();s.releaseInitialDataBuffer()
    const older=s.receivedOutput$.subscribe(()=>{})
    const late: ReceivedOutputChunk[]=[]
    let newSub: {unsubscribe():void}|undefined
    s.output$.subscribe(()=>{ if (!newSub) newSub=s.receivedOutput$.subscribe(c=>late.push(c)) })
    s.remote(Buffer.from('OLD\n'),at)
    assert.equal(late.length,0)
    older.unsubscribe()
    s.remote(Buffer.from('NEW\n'),at+1)
    assert.equal(late.length,1);assert.equal(Buffer.from(late[0].data).toString(),'NEW\n')
    newSub?.unsubscribe();await s.destroy()
})


test('bounded viewer copy exists only while a receivedOutput observer is active',async()=>{
    const s=new TestSession();s.releaseInitialDataBuffer()
    const bytes=Buffer.alloc(2*1024*1024,0x61)
    const rawBufferFrom=Buffer.from
    let boundedCopies=0
    // Inspect only copies of this exact transport backing buffer, never logs.
    ;(Buffer as any).from=function(input: any,...rest: any[]) {
        if (input instanceof Uint8Array && input.buffer===bytes.buffer && input.byteLength===64*1024) boundedCopies++
        return (rawBufferFrom as any)(input,...rest)
    }
    try {
        s.remote(bytes,at)
        const baseline=boundedCopies
        const sub=s.receivedOutput$.subscribe(()=>{})
        s.remote(bytes,at+1)
        assert.equal(boundedCopies-baseline,1,'one bounded extra copy with reader')
        sub.unsubscribe()
        const after=boundedCopies
        s.remote(bytes,at+2)
        assert.equal(boundedCopies-after,baseline,'no extra viewer copy after unsubscribe')
    } finally { (Buffer as any).from=rawBufferFrom;await s.destroy() }
})
