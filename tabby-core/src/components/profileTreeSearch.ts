/** Search only the explicit connection address fields, never the remaining options. */
export function profileTreeEndpoint (type: string, options: unknown): string {
    if (!options || typeof options !== 'object') { return '' }
    const endpoint = options as { host?: unknown, port?: unknown }
    if (type === 'ssh') {
        const host = endpoint.host
        if (typeof host !== 'string' || !host.length || host.length > 253 || !/^[A-Za-z0-9._:%\[\]-]+$/.test(host)) {
            return ''
        }
        const rawAddress = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
        if (rawAddress.includes(':')) {
            // Reject user:secret and other malformed colon-delimited strings.
            if ((rawAddress.match(/:/g) ?? []).length < 2 || !/^[0-9a-f:.]+(?:%[a-z0-9._-]+)?$/i.test(rawAddress)) { return '' }
        } else if (!/^[a-z0-9._-]+$/i.test(rawAddress)) { return '' }
        const port = endpoint.port
        const validPort = typeof port === 'number' && Number.isInteger(port) && port > 0 && port <= 65535
        const address = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
        return validPort ? `${address}:${port}` : host
    }
    if (type === 'serial' && typeof endpoint.port === 'string') {
        // Windows COM names only; don't add arbitrary device/file paths.
        const port = endpoint.port.replace(/^\\\\\.\\/, '')
        return /^COM[1-9]\d*$/i.test(port) ? port.toUpperCase() : ''
    }
    return ''
}
