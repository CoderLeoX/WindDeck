import { isAbsolute, dirname } from 'node:path'
import { DailySessionLog, idleLogStatus, defaultTimestampFormat, type DailyLogOptions, type DailyLogStatus } from './dailySessionLog'
export interface SerialRecordingSettings {
    autoStart:boolean
    directory:string
    filenamePattern:string
    timestampText:boolean
    timestampFormat?:string
    recordProtocolRx:boolean
    maxFileSizeMiB?:number
    maxTextFileSizeMiB?:number
    captureHealth?:boolean
}
export type SerialRecordingStatus=DailyLogStatus
export function normalizeSerialRecordingSettings(value?:unknown):SerialRecordingSettings {
    // Imported profiles are runtime data, not guaranteed by the TypeScript type.
    // Only an actual boolean true opts into recording or timestamped text.
    const config = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
    return {
        autoStart: config.autoStart === true,
        directory: typeof config.directory === 'string' ? config.directory : '',
        filenamePattern: typeof config.filenamePattern === 'string' ? config.filenamePattern : '{profile}-{port}-{date}-{session}',
        maxFileSizeMiB: typeof config.maxFileSizeMiB === 'number' && Number.isInteger(config.maxFileSizeMiB) && config.maxFileSizeMiB >= 0 && config.maxFileSizeMiB <= 4096 ? config.maxFileSizeMiB : 0,
        maxTextFileSizeMiB:typeof config.maxTextFileSizeMiB === 'number' && Number.isInteger(config.maxTextFileSizeMiB) && config.maxTextFileSizeMiB >= 0 && config.maxTextFileSizeMiB <= 4096 ? config.maxTextFileSizeMiB : 0,
        timestampText: config.timestampText === true,
        timestampFormat:typeof config.timestampFormat === "string" ? config.timestampFormat : defaultTimestampFormat,
        captureHealth:config.captureHealth === true,
        // Preserve the documented default for omitted settings, but do not
        // interpret malformed values as consent to retain protocol RX.
        recordProtocolRx: config.recordProtocolRx === undefined || config.recordProtocolRx === true,
    }
}
type Factory=(options:DailyLogOptions,notify:(status:DailyLogStatus)=>void)=>DailySessionLog
export class SerialRecordingController {
    private writer?:DailySessionLog
    private writerGeneration: object = {}
    private closing?:Promise<DailyLogStatus>
    private currentStatus=idleLogStatus()
    private started=false
    private frozen=false
    private disposed=false
    private activePort=''
    private recordProtocolRx=true
    protocolExcludedBytes=0
    private paused=false
    pausedExcludedBytes=0
    constructor(private notify?:(state:DailyLogStatus)=>void,private factory:Factory=(opt,notify)=>new DailySessionLog(opt,notify)){}
    get status():DailyLogStatus {return this.writer?.snapshot()??{...this.currentStatus}}
    get canStart():boolean{return !this.disposed&&!this.frozen&&!this.writer&&!this.closing}
    get needsClose():boolean{return !!this.writer||!!this.closing}
    /** Pausing stops RX admission immediately without closing the writer or changing generation. */
    get isPaused():boolean{return this.paused&&this.status.state==='recording'}
    get canTogglePause():boolean{return !!this.writer&&!this.closing&&!this.frozen&&!this.disposed&&this.status.state==='recording'}
    pause():boolean{
        if(!this.canTogglePause||this.paused)return false
        this.paused=true
        // Flush already admitted bytes; new arrivals while paused are explicitly skipped.
        void this.writer!.flush()
        return true
    }
    resume():boolean{
        if(!this.canTogglePause||!this.paused)return false
        this.paused=false
        return true
    }
    /** A stopped log remains the same generation; a new admitted recording attempt gets a new token. */
    get recordingGeneration (): object { return this.writerGeneration }
    get actualDirectory():string|null {const path=this.status.rawPath;return path?dirname(path):null}
    /** The exact writer-created binary slice, independent of its readable sidecar. */
    get currentRawLogPath (): string|null {
        return this.validRawPath(this.status.rawPath)
    }
    private validRawPath (path: string|null): string|null {
        return path && isAbsolute(path) && path.endsWith('.raw') ? path : null
    }
    /** Only expose a writer-created file, not the configured directory or an
     * arbitrary profile path. Prefer the matching readable sidecar. */
    get currentLogPath (): string|null {
        const status = this.status
        const rawPath = this.validRawPath(status.rawPath), textPath = status.textPath
        if (!rawPath) {
            return null
        }
        const stem=rawPath.slice(0,-4)
        const suffix=textPath?.startsWith(stem)?textPath.slice(stem.length):''
        return textPath&&(suffix==='.log'||/^-text-\d{4,}\.log$/.test(suffix))?textPath:rawPath
    }
    freezeStart():void {this.frozen=true}
    resumeStart():void {if(!this.disposed)this.frozen=false}
    async prepareConnection(settings:Partial<SerialRecordingSettings>|null|undefined,profile:string,port:string):Promise<void>{
        if(this.writer&&this.activePort!==port)void this.stop()
        if(!this.started&&!this.frozen&&!this.disposed){
            this.started=true
            const config=normalizeSerialRecordingSettings(settings)
            if(config.autoStart)this.start(config,profile,port)
        }
    }
    start(settings:Partial<SerialRecordingSettings>|null|undefined,profile:string,port:string):boolean{
        if(!this.canStart)return false
        this.writerGeneration = {}
        this.started=true
        this.currentStatus=idleLogStatus()
        this.protocolExcludedBytes=0
        this.paused=false;this.pausedExcludedBytes=0
        try{
            const cfg=normalizeSerialRecordingSettings(settings)
            if(!isAbsolute(cfg.directory.trim())||!port?.trim())throw Error('Choose an absolute log directory and a valid session endpoint.')
            this.activePort=port;this.recordProtocolRx=cfg.recordProtocolRx
            this.writer=this.factory({directory:cfg.directory.trim(),profile,port,filenamePattern:cfg.filenamePattern,timestampText:cfg.timestampText,timestampFormat:cfg.timestampFormat,openInitialSegment:true,...(cfg.captureHealth===true?{captureHealth:true}:{}),maxSegmentBytes:(cfg.maxFileSizeMiB??0)*1024*1024,maxTextSegmentBytes:(cfg.maxTextFileSizeMiB??0)*1024*1024},s=>{this.currentStatus=s;this.notify?.(s)})
            return true
        }catch(e){this.currentStatus={...this.currentStatus,state:'failed',error:String(e)};this.notify?.(this.currentStatus);return false}
    }
    append(data:Buffer,protocolOwned=false,receivedAt?:Date):boolean{
        if(!this.writer||this.closing)return false
        if(this.paused){
            if(this.writer.snapshot().state!=='recording')return false
            if(data.length)this.writer.breakTextDecoder()
            this.pausedExcludedBytes+=data.length
            return true
        }
        if(protocolOwned&&!this.recordProtocolRx){
            if(data.length)this.writer.breakTextDecoder()
            this.protocolExcludedBytes+=data.length
            return true
        }
        return this.writer.append(data,!protocolOwned,receivedAt)
    }
    flush():Promise<DailyLogStatus>{return this.writer?.flush()??Promise.resolve(this.status)}
    stop():Promise<DailyLogStatus>{
        if(this.closing)return this.closing
        if(!this.writer)return Promise.resolve(this.status)
        const writer=this.writer
        this.paused=false
        this.closing=writer.close().then(s=>{
            this.currentStatus=s;this.writer=undefined;this.closing=undefined;return s
        })
        return this.closing
    }
    dispose():Promise<DailyLogStatus>{this.disposed=true;this.frozen=true;return this.stop()}
}
export async function waitForSerialRecordingClose(recorder:SerialRecordingController,timeoutMs=10000):Promise<{result:'closed'|'failed'|'timeout',status:DailyLogStatus}>{
    let timer:ReturnType<typeof setTimeout>|undefined
    try{return await Promise.race([
        recorder.stop().then(status=>({result:status.state==='failed'?'failed' as const:'closed' as const,status})),
        new Promise<{result:'timeout',status:DailyLogStatus}>(resolve=>{timer=setTimeout(()=>resolve({result:'timeout',status:recorder.status}),timeoutMs)}),
    ])}finally{if(timer)clearTimeout(timer)}
}

/** Close transactions are independent even when they share a serial leaf.
 * Foreign preparations cannot borrow a completed state and foreign rollbacks
 * cannot unfreeze the recording. A successful commit owns the freeze until
 * the controller is disposed; a cancelled native close is never silently undone. */
export class SerialRecordingClosePreparation {
    private owner?:object
    private task?:Promise<boolean>
    private prepared=false
    private hadWriter=false
    private forced=false
    constructor(private readonly recorder:SerialRecordingController,private readonly callbacks:{
        closeNative:()=>Promise<void>,
        confirmIncomplete:(warning:string)=>Promise<boolean>,
        cancelNotice:(status:DailyLogStatus)=>void,
        error:(error:unknown)=>void,
    }){}
    get pending():boolean{return !!this.owner}
    get forceClose():boolean{return this.forced}
    owns(owner:object):boolean{return this.owner===owner}
    isPrepared(owner:object):boolean{return this.owns(owner)&&this.prepared}
    prepare(owner:object):Promise<boolean>{
        if(this.owner&&this.owner!==owner)return Promise.resolve(false)
        if(this.task)return this.task
        this.owner=owner;this.recorder.freezeStart();this.hadWriter=this.recorder.needsClose
        if(!this.hadWriter){this.prepared=true;return this.task=Promise.resolve(true)}
        this.task=Promise.resolve().then(async()=>{
            let warning:string|undefined
            try{await this.callbacks.closeNative()}catch(e){warning='Native serial close not confirmed: '+String(e)}
            if(!warning){
                const close=await waitForSerialRecordingClose(this.recorder)
                if(close.result==='closed'){this.prepared=true;return true}
                warning=close.result==='timeout'?'Log writer is still draining; '+close.status.rawPendingBytes+' raw bytes pending.':'Log close failed: '+close.status.error
            }
            if(!await this.callbacks.confirmIncomplete(warning))return false
            this.forced=true;this.prepared=true;void this.recorder.stop();return true
        }).catch(e=>{this.callbacks.error(e);return false})
        return this.task
    }
    cancel(owner:object):boolean{
        if(!this.owns(owner))return false
        this.owner=undefined;this.task=undefined;this.prepared=false;this.forced=false
        this.recorder.resumeStart()
        if(this.hadWriter)this.callbacks.cancelNotice(this.recorder.status)
        this.hadWriter=false
        return true
    }
}
