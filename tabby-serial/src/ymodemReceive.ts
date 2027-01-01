import { ACK, CAN, CRC_REQUEST, EOT, NAK, SOH, STX, crc16 } from './xmodemSender'

export type YModemReceiveResult =
    { status: 'success', bytes: Uint8Array, requiresClose: false } |
    { status: 'failed' | 'cancelled' | 'remote-cancelled', error: string, requiresClose: true }

export interface YModemReceiveOptions {
    write: (bytes: Uint8Array) => Promise<void>
    beforeInitialControl?: () => Promise<void>
    onProgress?: (received: number, total: number) => void
    responseTimeoutMs?: number
    transportTimeoutMs?: number
    maxRetries?: number
    maxBytes?: number
    maxDurationMs?: number
}

const MAX_BYTES = 64 * 1024 * 1024
const MAX_DURATION_MS = 2 * 60 * 60 * 1000
type ReceiveEvent = { kind: 'frame', packet: Uint8Array } | { kind: 'eot' }
type Stage = 'metadata' | 'data' | 'eot2' | 'trailer'

function equalFrame (a: Uint8Array, b?: Uint8Array): boolean {
    return !!b && a.length === b.length && a.every((byte, i) => byte === b[i])
}

/** The peer basename is validated but never used as a filesystem path. The
 * required decimal length is the only source of the exact payload length. */
function receiveLength (payload: Uint8Array, cap: number): number {
    const i = payload.indexOf(0)
    if (i < 1 || i > 96) throw new Error('Missing or too long YMODEM basename')
    const j = payload.indexOf(0, i + 1)
    if (j <= i + 1) throw new Error('Invalid YMODEM metadata termination')
    const ascii = (bytes: Uint8Array) => {
        if (bytes.some(b => b < 0x20 || b > 0x7e)) throw new Error('Non-ASCII YMODEM metadata')
        return String.fromCharCode(...bytes)
    }
    const name = ascii(payload.subarray(0, i))
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(name) || name.includes('..') || name.endsWith('.') ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) {
        throw new Error('Unsafe or unsupported remote filename')
    }
    const match = /^([0-9]{1,10})(?: [0-9]+)*$/.exec(ascii(payload.subarray(i + 1, j)))
    if (!match) throw new Error('Missing or unsupported exact file length')
    const size = Number(match[1])
    if (!Number.isSafeInteger(size) || size < 1 || size > cap) throw new Error('YMODEM receive size limit exceeded')

    // The historical 128-byte pathname block can contain a redundant 16-bit
    // record count. It must be zero or consistent; never infer a length from it.
    const legacySuffix = payload.length === 128 && j < 126
    const records = Math.ceil(size / 128) & 0xffff
    const legacy = legacySuffix ? (payload[126] << 8 | payload[127]) : 0
    const paddingEnd = legacySuffix ? 126 : payload.length
    if (payload.subarray(j, paddingEnd).some(b => b !== 0) || (legacy !== 0 && legacy !== records)) {
        throw new Error('Invalid YMODEM metadata padding or record count')
    }
    return size
}

/** Explicit, single-file YMODEM/CRC receiver. It has no file I/O and never
 * starts from incoming data. An uncertain active stream must be closed. */
export class YModemReceive {
    private state: 'idle' | 'receiving' | 'final-drain' | 'complete' | 'quarantined' = 'idle'
    private events: ReceiveEvent[] = []
    private pending?: (event?: ReceiveEvent) => void
    private frame?: Uint8Array
    private frameLength = 0
    private waitingForControl = true
    private cans = 0
    private finished = false
    private stopReason?: string
    private deadline?: number
    private readonly maxBytes: number
    private readonly maxRetries: number
    private readonly maxDurationMs: number

    private readonly options: YModemReceiveOptions

    constructor (options: YModemReceiveOptions) {
        this.options = options
        this.maxBytes = options.maxBytes ?? MAX_BYTES
        this.maxRetries = options.maxRetries ?? 10
        this.maxDurationMs = options.maxDurationMs ?? MAX_DURATION_MS
        if (!Number.isSafeInteger(this.maxBytes) || this.maxBytes < 1 || this.maxBytes > MAX_BYTES ||
            !Number.isSafeInteger(this.maxRetries) || this.maxRetries < 0 || this.maxRetries > 100) {
            throw new Error('Invalid YMODEM receive bounds')
        }
        if (!Number.isFinite(this.maxDurationMs) || this.maxDurationMs < 1 || this.maxDurationMs > MAX_DURATION_MS ||
            [options.responseTimeoutMs ?? 10000, options.transportTimeoutMs ?? 15000].some(n => !Number.isFinite(n) || n < 1 || n > 60000)) {
            throw new Error('Invalid YMODEM receive timeout')
        }
    }

    get receiveQuarantined (): boolean { return this.state === 'quarantined' }
    private stop (reason: string): void {
        if (this.state === 'idle' || this.finished) return
        this.stopReason ??= reason
        this.state = 'quarantined'
        this.frame = undefined
        this.events = []
        this.pending?.()
    }
    cancel (): void { this.stop('cancelled') }
    disconnected (): void { this.stop('disconnected') }

    private enqueue (event: ReceiveEvent): void {
        if (this.pending) this.pending(event)
        else if (this.events.length < 4) this.events.push(event)
        else this.stop('YMODEM event overflow')
    }

    receive (data: Uint8Array): number {
        if (this.state === 'quarantined') return data.length
        // A peer may retransmit while the final native ACK is still draining.
        // A plain prompt can resume, but any framing byte makes this entire
        // chunk ambiguous. Never expose it as ordinary RX or authorize a save.
        if (this.state === 'final-drain' && data.some(b => b === SOH || b === STX || b === EOT || b === CAN)) {
            this.stop('YMODEM framing during final ACK drain; reconnect')
            return data.length
        }
        if (this.state !== 'receiving') return 0
        for (const b of data) {
            if (this.frame) {
                this.frame[this.frameLength++] = b
                if (this.frameLength === this.frame.length) {
                    const packet = this.frame
                    this.frame = undefined
                    this.frameLength = 0
                    this.waitingForControl = true
                    this.enqueue({ kind: 'frame', packet })
                    if (this.receiveQuarantined) return data.length
                }
                continue
            }
            if (b === CAN) {
                if (++this.cans >= 2) {
                    this.stop('remote-cancelled')
                    return data.length
                }
                continue
            }
            this.cans = 0
            if (b === EOT || b === SOH || b === STX) {
                // Stop-and-wait. Never guess about data that precedes our response.
                if (this.waitingForControl) {
                    this.stop('YMODEM protocol order violation')
                    return data.length
                }
                if (b === EOT) {
                    this.waitingForControl = true
                    this.enqueue({ kind: 'eot' })
                    continue
                }
                this.frame = new Uint8Array((b === SOH ? 128 : 1024) + 5)
                this.frame[0] = b
                this.frameLength = 1
            }
        }
        return data.length
    }

    private remaining (limit: number): number {
        return Math.min(limit, Math.max(1, Math.ceil(this.deadline! - performance.now())))
    }
    private check (): void {
        if (this.stopReason) throw new Error(this.stopReason)
        if (this.deadline !== undefined && performance.now() >= this.deadline) {
            throw new Error('YMODEM total deadline exceeded')
        }
    }
    private next (): Promise<ReceiveEvent | undefined> {
        const event = this.events.shift()
        if (event || this.stopReason) return Promise.resolve(event)
        return new Promise(resolve => {
            const finish = (value?: ReceiveEvent) => {
                clearTimeout(timer)
                if (this.pending === finish) this.pending = undefined
                resolve(value)
            }
            const timer = setTimeout(finish, this.remaining(this.options.responseTimeoutMs ?? 10000))
            this.pending = finish
        })
    }
    private async transport (action: () => Promise<void>): Promise<void> {
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
            await Promise.race([
                Promise.resolve().then(() => { this.check(); return action() }),
                new Promise<never>((_, reject) => {
                    timer = setTimeout(() => reject(new Error('Native YMODEM control write/drain timed out')),
                        this.remaining(this.options.transportTimeoutMs ?? 15000))
                }),
            ])
            this.check()
        } finally { if (timer !== undefined) clearTimeout(timer) }
    }
    private control (bytes: number[], final = false, allowWaiting = true): Promise<void> {
        return this.transport(() => {
            // A timeout response must not overtake a newly queued frame.
            if (this.frame || (!allowWaiting && this.waitingForControl)) throw new Error('Control raced a partial or new YMODEM frame')
            this.waitingForControl = false
            // Sender can resume plain ordinary RX after the final ACK is committed,
            // but the controller still blocks TX until native drain settles.
            if (final) this.state = 'final-drain'
            return this.options.write(Uint8Array.from(bytes))
        })
    }
    private valid (packet: Uint8Array): boolean {
        return packet[2] === (packet[1] ^ 0xff) &&
            crc16(packet.subarray(3, -2)) === (packet[packet.length - 2] << 8 | packet[packet.length - 1])
    }

    async download (): Promise<YModemReceiveResult> {
        if (this.state !== 'idle') throw new Error('YMODEM receiver is single-use')
        this.deadline = performance.now() + this.maxDurationMs
        this.state = 'receiving'
        let stage: Stage = 'metadata'
        let seq = 1, total = 0, retries = 0
        let bytes: Uint8Array | undefined
        let header: Uint8Array | undefined
        let last: Uint8Array | undefined
        let retryRequired: 'duplicate' | 'new-or-unknown' | undefined
        const retry = () => { if (++retries > this.maxRetries) throw new Error('YMODEM retry limit exceeded') }
        try {
            if (this.options.beforeInitialControl) await this.transport(this.options.beforeInitialControl)
            await this.control([CRC_REQUEST])
            for (;;) {
                const event = await this.next()
                this.check()
                if (!event) {
                    if (this.frame) throw new Error('Incomplete YMODEM frame timed out; reconnect')
                    retry()
                    await this.control([stage === 'metadata' || stage === 'trailer' ? CRC_REQUEST : NAK], false, false)
                    continue
                }
                if (event.kind === 'eot') {
                    if (retryRequired) throw new Error('EOT with unresolved corrupt YMODEM frame')
                    if (stage === 'data' && bytes && total === bytes.length) {
                        stage = 'eot2'; retries = 0
                        await this.control([NAK])
                        continue
                    }
                    if (stage === 'eot2') {
                        stage = 'trailer'; retries = 0
                        await this.control([ACK, CRC_REQUEST])
                        continue
                    }
                    if (stage === 'trailer') {
                        retry()
                        await this.control([ACK, CRC_REQUEST])
                        continue
                    }
                    throw new Error('Premature or unexpected YMODEM EOT')
                }
                const packet = event.packet, payload = packet.subarray(3, -2)
                if (!this.valid(packet)) {
                    const damagedDuplicate = stage === 'data' && last && packet.length === last.length &&
                        packet[0] === last[0] && packet[1] === last[1] && packet[2] === last[2]
                    retryRequired = damagedDuplicate && retryRequired !== 'new-or-unknown' ? 'duplicate' : 'new-or-unknown'
                    retry()
                    await this.control([NAK])
                    continue
                }
                if (stage === 'metadata') {
                    if (packet[1] !== 0) throw new Error('Missing YMODEM metadata block 0')
                    bytes = new Uint8Array(receiveLength(payload, this.maxBytes))
                    header = packet; stage = 'data'; retryRequired = undefined; retries = 0
                    await this.control([ACK, CRC_REQUEST])
                    continue
                }
                if (stage === 'data') {
                    if (total === 0 && equalFrame(packet, header)) {
                        retry()
                        // A lost metadata ACK+C may cause an identical header
                        // retransmission. Known file length still has to be met.
                        retryRequired = undefined
                        await this.control([ACK, CRC_REQUEST])
                        continue
                    }
                    if (packet[1] === seq) {
                        if (!bytes || total === bytes.length) throw new Error('Extra YMODEM data after declared length')
                        const n = Math.min(payload.length, bytes.length - total)
                        bytes.set(payload.subarray(0, n), total)
                        total += n; last = packet; seq = (seq + 1) & 0xff; retryRequired = undefined; retries = 0
                        await this.control([ACK])
                        this.options.onProgress?.(total, bytes.length)
                        continue
                    }
                    if (equalFrame(packet, last)) {
                        retry()
                        if (retryRequired === 'duplicate') retryRequired = undefined
                        await this.control([ACK])
                        continue
                    }
                    retryRequired = 'new-or-unknown'
                    retry()
                    await this.control([NAK])
                    continue
                }
                if (stage === 'trailer') {
                    // The empty pathname ends the single-file batch. A legacy
                    // 128-byte blank header may carry an unused record-count
                    // suffix; ignore only those two CRC-checked bytes.
                    const end = payload.length === 128 ? payload.subarray(0, 126) : payload
                    if (!bytes || packet[1] !== 0 || end.some(b => b !== 0)) {
                        throw new Error('YMODEM batch or nonempty final header unsupported')
                    }
                    await this.control([ACK], true)
                    this.check()
                    this.state = 'complete'; this.finished = true
                    return { status: 'success', bytes, requiresClose: false }
                }
                throw new Error('Unexpected YMODEM frame during EOT handshake')
            }
        } catch (error) {
            this.stop(this.stopReason ?? (error instanceof Error ? error.message : String(error)))
            bytes?.fill(0)
            this.finished = true
            return {
                status: this.stopReason === 'cancelled' ? 'cancelled' : this.stopReason === 'remote-cancelled' ? 'remote-cancelled' : 'failed',
                error: this.stopReason ?? 'YMODEM receive failed', requiresClose: true,
            }
        } finally {
            this.frame = undefined
            this.events = []
            this.pending?.()
        }
    }
}
