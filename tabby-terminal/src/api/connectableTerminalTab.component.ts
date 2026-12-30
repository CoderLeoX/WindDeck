import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'

import { Injector, Component } from '@angular/core'

import { first } from 'rxjs'

import { ConnectableTerminalProfile } from './interfaces'
import { BaseTerminalTabComponent } from './baseTerminalTab.component'
import { GetRecoveryTokenOptions, ProfilesService, RecoveryToken, describeWorkspaceConnection, WorkspaceConnectionAction, WorkspaceConnectionControl, WorkspaceConnectionPhase } from 'tabby-core'


/**
 * A class to base your custom connectable terminal tabs on
 */
@Component({ template: '' })
export abstract class ConnectableTerminalTabComponent<P extends ConnectableTerminalProfile> extends BaseTerminalTabComponent<P> {

    protected reconnectOffered = false
    protected isDisconnectedByHand = false
    private workspaceConnectionInitializers = 0
    private workspaceConnectionAction: WorkspaceConnectionAction|null = null

    protected get workspaceConnectionBlocked (): WorkspaceConnectionPhase|null { return null }
    protected get workspaceConnectionLive (): boolean { return this.session?.open === true }
    protected get workspaceConnectionRecoverySuggested (): boolean { return false }
    protected get workspaceReconnectBlockedReason (): string|undefined { return undefined }

    get workspaceConnection (): WorkspaceConnectionControl {
        return describeWorkspaceConnection({
            ready: !!this.frontend,
            open: this.workspaceConnectionLive,
            blocked: this.workspaceConnectionBlocked,
            action: this.workspaceConnectionAction,
            initializing: this.workspaceConnectionInitializers > 0,
            recoverySuggested: this.workspaceConnectionRecoverySuggested,
            reconnectBlockedReason: this.workspaceReconnectBlockedReason,
        })
    }

    /** Observe existing protocol initialization without changing its ordering or leases. */
    protected async trackWorkspaceConnectionInitialization (initialize: () => Promise<void>): Promise<void> {
        ++this.workspaceConnectionInitializers
        try {
            await initialize()
        } finally {
            --this.workspaceConnectionInitializers
        }
    }

    /** An explicit local abort may be permitted by the transport, never by Workbench. */
    protected get workspacePaneEmergencyDisconnectAllowed (): boolean { return false }

    get canDisconnectFromPane (): boolean {
        return this.workspaceConnection.canDisconnect ||
            (!this.workspaceConnectionAction && this.workspaceConnectionInitializers === 0 &&
                !!this.frontend && this.workspaceConnectionLive &&
                this.workspaceConnectionBlocked === 'Transfer or I/O busy' &&
                this.workspacePaneEmergencyDisconnectAllowed)
    }

    async disconnectFromPane (): Promise<void> {
        await this.runConnectionAction('disconnect', true)
    }

    /** One explicit action, already bound to the focused pane. No transport bypass. */
    async runWorkspaceConnectionAction (action: WorkspaceConnectionAction): Promise<void> {
        await this.runConnectionAction(action, false)
    }

    private async runConnectionAction (action: WorkspaceConnectionAction, fromPane: boolean): Promise<void> {
        if (action !== 'reconnect' && action !== 'disconnect') { return }
        const state = this.workspaceConnection
        if ((action === 'reconnect' && !state.canReconnect) ||
            (action === 'disconnect' && !(fromPane ? this.canDisconnectFromPane : state.canDisconnect))) {
            return
        }
        this.workspaceConnectionAction = action
        try {
            if (action === 'reconnect') {
                await this.reconnect()
            } else {
                await this.disconnect()
            }
        } finally {
            this.workspaceConnectionAction = null
        }
    }

    constructor (protected injector: Injector) {
        super(injector)
    }

    ngOnInit (): void {
        this.logger = this.log.create(`${this.profile.type}Tab`)

        super.ngOnInit()
    }

    protected onFrontendReady (): void {
        this.initializeSession().then(() => {
            this.clearServiceMessagesOnConnect()
        })
        super.onFrontendReady()
    }

    /**
    * Initialize Connectable Session.
    * Set reconnectOffered to false
    */
    async initializeSession (): Promise<void> {
        this.reconnectOffered = false
        this.isDisconnectedByHand = false
    }

    /**
    * Method called when session is destroyed. Handle the tab behavior on session end for connectable tab
    */
    protected onSessionDestroyed (): void {
        super.onSessionDestroyed()

        if (this.frontend) {
            this.frontend.resetTerminalModes()
            if (this.profile.behaviorOnSessionEnd === 'reconnect' && !this.isDisconnectedByHand) {
                this.reconnect()
            } else if (this.profile.behaviorOnSessionEnd === 'keep' || !this.shouldTabBeDestroyedOnSessionClose()) {
                this.offerReconnection()
            }
        }
    }

    /**
    * Offering reconnection to the user if it hasn't been done yet.
    * Set reconnectOffered to true
    */
    offerReconnection (): void {
        if (!this.reconnectOffered) {
            this.reconnectOffered = true
            this.write(this.translate.instant(_('Press any key to reconnect')) + '\r\n')
            this.input$.pipe(first()).subscribe(() => {
                if (!this.session?.open && this.reconnectOffered) {
                    this.reconnect()
                }
            })
        }
    }

    /**
     * Return true if tab should be destroyed on session closed.
     */
    protected shouldTabBeDestroyedOnSessionClose (): boolean {
        if (this.isDisconnectedByHand) {
            return false
        }
        return super.shouldTabBeDestroyedOnSessionClose()
    }

    async getRecoveryToken (options?: GetRecoveryTokenOptions): Promise<RecoveryToken> {
        return {
            type: `app:${this.profile.type}-tab`,
            profile: this.profile,
            savedState: options?.includeState && this.frontend?.saveState(),
        }
    }

    async disconnect (): Promise<void> {
        this.isDisconnectedByHand = true
        await this.session?.destroy()
    }

    async reconnect (): Promise<void> {
        this.session?.destroy()
        this.frontend?.resetTerminalModes()
        this.profile = this.injector.get(ProfilesService).refreshConfigProxyForProfile(this.profile)
        await this.initializeSession()
        this.clearServiceMessagesOnConnect()
        this.session?.releaseInitialDataBuffer()
    }

    private clearServiceMessagesOnConnect (): void {
        if (this.profile.clearServiceMessagesOnConnect && this.session?.open) {
            this.frontend?.clear()
        }
    }

}
