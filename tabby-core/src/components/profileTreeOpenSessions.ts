// Keep the sidebar an identity-based view of already-open terminal tabs.
// This helper has no knowledge of profiles service, connection or recovery.
export interface OpenSessionEntry<T> {
    tab: T
    root: T
    title: string
    active: boolean
    ordinal: number
    duplicateCount: number
}

export interface OpenSessionAdapter<T> {
    leaves: (root: T) => readonly T[]
    focusedLeaf: (root: T) => T|null
    isSession: (tab: T) => boolean
    title: (tab: T) => string
}

export function getOpenSessions<T> (roots: readonly T[], activeRoot: T|null, adapter: OpenSessionAdapter<T>): OpenSessionEntry<T>[] {
    const entries: OpenSessionEntry<T>[] = []
    const seen = new Set<T>()
    const counts = new Map<string, number>()
    for (const root of roots) {
        const activeLeaf = root === activeRoot ? adapter.focusedLeaf(root) : null
        for (const tab of adapter.leaves(root)) {
            if (seen.has(tab) || !adapter.isSession(tab)) {
                continue
            }
            seen.add(tab)
            const title = adapter.title(tab)
            const ordinal = (counts.get(title) ?? 0) + 1
            counts.set(title, ordinal)
            entries.push({ tab, root, title, active: tab === activeLeaf, ordinal, duplicateCount: 0 })
        }
    }
    for (const entry of entries) {
        entry.duplicateCount = counts.get(entry.title)!
    }
    return entries
}

/** Re-resolve identity at click time; a closed or moved pane never starts a connection. */
export function selectOpenSession<T> (
    roots: () => readonly T[],
    tab: T,
    adapter: OpenSessionAdapter<T>,
    selectRoot: (root: T) => void,
    focusLeaf: (root: T, leaf: T) => void,
): boolean {
    const root = roots().find(candidate => adapter.leaves(candidate).includes(tab))
    if (root === undefined || !adapter.isSession(tab)) {
        return false
    }
    selectRoot(root)
    if (root !== tab && roots().includes(root) && adapter.leaves(root).includes(tab)) {
        focusLeaf(root, tab)
    }
    return true
}

/** Saved profile identity only: never match by mutable title, name, endpoint,
 * or settings. Missing IDs (old configs and unsaved quick connects) do not
 * bind a saved row to an unrelated terminal. */
export function savedProfileKey (profile?: { id?: string, type?: string, isBuiltin?: boolean, isTemplate?: boolean }): string|undefined {
    if (!profile || profile.isBuiltin || profile.isTemplate || typeof profile.id !== 'string' || !profile.id.trim() ||
        typeof profile.type !== 'string' || !profile.type.trim()) { return undefined }
    return JSON.stringify([profile.type, profile.id])
}

export interface OpenProfileSummary<T> {
    entries: OpenSessionEntry<T>[]
    active: boolean
}

export function indexOpenProfiles<T> (entries: readonly OpenSessionEntry<T>[], keyOf: (tab: T) => string|undefined): Map<string, OpenProfileSummary<T>> {
    const index = new Map<string, OpenProfileSummary<T>>()
    for (const entry of entries) {
        const key = keyOf(entry.tab)
        if (key === undefined) { continue }
        let summary = index.get(key)
        if (!summary) {
            summary = { entries: [], active: false }
            index.set(key, summary)
        }
        summary.entries.push(entry)
        summary.active = summary.active || entry.active
    }
    return index
}

/** Resolve against the live snapshot, but only allow pane objects presented
 * by this rendered badge. If a pane disappeared, do not jump to a replacement
 * or start another connection. Repeated explicit activation cycles duplicates. */
export function nextOpenProfilePane<T> (presented: OpenProfileSummary<T>, current: OpenProfileSummary<T>|undefined): OpenSessionEntry<T>|undefined {
    if (!current) { return undefined }
    const rendered = new Set(presented.entries.map(entry => entry.tab))
    const candidates = current.entries.filter(entry => rendered.has(entry.tab))
    if (!candidates.length) { return undefined }
    const active = candidates.findIndex(entry => entry.active)
    return candidates[(active + 1) % candidates.length]
}

/** Search the already-open leaf snapshot; never query saved profiles or
 * launch a connection. Labels are supplied by the visible session adapter. */
export interface OpenSessionSearchEntry<T> extends OpenSessionEntry<T> {
    profileName: string
    protocol: string
    endpoint: string
}

export function filterOpenSessionEntries<T> (entries: OpenSessionSearchEntry<T>[], query: string): OpenSessionSearchEntry<T>[] {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return entries.filter(entry => {
        const fields = [entry.title, entry.profileName, entry.protocol, entry.endpoint,
            entry.duplicateCount > 1 ? entry.ordinal + '/' + entry.duplicateCount : '']
            .join(' ').toLowerCase()
        return terms.every(term => fields.includes(term))
    })
}

/** Group by exact live root identity, never by display title/profile name. */
export interface OpenSessionGroup<T> {
    root: T
    entries: OpenSessionEntry<T>[]
}

export function groupOpenSessions<T> (entries: readonly OpenSessionEntry<T>[]): OpenSessionGroup<T>[] {
    const byRoot = new Map<T, OpenSessionGroup<T>>()
    for (const entry of entries) {
        let group = byRoot.get(entry.root)
        if (!group) {
            group = { root: entry.root, entries: [] }
            byRoot.set(entry.root, group)
        }
        group.entries.push(entry)
    }
    return [...byRoot.values()]
}

/** Local pointer reorder snapshot. It never invokes the tab drag/drop topology code. */
export interface OpenRootReorder<T> {
    source: T
    roots: readonly T[]
    pinned: readonly boolean[]
}

export function beginOpenRootReorder<T> (roots: readonly T[], source: T, pinned: (root: T) => boolean): OpenRootReorder<T>|undefined {
    if (!roots.includes(source) || new Set(roots).size !== roots.length) { return undefined }
    return { source, roots: [...roots], pinned: roots.map(pinned) }
}

export function resolveOpenRootReorder<T> (drag: OpenRootReorder<T>, roots: readonly T[], target: number, pinned: (root: T) => boolean): number|undefined {
    const from = drag.roots.indexOf(drag.source)
    if (from < 0 || !Number.isInteger(target) || target < 0 || target >= roots.length || target === from ||
        roots.length !== drag.roots.length || roots.some((root, i) => root !== drag.roots[i] || pinned(root) !== drag.pinned[i])) { return undefined }
    // Never cross pinned boundaries, including a malformed non-contiguous section.
    if (roots.slice(Math.min(from, target), Math.max(from, target) + 1).some(root => pinned(root) !== drag.pinned[from])) { return undefined }
    return target
}
