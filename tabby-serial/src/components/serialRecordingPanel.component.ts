import { Component, EventEmitter, Input, Output } from '@angular/core'
import { PlatformService } from 'tabby-core'
import { SerialRecordingController, type SerialRecordingSettings } from '../serialRecording'
import { CurrentLogOpener } from '../currentLogOpener'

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
    private readonly opener: CurrentLogOpener

    get openingCurrentLog (): boolean { return this.opener.opening }
    get openLogError (): string|null { return this.opener.error }
    get currentLogLabel (): string { return this.opener.label }

    constructor (private platform: PlatformService) {
        this.opener = new CurrentLogOpener(platform, () => this.recording)
    }

    ngOnDestroy (): void { this.opener.destroy() }
    async openCurrentLog (): Promise<void> { await this.opener.open() }

    start (): void {
        if (this.connected && !this.closingTab && this.recording.canStart) {
            this.opener.clearError()
            this.recording.start(this.settings,this.profileName,this.port)
        }
    }
    async stop (): Promise<void> { await this.recording.stop() }
    openDirectory (): void {
        const path = this.recording.actualDirectory
        if(path)this.platform.openPath(path)
    }
}
