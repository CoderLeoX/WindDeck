import type { XModemOptions, XModemResult } from './xmodemSender'
import { XModemSender } from './xmodemSender'
import { XModemReceiver, type XModemReceiveOptions, type XModemReceiveResult } from './xmodemReceiver'
import { YModemUpload, ymodemMetadata, type YModemUploadOptions, type YModemUploadResult } from './ymodemUpload'
import { YModemReceive, type YModemReceiveOptions, type YModemReceiveResult } from './ymodemReceive'
import { ZModemUpload, zmodemMetadata, zmodemBatchPlan, type ZModemBatchEntry, type ZModemUploadOptions, type ZModemUploadResult } from './zmodemUpload'

import { ZModemReceive, type ZModemReceiveOptions, type ZModemReceiveResult } from './zmodemReceive'

/** Per-session transfer owner. A poisoned or disconnected native stream stays blocked. */
export class SerialXModemController {
    private current: XModemSender | XModemReceiver | YModemUpload | YModemReceive | ZModemUpload | ZModemReceive | undefined
    private reservation?: { token: symbol, kind: 'upload'|'z-upload', name: string, size: number } | { token: symbol, kind: 'receive'|'z-receive' } | { token: symbol, kind: 'z-batch', files: ReadonlyArray<ZModemBatchEntry> }
    private uploadCancelRequested = false
    private quarantined = false
    private receiveCancelRequested = false
    get active (): boolean { return !!this.current }
    get blocksOrdinaryInput (): boolean { return this.active || !!this.reservation || this.quarantined }
    // A pending explicit file confirmation blocks TX, but remains ordinary RX.
    get protocolOwnsReceive (): boolean { return this.active || this.quarantined }
    reserveYmodem (name: string, size: number): symbol {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        ymodemMetadata(name, size)
        const token = Symbol('YMODEM upload preparation')
        this.reservation = { token, kind: 'upload', name, size }
        return token
    }
    ownsYmodemReservation (token: symbol): boolean {
        return this.reservation?.kind === 'upload' && this.reservation.token === token && !this.active && !this.quarantined
    }
    releaseYmodemReservation (token: symbol): void {
        if (this.reservation?.kind === 'upload' && this.reservation.token === token) this.reservation = undefined
    }
    reserveZmodemUpload (name: string, size: number): symbol {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        zmodemMetadata(name, size)
        const token = Symbol('ZMODEM upload preparation')
        this.reservation = { token, kind: 'z-upload', name, size }
        return token
    }
    ownsZmodemReservation (token: symbol): boolean {
        return this.reservation?.kind === 'z-upload' && this.reservation.token === token && !this.active && !this.quarantined
    }
    releaseZmodemReservation (token: symbol): void {
        if (this.reservation?.kind === 'z-upload' && this.reservation.token === token) this.reservation = undefined
    }
    reserveZmodemBatchUpload (entries: readonly ZModemBatchEntry[]): symbol {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        const files = zmodemBatchPlan(entries)
        const token = Symbol('ZMODEM batch upload preparation')
        this.reservation = { token, kind: 'z-batch', files }
        return token
    }
    ownsZmodemBatchReservation (token: symbol): boolean {
        return this.reservation?.kind === 'z-batch' && this.reservation.token === token && !this.active && !this.quarantined
    }
    releaseZmodemBatchReservation (token: symbol): void {
        if (this.reservation?.kind === 'z-batch' && this.reservation.token === token) this.reservation = undefined
    }
    reserveYmodemReceive (): symbol {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        const token = Symbol('YMODEM receive preparation')
        this.reservation = { token, kind: 'receive' }
        return token
    }
    ownsYmodemReceiveReservation (token: symbol): boolean {
        return this.reservation?.kind === 'receive' && this.reservation.token === token && !this.active && !this.quarantined
    }
    releaseYmodemReceiveReservation (token: symbol): void {
        if (this.reservation?.kind === 'receive' && this.reservation.token === token) this.reservation = undefined
    }
    reserveZmodemReceive (): symbol {
        if (this.blocksOrdinaryInput) throw new Error('Serial transfer already active or closed')
        const token = Symbol('ZMODEM receive preparation')
        this.reservation = { token, kind: 'z-receive' }
        return token
    }
    ownsZmodemReceiveReservation (token: symbol): boolean {
        return this.reservation?.kind === 'z-receive' && this.reservation.token === token && !this.active && !this.quarantined
    }
    releaseZmodemReceiveReservation (token: symbol): void {
        if (this.reservation?.kind === 'z-receive' && this.reservation.token === token) this.reservation = undefined
    }
    splitReceive<T extends Uint8Array> (data: T): { protocol: T, ordinary: T } {
        const count = this.quarantined ? data.length : this.current?.receive(data) ?? 0
        if ((this.current instanceof XModemReceiver || this.current instanceof YModemUpload || this.current instanceof YModemReceive || this.current instanceof ZModemReceive || this.current instanceof ZModemUpload) && this.current.receiveQuarantined) {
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
    async startYmodem (token: symbol, bytes: Uint8Array, options: YModemUploadOptions): Promise<YModemUploadResult> {
        if (!this.ownsYmodemReservation(token) || this.reservation?.kind !== 'upload' || this.reservation.size !== bytes.length) throw new Error('YMODEM file or preparation is no longer current')
        const { name } = this.reservation
        this.reservation = undefined
        const sender = new YModemUpload(options)
        this.current = sender
        this.uploadCancelRequested = false
        try {
            const result = await sender.send(name, bytes)
            if (result.requiresClose) this.quarantined = true
            if (this.quarantined && result.status === 'success') {
                return { status: this.uploadCancelRequested ? 'cancelled' : 'failed', acknowledged: result.acknowledged, requiresClose: true, error: 'Upload ownership ended before finalization' }
            }
            return this.quarantined ? { ...result, requiresClose: true } : result
        } finally {
            this.current = undefined
            this.uploadCancelRequested = false
        }
    }
    async startZmodemUpload (token: symbol, bytes: Uint8Array, options: ZModemUploadOptions): Promise<ZModemUploadResult> {
        if (!this.ownsZmodemReservation(token) || this.reservation?.kind !== 'z-upload' || this.reservation.size !== bytes.length) {
            throw new Error('ZMODEM file or preparation is no longer current')
        }
        const { name } = this.reservation
        this.reservation = undefined
        const sender = new ZModemUpload(options)
        this.current = sender
        this.uploadCancelRequested = false
        try {
            const result = await sender.send(name, bytes)
            if (result.requiresClose) this.quarantined = true
            if (this.quarantined && result.status === 'success') {
                return { status: this.uploadCancelRequested ? 'cancelled' : 'failed', acknowledged: result.acknowledged, requiresClose: true, error: 'Upload ownership ended before finalization' }
            }
            return this.quarantined ? { ...result, requiresClose: true } : result
        } finally {
            this.current = undefined
            this.uploadCancelRequested = false
        }
    }
    async startZmodemBatchUpload (token: symbol, bytes: readonly Uint8Array[], options: ZModemUploadOptions): Promise<ZModemUploadResult> {
        if (!this.ownsZmodemBatchReservation(token) || this.reservation?.kind !== 'z-batch') throw new Error('ZMODEM batch preparation is no longer current')
        const entries = this.reservation.files
        if (!Array.isArray(bytes) || entries.length !== bytes.length || entries.some((entry, i) => !(bytes[i] instanceof Uint8Array) || bytes[i].length !== entry.size)) {
            throw new Error('ZMODEM batch files changed during preparation')
        }
        const files = entries.map((entry, i) => ({ name: entry.name, bytes: bytes[i] }))
        this.reservation = undefined
        const sender = new ZModemUpload(options)
        this.current = sender
        this.uploadCancelRequested = false
        try {
            const result = await sender.sendBatch(files)
            if (result.requiresClose) this.quarantined = true
            if (this.quarantined && result.status === 'success') {
                return { status: this.uploadCancelRequested ? 'cancelled' : 'failed', acknowledged: result.acknowledged, requiresClose: true, error: 'Upload ownership ended before finalization' }
            }
            return this.quarantined ? { ...result, requiresClose: true } : result
        } finally {
            this.current = undefined
            this.uploadCancelRequested = false
        }
    }
    async startYmodemReceive (token: symbol, options: YModemReceiveOptions): Promise<YModemReceiveResult> {
        if (!this.ownsYmodemReceiveReservation(token)) throw new Error('YMODEM receive preparation is no longer current')
        this.reservation = undefined
        const receiver = new YModemReceive(options)
        this.current = receiver
        this.receiveCancelRequested = false
        try {
            const result = await receiver.download()
            if (result.status === 'success' && this.quarantined) {
                result.bytes.fill(0)
                return { status: this.receiveCancelRequested ? 'cancelled' : 'failed', error: 'Receive ownership ended before finalization', requiresClose: true }
            }
            if (result.requiresClose) this.quarantined = true
            return result
        } finally {
            this.current = undefined
            this.receiveCancelRequested = false
        }
    }
    async startZmodemReceive (token: symbol, options: ZModemReceiveOptions): Promise<ZModemReceiveResult> {
        if (!this.ownsZmodemReceiveReservation(token)) throw new Error('ZMODEM receive preparation is no longer current')
        this.reservation = undefined
        const receiver = new ZModemReceive(options)
        this.current = receiver
        this.receiveCancelRequested = false
        try {
            const result = await receiver.download()
            if (result.status === 'success' && this.quarantined) {
                result.bytes.fill(0)
                return { status: this.receiveCancelRequested ? 'cancelled' : 'failed', error: 'Receive ownership ended before finalization', requiresClose: true }
            }
            if (result.requiresClose) this.quarantined = true
            return result
        } finally {
            this.current = undefined
            this.receiveCancelRequested = false
        }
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
        // Before confirmation, cancellation releases the pending lease only.
        if (this.reservation) {
            this.reservation = undefined
            return
        }
        if (this.current instanceof YModemUpload || this.current instanceof ZModemUpload) {
            this.uploadCancelRequested = true
            this.quarantined = true
        }
        // Local receive cancellation requires closing this native session.
        // Quarantine synchronously before any late RX callback can arrive.
        if (this.current instanceof XModemReceiver || this.current instanceof YModemReceive || this.current instanceof ZModemReceive) {
            this.receiveCancelRequested = true
            this.quarantined = true
        }
        this.current?.cancel()
    }
    disconnected (): void {
        this.reservation = undefined
        this.quarantined = true
        this.current?.disconnected()
    }
}
