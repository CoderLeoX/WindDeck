import type { Command, CommandLocation } from 'tabby-core'
import type { SerialRecordingController } from './serialRecording'

interface RecordingCommandTarget {
    readonly recordingAvailable: boolean
    readonly recordingClosingTab: boolean
    readonly canStartRecording: boolean
    readonly openingCurrentLog: boolean
    readonly recording: SerialRecordingController
    readonly session: object|null
    readonly profile: { id?: string; name?: string }
    startRecording(): Promise<void>
    stopRecording(): Promise<void>
    openCurrentLog(): Promise<void>
    revealRawLog(): Promise<void>
    openLogDirectory(): Promise<void>
    showRecordingPanel(): void
}

/** The context comes from the clicked terminal body or the focused leaf of a
 * split header, never a global active-tab lookup on a subsequent native click.
 * Revalidate the exact connection, profile and writer epoch before executing.
 * All actions here delegate to the existing recording and path controllers. */
export function recordingCommands (
    prefix: string,
    tab: RecordingCommandTarget,
    locations: CommandLocation[],
    translate: (label: string) => string,
): Command[] {
    if (!tab.recordingAvailable) return []
    const recording = tab.recording
    const session = tab.session
    const profile = tab.profile
    if(!profile)return []
    const id = profile.id, name = profile.name
    const generation = recording.recordingGeneration
    const current = () => tab.recordingAvailable && !tab.recordingClosingTab &&
        tab.recording === recording && tab.session === session && tab.profile === profile &&
        profile.id === id && profile.name === name && recording.recordingGeneration === generation
    const ready = (can: () => boolean) => current() && can()
    const parent = prefix + ':logging'
    const action = (suffix: string, label: string, weight: number, can: () => boolean, run: () => unknown): Command => ({
        id: prefix + ':' + suffix, parent, label: translate(label), locations, weight,
        run: ready(can) ? async () => { if (ready(can)) await run() } : undefined,
    })
    return [
        { id: parent, label: translate('Log'), locations, group: 'terminal:misc', weight: 1.006 },
        action('start-logging', 'Start recording…', 1.007, () => tab.canStartRecording, () => tab.startRecording()),
        action('pause-logging', 'Pause recording', 1.008, () => recording.canTogglePause && !recording.isPaused, () => recording.pause()),
        action('resume-logging', 'Resume recording', 1.009, () => recording.canTogglePause && recording.isPaused, () => recording.resume()),
        action('stop-logging', 'Stop recording and flush', 1.010, () => recording.needsClose && recording.status.state !== 'closing', () => tab.stopRecording()),
        action('open-logging', 'Open log', 1.011, () => !!recording.currentLogPath && !tab.openingCurrentLog, () => tab.openCurrentLog()),
        action('reveal-logging', 'Reveal RAW file', 1.012, () => !!recording.currentRawLogPath && !tab.openingCurrentLog, () => tab.revealRawLog()),
        action('directory-logging', 'Open log directory', 1.013, () => !!recording.actualDirectory && !tab.openingCurrentLog, () => tab.openLogDirectory()),
        action('show-logging', 'Session logging…', 1.014, () => true, () => tab.showRecordingPanel()),
    ]
}
