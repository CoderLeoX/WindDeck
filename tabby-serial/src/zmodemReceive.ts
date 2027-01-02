/** Explicit one-file CRC-checked ZMODEM receive; no filesystem access,
 * auto-detection, command execution, existing-file resume or remote paths. */
import { crc16 } from './xmodemSender'
import { zmodemCRC32, zmodemHexHeader, zmodemMetadata } from './zmodemUpload'
import type { YModemReceiveOptions, YModemReceiveResult } from './ymodemReceive'

export type ZModemReceiveOptions = YModemReceiveOptions
export type ZModemReceiveResult = YModemReceiveResult
const PAD=42, DLE=24, BIN=65, HEX=66, BIN32=67
const RQINIT=0, RINIT=1, SINIT=2, ACK=3, FILE=4, FIN=8, RPOS=9, DATA=10, EOF=11
const CRCE=104, CRCG=105, CRCQ=106, CRCW=107
const MAX_BYTES=64*1024*1024, MAX_DURATION=7200000, MAX_PACKET=8192
type Width=16|32
type Event={kind:'header', type:number, value:number}|{kind:'data', bytes:Uint8Array, end:number, valid:boolean}|{kind:'oo'}
function crcOk (bytes:Uint8Array, width:Width):boolean {
    const b=bytes.subarray(0,bytes.length-width/8), off=b.length
    return width===16 ? crc16(b)===(bytes[off]<<8|bytes[off+1]) :
        zmodemCRC32(b)===((bytes[off]|bytes[off+1]<<8|bytes[off+2]<<16|bytes[off+3]<<24)>>>0)
}
function exactLength (bytes:Uint8Array, cap:number):number {
    const p=bytes.indexOf(0), q=bytes.indexOf(0,p+1)
    if(p<1||p>96||q<=p+1||bytes.subarray(q).some(b=>b!==0)) throw new Error('Invalid ZMODEM metadata')
    const ascii=(b:Uint8Array) => {
        if(b.some(x=>x<32||x>126)) throw new Error('Non-ASCII ZMODEM metadata')
        return String.fromCharCode(...b)
    }
    const name=ascii(bytes.subarray(0,p)), fields=ascii(bytes.subarray(p+1,q))
    const m=/^([0-9]{1,10})(?: [0-9]+)* *$/.exec(fields)
    if(!m) throw new Error('Missing exact ZMODEM file size')
    const size=Number(m[1])
    zmodemMetadata(name,size) // strict safe basename and protocol maximum
    if(size>cap) throw new Error('ZMODEM receive size limit exceeded')
    return size
}
/** Streaming bounded wire parser. Data mode follows ZFILE/ZDATA/Z(S)INIT
 * immediately, including a header and payload in one native RX callback. */
class Wire {
    private mode:'scan'|'format'|'hex'|'cr'|'lf'|'binary'|'data'|'oo'='scan'
    private pad=0
    private escaped=false
    private width:Width=16
    private buf:number[]=[]
    private ending=0
    private countO=0
    private noise=0
    private cans=0
    get partial ():boolean { return this.mode!=='scan'||this.pad!==0 }
    reset ():void { this.mode='scan';this.pad=0;this.buf=[];this.ending=0;this.escaped=false;this.noise=0 }
    finish ():void { this.mode='oo';this.countO=0 }
    private header (b:Uint8Array):Event {
        if(!crcOk(b,this.width)) throw new Error('Invalid ZMODEM header CRC')
        const type=b[0], value=(b[1]|b[2]<<8|b[3]<<16|b[4]<<24)>>>0
        this.reset()
        if(type===FILE||type===DATA||type===SINIT) this.mode='data'
        return {kind:'header',type,value}
    }
    receive (byte:number):Event|undefined {
        if(byte===DLE){ if(++this.cans>=5) throw new Error('remote-cancelled') } else this.cans=0
        if(byte===0x11||byte===0x13||byte===0x91||byte===0x93) return
        if(this.mode==='oo') {
            if(byte!==79) throw new Error('Invalid ZMODEM finish confirmation')
            if(++this.countO===2) return {kind:'oo'}
            return
        }
        if(this.mode==='scan') {
            if(++this.noise>4096) throw new Error('ZMODEM header noise limit exceeded')
            if(byte===PAD){this.pad=Math.min(2,this.pad+1);return}
            if(byte===DLE&&this.pad){this.mode='format';return}
            this.pad=0;return
        }
        if(this.mode==='format') {
            if(byte===HEX){this.mode='hex';this.width=16}
            else if(byte===BIN||byte===BIN32){this.mode='binary';this.width=byte===BIN?16:32}
            else throw new Error('Unsupported ZMODEM header format')
            this.buf=[];return
        }
        if(this.mode==='hex') {
            const ch=String.fromCharCode(byte&127)
            if(!/^[0-9a-fA-F]$/.test(ch)) throw new Error('Invalid ZMODEM hex digit')
            this.buf.push(parseInt(ch,16));if(this.buf.length===14)this.mode='cr'
            return
        }
        if(this.mode==='cr'){if((byte&127)!==13)throw new Error('Invalid ZMODEM CR');this.mode='lf';return}
        if(this.mode==='lf'){
            if((byte&127)!==10)throw new Error('Invalid ZMODEM LF')
            return this.header(Uint8Array.from({length:7},(_,i)=>this.buf[2*i]*16+this.buf[2*i+1]))
        }
        if(!this.escaped&&byte===DLE){this.escaped=true;return}
        if(this.escaped){
            this.escaped=false
            if(this.mode==='data'&&!this.ending&&byte>=CRCE&&byte<=CRCW){
                this.ending=byte;this.markerIndex=this.buf.length;this.buf.push(byte);return
            }
            if(byte===108)byte=127
            else if(byte===109)byte=255
            else if((byte&0x60)===0x40)byte^=0x40
            else throw new Error('Invalid ZMODEM escape')
        }
        this.buf.push(byte)
        if(this.mode==='binary'){
            if(this.buf.length===5+this.width/8)return this.header(Uint8Array.from(this.buf))
            return
        }
        if(this.buf.length>MAX_PACKET+1+this.width/8) throw new Error('ZMODEM packet limit exceeded')
        if(!this.ending)return
        // CRC follows the end marker; locate it by remembering its index.
        const marker=this.markerIndex
        if(this.buf.length!==marker+1+this.width/8)return
        const all=Uint8Array.from(this.buf), end=this.ending
        const event:Event={kind:'data',bytes:all.subarray(0,marker),end,valid:crcOk(all,this.width)}
        this.buf=[];this.ending=0;this.markerIndex=0
        if(end===CRCE||end===CRCW){this.mode='scan';this.noise=0}
        return event
    }
    private markerIndex=0
}

export class ZModemReceive {
    private wire=new Wire()
    private state:'idle'|'pre-drain'|'active'|'done'|'quarantined'='idle'
    private events:Event[]=[]
    private pending?: (e?:Event)=>void
    private reason?:string
    private deadline=0
    private finished=false
    private wireFinished=false
    private readonly cap:number
    private readonly retries:number
    private readonly duration:number
    private readonly options:ZModemReceiveOptions
    constructor(options:ZModemReceiveOptions){
        this.options=options
        this.cap=options.maxBytes??MAX_BYTES;this.retries=options.maxRetries??10;this.duration=options.maxDurationMs??MAX_DURATION
        if(!Number.isSafeInteger(this.cap)||this.cap<1||this.cap>MAX_BYTES||!Number.isSafeInteger(this.retries)||this.retries<0||this.retries>100||
            !Number.isFinite(this.duration)||this.duration<1||this.duration>MAX_DURATION||
            [options.responseTimeoutMs??10000,options.transportTimeoutMs??15000].some(v=>!Number.isFinite(v)||v<1||v>60000))
            throw new Error('Invalid ZMODEM receive bounds')
    }
    get receiveQuarantined ():boolean{return this.state==='quarantined'}
    private stop(reason:string):void{
        if(this.state==='idle'||this.finished)return
        this.reason??=reason;this.state='quarantined';this.events=[];this.pending?.()
    }
    cancel():void{this.stop('cancelled')}
    disconnected():void{this.stop('disconnected')}
    receive(data:Uint8Array):number{
        if(this.state==='quarantined')return data.length
        if(this.state!=='active')return 0
        if(this.wireFinished){
            if(data.some(b=>b===PAD||b===DLE)){this.stop('Unexpected framing after ZMODEM finish');return data.length}
            return 0
        }
        try{
            for(let i=0;i<data.length;i++){
                const e=this.wire.receive(data[i]);if(!e)continue
                if(this.pending)this.pending(e)
                else if(this.events.length<16)this.events.push(e)
                else throw new Error('ZMODEM event queue overflow')
                if(e.kind==='oo'){
                    // Do not release ambiguous trailing framing bytes.
                    if(data.subarray(i+1).some(b=>b===PAD||b===DLE))throw new Error('Unexpected framing after ZMODEM finish')
                    this.wireFinished=true
                    return i+1
                }
            }
        }catch(e){this.stop(e instanceof Error?e.message:String(e))}
        return data.length
    }
    private check():void{
        if(this.reason)throw new Error(this.reason)
        if(performance.now()>=this.deadline)throw new Error('ZMODEM total deadline exceeded')
    }
    private remain(ms:number):number{return Math.min(ms,Math.max(1,Math.ceil(this.deadline-performance.now())))}
    private async withTransport(action:()=>Promise<void>):Promise<void>{
        let timer:ReturnType<typeof setTimeout>|undefined
        try{await Promise.race([Promise.resolve().then(()=>{this.check();return action()}),
            new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('ZMODEM native drain timeout')),this.remain(this.options.transportTimeoutMs??15000))})]);this.check()}
        finally{if(timer!==undefined)clearTimeout(timer)}
    }
    private send(type:number,value=0):Promise<void>{return this.withTransport(()=>this.options.write(zmodemHexHeader(type,value)))}
    private async next():Promise<Event|undefined>{
        this.check()
        const e=this.events.shift()??await new Promise<Event|undefined>(resolve=>{
            const finish=(v?:Event)=>{clearTimeout(timer);if(this.pending===finish)this.pending=undefined;resolve(v)}
            const timer=setTimeout(finish,this.remain(this.options.responseTimeoutMs??10000));this.pending=finish
        });this.check();return e
    }
    async download():Promise<ZModemReceiveResult>{
        if(this.state!=='idle')throw new Error('ZMODEM receiver is single-use')
        this.state='pre-drain';this.deadline=performance.now()+this.duration
        let result:Uint8Array|undefined, position=0, cursor=0, retries=0, stage:'initial'|'sinit'|'metadata'|'header'|'payload'|'finished'|'oo'='initial'
        const init=0x20000400 // CANFC32, bounded 1024-byte RX buffer, no full duplex/overlap
        const retry=()=>{if(++retries>this.retries)throw new Error('ZMODEM receive recovery limit exceeded')}
        try{
            if(this.options.beforeInitialControl)await this.withTransport(this.options.beforeInitialControl)
            this.check();this.state='active'
            await this.send(RINIT,init)
            for(;;){
                const e=await this.next()
                if(!e){
                    retry();if(this.wire.partial||this.events.length)throw new Error('Incomplete ZMODEM packet timeout')
                    if(stage==='initial'||stage==='finished')await this.send(RINIT,init)
                    else if(stage==='header')await this.send(RPOS,position)
                    else throw new Error('ZMODEM receive timed out')
                    continue
                }
                if(e.kind==='oo'){
                    if(stage!=='oo'||!result||position!==result.length||this.events.length)throw new Error('Unexpected ZMODEM finish')
                    this.finished=true;this.state='done'
                    return {status:'success',bytes:result,requiresClose:false}
                }
                if(e.kind==='header'){
                    if(stage==='initial'&&e.type===RQINIT){
                        // Proactive ZRINIT already satisfies a concurrent startup ZRQINIT.
                        // A second immediate ZRINIT provokes duplicate ZSINIT/ZFILE on sz -e.
                        // Quiet timeout, not this crossed request, drives bounded retransmit.
                        retry();continue
                    }
                    if(stage==='initial'&&e.type===SINIT){stage='sinit';continue}
                    if(stage==='initial'&&e.type===FILE){
                        // Only binary or default conversion, no resume/transport extras.
                        if((e.value>>>24)>1||(e.value&0xffff)!==0)throw new Error('Unsupported ZMODEM file flags')
                        stage='metadata';continue
                    }
                    if(stage==='header'&&e.type===DATA){
                        if(e.value>position)throw new Error('Forward ZMODEM data offset')
                        if(e.value<position)retry()
                        cursor=e.value;stage='payload';continue
                    }
                    if(stage==='header'&&e.type===EOF){
                        if(!result||e.value!==position||position!==result.length)throw new Error('ZMODEM EOF length mismatch')
                        stage='finished';await this.send(RINIT,init);continue
                    }
                    if(stage==='finished'&&e.type===EOF&&e.value===position){retry();await this.send(RINIT,init);continue}
                    if(stage==='finished'&&e.type===FIN&&e.value===0){
                        stage='oo';this.wire.finish();await this.send(FIN);continue
                    }
                    throw new Error('Unexpected ZMODEM header; single file only')
                }
                if(stage==='sinit'){
                    if(e.end!==CRCW||!e.valid||e.bytes.length!==1||e.bytes[0]!==0)throw new Error('Unsupported ZMODEM attention sequence')
                    stage='initial';await this.send(ACK,1);continue
                }
                if(stage==='metadata'){
                    if(e.end!==CRCW||!e.valid)throw new Error('Invalid ZMODEM metadata CRC or terminator')
                    result=new Uint8Array(exactLength(e.bytes,this.cap));stage='header';await this.send(RPOS,0);continue
                }
                if(stage!=='payload'||!result)throw new Error('Unexpected ZMODEM data')
                if(!e.valid){
                    retry()
                    if(e.end!==CRCW&&e.end!==CRCE)throw new Error('Cannot recover uncertain streaming packet')
                    if(this.events.length)throw new Error('Uncertain ZMODEM queued retry')
                    stage='header';await this.send(RPOS,position);continue
                }
                if(cursor+e.bytes.length>result.length)throw new Error('ZMODEM data exceeds declared size')
                // A lost ACK may rewind into already CRC-validated data. Never
                // overwrite a confirmed byte; compare overlap exactly, append only new bytes.
                const overlap=Math.min(e.bytes.length,position-cursor)
                for(let i=0;i<overlap;i++)if(result[cursor+i]!==e.bytes[i])throw new Error('Replayed ZMODEM bytes differ from validated content')
                if(e.bytes.length>overlap){result.set(e.bytes.subarray(overlap),position);position+=e.bytes.length-overlap}
                cursor+=e.bytes.length
                if(!e.bytes.length)retry()
                this.options.onProgress?.(position,result.length)
                if(e.end===CRCW||e.end===CRCE)stage='header'
                if(e.end===CRCQ||e.end===CRCW)await this.send(ACK,cursor)
            }
        }catch(e){
            this.stop(this.reason??(e instanceof Error?e.message:String(e)));this.finished=true;result?.fill(0)
            return {status:this.reason==='cancelled'?'cancelled':this.reason==='remote-cancelled'?'remote-cancelled':'failed',error:this.reason??'ZMODEM receive failed',requiresClose:true}
        }finally{this.events=[];this.pending?.()}
    }
}
