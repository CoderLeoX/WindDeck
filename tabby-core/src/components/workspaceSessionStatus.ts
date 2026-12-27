// Read-only view of the selected session. No profile secrets or IO methods.
export interface WorkspaceSessionStatus {
    title: string
    protocol: 'Serial'|'SSH'
    open: boolean
    serialDetails: string
}

interface SessionTabSnapshot {
    displayTitle?: unknown
    profile?: { type?: unknown }|null
    session?: {
        open?: unknown
        serial?: {
            isOpen?: unknown
            path?: unknown
            baudRate?: unknown
            settings?: { dataBits?: unknown; parity?: unknown; stopBits?: unknown }
        }|null
    }|null
}

function serialDetails (stream: NonNullable<NonNullable<SessionTabSnapshot['session']>['serial']>): string {
    const details: string[] = []
    if (typeof stream.path === 'string' && stream.path.trim()) {
        details.push(stream.path)
    }
    if (typeof stream.baudRate === 'number' && Number.isSafeInteger(stream.baudRate) && stream.baudRate > 0) {
        details.push(String(stream.baudRate))
    }
    const settings = stream.settings
    const parity = settings?.parity
    const parityCode = parity === 'none' ? 'N' : parity === 'odd' ? 'O' : parity === 'even' ? 'E' : parity === 'mark' ? 'M' : parity === 'space' ? 'S' : ''
    const data = settings?.dataBits
    const stop = settings?.stopBits
    if (typeof data === 'number' && [5, 6, 7, 8].includes(data)
        && typeof stop === 'number' && [1, 1.5, 2].includes(stop) && parityCode) {
        details.push(`${data}${parityCode}${stop}`)
    }
    return details.join(' · ')
}

/** Only the focused Serial/SSH shell is described; profile targets are never inferred. */
export function describeWorkspaceSession (tab: SessionTabSnapshot|null): WorkspaceSessionStatus|null {
    const type = tab?.profile?.type
    if (!tab || (type !== 'serial' && type !== 'ssh')) {
        return null
    }
    const title = typeof tab.displayTitle === 'string' ? tab.displayTitle : ''
    const stream = tab.session?.serial
    const open = tab.session?.open === true && (type !== 'serial' || stream?.isOpen === true)
    return {
        title,
        protocol: type === 'serial' ? 'Serial' : 'SSH',
        open,
        serialDetails: type === 'serial' && open && stream ? serialDetails(stream) : '',
    }
}
