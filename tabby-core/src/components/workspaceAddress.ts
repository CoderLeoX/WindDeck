// Deliberately narrower than the profile selector. The address bar accepts
// only unambiguous DNS/IPv4/bracketed IPv6 SSH destinations, never credentials or commands.
export interface WorkspaceSSHAddress {
    type: 'ssh'
    name: string
    options: { host: string, port: number }
}

export function parseWorkspaceSSHAddress (input: string): WorkspaceSSHAddress|null {
    // Validate raw text before trimming: a pasted newline/control must not
    // silently turn into a different address or a new connection.
    if (/[\x00-\x1f\x7f-\x9f]/.test(input)) { return null }
    const query = input.trim()
    if (!query || query.length > 300 || /\s/.test(query)) { return null }
    const address = query.replace(/^ssh:\/\//i, '')
    // Brackets distinguish IPv6 literal from the port; never guess for raw
    // colon-separated input. URL validates and canonicalizes the address only
    // after strict literal syntax rules exclude scopes, paths and credentials.
    const ipv6 = /^(\[[a-f0-9:.]+\])(?::([0-9]{1,5}))?$/i.exec(address)
    if (ipv6) {
        const port = ipv6[2] === undefined ? 22 : Number(ipv6[2])
        if (port < 1 || port > 65535) { return null }
        try {
            const literal = new URL('http://' + ipv6[1]).hostname
            if (!literal.startsWith('[') || !literal.endsWith(']')) { return null }
            return { type: 'ssh', name: 'ssh://' + literal + ':' + port, options: { host: literal.slice(1, -1), port } }
        } catch {
            return null
        }
    }
    const match = /^([a-z0-9.-]+)(?::([0-9]{1,5}))?$/i.exec(address)
    if (!match) { return null }
    const host = match[1].toLowerCase()
    const port = match[2] === undefined ? 22 : Number(match[2])
    if (port < 1 || port > 65535) { return null }
    const labels = host.replace(/\.$/, '').split('.')
    if (host.length > 253 || labels.some(label =>
        !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) { return null }
    // Some socket resolvers accept numeric IPv4 shorthand, octal or hex.
    // Do not allow a displayed destination to resolve under those alternate forms.
    if (labels.every(label => /^(?:[0-9]+|0x[0-9a-f]+)$/i.test(label)) &&
        (host !== labels.join('.') || labels.length !== 4 ||
            labels.some(label => !/^(0|[1-9][0-9]{0,2})$/.test(label) || Number(label) > 255))) { return null }
    return { type: 'ssh', name: 'ssh://' + host + ':' + port, options: { host, port } }
}
