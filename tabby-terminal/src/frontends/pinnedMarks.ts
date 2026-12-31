import type { Terminal, IMarker, IDecoration, IDisposable, IBuffer } from '@xterm/xterm'
import { PINNED_MARK_PALETTE, wholeWordMarkPattern } from './literalMarkPattern'

export interface PinnedMarkPattern { text: string, color: string, enabled: boolean }
export type PinnedMarkOptions = { caseSensitive: boolean, wholeWord: boolean } &
    ({ terms: string[], patterns?: never } | { patterns: PinnedMarkPattern[], terms?: never })
export interface PinnedMarkSnapshot {
    patterns: (PinnedMarkPattern & { matches: number })[]
    caseSensitive: boolean
    wholeWord: boolean
    scannedRows: number
    limited: boolean
}

interface Span { row: number, x: number, width: number, color: string }
interface Mark extends Span { marker: IMarker, decoration: IDecoration }
interface Cell { start: number, end: number, row: number, x: number, width: number }

const MAX_MARKS = 512
const MAX_ROWS = 2048
const MAX_CELLS = 250000
const REFRESH_MS = 250
const escapeLiteral = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Own decorations only. Never call select(), focus(), scroll(), paste() or write(). */
export class PinnedMarks {
    private marks: Mark[] = []
    private timer?: ReturnType<typeof setTimeout>
    private pattern?: RegExp
    private patterns: PinnedMarkPattern[] = []
    private order: number[] = []
    private caseSensitive = false
    private wholeWord = false
    private counts: number[] = []
    private scannedRows = 0
    private limited = false
    private lastPublished = ''
    private subscriptions: IDisposable[]
    private disposed = false

    constructor (private terminal: Terminal, options: PinnedMarkOptions, private readonly onChanged?: (state: PinnedMarkSnapshot) => void) {
        this.configure(options)
        const reset = (): void => { this.clearMarks(); this.publish([], 0, false); this.schedule() }
        this.subscriptions = [terminal.onWriteParsed(() => this.schedule()), terminal.onScroll(() => this.schedule()), terminal.onResize(reset), terminal.buffer.onBufferChange(reset)]
        this.schedule()
    }

    private configure (options: PinnedMarkOptions): void {
        const patterns = options.patterns?.map(({ text, color, enabled }) => ({ text, color, enabled })) ?? [...new Set(options.terms)].filter(Boolean)
            .map((text, i) => ({ text, color: PINNED_MARK_PALETTE[i % PINNED_MARK_PALETTE.length].color, enabled: true }))
        if (!patterns.length || patterns.length > 16 || new Set(patterns.map(p => p.text)).size !== patterns.length ||
            patterns.some(p => !p.text.length || p.text.length > 128 || typeof p.enabled !== 'boolean' || !PINNED_MARK_PALETTE.some(c => c.color === p.color)) ||
            patterns.map(p => p.text).join('|').length > 1024) {
            throw new Error('Invalid pinned mark patterns')
        }
        this.patterns = patterns
        this.caseSensitive = options.caseSensitive
        this.wholeWord = options.wholeWord
        this.counts = patterns.map(() => 0)
        this.order = patterns.map((_, i) => i).filter(i => patterns[i].enabled).sort((a, b) => patterns[b].text.length - patterns[a].text.length)
        const pattern = this.order.map(i => `(${escapeLiteral(patterns[i].text)})`).join('|')
        this.pattern = pattern ? new RegExp(options.wholeWord ? wholeWordMarkPattern(pattern) : pattern, options.caseSensitive ? 'g' : 'gi') : undefined
    }

    update (options: PinnedMarkOptions): void {
        if (this.disposed) { return }
        this.configure(options)
        if (this.timer !== undefined) { clearTimeout(this.timer); this.timer = undefined }
        // Reconcile immediately for a user's color/toggle edit; unchanged marks retain their IDs.
        this.refresh()
    }

    getSnapshot (): PinnedMarkSnapshot {
        return { patterns: this.patterns.map((p, i) => ({ ...p, matches: this.counts[i] ?? 0 })),
            caseSensitive: this.caseSensitive, wholeWord: this.wholeWord, scannedRows: this.scannedRows, limited: this.limited }
    }

    private publish (counts: number[], scannedRows: number, limited: boolean): void {
        this.counts = counts
        this.scannedRows = scannedRows
        this.limited = limited
        const snapshot = this.getSnapshot()
        const signature = JSON.stringify(snapshot)
        if (signature !== this.lastPublished) {
            this.lastPublished = signature
            this.onChanged?.(snapshot)
        }
    }

    private schedule (): void {
        if (this.disposed || !this.pattern || this.timer !== undefined) { return }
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
        const pattern = this.pattern
        if (buffer.type !== 'normal' || !pattern) { this.clearMarks(); this.publish([], 0, false); return }
        const spans: Span[] = []
        const counts = this.patterns.map(() => 0)
        let limited = false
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
                if (!complete) { limited = true; break }
                // Fast path for ordinary lines without matches: no JS cell mapping allocations.
                text = text.trimEnd()
                if (text.length > 8192) { limited = true; continue }
                pattern.lastIndex = 0
                if (!pattern.test(text)) { continue }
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
                if (mapped.trimEnd() === text) {
                    if (this.collect(pattern, text, cells, spans, counts)) { limited = true }
                } else { limited = true }
            }
        }
        const existing = new Map<string, Mark>()
        const key = (s: Span): string => `${s.row}:${s.x}:${s.width}:${s.color}`
        for (const mark of this.marks) {
            if (!mark.marker.isDisposed && !mark.decoration.isDisposed) { existing.set(key({...mark, row: mark.marker.line}), mark) }
            else { mark.decoration.dispose(); mark.marker.dispose() }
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
        const scannedRows = Math.floor((MAX_CELLS - budget) / cols)
        this.publish(counts, scannedRows, limited || scannedRows < buffer.length || budget < cols || spans.length >= MAX_MARKS || next.length !== spans.length)
    }

    private collect (pattern: RegExp, text: string, cells: Cell[], spans: Span[], counts: number[]): boolean {
        let limited = false
        pattern.lastIndex = 0
        let match: RegExpExecArray | null
        let i = 0
        while (spans.length < MAX_MARKS && (match = pattern.exec(text))) {
            const start = match.index, end = start + match[0].length
            while (i < cells.length && cells[i].end <= start) { i++ }
            let j = i
            while (j < cells.length && cells[j].end < end) { j++ }
            // Don't paint half of an emoji/combining cell or guess at incomplete mappings.
            if (cells[i]?.start !== start || cells[j]?.end !== end) { continue }
            const index = this.order[match.slice(1).findIndex(x => x !== undefined)]
            const color = this.patterns[index].color
            const parts: Span[] = []
            for (let k = i; k <= j; k++) {
                const c = cells[k], previous = parts[parts.length - 1]
                if (previous?.row === c.row && previous.x + previous.width === c.x) { previous.width += c.width }
                else { parts.push({row:c.row, x:c.x, width:c.width, color}) }
            }
            if (spans.length + parts.length <= MAX_MARKS) { spans.push(...parts); counts[index]++ }
            else { limited = true }
        }
        return limited
    }
}
