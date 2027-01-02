import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import type { SerialRecordingController } from './serialRecording'
import { waitForSerialOperation } from './serialDeadline'
import { hasLogTailMatch, validLogTailQuery } from './logTailFind'

export const logPreviewLimit = 64 * 1024
// 128 UTF-16 units need at most 384 UTF-8 bytes. Keep enough overlap
// for one whole literal (plus the at-most-three byte UTF-8 edge cut).
export const logPreviewOverlap = 512
// Actual read bound includes every overlapping page: 16 × 64KiB.
export const logPreviewScanPages = 16
const pageStep = logPreviewLimit - logPreviewOverlap
// A collapsed/reopened panel cannot multiply outstanding native reads.
const activePreviews = new WeakSet<SerialRecordingController>()

interface Anchor {
    generation: object
    path: string
    dev: number
    ino: number
    size: number
    observedSize: number
    observedMtimeMs: number
}

export interface LogPageScanResult { examined: number, found: boolean, exhausted: boolean }

interface Preview {
    generation: object
    path: string
    text: string
    omittedBytes: number
    pendingUTF8: boolean
    anchor: Anchor
    page: number
    lastPage: number
    readStart: number
    readEnd: number
}

/** No path input, no new writer, no polling. Only preview explicit fixed-size
 * pages of the current writer-owned text sidecar. Refresh anchors its current
 * size after the admitted bytes have been flushed; paging never chases growth. */
export class LogTailPreview {
    private snapshot?: Preview
    private destroyed = false
    private errorGeneration?: object
    private errorMessage: string|null = null

    constructor (private readonly recording: SerialRecordingController) { }

    get available (): boolean { return this.recording.currentLogPath?.endsWith('.log') === true }
    get opening (): boolean { return activePreviews.has(this.recording) }
    get error (): string|null { return !this.destroyed && this.errorGeneration === this.recording.recordingGeneration ? this.errorMessage : null }
    get result (): Preview|undefined {
        const s = this.snapshot
        return s && !this.destroyed && s.generation === this.recording.recordingGeneration &&
            s.path === this.recording.currentLogPath ? s : undefined
    }

    close (): void { this.destroyed = true; this.snapshot = undefined }

    async refresh (): Promise<void> {
        if (this.destroyed || this.opening || !this.available) return
        this.snapshot = undefined
        await this.read(0)
    }

    async page (direction: 'older'|'newer'|'tail'): Promise<void> {
        const s = this.result
        if (!s || this.opening) return
        const next = direction === 'older' ? s.page+1 : direction === 'newer' ? s.page-1 : direction === 'tail' ? 0 : -1
        if (next < 0 || next > s.lastPage || next === s.page) return
        await this.read(next, s.anchor)
    }

    canJump (value: string, anchor: Anchor): boolean {
        const s = this.result
        if (!s || s.anchor !== anchor || this.opening || !/^[1-9][0-9]{0,15}$/.test(value)) return false
        const page = Number(value)-1
        return Number.isSafeInteger(page) && page >= 0 && page <= s.lastPage && page !== s.page
    }

    async jump (value: string, anchor: Anchor): Promise<void> {
        if (this.canJump(value, anchor)) await this.read(Number(value)-1, anchor)
    }

    canScan (direction: 'older'|'newer', query: string, anchor: Anchor): boolean {
        const s = this.result
        return !!s && s.anchor === anchor && !this.opening && validLogTailQuery(query) &&
            (direction === 'older' ? s.page < s.lastPage : direction === 'newer' && s.page > 0)
    }

    async scan (direction: 'older'|'newer', query: string, matchCase: boolean, anchor: Anchor): Promise<LogPageScanResult|undefined> {
        if (!this.canScan(direction, query, anchor)) return
        const start = this.result!
        const step = direction === 'older' ? 1 : -1
        let examined = 0
        let last: Preview|undefined
        let found = false
        // One lock across the entire scan, including between asynchronous
        // pages: another panel cannot multiply reads while this one closes.
        activePreviews.add(this.recording)
        try {
            for (let page = start.page+step; examined < logPreviewScanPages && page >= 0 && page <= start.lastPage; page += step) {
                if (this.result !== start) return
                const candidate = await this.read(page, anchor, true)
                if (!candidate || this.result !== start) return
                examined++
                last = candidate
                if (hasLogTailMatch(candidate.text, query, matchCase)) { found = true; break }
            }
            if (!last || this.result !== start) return
            // Publish only the final matching/last examined page, not transient
            // intermediate pages that might invalidate the UI's find offsets.
            this.snapshot = last
            return {examined, found, exhausted: last.page === (step === 1 ? start.lastPage : 0)}
        } finally {
            activePreviews.delete(this.recording)
        }
    }

    private async read (page: number, anchor?: Anchor, scanning = false): Promise<Preview|undefined> {
        if (!scanning) activePreviews.add(this.recording)
        this.errorMessage = null
        const generation = anchor?.generation ?? this.recording.recordingGeneration
        const current = () => !this.destroyed && generation === this.recording.recordingGeneration
        try {
            if (!anchor) await waitForSerialOperation(this.recording.flush(), 5000, 'Log writer is still draining.')
            if (!current()) return
            const path = anchor?.path ?? this.recording.currentLogPath
            if (!path?.endsWith('.log') || path !== this.recording.currentLogPath) return
            const before = await lstat(path)
            if (!before.isFile()) throw Error('Not a regular text log')
            if (!current() || path !== this.recording.currentLogPath) return
            // Open only a fixed-size snapshot of a regular file. Refuse
            // symlinks/replacements where the local OS supports identity checks.
            const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
            const file = await open(path, flags)
            try {
                const stat = await file.stat()
                if (!stat.isFile() || stat.dev !== before.dev || stat.ino !== before.ino) throw Error('Log replaced')
                if (!Number.isSafeInteger(stat.size) || stat.size < 0) throw Error('Unsupported log size')
                // Paging remains tied to the same append-only writer-created
                // file and anchored byte length, not an arbitrary pathname.
                if (anchor && (anchor.dev !== stat.dev || anchor.ino !== stat.ino || stat.size < anchor.observedSize ||
                    (stat.size === anchor.observedSize && stat.mtimeMs !== anchor.observedMtimeMs))) throw Error('Log changed')
                const fixed = anchor ?? { generation, path, dev:stat.dev, ino:stat.ino, size:stat.size, observedSize:stat.size, observedMtimeMs:stat.mtimeMs }
                const lastPage = Math.ceil(Math.max(0, fixed.size-logPreviewLimit)/pageStep)
                const end = Math.max(0, fixed.size-page*pageStep)
                const offset = Math.max(0, end-logPreviewLimit)
                const bytes = Buffer.alloc(end-offset)
                const { bytesRead } = await file.read(bytes, 0, bytes.length, offset)
                if (bytesRead !== bytes.length) throw Error('Log changed')
                const after = await lstat(path)
                if (!after.isFile() || after.dev !== stat.dev || after.ino !== stat.ino || !Number.isSafeInteger(after.size) || after.size < stat.size ||
                    (after.size === stat.size && after.mtimeMs !== stat.mtimeMs)) throw Error('Log changed')
                if (!current() || path !== this.recording.currentLogPath) return
                let start = 0
                // The left edge may start inside a valid UTF-8 scalar; the
                // right edge may end inside one. The overlapping adjacent page
                // carries the whole scalar/literal. Never invent a replacement
                // character for a boundary cut.
                if (offset) {
                    while (start < Math.min(3, bytes.length) && (bytes[start] & 0xc0) === 0x80) start++
                }
                const decoder = new StringDecoder('utf8')
                const text = decoder.write(bytes.subarray(start))
                const pendingUTF8 = decoder.end().length > 0
                fixed.observedSize = after.size
                fixed.observedMtimeMs = after.mtimeMs
                const preview = { generation, path, text, omittedBytes: offset+start, pendingUTF8,
                    anchor:fixed, page, lastPage, readStart:offset, readEnd:end }
                if (!scanning) this.snapshot = preview
                return preview
            } finally {
                await file.close()
            }
        } catch {
            if (current()) {
                this.snapshot = undefined
                this.errorGeneration = generation
                this.errorMessage = 'Could not preview the current text log. Try Refresh or Open log.'
            }
        } finally {
            if (!scanning) activePreviews.delete(this.recording)
        }
        return undefined
    }
}
