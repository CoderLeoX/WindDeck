import { mkdir, open } from 'node:fs/promises'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { StringDecoder } from 'node:string_decoder'

export type DailyLogState = 'idle' | 'recording' | 'closing' | 'closed' | 'failed'
export interface DailyLogStatus {
    state: DailyLogState
    rawPath: string|null
    textPath: string|null
    acceptedBytes: number
    pendingBytes: number
    rawPendingBytes: number
    writtenRawBytes: number
    uncertainRawBytes: number
    rejectedBytes: number
    error: string|null
    /** Optional opt-in diagnostic status; never contains RX content. */
    healthPath?: string
    healthError?: string
}
export interface DailyLogOptions {
    directory: string
    profile: string
    port: string
    filenamePattern?: string
    timestampText?: boolean
    timestampFormat?: string
    maxPendingBytes?: number
    /** Maximum captured raw bytes per segment; zero or omitted disables size rotation. */
    maxSegmentBytes?: number
    /** Optional independent cap for readable UTF-8 text files. */
    maxTextSegmentBytes?: number
    captureHealth?: boolean
    /** Explicit recording start verifies the output file, even before RX. */
    openInitialSegment?: boolean
}
interface LogFile {
    write(data: Buffer, offset: number, length: number, position: null): Promise<{bytesWritten:number}>
    sync(): Promise<void>
    close(): Promise<void>
}
export interface LogStorage {
    mkdir(directory:string):Promise<void>
    openExclusive(path:string):Promise<LogFile>
}
export interface DailyLogDependencies {
    now?:()=>Date
    storage?:LogStorage
    sessionId?:string
    /** Test-only clock cadence override; defaults to ten seconds. */
    healthIntervalMs?:number
}
const nativeStorage: LogStorage = {
    mkdir: async path => { await mkdir(path, {recursive:true}) },
    openExclusive: async path => open(path, 'ax', 0o600),
}
const pad=(n:number,w=2)=>String(n).padStart(w,'0')
export function localLogDate(d:Date):string {
    return pad(d.getFullYear(),4)+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())
}
export const defaultTimestampFormat = '[%Y-%m-%d %H:%M:%S.%e %z] %v'
/** Shared, explicit UI choices. They select only the existing format fields;
 * the writer, saved defaults, raw capture and split policy remain unchanged. */
export const logFilenamePresets=[
    {label:'Session + date',pattern:'%n_%Y-%m-%d'},
    {label:'Session + date/time',pattern:'%n_%Y-%m-%d_%H-%M-%S'},
    {label:'Endpoint + date/time',pattern:'{port}_%Y-%m-%d_%H-%M-%S'},
    {label:'Standard',pattern:'{profile}-{port}-{date}-{session}'},
    {label:'Session + short year',pattern:'%n_%C-%m-%d'},
] as const
export const logTimestampPresets=[
    {label:'Date + time (ms)',pattern:'[%Y-%m-%d %H:%M:%S.%e] %v'},
    {label:'Time only (ms)',pattern:'[%H:%M:%S.%e] %v'},
    {label:'12-hour clock',pattern:'[%I:%M:%S.%e %p] %v'},
    {label:'Plain text',pattern:'%v'},
    {label:'With time zone (default)',pattern:defaultTimestampFormat},
] as const

const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
const months=['January','February','March','April','May','June','July','August','September','October','November','December']
const sanitize=(s:string)=>s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,48)||'session'
function formatValues(d:Date,profile:string,filename:boolean):Record<string,string> {
    const offset=d.getTimezoneOffset()
    return {Y:pad(d.getFullYear(),4),C:pad(d.getFullYear()%100),m:pad(d.getMonth()+1),d:pad(d.getDate()),H:pad(d.getHours()),I:pad(d.getHours()%12||12),p:d.getHours()<12?'AM':'PM',M:pad(d.getMinutes()),S:pad(d.getSeconds()),e:pad(d.getMilliseconds(),3),
        a:weekdays[d.getDay()].slice(0,3),A:weekdays[d.getDay()],b:months[d.getMonth()].slice(0,3),B:months[d.getMonth()],
        z:(offset>0?'-':'+')+pad(Math.floor(Math.abs(offset)/60))+(filename?'':':')+pad(Math.abs(offset)%60),n:sanitize(profile),'%':'%',v:''}
}
function checkedTimestampPrefix(pattern:string,at:Date,profile:string):string {
    if(pattern.length>160||/[\x00-\x1f\x7f]/.test(pattern)||!pattern.endsWith('%v'))throw Error('Timestamp format must end with a single %v (log text).')
    const values=formatValues(at,profile,false)
    const result=pattern.slice(0,-2).replace(/%([\s\S]|$)/g,(_,token)=>{
        if(!Object.prototype.hasOwnProperty.call(values,token))throw Error('Unknown timestamp format token: %'+token)
        if(token==='v')throw Error('Timestamp format must end with a single %v (log text).')
        return values[token]
    })
    return result
}
function logFilename(pattern:string,at:Date,profile:string,port:string,id:string,segment:number):string {
    const tokens=new Set<string>()
    const values=formatValues(at,profile,true)
    const legacy:Record<string,string>={date:localLogDate(at),session:id,profile:sanitize(profile),port:sanitize(port)}
    const hasDate=pattern.includes('{date}')
    if(!pattern||/[<>:"/\\|?*\x00-\x1f]/.test(pattern)||/[{}]/.test(pattern.replace(/\{(?:date|session|profile|port)\}/g,'')))throw Error('Invalid log filename pattern; use a filename, not a path.')
    // Expand in one pass: profile names containing percent/braces are data.
    const tokenPattern=hasDate?/\{(date|session|profile|port)\}/g:/\{(date|session|profile|port)\}|%([\s\S]|$)/g
    let stem=pattern.replace(tokenPattern,(_,key,token)=>{
        if(key)return legacy[key]
        if(token==='v'||!Object.prototype.hasOwnProperty.call(values,token))throw Error('Unknown filename format token: %'+token)
        tokens.add(token)
        return values[token]
    })
    if(!hasDate&&(!(tokens.has('Y')||tokens.has('C'))||!(tokens.has('m')||tokens.has('b')||tokens.has('B'))||!tokens.has('d')))throw Error('Invalid log file name pattern. Include {date} or year (%Y/%C), month (%m/%b/%B) and day (%d) with safe separators.')
    if(!pattern.includes('{session}'))stem+='-'+id
    stem+='-'+pad(segment,4)
    if(/^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])(\.|$)/i.test(stem)||stem.length>200)throw Error('Unsafe log file name')
    return stem
}
const previewDate=new Date(2026,11,30,12,34,56,789)
export function logFilenamePreview(pattern:string,profile='Session',endpoint='COM3'):string {
    try{return logFilename(pattern,previewDate,profile,endpoint,'0123456789abcdef',1)+'.raw'}catch(e){return 'Invalid: '+(e instanceof Error?e.message:String(e))}
}
export function logTimestampPreview(pattern:string,profile='Session'):string {
    try{return checkedTimestampPrefix(pattern,previewDate,profile)+'Sample RX'}catch(e){return 'Invalid: '+(e instanceof Error?e.message:String(e))}
}
export function idleLogStatus(): DailyLogStatus {
    return {state:'idle',rawPath:null,textPath:null,acceptedBytes:0,pendingBytes:0,rawPendingBytes:0,writtenRawBytes:0,uncertainRawBytes:0,rejectedBytes:0,error:null}
}
type DataItem={type:'data',data:Buffer,at:Date,text:boolean,breakTextBefore:boolean,cost:number}
type Barrier={type:'barrier'|'close',seq:number,promise:Promise<DailyLogStatus>,resolve:(result:DailyLogStatus)=>void}
type Item=DataItem|Barrier|{type:'open',at:Date}
export class DailySessionLog {
    private status=idleLogStatus()
    private storage:LogStorage
    private now:()=>Date
    private id:string
    private limit:number
    private pattern:string
    private timestampFormat:string
    private lastReceivedAt?:Date
    private raw?:LogFile
    private text?:LogFile
    private day=''
    private segment=0
    private segmentRawBytes=0
    private segmentLimit:number
    private textLimit:number
    private textSegmentBytes=0
    private textPart=0
    private decoder=new StringDecoder('utf8')
    private textBoundary=false
    private freshLine=true
    private queue:Item[]=[]
    private draining=false
    private fatalIO=false
    private acceptedSeq=0
    private activeBarrier?:Barrier
    private pendingBarrier?:Barrier
    private closeBarrier?:Barrier
    private health?:CaptureHealthSidecar
    private progressTimer?:ReturnType<typeof setTimeout>
    private lastPublishedAt=0
    constructor(private options:DailyLogOptions,private onStatus?:(status:DailyLogStatus)=>void,deps:DailyLogDependencies={}) {
        this.storage=deps.storage??nativeStorage
        this.now=deps.now??(()=>new Date())
        this.id=deps.sessionId??randomBytes(8).toString('hex')
        this.limit=options.maxPendingBytes??16*1024*1024
        this.pattern=options.filenamePattern??'{profile}-{port}-{date}-{session}'
        const size=options.maxSegmentBytes??0
        if(!Number.isSafeInteger(size)||size<0||size>4096*1024*1024)throw Error('Invalid log size limit')
        this.segmentLimit=size||Infinity
        const textSize=options.maxTextSegmentBytes??0
        if(!Number.isSafeInteger(textSize)||textSize<0||textSize>4096*1024*1024||(textSize>0&&textSize<4))throw Error('Invalid text log size limit')
        this.textLimit=textSize||Infinity
        if(!Number.isSafeInteger(this.limit)||this.limit<=0)throw Error('Invalid log memory limit')
        this.timestampFormat=options.timestampFormat??defaultTimestampFormat
        logFilename(this.pattern,this.now(),options.profile,options.port,this.id,1)
        if(options.timestampText)checkedTimestampPrefix(this.timestampFormat,this.now(),options.profile)
        this.status.state='recording'
        this.publish()
        if(options.openInitialSegment===true){
            this.queue.push({type:'open',at:new Date(this.now().getTime())});this.schedule()
        }
        if(options.captureHealth===true){
            this.health=new CaptureHealthSidecar(options.directory,()=>this.flush(),(path,error)=>{
                this.status.healthPath=path
                this.status.healthError=error
                this.publish()
            },deps.healthIntervalMs??10000)
            this.health.start()
        }
    }
    snapshot():DailyLogStatus {return {...this.status}}
    private publish():void {
        this.lastPublishedAt=Date.now()
        if(this.progressTimer){clearTimeout(this.progressTimer);this.progressTimer=undefined}
        try{this.onStatus?.(this.snapshot())}catch{/* observer cannot break disk writer */}
    }
    // Coalesce ordinary write progress for Angular; do not notify on every RX
    // chunk. The final trailing notification also covers a now-idle stream.
    private publishProgress():void {
        if(!this.onStatus||this.progressTimer||this.status.state!=='recording')return
        const delay=Math.min(250,Math.max(0,250-(Date.now()-this.lastPublishedAt)))
        if(!delay){this.publish();return}
        this.progressTimer=setTimeout(()=>{this.progressTimer=undefined;this.publish()},delay)
        this.progressTimer.unref?.()
    }
    /** An excluded protocol interval breaks ordinary text continuity. Record
     * the boundary on the next queued byte chunk rather than growing a queue
     * for arbitrarily many excluded chunks. */
    breakTextDecoder():void {
        if(this.status.state==='recording'&&this.options.timestampText)this.textBoundary=true
    }
    append(data:Buffer,includeText=true,receivedAt?:Date):boolean {
        if (!data.length)return true
        if (this.status.state!=='recording') {this.status.rejectedBytes+=data.length;return false}
        // Bound both retained RX and worst-case timestamp expansion. Conservative
        // per-byte overhead allows text with one newline per byte.
        const at=new Date((receivedAt??this.now()).getTime())
        const expansion=includeText&&this.options.timestampText?Math.max(48,Buffer.byteLength(checkedTimestampPrefix(this.timestampFormat,at,this.options.profile),'utf8')+4):1
        const cost=data.length*expansion+128
        if (!Number.isSafeInteger(cost)||this.status.pendingBytes+cost>this.limit) {
            this.status.rejectedBytes+=data.length
            this.fail(Error('Serial log memory limit reached; recording stopped.'))
            this.schedule();return false
        }
        this.queue.push({type:'data',data:Buffer.from(data),at,text:includeText,breakTextBefore:this.textBoundary,cost})
        this.textBoundary=false
        this.status.acceptedBytes+=data.length
        this.status.pendingBytes+=cost
        this.status.rawPendingBytes+=data.length
        this.acceptedSeq++
        this.schedule()
        return true
    }
    private fail(error:unknown):void {
        this.status.state='failed';this.status.error??=error instanceof Error?error.message:String(error);this.publish()
    }
    private barrier(type:'barrier'|'close'):Barrier {
        let resolve!:(s:DailyLogStatus)=>void
        const promise=new Promise<DailyLogStatus>(r=>{resolve=r})
        return {type,seq:this.acceptedSeq,promise,resolve}
    }
    flush():Promise<DailyLogStatus> {
        if(this.closeBarrier)return this.closeBarrier.promise
        if(this.status.state==='closed')return Promise.resolve(this.snapshot())
        // One active barrier and at most one newer queued barrier. Advancing the
        // queued barrier behind later data preserves each caller's lower bound.
        if(this.activeBarrier?.seq===this.acceptedSeq)return this.activeBarrier.promise
        if(this.pendingBarrier) {
            const b=this.pendingBarrier
            if(b.seq!==this.acceptedSeq) {
                const idx=this.queue.indexOf(b)
                if(idx>=0){this.queue.splice(idx,1);b.seq=this.acceptedSeq;this.queue.push(b)}
            }
            return b.promise
        }
        const b=this.pendingBarrier=this.barrier('barrier')
        this.queue.push(b);this.schedule();return b.promise
    }
    close():Promise<DailyLogStatus> {
        if(this.closeBarrier)return this.closeBarrier.promise
        if(this.status.state==='closed')return Promise.resolve(this.snapshot())
        if(this.status.state!=='failed'){this.status.state='closing';this.publish()}
        const b=this.closeBarrier=this.barrier('close')
        this.queue.push(b);this.schedule();this.health?.closing();return b.promise
    }
    private schedule():void {
        if(this.draining)return
        this.draining=true
        void this.drain()
    }
    private async writeAll(file:LogFile,data:Buffer,raw=false):Promise<void> {
        for(let offset=0;offset<data.length;){
            const result=await file.write(data,offset,data.length-offset,null)
            if(!Number.isInteger(result.bytesWritten)||result.bytesWritten<=0||result.bytesWritten>data.length-offset)throw Error('Invalid/zero-progress log write')
            offset+=result.bytesWritten
            if(raw){this.status.writtenRawBytes+=result.bytesWritten;this.status.rawPendingBytes-=result.bytesWritten}
        }
    }
    private async writeText(text:string,at:Date):Promise<void> {
        if(!this.text||!text)return
        // Keep a single rendered chunk, bounded by admission estimate.
        let out=''
        const prefix=checkedTimestampPrefix(this.timestampFormat,at,this.options.profile)
        for(const piece of text.split(/(?<=\n)/)) {
            if(!piece.length)continue
            if(this.freshLine)out+=prefix
            out+=piece
            this.freshLine=piece.endsWith('\n')
        }
        const bytes=Buffer.from(out)
        for(let offset=0;offset<bytes.length;){
            // Split the rendered text independently, at Unicode scalar boundaries.
            // Preserve line state/decoder and do not split or rewrite raw RX.
            let end=Math.min(bytes.length,offset+this.textLimit-this.textSegmentBytes)
            while(end>offset&&end<bytes.length&&(bytes[end]&0xc0)===0x80)end--
            if(end===offset){
                await this.rotateTextFile()
                continue
            }
            await this.writeAll(this.text!,bytes.subarray(offset,end))
            this.textSegmentBytes+=end-offset
            offset=end
        }
    }
    private async rotateTextFile():Promise<void> {
        const file=this.text!
        // The raw file stays open. No text path is published until exclusive
        // open succeeds, and any sync/close error follows the existing failure path.
        this.text=undefined
        try{await file.sync()}finally{await file.close()}
        const path=this.status.rawPath!.slice(0,-4)+'-text-'+pad(++this.textPart,4)+'.log'
        this.text=await this.storage.openExclusive(path)
        this.status.textPath=path
        this.textSegmentBytes=0
        this.publish()
    }
    private async finishFiles(rotate = false):Promise<void> {
        let failure:unknown
        const raw=this.raw
        // An ordinary RX stream can split a single UTF-8 scalar across RAW
        // size/date boundaries. Keep its decoder state for the next file;
        // the completed scalar belongs to the segment receiving its final byte.
        // Pause/protocol gaps and final Stop still terminate decoder continuity.
        if(this.text&&!rotate){try{await this.writeText(this.decoder.end(),this.lastReceivedAt??this.now())}catch(e){failure=e}}
        const text=this.text
        this.raw=undefined;this.text=undefined
        for(const file of [raw,text])if(file){
            try{await file.sync()}catch(e){failure??=e}
            try{await file.close()}catch(e){failure??=e}
        }
        if(!rotate)this.decoder=new StringDecoder('utf8')
        this.freshLine=true
        if(failure)throw failure
    }
    private async ensureSegment(at:Date):Promise<void> {
        const day=localLogDate(at)
        if(this.raw&&this.day===day&&this.segmentRawBytes<this.segmentLimit)return
        await this.finishFiles(true)
        await this.storage.mkdir(this.options.directory)
        this.day=day
        this.segmentRawBytes=0
        const stem=logFilename(this.pattern,at,this.options.profile,this.options.port,this.id,++this.segment)
        const rawPath=join(this.options.directory,stem+'.raw')
        this.raw=await this.storage.openExclusive(rawPath)
        this.status.rawPath=rawPath
        this.status.textPath=null
        if(this.options.timestampText){
            const textPath=join(this.options.directory,stem+'.log')
            this.text=await this.storage.openExclusive(textPath);this.status.textPath=textPath
            this.textSegmentBytes=0;this.textPart=1
        }
        this.publish()
    }
    private async drain():Promise<void> {
        try{
            while(this.queue.length){
                const item=this.queue.shift()!
                if(item.type==='open'){
                    if(!this.fatalIO&&this.status.state!=='failed'){
                        try{await this.ensureSegment(item.at)}catch(e){this.fatalIO=true;this.fail(e)}
                    }
                    continue
                }
                if(item.type==='data'){
                    if(this.fatalIO){
                        this.status.rawPendingBytes-=item.data.length;this.status.uncertainRawBytes+=item.data.length
                        this.status.pendingBytes-=item.cost;continue
                    }
                    const before=this.status.writtenRawBytes
                    try{
                        for(let offset=0;offset<item.data.length;){
                            await this.ensureSegment(item.at)
                            const chunk=item.data.subarray(offset,offset+Math.min(item.data.length-offset,this.segmentLimit-this.segmentRawBytes))
                            await this.writeAll(this.raw!,chunk,true)
                            this.segmentRawBytes+=chunk.length
                            this.lastReceivedAt=item.at
                            if(this.text){
                                if((offset===0&&item.breakTextBefore)||!item.text){
                                    // Never join an incomplete ordinary UTF-8 prefix
                                    // to bytes across a hidden XMODEM protocol gap.
                                    await this.writeText(this.decoder.end(),item.at)
                                    this.decoder=new StringDecoder('utf8')
                                }
                                if(item.text)await this.writeText(this.decoder.write(chunk),item.at)
                            }
                            offset+=chunk.length
                        }
                    }catch(e){
                        const left=item.data.length-(this.status.writtenRawBytes-before)
                        this.status.rawPendingBytes-=left;this.status.uncertainRawBytes+=left
                        this.fatalIO=true;this.fail(e)
                    }finally{this.status.pendingBytes-=item.cost;this.publishProgress()}
                    continue
                }
                this.activeBarrier=item
                if(this.pendingBarrier===item)this.pendingBarrier=undefined
                try{
                    if(item.type==='close'||this.fatalIO)await this.finishFiles()
                    else{await this.raw?.sync();await this.text?.sync()}
                }catch(e){this.fatalIO=true;this.fail(e)}
                if(item.type==='close'&&this.status.state!=='failed')this.status.state='closed'
                this.publish();item.resolve(this.snapshot());this.activeBarrier=undefined
            }
            if(this.status.state==='failed')try{await this.finishFiles()}catch(e){this.fail(e)}
        }finally{this.draining=false;if(this.queue.length)this.schedule()}
    }
}

/** Opt-in heartbeat sidecar, deliberately separate from the raw log. It
 * reports only offsets confirmed by the existing flush barrier. A monitor
 * outside the app must check cadence; the heartbeat cannot detect its own
 * process being stopped. Errors here never terminate the raw recording. */
class CaptureHealthSidecar {
    private file?:Awaited<ReturnType<typeof open>>
    private timer?:ReturnType<typeof setTimeout>
    private running=false
    private terminating=false
    private done=false
    private sequence=0
    private offset=0
    private generation=randomBytes(16).toString('hex')
    private path:string
    constructor(private directory:string,private checkpoint:()=>Promise<DailyLogStatus>,
        private notify:(path?:string,error?:string)=>void,private intervalMs:number){
        this.path=join(directory,'capture-health-'+this.generation+'.jsonl')
    }
    start():void{ void this.tick() }
    closing():void{
        this.terminating=true
        if(this.timer){clearTimeout(this.timer);this.timer=undefined}
        void this.tick()
    }
    private async tick():Promise<void>{
        if(this.running||this.done)return
        this.running=true
        try{
            if(!this.file){
                await mkdir(this.directory,{recursive:true})
                this.file=await open(this.path,'ax',0o600)
                this.notify(this.path)
            }
            const status=await this.checkpoint()
            // Failed flush cannot establish a new durable checkpoint. A
            // closed event is only emitted after the existing close barrier.
            if(status.state!=='failed')this.offset=status.writtenRawBytes
            const state=status.state==='closed'?'closed':status.state==='failed'?'failed':'heartbeat'
            await this.file.writeFile(JSON.stringify({version:1,generation:this.generation,
                sequence:++this.sequence,state,offset:this.offset})+'\n','utf8')
            await this.file.sync()
            if(state!=='heartbeat')this.done=true
        }catch{
            this.done=true
            this.notify(this.file?this.path:undefined,'Capture-health sidecar unavailable')
        }finally{
            this.running=false
            if(this.done){
                try{await this.file?.close()}catch{/* raw log already independent */}
                this.file=undefined
            }else if(this.terminating){
                // Await the close barrier if a pre-close heartbeat was in flight.
                void this.tick()
            }else{
                this.timer=setTimeout(()=>{this.timer=undefined;void this.tick()},this.intervalMs)
                this.timer.unref?.()
            }
        }
    }
}
