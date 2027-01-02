/** Explicit single-session QuickBar commands. No macro interpretation or scheduling. */
export interface QuickCommand {
    readonly group: string
    readonly title: string
    readonly text: string
    readonly appendCR: boolean
    readonly escaped?: true
}

const unsafeText = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value))
const validText = (value: unknown, length: number): value is string => typeof value === 'string' && value.length <= length && !!value.trim() && !unsafeText.test(value)

/**
 * Escape interpretation is opt-in; old saved commands keep their exact literal meaning.
 * Only ASCII byte escapes are accepted, since sendInput encodes UTF-8.
 */
export function quickCommandPayload (command: Pick<QuickCommand, 'text'|'appendCR'|'escaped'>): string|null {
    if (!validText(command.text, 1024) || typeof command.appendCR !== 'boolean' ||
        (command.escaped !== undefined && command.escaped !== true)) {
        return null
    }
    let payload = command.text
    if (command.escaped) {
        // An unpaired UTF-16 surrogate would be silently replaced by the
        // UTF-8 transport, making the decoded confirmation diverge from TX.
        if (/[\ud800-\udfff]/u.test(command.text)) { return null }
        payload = ''
        for (let i = 0; i < command.text.length; i++) {
            const char = command.text[i]
            if (char !== '\\') {
                payload += char
                continue
            }
            const escape = command.text[++i]
            switch (escape) {
                case '\\': payload += '\\'; break
                case 'r': payload += '\r'; break
                case 'n': payload += '\n'; break
                case 't': payload += '\t'; break
                case 'a': payload += '\x07'; break
                case 'b': payload += '\b'; break
                case 'v': payload += '\v'; break
                case 'f': payload += '\f'; break
                case 'e': payload += '\x1b'; break
                case 'x':
                case 'u': {
                    const width = escape === 'x' ? 2 : 4
                    const hex = command.text.slice(i + 1, i + 1 + width)
                    if (hex.length !== width || !/^[0-9a-f]+$/i.test(hex) || parseInt(hex, 16) > 0x7f) { return null }
                    payload += String.fromCharCode(parseInt(hex, 16))
                    i += width
                    break
                }
                case 'c': {
                    if (command.text[i + 1] === '-') { i++ }
                    const key = command.text[++i]
                    if (!key || !/^[a-z@\[\\\]\^_?]$/i.test(key)) { return null }
                    payload += String.fromCharCode(key === '?' ? 0x7f : key.toUpperCase().charCodeAt(0) & 0x1f)
                    break
                }
                default: {
                    const octal = command.text.slice(i, i + 3)
                    if (/^[01][0-7]{2}$/.test(octal)) {
                        payload += String.fromCharCode(parseInt(octal, 8))
                        i += 2
                    } else if (escape === '0' && !/^\d$/.test(command.text[i + 1] ?? '')) {
                        payload += '\x00'
                    } else { return null }
                }
            }
        }
    }
    return payload + (command.appendCR ? '\r' : '')
}

/** Never put actual escaped control characters into a confirmation dialog. */
export function quickCommandPreview (command: QuickCommand): string {
    const payload = quickCommandPayload(command)
    return command.escaped && payload !== null
        ? `Escaped input (decoded, controls shown escaped): ${JSON.stringify(payload).replace(/\x7f/g, '\\u007f')}`
        : command.text
}

export type QuickBarLineEnding = 'lf'|'crlf'|'cr'

/** Convert an explicit local multiline literal into the existing escaped
 * command format. This is authoring only, never a send or a macro. */
export function encodeQuickBarMultiline (source: string, ending: QuickBarLineEnding|''): { text: string, preview: string, hex: string, byteLength: number, lines: number }|null {
    if (!['lf', 'crlf', 'cr'].includes(ending) || typeof source !== 'string' || source.length > 1024) { return null }
    const normalized = source.replace(/\r\n?/g, '\n')
    const lines = normalized.split('\n').length
    if (lines < 2 || lines > 20 || !normalized.trim() ||
        unsafeText.test(normalized.replace(/\n/g, '')) || /[\ud800-\udfff]/u.test(normalized)) { return null }
    const separator = ending === 'lf' ? '\n' : ending === 'crlf' ? '\r\n' : '\r'
    const escapedSeparator = ending === 'lf' ? '\\n' : ending === 'crlf' ? '\\r\\n' : '\\r'
    const text = normalized.replace(/\\/g, '\\\\').replace(/\n/g, escapedSeparator)
    const payload = normalized.replace(/\n/g, separator)
    const bytes = new TextEncoder().encode(payload)
    const byteLength = bytes.length
    if (byteLength > 1024 || quickCommandPayload({text, appendCR: false, escaped: true}) !== payload) { return null }
    return { text, preview: JSON.stringify(payload), hex: Array.from(bytes, byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(' '), byteLength, lines }
}

export interface EditableQuickCommand {
    title: string
    text: string
    appendCR: boolean
    escaped?: boolean
}

export interface EditableQuickCommandGroup {
    title: string
    commands: EditableQuickCommand[]
}

/** Strict detached editor snapshot. Never silently drop malformed or unknown config. */
export function parseEditableQuickCommandGroups (groups: unknown): EditableQuickCommandGroup[]|null {
    if (!Array.isArray(groups) || groups.length > 32) {
        return null
    }
    const result: EditableQuickCommandGroup[] = []
    for (const group of groups) {
        if (!isRecord(group) || !validText(group.title, 80) || !Array.isArray(group.commands) ||
            group.commands.length > 64 || Object.keys(group).some(key => !['title', 'commands'].includes(key))) {
            return null
        }
        const commands: EditableQuickCommand[] = []
        for (const command of group.commands) {
            if (!isRecord(command) || !validText(command.title, 80) || !validText(command.text, 1024) ||
                Object.keys(command).some(key => !['title', 'text', 'appendCR', 'escaped'].includes(key)) ||
                (command.appendCR !== undefined && typeof command.appendCR !== 'boolean') ||
                (command.escaped !== undefined && typeof command.escaped !== 'boolean')) {
                return null
            }
            const draft: EditableQuickCommand = { title: command.title, text: command.text, appendCR: command.appendCR === true }
            if (command.escaped === true) { draft.escaped = true }
            if (quickCommandPayload({ ...draft, escaped: draft.escaped ? true : undefined }) === null) { return null }
            commands.push(draft)
        }
        result.push({ title: group.title, commands })
    }
    return result
}

/**
 * Author one manual burst from a group of ordinary Enter-terminated commands.
 * No prompt matching, delays, sending, new config type or command interpretation.
 * The originating rows are left unchanged and the draft is independent.
 */
export function composeQuickBarSequence (group: EditableQuickCommandGroup): EditableQuickCommand|null {
    const validated = parseEditableQuickCommandGroups([group])?.[0]
    if (!validated || validated.commands.length < 2 || validated.commands.length > 19 ||
        validated.commands.some(command => command.escaped === true || !command.appendCR)) { return null }
    // Trailing newline represents every existing row's explicit Append Enter,
    // including the last. The established multiline author enforces UTF-8 byte
    // and serialized string limits and quotes any literal backslashes.
    const source = validated.commands.map(command => command.text).join('\n') + '\n'
    const draft = encodeQuickBarMultiline(source, 'cr')
    if (!draft) { return null }
    const names = new Set(validated.commands.map(command => command.title.trim().toLowerCase()))
    const base = 'One-key sequence'
    let title = base
    for (let i = 2; names.has(title.toLowerCase()); i++) title = base + ' ' + i
    return { title, text: draft.text, appendCR: false, escaped: true }
}

const GROUP_TRANSFER_KIND = 'winddeck.quickbar.group'
export const QUICKBAR_GROUP_TRANSFER_LIMIT = 256 * 1024

/** Versioned, data-only one-group transfer. No profile/config import or execution. */
export function parseQuickBarGroupTransfer (text: string): EditableQuickCommandGroup|null {
    if (typeof text !== 'string' || !text.length || text.length > QUICKBAR_GROUP_TRANSFER_LIMIT) { return null }
    try {
        const data: unknown = JSON.parse(text)
        if (!isRecord(data) || data.kind !== GROUP_TRANSFER_KIND || data.version !== 1 ||
            Object.keys(data).length !== 3 || !Object.prototype.hasOwnProperty.call(data, 'group')) { return null }
        if (!isRecord(data.group) || !Array.isArray(data.group.commands) || data.group.commands.some(command =>
            !isRecord(command) || typeof command.appendCR !== 'boolean')) { return null }
        const group = parseEditableQuickCommandGroups([data.group])?.[0]
        const malformed = (value: string) => /[\ud800-\udfff]/u.test(value)
        if (!group || malformed(group.title) || group.commands.some(command => malformed(command.title) || malformed(command.text))) { return null }
        return group
    } catch { return null }
}

export function serializeQuickBarGroupTransfer (group: EditableQuickCommandGroup): string|null {
    const validated = parseEditableQuickCommandGroups([group])?.[0]
    if (!validated) { return null }
    const text = JSON.stringify({ kind: GROUP_TRANSFER_KIND, version: 1, group: validated }, null, 2)
    return parseQuickBarGroupTransfer(text) ? text : null
}

export function matchingQuickCommand (commands: readonly QuickCommand[], selection: QuickCommand): QuickCommand|undefined {
    return commands.find(command => command.group === selection.group && command.title === selection.title &&
        command.text === selection.text && command.appendCR === selection.appendCR && command.escaped === selection.escaped)
}

export function normalizeQuickCommands (groups: unknown): QuickCommand[] {
    const result: QuickCommand[] = []
    if (!Array.isArray(groups) || groups.length > 32) {
        return result
    }
    for (const group of groups) {
        if (!isRecord(group) || !validText(group.title, 80) || !Array.isArray(group.commands) || group.commands.length > 64) {
            continue
        }
        for (const command of group.commands) {
            if (!isRecord(command) || !validText(command.title, 80) || !validText(command.text, 1024) ||
                (command.appendCR !== undefined && typeof command.appendCR !== 'boolean') ||
                (command.escaped !== undefined && typeof command.escaped !== 'boolean')) {
                continue
            }
            const item: QuickCommand = { group: group.title, title: command.title, text: command.text, appendCR: command.appendCR === true,
                ...(command.escaped === true ? { escaped: true as const } : {}) }
            if (quickCommandPayload(item) !== null) { result.push(item) }
        }
    }
    return result
}

/** Endpoint labels expose only the user-visible destination, never authentication options. */
export function formatSerialQuickCommandEndpoint (path: unknown): string|null {
    return validText(path, 270) ? `Serial open port: ${path}` : null
}

export function formatSSHQuickCommandEndpoint (host: unknown, configuredPort: unknown): string|null {
    const port = configuredPort ?? 22
    if (typeof host !== 'string' || !host.length || host.length > 253 ||
        !/^[A-Za-z0-9._:%\[\]-]+$/.test(host) || typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        return null
    }
    const address = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host
    return `SSH configured destination at shell creation: ${address}:${port}`
}

export function quickCommandTargetLabel (profileType: string, profileName: string, tabTitle: string, endpoint: string|null = null): string {
    const clean = (value: string) => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/gu, ' ').slice(0, 120)
    return `${clean(profileType)}: ${clean(profileName)} — ${clean(tabTitle)}${validText(endpoint, 320) ? ` — ${endpoint}` : ''}`
}

export interface QuickCommandTarget {
    session: { open: boolean } | null
    readonly canSendQuickCommand: boolean
    readonly inputSafetyGeneration?: number
    readonly quickCommandEndpoint: string|null
    sendInput (text: string): void
}

/**
 * Captures the exact session at selector opening. This object cannot redirect, retry or send twice.
 * There is never an await between the last target check and the synchronous input call.
 */
export function captureQuickCommandTarget<T extends QuickCommandTarget> (tab: T, current: () => T|null): {
    readonly ready: () => boolean
    readonly send: (command: QuickCommand, confirmed: boolean) => boolean
} | null {
    const session = tab.session
    const generation = tab.inputSafetyGeneration
    const endpoint = tab.quickCommandEndpoint
    if (!validText(endpoint, 320) || !session || !session.open || !tab.canSendQuickCommand || current() !== tab) {
        return null
    }
    let consumed = false
    const ready = () => !consumed && current() === tab && tab.session === session && session.open && tab.canSendQuickCommand && tab.quickCommandEndpoint === endpoint && tab.inputSafetyGeneration === generation
    return {
        ready,
        send: (command, confirmed) => {
            const payload = quickCommandPayload(command)
            if (confirmed !== true || !ready() || payload === null) {
                return false
            }
            consumed = true
            tab.sendInput(payload)
            return true
        },
    }
}
