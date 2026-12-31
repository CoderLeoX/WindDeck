import { Observable, Subject } from 'rxjs'
import stripAnsi from 'strip-ansi'
import { Injector } from '@angular/core'
import { LogService } from 'tabby-core'
import { BaseSession, UTF8SplitterMiddleware, InputProcessor, formatSSHQuickCommandEndpoint } from 'tabby-terminal'
import { SSHSession } from './ssh'
import { openShellChannelForProfile } from './shellChannel'
import { receiveSSHShellData } from './shellReceive'
import type { SerialRecordingController } from 'tabby-terminal'
import { SSHProfile } from '../api'
import * as russh from 'russh'


export class SSHShellSession extends BaseSession {
    shell?: russh.Channel
    get serviceMessage$ (): Observable<string> { return this.serviceMessage }
    private serviceMessage = new Subject<string>()
    /** `null` once the shell is being torn down */
    private ssh: SSHSession|null
    private writing: Promise<void> = Promise.resolve()
    private rxSubscription?: { unsubscribe(): void }
    private sshRefHeld = false
    readonly recordingEndpoint: string
    readonly quickCommandEndpoint: string|null
    private readonly quickCommandScriptsInitiallyEmpty: boolean

    get quickCommandInputAvailable (): boolean {
        const scripts = this.profile.options.scripts
        return this.open && this.quickCommandScriptsInitiallyEmpty && Array.isArray(scripts) && scripts.length === 0
    }

    constructor (
        injector: Injector,
        ssh: SSHSession,
        private profile: SSHProfile,
        private recording?: SerialRecordingController,
    ) {
        super(injector.get(LogService).create(`ssh-shell-${profile.options.host}-${profile.options.port}`))
        this.ssh = ssh
        // This is the authenticated connection's configured destination, not a live peer address.
        this.recordingEndpoint = `${ssh.profile.options.host}:${ssh.profile.options.port ?? 22}`
        this.quickCommandEndpoint = formatSSHQuickCommandEndpoint(ssh.profile.options.host, ssh.profile.options.port)
        this.quickCommandScriptsInitiallyEmpty = Array.isArray(profile.options.scripts) && profile.options.scripts.length === 0
        this.setLoginScriptsOptions(this.profile.options)
        this.ssh.serviceMessage$.subscribe(m => this.serviceMessage.next(m))
        this.middleware.push(new UTF8SplitterMiddleware())
        this.middleware.push(new InputProcessor(profile.options.input))
    }

    async start (): Promise<void> {
        if (!this.ssh) {
            throw new Error('SSH session not set')
        }

        this.ssh.ref()
        this.sshRefHeld = true
        this.ssh.willDestroy$.subscribe(() => {
            this.destroy()
        })

        this.logger.debug('Opening shell')

        try {
            await this.recording?.prepareConnection(this.profile.options.recording, this.profile.name, this.recordingEndpoint)
            if (!this.ssh) throw new Error('SSH session closed during initialization')
            const shell = await openShellChannelForProfile(this.ssh, this.profile, channel => {
                if (!this.ssh) throw new Error('SSH session closed during initialization')
                this.shell = channel
                this.rxSubscription = channel.data$.subscribe(data => {
                    if (this.ssh) receiveSSHShellData(data, (bytes, at) => this.emitOutput(bytes, at.getTime()), this.recording)
                })
            })
            if (!this.ssh) {
                await shell.close()
                throw new Error('SSH session closed during initialization')
            }
            this.shell = shell
        } catch (err) {
            this.rxSubscription?.unsubscribe()
            this.rxSubscription = undefined
            if (err.toString().includes('Unable to request X11')) {
                this.emitServiceMessage('    Make sure `xauth` is installed on the remote side')
            }
            throw new Error(`Remote rejected opening a shell channel: ${err}`)
        }

        this.open = true
        this.logger.debug('Shell open')

        this.loginScriptProcessor?.executeUnconditionalScripts()

        this.shell.eof$.subscribe(() => {
            this.logger.info('Shell session ended (EOF)')
            if (this.open) {
                this.destroy()
            }
        })

        // The server is not required to send CHANNEL_EOF before CHANNEL_CLOSE -
        // whether it does is timing-dependent (e.g. when a `sudo` child process
        // delays the pty EOF), so rely on the channel close as well, otherwise
        // the session sometimes stays open after the remote shell has exited.
        this.shell.closed$.subscribe(() => {
            this.logger.info('Shell session ended (channel closed)')
            if (this.open) {
                this.destroy()
            }
        })

        // Must run after the output subscriptions above are wired, otherwise the
        // command echo and anything the remote prints in response is dropped.
        if (this.profile.options.cwd) {
            this.changeInitialDirectory(this.profile.options.cwd)
        }
    }

    emitServiceMessage (msg: string): void {
        this.serviceMessage.next(msg)
        this.logger.info(stripAnsi(msg))
    }

    resize (columns: number, rows: number): void {
        if (!this.shell || !this.ssh) {
            return
        }
        this.shell.resizePTY({
            columns,
            rows,
            pixHeight: 0,
            pixWidth: 0,
        }).catch(error => {
            if (this.ssh) {
                this.logger.error('Could not resize SSH shell', error)
            }
        })
    }

    write (data: Buffer): void {
        const shell = this.shell
        if (!shell) {
            return
        }
        // Each native write is its own async task; unless chained they can
        // reach the channel out of order (corrupts ZMODEM uploads).
        this.writing = this.writing
            .then(() => shell.write(new Uint8Array(data)))
            .catch(error => this.logger.debug('Shell write failed', error))
    }

    kill (_signal?: string): void {
        // this.shell?.signal(signal ?? 'TERM')
    }

    async destroy (): Promise<void> {
        // unref() can destroy the SSH session, whose willDestroy$ calls back into here
        const ssh = this.ssh
        if (!ssh) {
            return
        }
        this.ssh = null
        this.rxSubscription?.unsubscribe()
        this.rxSubscription = undefined
        void this.recording?.flush()
        this.logger.debug('Closing shell')
        this.serviceMessage.complete()
        this.kill()
        // Close this shell even when another multiplexed tab owns the transport.
        void this.shell?.close().catch(error => this.logger.debug('Could not close SSH shell channel', error))
        if (this.sshRefHeld) {
            this.sshRefHeld = false
            ssh.unref()
        }
        await super.destroy()
    }

    async getChildProcesses (): Promise<any[]> {
        return []
    }

    async gracefullyKillProcess (): Promise<void> {
        this.kill('TERM')
    }

    private changeInitialDirectory (dir: string): void {
        // The leading space keeps the command out of shell history on shells with HISTCONTROL=ignorespace
        this.write(Buffer.from(` cd -- '${dir.replace(/'/g, `'\\''`)}'\n`))
    }

    supportsWorkingDirectory (): boolean {
        return !!this.reportedCWD
    }

    async getWorkingDirectory (): Promise<string|null> {
        return this.reportedCWD ?? null
    }
}
