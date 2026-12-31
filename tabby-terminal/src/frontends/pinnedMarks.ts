import type { Terminal, IMarker, IDecoration, IDisposable, IBuffer } from '@xterm/xterm'

export interface PinnedMarkOptions {
    terms: string[]
    caseSensitive: boolean
    wholeWord: boolean
}

interface Span { row: number, x: number, width: number, color: string }
interface Mark extends Span { marker: IMarker, decoration: IDecoration }
interface Cell { start: number, end: number, row: number, x: number, width: number }

// Dark backgrounds and a common light foreground remain legible on both themes.
const COLORS = ['#a33131', '#255c9e', '#286842', '#774aa0', '#86500b', '#006f77', '#8b3f65', '#53566e', '#88292a', '#285375', '#4a6824', '#673282', '#795c29', '#20616b', '#784735', '#4f5153']
const MAX_MARKS = 512
const MAX_ROWS = 2048
const MAX_CELLS = 250000
const REFRESH_MS = 250
const escapeLiteral = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const word = (value: string): boolean => !!value && /[\p{L}\p{N}_]/u.test(value)
const charBefore = (text: string, offset: number): string => {
    const last = text.charCodeAt(offset - 1)
    return text.slice(Math.max(0, offset - (last >= 0xdc00 && last <= 0xdfff ? 2 : 1)), offset)
}
const charAt = (text: string, offset: number): string => {
    const value = text.codePointAt(offset)
    return value === undefined ? '' : String.fromCodePoint(value)
}

/** Own decorations only. Never call select(), focus(), scroll(), paste() or write(). */
export class PinnedMarks {
    private marks: Mark[] = []
    private timer?: ReturnType<typeof setTimeout>
    private pattern: RegExp
    private colors: string[]
    private subscriptions: IDisposable[]
    private disposed = false

    constructor (private terminal: Terminal, options: PinnedMarkOptions) {
        // Terms are literal and capped here as well as at the UI boundary.
        const terms = [...new Set(options.terms)].filter(x => x.length > 0)
        if (!terms.length || terms.length > 16 || terms.some(x => x.length > 128) || terms.join('|').length > 1024) {
            throw new Error('Invalid pinned mark terms')
        }
        const indexed = terms.map((term, i) => ({ term, color: COLORS[i] })).sort((a, b) => b.term.length - a.term.length)
        this.colors = indexed.map(x => x.color)
        this.pattern = new RegExp(indexed.map(x => `(${escapeLiteral(x.term)})`).join('|'), options.caseSensitive ? 'gu' : 'giu')
        this.wholeWord = options.wholeWord
        const reset = (): void => { this.clearMarks(); this.schedule() }
        this.subscriptions = [terminal.onWriteParsed(() => this.schedule()), terminal.onScroll(() => this.schedule()), terminal.onResize(reset), terminal.buffer.onBufferChange(reset)]
        this.schedule()
    }

    private wholeWord: boolean

    private schedule (): void {
        if (this.disposed || this.timer !== undefined) { return }
        // Fixed coalescing window instead of trailing debounce: sustained RX cannot starve refresh.
        this.timer = setTimeout(() => {
            this.timer = undefined
            if (!this.disposed) { this.refresh() }
        }, REFRESH_MS)
    }

    private clearMarks (): void {
        for (const mark of this.marks) { mark.decoration.dispose(); mark.marker.dispose() }
        this.marks = []
    }

    dispose (): void {
        this.disposed = true
        if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
        this.subscriptions.forEach(x => x.dispose())
        this.clearMarks()
    }

    private ranges (buffer: IBuffer): [number, number][] {
        // Prefer the visible neighborhood, then the recent history. Old scrollback is marked
        // on demand as the user scrolls. Hard cell/mark bounds protect dense logs.
        let visibleStart = buffer.viewportY
        let visibleEnd = Math.min(buffer.length, buffer.viewportY + this.terminal.rows)
        // Include the adjacent wrapped rows when bounded. Don't spend the decoration
        // budget on unrelated rows above the viewport before painting what is visible.
        while (visibleStart > 0 && buffer.viewportY - visibleStart < 32 && buffer.getLine(visibleStart)?.isWrapped) { visibleStart-- }
        while (visibleEnd < buffer.length && visibleEnd - buffer.viewportY - this.terminal.rows < 32 && buffer.getLine(visibleEnd)?.isWrapped) { visibleEnd++ }
        const recentStart = Math.max(0, buffer.length - MAX_ROWS)
        const ranges: [number, number][] = [[visibleStart, visibleEnd]]
        if (visibleEnd < buffer.length) { ranges.push([Math.max(visibleEnd, recentStart), buffer.length]) }
        if (recentStart < visibleStart) { ranges.push([recentStart, visibleStart]) }
        return ranges
    }

    private refresh (): void {
        const buffer = this.terminal.buffer.active
        if (buffer.type !== 'normal') { this.clearMarks(); return }
        const spans: Span[] = []
        const cols = this.terminal.cols
        let budget = MAX_CELLS
        const cell = buffer.getNullCell()
        for (const [start, end] of this.ranges(buffer)) {
            let row = start
            // A wrapped fragment at a scan boundary has unknown preceding text: omit it.
            while (row < end && buffer.getLine(row)?.isWrapped) { row++ }
            while (row < end && budget >= cols && spans.length < MAX_MARKS) {
                const rows: { row: number, limit: number }[] = []
                let text = ''
                let complete = false
                for (; row < end && budget >= cols; row++) {
                    const line = buffer.getLine(row)
                    if (!line) { break }
                    budget -= cols
                    const next = buffer.getLine(row + 1)
                    const wraps = !!next?.isWrapped
                    let limit = Math.min(cols, line.length)
                    // xterm leaves a null padding cell if a wide glyph wraps to next row.
                    const last = limit ? line.getCell(limit - 1) : undefined
                    if (wraps && last?.getWidth() === 1 && last.getCode() === 0 && next?.getCell(0)?.getWidth() === 2) { limit-- }
                    rows.push({row, limit})
                    text += line.translateToString(false, 0, limit)
                    if (!wraps) { complete = true; row++; break }
                }
                if (!complete) { break }
                // Fast path for ordinary lines without matches: no JS cell mapping allocations.
                text = text.trimEnd()
                this.pattern.lastIndex = 0
                if (text.length > 8192 || !this.pattern.test(text)) { continue }
                const cells: Cell[] = []
                let mapped = ''
                for (const r of rows) {
                    const line = buffer.getLine(r.row)
                    for (let x = 0; x < r.limit; x++) {
                        const value = line?.getCell(x, cell)
                        if (!value || !value.getWidth()) { continue }
                        const chars = value.getChars() || ' '
                        cells.push({start: mapped.length, end: mapped.length + chars.length, row:r.row, x, width:value.getWidth()})
                        mapped += chars
                    }
                }
                if (mapped.trimEnd() === text) { this.collect(text, cells, spans) }
            }
        }
        const existing = new Map<string, Mark>()
        const key = (s: Span): string => `${s.row}:${s.x}:${s.width}:${s.color}`
        for (const mark of this.marks) {
            if (!mark.marker.isDisposed) { existing.set(key({...mark, row: mark.marker.line}), mark) }
            else { mark.decoration.dispose() }
        }
        const next: Mark[] = []
        for (const span of spans) {
            if (span.x < 0 || span.width <= 0 || span.x + span.width > cols) { continue }
            const k = key(span)
            const old = existing.get(k)
            if (old) { next.push({...old, row: span.row}); existing.delete(k); continue }
            const marker = this.terminal.registerMarker(span.row - buffer.baseY - buffer.cursorY)
            if (!marker || marker.isDisposed) { continue }
            const decoration = this.terminal.registerDecoration({marker, x:span.x, width:span.width, backgroundColor:span.color, foregroundColor:'#ffffff', layer:'bottom'})
            if (decoration) { next.push({...span, marker, decoration}) }
            else { marker.dispose() }
        }
        for (const mark of existing.values()) { mark.decoration.dispose(); mark.marker.dispose() }
        this.marks = next
    }

    private collect (text: string, cells: Cell[], spans: Span[]): void {
        this.pattern.lastIndex = 0
        let match: RegExpExecArray | null
        let i = 0
        while (spans.length < MAX_MARKS && (match = this.pattern.exec(text))) {
            const start = match.index, end = start + match[0].length
            if (this.wholeWord && (word(charBefore(text, start)) || word(charAt(text, end)))) { continue }
            while (i < cells.length && cells[i].end <= start) { i++ }
            let j = i
            while (j < cells.length && cells[j].end < end) { j++ }
            // Don't paint half of an emoji/combining cell or guess at incomplete mappings.
            if (cells[i]?.start !== start || cells[j]?.end !== end) { continue }
            const color = this.colors[match.slice(1).findIndex(x => x !== undefined)]
            const parts: Span[] = []
            for (let k = i; k <= j; k++) {
                const c = cells[k], previous = parts[parts.length - 1]
                if (previous?.row === c.row && previous.x + previous.width === c.x) { previous.width += c.width }
                else { parts.push({row:c.row, x:c.x, width:c.width, color}) }
            }
            if (spans.length + parts.length <= MAX_MARKS) { spans.push(...parts) }
        }
    }
}
