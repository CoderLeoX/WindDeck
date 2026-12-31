import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'
import type { SerialRecordingController } from './serialRecording'
import { waitForSerialOperation } from './serialDeadline'

export const logPreviewLimit = 64 * 1024
// A collapsed/reopened panel cannot multiply outstanding native reads.
const activePreviews = new WeakSet<SerialRecordingController>()

interface Preview {
    generation: object
    path: string
    text: string
    omittedBytes: number
    pendingUTF8: boolean
}

/** No path input, no new writer, no polling. Only preview the current
 * writer-created text sidecar, after its admitted bytes have been flushed. */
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
        activePreviews.add(this.recording)
        this.snapshot = undefined
        this.errorMessage = null
        const generation = this.recording.recordingGeneration
        const current = () => !this.destroyed && generation === this.recording.recordingGeneration
        try {
            await waitForSerialOperation(this.recording.flush(), 5000, 'Log writer is still draining.')
            if (!current()) return
            const path = this.recording.currentLogPath
            if (!path?.endsWith('.log')) return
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
                const offset = Math.max(0, stat.size - logPreviewLimit)
                const bytes = Buffer.alloc(Math.min(stat.size, logPreviewLimit))
                const { bytesRead } = await file.read(bytes, 0, bytes.length, offset)
                if (bytesRead !== bytes.length) throw Error('Log changed')
                const after = await lstat(path)
                if (!after.isFile() || after.dev !== stat.dev || after.ino !== stat.ino || after.size < stat.size) throw Error('Log changed')
                if (!current() || path !== this.recording.currentLogPath) return
                let start = 0
                // A bounded byte window can begin inside a valid UTF-8 scalar.
                // Do not invent a replacement character for the cut itself.
                if (offset) {
                    while (start < Math.min(3, bytes.length) && (bytes[start] & 0xc0) === 0x80) start++
                }
                const decoder = new StringDecoder('utf8')
                const text = decoder.write(bytes.subarray(start))
                // Only a live file may be observed midway through an append;
                // defer incomplete trailing bytes instead of falsely replacing.
                const pendingUTF8 = decoder.end().length > 0
                this.snapshot = { generation, path, text, omittedBytes: offset + start, pendingUTF8 }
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
            activePreviews.delete(this.recording)
        }
    }
}
