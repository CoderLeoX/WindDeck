import { Component, Input } from '@angular/core'
import { SerialRecordingController } from '../recording/serialRecording'
import { LogTailPreview } from '../recording/logTailPreview'

@Component({
    selector: 'log-tail-preview',
    templateUrl: './logTailPreview.component.pug',
    styles: [':host { display:block; min-width:0; } textarea { min-height:9rem; width:100%; resize:vertical; font-family:monospace; }'],
})
export class LogTailPreviewComponent {
    preview?: LogTailPreview
    expanded = false
    private currentRecording?: SerialRecordingController

    @Input() set recording (recording: SerialRecordingController) {
        this.preview?.close()
        this.currentRecording = recording
        this.preview = new LogTailPreview(recording)
        this.expanded = false
    }

    async toggle (): Promise<void> {
        if (!this.preview || !this.currentRecording) return
        this.expanded = !this.expanded
        if (this.expanded) {
            await this.preview.refresh()
        } else {
            this.preview.close()
            this.preview = new LogTailPreview(this.currentRecording)
        }
    }

    ngOnDestroy (): void { this.preview?.close() }
}
