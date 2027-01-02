/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import colors from 'ansi-colors'
import { Component, Injector, ViewChild } from '@angular/core'
import { Platform, ProfilesService, SelectorService, type ClosePreparationOwner, type WorkspaceConnectionPhase } from 'tabby-core'
import { BaseTerminalTabComponent, ConnectableTerminalTabComponent, formatSerialQuickCommandEndpoint, CurrentLogOpener, ManualRecordingStart } from 'tabby-terminal'
import { SerialService } from '../services/serial.service'
import { SerialRecordingPanelComponent } from './serialRecordingPanel.component'
import { recoverCH340 as recoverCH340Port } from '../services/ch340Recovery'
import { waitForSerialOperation } from '../services/serialDeadline'
import { SerialSession, BAUD_RATES, SerialProfile } from '../api'
import type { XModemBlockSize, XModemMode } from '../xmodemSender'
import { normalizeSerialRecordingSettings, SerialRecordingController, SerialRecordingClosePreparation } from '../serialRecording'
import { encodeTextPayload, parseHexPayload, SerialLineEnding, SerialRxHexCapture, splitPacedText } from '../serialPayload'

// Only keys physically born on the guarded YMODEM receive / ZMODEM upload launchers belong here.
// Native pickers may return focus to xterm before a held key is released.
const yReceiveHeldKeys = new Set<string>()
const yReceiveKeyTarget = new WeakMap<EventTarget, symbol>()
const yReceiveActivateOnRelease = new WeakSet<KeyboardEvent>()
let yReceivePending: { id: string, token: symbol }|undefined
const yReceiveUnmodified = (event: KeyboardEvent) => !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && !event.isComposing
const yReceiveKeyId = (event: KeyboardEvent) => event.code && event.code !== 'Unidentified' ? event.code : event.key
function invalidateYReceiveKey (): void { yReceivePending = undefined }
function guardYReceiveKey (event: KeyboardEvent): void {
    const id = yReceiveKeyId(event)
    if (!yReceiveHeldKeys.has(id)) return
    if (event.isTrusted && (event.type === 'keyup' || !event.repeat)) {
        const activate = event.type === 'keyup' && yReceiveUnmodified(event) && yReceiveHeldKeys.size === 1 && yReceivePending?.id === id &&
            event.target === document.activeElement && event.target instanceof HTMLButtonElement && event.target.isConnected && !event.target.disabled && yReceiveKeyTarget.get(event.target) === yReceivePending.token
        yReceiveHeldKeys.delete(id)
        invalidateYReceiveKey()
        if (!yReceiveHeldKeys.size) {
            document.removeEventListener('keydown', guardYReceiveKey, true)
            document.removeEventListener('keyup', guardYReceiveKey, true)
            document.removeEventListener('focusout', invalidateYReceiveKey, true)
            window.removeEventListener('blur', invalidateYReceiveKey, true)
        }
        if (event.type === 'keydown') return
        if (activate) {
            event.preventDefault()
            yReceiveActivateOnRelease.add(event)
            return
        }
    }
    event.preventDefault()
    event.stopImmediatePropagation()
}

/** @hidden */
@Component({
    selector: 'serial-tab',
    template: `${BaseTerminalTabComponent.template} ${require('./serialTab.component.pug')}`,
    styleUrls: ['./serialTab.component.scss', ...BaseTerminalTabComponent.styles],
    animations: BaseTerminalTabComponent.animations,
})
export class SerialTabComponent extends ConnectableTerminalTabComponent<SerialProfile> {
    session: SerialSession|null = null
    get quickCommandEndpoint (): string|null {
        return this.session?.serial?.isOpen ? formatSerialQuickCommandEndpoint(this.session.serial.path) : null
    }
    get canToggleLogBrowseMode (): boolean {
        return this.logBrowseMode || (super.canToggleLogBrowseMode && !this.xmodemBusy && !this.session?.isTransferActive && !this.changingBaud)
    }

    get canSendQuickCommand (): boolean {
        return super.canSendQuickCommand && this.session?.ordinaryInputAvailable === true &&
            !this.tabClosing && !this.changingBaud && !this.xmodemBusy && !this.recovering && !this.recoveryOperation && !this.pacedSending
    }
    Platform = Platform
    retryBaud: number|null = null
    private recovering = false
    private recoveryOperation?: Promise<boolean>
    private sessionGeneration = 0
    private pendingClose?: Promise<void>
    private tabClosing = false
    recordingPanelOpen = false
    get recordingAvailable ():boolean { return this.hostApp.platform!==Platform.Web }
    showRecordingPanel ():void { if(this.recordingAvailable&&!this.recordingClosingTab)this.recordingPanelOpen=true }
    recordingSettings = normalizeSerialRecordingSettings()
    private lastRecordingError: string|null = null
    readonly recording = new SerialRecordingController(status => this.zone.run(() => {
        if (status.state === 'failed' && status.error !== this.lastRecordingError) {
            this.lastRecordingError = status.error
            this.recordingPanelOpen = true
            this.notifications.error(status.error ?? 'Serial recording failed.')
        } else if (status.state === 'recording') {
            this.lastRecordingError = null
        }
    }))
    // The tab owns exactly one action pair. Both the menu and the panel use
    // this pair, so a concurrent Start cannot open a second native chooser.
    @ViewChild(SerialRecordingPanelComponent) private recordingPanel?: SerialRecordingPanelComponent
    readonly logOpener = new CurrentLogOpener(this.platform,()=>this.recordingClosingTab?undefined:this.recording,5000,()=>[this.session,this.profile,this.profile?.id,this.profile?.name])
    readonly logStarter = new ManualRecordingStart(this.platform,()=>{
        const session=this.session
        return this.recordingAvailable&&!this.recordingClosingTab&&session?.open&&!this.recordingPanel?.savingSettings?{
            recording:this.recording,session,profile:this.profile.name,profileId:this.profile.id,profileIdentity:this.profile,endpoint:this.profile.options.port,settings:this.recordingSettings,
        }:null
    },settings=>{this.recordingSettings=settings})
    get canStartRecording ():boolean {return this.recordingAvailable&&!!this.session?.open&&!this.recordingClosingTab&&this.recording.canStart&&!this.logStarter.pending&&!this.recordingPanel?.savingSettings}
    get openingCurrentLog ():boolean {return this.logOpener.opening}
    async startRecording ():Promise<void> {
        if(!this.canStartRecording)return
        this.logOpener.clearError()
        if(!await this.logStarter.start()&&this.logStarter.error&&this.logStarter.error!=='Log recording not started: no directory selected.'&&!this.recordingClosingTab)this.showRecordingPanel()
    }
    async stopRecording ():Promise<void> {await this.recording.stop()}
    async openCurrentLog ():Promise<void> {await this.logOpener.open();if(this.logOpener.error)this.showRecordingPanel()}
    async revealRawLog ():Promise<void> {await this.logOpener.revealRaw();if(this.logOpener.error)this.showRecordingPanel()}
    async openLogDirectory ():Promise<void> {await this.logOpener.openDirectory();if(this.logOpener.error)this.showRecordingPanel()}
    private recordingClose = new SerialRecordingClosePreparation(this.recording, {
        closeNative: async () => {
            this.tabClosing = true
            ++this.sessionGeneration
            this.isDisconnectedByHand = true
            this.stopSpinner()
            await this.awaitOperation(this.closeCurrentSession(), 'Serial close')
            if (this.recoveryOperation) {
                await this.awaitOperation(this.recoveryOperation, 'CH340 recovery')
            }
        },
        confirmIncomplete: async warning => {
            this.recordingPanelOpen = true
            const response = await this.platform.showMessageBox({
                type:'warning',
                message:'Serial recording is not fully verified.',
                detail:warning + '\nKeeping the tab open allows the writer to settle. Closing anyway may leave an incomplete log.',
                buttons:['Keep tab open','Close anyway (log may be incomplete)'],
                defaultId:0,cancelId:0,
            })
            return response.response === 1
        },
        cancelNotice: status => {
            this.recordingPanelOpen = true
            this.notifications.notice(status.state === 'recording'
                ? 'Close cancelled; recording retained. Reconnect only after native serial closure settles.'
                : 'Close cancelled; logging has stopped or is draining. Reconnect as needed and start recording manually. The interval cannot be backfilled.')
        },
        error: error => this.notifications.error(String(error)),
    })
    private finalDestroy?:Promise<void>
    get recordingClosingTab (): boolean { return this.tabClosing || this.recordingClose.pending }
    private operationTimeoutMs = 10000
    private changingBaud = false
    xmodemPanelOpen = false
    xmodemBlockSize: XModemBlockSize = 128
    xmodemReceiveMode: XModemMode = 'crc'
    xmodemSaving = false
    get xmodemReceiveAvailable (): boolean { return this.platform.supportsLocalFileBrowser }
    xmodemFile: File | null = null
    xmodemStatus = ''
    xmodemSent = 0
    xmodemTotal = 0
    private xmodemGeneration = 0
    private xmodemSession: SerialSession | null = null
    get xmodemBusy (): boolean { return !!this.xmodemSession }
    private serialClipboardPending = false

    /** Clipboard-origin control bytes must never act as transfer cancellation. */
    async paste (...args: Parameters<ConnectableTerminalTabComponent<SerialProfile>['paste']>): Promise<void> {
        if (this.serialClipboardPending || this.xmodemBusy || !this.session) return
        const release = this.session.tryReserveClipboardPaste()
        if (!release) return
        this.serialClipboardPending = true
        try { await super.paste(...args) } finally {
            this.serialClipboardPending = false
            release()
        }
    }
    get ymodemUploadAvailable (): boolean {
        return this.hasFocus && !!this.quickCommandEndpoint && !!this.session?.ordinaryInputAvailable && !!this.xmodemFile &&
            !this.serialClipboardPending && !this.xmodemBusy && !this.changingBaud && !this.tabClosing && !this.logBrowseMode && !this.alternateScreenActive && !this.recovering && !this.recoveryOperation
    }
    get zmodemUploadAvailable (): boolean { return this.ymodemUploadAvailable }
    get ymodemReceiveAvailable (): boolean {
        return this.platform.supportsLocalFileBrowser && this.hasFocus && !!this.quickCommandEndpoint && !!this.session?.ordinaryInputAvailable &&
            !this.serialClipboardPending && !this.xmodemBusy && !this.changingBaud && !this.tabClosing && !this.logBrowseMode && !this.alternateScreenActive && !this.recovering && !this.recoveryOperation
    }
    zmodemBatchFiles: File[] = []
    private activeBatchSelection?: File[]
    get zmodemBatchUploadAvailable (): boolean {
        return this.hasFocus && !!this.quickCommandEndpoint && !!this.session?.ordinaryInputAvailable &&
            this.zmodemBatchFiles.length >= 2 && !this.serialClipboardPending && !this.xmodemBusy && !this.changingBaud &&
            !this.tabClosing && !this.logBrowseMode && !this.alternateScreenActive && !this.recovering && !this.recoveryOperation
    }
    get zmodemReceiveAvailable (): boolean { return this.ymodemReceiveAvailable }
    payloadPanelOpen = false
    payloadMode: 'text'|'hex' = 'text'
    textPayload = ''
    hexPayload = ''
    lineEnding: SerialLineEnding = 'none'
    receiveHexDump = false
    rxHexCapture = new SerialRxHexCapture()
    payloadError: string|null = null
    payloadStatus: string|null = null
    pacedSendEnabled = false
    pacedIntervalMs = 100
    private pacedSend?: { session: SerialSession, generation: number, frames: Buffer[], interval: number, sent: number, bytes: number, timer?: ReturnType<typeof setTimeout> }
    get pacedSending (): boolean { return this.pacedSend !== undefined }

    cancelPacedSend (reason = 'Cancelled'): void {
        const state = this.pacedSend
        if (!state) return
        clearTimeout(state.timer)
        this.pacedSend = undefined
        this.payloadStatus = `${reason}: ${state.sent}/${state.frames.length} lines queued (${state.bytes} bytes). No more lines will be queued.`
    }

    override toggleLogBrowseMode (): void {
        super.toggleLogBrowseMode()
        if (this.logBrowseMode) this.cancelPacedSend('Browse mode entered')
    }

    override sendInput (data: string|Buffer): void {
        // A manual terminal command must not be interleaved with a later paced line.
        this.cancelPacedSend('Manual terminal input')
        super.sendInput(data)
    }

    private startPacedSend (): void {
        const session = this.session
        const interval = this.pacedIntervalMs
        if (!Number.isInteger(interval) || interval < 100 || interval > 10000) {
            this.payloadError = 'Choose a whole interval from 100 to 10000 ms.'
            return
        }
        if (!session?.ordinaryInputAvailable || this.tabClosing || this.changingBaud || this.xmodemBusy || this.recovering || this.logBrowseMode) {
            this.payloadError = 'Paced lines require a connected raw serial session with no conflicting terminal mode or transfer.'
            return
        }
        const plan = splitPacedText(this.textPayload, this.lineEnding)
        if (!plan.ok) { this.payloadError = plan.error; return }
        const state = { session, generation: this.sessionGeneration, frames: plan.frames, interval, sent: 0, bytes: 0, timer: undefined as ReturnType<typeof setTimeout>|undefined }
        this.pacedSend = state
        const step = () => {
            if (this.pacedSend !== state) return
            if (this.session !== session || this.sessionGeneration !== state.generation || !session.ordinaryInputAvailable ||
                this.tabClosing || this.changingBaud || this.xmodemBusy || this.recovering || this.logBrowseMode) {
                this.cancelPacedSend('Serial session or mode changed')
                return
            }
            const frame = state.frames[state.sent]
            const queued = session.queuePayload(frame)
            if (!queued.accepted) { this.cancelPacedSend('Serial queue unavailable'); return }
            ++state.sent
            state.bytes += frame.length
            if (state.sent === state.frames.length) {
                this.pacedSend = undefined
                this.payloadStatus = `Queued ${state.sent} lines (${state.bytes} bytes). Remote receipt is not verified.`
                return
            }
            if (queued.backpressured) { this.cancelPacedSend('Serial buffer draining'); return }
            this.payloadStatus = `Queued ${state.sent}/${state.frames.length} lines (${state.bytes} bytes)…`
            state.timer = setTimeout(() => this.zone.run(step), state.interval)
        }
        step()
    }

    get serialLineSettings (): string {
        const native = this.session?.serial
        const options = this.profile.options
        const parity = native?.settings.parity ?? options.parity
        const flow = [
            (native?.settings.rtscts ?? options.rtscts) ? 'RTS/CTS' : '',
            (native?.settings.xon ?? options.xon) || (native?.settings.xoff ?? options.xoff) ? 'XON/XOFF' : '',
            (native?.settings.xany ?? options.xany) ? 'XANY' : '',
        ].filter(Boolean).join(' + ') || 'No flow control'
        return `${native?.baudRate ?? options.baudrate} · ${native?.settings.dataBits ?? options.databits}${parity?.[0]?.toUpperCase() ?? '?'}${native?.settings.stopBits ?? options.stopbits} · ${flow}`
    }

    resetTrafficCounters (): void {
        this.session?.resetTrafficCounters()
    }

    clearRxHex (): void {
        this.rxHexCapture.reset()
    }

    // eslint-disable-next-line @typescript-eslint/no-useless-constructor
    constructor (
        injector: Injector,
        private selector: SelectorService,
    ) {
        super(injector)
        this.enableToolbar = true
    }

    ngOnInit () {
        this.recordingSettings = normalizeSerialRecordingSettings(this.profile.options.recording)
        this.subscribeUntilDestroyed(this.hotkeys.hotkey$, hotkey => {
            if (!this.hasFocus) {
                return
            }
            switch (hotkey) {
                case 'home':
                    this.sendNavigationHotkey('\x1b[H' )
                    break
                case 'end':
                    this.sendNavigationHotkey('\x1b[F' )
                    break
            }
        })

        super.ngOnInit()

        setImmediate(() => {
            this.setTitle(this.profile.name)
        })
    }

    private awaitOperation<T> (operation: Promise<T>, name: string): Promise<T> {
        return waitForSerialOperation(operation, this.operationTimeoutMs,
            `${name} did not complete. The port remains reserved until native I/O finishes; do not force another connection.`)
    }

    private closeCurrentSession (): Promise<void> {
        this.cancelPacedSend('Serial connection changing')
        this.zmodemBatchFiles = []
        const session = this.session
        if (session) {
            // Detach old callbacks before close: they must not clear a new session.
            this.setSession(null)
            const closing = session.destroy()
            this.pendingClose = closing
            const clear = () => {
                if (this.pendingClose === closing) {
                    this.pendingClose = undefined
                }
            }
            void closing.then(clear, clear)
        }
        return this.pendingClose ?? Promise.resolve()
    }

    protected get workspaceConnectionBlocked (): WorkspaceConnectionPhase|null {
        if (this.recordingClosingTab || this.pendingClose) { return 'Closing' }
        if (this.recovering || this.recoveryOperation) { return 'Recovering' }
        if (this.changingBaud || this.xmodemBusy || this.session?.isTransferActive ||
            this.session?.middleware.blocksQuickCommands) { return 'Transfer or I/O busy' }
        return null
    }

    protected get workspacePaneEmergencyDisconnectAllowed (): boolean {
        // Local Disconnect explicitly aborts XMODEM through disconnect() and
        // the existing native close path. Global shortcuts remain blocked.
        return !this.changingBaud && !!(this.xmodemBusy || this.session?.isTransferActive)
    }

    protected get workspaceConnectionLive (): boolean {
        return this.session?.open === true && this.session.serial?.isOpen === true
    }

    protected get workspaceConnectionRecoverySuggested (): boolean {
        return !this.workspaceConnectionLive && this.retryBaud !== null
    }

    async initializeSession (): Promise<void> {
        await this.trackWorkspaceConnectionInitialization(() => this.initializeSerialSession())
    }

    private async initializeSerialSession (): Promise<void> {
        const generation = ++this.sessionGeneration
        this.retryBaud = null
        if (this.tabClosing) {
            return
        }
        try {
            await this.awaitOperation(this.closeCurrentSession(), 'Serial close')
            if (this.recoveryOperation) {
                await this.awaitOperation(this.recoveryOperation, 'CH340 recovery')
            }
        } catch (error) {
            if (generation === this.sessionGeneration && !this.tabClosing) {
                this.stopSpinner()
                this.write(colors.red(error.message) + '\r\n')
                this.offerReconnection()
            }
            return
        }
        if (generation !== this.sessionGeneration || this.tabClosing) {
            return
        }
        await super.initializeSession()
        if (generation !== this.sessionGeneration || this.tabClosing) {
            return
        }
        this.payloadStatus = null
        this.payloadError = null
        this.rxHexCapture.reset()
        this.xmodemBlockSize = 128
        const session = new SerialSession(this.injector, this.profile)
        if (this.hostApp.platform !== Platform.Web) {
            session.setRecordingController(this.recording)
        }
        this.setSession(session)
        session.setReceiveHexDump(this.receiveHexDump)
        this.startSpinner(this.translate.instant(_('Connecting')))
        try {
            await this.awaitOperation(session.start(), 'Serial open')
            if (generation !== this.sessionGeneration || this.session !== session || !session.open) {
                return
            }
            this.stopSpinner()
            session.emitServiceMessage(this.translate.instant(_('Port opened')))
            session.resize(this.size.columns, this.size.rows)
        } catch (error) {
            if (generation !== this.sessionGeneration || this.session !== session) {
                return
            }
            this.stopSpinner()
            if (typeof process !== 'undefined' && process.platform === 'win32' && /SetCommState.*code 31\b/.test(error.message)) {
                const rate = Number(this.profile.options.baudrate)
                this.retryBaud = rate === 9600 ? 115200 : 9600
            }
            this.write(colors.black.bgRed(' X ') + ' ' + colors.red(error.message) + '\r\n')
            // Even if native open never returns, cancel it and retain the cleanup promise.
            // The UI can offer reconnect, but a new connection cannot pass this lease.
            void this.closeCurrentSession().catch(() => undefined)
            if (generation === this.sessionGeneration && !this.tabClosing) {
                this.offerReconnection()
            }
        }
    }

    async reconnect (): Promise<void> {
        if (this.tabClosing) {
            return
        }
        this.frontend?.resetTerminalModes()
        this.profile = this.injector.get(ProfilesService).refreshConfigProxyForProfile(this.profile)
        const opening = this.initializeSession()
        const generation = this.sessionGeneration
        await opening
        if (generation !== this.sessionGeneration || this.tabClosing) {
            return
        }
        if (this.profile.clearServiceMessagesOnConnect && this.session?.open) {
            this.frontend?.clear()
        }
        this.session?.releaseInitialDataBuffer()
    }

    async disconnect (): Promise<void> {
        const generation = ++this.sessionGeneration
        this.retryBaud = null
        this.isDisconnectedByHand = true
        this.stopSpinner()
        try {
            await this.awaitOperation(this.closeCurrentSession(), 'Serial close')
            if (this.recoveryOperation) {
                await this.awaitOperation(this.recoveryOperation, 'CH340 recovery')
            }
        } catch (error) {
            if (generation === this.sessionGeneration && this.frontend && !this.tabClosing) {
                this.write(colors.red(error.message) + '\r\n')
            }
        }
        if (generation === this.sessionGeneration && !this.tabClosing && this.frontend) {
            this.frontend.resetTerminalModes()
            this.offerReconnection()
        }
    }

    prepareForClose (owner: ClosePreparationOwner): Promise<boolean> {
        if(!this.recordingClose.pending){this.logStarter.cancelPending();this.logOpener.cancelPending()}
        this.cancelPacedSend('Tab closing')
        return this.recordingClose.prepare(owner)
    }

    cancelPreparedClose (owner: ClosePreparationOwner): void {
        if (this.recordingClose.cancel(owner)) {
            this.tabClosing = false
        }
    }

    async destroy (_skipDestroyedEvent = false, owner?: ClosePreparationOwner): Promise<void> {
        if (this.finalDestroy) {
            return this.finalDestroy
        }
        const token = owner ?? {}
        // A raw/direct destroy cannot hijack a prepared leaf owned by a
        // different close transaction. Only that transaction may commit.
        if (this.recordingClose.pending && !this.recordingClose.owns(token)) {
            return
        }
        this.tabClosing = true
        ++this.sessionGeneration
        this.isDisconnectedByHand = true
        this.finalDestroy = Promise.resolve().then(async () => {
            if (!await this.prepareForClose(token)) {
                this.cancelPreparedClose(token)
                this.finalDestroy = undefined
                return
            }
            const closing = this.closeCurrentSession()
            void this.awaitOperation(closing, 'Serial close').catch(error => this.notifications.error(error.message))
            this.logStarter.destroy()
            this.logOpener.destroy()
            const logClose = this.recording.dispose()
            if (!this.recordingClose.forceClose) {
                await logClose
            }
            await super.destroy()
        })
        return this.finalDestroy
    }

    // Explicit recovery only. Do not transmit or run login scripts at the temporary rate.
    async recoverCH340 (): Promise<void> {
        const baudRate = this.retryBaud
        if (this.hostApp.platform !== Platform.Windows || !baudRate || this.recovering || this.recoveryOperation || this.session?.open || this.tabClosing) {
            return
        }
        this.recovering = true
        this.retryBaud = null
        const generation = ++this.sessionGeneration
        const path = this.profile.options.port
        const targetRate = Number(this.profile.options.baudrate)
        const isCurrent = () => generation === this.sessionGeneration && this.profile.options.port === path &&
            Number(this.profile.options.baudrate) === targetRate && !!this.frontend && !this.tabClosing
        let recovered = false
        try {
            await this.awaitOperation(this.closeCurrentSession(), 'Serial close')
            if (!isCurrent()) {
                return
            }
            const binding = this.injector.get(SerialService).detectBinding()
            const operation = recoverCH340Port(binding, { path, baudRate: targetRate }, isCurrent)
            this.recoveryOperation = operation
            const clear = () => {
                if (this.recoveryOperation === operation) {
                    this.recoveryOperation = undefined
                }
            }
            void operation.then(clear, clear)
            recovered = await this.awaitOperation(operation, 'CH340 recovery')
        } catch (error) {
            if (isCurrent()) {
                ++this.sessionGeneration // Cancel late recovery without releasing its native handle.
                this.write(colors.red(error.message) + '\r\n')
                this.retryBaud = baudRate
            }
        } finally {
            this.recovering = false
        }
        if (recovered && isCurrent()) {
            await this.reconnect()
        }
    }

    protected attachSessionHandlers () {
        this.attachSessionHandler(this.session!.receiveBytes$, bytes => this.rxHexCapture.append(bytes))
        this.attachSessionHandler(this.session!.serviceMessage$, msg => {
            this.write(`\r\n${colors.black.bgWhite(' Serial ')} ${msg}\r\n`)
            this.session?.resize(this.size.columns, this.size.rows)
        })
        super.attachSessionHandlers()
    }

    protected onSessionDestroyed (): void {
        if (this.pacedSending) this.cancelPacedSend('Serial disconnected')
        else this.payloadStatus = null
        if (this.frontend) {
            // Session was closed abruptly
            this.write('\r\n' + colors.black.bgWhite(' SERIAL ') + ` session closed\r\n`)

            super.onSessionDestroyed()
        }
    }

    async changeBaudRate () {
        this.cancelPacedSend('Baud change')
        if (this.changingBaud || this.xmodemBusy || this.session?.isTransferActive) {
            return
        }
        this.changingBaud = true
        const generation = this.sessionGeneration
        const session = this.session
        try {
            const rate = await this.selector.show(
                this.translate.instant(_('Baud rate')),
                BAUD_RATES.map(x => ({
                    name: x.toString(), result: x, weight: x,
                })),
            )
            if (!this.tabClosing && generation === this.sessionGeneration && this.session === session && session?.open && session.serial?.isOpen && !session.isTransferActive) {
                const update = session.updateBaudRate(rate)
                try {
                    await this.awaitOperation(update, 'Serial baud rate change')
                    if (generation === this.sessionGeneration && this.session === session && !this.tabClosing && session.open) {
                        this.profile.options.baudrate = rate
                    }
                } catch (error) {
                    if (generation === this.sessionGeneration && this.session === session && !this.tabClosing) {
                        this.write(colors.red(error.message) + '\r\n')
                        // If this was a deadline, the late SetCommState might still change
                        // the live rate. Disconnect safely, retaining the native operation.
                        if (error.message.startsWith('Serial baud rate change did not complete')) {
                            ++this.sessionGeneration
                            void this.closeCurrentSession().catch(() => undefined)
                            this.offerReconnection()
                        }
                    }
                }
            }
        } finally {
            this.changingBaud = false
        }
    }

    chooseXmodemFile (event: Event): void {
        const input = event.target as HTMLInputElement
        if (this.xmodemBusy) return
        const file = input.files?.[0] ?? null
        this.xmodemFile = file && file.size > 0 && file.size <= 64 * 1024 * 1024 ? file : null
        this.xmodemStatus = file && !this.xmodemFile ? 'Choose a non-empty file up to 64 MiB.' : ''
    }

    chooseZmodemBatchFiles (event: Event): void {
        const input = event.target as HTMLInputElement
        if (this.xmodemBusy) return
        const files = Array.from(input.files ?? [])
        input.value = '' // Explicit list below; permits selecting the same file set again.
        const valid = files.length >= 2 && files.length <= 16 &&
            files.every(file => Number.isSafeInteger(file.size) && file.size > 0) &&
            files.reduce((total, file) => total + file.size, 0) <= 64 * 1024 * 1024
        this.zmodemBatchFiles = valid ? files : []
        this.xmodemStatus = !valid && files.length ? 'Select 2 to 16 non-empty files totalling up to 64 MiB.' : ''
    }

    async startXmodem (): Promise<void> {
        const session = this.session
        const file = this.xmodemFile
        const generation = this.sessionGeneration
        if (!session?.open || !file || this.serialClipboardPending || this.xmodemBusy || this.changingBaud || this.tabClosing || this.logBrowseMode) return
        this.cancelPacedSend('XMODEM starting')
        this.xmodemSession = session
        const transferGeneration = ++this.xmodemGeneration
        const blockSize = this.xmodemBlockSize === 1024 ? 1024 : 128
        this.xmodemSent = 0
        this.xmodemTotal = file.size
        this.xmodemStatus = 'Reading file…'
        const current = () => !this.tabClosing && generation === this.sessionGeneration && this.session === session && this.xmodemSession === session && this.xmodemGeneration === transferGeneration
        try {
            const bytes = new Uint8Array(await file.arrayBuffer())
            if (!current() || !session.open) return
            if (bytes.length !== file.size) throw new Error('File size changed while reading.')
            this.xmodemStatus = 'Waiting for receiver (C or NAK)…'
            const result = await session.sendXmodem(bytes, ack => {
                if (current()) {
                    this.xmodemSent = ack
                    this.xmodemStatus = 'Sending (only acknowledged data counted)…'
                }
            }, blockSize)
            if (current()) {
                this.xmodemStatus = result.status === 'success' ? 'Transfer acknowledged by receiver.'
                    : result.status + ': ' + (result.error ?? '') +
                    (blockSize === 1024 && result.status === 'failed' ? ' Restart the receiver and select 128-byte blocks if 1K is unsupported.' : '')
            }
        } catch (error) {
            if (current()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            if (this.xmodemSession === session && this.xmodemGeneration === transferGeneration) {
                this.xmodemSession = null
                this.xmodemBlockSize = 128
            }
        }
    }

    async startYmodemUpload (): Promise<void> {
        const session = this.session, file = this.xmodemFile, endpoint = this.quickCommandEndpoint
        if (!session || !file || !endpoint || !this.ymodemUploadAvailable) return
        const generation = this.sessionGeneration, safety = this.inputSafetyGeneration
        const name = file.name, size = file.size
        this.cancelPacedSend('YMODEM preparing')
        this.xmodemSession = session
        const operation = ++this.xmodemGeneration
        this.xmodemSent = 0
        this.xmodemTotal = size
        this.xmodemStatus = 'Preparing YMODEM file…'
        const ownsUI = () => !this.tabClosing && this.xmodemSession === session && this.xmodemGeneration === operation
        const ownsSession = () => ownsUI() && this.session === session && this.sessionGeneration === generation && this.quickCommandEndpoint === endpoint && session.open
        let lease: ReturnType<SerialSession['reserveYmodemUpload']> | undefined
        let bytes: Uint8Array | undefined
        let invalidated = false, armed = false
        // Native dialog focus changes do not blur the active pane; switching
        // panes, even away then back, permanently invalidates preparation.
        const blur = this.blurred$.subscribe(() => { if (!armed) { invalidated = true; lease?.release() } })
        const canArm = () => ownsSession() && this.hasFocus && !invalidated && !this.logBrowseMode && !this.alternateScreenActive &&
            this.inputSafetyGeneration === safety && this.xmodemFile === file && file.name === name && file.size === size && lease?.isCurrent() === true
        try {
            lease = session.reserveYmodemUpload(name, size)
            // Own a private snapshot even if a caller-provided File-like object
            // retains or mutates its ArrayBuffer after this read.
            bytes = Uint8Array.from(new Uint8Array(await file.arrayBuffer()))
            if (!canArm()) { if (ownsUI()) this.xmodemStatus = 'YMODEM preparation cancelled; no bytes sent.'; return }
            if (bytes.length !== size) throw new Error('Selected file size changed while reading.')
            // A confirmed hash identifies the immutable snapshot, not a path
            // that could be changed/re-read after confirmation.
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
            if (!canArm()) { if (ownsUI()) this.xmodemStatus = 'YMODEM preparation cancelled; no bytes sent.'; return }
            const confirmation = await this.platform.showMessageBox({
                type: 'warning', message: 'Upload one file over YMODEM?',
                detail: `Session: ${endpoint} at ${lease.baudRate} baud
Upload file: ${name} (${size} bytes)
SHA-256: ${hash}
Mode: YMODEM CRC, single file. Start the remote receiver manually before sending. No boot or flash command is sent. Cancelling an active transfer closes this serial session; the receiver may retain a partial file.`,
                buttons: ['Cancel', 'Upload'], defaultId: 0, cancelId: 0,
            })
            if (!canArm() || confirmation.response !== 1) {
                if (ownsUI()) this.xmodemStatus = 'YMODEM upload cancelled; no bytes sent.'
                return
            }
            // No await between final target validation and the synchronous
            // reservation-to-transfer transition of the same native stream.
            armed = true
            this.xmodemStatus = 'Waiting for YMODEM CRC receiver…'
            const result = await lease.send(bytes, ack => {
                if (ownsSession()) { this.xmodemSent = ack; this.xmodemStatus = 'YMODEM uploading (acknowledged data)…' }
            })
            if (ownsUI()) {
                this.xmodemSent = result.acknowledged
                this.xmodemStatus = result.status === 'success' ? (ownsSession() ? 'YMODEM upload acknowledged by receiver.' : 'Upload interrupted; verify the remote file before retrying.')
                    : result.status + ': ' + (result.error ?? '') + (result.requiresClose ? ' Reconnect and verify the remote file before retrying.' : '')
            }
        } catch (error) {
            if (ownsUI()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            blur.unsubscribe()
            lease?.release()
            bytes?.fill(0)
            if (this.xmodemSession === session && this.xmodemGeneration === operation) this.xmodemSession = null
        }
    }

    async startZmodemUpload (): Promise<void> {
        const session = this.session, file = this.xmodemFile, endpoint = this.quickCommandEndpoint
        if (!session || !file || !endpoint || !this.zmodemUploadAvailable) return
        const generation = this.sessionGeneration, safety = this.inputSafetyGeneration
        const name = file.name, size = file.size
        this.cancelPacedSend('ZMODEM preparing')
        this.xmodemSession = session
        const operation = ++this.xmodemGeneration
        this.xmodemSent = 0
        this.xmodemTotal = size
        this.xmodemStatus = 'Preparing ZMODEM file…'
        const ownsUI = () => !this.tabClosing && this.xmodemSession === session && this.xmodemGeneration === operation
        const ownsSession = () => ownsUI() && this.session === session && this.sessionGeneration === generation && this.quickCommandEndpoint === endpoint && session.open
        let lease: ReturnType<SerialSession['reserveZmodemUpload']> | undefined
        let bytes: Uint8Array | undefined
        let invalidated = false, armed = false
        // Native dialog focus changes do not blur the active pane; switching
        // panes, even away then back, permanently invalidates preparation.
        const blur = this.blurred$.subscribe(() => { if (!armed) { invalidated = true; lease?.release() } })
        const canArm = () => ownsSession() && this.hasFocus && !invalidated && !this.logBrowseMode && !this.alternateScreenActive &&
            this.inputSafetyGeneration === safety && this.xmodemFile === file && file.name === name && file.size === size && lease?.isCurrent() === true
        try {
            lease = session.reserveZmodemUpload(name, size)
            // Own a private snapshot even if a caller-provided File-like object
            // retains or mutates its ArrayBuffer after this read.
            const buffer = await file.arrayBuffer()
            if (buffer.byteLength !== size) throw new Error('Selected file size changed while reading.')
            if (!canArm()) { if (ownsUI()) this.xmodemStatus = 'ZMODEM preparation cancelled; no bytes sent.'; return }
            bytes = Uint8Array.from(new Uint8Array(buffer))
            if (!canArm()) { if (ownsUI()) this.xmodemStatus = 'ZMODEM preparation cancelled; no bytes sent.'; return }
            // A confirmed hash identifies the immutable snapshot, not a path
            // that could be changed/re-read after confirmation.
            const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
            if (!canArm()) { if (ownsUI()) this.xmodemStatus = 'ZMODEM preparation cancelled; no bytes sent.'; return }
            const confirmation = await this.platform.showMessageBox({
                type: 'warning', message: 'Upload one file over ZMODEM?',
                detail: `Session: ${endpoint} at ${lease.baudRate} baud
Upload file: ${name} (${size} bytes)
SHA-256: ${hash}
Mode: ZMODEM CRC16/32, segmented single file (1 byte to 64 MiB, maximum 2 hours). Start a compatible remote receiver manually. This never runs a shell or boot command and does not automatically start the remote receiver. Existing-file protection is requested, but the remote receiver controls its filesystem. Cancelling or uncertain completion closes this serial session; the remote receiver may retain a partial or complete file.`,
                buttons: ['Cancel', 'Upload'], defaultId: 0, cancelId: 0,
            })
            if (!canArm() || confirmation.response !== 1) {
                if (ownsUI()) this.xmodemStatus = 'ZMODEM upload cancelled; no bytes sent.'
                return
            }
            // No await between final target validation and the synchronous
            // reservation-to-transfer transition of the same native stream.
            armed = true
            this.xmodemStatus = 'Waiting for a fresh ZMODEM receiver…'
            const result = await lease.send(bytes, ack => {
                if (ownsSession()) { this.xmodemSent = ack; this.xmodemStatus = 'ZMODEM uploading (acknowledged data)…' }
            })
            if (ownsUI()) {
                this.xmodemSent = result.acknowledged
                this.xmodemStatus = result.status === 'success' ? (ownsSession() ? 'ZMODEM upload acknowledged by receiver.' : 'Upload interrupted; verify the remote file before retrying.')
                    : result.status + ': ' + (result.error ?? '') + (result.requiresClose ? ' Reconnect and verify the remote file before retrying.' : '')
            }
        } catch (error) {
            if (ownsUI()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            blur.unsubscribe()
            lease?.release()
            bytes?.fill(0)
            if (this.xmodemSession === session && this.xmodemGeneration === operation) this.xmodemSession = null
        }
    }

    async startZmodemBatchUpload (): Promise<void> {
        const session = this.session, endpoint = this.quickCommandEndpoint, selection = this.zmodemBatchFiles
        if (!session || !endpoint || !this.zmodemBatchUploadAvailable) return
        const generation = this.sessionGeneration, safety = this.inputSafetyGeneration
        const files = selection.map(file => ({ file, name: file.name, size: file.size, lastModified: file.lastModified }))
        this.cancelPacedSend('ZMODEM batch preparing')
        this.activeBatchSelection = selection
        this.xmodemSession = session
        const operation = ++this.xmodemGeneration
        this.xmodemSent = 0
        const total = files.reduce((n, file) => n + file.size, 0)
        this.xmodemTotal = total
        this.xmodemStatus = 'Preparing ZMODEM batch…'
        const ownsUI = () => !this.tabClosing && this.xmodemSession === session && this.xmodemGeneration === operation
        const ownsSession = () => ownsUI() && this.session === session && this.sessionGeneration === generation && this.quickCommandEndpoint === endpoint && session.open
        let lease: ReturnType<SerialSession['reserveZmodemBatchUpload']> | undefined
        const snapshots: Uint8Array[] = [], fingerprints: string[] = []
        let invalidated = false, armed = false
        const clearSelection = () => { if (this.zmodemBatchFiles === selection) this.zmodemBatchFiles = [] }
        const blur = this.blurred$.subscribe(() => {
            invalidated = true
            clearSelection()
            if (!armed) lease?.release()
            else session.cancelXmodem()
        })
        const canArm = () => ownsSession() && this.hasFocus && !invalidated && !this.logBrowseMode && !this.alternateScreenActive &&
            this.inputSafetyGeneration === safety && this.zmodemBatchFiles === selection && selection.length === files.length &&
            files.every((entry, i) => selection[i] === entry.file && entry.file.name === entry.name &&
                entry.file.size === entry.size && entry.file.lastModified === entry.lastModified) && lease?.isCurrent() === true
        const cancelled = () => { if (ownsUI()) this.xmodemStatus = 'ZMODEM batch cancelled; no bytes sent.' }
        try {
            // Reservation validates safe unique names, exact sizes and aggregate limit before reads.
            lease = session.reserveZmodemBatchUpload(files.map(({ name, size }) => ({ name, size })))
            for (const entry of files) {
                const buffer = await entry.file.arrayBuffer()
                if (!canArm()) { cancelled(); return }
                if (buffer.byteLength !== entry.size) throw new Error('Selected file size changed while reading.')
                const bytes = Uint8Array.from(new Uint8Array(buffer))
                snapshots.push(bytes)
                const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('')
                if (!canArm()) { cancelled(); return }
                fingerprints.push(hash)
            }
            // One digest binds ordered names, sizes and private immutable file bytes.
            const manifest = files.map((file, i) => [file.name, file.size, fingerprints[i]])
            const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(manifest)))), b => b.toString(16).padStart(2, '0')).join('')
            if (!canArm()) { cancelled(); return }
            const confirmation = await this.platform.showMessageBox({
                type: 'warning', message: 'Upload selected files over ZMODEM?',
                detail: `Session: ${endpoint} at ${lease.baudRate} baud
Files: ${files.length}, ${total} bytes
${files.map(file => file.name + ' (' + file.size + ' bytes)').join('\n')}
Batch SHA-256: ${digest}
Mode: ZMODEM CRC16/32, one explicit batch, maximum 2 hours. Start a compatible receiver manually. No shell or boot command will be sent. Existing-file protection is requested, but the remote receiver controls its filesystem. Refusal, cancellation or uncertain completion stops the remaining queue and closes this serial session; completed or partial remote files may remain.`,
                buttons: ['Cancel', 'Upload batch'], defaultId: 0, cancelId: 0,
            })
            if (!canArm() || confirmation.response !== 1) { cancelled(); return }
            // Final validation directly precedes synchronous transfer lease transition.
            armed = true
            this.xmodemStatus = 'Waiting for a fresh ZMODEM receiver…'
            const result = await lease.send(snapshots, ack => {
                if (ownsSession()) { this.xmodemSent = ack; this.xmodemStatus = 'ZMODEM batch uploading (acknowledged data)…' }
            })
            if (ownsUI()) {
                this.xmodemSent = result.acknowledged
                this.xmodemStatus = result.status === 'success' ? (ownsSession() ? 'ZMODEM batch acknowledged by receiver.' : 'Upload interrupted; verify the remote files before retrying.')
                    : result.status + ': ' + (result.error ?? '') + (result.requiresClose ? ' Queue stopped. Reconnect and verify remote files before retrying.' : '')
            }
        } catch (error) {
            if (ownsUI()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            blur.unsubscribe(); lease?.release()
            for (const snapshot of snapshots) snapshot.fill(0)
            clearSelection()
            if (this.activeBatchSelection === selection) this.activeBatchSelection = undefined
            if (this.xmodemSession === session && this.xmodemGeneration === operation) this.xmodemSession = null
        }
    }

    async startXmodemReceive (): Promise<void> {
        const session = this.session
        const endpoint = this.quickCommandEndpoint
        const generation = this.sessionGeneration
        if (!this.platform.supportsLocalFileBrowser || !endpoint || !session?.ordinaryInputAvailable ||
            this.serialClipboardPending || this.xmodemBusy || this.changingBaud || this.tabClosing || this.logBrowseMode) return
        this.cancelPacedSend('XMODEM receiving')
        this.xmodemSession = session
        const operation = ++this.xmodemGeneration
        const mode: XModemMode = this.xmodemReceiveMode === 'checksum' ? 'checksum' : 'crc'
        this.xmodemSent = 0
        this.xmodemTotal = 0
        this.xmodemStatus = 'Choose a new local file…'
        const ownsReceiveUI = () => !this.tabClosing && this.xmodemSession === session && this.xmodemGeneration === operation
        const ownsOperation = () => ownsReceiveUI() && generation === this.sessionGeneration &&
            this.session === session && this.quickCommandEndpoint === endpoint
        const current = () => ownsOperation() && session.open
        try {
            const selected = await this.platform.pickLocalAtomicDestination('received-xmodem.bin')
            if (!current()) return
            if (!selected) {
                this.xmodemStatus = 'Receive cancelled; no serial data sent.'
                return
            }
            const destination = Object.freeze({ ...selected })
            if (/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(destination.path)) throw new Error('Choose an unambiguous local destination')
            const confirmation = await this.platform.showMessageBox({
                type: 'warning',
                message: 'Receive a file over XMODEM?',
                detail: `Session: ${endpoint}
Destination: ${destination.path}
Mode: ${mode}
Start the remote sender manually before receiving. This sends protocol control bytes to this serial session. Received bytes include any padding. Existing files are never overwritten. Cancelling an active receive closes this serial session for safety.`,
                buttons: ['Cancel', 'Receive'],
                defaultId: 0,
                cancelId: 0,
            })
            if (!current() || !session.ordinaryInputAvailable) return
            if (confirmation.response !== 1) {
                this.xmodemStatus = 'Receive cancelled; no serial data sent.'
                return
            }
            this.xmodemStatus = 'Waiting for XMODEM sender…'
            const result = await session.receiveXmodem(mode, paddedBytes => {
                if (current()) {
                    this.xmodemSent = paddedBytes
                    this.xmodemStatus = 'Receiving (includes protocol padding)…'
                }
            })
            if (!current()) {
                if (ownsReceiveUI()) this.xmodemStatus = 'Receive interrupted; no local file saved.'
                return
            }
            if (result.status !== 'success') {
                this.xmodemStatus = result.status + ': ' + result.error + (result.requiresClose ? ' Reconnect before retrying.' : '')
                return
            }
            this.xmodemSent = result.bytes.length
            this.xmodemTotal = result.bytes.length
            // After successful protocol completion, cancel is disabled during
            // local atomic commit; the ownership guard still rejects stale
            // destination/session changes before the commit point.
            this.xmodemSaving = true
            this.xmodemStatus = 'Saving received bytes (includes padding)…'
            try {
                await this.platform.saveLocalAtomicFile(destination, result.bytes, current)
                if (ownsReceiveUI()) this.xmodemStatus = 'Received file saved. Byte count includes padding.'
            } finally { this.xmodemSaving = false }
        } catch (error) {
            if (ownsReceiveUI()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            if (this.xmodemSession === session && this.xmodemGeneration === operation) this.xmodemSession = null
        }
    }

    yReceiveLauncherKey (event: KeyboardEvent, zUpload: boolean | 'receive' | 'batch' = false): void {
        const activation = event.key === 'Enter' || event.key === ' '
        if (event.type === 'keyup') {
            if (yReceiveActivateOnRelease.has(event)) {
                yReceiveActivateOnRelease.delete(event)
                event.stopPropagation()
                if (zUpload === 'batch') void this.startZmodemBatchUpload()
                else if (zUpload === 'receive') void this.startZmodemReceive()
        else if (zUpload) void this.startZmodemUpload()
                else void this.startYmodemReceive()
            }
            return
        }
        if (!event.isTrusted) { if (activation) event.preventDefault(); return }
        event.stopPropagation()
        if (event.key !== 'Tab') event.preventDefault()
        if (event.repeat) return
        if (!yReceiveHeldKeys.size) {
            document.addEventListener('keydown', guardYReceiveKey, true)
            document.addEventListener('keyup', guardYReceiveKey, true)
            document.addEventListener('focusout', invalidateYReceiveKey, true)
            window.addEventListener('blur', invalidateYReceiveKey, true)
        }
        const id = yReceiveKeyId(event)
        yReceiveHeldKeys.add(id)
        invalidateYReceiveKey()
        if (activation && yReceiveUnmodified(event) && yReceiveHeldKeys.size === 1 && event.currentTarget) {
            const token = Symbol()
            yReceiveKeyTarget.set(event.currentTarget, token)
            yReceivePending = { id, token }
        }
    }
    yReceiveLauncherClick (zUpload: boolean | 'receive' | 'batch' = false): void {
        if (yReceiveHeldKeys.size) return
        if (zUpload === 'batch') void this.startZmodemBatchUpload()
        else if (zUpload === 'receive') void this.startZmodemReceive()
        else if (zUpload) void this.startZmodemUpload()
        else void this.startYmodemReceive()
    }

    async startYmodemReceive (): Promise<void> {
        const session = this.session, endpoint = this.quickCommandEndpoint
        if (!session || !endpoint || !this.ymodemReceiveAvailable) return
        const generation = this.sessionGeneration, safety = this.inputSafetyGeneration
        this.cancelPacedSend('YMODEM receive preparing')
        this.xmodemSession = session
        const operation = ++this.xmodemGeneration
        this.xmodemSent = 0
        this.xmodemTotal = 0
        this.xmodemStatus = 'Choose a new local file…'
        const ownsUI = () => !this.tabClosing && this.xmodemSession === session && this.xmodemGeneration === operation
        const ownsSession = () => ownsUI() && this.session === session && this.sessionGeneration === generation && this.quickCommandEndpoint === endpoint && session.open
        let lease: ReturnType<SerialSession['reserveYmodemReceive']> | undefined
        let received: Uint8Array | undefined
        let invalidated = false, armed = false
        const blur = this.blurred$.subscribe(() => { if (!armed) { invalidated = true; lease?.release() } })
        const canArm = () => ownsSession() && this.hasFocus && !invalidated && !this.logBrowseMode && !this.alternateScreenActive &&
            this.inputSafetyGeneration === safety && lease?.isCurrent() === true
        try {
            lease = session.reserveYmodemReceive()
            const selected = await this.platform.pickLocalAtomicDestination('received-ymodem.bin')
            if (!canArm() || !selected) {
                if (ownsUI()) this.xmodemStatus = 'YMODEM receive cancelled; no bytes sent.'
                return
            }
            const destination = Object.freeze({ ...selected })
            if (/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(destination.path)) {
                throw new Error('Choose an unambiguous local destination')
            }
            const confirmation = await this.platform.showMessageBox({
                type: 'warning', message: 'Receive one file over YMODEM?',
                detail: `Session: ${endpoint} at ${lease.baudRate} baud
Destination: ${destination.path}
Mode: YMODEM CRC, single file, exact declared length (1 byte to 64 MiB, maximum 2 hours).
Start the remote sender manually before receiving. This sends protocol control bytes only to this serial session. The remote filename is not used as a local path. Existing files are never overwritten. Cancelling an active receive closes this serial session for safety.`,
                buttons: ['Cancel', 'Receive'], defaultId: 0, cancelId: 0,
            })
            if (!canArm() || confirmation.response !== 1) {
                if (ownsUI()) this.xmodemStatus = 'YMODEM receive cancelled; no bytes sent.'
                return
            }
            // Synchronous reservation-to-transfer transition on the confirmed port.
            armed = true
            this.xmodemStatus = 'Waiting for YMODEM CRC sender…'
            const result = await lease.receive((count, total) => {
                if (ownsSession()) {
                    this.xmodemSent = count; this.xmodemTotal = total
                    this.xmodemStatus = 'Receiving YMODEM (exact declared bytes)…'
                }
            })
            if (result.status !== 'success') {
                if (ownsUI()) this.xmodemStatus = result.status + ': ' + result.error + (result.requiresClose ? ' Reconnect before retrying.' : '')
                return
            }
            received = result.bytes
            if (!ownsSession()) {
                if (ownsUI()) this.xmodemStatus = 'Receive interrupted; no local file saved.'
                return
            }
            this.xmodemSent = result.bytes.length
            this.xmodemTotal = result.bytes.length
            this.xmodemSaving = true
            this.xmodemStatus = 'Saving received bytes (exact length)…'
            try {
                await this.platform.saveLocalAtomicFile(destination, result.bytes, ownsSession)
                if (ownsUI()) this.xmodemStatus = 'YMODEM received file saved. Exact declared byte count.'
            } finally { this.xmodemSaving = false }
        } catch (error) {
            if (ownsUI()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            blur.unsubscribe()
            lease?.release()
            received?.fill(0)
            if (this.xmodemSession === session && this.xmodemGeneration === operation) this.xmodemSession = null
        }
    }

    async startZmodemReceive (): Promise<void> {
        const session = this.session, endpoint = this.quickCommandEndpoint
        if (!session || !endpoint || !this.zmodemReceiveAvailable) return
        const generation = this.sessionGeneration, safety = this.inputSafetyGeneration
        this.cancelPacedSend('ZMODEM receive preparing')
        this.xmodemSession = session
        const operation = ++this.xmodemGeneration
        this.xmodemSent = 0
        this.xmodemTotal = 0
        this.xmodemStatus = 'Choose a new local file…'
        const ownsUI = () => !this.tabClosing && this.xmodemSession === session && this.xmodemGeneration === operation
        const ownsSession = () => ownsUI() && this.session === session && this.sessionGeneration === generation && this.quickCommandEndpoint === endpoint && session.open
        let lease: ReturnType<SerialSession['reserveZmodemReceive']> | undefined
        let received: Uint8Array | undefined
        let invalidated = false, armed = false
        const blur = this.blurred$.subscribe(() => { if (!armed) { invalidated = true; lease?.release() } })
        const canArm = () => ownsSession() && this.hasFocus && !invalidated && !this.logBrowseMode && !this.alternateScreenActive &&
            this.inputSafetyGeneration === safety && lease?.isCurrent() === true
        try {
            lease = session.reserveZmodemReceive()
            const selected = await this.platform.pickLocalAtomicDestination('received-zmodem.bin')
            if (!canArm() || !selected) {
                if (ownsUI()) this.xmodemStatus = 'ZMODEM receive cancelled; no bytes sent.'
                return
            }
            const destination = Object.freeze({ ...selected })
            if (/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(destination.path)) {
                throw new Error('Choose an unambiguous local destination')
            }
            const confirmation = await this.platform.showMessageBox({
                type: 'warning', message: 'Receive one file over ZMODEM?',
                detail: `Session: ${endpoint} at ${lease.baudRate} baud
Destination: ${destination.path}
Mode: ZMODEM CRC16/32, single file, exact declared length (1 byte to 64 MiB, maximum 2 hours).
Start the remote sender manually before receiving. This sends protocol control bytes only to this serial session. The remote filename is not used as a local path. Existing files are never overwritten. Cancelling an active receive closes this serial session for safety.`,
                buttons: ['Cancel', 'Receive'], defaultId: 0, cancelId: 0,
            })
            if (!canArm() || confirmation.response !== 1) {
                if (ownsUI()) this.xmodemStatus = 'ZMODEM receive cancelled; no bytes sent.'
                return
            }
            // Synchronous reservation-to-transfer transition on the confirmed port.
            armed = true
            this.xmodemStatus = 'Waiting for ZMODEM CRC sender…'
            const result = await lease.receive((count, total) => {
                if (ownsSession()) {
                    this.xmodemSent = count; this.xmodemTotal = total
                    this.xmodemStatus = 'Receiving ZMODEM (exact declared bytes)…'
                }
            })
            if (result.status !== 'success') {
                if (ownsUI()) this.xmodemStatus = result.status + ': ' + result.error + (result.requiresClose ? ' Reconnect before retrying.' : '')
                return
            }
            received = result.bytes
            if (!ownsSession()) {
                if (ownsUI()) this.xmodemStatus = 'Receive interrupted; no local file saved.'
                return
            }
            this.xmodemSent = result.bytes.length
            this.xmodemTotal = result.bytes.length
            this.xmodemSaving = true
            this.xmodemStatus = 'Saving received bytes (exact length)…'
            try {
                await this.platform.saveLocalAtomicFile(destination, result.bytes, ownsSession)
                if (ownsUI()) this.xmodemStatus = 'ZMODEM received file saved. Exact declared byte count.'
            } finally { this.xmodemSaving = false }
        } catch (error) {
            if (ownsUI()) this.xmodemStatus = String(error.message ?? error)
        } finally {
            blur.unsubscribe()
            lease?.release()
            received?.fill(0)
            if (this.xmodemSession === session && this.xmodemGeneration === operation) this.xmodemSession = null
        }
    }

    cancelXmodem (): void {
        if (this.xmodemSaving) return
        const session = this.xmodemSession
        if (!session) return
        if (this.activeBatchSelection === this.zmodemBatchFiles) this.zmodemBatchFiles = []
        if (session.isTransferActive) {
            session.cancelXmodem()
            this.xmodemStatus = 'Cancelling…'
        } else {
            session.cancelXmodem() // Releases a pending explicit YMODEM lease, if any.
            ++this.xmodemGeneration
            this.xmodemSession = null
            this.xmodemBlockSize = 128
            this.xmodemStatus = 'Cancelled before transfer.'
        }
    }

    sendSerialPayload (): void {
        if (this.pacedSending) return
        this.payloadError = null
        this.payloadStatus = null
        if (this.logBrowseMode) {
            this.payloadError = 'Resume terminal input before sending.'
            return
        }
        if (!this.session?.open) {
            this.payloadError = 'Connect the selected serial port before sending.'
            return
        }
        if (this.payloadMode === 'text' && this.pacedSendEnabled) {
            this.startPacedSend()
            return
        }
        const result = this.payloadMode === 'hex'
            ? parseHexPayload(this.hexPayload)
            : encodeTextPayload(this.textPayload, this.lineEnding)
        if (!result.ok) {
            this.payloadError = result.error
            return
        }
        const queued = this.session.queuePayload(result.payload)
        if (!queued.accepted) {
            if (queued.reason === 'backpressure') {
                this.payloadError = 'The serial write buffer is draining. Wait before sending another payload.'
            } else if (queued.reason === 'rejected') {
                this.payloadError = queued.error instanceof Error
                    ? queued.error.message
                    : String(queued.error ?? 'Serial write failed.')
            } else {
                this.payloadError = 'Connect the selected serial port before sending.'
            }
            return
        }
        this.payloadStatus = queued.backpressured
            ? `Queued ${result.payload.length} bytes. Further workbench sends pause until the serial stream drains.`
            : `Queued ${result.payload.length} bytes.`
    }

    setReceiveHexDump (enabled: boolean): void {
        if (this.receiveHexDump === enabled) {
            return
        }
        this.receiveHexDump = enabled
        this.rxHexCapture.reset()
        this.session?.setReceiveHexDump(enabled)
    }

    protected isSessionExplicitlyTerminated (): boolean {
        return super.isSessionExplicitlyTerminated() ||
        this.recentInputs.endsWith('close\r') ||
        this.recentInputs.endsWith('quit\r')
    }
}
