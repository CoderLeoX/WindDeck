// Independent watchdog for one opt-in recording generation. No serial APIs.
// Explicit input/output paths; never writes, decodes or reads captured RX.
import { open, lstat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import { randomUUID } from 'node:crypto'

const [inputArg, outputArg, timeoutArg = '30000', pollArg = '1000'] = process.argv.slice(2)
const timeoutMs = Number(timeoutArg), pollMs = Number(pollArg)
if (!inputArg || !outputArg || !Number.isSafeInteger(timeoutMs) || !Number.isSafeInteger(pollMs) ||
    timeoutMs < 100 || pollMs < 10 || pollMs >= timeoutMs / 2 ||
    resolve(inputArg) === resolve(outputArg) || !/^capture-health-[a-f0-9]{32}\.jsonl$/.test(inputArg.split(/[\\/]/).at(-1))) {
    console.error('Usage: node scripts/watch-capture-health.mjs capture-health-<id>.jsonl NEW-ledger.jsonl [timeout-ms=30000] [poll-ms=1000]')
    process.exit(2)
}
const generationFromPath = inputArg.match(/capture-health-([a-f0-9]{32})\.jsonl$/)[1]
const monitorId = randomUUID()
const clock = () => Math.round(performance.now())
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms))
let file, ledger, startedAt, last, first, cursor, pending = '', discardPrefix = false, stop = false
let stoppedBy = null
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stop = true; stoppedBy = signal })
const record = async (event, fields = {}) => {
    await ledger.writeFile(JSON.stringify({ monitorId, generation: generationFromPath, event, atMs: clock(), utc: new Date().toISOString(), ...fields })+'\n','utf8')
    await ledger.sync()
}
const terminal = async (kind, reason, code) => {
    const confirmedExposureMs = first && last ? last.atMs-first.atMs : 0
    await record(kind,{reason,firstConfirmed:first??null,lastConfirmed:last??null,confirmedExposureMs})
    console.log(JSON.stringify({kind,reason,monitorId,generation:generationFromPath,confirmedExposureMs,lastConfirmed:last??null}))
    process.exitCode=code
}
try {
    const pathStat=await lstat(inputArg)
    if(!pathStat.isFile()||pathStat.isSymbolicLink()) throw Error('expected a plain heartbeat file')
    file=await open(inputArg,'r')
    const initial=await file.stat()
    if(!initial.isFile()||initial.dev!==pathStat.dev||initial.ino!==pathStat.ino) throw Error('heartbeat file changed during open')
    ledger=await open(outputArg,'ax',0o600)
    cursor=initial.size
    // Discard all historical bytes and any fragment being appended when the
    // observer was started: no historical exposure is invented.
    if(cursor){
        const byte=Buffer.alloc(1)
        await file.read(byte,0,1,cursor-1)
        discardPrefix=byte[0]!==10
    }
    startedAt=clock()
    await record('watch-start',{historicalHeartbeatBytesIgnored:cursor,timeoutMs,pollMs})
    while(!stop){
        const now=clock()
        if(now-(last?.atMs??startedAt)>=timeoutMs){
            await terminal('gap','heartbeat-timeout',3);break
        }
        const st=await lstat(inputArg)
        if(!st.isFile()||st.dev!==initial.dev||st.ino!==initial.ino||st.size<cursor){
            await terminal('gap','heartbeat-file-changed',3);break
        }
        let failed=false
        if(st.size>cursor){
            const count=Math.min(16384,st.size-cursor), bytes=Buffer.alloc(count)
            const {bytesRead}=await file.read(bytes,0,count,cursor)
            cursor+=bytesRead
            const lines=(pending+bytes.subarray(0,bytesRead).toString('utf8')).split('\n')
            pending=lines.pop()??''
            // Sidecar uses ASCII JSON only. Invalid or huge input cannot
            // silently extend the confirmed heartbeat interval.
            if(pending.length>1024){await terminal('gap','invalid-heartbeat',3);break}
            if(discardPrefix&&lines.length){lines.shift();discardPrefix=false}
            for(const line of lines){
                if(stop)break
                let entry
                try{entry=JSON.parse(line)}catch{}
                const atMs=clock()
                if(atMs-(last?.atMs??startedAt)>=timeoutMs){
                    await terminal('gap','heartbeat-timeout',3);failed=true;break
                }
                if(!entry||line.length>1024||entry.version!==1||entry.generation!==generationFromPath||
                    !['heartbeat','closed','failed'].includes(entry.state)||
                    !Number.isSafeInteger(entry.sequence)||entry.sequence<1||
                    !Number.isSafeInteger(entry.offset)||entry.offset<0||
                    (last&&(entry.sequence!==last.sequence+1||entry.offset<last.rawOffset))){
                    await terminal('gap','invalid-heartbeat',3);failed=true;break
                }
                if(entry.state==='failed'){
                    await terminal('gap','collector-failed',3);failed=true;break
                }
                // A terminal-only checkpoint must not imply healthy exposure.
                // Even if no RX arrives, equal offsets are entirely valid.
                const confirmed={atMs,sequence:entry.sequence,rawOffset:entry.offset}
                if(entry.state==='heartbeat'||first){first??=confirmed;last=confirmed}
                await record(entry.state==='closed'?'collector-closed':'checkpoint',{checkpoint:confirmed})
                if(entry.state==='closed'){
                    await terminal('closed','collector-closed',0);failed=true;break
                }
            }
        }
        if(failed)break
        await delay(pollMs)
    }
    if(stoppedBy)await terminal('watch-stopped',stoppedBy,0)
}catch(e){
    if(ledger){try{await terminal('gap','observer-io-failure',3)}catch{process.exitCode=4}}
    else {console.error('Watch could not start: '+String(e));process.exitCode=4}
}finally{
    await file?.close().catch(()=>{})
    await ledger?.close().catch(()=>{})
}
