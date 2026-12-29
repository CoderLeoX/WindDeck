// Pure helpers for the saved-profile tree. Never enumerate native devices,
// resolve credentials, connect, or store profile data.
import type { PartialProfile, Profile } from '../api/profileProvider'
import { profileTreeEndpoint } from './profileTreeSearch'

export interface SessionFolder {
    id: string
    name: string
    parentGroupId?: string
}
export interface SessionFolderChoice {
    id: string
    path: string
    ambiguous: boolean
}

/** Real folders only; malformed legacy hierarchies cannot become move
 * targets. Full paths distinguish same-name children in different parents.
 * Duplicate absolute paths are shown disabled, not guessed by name. */
export function sessionFolderChoices (groups: readonly SessionFolder[]): SessionFolderChoice[] {
    const byId = new Map<string, SessionFolder>()
    const duplicateIds = new Set<string>()
    for (const group of groups) {
        if (typeof group.id !== 'string' || !group.id.trim()) { continue }
        if (byId.has(group.id)) { duplicateIds.add(group.id) }
        byId.set(group.id, group)
    }
    const choices: SessionFolderChoice[] = []
    const counts = new Map<string, number>()
    for (const group of byId.values()) {
        const names: string[] = []
        const seen = new Set<string>()
        let id: string|undefined = group.id
        let valid = true
        while (id) {
            const entry = byId.get(id)
            if (!entry || duplicateIds.has(id) || seen.has(id) || seen.size >= 30 ||
                typeof entry.name !== 'string' || !entry.name.trim()) {
                valid = false
                break
            }
            seen.add(id)
            names.unshift(entry.name)
            id = entry.parentGroupId
        }
        if (!valid) { continue }
        const path = names.join(' / ')
        counts.set(path, (counts.get(path) ?? 0) + 1)
        choices.push({ id: group.id, path, ambiguous: false })
    }
    for (const choice of choices) { choice.ambiguous = counts.get(choice.path)! > 1 }
    return choices.sort((a, b) => a.path.localeCompare(b.path))
}

/** Reuse the existing profile editor and storage rather than copy a profile's
 * complete options object. Only explicit endpoint/presentation settings for
 * SSH/serial are copied; passwords, names of users, key refs, scripts, paths,
 * forwarding, proxy settings and recording setup are never read/copied. */
export function duplicateEndpointDraft (profile: PartialProfile<Profile>, name: string): PartialProfile<Profile>|undefined {
    if (profile.type !== 'ssh' && profile.type !== 'serial') { return undefined }
    const options = profile.options ?? {}
    const draftOptions: Record<string, unknown> = {}
    if (profile.type === 'ssh') {
        if (typeof options.host === 'string' && profileTreeEndpoint('ssh', { host: options.host })) {
            draftOptions.host = options.host
        }
        if (Number.isInteger(options.port) && options.port > 0 && options.port <= 65535) { draftOptions.port = options.port }
    } else {
        const port = profileTreeEndpoint('serial', { port: options.port })
        if (port) { draftOptions.port = port }
        if (Number.isSafeInteger(options.baudrate) && options.baudrate > 0) { draftOptions.baudrate = options.baudrate }
        if ([5, 6, 7, 8].includes(options.databits)) { draftOptions.databits = options.databits }
        if ([1, 1.5, 2].includes(options.stopbits)) { draftOptions.stopbits = options.stopbits }
        if (['none', 'even', 'odd', 'mark', 'space'].includes(options.parity)) { draftOptions.parity = options.parity }
        for (const key of ['rtscts', 'xon', 'xoff', 'xany']) {
            if (typeof options[key] === 'boolean') { draftOptions[key] = options[key] }
        }
    }
    return {
        type: profile.type, name, group: profile.group ?? '', options: draftOptions,
        ...(typeof profile.icon === 'string' ? { icon: profile.icon } : {}),
        ...(typeof profile.color === 'string' ? { color: profile.color } : {}),
        isBuiltin: false, isTemplate: false,
    }
}
