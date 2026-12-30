import { isAbsolute } from 'node:path'
import { normalizeSerialRecordingSettings, type SerialRecordingController, type SerialRecordingSettings } from './serialRecording'
import type { DailyLogStatus } from './dailySessionLog'

export interface ManualRecordingTarget {
    recording: SerialRecordingController
    session: object
    profile: string
    profileId?: string
    profileIdentity?: object
    endpoint: string
    settings?: Partial<SerialRecordingSettings>|null
}

/** Explicit manual action. A blank/invalid path opens a native folder picker;
 * cancellation creates no writer. An async picker never starts a different
 * reconnected/closed/replaced session, and never enables automatic logging. */
export class ManualRecordingStart {
    pending = false
    error: string|null = null
    private destroyed = false
    private requestEpoch = 0
    constructor (
        private readonly platform: {pickDirectory():Promise<string|null>},
        private readonly getTarget: () => ManualRecordingTarget|null,
        private readonly updateSettings: (settings: SerialRecordingSettings) => void,
    ) { }

    destroy (): void { this.destroyed = true }
    /** Discard an outstanding native picker result without destroying the owner. */
    cancelPending (): void { if(this.pending) ++this.requestEpoch }
    clearError (): void { if(!this.pending) this.error = null }

    async start (): Promise<boolean> {
        const target=this.getTarget()
        if(this.destroyed||this.pending||!target?.recording.canStart)return false
        const writerGeneration=target.recording.recordingGeneration
        const requestEpoch=this.requestEpoch
        const original=normalizeSerialRecordingSettings(target.settings)
        const current=():boolean=>{
            const next=this.getTarget()
            return !this.destroyed&&requestEpoch===this.requestEpoch&&next?.session===target.session&&next.recording===target.recording&&
                next.endpoint===target.endpoint&&next.profile===target.profile&&next.profileId===target.profileId&&next.profileIdentity===target.profileIdentity&&target.recording.canStart&&
                target.recording.recordingGeneration===writerGeneration&&
                JSON.stringify(normalizeSerialRecordingSettings(next.settings))===JSON.stringify(original)
        }
        this.pending=true;this.error=null
        try{
            let settings=original
            let selectedDirectory=false
            if(!isAbsolute(settings.directory.trim())){
                const directory=await this.platform.pickDirectory()
                if(!current()){if(!this.destroyed)this.error='Log recording not started: the session or settings changed.';return false}
                if(!directory){this.error='Log recording not started: no directory selected.';return false}
                if(!isAbsolute(directory.trim())){this.error='Choose an absolute log directory.';return false}
                settings={...original,directory}
                selectedDirectory=true
            }else if(!current())return false
            // No asynchronous boundary after target validation.
            const started=target.recording.start(settings,target.profile,target.endpoint)
            if(!started)this.error=target.recording.status.error??'Log recording could not start.'
            // Session settings only. No configuration save or auto-start change.
            if(selectedDirectory&&started&&!this.destroyed){
                try{this.updateSettings(settings)}catch{this.error='Recording started, but the session settings could not be updated.'}
            }
            return started
        }catch{
            if(!this.destroyed)this.error='Could not select a log directory. Choose a writable local folder and try again.'
            return false
        }finally{this.pending=false}
    }
}

export function recordingStatusLabel (status: DailyLogStatus): string {
    switch(status.state){
        case 'recording': return !status.rawPath?'Opening log file…':status.writtenRawBytes===0?'Recording · waiting for RX':'Recording RX'
        case 'closing': return 'Stopping · flushing'
        case 'closed': return status.writtenRawBytes===0?'Stopped · no RX recorded':'Stopped · flushed'
        case 'failed': return 'Recording failed'
        default: return 'Not recording'
    }
}
