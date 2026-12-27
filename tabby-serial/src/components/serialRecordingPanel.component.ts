import { Component, EventEmitter, Input, Output } from '@angular/core'
import { PlatformService } from 'tabby-core'
import { SerialRecordingController, type SerialRecordingSettings } from '../serialRecording'

@Component({
    selector:'serial-recording-panel',
    templateUrl:'./serialRecordingPanel.component.pug',
    styles:[':host { display:block; padding: 10px; } .log-path { overflow-wrap:anywhere; }'],
})
export class SerialRecordingPanelComponent {
    @Input() recording!: SerialRecordingController
    @Input() settings?: Partial<SerialRecordingSettings>|null
    @Input() profileName = ''
    @Input() port = ''
    @Input() connected = false
    @Input() closingTab = false
    @Output() settingsChange = new EventEmitter<SerialRecordingSettings>()
    constructor (private platform: PlatformService) {}
    start (): void {
        if(this.connected&&!this.closingTab&&this.recording.canStart)this.recording.start(this.settings,this.profileName,this.port)
    }
    async stop (): Promise<void> { await this.recording.stop() }
    openDirectory (): void {
        const path = this.recording.actualDirectory
        if(path)this.platform.openPath(path)
    }
}
