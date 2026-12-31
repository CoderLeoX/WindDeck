import { ACK, CAN, CRC_REQUEST, EOT, NAK, SOH, STX, crc16, type XModemMode } from './xmodemSender'

export type XModemReceiveResult =
    { status: 'success', bytes: Uint8Array } |
    { status: 'cancelled' | 'remote-cancelled' | 'failed', error: string, requiresClose: boolean }

export interface XModemReceiveOptions {
    write: (bytes: Uint8Array) => Promise<void>
    mode?: XModemMode
    responseTimeoutMs?: number
    transportTimeoutMs?: number
    maxRetries?: number
    maxBytes?: number
    onProgress?: (paddedBytes: number) => void
}

type Event = { kind: 'frame', bytes: Uint8Array } | { kind: 'eot' }
const MAX_BYTES = 64 * 1024 * 1024
const MAX_EVENTS = 4

/**
 * Opt-in CRC or checksum receiver. XMODEM does not convey a file's original
 * byte length; success returns the exact received payload including padding.
 * Nothing is written to disk by this protocol class.
 */
export class XModemReceiver {
    private state: 'idle' | 'receiving' | 'terminal' = 'idle'
    private stop?: 'cancelled' | 'remote-cancelled' | 'disconnected' | 'overflow' | 'protocol-error'
    private pending?: (event?: Event) => void
    private events: Event[] = []
    private frame?: Uint8Array
    private frameLength = 0
    private cans = 0
    private started = false
    private finished = false
    private controlInFlight = false
    private transportFailed = false
    private peerSeen = false
    private waitingForAck = false
    private retryRequired?: 'duplicate' | 'new-or-unknown'
    private readonly mode: XModemMode
    private readonly maxBytes: number
    private readonly options: XModemReceiveOptions
    constructor (options: XModemReceiveOptions) {
        this.options = options
        this.mode = options.mode ?? 'crc'
        this.maxBytes = options.maxBytes ?? MAX_BYTES
        if (!Number.isSafeInteger(options.maxRetries ?? 10) || (options.maxRetries ?? 10) < 0 || (options.maxRetries ?? 10) > 100) throw new Error('Invalid receive retry limit')
        if (this.mode !== 'crc' && this.mode !== 'checksum') throw new Error('Invalid XMODEM receive mode')
        if (!Number.isSafeInteger(this.maxBytes) || this.maxBytes <= 0 || this.maxBytes > MAX_BYTES) throw new Error('Invalid receive size limit')
    }

    get ownsReceive (): boolean { return this.state === 'receiving' }
    get receiveQuarantined (): boolean { return this.transportFailed || (!!this.stop && this.stop !== 'remote-cancelled') }

    /** Parse arbitrary native chunks; only bytes through the terminal event are protocol-owned. */
    receive (data: Uint8Array): number {
        if (!this.ownsReceive) return 0
        for (let i = 0; i < data.length; i++) {
            const b = data[i]
            if (this.frame) {
                this.frame[this.frameLength++] = b
                if (this.frameLength === this.frame.length) {
                    const bytes = this.frame
                    this.frame = undefined
                    this.frameLength = 0
                    this.enqueue({ kind: 'frame', bytes })
                    if (!this.ownsReceive) return i + 1
                }
                continue
            }
            if (b === CAN) {
                if (++this.cans === 2) {
                    this.end('remote-cancelled')
                    return i + 1
                }
                continue
            }
            this.cans = 0
            if (b === EOT) {
                if (this.waitingForAck || this.retryRequired) {
                    this.end('protocol-error')
                    return data.length
                }
                // End the receive ownership immediately: an ordinary terminal
                // prompt may share the same native chunk as the final EOT.
                this.peerSeen = true
                this.enqueue({ kind: 'eot' })
                this.state = 'terminal'
                return i + 1
            }
            if (b === SOH || b === STX) {
                // XMODEM is stop-and-wait: a second frame before our control
                // response is invalid. Quarantine rather than guessing.
                if (this.waitingForAck) {
                    this.end('protocol-error')
                    return data.length
                }
                this.waitingForAck = true
                this.peerSeen = true
                const blockSize = b === SOH ? 128 : 1024
                this.frame = new Uint8Array(3 + blockSize + (this.mode === 'crc' ? 2 : 1))
                this.frame[0] = b
                this.frameLength = 1
                continue
            }
            // Ignore noise/echo while awaiting the sender instead of
            // acknowledging anything that is not a valid XMODEM frame.
        }
        return data.length
    }

    // EOT ends parser ownership, not the transfer lease: final ACK drain
    // can still be pending and a local Cancel must prevent finalization.
    cancel (): void { if (this.started && !this.finished) this.end('cancelled') }
    disconnected (): void { if (this.state !== 'idle') this.end('disconnected') }

    private end (reason: NonNullable<XModemReceiver['stop']>): void {
        // A committed native write may still be queued when remote CAN arrives.
        // Do not return an uncertain stream to the terminal, even if drain later resolves.
        if (reason === 'remote-cancelled' && this.controlInFlight) this.transportFailed = true
        if (!this.stop || reason === 'disconnected') this.stop = reason
        this.state = 'terminal'
        this.events = []
        this.frame = undefined
        this.pending?.()
    }

    private enqueue (event: Event): void {
        if (this.pending) {
            this.pending(event)
        } else if (this.events.length < MAX_EVENTS) {
            this.events.push(event)
        } else {
            this.end('overflow')
        }
    }

    private next (): Promise<Event|undefined> {
        const event = this.events.shift()
        if (event) return Promise.resolve(event)
        if (this.stop) return Promise.resolve(undefined)
        return new Promise(resolve => {
            const finish = (value?: Event) => {
                clearTimeout(timer)
                if (this.pending === finish) this.pending = undefined
                resolve(value)
            }
            const timer = setTimeout(finish, this.options.responseTimeoutMs ?? 10000)
            this.pending = finish
        })
    }

    private async control (byte: number, allowTerminal = false, releasesFrame = false): Promise<void> {
        if (this.stop || (!allowTerminal && !this.ownsReceive)) throw new Error('Receive ended')
        let timer: ReturnType<typeof setTimeout> | undefined
        try {
            await Promise.race([
                Promise.resolve().then(() => {
                    if (this.stop || (!allowTerminal && !this.ownsReceive)) throw new Error('Receive ended')
                    if (!allowTerminal && !releasesFrame && this.waitingForAck) throw new Error('Frame arrived before retry control committed')
                    // A response is committed here, not when its Promise is scheduled.
                    // Before this point a second frame/EOT is an ordering violation.
                    if (releasesFrame) this.waitingForAck = false
                    this.controlInFlight = true
                    return this.options.write(Uint8Array.of(byte))
                }),
                new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('serial control write/drain timed out')), this.options.transportTimeoutMs ?? 15000) }),
            ])
        } catch (error) {
            this.transportFailed = true
            throw error
        } finally {
            this.controlInFlight = false
            if (timer !== undefined) clearTimeout(timer)
        }
    }

    private valid (frame: Uint8Array): boolean {
        if (frame[2] !== (frame[1] ^ 0xff)) return false
        if (frame[0] === STX && this.mode !== 'crc') return false
        const end = frame.length - (this.mode === 'crc' ? 2 : 1)
        const payload = frame.subarray(3, end)
        return this.mode === 'crc'
            ? crc16(payload) === (frame[end] << 8 | frame[end + 1])
            : payload.reduce((sum, b) => (sum + b) & 0xff, 0) === frame[end]
    }

    async download (): Promise<XModemReceiveResult> {
        if (this.started) throw new Error('XMODEM receiver is single-use')
        this.started = true
        this.state = 'receiving'
        let total = 0
        let seq = 1
        let retries = 0
        let last: Uint8Array | undefined
        const chunks: Uint8Array[] = []
        const initial = this.mode === 'crc' ? CRC_REQUEST : NAK
        try {
            await this.control(initial)
            for (;;) {
                const event = await this.next()
                if (this.stop) throw new Error(this.stop)
                if (event?.kind === 'eot') {
                    if (this.retryRequired) throw new Error('EOT after an unresolved bad frame')
                    const bytes = new Uint8Array(total)
                    let offset = 0
                    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
                    await this.control(ACK, true)
                    if (this.stop) throw new Error(this.stop)
                    return { status: 'success', bytes }
                }
                // EOT before we have acknowledged this frame is out of order.
                // Never emit an ACK/NAK after an already observed terminal event.
                if (event?.kind === 'frame' && !this.ownsReceive) throw new Error('EOT arrived before frame acknowledgment')
                const validFrame = event?.kind === 'frame' && this.valid(event.bytes)
                if (event?.kind === 'frame' && validFrame) {
                    const frame = event.bytes
                    if (frame[1] === seq) {
                        const payload = frame.subarray(3, frame.length - (this.mode === 'crc' ? 2 : 1))
                        if (total + payload.length > this.maxBytes) throw new Error('XMODEM receive size limit exceeded')
                        chunks.push(payload)
                        total += payload.length
                        last = frame
                        seq = (seq + 1) & 0xff
                        this.retryRequired = undefined
                        await this.control(ACK, false, true)
                        if (this.stop) throw new Error(this.stop)
                        this.options.onProgress?.(total)
                        retries = 0
                        continue
                    }
                    // An ACK lost in transit may cause retransmission. Only
                    // ACK an exact duplicate of the immediately prior frame.
                    if (last && frame.length === last.length && frame.every((b, i) => b === last?.[i])) {
                        if (++retries > (this.options.maxRetries ?? 10)) throw new Error('XMODEM duplicate retry limit')
                        // Only a previously damaged exact-prior frame can be resolved by a duplicate.
                        // A bad new/unknown frame remains unresolved until the expected sequence arrives.
                        if (this.retryRequired === 'duplicate') this.retryRequired = undefined
                        await this.control(ACK, false, true)
                        continue
                    }
                }
                // Without a complete frame delimiter, late binary payload bytes
                // may be mistaken for CAN/EOT. Do not resynchronize by guessing.
                if (!event && this.frame) throw new Error('Incomplete XMODEM frame timed out; reconnect before retrying')
                if (event?.kind === 'frame') {
                    const damagedDuplicate = !validFrame && last && event.bytes.length === last.length &&
                        event.bytes[0] === last[0] && event.bytes[1] === last[1] && event.bytes[2] === last[2]
                    this.retryRequired = damagedDuplicate && this.retryRequired !== 'new-or-unknown' ? 'duplicate' : 'new-or-unknown'
                }
                if (++retries > (this.options.maxRetries ?? 10)) throw new Error('XMODEM receive retries exhausted')
                await this.control(this.peerSeen ? NAK : initial, false, event?.kind === 'frame')
            }
        } catch (error) {
            // Do not write CAN into a restored terminal, especially after
            // disconnect or a transport deadline. Quarantine the stream if
            // we have seen a peer or attempted the handshake.
            if (!this.stop) this.transportFailed = true
            const status = this.stop === 'cancelled' ? 'cancelled' : this.stop === 'remote-cancelled' ? 'remote-cancelled' : 'failed'
            return { status, error: String(error instanceof Error ? error.message : error), requiresClose: this.transportFailed || status !== 'remote-cancelled' }
        } finally {
            this.finished = true
            this.state = 'terminal'
            this.events = []
            this.frame = undefined
            this.pending?.()
        }
    }
}
