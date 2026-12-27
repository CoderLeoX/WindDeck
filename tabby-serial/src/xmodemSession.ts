import type { XModemOptions, XModemResult } from './xmodemSender'
import { XModemSender } from './xmodemSender'

/** Per-session transfer owner. A poisoned or disconnected native stream stays blocked. */
export class SerialXModemController {
    private current: XModemSender | undefined
    private quarantined = false
    get active (): boolean { return !!this.current }
    get blocksOrdinaryInput (): boolean { return this.active || this.quarantined }
    splitReceive<T extends Uint8Array> (data: T): { protocol: T, ordinary: T } {
        const count = this.current?.receive(data) ?? (this.quarantined ? data.length : 0)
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
    cancel (): void { this.current?.cancel() }
    disconnected (): void {
        this.quarantined = true
        this.current?.disconnected()
    }
}
