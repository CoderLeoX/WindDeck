/** XMODEM sender (128 bytes by default; opt-in 1K CRC blocks). Binary transport only; no terminal escapes or text conversion. */
export const SOH = 0x01
export const STX = 0x02
export const EOT = 0x04
export const ACK = 0x06
export const NAK = 0x15
export const CAN = 0x18
export const CRC_REQUEST = 0x43
export const SUB = 0x1a
export type XModemMode = 'crc' | 'checksum'
export type XModemBlockSize = 128 | 1024
export type XModemResult = { status: 'success' | 'cancelled' | 'remote-cancelled' | 'failed', bytesAcknowledged: number, error?: string, requiresClose?: boolean }
export interface XModemOptions {
    write: (bytes: Uint8Array) => Promise<void>
    beforeFirstFrame?: () => Promise<void>
    onProgress?: (bytesAcknowledged: number, total: number) => void
    handshakeTimeoutMs?: number
    responseTimeoutMs?: number
    transportTimeoutMs?: number
    maxRetries?: number
    quietMs?: number
    blockSize?: XModemBlockSize
}
export function crc16 (bytes: Uint8Array): number {
    let crc = 0
    for (const value of bytes) {
        crc ^= value << 8
        for (let i = 0; i < 8; i++) {
            crc = ((crc & 0x8000) ? ((crc << 1) ^ 0x1021) : (crc << 1)) & 0xffff
        }
    }
    return crc
}
export function makeFrame (sequence: number, bytes: Uint8Array, mode: XModemMode, blockSize: XModemBlockSize = 128): Uint8Array {
    if (blockSize !== 128 && blockSize !== 1024) throw new Error('Invalid XMODEM block size')
    if (blockSize === 1024 && mode !== 'crc') throw new Error('XMODEM-1K requires CRC')
    if (bytes.length > blockSize) throw new Error(`XMODEM frame exceeds ${blockSize} bytes`)
    const dataEnd = 3 + blockSize
    const packet = new Uint8Array(dataEnd + (mode === 'crc' ? 2 : 1))
    packet[0] = blockSize === 1024 ? STX : SOH
    packet[1] = sequence & 0xff
    packet[2] = 0xff ^ packet[1]
    packet.fill(SUB, 3, dataEnd)
    packet.set(bytes, 3)
    if (mode === 'crc') {
        const crc = crc16(packet.subarray(3, dataEnd))
        packet[dataEnd] = crc >> 8
        packet[dataEnd + 1] = crc & 0xff
    } else {
        packet[dataEnd] = packet.subarray(3, dataEnd).reduce((sum, b) => (sum + b) & 0xff, 0)
    }
    return packet
}
type Waiter = { kind: 'handshake' | 'block' | 'eot', resolve: (value: number) => void }
const STOP = -1
class StopError extends Error {}
class TransportError extends Error {}
export class XModemSender {
    private state: 'idle' | 'protocol' | 'cleanup' | 'terminal' = 'idle'
    private stop?: 'cancelled' | 'remote-cancelled' | 'disconnected'
    private waiter?: Waiter
    private consecutiveCan = 0
    private acknowledged = 0
    private started = false
    private handshakeEstablished = false
    private canWrite = true
    private localCancelCommitted = false
    private readonly opts: XModemOptions
    constructor (options: XModemOptions) { this.opts = options }
    get ownsReceive (): boolean { return this.state === 'protocol' || this.state === 'cleanup' }
    /** Returns number of initial bytes consumed by protocol. Remainder is ordinary terminal output. */
    receive (data: Uint8Array): number {
        if (!this.ownsReceive) return 0
        for (let i = 0; i < data.length; i++) {
            const b = data[i]
            if (this.state === 'cleanup') {
                // A competing remote cancellation may end the protocol before our
                // local CAN is committed (for example while prior TX drain is pending).
                if (b === CAN) {
                    if (++this.consecutiveCan >= 2 && !this.localCancelCommitted) {
                        this.setStop('remote-cancelled')
                        this.state = 'terminal'
                        return i + 1
                    }
                    continue
                }
                this.consecutiveCan = 0
                if (b === ACK || b === NAK || b === EOT) continue
                this.state = 'terminal'
                return i
            }
            if (b === CAN) {
                if (++this.consecutiveCan >= 2) {
                    this.setStop('remote-cancelled')
                    this.state = 'terminal'
                    return i + 1
                }
                continue
            }
            this.consecutiveCan = 0
            const waiter = this.waiter
            if (!waiter) continue
            const accepted = waiter.kind === 'handshake' ? b === CRC_REQUEST || b === NAK : b === ACK || b === NAK
            if (!accepted) continue
            this.waiter = undefined
            if (waiter.kind === 'handshake') this.handshakeEstablished = true
            waiter.resolve(b)
            if (waiter.kind === 'eot' && b === ACK) {
                this.state = 'terminal'
                return i + 1
            }
        }
        return data.length
    }
    cancel (): void {
        // Final EOT ACK already ends the protocol, even if native drain is pending.
        if (this.state === 'terminal') return
        this.setStop('cancelled')
        if (this.state === 'protocol') this.state = this.handshakeEstablished ? 'cleanup' : 'terminal'
    }
    disconnected (): void { this.canWrite = false; this.setStop('disconnected'); this.state = 'terminal' }
    private setStop (reason: 'cancelled' | 'remote-cancelled' | 'disconnected'): void {
        if (!this.stop || reason === 'disconnected' ||
            (reason === 'remote-cancelled' && this.stop === 'cancelled' && !this.localCancelCommitted)) this.stop = reason
        const w = this.waiter
        this.waiter = undefined
        w?.resolve(STOP)
    }
    private throwIfStopped (): void { if (this.stop) throw new StopError(this.stop) }
    private transportDeadline (action: () => Promise<void>): Promise<void> {
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new TransportError('serial write/drain timed out')), this.opts.transportTimeoutMs ?? 15000)
            Promise.resolve().then(action).then(() => { clearTimeout(timer); resolve() }, err => {
                clearTimeout(timer)
                reject(err instanceof StopError ? err : new TransportError(String(err)))
            })
        })
    }
    private response (kind: Waiter['kind'], timeoutMs: number): { value: Promise<number>, begin: () => void, abandon: () => void } {
        let timer: ReturnType<typeof setTimeout> | undefined
        let w: Waiter
        let finish: (value: number) => void
        const stopTimer = () => {
            if (timer !== undefined) clearTimeout(timer)
        }
        const value = new Promise<number>(resolve => {
            finish = resolve
            w = { kind, resolve: b => { stopTimer(); resolve(b) } }
            this.waiter = w
        })
        return {
            value,
            begin: () => {
                // A very early synchronous response may already have completed the waiter.
                if (this.waiter !== w || timer !== undefined) return
                timer = setTimeout(() => {
                    if (this.waiter === w) this.waiter = undefined
                    finish(0)
                }, timeoutMs)
            },
            abandon: () => {
                stopTimer()
                if (this.waiter === w) this.waiter = undefined
                finish(0)
            },
        }
    }
    private quiet (): Promise<void> {
        return new Promise<void>(resolve => setTimeout(resolve, this.opts.quietMs ?? 50))
    }
    private async exchange (packet: Uint8Array, kind: 'block' | 'eot'): Promise<void> {
        let lastResult = 0
        const attempts = 1 + (this.opts.maxRetries ?? 10)
        for (let attempt = 0; attempt < attempts; attempt++) {
            this.throwIfStopped()
            // XMODEM ACKs do not include a sequence. Discard responses between attempts.
            const response = this.response(kind, this.opts.responseTimeoutMs ?? 10000)
            try {
                await this.transportDeadline(() => { this.throwIfStopped(); return this.opts.write(packet) })
                this.throwIfStopped()
                // Arm before native TX, but only measure response time after write/drain.
                response.begin()
                lastResult = await response.value
                this.throwIfStopped()
                if (lastResult === ACK) {
                    // After a retransmitted frame succeeds, absorb trailing duplicate ACKs
                    // before arming the subsequent frame. Unnumbered ACK ambiguity remains.
                    if (attempt > 0 && kind === 'block') await this.quiet()
                    this.throwIfStopped()
                    return
                }
            } finally { response.abandon() }
            if (attempt + 1 < attempts) {
                await this.quiet()
            }
        }
        throw new Error(kind + ' retries exhausted (' + (lastResult === NAK ? 'NAK' : 'timeout') + ')')
    }
    async send (bytes: Uint8Array): Promise<XModemResult> {
        if (this.started) throw new Error('XMODEM sender is single-use')
        this.started = true
        this.state = 'protocol'
        // Caller retains ownership of its buffer; each transfer uses an immutable snapshot.
        bytes = Uint8Array.from(bytes)
        let requiresClose = false
        try {
            this.throwIfStopped()
            const handshakeResponse = this.response('handshake', this.opts.handshakeTimeoutMs ?? 60000)
            handshakeResponse.begin()
            const handshake = await handshakeResponse.value
            this.throwIfStopped()
            if (!handshake) throw new Error('receiver handshake timed out')
            // Drain earlier terminal traffic *before* arming a block/EOT response waiter.
            if (this.opts.beforeFirstFrame) await this.transportDeadline(this.opts.beforeFirstFrame)
            this.throwIfStopped()
            const mode = handshake === CRC_REQUEST ? 'crc' : 'checksum'
            // A checksum-only receiver is not offered 1K frames. When CRC was
            // requested and 1K was explicitly selected, use full 1K blocks;
            // the tail stays 128 bytes to preserve the old maximum padding.
            // exchange() retries the *same* frame; size changes only after ACK.
            const use1K = mode === 'crc' && this.opts.blockSize === 1024
            for (let offset = 0, sequence = 1; offset < bytes.length; sequence++) {
                const blockSize = use1K && bytes.length - offset >= 1024 ? 1024 : 128
                await this.exchange(makeFrame(sequence, bytes.subarray(offset, offset + blockSize), mode, blockSize), 'block')
                offset += blockSize
                this.acknowledged = Math.min(offset, bytes.length)
                this.opts.onProgress?.(this.acknowledged, bytes.length)
            }
            await this.exchange(Uint8Array.of(EOT), 'eot')
            return { status: 'success', bytesAcknowledged: this.acknowledged }
        } catch (err) {
            requiresClose = err instanceof TransportError
            if (this.handshakeEstablished && !requiresClose && this.canWrite && this.stop !== 'remote-cancelled' && this.stop !== 'disconnected') {
                if (this.ownsReceive) this.state = 'cleanup'
                try {
                    await this.transportDeadline(() => {
                        // Ordinary RX can relinquish protocol ownership while a cancelled write/drain settles.
                        // Recheck before committing CAN so that it cannot reach the restored shell.
                        if (!this.ownsReceive || !this.canWrite || this.stop === 'remote-cancelled' || this.stop === 'disconnected') return Promise.resolve()
                        this.localCancelCommitted = true
                        return this.opts.write(Uint8Array.of(CAN, CAN))
                    })
                } catch { requiresClose = true }
            }
            return {
                status: this.stop === 'remote-cancelled' ? 'remote-cancelled' : this.stop === 'cancelled' ? 'cancelled' : 'failed',
                bytesAcknowledged: this.acknowledged,
                error: err instanceof Error ? err.message : String(err),
                requiresClose,
            }
        } finally { this.waiter = undefined; this.state = 'terminal' }
    }
}
