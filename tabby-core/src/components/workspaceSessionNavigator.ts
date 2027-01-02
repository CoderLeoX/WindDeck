import type { PartialProfile, Profile, ProfileGroup } from '../api/profileProvider'
import { savedProfileKey } from './profileTreeOpenSessions'
import { profileTreeEndpoint } from './profileTreeSearch'
import { parseWorkspaceSSHAddress } from './workspaceAddress'

export type NavigatorScope = 'folder'|'level'|'protocol'|'all'
export interface NavigatorFolder {
    id: string
    parent: string
    path: string
    chain: readonly Partial<ProfileGroup>[]
}
export interface NavigatorRow<T> {
    kind: 'live'|'saved'
    identity: T | PartialProfile<Profile>
    profile?: PartialProfile<Profile>
    profileKey?: string
    protocol: 'ssh'|'serial'
    title: string
    folder?: NavigatorFolder
    groupId?: string
    endpoint: string
    ordinal: string
    active: boolean
    enabled: boolean
}
export interface NavigatorSession<T> {
    tab: T
    title: string
    profile?: PartialProfile<Profile>
    ordinal: string
    active: boolean
}

/** Reject cyclic, missing, duplicate or replaced folder identities. */
export function navigatorFolder (groups: readonly Partial<ProfileGroup>[], id: string): NavigatorFolder|undefined {
    if (!id) { return { id: '', parent: '', path: '', chain: [] } }
    const chain: Partial<ProfileGroup>[] = []
    const names: string[] = []
    const seen = new Set<string>()
    let current = id
    let parent = ''
    while (current) {
        const matching = groups.filter(group => group.id === current)
        if (matching.length !== 1 || seen.has(current) || chain.length >= 30) { return undefined }
        const group = matching[0]
        seen.add(current)
        chain.push(group)
        names.unshift(group.name || current)
        if (current === id) { parent = group.parentGroupId || '' }
        current = group.parentGroupId || ''
    }
    return { id, parent, path: names.join(' / '), chain }
}

function supportedProtocol (profile?: PartialProfile<Profile>): 'ssh'|'serial'|undefined {
    return profile?.type === 'ssh' || profile?.type === 'serial' ? profile.type : undefined
}

export function navigatorRows<T> (
    groups: readonly Partial<ProfileGroup>[],
    saved: readonly PartialProfile<Profile>[],
    live: readonly NavigatorSession<T>[],
    resolveSaved: (profile: PartialProfile<Profile>) => PartialProfile<Profile>|undefined,
    canLocate: (profile: PartialProfile<Profile>) => boolean,
): NavigatorRow<T>[] {
    const rows: NavigatorRow<T>[] = []
    const folders = new Map<string, NavigatorFolder|undefined>()
    const folderFor = (id: string): NavigatorFolder|undefined => {
        if (!folders.has(id)) { folders.set(id, navigatorFolder(groups, id)) }
        return folders.get(id)
    }
    for (const entry of live) {
        const protocol = supportedProtocol(entry.profile)
        if (!entry.profile || !protocol) { continue }
        const profile = resolveSaved(entry.profile)
        rows.push({
            kind: 'live', identity: entry.tab, profile, profileKey: savedProfileKey(profile),
            protocol, title: entry.title, folder: profile ? folderFor(profile.group || '') : undefined,
            groupId: profile ? profile.group || '' : undefined,
            endpoint: profileTreeEndpoint(protocol, entry.profile.options), ordinal: entry.ordinal,
            active: entry.active, enabled: true,
        })
    }
    for (const profile of saved) {
        const protocol = supportedProtocol(profile)
        const key = savedProfileKey(profile)
        if (!protocol || !key || resolveSaved(profile) !== profile) { continue }
        const folder = folderFor(profile.group || '')
        rows.push({
            kind: 'saved', identity: profile, profile, profileKey: key,
            protocol, title: profile.name || '', folder, groupId: profile.group || '',
            endpoint: profileTreeEndpoint(protocol, profile.options), ordinal: '', active: false,
            enabled: !!folder && canLocate(profile),
        })
    }
    const duplicates = new Map<string, NavigatorRow<T>[]>()
    for (const row of rows) {
        if (row.kind !== 'saved') { continue }
        const key = JSON.stringify([row.protocol, row.title, row.folder?.path, row.endpoint])
        const matches = duplicates.get(key) ?? []
        matches.push(row)
        duplicates.set(key, matches)
    }
    for (const matches of duplicates.values()) {
        if (matches.length > 1) { matches.forEach((row, i) => { row.ordinal = (i + 1) + '/' + matches.length }) }
    }
    return rows
}

/** Saved SSH connect is a separate explicit action, never a row default.
 * Require an explicit valid destination, not a guessed profile default. */
export function navigatorConnectAddress<T> (row: NavigatorRow<T>): string|null {
    if (row.kind !== 'saved' || row.protocol !== 'ssh' || !row.enabled || row.profile?.type !== 'ssh' ||
        row.identity !== row.profile || !row.profileKey || !row.endpoint) { return null }
    const port = row.profile.options?.port
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) { return null }
    const address = parseWorkspaceSSHAddress(row.endpoint)
    return address?.options.port === port ? address.name : null
}

export function navigatorScopeMatches<T> (row: NavigatorRow<T>, scope: NavigatorScope, protocol: 'ssh'|'serial', folder?: NavigatorFolder): boolean {
    if (scope === 'all') { return true }
    if (scope === 'protocol') { return row.protocol === protocol }
    if (!folder || !row.folder) { return false }
    return scope === 'folder' ? row.folder.id === folder.id : row.folder.parent === folder.parent
}

export function sameNavigatorFolder (a?: NavigatorFolder, b?: NavigatorFolder): boolean {
    return !a || !b ? a === b : a.id === b.id && a.parent === b.parent && a.path === b.path &&
        a.chain.length === b.chain.length && a.chain.every((group, i) => group === b.chain[i])
}

/** No stale same-name replacement, moved folder, changed endpoint, or new
 * duplicate may substitute for the exact row originally presented. */
export function sameNavigatorRow<T> (a: NavigatorRow<T>, b: NavigatorRow<T>): boolean {
    return a.kind === b.kind && a.identity === b.identity && a.profile === b.profile &&
        a.profileKey === b.profileKey && a.protocol === b.protocol && a.title === b.title &&
        a.endpoint === b.endpoint && a.ordinal === b.ordinal && a.groupId === b.groupId && sameNavigatorFolder(a.folder, b.folder)
}
