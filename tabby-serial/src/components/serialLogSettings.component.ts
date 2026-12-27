import { Component, EventEmitter, Input, Output } from '@angular/core'
import { PlatformService } from 'tabby-core'
import { normalizeSerialRecordingSettings, type SerialRecordingSettings } from '../serialRecording'

@Component({
    selector: 'serial-log-settings',
    templateUrl: './serialLogSettings.component.pug',
})
export class SerialLogSettingsComponent {
    @Input() settings?: Partial<SerialRecordingSettings>|null
    @Input() disabled = false
    @Input() showAutoStart = true
    @Output() settingsChange = new EventEmitter<SerialRecordingSettings>()
    get config (): SerialRecordingSettings { return normalizeSerialRecordingSettings(this.settings) }
    constructor (private platform: PlatformService) {}
    update<K extends keyof SerialRecordingSettings> (key: K, value: SerialRecordingSettings[K]): void {
        if (!this.disabled) {
            this.settingsChange.emit({ ...this.config, [key]:value })
        }
    }
    async chooseDirectory (): Promise<void> {
        const path = await this.platform.pickDirectory()
        if (path && !this.disabled) {
            this.update('directory', path)
        }
    }
}
