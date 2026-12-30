// Deliberately narrower than the profile selector. Address-bar input is an
// explicit new SSH connection, never an implicit lookup of a saved profile.
export interface WorkspaceSSHAddress {
    type: 'ssh'
    name: string
    options: { host: string, port: number }
}

export function parseWorkspaceSSHAddress (input: string): WorkspaceSSHAddress|null {
    const query = input.trim()
    if (!query || query.length > 300 || /[\s\x00-\x1f\x7f]/.test(query)) { return null }
    const address = query.replace(/^ssh:\/\//i, '')
    // Reject credentials, paths, queries, fragments and unsupported schemes.
    if (/[@\/?#\\%]/.test(address)) { return null }
    const match = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::([0-9]{1,5}))?$/i.exec(address)
    if (!match) { return null }
    let host = match[1].toLowerCase()
    const port = match[2] === undefined ? 22 : Number(match[2])
    if (port < 1 || port > 65535) { return null }
    let displayHost = host
    if (host.startsWith('[')) {
        try {
            displayHost = new URL('http://' + host + '/').hostname
            host = displayHost.slice(1, -1)
        } catch { return null }
    } else {
        const labels = host.replace(/\.$/, '').split('.')
        if (host.length > 253 || labels.some(label =>
            !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) { return null }
        if (/^[0-9.]+$/.test(host) &&
            (labels.length !== 4 || labels.some(label => !/^(0|[1-9][0-9]{0,2})$/.test(label) || Number(label) > 255))) { return null }
    }
    return { type: 'ssh', name: 'ssh://' + displayHost + ':' + port, options: { host, port } }
}
