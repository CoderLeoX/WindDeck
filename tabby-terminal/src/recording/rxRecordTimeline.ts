/** Bounded text RX records, NOT physical terminal rows or a binary wire log. */
export interface RxRecord {
    completedAt: number
    text: string
    partialStart: boolean
    omittedUnits: number
}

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
        this.partial += data.slice(start, Math.min(end, start+Math.max(0, MAX_RECORD_UNITS-this.partial.length)))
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

    snapshot (): {text: string, records: number, partialUnits: number, evictedRecords: number, omittedLongUnits: number, omittedInputUnits: number, pausedUnits: number} {
        return {
            text: Array.from({length: this.size}, (_, i) => this.records[(this.head+i) % MAX_RECORDS]!).map(record => `[${localTime(record.completedAt)}] ${record.partialStart ? '[capture boundary] ' : ''}${record.text}${record.omittedUnits ? ` [${record.omittedUnits} UTF-16 units truncated]` : ''}`).join('\n'),
            records: this.size,
            partialUnits: this.partialUnits,
            evictedRecords: this.evictedRecords,
            omittedLongUnits: this.omittedLongUnits,
            omittedInputUnits: this.omittedInputUnits,
            pausedUnits: this.pausedUnits,
        }
    }
}
