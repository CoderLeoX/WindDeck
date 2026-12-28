/** Read-only state/guard for the current workspace SSH or serial connection. */
export type WorkspaceConnectionPhase =
    'Initializing'|'Connecting'|'Disconnecting'|'Closing'|'Recovering'|'Authenticating'|'Transfer or I/O busy'|
    'CH340 recovery suggested'|'Connected'|'Disconnected'

export type WorkspaceConnectionAction = 'reconnect'|'disconnect'

export interface WorkspaceConnectionControl {
    readonly phase: WorkspaceConnectionPhase
    readonly canReconnect: boolean
    readonly canDisconnect: boolean
    readonly reconnectBlockedReason?: string
}

export interface WorkspaceConnectionTab {
    readonly workspaceConnection: WorkspaceConnectionControl
    runWorkspaceConnectionAction (action: WorkspaceConnectionAction): Promise<void>
}

export function describeWorkspaceConnection (state: {
    ready: boolean
    open: boolean
    blocked: WorkspaceConnectionPhase|null
    action: WorkspaceConnectionAction|null
    initializing: boolean
    recoverySuggested: boolean
    reconnectBlockedReason?: string
}): WorkspaceConnectionControl {
    const phase = state.blocked ??
        (state.action === 'disconnect' ? 'Disconnecting' :
            state.action === 'reconnect' || state.initializing ? 'Connecting' :
                !state.ready ? 'Initializing' : state.open ? 'Connected' :
                    state.recoverySuggested ? 'CH340 recovery suggested' : 'Disconnected')
    const reason = phase === 'Connected' ? state.reconnectBlockedReason : undefined
    return {
        phase,
        canReconnect: !reason && (phase === 'Connected' || phase === 'Disconnected' || phase === 'CH340 recovery suggested'),
        canDisconnect: phase === 'Connected',
        ...(reason ? { reconnectBlockedReason: reason } : {}),
    }
}
