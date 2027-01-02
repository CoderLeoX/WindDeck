/** Explicit one-file ZMODEM sender. Original conservative segmented protocol
 * from Omen's public 1988 specification. No command, automatic detection,
 * download, existing-file resume, or unbounded streaming. */
import { crc16 } from './xmodemSender'

const ZPAD = 0x2a, ZDLE = 0x18, ZBIN = 0x41, ZHEX = 0x42, ZBIN32 = 0x43
const ZRINIT = 1, ZACK = 3, ZFILE = 4, ZSKIP = 5, ZFIN = 8, ZRPOS = 9, ZDATA = 10, ZEOF = 11
const ZCRCW = 0x6b, CANFC32 = 0x20, ESC8 = 0x80
const MAX_BYTES = 64 * 1024 * 1024, MAX_DURATION = 2 * 60 * 60 * 1000
type Width = 16|32
type Header = { type: number, value: number, epoch: number }
type Stage = 'initial'|'metadata'|'data'|'eof'|'finish'
export type ZModemUploadResult = { status: 'success'|'failed'|'cancelled'|'remote-cancelled', acknowledged: number, requiresClose: boolean, error?: string }
export type ZModemBatchEntry = { readonly name: string, readonly size: number }
export type ZModemBatchFile = { readonly name: string, readonly bytes: Uint8Array }
type PreparedFile = { bytes: Uint8Array, metadata: Uint8Array }
export interface ZModemUploadOptions {
    write: (bytes: Uint8Array) => Promise<void>
    beforeFirstFrame?: () => Promise<void>
    onProgress?: (acknowledged: number, total: number) => void
    handshakeTimeoutMs?: number
    responseTimeoutMs?: number
    transportTimeoutMs?: number
    maxDurationMs?: number
    maxRetries?: number
    /** Optional CRC16-only compatibility mode; otherwise negotiate CRC32. */
    crc16Only?: boolean
}

export function zmodemMetadata (name: string, size: number): Uint8Array {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name) || name.includes('..') || name.endsWith('.') ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
        throw new Error('Unsafe or unsupported file name; use a short ASCII basename')
    }
    if (!Number.isSafeInteger(size) || size < 1 || size > MAX_BYTES) throw new Error('Unsupported file size (1 byte to 64 MiB)')
    return new TextEncoder().encode(`${name}\0${size} 0 0 0\0`)
}

export function zmodemBatchPlan (files: readonly ZModemBatchEntry[]): ReadonlyArray<ZModemBatchEntry> {
    if (!Array.isArray(files) || files.length < 2 || files.length > 16 || Array.from(files).some(file => !file)) throw new Error('Select 2 to 16 files')
    const names = new Set<string>()
    let total = 0
    const entries = files.map(file => {
        const { name, size } = file
        zmodemMetadata(name, size)
        const canonical = name.toLowerCase()
        if (names.has(canonical)) throw new Error('Duplicate file basename')
        names.add(canonical)
        total += size
        if (total > MAX_BYTES) throw new Error('Batch size exceeds 64 MiB')
        return Object.freeze({ name, size })
    })
    return Object.freeze(entries)
}

const crc32Table = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
    return n >>> 0
})
export function zmodemCRC32 (bytes: Uint8Array): number {
    let crc = 0xffffffff
    for (const b of bytes) crc = (crc >>> 8) ^ crc32Table[(crc ^ b) & 255]
    return (crc ^ 0xffffffff) >>> 0
}
function fcs (bytes: Uint8Array, width: Width): Uint8Array {
    const value = width === 16 ? crc16(bytes) : zmodemCRC32(bytes)
    return width === 16 ? Uint8Array.of(value >>> 8, value & 255) :
        Uint8Array.of(value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24)
}
function join (...parts: Uint8Array[]): Uint8Array {
    const result = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
    let offset = 0
    for (const part of parts) { result.set(part, offset); offset += part.length }
    return result
}
export function zmodemEscape (data: Uint8Array): Uint8Array {
    const result = new Uint8Array(data.length * 2)
    let i = 0
    for (const byte of data) {
        if (byte === 127 || byte === 255) {
            result[i++] = ZDLE; result[i++] = byte === 127 ? 108 : 109
        } else if ((byte & 0x60) === 0) {
            result[i++] = ZDLE; result[i++] = byte ^ 0x40
        } else result[i++] = byte
    }
    return result.subarray(0, i)
}
function body (type: number, value: number): Uint8Array {
    return Uint8Array.of(type, value & 255, (value >>> 8) & 255, (value >>> 16) & 255, value >>> 24)
}
export function zmodemHexHeader (type: number, value = 0): Uint8Array {
    const b = body(type, value)
    const ascii = Array.from(join(b, fcs(b, 16)), byte => byte.toString(16).padStart(2, '0')).join('')
    return join(Uint8Array.of(ZPAD, ZPAD, ZDLE, ZHEX), new TextEncoder().encode(ascii),
        type === ZACK || type === ZFIN ? Uint8Array.of(13, 10) : Uint8Array.of(13, 10, 17))
}
export function zmodemBinaryHeader (type: number, value: number, width: Width): Uint8Array {
    const b = body(type, value)
    return join(Uint8Array.of(ZPAD, ZDLE, width === 32 ? ZBIN32 : ZBIN), zmodemEscape(join(b, fcs(b, width))))
}
export function zmodemDataPacket (bytes: Uint8Array, width: Width): Uint8Array {
    if (bytes.length > 1024) throw new Error('ZMODEM subpacket exceeds bound')
    return join(zmodemEscape(bytes), Uint8Array.of(ZDLE, ZCRCW),
        zmodemEscape(fcs(join(bytes, Uint8Array.of(ZCRCW)), width)), Uint8Array.of(17))
}

/** Receiver responses are hex headers. Bounded, fragmented input parser;
 * no unbounded raw buffer, and no header accepted without CRC and CR/LF. */
class ResponseParser {
    private prefix = 0
    private body = new Uint8Array(14)
    private count = 0
    private noise = 0
    private cans = 0
    get partial (): boolean { return this.prefix !== 0 }
    receive (byte: number): { type: number, value: number }|undefined {
        if (this.prefix >= 4) {
            const b = byte & 127
            if (this.prefix === 4) {
                if (!((b >= 48 && b <= 57) || (b >= 97 && b <= 102))) throw new Error('Malformed ZMODEM hex response')
                this.body[this.count++] = b
                if (this.count === this.body.length) this.prefix = 5
                return
            }
            if (this.prefix === 5) {
                if (b !== 13) throw new Error('Malformed ZMODEM header terminator')
                this.prefix = 6
                return
            }
            if (b !== 10) throw new Error('Malformed ZMODEM header terminator')
            const decoded = new Uint8Array(7)
            for (let i = 0; i < decoded.length; i++) {
                const nibble = (v: number) => v < 58 ? v - 48 : v - 87
                decoded[i] = nibble(this.body[2 * i]) * 16 + nibble(this.body[2 * i + 1])
            }
            this.prefix = 0; this.count = 0; this.noise = 0; this.cans = 0
            if (crc16(decoded.subarray(0, 5)) !== (decoded[5] << 8 | decoded[6])) throw new Error('Invalid ZMODEM response CRC')
            return { type: decoded[0], value: (decoded[1] | decoded[2] << 8 | decoded[3] << 16 | decoded[4] << 24) >>> 0 }
        }
        this.cans = byte === ZDLE ? this.cans + 1 : 0
        if (this.cans >= 5) throw new Error('remote-cancelled')
        if (++this.noise > 4096) throw new Error('ZMODEM response noise limit exceeded')
        if (this.prefix === 0) this.prefix = byte === ZPAD ? 1 : 0
        else if (this.prefix === 1) this.prefix = byte === ZPAD ? 2 : 0
        else if (this.prefix === 2) this.prefix = byte === ZDLE ? 3 : byte === ZPAD ? 2 : 0
        else if (this.prefix === 3) {
            if (byte === ZHEX) { this.prefix = 4; this.count = 0 }
            else if (byte === ZBIN || byte === ZBIN32) throw new Error('Unsupported binary receiver response')
            else this.prefix = byte === ZPAD ? 1 : 0
        }
        return
    }
}

/** Explicit, bounded upload. Only post-arm (after pre-existing TX drain) RX
 * enters the parser. A complete native write/drain is required for each step. */
export class ZModemUpload {
    private state: 'idle'|'pre-drain'|'active'|'final-drain'|'complete'|'quarantined' = 'idle'
    private parser = new ResponseParser()
    private queue: Header[] = []
    private pending?: (h?: Header) => void
    private epoch = 0
    private expecting = false
    private stopReason?: string
    private finished = false
    private deadline = 0
    private acknowledged = 0
    private seenDataAck = false
    private initial?: number
    private afterEof?: number
    private stage: Stage = 'initial'
    private stale = 0
    private retries = 0
    private readonly maxRetries: number
    private readonly maxDuration: number
    private readonly opts: ZModemUploadOptions

    constructor (opts: ZModemUploadOptions) {
        this.opts = opts
        this.maxRetries = opts.maxRetries ?? 10
        this.maxDuration = opts.maxDurationMs ?? MAX_DURATION
        if (!Number.isSafeInteger(this.maxRetries) || this.maxRetries < 0 || this.maxRetries > 100 ||
            !Number.isFinite(this.maxDuration) || this.maxDuration < 1 || this.maxDuration > MAX_DURATION ||
            [opts.handshakeTimeoutMs ?? 30000, opts.responseTimeoutMs ?? 10000, opts.transportTimeoutMs ?? 15000]
                .some(n => !Number.isFinite(n) || n < 1 || n > 60000)) throw new Error('Invalid ZMODEM bounds')
    }
    get receiveQuarantined (): boolean { return this.state === 'quarantined' }
    private stop (reason: string): void {
        if (this.state === 'idle' || this.finished) return
        this.stopReason ??= reason
        this.state = 'quarantined'
        this.expecting = false
        this.queue = []
        this.pending?.()
    }
    cancel (): void { this.stop('cancelled') }
    disconnected (): void { this.stop('disconnected') }
    private staleHeader (header: Header, offset = this.acknowledged): boolean {
        const oldAck = this.seenDataAck && header.type === ZACK && header.value <= offset
        const oldInit = this.stage === 'initial' && header.type === ZRINIT && header.value === this.initial
        const oldEof = this.stage === 'eof' && header.type === ZRINIT && header.value === this.afterEof
        if (!(oldAck || oldInit || oldEof)) return false
        if (++this.stale > this.maxRetries) throw new Error('ZMODEM stale response limit exceeded')
        return true
    }
    receive (data: Uint8Array): number {
        if (this.state === 'quarantined') return data.length
        if (this.state === 'final-drain') {
            // A peer may return a plain prompt after receiving OO. Framing
            // bytes (even a fragmented prefix) while native drain is pending
            // remain ambiguous and must not become ordinary terminal input.
            if (data.some(b => b === ZPAD || b === ZDLE)) {
                this.stop('ZMODEM framing during final native drain; reconnect')
                return data.length
            }
            return 0
        }
        if (this.state !== 'active') return 0
        try {
            for (const byte of data) {
                const response = this.parser.receive(byte)
                if (!response) continue
                const header = { ...response, epoch: this.epoch }
                if (!this.expecting) {
                    if (!this.staleHeader(header)) throw new Error('ZMODEM response before committed write')
                    continue
                }
                if (this.pending) this.pending(header)
                else if (this.queue.length < 4) this.queue.push(header)
                else throw new Error('ZMODEM response queue overflow')
            }
        } catch (e) { this.stop(e instanceof Error ? e.message : String(e)) }
        return data.length
    }
    private check (): void {
        if (this.stopReason) throw new Error(this.stopReason)
        if (performance.now() >= this.deadline) throw new Error('ZMODEM total deadline exceeded')
    }
    private remaining (limit: number): number {
        return Math.min(limit, Math.max(1, Math.ceil(this.deadline - performance.now())))
    }
    private async transport (action: () => Promise<void>): Promise<void> {
        let timer: ReturnType<typeof setTimeout>|undefined
        try {
            await Promise.race([
                Promise.resolve().then(() => { this.check(); return action() }),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Native ZMODEM write/drain timed out')), this.remaining(this.opts.transportTimeoutMs ?? 15000))
                }),
            ])
            this.check()
        } finally { if (timer !== undefined) clearTimeout(timer) }
    }
    private async next (deadline: number): Promise<Header> {
        for (;;) {
            this.check()
            if (performance.now() >= deadline) throw new Error('ZMODEM response timed out')
            const queued = this.queue.shift()
            const h = queued ?? await new Promise<Header|undefined>(resolve => {
                const finish = (value?: Header) => {
                    clearTimeout(timer)
                    if (this.pending === finish) this.pending = undefined
                    resolve(value)
                }
                const timer = setTimeout(finish, this.remaining(Math.max(1, Math.ceil(deadline - performance.now()))))
                this.pending = finish
            })
            this.check()
            if (!h) throw new Error('ZMODEM response timed out')
            if (h.epoch !== this.epoch) throw new Error('ZMODEM response belongs to old write')
            return h
        }
    }
    private settle (): void { this.expecting = false }
    private discardOld (): void {
        // A complete extra response from the previous committed write can be
        // ignored only if provably stale; partial framing is uncertain.
        if (this.parser.partial) throw new Error('ZMODEM partial response before next write')
        for (const h of this.queue) {
            if (!this.staleHeader(h)) throw new Error('Unexpected queued ZMODEM response')
        }
        this.queue = []
    }
    private async commit (data: Uint8Array, stage: Stage): Promise<number> {
        this.discardOld()
        this.settle()
        await this.transport(() => {
            // Only a synchronously committed native write opens a new epoch.
            this.discardOld()
            this.stage = stage
            this.epoch++
            this.expecting = true
            return this.opts.write(data)
        })
        return performance.now() + this.remaining(this.opts.responseTimeoutMs ?? 10000)
    }
    private retry (): void { if (++this.retries > this.maxRetries) throw new Error('ZMODEM recovery limit exceeded') }

    async send (name: string, bytes: Uint8Array): Promise<ZModemUploadResult> {
        if (this.state !== 'idle') throw new Error('ZMODEM sender is single-use')
        return this.sendPrepared([{ bytes, metadata: zmodemMetadata(name, bytes.length) }])
    }

    /** Bounded owner-approved batch engine. The caller must retain one
     * explicit native session lease and confirm every selected file before
     * entering this method. No picker, auto-detection, or receiver command. */
    async sendBatch (files: readonly ZModemBatchFile[]): Promise<ZModemUploadResult> {
        if (this.state !== 'idle') throw new Error('ZMODEM sender is single-use')
        if (!Array.isArray(files) || Array.from(files).some(file => !(file?.bytes instanceof Uint8Array))) throw new Error('Invalid file bytes')
        const inputs = Array.from(files, file => ({ name: file.name, bytes: file.bytes }))
        const entries = zmodemBatchPlan(inputs.map(file => ({ name: file.name, size: file.bytes.length })))
        const validated = entries.map((entry, i) => ({ bytes: inputs[i].bytes, metadata: zmodemMetadata(entry.name, entry.size) }))
        // All files are validated before any byte is transmitted. Snapshot
        // input so a caller cannot change a later payload after confirmation.
        const prepared = validated.map(file => ({ bytes: Uint8Array.from(file.bytes), metadata: file.metadata }))
        try { return await this.sendPrepared(prepared) }
        finally { for (const file of prepared) file.bytes.fill(0) }
    }

    private async sendPrepared (files: readonly PreparedFile[]): Promise<ZModemUploadResult> {
        const total = files.reduce((n, file) => n + file.bytes.length, 0)
        let completed = 0, overallAcknowledged = 0
        this.deadline = performance.now() + this.maxDuration
        this.state = 'pre-drain'
        try {
            if (this.opts.beforeFirstFrame) await this.transport(this.opts.beforeFirstFrame)
            this.check()
            // No invitation, shell command, or queued/pre-arm RX replay.
            // Require a fresh ZRINIT from the user-started receiver.
            this.state = 'active'; this.expecting = true
            let h = await this.next(performance.now() + this.remaining(this.opts.handshakeTimeoutMs ?? 30000))
            if (h.type !== ZRINIT) throw new Error('Expected a manually started ZMODEM receiver')
            this.initial = h.value; this.settle()
            let until = 0
            for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
                const { bytes, metadata } = files[fileIndex]
                if (fileIndex > 0) {
                    // Drain the preceding EOF response epoch before resetting
                    // offsets. Discard stale ACKs observed before the next metadata.
                    await new Promise(resolve => setTimeout(resolve, this.remaining(100)))
                    this.check(); this.discardOld()
                    this.initial = this.afterEof
                    this.afterEof = undefined; this.seenDataAck = false; this.acknowledged = 0
                }
                const initial = this.initial
                if (initial === undefined) throw new Error('Missing verified receiver initialization')
                const flags = initial >>> 24
                if (flags & ESC8) throw new Error('7-bit ZMODEM transport unsupported')
                const width: Width = !this.opts.crc16Only && (flags & CANFC32) ? 32 : 16
                const chunk = Math.min(1024, (initial & 0xffff) || 1024)
                if (chunk < 32) throw new Error('ZMODEM receiver buffer too small')
                // ZF1=ZMPROT (request protection) and ZF0=ZCBIN. The remote
                // receiver remains responsible for its filesystem.
                until = await this.commit(join(zmodemBinaryHeader(ZFILE, 0x01070000, width), zmodemDataPacket(metadata, width)), 'metadata')
                h = await this.next(until)
                while (h.type === ZRINIT && h.value === this.initial) {
                    this.retry(); h = await this.next(until)
                }
                this.settle()
                if (h.type === ZSKIP) throw new Error('Remote destination skipped/protected')
                if (h.type !== ZRPOS || h.value !== 0) throw new Error('Initial nonzero ZMODEM resume is unsupported')
                let position = 0
                for (;;) {
                    if (position === bytes.length) {
                        until = await this.commit(zmodemHexHeader(ZEOF, position), 'eof')
                        h = await this.next(until)
                        while (h.type === ZACK && this.staleHeader(h, position)) h = await this.next(until)
                        this.settle()
                        if (h.type === ZRINIT) { this.afterEof = h.value; break }
                        if (h.type !== ZRPOS || h.value > bytes.length) throw new Error('Invalid ZMODEM EOF response')
                        this.retry(); position = h.value
                    } else {
                        const end = Math.min(position + chunk, bytes.length)
                        until = await this.commit(join(zmodemBinaryHeader(ZDATA, position, width),
                            zmodemDataPacket(bytes.subarray(position, end), width)), 'data')
                        h = await this.next(until)
                        while (h.type === ZACK && this.staleHeader(h, position)) h = await this.next(until)
                        this.settle()
                        if (h.type === ZACK) {
                            if (h.value !== end) throw new Error('Invalid or forward ZMODEM acknowledgement')
                            this.seenDataAck = true
                            position = end
                        } else if (h.type === ZRPOS) {
                            if (h.value > end) throw new Error('ZMODEM rewind beyond transmitted data')
                            this.retry(); position = h.value
                        } else throw new Error('Unexpected ZMODEM data response')
                    }
                    this.acknowledged = position
                    overallAcknowledged = completed + position
                    this.opts.onProgress?.(overallAcknowledged, total)
                }
                completed += bytes.length
            }
            until = await this.commit(zmodemHexHeader(ZFIN), 'finish')
            h = await this.next(until)
            while (h.type === ZRINIT && h.value === this.afterEof) {
                this.retry(); h = await this.next(until)
            }
            this.settle()
            if (h.type !== ZFIN || h.value !== 0) throw new Error('Invalid ZMODEM finish response')
            this.discardOld()
            await this.transport(() => {
                this.discardOld()
                this.state = 'final-drain'
                return this.opts.write(Uint8Array.of(79, 79))
            })
            this.check()
            this.finished = true; this.state = 'complete'
            return { status: 'success', acknowledged: overallAcknowledged, requiresClose: false }
        } catch (e) {
            this.stop(this.stopReason ?? (e instanceof Error ? e.message : String(e)))
            this.finished = true
            return {
                status: this.stopReason === 'cancelled' ? 'cancelled' : this.stopReason === 'remote-cancelled' ? 'remote-cancelled' : 'failed',
                error: this.stopReason, acknowledged: overallAcknowledged, requiresClose: true,
            }
        } finally { this.queue = []; this.pending?.() }
    }
}
