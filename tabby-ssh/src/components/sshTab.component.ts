import { logFilenamePreview, logTimestampPreview, defaultTimestampFormat, logFilenamePresets, logTimestampPresets } from 'tabby-terminal'
import * as russh from 'russh'
import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import colors from 'ansi-colors'
import { Component, Injector, HostListener, ViewChild } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { ClosePreparationOwner, GetRecoveryTokenOptions, Platform, ProfilesService, RecoveryToken, type WorkspaceConnectionPhase } from 'tabby-core'
import { BaseTerminalTabComponent, ConnectableTerminalTabComponent, CurrentLogOpener, SerialRecordingController, SerialRecordingClosePreparation, ManualRecordingStart, recordingStatusLabel, normalizeSerialRecordingSettings, canSaveProfileRecordingSettings, saveProfileRecordingSettings, type SerialRecordingSettings } from 'tabby-terminal'
import { SSHService } from '../services/ssh.service'
import { KeyboardInteractivePrompt, SSHSession, SSHIdentitySelectionCancelled } from '../session/ssh'
import { SSHPortForwardingModalComponent } from './sshPortForwardingModal.component'
import { SFTPPanelComponent } from './sftpPanel.component'
import { SSHProfile } from '../api'
import { SSHShellSession } from '../session/shell'
import { SSHMultiplexerService } from '../services/sshMultiplexer.service'

/** @hidden */
@Component({
    selector: 'ssh-tab',
    template: `${BaseTerminalTabComponent.template} ${require('./sshTab.component.pug')}`,
    styles: [
        ...BaseTerminalTabComponent.styles,
        require('./sshTab.component.scss'),
    ],
    animations: BaseTerminalTabComponent.animations,
})
export class SSHTabComponent extends ConnectableTerminalTabComponent<SSHProfile> {
    readonly filenamePresets=logFilenamePresets
    readonly timestampPresets=logTimestampPresets
    get logFilenameExample ():string {
        const endpoint=this.session?.recordingEndpoint??(this.profile?.options.host?`${this.profile.options.host}:${this.profile.options.port??22}`:"host:22")
        return logFilenamePreview(this.recordingSettings.filenamePattern,this.profile?.name,endpoint)
    }
    get timestampFormatValue ():string { return this.recordingSettings.timestampFormat??defaultTimestampFormat }
    get logTimestampExample ():string { return logTimestampPreview(this.timestampFormatValue,this.profile?.name) }

    Platform = Platform
    sshSession: SSHSession|null = null
    session: SSHShellSession|null = null
    get quickCommandEndpoint (): string|null { return this.session?.quickCommandEndpoint ?? null }
    get canSendQuickCommand (): boolean {
        return super.canSendQuickCommand && this.session?.quickCommandInputAvailable === true && !this.activeKIPrompt
    }
    @ViewChild(SFTPPanelComponent) private sftpPanel?: SFTPPanelComponent
    sftpPanelVisible = false
    sftpPath = '/'
    enableToolbar = true
    activeKIPrompt: KeyboardInteractivePrompt|null = null
    recordingPanelOpen=false
    recordingSettings=normalizeSerialRecordingSettings()
    savingRecordingSettings=false
    choosingRecordingDirectory=false
    recordingSettingsMessage:string|null=null
    recordingSettingsSaveFailed=false
    private lastRecordingError: string|null = null
    readonly recording = new SerialRecordingController(status => this.zone.run(() => {
        if (status.state === 'failed' && status.error !== this.lastRecordingError) {
            this.lastRecordingError = status.error
            this.recordingPanelOpen=true
            this.notifications.error(status.error ?? 'SSH recording failed.')
        } else if (status.state === 'recording') {
            this.lastRecordingError = null
        }
    }))
    private readonly logOpener = new CurrentLogOpener(this.platform, () => this.recordingClosingTab?undefined:this.recording,5000,()=>[this.session,this.profile,this.profile?.id,this.profile?.name])
    private readonly logStarter=new ManualRecordingStart(this.platform,()=>{
        const session=this.session
        return this.recordingAvailable&&!this.recordingClosingTab&&!this.savingRecordingSettings&&!this.choosingRecordingDirectory&&session?.open?{
            recording:this.recording,session,profile:this.profile.name,profileId:this.profile.id,profileIdentity:this.profile,endpoint:session.recordingEndpoint,settings:this.recordingSettings,
        }:null
    },settings=>{this.recordingSettings=settings})
    private finalDestroy?: Promise<void>
    private connectionGeneration = 0

    private hideSFTPPanel (): void {
        // A multiplexed SSH transport can stay open after this shell closes.
        // Reject pending panel admissions synchronously, not on the next
        // Angular change-detection pass.
        this.sftpPanel?.invalidate()
        this.sftpPanelVisible = false
    }

    private invalidateConnection (): void {
        ++this.connectionGeneration
        this.hideSFTPPanel()
        this.activeKIPrompt?.reject()
        this.activeKIPrompt = null
        this.stopSpinner()
        // An opening shell must never finish its request and run login scripts
        // after close preflight starts, even if no log writer exists yet.
        if (this.session && !this.session.open) {
            const pending = this.session
            this.setSession(null)
            void pending.destroy()
        }
    }

    private connectionIsCurrent (generation: number): boolean {
        return generation === this.connectionGeneration && !this.recordingClosingTab
    }

    async reconnect (): Promise<void> {
        if (this.recordingClosingTab) return
        this.invalidateConnection()
        await super.reconnect()
    }
    private readonly recordingClose = new SerialRecordingClosePreparation(this.recording, {
        closeNative: async () => {
            const session = this.session
            // Suppress auto-reconnect on deliberate close and detach obsolete callbacks.
            this.isDisconnectedByHand = true
            this.setSession(null)
            await session?.destroy()
        },
        confirmIncomplete: async warning => (await this.platform.showMessageBox({
            type: 'warning',
            message: warning,
            buttons: ['Close anyway', 'Cancel'],
            defaultId: 1,
            cancelId: 1,
        })).response === 0,
        cancelNotice: () => this.notifications.notice('Close cancelled. Reconnect manually if needed; the missed interval cannot be recovered.'),
        error: error => this.notifications.error(String(error)),
    })

    get recordingClosingTab (): boolean { return this.recordingClose.pending || !!this.finalDestroy }
    get currentLogLabel (): string { return this.logOpener.label }
    get rawLogLabel (): string { return this.logOpener.rawLabel }
    get openingCurrentLog (): boolean { return this.logOpener.opening }
    get openLogError (): string|null { return this.logOpener.error }

    get recordingAvailable ():boolean { return this.hostApp.platform!==Platform.Web }
    showRecordingPanel ():void { if(this.recordingAvailable&&!this.recordingClosingTab)this.recordingPanelOpen=true }
    get canStartRecording ():boolean {return this.recordingAvailable&&!!this.session?.open&&this.recording.canStart&&this.canEditRecordingSettings}
    get startingRecording ():boolean { return this.logStarter.pending }
    get startLogError ():string|null { return this.logStarter.error }
    get recordingStatusLabel ():string { return this.recording.isPaused?'Paused · RX not recorded':recordingStatusLabel(this.recording.status) }
    get canEditRecordingSettings ():boolean { return !this.recording.needsClose&&!this.recordingClosingTab&&!this.startingRecording&&!this.savingRecordingSettings&&!this.choosingRecordingDirectory }
    get canSaveRecordingSettings ():boolean { return this.canEditRecordingSettings&&canSaveProfileRecordingSettings(this.config,this.profile) }
    updateRecordingSetting<K extends keyof SerialRecordingSettings> (key:K,value:SerialRecordingSettings[K]):void {
        if(!this.canEditRecordingSettings)return
        this.recordingSettings=normalizeSerialRecordingSettings({...this.recordingSettings,[key]:value})
        this.recordingSettingsMessage=null
        this.logStarter.clearError()
    }
    async chooseRecordingDirectory ():Promise<void> {
        if(!this.canEditRecordingSettings)return
        const session=this.session
        this.choosingRecordingDirectory=true
        try{
            const path=await this.platform.pickDirectory()
            this.choosingRecordingDirectory=false
            if(path&&session===this.session&&this.recordingPanelOpen&&this.canEditRecordingSettings)this.updateRecordingSetting('directory',path)
        }catch{
            if(session===this.session&&this.recordingPanelOpen&&!this.recordingClosingTab){
                this.recordingSettingsSaveFailed=true
                this.recordingSettingsMessage='Could not select a log directory.'
            }
        }finally{this.choosingRecordingDirectory=false}
    }
    async saveRecordingSettings ():Promise<void> {
        if(!this.canSaveRecordingSettings)return
        this.savingRecordingSettings=true
        try{
            const error=await saveProfileRecordingSettings(this.config,this.profile,this.recordingSettings)
            this.recordingSettingsSaveFailed=!!error
            this.recordingSettingsMessage=error??'Logging settings saved for future sessions of this profile.'
        }finally{this.savingRecordingSettings=false}
    }
    async startRecording (): Promise<void> {
        if(!this.canStartRecording)return
        this.logOpener.clearError()
        if(!await this.logStarter.start()&&this.logStarter.error&&this.logStarter.error!=='Log recording not started: no directory selected.'&&!this.recordingClosingTab)this.showRecordingPanel()
    }
    async stopRecording (): Promise<void> { await this.recording.stop() }
    async openCurrentLog (): Promise<void> { await this.logOpener.open();if(this.logOpener.error)this.showRecordingPanel() }
    async revealRawLog (): Promise<void> { await this.logOpener.revealRaw();if(this.logOpener.error)this.showRecordingPanel() }
    async openLogDirectory (): Promise<void> { await this.logOpener.openDirectory();if(this.logOpener.error)this.showRecordingPanel() }

    prepareForClose (owner: ClosePreparationOwner): Promise<boolean> {
        if (!this.recordingClose.pending) {
            this.logStarter.cancelPending();this.logOpener.cancelPending()
            this.invalidateConnection()
        }
        return this.recordingClose.prepare(owner)
    }

    cancelPreparedClose (owner: ClosePreparationOwner): void {
        if (this.recordingClose.cancel(owner) && !this.session?.open) this.offerReconnection()
    }

    async destroy (_skipDestroyedEvent = false, owner?: ClosePreparationOwner): Promise<void> {
        if (this.finalDestroy) return this.finalDestroy
        const token = owner ?? {}
        if (this.recordingClose.pending && !this.recordingClose.owns(token)) return
        if (!this.recordingClose.pending) {
            this.logStarter.cancelPending();this.logOpener.cancelPending()
            this.invalidateConnection()
        }
        this.finalDestroy = Promise.resolve().then(async () => {
            if (!await this.prepareForClose(token)) {
                this.cancelPreparedClose(token)
                this.finalDestroy = undefined
                return
            }
            this.logOpener.destroy()
            this.logStarter.destroy()
            const close = this.recording.dispose()
            if (!this.recordingClose.forceClose) await close
            await super.destroy()
        })
        return this.finalDestroy
    }

    constructor (
        injector: Injector,
        public ssh: SSHService,
        private ngbModal: NgbModal,
        private profilesService: ProfilesService,
        private sshMultiplexer: SSHMultiplexerService,
    ) {
        super(injector)
        this.sessionChanged$.subscribe(() => {
            this.hideSFTPPanel()
            this.activeKIPrompt = null
        })
    }

    ngOnInit (): void {
        this.recordingSettings=normalizeSerialRecordingSettings(this.profile.options.recording)
        this.subscribeUntilDestroyed(this.hotkeys.hotkey$, hotkey => {
            if (!this.hasFocus) {
                return
            }
            switch (hotkey) {
                case 'home':
                    this.sendNavigationHotkey('\x1bOH' )
                    break
                case 'end':
                    this.sendNavigationHotkey('\x1bOF' )
                    break
            }
        })

        super.ngOnInit()
    }

    async setupOneSession (injector: Injector, profile: SSHProfile, multiplex = true, generation = this.connectionGeneration): Promise<SSHSession> {
        let session = await this.sshMultiplexer.getSession(profile)
        const check = () => {
            if (!this.connectionIsCurrent(generation)) throw new Error('SSH connection cancelled')
        }
        check()
        const create = !multiplex || !session || !profile.options.reuseSession
        if (create) session = new SSHSession(injector, profile)
        // Hold a temporary reference for all async setup, including reused
        // transports. The caller receives this lease only on success.
        const leased = session!
        leased.ref()
        try {
            if (create) {

                if (profile.options.jumpHost) {
                    const jumpConnection = (await this.profilesService.getProfiles()).find(x => x.id === profile.options.jumpHost)

                    check()
                    if (!jumpConnection) {
                        throw new Error(`${profile.options.host}: jump host "${profile.options.jumpHost}" not found in your config`)
                    }

                    // The non-multiplexed retry must not pick the same (possibly dead) jump connection from the cache again
                    const jumpSession = await this.setupOneSession(
                        this.injector,
                        this.profilesService.getConfigProxyForProfile<SSHProfile>(jumpConnection),
                        multiplex,
                        generation,
                    )

                    // The recursive return transfers its existing lease.
                    leased.willDestroy$.subscribe(() => jumpSession.unref())
                    check()
                    jumpSession.willDestroy$.subscribe(() => {
                        if (leased.open) {
                            leased.destroy()
                        }
                    })

                    if (!(jumpSession.ssh instanceof russh.AuthenticatedSSHClient)) {
                        throw new Error('Jump session is not authenticated yet somehow')
                    }

                    try {
                        leased.jumpChannel = await jumpSession.ssh.openTCPForwardChannel({
                            addressToConnectTo: profile.options.host,
                            portToConnectTo: profile.options.port ?? 22,
                            originatorAddress: '127.0.0.1',
                            originatorPort: 0,
                        })
                        check()
                    } catch (err) {
                        // A failure on a reused connection is retried on a fresh one first
                        if (!multiplex && this.connectionIsCurrent(generation)) {
                            this.notifications.error(
                                this.translate.instant(_('Could not set up port forward on {host}'), { host: jumpConnection.name }),
                                err.toString(),
                            )
                        }
                        throw err
                    }
                }
            }

            this.attachSessionHandler(leased.serviceMessage$, msg => {
                if (!this.connectionIsCurrent(generation)) return
                msg = msg.replace(/\n/g, '\r\n      ')
                this.write(`\r${colors.black.bgWhite(' SSH ')} ${msg}\r\n`)
            })

            this.attachSessionHandler(leased.willDestroy$, () => {
                if (!this.connectionIsCurrent(generation)) return
                this.activeKIPrompt = null
            })

            this.attachSessionHandler(leased.keyboardInteractivePrompt$, prompt => {
                if (!this.connectionIsCurrent(generation)) {
                    prompt.reject()
                    return
                }
                this.activeKIPrompt = prompt
                setTimeout(() => {
                    if (this.connectionIsCurrent(generation)) this.frontend?.scrollToBottom()
                })
            })

            if (!leased.open) {
                this.write('\r\n' + colors.black.bgWhite(' SSH ') + ` Connecting to ${leased.profile.name}\r\n`)

                this.startSpinner(this.translate.instant(_('Connecting')))

                try {
                    await leased.start()
                    check()
                } finally {
                    if (this.connectionIsCurrent(generation)) this.stopSpinner()
                }

                void this.sshMultiplexer.addSession(leased).catch(error => this.logger.debug('SSH multiplex registration failed', error))
            }

            check()
            return leased
        } catch (error) {
            leased.unref()
            throw error
        }
    }

    protected onSessionDestroyed (): void {
        if (this.frontend) {
            // Session was closed abruptly
            this.write('\r\n' + colors.black.bgWhite(' SSH ') + ` ${this.sshSession?.profile.options.host}: session closed\r\n`)

            super.onSessionDestroyed()
        }
    }

    private async initializeSessionMaybeMultiplex (generation: number, multiplex = true): Promise<void> {
        const ssh = await this.setupOneSession(this.injector, this.profile, multiplex, generation)
        // setupOneSession owns one reference. Release it even on stale setup,
        // constructor failure or shell startup failure; a running shell owns
        // its separate reference.
        let session: SSHShellSession|undefined
        try {
            if (!this.connectionIsCurrent(generation)) return
            session = new SSHShellSession(this.injector, ssh, this.profile,
                this.hostApp.platform === Platform.Web ? undefined : this.recording)
            this.sshSession = ssh
            this.setSession(session)
            const shell = session
            this.attachSessionHandler(shell.serviceMessage$, msg => {
                if (!this.connectionIsCurrent(generation)) return
                msg = msg.replace(/\n/g, '\r\n      ')
                this.write(`\r${colors.black.bgWhite(' SSH ')} ${msg}\r\n`)
                shell.resize(this.size.columns, this.size.rows)
            })

            await shell.start()
            if (!this.connectionIsCurrent(generation) || this.session !== shell) {
                await shell.destroy()
                return
            }
            shell.resize(this.size.columns, this.size.rows)
        } catch (error) {
            if (session) {
                if (this.session === session) this.setSession(null)
                await session.destroy()
            }
            throw error
        } finally {
            ssh.unref()
        }
    }

    protected get workspaceConnectionBlocked (): WorkspaceConnectionPhase|null {
        if (this.recordingClosingTab) { return 'Closing' }
        if (this.activeKIPrompt) { return 'Authenticating' }
        if (this.session?.middleware.blocksQuickCommands) { return 'Transfer or I/O busy' }
        return null
    }

    protected get workspaceReconnectBlockedReason (): string|undefined {
        // The legacy reconnect path destroys the current shell; the existing
        // session-end hook may close or auto-reconnect it. Do not enable a new
        // shortcut for that path when the profile has those behaviors.
        const behavior = this.profile?.behaviorOnSessionEnd
        if (this.session?.open && (behavior === 'close' || behavior === 'reconnect' ||
            behavior === 'auto' && this.isSessionExplicitlyTerminated())) {
            return 'Disconnect first to preserve this session-end behavior'
        }
        return undefined
    }

    async initializeSession (): Promise<void> {
        await this.trackWorkspaceConnectionInitialization(() => this.initializeSSHSession())
    }

    private async initializeSSHSession (): Promise<void> {
        if (this.recordingClosingTab) return
        const generation = ++this.connectionGeneration
        await super.initializeSession()
        if (!this.connectionIsCurrent(generation)) return
        try {
            await this.initializeSessionMaybeMultiplex(generation, true)
        } catch (e) {
            if (!this.connectionIsCurrent(generation)) return
            if (e instanceof SSHIdentitySelectionCancelled) {
                this.write('SSH identity selection cancelled.\r\n')
                this.offerReconnection()
                return
            }
            try {
                await this.initializeSessionMaybeMultiplex(generation, false)
            } catch (e) {
                if (!this.connectionIsCurrent(generation)) return
                if (e instanceof SSHIdentitySelectionCancelled) {
                    this.write('SSH identity selection cancelled.\r\n')
                    this.offerReconnection()
                    return
                }
                console.error('SSH session initialization failed', e)
                this.write(colors.black.bgRed(' X ') + ' ' + colors.red(e.message) + '\r\n')
            }
        }
    }

    async getRecoveryToken (options?: GetRecoveryTokenOptions): Promise<RecoveryToken> {
        const token = await super.getRecoveryToken(options)
        if (this.profile.options.rememberCwd) {
            const cwd = await this.session?.getWorkingDirectory() ?? this.profile.options.cwd
            if (cwd) {
                token.profile = {
                    ...token.profile,
                    options: {
                        ...token.profile.options,
                        cwd,
                    },
                }
            }
        }
        return token
    }

    showPortForwarding (): void {
        const modal = this.ngbModal.open(SSHPortForwardingModalComponent).componentInstance as SSHPortForwardingModalComponent
        modal.session = this.sshSession!
    }

    async canClose (): Promise<boolean> {
        if (!this.session?.open) {
            return true
        }
        if (!(this.profile.options.warnOnClose ?? this.config.store.ssh.warnOnClose)) {
            return true
        }
        return (await this.platform.showMessageBox(
            {
                type: 'warning',
                message: this.translate.instant(_('Disconnect from {host}?'), this.profile.options),
                buttons: [
                    this.translate.instant(_('Disconnect')),
                    this.translate.instant(_('Do not close')),
                ],
                defaultId: 0,
                cancelId: 1,
            },
        )).response === 0
    }

    async openSFTP (): Promise<void> {
        const session = this.session
        const generation = this.connectionGeneration
        if (!session?.open || !this.connectionIsCurrent(generation)) return
        const cwd = await session.getWorkingDirectory()
        if (this.session !== session || !session.open || !this.connectionIsCurrent(generation)) return
        this.sftpPath = cwd ?? this.sftpPath
        setTimeout(() => {
            if (this.session === session && session.open && this.connectionIsCurrent(generation)) {
                this.sftpPanelVisible = true
            }
        }, 100)
    }

    @HostListener('click')
    onClick (): void {
        this.hideSFTPPanel()
    }

    protected isSessionExplicitlyTerminated (): boolean {
        return super.isSessionExplicitlyTerminated() ||
        this.recentInputs.charCodeAt(this.recentInputs.length - 1) === 4 ||
        this.recentInputs.endsWith('exit\r')
    }
}
