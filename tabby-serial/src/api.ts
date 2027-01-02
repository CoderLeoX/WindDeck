import stripAnsi from 'strip-ansi'
import { SerialPortStream } from '@serialport/stream'
import { LogService, NotificationsService } from 'tabby-core'
import { Subject, Observable } from 'rxjs'
import { Injector, NgZone } from '@angular/core'
import { BaseSession, ConnectableTerminalProfile, InputProcessingOptions, InputProcessor, LoginScriptsOptions, SessionMiddleware, StreamProcessingOptions, TerminalStreamProcessor, UTF8SplitterMiddleware } from 'tabby-terminal'
import { SerialService } from './services/serial.service'
import type { SerialRecordingController, SerialRecordingSettings } from './serialRecording'
import { SerialXModemController } from './xmodemSession'
import type { XModemBlockSize, XModemMode, XModemResult } from './xmodemSender'
import type { XModemReceiveResult } from './xmodemReceiver'
import type { YModemUploadResult } from './ymodemUpload'
import type { YModemReceiveResult } from './ymodemReceive'
import type { ZModemReceiveResult } from './zmodemReceive'
import type { ZModemUploadResult, ZModemBatchEntry } from './zmodemUpload'
import { pendingWindowsClose } from './services/windowsBinding'
import { dispatchSerialReceiveChunk, SerialPayloadQueueGate, SerialQueueResult } from './serialPayload'

export interface SerialProfile extends ConnectableTerminalProfile {
    options: SerialProfileOptions
}

export interface SerialProfileOptions extends StreamProcessingOptions, LoginScriptsOptions {
    port: string
    baudrate: number | null
    databits: 5 | 6 | 7 | 8
    stopbits: 1 | 1.5 | 2
    parity: string
    rtscts: boolean
    xon: boolean
    xoff: boolean
    xany: boolean
    slowSend: boolean
    input: InputProcessingOptions,
    recording?: SerialRecordingSettings
}

export const BAUD_RATES = [
    110, 150, 300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, 1500000,
]

export interface SerialPortInfo {
    name: string
    description?: string
}

class SlowFeedMiddleware extends SessionMiddleware {
    feedFromTerminal (data: Buffer): void {
        for (const byte of data) {
            this.outputToSession.next(Buffer.from([byte]))
        }
    }
}

export interface SerialYmodemUploadLease {
    readonly baudRate: number
    isCurrent (): boolean
    release (): void
    send (bytes: Uint8Array, onProgress: (ack: number, total: number) => void): Promise<YModemUploadResult>
}

export interface SerialZmodemUploadLease {
    readonly baudRate: number
    isCurrent (): boolean
    release (): void
    send (bytes: Uint8Array, onProgress: (ack: number, total: number) => void): Promise<ZModemUploadResult>
}

export interface SerialZmodemBatchUploadLease {
    readonly baudRate: number
    isCurrent (): boolean
    release (): void
    send (bytes: readonly Uint8Array[], onProgress: (ack: number, total: number) => void): Promise<ZModemUploadResult>
}

export interface SerialYmodemReceiveLease {
    readonly baudRate: number
    isCurrent (): boolean
    release (): void
    receive (onProgress: (received: number, total: number) => void): Promise<YModemReceiveResult>
}

export interface SerialZmodemReceiveLease {
    readonly baudRate: number
    isCurrent (): boolean
    release (): void
    receive (onProgress: (received: number, total: number) => void): Promise<ZModemReceiveResult>
}

export class SerialSession extends BaseSession {
    serial: SerialPortStream|null = null
    open = false
    private opening?: Promise<void>
    private destruction?: Promise<void>
    private baudOperation?: Promise<void>
    private closingRequested = false
    private recording?: SerialRecordingController
    private protocolOwnedAtClose = false
    // Per native session. TX counts bytes submitted locally, not remote receipt.
    rxBytes = 0
    txQueuedBytes = 0
    private trafficRefresh?: ReturnType<typeof setTimeout>

    // Native callbacks may execute outside Angular. Coalesce refreshes rather
    // than triggering change detection for every RX chunk or protocol frame.
    private scheduleTrafficRefresh (): void {
        if (this.trafficRefresh || this.closingRequested) return
        this.trafficRefresh = setTimeout(() => {
            this.trafficRefresh = undefined
            if (!this.closingRequested) this.zone.run(() => undefined)
        }, 250)
    }

    resetTrafficCounters (): void {
        this.rxBytes = 0
        this.txQueuedBytes = 0
    }

    get serviceMessage$ (): Observable<string> { return this.serviceMessage }
    get receiveBytes$ (): Observable<Buffer> { return this.receiveBytes }
    private serviceMessage = new Subject<string>()
    private receiveBytes = new Subject<Buffer>()
    private streamProcessor: TerminalStreamProcessor
    private zone: NgZone
    private notifications: NotificationsService
    private serialService: SerialService
    private rxHexDumpEnabled = false
    private payloadQueueGate = new SerialPayloadQueueGate()
    private xmodem = new SerialXModemController()
    private readonly xmodemUnsafeTerminalMode: boolean
    get isTransferActive (): boolean { return this.xmodem.active }
    private clipboardPasteToken?: symbol

    /** Keep clipboard review and native file transfer ownership mutually exclusive. */
    tryReserveClipboardPaste (): (() => void) | null {
        if (this.clipboardPasteToken || this.xmodem.blocksOrdinaryInput || this.closingRequested || !this.open || !this.serial?.isOpen) return null
        const token = Symbol('serial clipboard paste')
        this.clipboardPasteToken = token
        return () => { if (this.clipboardPasteToken === token) this.clipboardPasteToken = undefined }
    }
    get ordinaryInputAvailable (): boolean {
        const options = this.profile.options
        return !this.xmodem.blocksOrdinaryInput && !this.closingRequested && !this.baudOperation && this.open && this.serial?.isOpen === true &&
            !this.xmodemUnsafeTerminalMode && !this.streamProcessor.blocksQuickCommands &&
            options.inputMode === null && options.inputNewlines === null && options.outputMode === null &&
            Array.isArray(options.scripts) && options.scripts.length === 0
    }


    constructor (injector: Injector, public profile: SerialProfile) {
        super(injector.get(LogService).create(`serial-${profile.options.port}`))
        this.serialService = injector.get(SerialService)

        this.zone = injector.get(NgZone)
        this.notifications = injector.get(NotificationsService)

        this.streamProcessor = new TerminalStreamProcessor(profile.options)
        this.middleware.push(this.streamProcessor)

        if (this.profile.options.slowSend) {
            this.middleware.unshift(new SlowFeedMiddleware())
        }

        this.middleware.push(new UTF8SplitterMiddleware())
        this.middleware.push(new InputProcessor(profile.options.input))

        this.xmodemUnsafeTerminalMode = !!(profile.options.inputMode?.startsWith('readline') || profile.options.scripts?.length)
        this.setLoginScriptsOptions(profile.options)
    }

    setRecordingController (recording: SerialRecordingController): void {
        this.recording = recording
    }

    private handleReceivedBytes (data: Buffer, receivedAt: Date): void {
        this.rxBytes += data.length
        this.scheduleTrafficRefresh()
        if (this.closingRequested) {
            this.recording?.append(data, this.protocolOwnedAtClose, receivedAt)
            return
        }
        const { protocol, ordinary } = this.xmodem.splitReceive(data)
        if (protocol.length) {
            this.recording?.append(protocol, true, receivedAt)
        }
        if (ordinary.length) {
            this.recording?.append(ordinary, false, receivedAt)
        }
        if (this.closingRequested || !ordinary.length) {
            return
        }
        dispatchSerialReceiveChunk(
            ordinary,
            this.rxHexDumpEnabled,
            copy => this.zone.run(() => this.receiveBytes.next(copy)),
            original => this.emitOutput(original, receivedAt.getTime()),
        )
    }

    start (): Promise<void> {
        if (this.closingRequested) {
            return Promise.reject(new Error('Serial connection cancelled'))
        }
        return this.opening ??= this.openSerial().catch(error => {
            this.logger.info('Serial open failed:', error instanceof Error ? error.message : String(error))
            throw error
        })
    }

    private async openSerial (): Promise<void> {
        if (!this.profile.options.port) {
            const ports = await this.serialService.listPorts(true)
            if (this.closingRequested) {
                return
            }
            if (!ports.length) {
                throw new Error('No serial ports available')
            }
            this.profile.options.port = ports[0].name
        }

        const configuredBaud: unknown = this.profile.options.baudrate
        const baudRate = typeof configuredBaud === 'number' ? configuredBaud :
            typeof configuredBaud === 'string' && /^\d+$/.test(configuredBaud.trim()) ? Number(configuredBaud) : NaN
        if (!Number.isSafeInteger(baudRate) || baudRate <= 0) {
            throw new Error('Serial baud rate must be a positive integer.')
        }
        // Recording admission is synchronous; do not insert a native-open scheduling gap.
        void this.recording?.prepareConnection(this.profile.options.recording, this.profile.name, this.profile.options.port).catch(error => this.notifications.error(String(error)))
        this.logger.info('Opening serial port at', baudRate, 'baud')
        const serial = this.serial = new SerialPortStream({
            binding: this.serialService.detectBinding(),
            path: this.profile.options.port,
            autoOpen: false,
            baudRate,
            dataBits: this.profile.options.databits,
            stopBits: this.profile.options.stopbits,
            parity: this.profile.options.parity,
            rtscts: this.profile.options.rtscts,
            xon: this.profile.options.xon,
            xoff: this.profile.options.xoff,
            xany: this.profile.options.xany,
        })
        serial.on('error', error => this.zone.run(() => {
            if (!this.closingRequested) {
                this.emitServiceMessage('Serial I/O failed: ' + error.message)
                this.notifications.error(error.message)
                void this.destroy().catch(() => undefined)
            }
        }))
        serial.on('drain', () => this.payloadQueueGate.onDrain())
        serial.on('close', disconnectError => {
            this.payloadQueueGate.onClose()
            if (!this.closingRequested) {
                this.emitServiceMessage(disconnectError ? 'Port disconnected: ' + disconnectError.message : 'Port closed')
                void this.destroy().catch(() => undefined)
            }
        })
        await new Promise<void>((resolve, reject) => {
            serial.open(error => this.zone.run(() => error ? reject(error) : resolve()))
        })
        if (this.closingRequested) {
            // destroy() waits for this promise before closing the late native handle.
            return
        }
        this.open = true
        setTimeout(() => {
            if (this.open && !this.closingRequested) {
                this.streamProcessor.start()
            }
        })

        serial.on('readable', () => {
            const data = serial.read() as Buffer|null
            if (data?.length) {
                // One receive timestamp for protocol and ordinary portions, before terminal middleware.
                this.handleReceivedBytes(data, new Date())
            }
        })

        serial.on('end', () => {
            this.logger.info('Shell session ended')
            if (this.open) {
                void this.destroy().catch(() => undefined)
            }
        })

        this.loginScriptProcessor?.executeUnconditionalScripts()
    }

    feedFromTerminal (data: Buffer): void {
        if (!this.closingRequested && this.xmodem.blocksOrdinaryInput && data.length === 1 && data[0] === 0x03) {
            // Ctrl+C is a local cancellation action, never a raw terminal byte
            // during transfer preparation or X/YMODEM. The lease owns cancellation.
            this.cancelXmodem()
            return
        }
        if (!this.xmodem.blocksOrdinaryInput && !this.closingRequested) {
            super.feedFromTerminal(data)
        }
    }

    write (data: Buffer): void {
        if (!this.xmodem.blocksOrdinaryInput && this.open && !this.closingRequested && this.serial?.isOpen) {
            this.serial.write(data)
            this.txQueuedBytes += data.length
            this.scheduleTrafficRefresh()
        }
    }

    /** Queue bytes in the active serial stream. A successful return means accepted by the local stream only. */
    queuePayload (payload: Buffer): SerialQueueResult {
        const serial = this.serial
        return this.payloadQueueGate.queue(!this.xmodem.blocksOrdinaryInput && this.open && !this.closingRequested && !!serial?.isOpen, payload, data => {
            const ready = serial!.write(data)
            this.txQueuedBytes += data.length
            this.scheduleTrafficRefresh()
            return ready
        })
    }

    private xmodemPort (): SerialPortStream {
        const serial = this.serial
        if (!this.open || this.closingRequested || !serial?.isOpen || this.baudRateChanging || this.clipboardPasteToken || this.xmodem.blocksOrdinaryInput) {
            throw new Error('The serial port is not available for transfer.')
        }
        if (serial.settings.dataBits !== 8 || serial.settings.xon || serial.settings.xoff || serial.settings.xany ||
            this.xmodemUnsafeTerminalMode || this.profile.options.inputMode?.startsWith('readline')) {
            throw new Error('Serial file transfer requires 8 data bits, software flow control off, and no readline mode or login scripts.')
        }
        return serial
    }

    private xmodemRaw (serial: SerialPortStream): (bytes: Uint8Array) => Promise<void> {
        return (bytes: Uint8Array) => new Promise<void>((resolve, reject) => {
            if (this.closingRequested || this.serial !== serial || !serial.isOpen) {
                reject(new Error('Serial port closed during transfer'))
                return
            }
            serial.write(Buffer.from(bytes), error => {
                if (error) {
                    reject(error)
                } else if (this.closingRequested || !serial.isOpen) {
                    reject(new Error('Serial port closed during transfer'))
                } else {
                    serial.drain(error => error ? reject(error) : resolve())
                }
            })
            this.txQueuedBytes += bytes.length
            this.scheduleTrafficRefresh()
        })
    }

    /** Transfer frames bypass terminal encodings and share the port exclusively. */
    async sendXmodem (data: Uint8Array, onProgress: (ack: number, total: number) => void, blockSize: XModemBlockSize = 128): Promise<XModemResult> {
        const serial = this.xmodemPort()
        if (blockSize === 1024 && serial.baudRate < 1200) {
            throw new Error('XMODEM-1K requires at least 1200 baud with the serial write deadline. Select 128-byte blocks at lower rates.')
        }
        const raw = this.xmodemRaw(serial)
        const result = await this.xmodem.start(data, {
            // Empty write callback is ordered behind previously queued normal writes.
            beforeFirstFrame: () => raw(new Uint8Array(0)),
            write: raw,
            blockSize,
            onProgress: (ack, total) => this.zone.run(() => onProgress(ack, total)),
        })
        if (result.requiresClose) {
            void this.destroy().catch(() => undefined)
        }
        return result
    }

    /** Capture the exact raw native port for an explicit file preparation. */
    private captureRawTransferPort (protocol = 'YMODEM'): { serial: SerialPortStream, baudRate: number, isCurrent: () => boolean } {
        if (!this.ordinaryInputAvailable) throw new Error(`${protocol} requires an available raw serial session`)
        const serial = this.xmodemPort(), path = serial.path, baudRate = serial.baudRate
        const profile = this.profile, options = profile.options
        const settings = () => [options.port, options.baudrate, options.databits, options.stopbits, options.parity,
            options.rtscts, options.xon, options.xoff, options.xany, options.slowSend]
        const configured = settings()
        if (serial.settings.parity !== 'none' || serial.settings.stopBits !== 1 || !Number.isSafeInteger(baudRate) || baudRate < 1200) {
            throw new Error(`${protocol} requires 8N1 and at least 1200 baud with the serial write deadline.`)
        }
        const isCurrent = () => this.serial === serial && this.profile === profile && this.profile.options === options &&
            settings().every((value, i) => value === configured[i]) &&
            this.open && serial.isOpen && !this.closingRequested && !this.baudRateChanging && serial.path === path && serial.baudRate === baudRate &&
            serial.settings.dataBits === 8 && serial.settings.parity === 'none' && serial.settings.stopBits === 1 && !serial.settings.xon && !serial.settings.xoff && !serial.settings.xany &&
            !this.xmodemUnsafeTerminalMode && !this.streamProcessor.blocksQuickCommands && options.inputMode === null && options.inputNewlines === null &&
            options.outputMode === null && Array.isArray(options.scripts) && options.scripts.length === 0
        return { serial, baudRate, isCurrent }
    }

    /** Preparation blocks competing TX but does not consume protocol-like RX
     * until explicit confirmation on the same native stream. */
    reserveYmodemUpload (name: string, size: number): SerialYmodemUploadLease {
        const target = this.captureRawTransferPort()
        const token = this.xmodem.reserveYmodem(name, size)
        const isCurrent = () => this.xmodem.ownsYmodemReservation(token) && target.isCurrent()
        const release = () => this.xmodem.releaseYmodemReservation(token)
        return {
            baudRate: target.baudRate, isCurrent, release,
            send: async (bytes, onProgress) => {
                if (!isCurrent() || bytes.length !== size) throw new Error('YMODEM file or session preparation changed')
                const raw = this.xmodemRaw(target.serial)
                const result = await this.xmodem.startYmodem(token, bytes, {
                    beforeFirstFrame: () => raw(new Uint8Array(0)),
                    write: raw,
                    onProgress: (ack, total) => this.zone.run(() => onProgress(ack, total)),
                })
                if (result.requiresClose) void this.destroy().catch(() => undefined)
                return result
            },
        }
    }

    reserveZmodemUpload (name: string, size: number): SerialZmodemUploadLease {
        const target = this.captureRawTransferPort('ZMODEM')
        const token = this.xmodem.reserveZmodemUpload(name, size)
        const isCurrent = () => this.xmodem.ownsZmodemReservation(token) && target.isCurrent()
        const release = () => this.xmodem.releaseZmodemReservation(token)
        return {
            baudRate: target.baudRate, isCurrent, release,
            send: async (bytes, onProgress) => {
                if (!isCurrent() || bytes.length !== size) throw new Error('ZMODEM file or session preparation changed')
                const raw = this.xmodemRaw(target.serial)
                const transportTimeoutMs = Math.max(15000, Math.ceil(2100 * 12 * 1000 / target.baudRate) + 5000)
                const result = await this.xmodem.startZmodemUpload(token, bytes, {
                    // Prior ordinary writes drain before the sender consumes a fresh ZRINIT.
                    beforeFirstFrame: () => raw(new Uint8Array(0)),
                    write: raw, transportTimeoutMs,
                    onProgress: (ack, total) => this.zone.run(() => onProgress(ack, total)),
                })
                if (result.requiresClose) void this.destroy().catch(() => undefined)
                return result
            },
        }
    }

    reserveZmodemBatchUpload (entries: readonly ZModemBatchEntry[]): SerialZmodemBatchUploadLease {
        const target = this.captureRawTransferPort('ZMODEM')
        const token = this.xmodem.reserveZmodemBatchUpload(entries)
        const isCurrent = () => this.xmodem.ownsZmodemBatchReservation(token) && target.isCurrent()
        const release = () => this.xmodem.releaseZmodemBatchReservation(token)
        return {
            baudRate: target.baudRate, isCurrent, release,
            send: async (bytes, onProgress) => {
                if (!isCurrent()) throw new Error('ZMODEM batch preparation changed')
                const raw = this.xmodemRaw(target.serial)
                const transportTimeoutMs = Math.max(15000, Math.ceil(2100 * 12 * 1000 / target.baudRate) + 5000)
                const result = await this.xmodem.startZmodemBatchUpload(token, bytes, {
                    beforeFirstFrame: () => raw(new Uint8Array(0)),
                    write: raw, transportTimeoutMs,
                    onProgress: (ack, total) => this.zone.run(() => onProgress(ack, total)),
                })
                if (result.requiresClose) void this.destroy().catch(() => undefined)
                return result
            },
        }
    }

    reserveYmodemReceive (): SerialYmodemReceiveLease {
        const target = this.captureRawTransferPort()
        const token = this.xmodem.reserveYmodemReceive()
        const isCurrent = () => this.xmodem.ownsYmodemReceiveReservation(token) && target.isCurrent()
        const release = () => this.xmodem.releaseYmodemReceiveReservation(token)
        return {
            baudRate: target.baudRate, isCurrent, release,
            receive: async onProgress => {
                if (!isCurrent()) throw new Error('YMODEM receive preparation changed')
                const raw = this.xmodemRaw(target.serial)
                const result = await this.xmodem.startYmodemReceive(token, {
                    // Drain previously queued ordinary writes before the initial C.
                    beforeInitialControl: () => raw(new Uint8Array(0)),
                    write: raw,
                    responseTimeoutMs: Math.max(10000, Math.ceil(1030 * 12 * 1000 / target.baudRate) + 5000),
                    onProgress: (received, total) => this.zone.run(() => onProgress(received, total)),
                })
                if (result.requiresClose) void this.destroy().catch(() => undefined)
                return result
            },
        }
    }

    reserveZmodemReceive (): SerialZmodemReceiveLease {
        const target = this.captureRawTransferPort('ZMODEM')
        const token = this.xmodem.reserveZmodemReceive()
        const isCurrent = () => this.xmodem.ownsZmodemReceiveReservation(token) && target.isCurrent()
        const release = () => this.xmodem.releaseZmodemReceiveReservation(token)
        return {
            baudRate: target.baudRate, isCurrent, release,
            receive: async onProgress => {
                if (!isCurrent()) throw new Error('ZMODEM receive preparation changed')
                const raw = this.xmodemRaw(target.serial)
                const result = await this.xmodem.startZmodemReceive(token, {
                    // Drain previously queued ordinary writes before the initial ZRINIT.
                    beforeInitialControl: () => raw(new Uint8Array(0)),
                    write: raw,
                    responseTimeoutMs: Math.max(10000, Math.ceil(2 * 1030 * 12 * 1000 / target.baudRate) + 5000),
                    onProgress: (received, total) => this.zone.run(() => onProgress(received, total)),
                })
                if (result.requiresClose) void this.destroy().catch(() => undefined)
                return result
            },
        }
    }

    async receiveXmodem (mode: XModemMode, onProgress: (paddedBytes: number) => void): Promise<XModemReceiveResult> {
        const serial = this.xmodemPort()
        if (!Number.isFinite(serial.baudRate) || serial.baudRate <= 0) throw new Error('Invalid live serial baud rate for receive')
        const result = await this.xmodem.receiveFile({
            write: this.xmodemRaw(serial),
            mode,
            // A 1K frame at a low baud rate must be allowed to arrive in full.
            responseTimeoutMs: Math.max(10000, Math.ceil(1030 * 12 * 1000 / serial.baudRate) + 5000),
            onProgress: bytes => this.zone.run(() => onProgress(bytes)),
        })
        if (result.status !== 'success' && result.requiresClose) {
            void this.destroy().catch(() => undefined)
        }
        return result
    }

    cancelXmodem (): void {
        this.xmodem.cancel()
    }

    setReceiveHexDump (enabled: boolean): void {
        this.rxHexDumpEnabled = enabled
    }

    get baudRateChanging (): boolean { return !!this.baudOperation }

    /** Track native baud changes so close/reopen cannot overtake SetCommState. */
    updateBaudRate (rate: number): Promise<void> {
        if (!Number.isSafeInteger(rate) || rate <= 0) {
            return Promise.reject(new Error('Serial baud rate must be a positive integer.'))
        }
        const serial = this.serial
        if (!this.open || this.closingRequested || !serial?.isOpen || this.baudOperation || this.xmodem.blocksOrdinaryInput) {
            return Promise.reject(new Error('Serial port is closed or changing baud rate.'))
        }
        const operation = new Promise<void>((resolve, reject) => {
            serial.update({ baudRate: rate }, error => error ? reject(error) : resolve())
        })
        this.baudOperation = operation
        const clear = () => {
            if (this.baudOperation === operation) {
                this.baudOperation = undefined
            }
        }
        void operation.then(clear, clear)
        return operation
    }

    destroy (): Promise<void> {
        if (!this.closingRequested) {
            this.protocolOwnedAtClose = this.xmodem.protocolOwnsReceive
        }
        this.closingRequested = true
        clearTimeout(this.trafficRefresh)
        this.trafficRefresh = undefined
        this.xmodem.disconnected()
        this.payloadQueueGate.onClose()
        return this.destruction ??= this.finishDestroy()
    }

    private async finishDestroy (): Promise<void> {
        // Neither an opening handle nor one already closing is safe to abandon.
        await this.opening?.catch(() => undefined)
        await this.baudOperation?.catch(() => undefined)
        let closeError: Error | undefined
        try {
            const serial = this.serial
            if (serial) {
                const pending = pendingWindowsClose(serial.port)
                if (pending) {
                    await pending
                } else if (serial.closing) {
                    await new Promise<void>((resolve, reject) => {
                        const onClose = () => {
                            serial.off('error', onError)
                            resolve()
                        }
                        const onError = (error: Error) => {
                            serial.off('close', onClose)
                            reject(error)
                        }
                        serial.once('close', onClose)
                        serial.once('error', onError)
                    })
                } else if (serial.isOpen) {
                    await new Promise<void>((resolve, reject) => {
                        serial.close(error => error ? reject(error) : resolve())
                    })
                }
            }
        } catch (error) {
            closeError = error
            this.notifications.error(`Serial close failed: ${error.message}`)
        }
        // Drain already-buffered Node bytes only; do not request a native read after close.
        const serial = this.serial
        if (!closeError && serial?.readableLength) {
            try {
                const data = serial.read(serial.readableLength) as Buffer|null
                if (data?.length) {
                    this.handleReceivedBytes(data, new Date())
                }
            } catch (error) {
                this.notifications.error('Serial buffered RX close failed: ' + String(error))
                closeError = error
            }
        }
        // A reconnect must not be held hostage by a slow log disk. Tab/window close
        // explicitly waits for flush+close before allowing window destruction.
        void this.recording?.flush()
        this.serviceMessage.complete()
        this.receiveBytes.complete()
        await super.destroy()
        if (closeError) {
            throw closeError
        }
    }

    // eslint-disable-next-line @typescript-eslint/no-empty-function, @typescript-eslint/explicit-module-boundary-types, @typescript-eslint/no-empty-function
    resize (_, __) {
        this.streamProcessor.resize()
    }

    kill (_?: string): void {
        void this.destroy().catch(() => undefined)
    }

    emitServiceMessage (msg: string): void {
        this.serviceMessage.next(msg)
        this.logger.info(stripAnsi(msg))
    }

    async getChildProcesses (): Promise<any[]> {
        return []
    }

    async gracefullyKillProcess (): Promise<void> {
        // BaseSession calls this after publishing closed; our native close is already settled.
        if (!this.closingRequested) {
            await this.destroy()
        }
    }

    supportsWorkingDirectory (): boolean {
        return false
    }

    async getWorkingDirectory (): Promise<string|null> {
        return null
    }
}
