/** Experimental, UI-unwired single-file YMODEM CRC sender. Not a product entrypoint.
 * Requires an already confirmed serial lease; write() must own serialized native
 * write + drain; any incomplete active session must be closed/quarantined.
 */
import { ACK, CAN, CRC_REQUEST, EOT, NAK, makeFrame } from '../../tabby-serial/src/xmodemSender'
const G = 0x47, STOP = -1, INCOMPLETE = -2
export type YModemUploadResult = { status: 'success' | 'failed' | 'cancelled' | 'remote-cancelled', acknowledged: number, requiresClose: boolean, error?: string }
export type YModemUploadOptions = {
    write: (data: Uint8Array) => Promise<void>
    beforeFirstFrame?: () => Promise<void>
    responseTimeoutMs?: number
    transportTimeoutMs?: number
    handshakeTimeoutMs?: number
    maxRetries?: number
    quietMs?: number
}
type Stage = 'init' | 'metadata' | 'data' | 'eot' | 'end'
type Waiter = { stage: Stage, ack: boolean, resolve: (value: number) => void }
const MAX_BYTES = 64 * 1024 * 1024
export function ymodemMetadata (name: string, size: number): Uint8Array {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name) || name.includes('..') || name.endsWith('.') || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw Error('Unsafe or unsupported file name; use a short ASCII basename')
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) throw Error('Unsupported file size (1 byte to 64 MiB)')
    const payload = new TextEncoder().encode(`${name}\0${size} 0 0 0`)
    const block = new Uint8Array(128)
    if (payload.length >= block.length) throw Error('YMODEM metadata too long')
    block.set(payload)
    return block
}
export class YModemUpload {
    private state: 'idle' | 'active' | 'complete' | 'quarantined' = 'idle'
    private waiter?: Waiter
    private stop?: 'cancelled' | 'remote-cancelled' | 'disconnected'
    private sawHandshake = false
    private can = 0
    private sentData = 0
    private started = false
    private readonly opts: YModemUploadOptions
    constructor (opts: YModemUploadOptions) { this.opts=opts }
    get ownsReceive () { return this.state === 'active' || this.state === 'quarantined' }
    receive (bytes: Uint8Array): number {
        if (!this.ownsReceive) return 0
        if (this.state === 'quarantined') return bytes.length
        for (let i=0; i<bytes.length; i++) {
            const b=bytes[i]
            if (b===CAN) {
                if (++this.can>=2) { this.stopNow('remote-cancelled'); return bytes.length }
                continue
            }
            this.can=0
            const w=this.waiter
            if (!w) continue
            if (w.stage==='init') {
                if (b===CRC_REQUEST || b===NAK || b===G) { if (b===CRC_REQUEST) this.sawHandshake=true; w.resolve(b) }
                continue
            }
            if (w.stage==='metadata' || w.stage==='eot') {
                // ACK followed by C can be fragmented or coalesced in a single RX callback.
                if (b===ACK) w.ack=true
                else if (b===CRC_REQUEST && w.ack) w.resolve(ACK)
                else if (b===NAK && !w.ack) w.resolve(NAK)
            } else if (b===ACK || b===NAK) {
                w.resolve(b)
                if (w.stage==='end' && b===ACK) { this.state='complete'; return i+1 }
            }
        }
        return bytes.length
    }
    cancel () { this.stopNow('cancelled') }
    disconnected () { this.stopNow('disconnected') }
    private stopNow (why: NonNullable<YModemUpload['stop']>) {
        if (this.state==='complete') return
        this.stop=why; this.state='quarantined'; this.waiter?.resolve(STOP)
    }
    private check () { if (this.stop) throw Error(this.stop) }
    private establish (stage: Stage) {
        let timer: ReturnType<typeof setTimeout> | undefined
        let w: Waiter
        const answer=new Promise<number>(resolve=>{
            w={stage,ack:false,resolve:value=>{if(timer!==undefined)clearTimeout(timer);if(this.waiter===w)this.waiter=undefined;resolve(value)}}
            this.waiter=w
        })
        return { answer, begin:(milliseconds:number)=>{ if(this.waiter===w)timer=setTimeout(()=>w.resolve(w.ack?INCOMPLETE:0),milliseconds) }, dispose:()=>w.resolve(STOP) }
    }
    private async transport (action: ()=>Promise<void>) {
        this.check(); let timer:ReturnType<typeof setTimeout>|undefined
        try {
            await Promise.race([Promise.resolve().then(()=>{this.check();return action()}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('native drain timed out')),this.opts.transportTimeoutMs??15000)})])
        } finally { if(timer!==undefined)clearTimeout(timer) }
        this.check()
    }
    private async exchange (stage: Exclude<Stage,'init'>, packet: Uint8Array) {
        for(let attempt=0;attempt<=Math.min(this.opts.maxRetries??3,10);attempt++) {
            this.check();const waiter=this.establish(stage)
            try {
                await this.transport(()=>this.opts.write(packet))
                waiter.begin(this.opts.responseTimeoutMs??10000)
                const answer=await waiter.answer;this.check()
                if(answer===ACK){
                    // ACKs have no sequence number. Absorb a trailing duplicate
                    // before arming a new data block after a retransmission.
                    if(attempt>0 && stage==='data'){await new Promise(resolve=>setTimeout(resolve,this.opts.quietMs??50));this.check()}
                    return
                }
                // An ACK without the following C is ambiguous; don't send
                // another header or EOT; final-block timeout may mean shell resumed.
                if(answer===INCOMPLETE || (answer===0 && stage!=='data'))throw Error(`${stage} acknowledgement incomplete`)
                if(answer!==NAK && answer!==0)throw Error(`${stage} stopped`)
            } finally { waiter.dispose() }
        }
        throw Error(`${stage} retries exhausted`)
    }
    async send (name: string, contents: Uint8Array): Promise<YModemUploadResult> {
        if(this.started)throw Error('YMODEM sender is single-use')
        this.started=true
        // Validate and snapshot both metadata and contents before waiting.
        const metadata=ymodemMetadata(name,contents.length);contents=Uint8Array.from(contents)
        this.state='active'
        try {
            this.check();const init=this.establish('init');init.begin(this.opts.handshakeTimeoutMs??60000)
            let hello:number
            try { hello=await init.answer;this.check() } finally { init.dispose() }
            if(hello!==CRC_REQUEST)throw Error('YMODEM requires an explicit CRC handshake (not checksum or G streaming)')
            if(this.opts.beforeFirstFrame)await this.transport(this.opts.beforeFirstFrame)
            await this.exchange('metadata',makeFrame(0,metadata,'crc',128))
            for(let offset=0,sequence=1;offset<contents.length;sequence++) {
                const block=contents.length-offset>=1024?1024:128
                await this.exchange('data',makeFrame(sequence,contents.subarray(offset,offset+block),'crc',block))
                offset+=block;this.sentData=Math.min(contents.length,offset)
            }
            await this.exchange('eot',Uint8Array.of(EOT))
            await this.exchange('end',makeFrame(0,new Uint8Array(128),'crc',128))
            return {status:'success',acknowledged:this.sentData,requiresClose:false}
        } catch(error) {
            // No unsolicited abort bytes. A started/uncertain transfer cannot safely
            // return to shell input; the caller must close the owned serial lease.
            const requiresClose=this.sawHandshake||this.stop==='disconnected'
            this.state=requiresClose?'quarantined':'complete'
            return {status:this.stop==='cancelled'?'cancelled':this.stop==='remote-cancelled'?'remote-cancelled':'failed',acknowledged:this.sentData,requiresClose,error:String(error)}
        }
    }
}
