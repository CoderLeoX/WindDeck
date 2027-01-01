import { v4 as uuidv4 } from 'uuid'
import type { PartialProfile, Profile, PartialProfileGroup, ProfileGroup } from '../api/profileProvider'
import { parseWorkspaceSSHAddress } from './workspaceAddress'

export const WINDTERM_IMPORT_MAX_BYTES = 2 * 1024 * 1024
export const WINDTERM_IMPORT_MAX_ROWS = 500

type ImportProtocol = 'ssh'|'serial'
type ImportReason = 'invalid'|'unsupported'|'unavailable'|'duplicate'|'existing'
interface ImportIssue { row: number, reason: ImportReason }
interface SSHOptions { host: string, port: number, user: string }
interface SerialOptions {
    port: string, baudrate: number, databits: number, stopbits: number, parity: string,
    rtscts: boolean, xon: boolean, xoff: boolean, xany: boolean,
}
interface ImportRowBase { row: number, name: string, folders: string[], endpoint: string }
export type WindTermImportRow = (ImportRowBase & { type: 'ssh', options: SSHOptions }) |
    (ImportRowBase & { type: 'serial', options: SerialOptions })
export interface WindTermImportParsed { total: number, rows: WindTermImportRow[], issues: ImportIssue[] }
export interface WindTermImportContext {
    rootNames: string[], profileKeys: string[], available: ImportProtocol[],
    signature: string,
}
export interface WindTermImportPlan extends WindTermImportParsed { rootName: string }

const controls = /[\x00-\x1f\x7f-\x9f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ud800-\udfff]/u
const fold = (value: string): string => value.toLowerCase()
const object = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value)
const scalar = (value: unknown): string|number|boolean|null =>
    typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : null

function label (value: unknown): string|null {
    if (typeof value !== 'string' || controls.test(value)) { return null }
    const name = value.trim().normalize('NFC')
    return name && name.length <= 100 && name !== '.' && name !== '..' && !/[\\/:<>|?*"]/u.test(name) ? name : null
}

function folders (value: unknown): string[]|null {
    if (value === undefined || value === '') { return [] }
    if (typeof value !== 'string' || value.length > 800) { return null }
    const parts = value.split('/').map(label)
    return parts.length <= 8 && parts.every((part): part is string => part !== null) ? parts as string[] : null
}

function ssh (target: unknown, value: unknown): SSHOptions|null {
    if (typeof target !== 'string' || target.length > 320 || controls.test(target)) { return null }
    const match = /^(?:([a-z0-9_.-]{1,64})@)?([a-z0-9.-]+)$/i.exec(target)
    if (!match || match[1]?.startsWith('-')) { return null }
    const port = value === undefined ? 22 : value
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) { return null }
    const address = parseWorkspaceSSHAddress(match[2] + ':' + port)
    return address ? { ...address.options, user: match[1] ?? '' } : null
}

function device (value: unknown): string|null {
    if (typeof value !== 'string' || value.length > 200 || controls.test(value)) { return null }
    const com = /^(?:\\\\\.\\)?COM([1-9][0-9]{0,3})$/i.exec(value)
    if (com) { return 'COM' + com[1] }
    // Known serial-device namespaces only, never arbitrary/relative paths.
    if (!value.includes('..') && /^\/dev\/(?:tty(?:USB|ACM|S|AMA|SAC|HS|THS|AP)[0-9]+|(?:tty|cu)\.[a-z0-9._:+-]+|serial\/by-id\/[a-z0-9._:+-]+)$/i.test(value)) { return value }
    return null
}

function serial (source: Record<string, unknown>): SerialOptions|null {
    const port = device(source['session.target'])
    const baudrate = source['serial.baudRate'] === undefined ? 9600 : source['serial.baudRate']
    const databits = source['serial.dataBits'] === undefined ? 8 : source['serial.dataBits']
    const stopbits = source['serial.stopBits'] === undefined ? 1 : source['serial.stopBits']
    const parityValue = source['serial.parity'] === undefined ? 'None' : source['serial.parity']
    const controlValue = source['serial.flowControl'] === undefined ? 'None' : source['serial.flowControl']
    if (!port || typeof baudrate !== 'number' || !Number.isInteger(baudrate) || baudrate < 1 || baudrate > 4000000 ||
        typeof databits !== 'number' || ![5, 6, 7, 8].includes(databits) ||
        typeof stopbits !== 'number' || ![1, 1.5, 2].includes(stopbits) ||
        typeof parityValue !== 'string' || typeof controlValue !== 'string') { return null }
    const parity = fold(parityValue)
    const flow = fold(controlValue)
    if (!['none', 'even', 'odd', 'mark', 'space'].includes(parity) || !['none', 'rts/cts', 'xon/xoff'].includes(flow)) { return null }
    return { port, baudrate, databits, stopbits, parity, rtscts: flow === 'rts/cts', xon: flow === 'xon/xoff', xoff: flow === 'xon/xoff', xany: false }
}

function sshEndpoint (options: SSHOptions): string {
    return (options.user ? options.user + '@' : '') + options.host + ':' + options.port
}

function serialEndpoint (options: SerialOptions): string {
    return options.port + ' · ' + options.baudrate + ' · ' + options.databits + '/' + options.parity + '/' + options.stopbits +
        ' · ' + (options.rtscts ? 'RTS/CTS' : options.xon ? 'XON/XOFF' : 'none')
}

/** Strict JSON array or JSON object per line. The result contains allowlisted
 * connection coordinates only; no unknown source object is copied or retained. */
export function parseWindTermSessions (input: string): WindTermImportParsed|null {
    if (input.length > WINDTERM_IMPORT_MAX_BYTES || new TextEncoder().encode(input).length > WINDTERM_IMPORT_MAX_BYTES) { return null }
    const text = input.replace(/^\ufeff/, '').trim()
    if (!text) { return null }
    let entries: unknown
    try {
        if (text.startsWith('[')) { entries = JSON.parse(text) }
        else {
            const lines = text.split(/\r?\n/).filter(line => line.trim())
            if (lines.length > WINDTERM_IMPORT_MAX_ROWS) { return null }
            entries = lines.map(line => JSON.parse(line))
        }
    } catch { return null }
    if (!Array.isArray(entries) || !entries.length || entries.length > WINDTERM_IMPORT_MAX_ROWS) { return null }
    const rows: WindTermImportRow[] = []
    const issues: ImportIssue[] = []
    entries.forEach((entry: unknown, index: number) => {
        const row = index + 1
        const reject = (reason: ImportReason): void => { issues.push({ row, reason }) }
        if (!object(entry) || ['__proto__', 'prototype', 'constructor'].some(key => Object.prototype.hasOwnProperty.call(entry, key))) { return reject('invalid') }
        const protocol = entry['session.protocol']
        if (typeof protocol !== 'string' || !/^(ssh|serial)$/i.test(protocol)) { return reject('unsupported') }
        const path = folders(entry['session.group'])
        if (!path) { return reject('invalid') }
        if (/^ssh$/i.test(protocol)) {
            const options = ssh(entry['session.target'], entry['session.port'])
            const name = options && label(entry['session.label'] ?? options.host)
            if (!options || !name) { return reject('invalid') }
            rows.push({ row, type: 'ssh', name, folders: path, endpoint: sshEndpoint(options), options })
        } else {
            const options = serial(entry)
            const name = options && label(entry['session.label'] ?? options.port.split('/').pop())
            if (!options || !name) { return reject('invalid') }
            rows.push({ row, type: 'serial', name, folders: path, endpoint: serialEndpoint(options), options })
        }
    })
    return { total: entries.length, rows, issues }
}

function profileKey (type: string, name: string, options: unknown): string|null {
    if (!object(options)) { return null }
    if (type === 'ssh') {
        // Existing raw profiles without explicit coordinates are not comparable.
        if (typeof options.host !== 'string' || typeof options.user !== 'string' || typeof options.port !== 'number') { return null }
        const parsed = ssh((options.user ? options.user + '@' : '') + options.host, options.port)
        return parsed ? JSON.stringify([type, fold(name), parsed.host, parsed.port, parsed.user]) : null
    }
    if (type === 'serial') {
        const port = device(options.port)
        if (!port || typeof options.baudrate !== 'number' || typeof options.databits !== 'number' ||
            typeof options.stopbits !== 'number' || typeof options.parity !== 'string' ||
            typeof options.rtscts !== 'boolean' || typeof options.xon !== 'boolean' || typeof options.xoff !== 'boolean' || typeof options.xany !== 'boolean') { return null }
        return JSON.stringify([type, fold(name), port, options.baudrate, options.databits, options.stopbits,
            fold(options.parity), options.rtscts, options.xon, options.xoff, options.xany])
    }
    return null
}

/** Only safe identity/coordinates are compared: never read or serialize any
 * existing password, key, script, or unknown profile field. */
export function windTermImportContext (
    profiles: readonly PartialProfile<Profile>[], groups: readonly PartialProfileGroup<ProfileGroup>[], providers: readonly string[],
): WindTermImportContext {
    const available = Array.from(new Set(providers.filter((p): p is ImportProtocol => p === 'ssh' || p === 'serial'))).sort()
    const groupSignature = groups.map(g => [scalar(g.id), scalar(g.name), scalar(g.parentGroupId)])
    const profileSignature = profiles.map(p => {
        const name = label(p.name)
        return [scalar(p.id), scalar(p.type), scalar(p.name), scalar(p.group), name && profileKey(p.type, name, p.options)]
    })
    return {
        rootNames: groups.filter(g => !g.parentGroupId).map(g => label(g.name)).filter((n): n is string => n !== null),
        profileKeys: profileSignature.map(p => p[4]).filter((key): key is string => typeof key === 'string'),
        available,
        signature: JSON.stringify([groupSignature, profileSignature, available]),
    }
}

export function planWindTermImport (parsed: WindTermImportParsed, context: WindTermImportContext): WindTermImportPlan|null {
    const rootNames = new Set(context.rootNames.map(fold))
    let rootName = 'WindTerm import'
    for (let n = 2; rootNames.has(fold(rootName)); n++) {
        if (n > 10000) { return null }
        rootName = 'WindTerm import (' + n + ')'
    }
    const seen = new Set<string>()
    const existing = new Set(context.profileKeys)
    const canonicalFolders = new Map<string, string[]>()
    const rows: WindTermImportRow[] = []
    const issues = [...parsed.issues]
    for (const row of parsed.rows) {
        if (!context.available.includes(row.type)) { issues.push({ row: row.row, reason: 'unavailable' }); continue }
        const path = row.folders.reduce<string[]>((parent, name) => {
            const key = JSON.stringify([...parent, name].map(fold))
            const current = canonicalFolders.get(key) ?? [...parent, name]
            canonicalFolders.set(key, current)
            return current
        }, [])
        const key = JSON.stringify([...path, row.name].map(fold))
        if (seen.has(key)) { issues.push({ row: row.row, reason: 'duplicate' }); continue }
        seen.add(key)
        const identity = profileKey(row.type, row.name, row.options)
        if (identity && existing.has(identity)) { issues.push({ row: row.row, reason: 'existing' }); continue }
        rows.push({ ...row, folders: path })
    }
    return { total: parsed.total, rows, issues: issues.sort((a, b) => a.row - b.row), rootName }
}

/** Build the full append-only batch before touching config. Explicitly mask
 * potentially executable/credential-bearing global defaults for imported rows. */
export function materializeWindTermImport (
    plan: WindTermImportPlan, usedIds: readonly string[], makeId: () => string = uuidv4,
): { profiles: PartialProfile<Profile>[], groups: PartialProfileGroup<ProfileGroup>[] }|null {
    if (!plan.rows.length) { return null }
    const used = new Set(usedIds)
    const groups: PartialProfileGroup<ProfileGroup>[] = []
    const profiles: PartialProfile<Profile>[] = []
    const folderIds = new Map<string, string>()
    const id = (prefix = ''): string => {
        const generated = makeId()
        const next = prefix + generated
        if (!generated || used.has(next)) { throw new Error('Duplicate import ID') }
        used.add(next)
        return next
    }
    try {
        const root = id()
        groups.push({ id: root, name: plan.rootName, icon: 'far fa-folder' })
        folderIds.set('[]', root)
        for (const row of plan.rows) {
            let parent = root
            row.folders.forEach((name, i) => {
                const key = JSON.stringify(row.folders.slice(0, i + 1))
                const existing = folderIds.get(key)
                if (existing) { parent = existing; return }
                const groupId = id()
                groups.push({ id: groupId, name, parentGroupId: parent, icon: 'far fa-folder' })
                folderIds.set(key, groupId)
                parent = groupId
            })
            const options = row.type === 'ssh' ? {
                host: row.options.host, port: row.options.port, user: row.options.user, auth: null, password: null, privateKeys: [], scripts: [],
                proxyCommand: null, jumpHost: null, forwardedPorts: [], agentForward: false, x11: false,
                socksProxyHost: null, socksProxyPort: null, httpProxyHost: null, httpProxyPort: null,
                cwd: null, rememberCwd: false, reuseSession: false, recording: { autoStart: false, directory: '' },
            } : {
                port: row.options.port, baudrate: row.options.baudrate, databits: row.options.databits,
                stopbits: row.options.stopbits, parity: row.options.parity, rtscts: row.options.rtscts,
                xon: row.options.xon, xoff: row.options.xoff, xany: row.options.xany, scripts: [], slowSend: false, recording: { autoStart: false, directory: '' },
            }
            profiles.push({
                id: id(row.type + ':custom:windterm:'), type: row.type, name: row.name, group: parent, options,
                icon: row.type === 'ssh' ? 'fas fa-desktop' : 'fas fa-microchip',
                isBuiltin: false, isTemplate: false, disableDynamicTitle: true, behaviorOnSessionEnd: 'keep',
            })
        }
    } catch { return null }
    return { profiles, groups }
}
