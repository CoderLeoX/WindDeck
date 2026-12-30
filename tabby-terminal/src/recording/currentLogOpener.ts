import { lstat } from 'node:fs/promises'
import type { SerialRecordingController } from './serialRecording'
import { waitForSerialOperation } from './serialDeadline'

interface LogPathActions {
    openPath(path: string): void|Promise<string>
    showItemInFolder(path: string): void
}

interface OpenContext {
    recording: SerialRecordingController
    generation: object
    leaf: readonly unknown[]
}

/** Explicit user action only. Never opens configured paths or protocol data
 * directly; only the latest file selected by the existing recording writer. */
export class CurrentLogOpener {
    private active?: OpenContext
    private errorContext?: OpenContext
    private errorMessage: string|null = null
    private destroyed = false

    constructor (
        private readonly platform: LogPathActions,
        private readonly getRecording: () => SerialRecordingController|undefined,
        private readonly timeoutMs = 5000,
        private readonly getLeafIdentity: () => readonly unknown[] = () => [],
    ) { }

    get label (): string {
        const recording = this.getRecording()
        const type = recording?.currentLogPath?.endsWith('.log') ? 'text' : 'raw'
        const scope = recording?.status.state === 'recording' ? 'current' : 'last available'
        return 'Open ' + scope + ' ' + type + ' log'
    }

    get rawLabel (): string {
        const scope = this.getRecording()?.status.state === 'recording' ? 'current' : 'last available'
        return 'Reveal ' + scope + ' RAW file'
    }

    private isCurrent (context: OpenContext): boolean {
        const leaf=this.getLeafIdentity()
        return !this.destroyed && leaf.length===context.leaf.length && leaf.every((value,i)=>Object.is(value,context.leaf[i])) &&
            this.getRecording() === context.recording &&
            context.recording.recordingGeneration === context.generation
    }

    get opening (): boolean { return !!this.active && this.isCurrent(this.active) }
    get error (): string|null {
        return this.errorContext && this.isCurrent(this.errorContext) ? this.errorMessage : null
    }
    clearError (): void {
        this.errorContext = undefined
        this.errorMessage = null
    }
    destroy (): void { this.destroyed = true }
    /** A panel may cancel only its own opaque lookup; tab close cancels any. */
    get pendingToken ():object|undefined { return this.active }
    cancelPending (token?:object): void { if(token===undefined||token===this.active)this.active = undefined }

    async openDirectory (): Promise<void> {
        const recording=this.getRecording()
        const path=recording?.actualDirectory
        if(this.destroyed||this.opening||!recording||!path||!recording.currentLogPath)return
        const context:OpenContext={recording,generation:recording.recordingGeneration,leaf:this.getLeafIdentity().slice()}
        this.active=context;this.clearError()
        try{
            const error=await this.platform.openPath(path)
            if(typeof error==='string'&&error)throw Error('OS could not open the directory')
        }catch{
            if(this.isCurrent(context)&&this.active===context){
                this.errorContext=context
                this.errorMessage='Could not open the log directory. Copy the displayed path and open it in your file manager.'
            }
        }finally{if(this.active===context)this.active=undefined}
    }

    async revealRaw (): Promise<void> { await this.open(true) }

    async open (revealRaw = false): Promise<void> {
        const recording = this.getRecording()
        if (this.destroyed || this.opening || !recording ||
            !(revealRaw ? recording.currentRawLogPath : recording.currentLogPath)) {
            return
        }
        const initiallyFailed = recording.status.state === 'failed'
        const context: OpenContext = { recording, generation: recording.recordingGeneration, leaf:this.getLeafIdentity().slice() }
        this.active = context
        this.clearError()
        const isCurrent = () => this.active === context && this.isCurrent(context)
        const setError = (message: string) => {
            if (isCurrent()) {
                this.errorContext = context
                this.errorMessage = message
            }
        }

        try {
            // A midnight segment may already be queued but not opened. Wait
            // for admitted bytes before choosing the actual file to open.
            const flushed = await waitForSerialOperation(recording.flush(), this.timeoutMs,
                'The log writer is still draining. Try opening the log again shortly.')
            if (!isCurrent()) {
                return
            }
            if (flushed.state === 'failed' || recording.status.state === 'failed') {
                // Do not silently open yesterday's path when a current-file
                // click races with a failed rollover.
                if (!initiallyFailed) {
                    setError(revealRaw
                        ? 'Recording failed before the current file could be verified. Reveal the last available RAW file to inspect it.'
                        : 'Recording failed before the current file could be verified. Open the last available log to inspect it.')
                    return
                }
                setError('The last available log may be incomplete.')
            }
            const path = revealRaw ? recording.currentRawLogPath : recording.currentLogPath
            if (!path) {
                setError('No log file is available yet.')
                return
            }
            if (revealRaw) {
                try {
                    // Do not resolve symlinks or reveal missing/replaced directory paths.
                    const file = await waitForSerialOperation(lstat(path), this.timeoutMs,
                        'The RAW file could not be checked.')
                    if (!isCurrent()) return
                    if (recording.currentRawLogPath !== path) {
                        setError('The RAW log changed while locating it. Try again.')
                        return
                    }
                    if (!initiallyFailed && recording.status.state === 'failed') {
                        setError('Recording failed before the current file could be verified. Reveal the last available RAW file to inspect it.')
                        return
                    }
                    if (!file.isFile()) throw Error('Not a regular RAW file')
                    // Explorer may open the directory without selecting an empty
                    // file still held by the writer. Keep directory access explicit.
                    const state = recording.status.state
                    if (file.size === 0 && (state === 'recording' || state === 'closing')) {
                        setError(state === 'recording'
                            ? 'No RX was recorded in the current RAW file yet. Wait for RX and try again, or use Open log directory.'
                            : 'The empty RAW file is still closing. Wait for Stop to finish, or use Open log directory.')
                        return
                    }
                    // Reveal only; unlike Open, do not launch the associated viewer.
                    this.platform.showItemInFolder(path)
                } catch {
                    if (isCurrent() && recording.currentRawLogPath === path) {
                        setError('Could not reveal the RAW file. Use Open log directory to locate it.')
                    }
                }
                return
            }
            try {
                const error = await this.platform.openPath(path)
                if (typeof error === 'string' && error) {
                    throw new Error('OS could not open the file')
                }
            } catch {
                // The OS open may already have been launched, but a later
                // failure must not reveal an old generation or rolled file.
                if (!isCurrent() || recording.currentLogPath !== path) {
                    return
                }
                // Unknown raw-file associations are common. Ask the OS to
                // reveal the exact file rather than invoking a command.
                setError('Could not open the log directly. Use a file viewer or Open log directory.')
                try {
                    this.platform.showItemInFolder(path)
                    setError('Could not open the log directly. Asked the system to reveal it in its folder.')
                } catch {
                    // The existing directory action remains available.
                }
            }
        } catch {
            if (isCurrent()) {
                setError('The log writer is still draining. Try opening the log again shortly.')
            }
        } finally {
            // A previous click must never clear the new generation's busy state.
            if (this.active === context) {
                this.active = undefined
            }
        }
    }
}
