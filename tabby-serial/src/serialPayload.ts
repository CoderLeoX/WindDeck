/** Maximum encoded size of one serial workbench send. */
export const MAX_SERIAL_PAYLOAD_BYTES = 4096

export type SerialLineEnding = 'none' | 'cr' | 'lf' | 'crlf'

export type PayloadResult =
    | { ok: true, payload: Buffer }
    | { ok: false, error: string }

export type SerialQueueResult =
    | { accepted: true, backpressured: boolean }
    | { accepted: false, reason: 'closed'|'backpressure'|'rejected', error?: unknown }

/** Node Writable.write(false) still accepts the bytes; it only signals backpressure. */
export function queueSerialPayload (
    isOpen: boolean,
    payload: Buffer,
    write: (payload: Buffer) => boolean,
): SerialQueueResult {
    if (!isOpen) {
        return { accepted: false, reason: 'closed' }
    }
    try {
        return { accepted: true, backpressured: !write(payload) }
    } catch (error) {
        return { accepted: false, reason: 'rejected', error }
    }
}

/** Stops workbench sends after Writable backpressure until drain or close. */
export class SerialPayloadQueueGate {
    private blocked = false

    queue (isOpen: boolean, payload: Buffer, write: (payload: Buffer) => boolean): SerialQueueResult {
        if (!isOpen) {
            return { accepted: false, reason: 'closed' }
        }
        if (this.blocked) {
            return { accepted: false, reason: 'backpressure' }
        }
        const result = queueSerialPayload(true, payload, write)
        if (result.accepted && result.backpressured) {
            this.blocked = true
        }
        return result
    }

    onDrain (): void {
        this.blocked = false
    }

    onClose (): void {
        this.blocked = false
    }
}

/** Fan out an RX chunk without letting the optional capture transform terminal output. */
export function dispatchSerialReceiveChunk (
    data: Buffer,
    captureEnabled: boolean,
    capture: (copy: Buffer) => void,
    emitToTerminal: (original: Buffer) => void,
): void {
    if (captureEnabled) {
        capture(Buffer.from(data))
    }
    emitToTerminal(data)
}

/** Parse an ASCII-hex payload. Only space, tab, CR and LF are separators. */
export function parseHexPayload (text: string): PayloadResult {
    const bytes: number[] = []
    let highNibble = -1

    for (const character of text) {
        if (character === ' ' || character === '\t' || character === '\r' || character === '\n') {
            continue
        }

        const code = character.charCodeAt(0)
        let digit: number
        if (code >= 0x30 && code <= 0x39) {
            digit = code - 0x30
        } else if (code >= 0x41 && code <= 0x46) {
            digit = code - 0x41 + 10
        } else if (code >= 0x61 && code <= 0x66) {
            digit = code - 0x61 + 10
        } else {
            return { ok: false, error: 'Use hexadecimal digits 0–9 and A–F, separated by spaces.' }
        }

        if (highNibble < 0) {
            highNibble = digit
        } else {
            bytes.push((highNibble << 4) | digit)
            highNibble = -1
            if (bytes.length > MAX_SERIAL_PAYLOAD_BYTES) {
                return { ok: false, error: `A single send is limited to ${MAX_SERIAL_PAYLOAD_BYTES} bytes.` }
            }
        }
    }

    if (highNibble >= 0) {
        return { ok: false, error: 'The hexadecimal input must contain complete byte pairs.' }
    }
    if (!bytes.length) {
        return { ok: false, error: 'Enter at least one byte to send.' }
    }
    return { ok: true, payload: Buffer.from(bytes) }
}

/** Encode text as UTF-8 and append the selected line ending, counting all bytes. */
export function encodeTextPayload (text: string, ending: SerialLineEnding): PayloadResult {
    if (!text.length) {
        return { ok: false, error: 'Enter text to send.' }
    }

    const suffixes: Partial<Record<SerialLineEnding, string>> = {
        none: '',
        cr: '\r',
        lf: '\n',
        crlf: '\r\n',
    }
    const suffix = suffixes[ending]
    if (suffix === undefined) {
        return { ok: false, error: 'Choose a supported line ending.' }
    }
    const payload = Buffer.from(text + suffix, 'utf8')
    if (payload.length > MAX_SERIAL_PAYLOAD_BYTES) {
        return {
            ok: false,
            error: `A single send is limited to ${MAX_SERIAL_PAYLOAD_BYTES} UTF-8 bytes including its line ending.`,
        }
    }
    return { ok: true, payload }
}

/** Plan a finite paced send, preserving original separators with "none". */
export function splitPacedText (text: string, ending: SerialLineEnding): { ok: true, frames: Buffer[], bytes: number } | { ok: false, error: string } {
    if (!text.length) return { ok: false, error: 'Enter text to send.' }
    const suffix = { none: '', cr: '\r', lf: '\n', crlf: '\r\n' }[ending]
    if (suffix === undefined) return { ok: false, error: 'Choose a supported line ending.' }
    // Preserve internal blank lines; do not add an extra empty line after a trailing separator.
    const lines = (text.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g) ?? []).filter(Boolean)
    if (lines.length > 128) return { ok: false, error: 'A paced send is limited to 128 lines.' }
    const frames = lines.map(line => Buffer.from(ending === 'none' ? line : line.replace(/(?:\r\n|\r|\n)$/, '') + suffix, 'utf8'))
    const bytes = frames.reduce((sum, frame) => sum + frame.length, 0)
    if (bytes > MAX_SERIAL_PAYLOAD_BYTES) return { ok: false, error: `A paced send is limited to ${MAX_SERIAL_PAYLOAD_BYTES} UTF-8 bytes including line endings.` }
    return { ok: true, frames, bytes }
}

/** Stateful formatter for binary receive chunks; offsets continue across callbacks. */
export class SerialRxHexDump {
    static readonly BYTES_PER_ROW = 16
    private offset = 0

    get nextOffset (): number {
        return this.offset
    }

    reset (): void {
        this.offset = 0
    }

    append (bytes: Buffer): string {
        const rows: string[] = []
        for (let start = 0; start < bytes.length; start += SerialRxHexDump.BYTES_PER_ROW) {
            const row = bytes.subarray(start, start + SerialRxHexDump.BYTES_PER_ROW)
            rows.push(SerialRxHexDump.formatRow(row, this.offset))
            this.offset += row.length
        }
        return rows.join('\n')
    }

    static formatRow (row: Buffer, offset: number): string {
        let output = offset.toString(16).toUpperCase().padStart(8, '0') + '  '
        for (let index = 0; index < SerialRxHexDump.BYTES_PER_ROW; index++) {
            output += index < row.length ? `${row[index].toString(16).toUpperCase().padStart(2, '0')} ` : '   '
        }
        output += ' | '
        for (const byte of row) {
            output += byte >= 0x20 && byte <= 0x7E ? String.fromCharCode(byte) : '.'
        }
        return output + ' |'
    }
}

/** Bounded view buffer for the optional RX panel; the terminal still receives raw bytes. */
export class SerialRxHexCapture {
    static readonly MAX_ROWS = 256
    private offset = 0
    private rows: string[] = []

    get nextOffset (): number {
        return this.offset
    }

    get text (): string {
        return this.rows.join('\n')
    }

    append (bytes: Buffer): void {
        for (let start = 0; start < bytes.length; start += SerialRxHexDump.BYTES_PER_ROW) {
            const row = bytes.subarray(start, start + SerialRxHexDump.BYTES_PER_ROW)
            this.rows.push(SerialRxHexDump.formatRow(row, this.offset))
            this.offset += row.length
        }
        if (this.rows.length > SerialRxHexCapture.MAX_ROWS) {
            this.rows.splice(0, this.rows.length - SerialRxHexCapture.MAX_ROWS)
        }
    }

    reset (): void {
        this.offset = 0
        this.rows = []
    }
}
