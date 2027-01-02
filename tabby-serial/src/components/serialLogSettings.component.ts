import { logFilenamePreview, logTimestampPreview, defaultTimestampFormat, logFilenamePresets, logTimestampPresets } from 'tabby-terminal'
import { Component, EventEmitter, Input, Output } from '@angular/core'
import { PlatformService } from 'tabby-core'
import { normalizeSerialRecordingSettings, type SerialRecordingSettings } from '../serialRecording'

@Component({
    selector: 'serial-log-settings',
    templateUrl: './serialLogSettings.component.pug',
})
export class SerialLogSettingsComponent {
    readonly filenamePresets=logFilenamePresets
    readonly timestampPresets=logTimestampPresets
    get logFilenameExample ():string { return logFilenamePreview(this.config.filenamePattern,this.profileName??undefined,this.endpoint??undefined) }
    get timestampFormatValue ():string { return this.config.timestampFormat??defaultTimestampFormat }
    get logTimestampExample ():string { return logTimestampPreview(this.timestampFormatValue,this.profileName??undefined) }

    @Input() profileName?: string|null
    @Input() endpoint?: string|null
    @Input() settings?: Partial<SerialRecordingSettings>|null
    @Input() disabled = false
    @Input() showAutoStart = true
    choosingDirectory=false
    directoryError:string|null=null
    private destroyed=false
    @Output() settingsChange = new EventEmitter<SerialRecordingSettings>()
    get config (): SerialRecordingSettings { return normalizeSerialRecordingSettings(this.settings) }
    constructor (private platform: PlatformService) {}
    update<K extends keyof SerialRecordingSettings> (key: K, value: SerialRecordingSettings[K]): void {
        if (!this.disabled) {
            this.directoryError=null
            this.settingsChange.emit({ ...this.config, [key]:value })
        }
    }
    ngOnDestroy ():void { this.destroyed=true }
    async chooseDirectory (): Promise<void> {
        if(this.disabled||this.choosingDirectory||this.destroyed)return
        this.choosingDirectory=true;this.directoryError=null
        try{
            const path=await this.platform.pickDirectory()
            if(path&&!this.disabled&&!this.destroyed)this.update('directory',path)
        }catch{
            if(!this.destroyed)this.directoryError='Could not select a log directory.'
        }finally{this.choosingDirectory=false}
    }
}
