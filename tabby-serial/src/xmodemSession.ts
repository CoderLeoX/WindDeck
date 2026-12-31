import type { XModemOptions, XModemResult } from './xmodemSender'
import { XModemSender } from './xmodemSender'
import { XModemReceiver, type XModemReceiveOptions, type XModemReceiveResult } from './xmodemReceiver'

/** Per-session transfer owner. A poisoned or disconnected native stream stays blocked. */
export class SerialXModemController {
    private current: XModemSender | XModemReceiver | undefined
    private quarantined = false
    private receiveCancelRequested = false
    get active (): boolean { return !!this.current }
    get blocksOrdinaryInput (): boolean { return this.active || this.quarantined }
    splitReceive<T extends Uint8Array> (data: T): { protocol: T, ordinary: T } {
        const count = this.quarantined ? data.length : this.current?.receive(data) ?? 0
        if (this.current instanceof XModemReceiver && this.current.receiveQuarantined) {
            this.quarantined = true
            return { protocol: data, ordinary: data.subarray(data.length) as T }
        }
        return { protocol: data.subarray(0, count) as T, ordinary: data.subarray(count) as T }
    }
    async start (bytes: Uint8Array, options: XModemOptions): Promise<XModemResult> {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        const sender = new XModemSender(options)
        this.current = sender
        try {
            const result = await sender.send(bytes)
            if (result.requiresClose) this.quarantined = true
            return result
        } finally { this.current = undefined }
    }
    async receiveFile (options: XModemReceiveOptions): Promise<XModemReceiveResult> {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        const receiver = new XModemReceiver(options)
        this.current = receiver
        this.receiveCancelRequested = false
        try {
            const result = await receiver.download()
            if (result.status === 'success') {
                // A cancel/disconnect can overtake a settled protocol result
                // before this controller releases its lease to the UI.
                if (this.quarantined) return { status: this.receiveCancelRequested ? 'cancelled' : 'failed', error: 'Receive ownership ended before finalization', requiresClose: true }
                return result
            }
            if (result.requiresClose) this.quarantined = true
            return this.quarantined ? { ...result, requiresClose: true } : result
        } finally {
            this.current = undefined
            this.receiveCancelRequested = false
        }
    }
    cancel (): void {
        // Local receive cancellation requires closing this native session.
        // Quarantine synchronously before any late RX callback can arrive.
        if (this.current instanceof XModemReceiver) {
            this.receiveCancelRequested = true
            this.quarantined = true
        }
        this.current?.cancel()
    }
    disconnected (): void {
        this.quarantined = true
        this.current?.disconnected()
    }
}
