/** Bounded decoded RX records, NOT physical terminal rows or a binary wire log. */
export interface RxRecord {
    completedAt: number
    text: string
    partialStart: boolean
    omittedUnits: number
}

export type RxTimestampMode = 'local'|'utc'|'elapsed'|'hidden'

const MAX_RECORDS = 1024
const MAX_RECORD_UNITS = 4096
const MAX_RETAINED_UNITS = 256 * 1024
const MAX_EVENT_UNITS = 64 * 1024

// Escape controls literally; never execute a terminal sequence or render HTML.
// Also escape bidi overrides/isolation and isolated surrogate code units.
export function escapeRxRecord (text: string): string {
    return text.replace(/[\\\x00-\x1f\x7f-\x9f\u061c\u200e-\u200f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/gu, c => {
        if (c === '\\') return '\\\\'
        if (c === '\t') return '\\t'
        if (c === '\r') return '\\r'
        const n = c.charCodeAt(0)
        return n <= 255 ? `\\x${n.toString(16).padStart(2, '0')}` : `\\u${n.toString(16).padStart(4, '0')}`
    })
}

function localTime (at: number): string {
    const d = new Date(at), pad = (n: number, size = 2): string => String(n).padStart(size, '0')
    const mins = -d.getTimezoneOffset()
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(),3)} ${mins < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(mins)/60))}:${pad(Math.abs(mins)%60)}`
}

export class RxRecordTimeline {
    private records: (RxRecord|undefined)[] = new Array(MAX_RECORDS)
    // Stable origin for this capture generation, even after ring eviction.
    private firstCompletedAt?: number
    private head = 0
    private size = 0
    private retainedUnits = 0
    private partial = ''
    private partialUnits = 0
    private lastChar = ''
    private partialStart = true
    paused = false
    evictedRecords = 0
    omittedLongUnits = 0
    omittedInputUnits = 0
    pausedUnits = 0
    revision = 0

    reset (): void {
        this.records = new Array(MAX_RECORDS)
        this.firstCompletedAt = undefined
        this.head = 0
        this.size = 0
        this.retainedUnits = 0
        this.evictedRecords = 0
        this.omittedLongUnits = 0
        this.omittedInputUnits = 0
        this.pausedUnits = 0
        this.clearPartial()
        this.partialStart = true
        this.revision++
    }

    setPaused (paused: boolean): void {
        if (paused === this.paused) return
        this.paused = paused
        this.breakBoundary()
    }

    breakBoundary (): void {
        this.omittedInputUnits += this.partialUnits
        this.clearPartial()
        this.partialStart = true
        this.revision++
    }

    receive (data: string, completedAt = Date.now()): void {
        if (!data.length) return
        if (this.paused) {
            this.pausedUnits += data.length
            this.revision++
            return
        }
        // Even hostile/no-newline RX chunks have bounded CPU and storage work.
        if (data.length > MAX_EVENT_UNITS) {
            this.omittedInputUnits += this.partialUnits + data.length - MAX_EVENT_UNITS
            this.clearPartial()
            this.partialStart = true
            data = data.slice(-MAX_EVENT_UNITS)
        }
        for (let start = 0; start < data.length;) {
            const lf = data.indexOf('\n', start)
            const end = lf === -1 ? data.length : lf
            this.append(data, start, end)
            if (lf === -1) break
            this.complete(completedAt)
            start = lf+1
        }
        this.revision++
    }

    private append (data: string, start: number, end: number): void {
        if (end <= start) return
        this.partialUnits += end-start
        this.lastChar = data[end-1]
        // V8 substring/rope nodes can retain the original multi-megabyte
        // event. Detach the bounded retained segment before concatenation.
        this.partial += data.slice(start, Math.min(end, start+Math.max(0, MAX_RECORD_UNITS-this.partial.length))).split('').join('')
    }

    private clearPartial (): void {
        this.partial = ''
        this.partialUnits = 0
        this.lastChar = ''
    }

    private complete (completedAt: number): void {
        let text = this.partial
        let units = this.partialUnits
        if (this.lastChar === '\r') {
            if (units === text.length) text = text.slice(0, -1)
            units--
        }
        // Do not keep half of a valid non-BMP character at the length cap.
        if (units > text.length && /[\ud800-\udbff]$/.test(text)) text = text.slice(0, -1)
        const omittedUnits = Math.max(0, units-text.length)
        this.firstCompletedAt ??= completedAt
        const record: RxRecord = {completedAt, text: escapeRxRecord(text), partialStart: this.partialStart, omittedUnits}
        this.omittedLongUnits += omittedUnits
        while (this.size && (this.size >= MAX_RECORDS || this.retainedUnits + record.text.length > MAX_RETAINED_UNITS)) {
            this.retainedUnits -= this.records[this.head]!.text.length
            this.records[this.head] = undefined
            this.head = (this.head+1) % MAX_RECORDS
            this.size--
            this.evictedRecords++
        }
        this.records[(this.head+this.size) % MAX_RECORDS] = record
        this.size++
        this.retainedUnits += record.text.length
        this.clearPartial()
        this.partialStart = false
    }

    private timestampPrefix (at: number, mode: RxTimestampMode): string {
        if (mode === 'hidden') return ''
        if (!Number.isFinite(new Date(at).valueOf())) return '[invalid receive time] '
        if (mode === 'utc') return `[${new Date(at).toISOString()}] `
        if (mode === 'elapsed') {
            const delta = at-(this.firstCompletedAt ?? at)
            if (!Number.isFinite(delta)) return '[invalid receive time] '
            // Clock adjustments can make a later receive timestamp earlier;
            // retain signed wall-clock delta instead of inventing monotonic time.
            return `[${delta < 0 ? '-' : '+'}${(Math.abs(delta)/1000).toFixed(3)}s] `
        }
        return `[${localTime(at)}] `
    }

    snapshot (mode: RxTimestampMode = 'local'): {text: string, records: number, partialUnits: number, evictedRecords: number, omittedLongUnits: number, omittedInputUnits: number, pausedUnits: number} {
        return {
            text: Array.from({length: this.size}, (_, i) => this.records[(this.head+i) % MAX_RECORDS]!).map(record => `${this.timestampPrefix(record.completedAt, mode)}${record.partialStart ? '[capture boundary] ' : ''}${record.text}${record.omittedUnits ? ` [${record.omittedUnits} UTF-16 units truncated]` : ''}`).join('\n'),
            records: this.size,
            partialUnits: this.partialUnits,
            evictedRecords: this.evictedRecords,
            omittedLongUnits: this.omittedLongUnits,
            omittedInputUnits: this.omittedInputUnits,
            pausedUnits: this.pausedUnits,
        }
    }
}

/** Search only the rendered, immutable bounded snapshot. The result offsets
 * select one whole record (including its timestamp), not a fabricated row.
 * No regular expression, file scan, terminal buffer or search history. */
export interface RxRecordMatch { start: number, end: number, recordIndex: number }

export function findRxRecords (text: string, query: string, matchCase: boolean): RxRecordMatch[] {
    if (!query.length || query.length > 128 || /[\r\n\ud800-\udfff]/u.test(query)) return []
    const needle = matchCase ? query : query.toLowerCase()
    const matches: RxRecordMatch[] = []
    let start = 0
    for (let recordIndex = 0; start < text.length && recordIndex < MAX_RECORDS; recordIndex++) {
        const newline = text.indexOf('\n', start)
        const end = newline === -1 ? text.length : newline
        const record = text.slice(start, end)
        if ((matchCase ? record : record.toLowerCase()).includes(needle)) {
            matches.push({start, end, recordIndex})
        }
        start = end+1
    }
    return matches
}

/** Retain at most three trailing bytes of a possible incomplete UTF-8 code point. */
function incompleteUTF8Suffix (data: Uint8Array): number {
    let start = data.length-1
    while (start >= Math.max(0, data.length-4) && (data[start] & 0xc0) === 0x80) start--
    if (start < 0 || start < data.length-4) return 0
    const lead = data[start]
    const width = lead >= 0xc2 && lead <= 0xdf ? 2 : lead >= 0xe0 && lead <= 0xef ? 3 : lead >= 0xf0 && lead <= 0xf4 ? 4 : 0
    const length = data.length-start
    return width > length ? length : 0
}

/** Per-view transport decoder; bounded bytes before UTF-8 conversion. */
export class RxRecordCapture {
    private readonly timeline = new RxRecordTimeline()
    private readonly decoder = new TextDecoder('utf-8', {ignoreBOM: true})
    private pending = new Uint8Array(0)
    omittedReceiveBytes = 0
    pausedReceiveBytes = 0
    revision = 0

    receive (data: Uint8Array, receivedAt: number, omittedPrefixBytes = 0): void {
        if (this.timeline.paused) {
            this.pausedReceiveBytes += data.length+omittedPrefixBytes
            this.revision++
            return
        }
        const dropped = Math.max(0, data.length-MAX_EVENT_UNITS)
        if (dropped || omittedPrefixBytes) {
            this.omittedReceiveBytes += dropped+omittedPrefixBytes+this.pending.length
            this.pending = new Uint8Array(0)
            this.timeline.breakBoundary()
            data = data.subarray(dropped)
        }
        if (this.pending.length) {
            const combined = new Uint8Array(this.pending.length+data.length)
            combined.set(this.pending)
            combined.set(data, this.pending.length)
            data = combined
        }
        const suffix = incompleteUTF8Suffix(data)
        const end = data.length-suffix
        // Copy only the tiny pending prefix; never retain a transport buffer.
        this.pending = suffix ? new Uint8Array(data.subarray(end)) : new Uint8Array(0)
        this.timeline.receive(this.decoder.decode(data.subarray(0, end)), receivedAt)
        this.revision++
    }

    setPaused (paused: boolean): void {
        if (paused === this.timeline.paused) return
        this.omittedReceiveBytes += this.pending.length
        this.pending = new Uint8Array(0)
        this.timeline.setPaused(paused)
        this.revision++
    }

    reset (): void {
        this.pending = new Uint8Array(0)
        this.omittedReceiveBytes = 0
        this.pausedReceiveBytes = 0
        this.timeline.reset()
        this.revision++
    }

    snapshot (mode: RxTimestampMode = 'local'): ReturnType<RxRecordTimeline['snapshot']> & {omittedReceiveBytes: number, pausedReceiveBytes: number, pendingUTF8Bytes: number} {
        return {...this.timeline.snapshot(mode), omittedReceiveBytes: this.omittedReceiveBytes, pausedReceiveBytes: this.pausedReceiveBytes, pendingUTF8Bytes: this.pending.length}
    }
}
