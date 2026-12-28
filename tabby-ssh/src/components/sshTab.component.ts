import * as russh from 'russh'
import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import colors from 'ansi-colors'
import { Component, Injector, HostListener } from '@angular/core'
import { NgbModal } from '@ng-bootstrap/ng-bootstrap'
import { ClosePreparationOwner, GetRecoveryTokenOptions, Platform, ProfilesService, RecoveryToken } from 'tabby-core'
import { BaseTerminalTabComponent, ConnectableTerminalTabComponent, CurrentLogOpener, SerialRecordingController, SerialRecordingClosePreparation } from 'tabby-terminal'
import { SSHService } from '../services/ssh.service'
import { KeyboardInteractivePrompt, SSHSession } from '../session/ssh'
import { SSHPortForwardingModalComponent } from './sshPortForwardingModal.component'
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
    Platform = Platform
    sshSession: SSHSession|null = null
    session: SSHShellSession|null = null
    get quickCommandEndpoint (): string|null { return this.session?.quickCommandEndpoint ?? null }
    get canSendQuickCommand (): boolean {
        return super.canSendQuickCommand && this.session?.quickCommandInputAvailable === true && !this.activeKIPrompt
    }
    sftpPanelVisible = false
    sftpPath = '/'
    enableToolbar = true
    activeKIPrompt: KeyboardInteractivePrompt|null = null
    private lastRecordingError: string|null = null
    readonly recording = new SerialRecordingController(status => this.zone.run(() => {
        if (status.state === 'failed' && status.error !== this.lastRecordingError) {
            this.lastRecordingError = status.error
            this.notifications.error(status.error ?? 'SSH recording failed.')
        } else if (status.state === 'recording') {
            this.lastRecordingError = null
        }
    }))
    private readonly logOpener = new CurrentLogOpener(this.platform, () => this.recording)
    private finalDestroy?: Promise<void>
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
    get openingCurrentLog (): boolean { return this.logOpener.opening }
    get openLogError (): string|null { return this.logOpener.error }

    startRecording (): void {
        if (this.hostApp.platform === Platform.Web || this.recordingClosingTab || !this.session?.open) return
        const options = this.profile.options
        this.logOpener.clearError()
        this.recording.start(options.recording, this.profile.name, this.session.recordingEndpoint)
    }

    async stopRecording (): Promise<void> { await this.recording.stop() }
    async openCurrentLog (): Promise<void> { await this.logOpener.open() }

    prepareForClose (owner: ClosePreparationOwner): Promise<boolean> {
        return this.recordingClose.prepare(owner)
    }

    cancelPreparedClose (owner: ClosePreparationOwner): void {
        if (this.recordingClose.cancel(owner) && !this.session?.open) this.offerReconnection()
    }

    async destroy (_skipDestroyedEvent = false, owner?: ClosePreparationOwner): Promise<void> {
        if (this.finalDestroy) return this.finalDestroy
        const token = owner ?? {}
        if (this.recordingClose.pending && !this.recordingClose.owns(token)) return
        this.finalDestroy = Promise.resolve().then(async () => {
            if (!await this.prepareForClose(token)) {
                this.cancelPreparedClose(token)
                this.finalDestroy = undefined
                return
            }
            this.logOpener.destroy()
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
            this.activeKIPrompt = null
        })
    }

    ngOnInit (): void {
        this.subscribeUntilDestroyed(this.hotkeys.hotkey$, hotkey => {
            if (!this.hasFocus) {
                return
            }
            switch (hotkey) {
                case 'home':
                    this.sendInput('\x1bOH' )
                    break
                case 'end':
                    this.sendInput('\x1bOF' )
                    break
            }
        })

        super.ngOnInit()
    }

    async setupOneSession (injector: Injector, profile: SSHProfile, multiplex = true): Promise<SSHSession> {
        let session = await this.sshMultiplexer.getSession(profile)
        if (!multiplex || !session || !profile.options.reuseSession) {
            session = new SSHSession(injector, profile)

            if (profile.options.jumpHost) {
                const jumpConnection = (await this.profilesService.getProfiles()).find(x => x.id === profile.options.jumpHost)

                if (!jumpConnection) {
                    throw new Error(`${profile.options.host}: jump host "${profile.options.jumpHost}" not found in your config`)
                }

                // The non-multiplexed retry must not pick the same (possibly dead) jump connection from the cache again
                const jumpSession = await this.setupOneSession(
                    this.injector,
                    this.profilesService.getConfigProxyForProfile<SSHProfile>(jumpConnection),
                    multiplex,
                )

                jumpSession.ref()
                session.willDestroy$.subscribe(() => jumpSession.unref())
                jumpSession.willDestroy$.subscribe(() => {
                    if (session?.open) {
                        session.destroy()
                    }
                })

                if (!(jumpSession.ssh instanceof russh.AuthenticatedSSHClient)) {
                    throw new Error('Jump session is not authenticated yet somehow')
                }

                try {
                    session.jumpChannel = await jumpSession.ssh.openTCPForwardChannel({
                        addressToConnectTo: profile.options.host,
                        portToConnectTo: profile.options.port ?? 22,
                        originatorAddress: '127.0.0.1',
                        originatorPort: 0,
                    })
                } catch (err) {
                    // A failure on a reused connection is retried on a fresh one first
                    if (!multiplex) {
                        this.notifications.error(
                            this.translate.instant(_('Could not set up port forward on {host}'), { host: jumpConnection.name }),
                            err.toString(),
                        )
                    }
                    throw err
                }
            }
        }

        this.attachSessionHandler(session.serviceMessage$, msg => {
            msg = msg.replace(/\n/g, '\r\n      ')
            this.write(`\r${colors.black.bgWhite(' SSH ')} ${msg}\r\n`)
        })

        this.attachSessionHandler(session.willDestroy$, () => {
            this.activeKIPrompt = null
        })

        this.attachSessionHandler(session.keyboardInteractivePrompt$, prompt => {
            this.activeKIPrompt = prompt
            setTimeout(() => {
                this.frontend?.scrollToBottom()
            })
        })

        if (!session.open) {
            this.write('\r\n' + colors.black.bgWhite(' SSH ') + ` Connecting to ${session.profile.name}\r\n`)

            this.startSpinner(this.translate.instant(_('Connecting')))

            try {
                await session.start()
            } finally {
                this.stopSpinner()
            }

            this.sshMultiplexer.addSession(session)
        }

        return session
    }

    protected onSessionDestroyed (): void {
        if (this.frontend) {
            // Session was closed abruptly
            this.write('\r\n' + colors.black.bgWhite(' SSH ') + ` ${this.sshSession?.profile.options.host}: session closed\r\n`)

            super.onSessionDestroyed()
        }
    }

    private async initializeSessionMaybeMultiplex (multiplex = true): Promise<void> {
        this.sshSession = await this.setupOneSession(this.injector, this.profile, multiplex)
        const session = new SSHShellSession(this.injector, this.sshSession, this.profile,
            this.hostApp.platform === Platform.Web ? undefined : this.recording)

        this.setSession(session)
        this.attachSessionHandler(session.serviceMessage$, msg => {
            msg = msg.replace(/\n/g, '\r\n      ')
            this.write(`\r${colors.black.bgWhite(' SSH ')} ${msg}\r\n`)
            session.resize(this.size.columns, this.size.rows)
        })

        try {
            await session.start()
        } catch (error) {
            // A failed shell request may already own a recorder/SSH reference.
            if (this.session === session) this.setSession(null)
            await session.destroy()
            throw error
        }

        this.session?.resize(this.size.columns, this.size.rows)
    }

    async initializeSession (): Promise<void> {
        await super.initializeSession()
        try {
            await this.initializeSessionMaybeMultiplex(true)
        } catch {
            try {
                await this.initializeSessionMaybeMultiplex(false)
            } catch (e) {
                console.error('SSH session initialization failed', e)
                this.write(colors.black.bgRed(' X ') + ' ' + colors.red(e.message) + '\r\n')
                return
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
        this.sftpPath = await this.session?.getWorkingDirectory() ?? this.sftpPath
        setTimeout(() => {
            this.sftpPanelVisible = true
        }, 100)
    }

    @HostListener('click')
    onClick (): void {
        this.sftpPanelVisible = false
    }

    protected isSessionExplicitlyTerminated (): boolean {
        return super.isSessionExplicitlyTerminated() ||
        this.recentInputs.charCodeAt(this.recentInputs.length - 1) === 4 ||
        this.recentInputs.endsWith('exit\r')
    }
}
