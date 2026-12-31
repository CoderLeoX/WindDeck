// Match ConfigService's JSON persistence boundary, which materializes
// ConfigProxy getters. clone-deep treats non-plain class instances as
// identities and is not sufficient for an independent saved layout.
const CONFIG_PROXY_HELPERS = new Set(['__getValue', '__getDefault', '__setDefaults', '__setValue', '__cleanup'])

export function detachLayoutRecoveryToken<T> (token: T): T {
    const serialized = JSON.stringify(token, function (this: unknown, key, value) {
        if (typeof value === 'number' && !Number.isFinite(value)) { throw new Error('Invalid layout number') }
        if (typeof value === 'function' && !CONFIG_PROXY_HELPERS.has(key) ||
            typeof value === 'symbol' || typeof value === 'bigint' ||
            typeof value === 'undefined' && Array.isArray(this)) {
            throw new Error('Unsupported layout data')
        }
        // ConfigProxy's enumerable helper functions and undefined object
        // properties are scrubbed exactly as in ConfigService.save().
        return value
    })
    if (typeof serialized !== 'string') { throw new Error('Invalid layout data') }
    return JSON.parse(serialized)
}
