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
