import { Component, EventEmitter, Input, Output } from '@angular/core'
import { ConfigService, PlatformService } from 'tabby-core'
import { ManualRecordingStart, recordingStatusLabel, canSaveProfileRecordingSettings, saveProfileRecordingSettings } from 'tabby-terminal'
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
    @Input() sessionIdentity: object|null = null
    @Input() configStore?: ConfigService
    @Input() profileIdentity?: {id:string,type:string,isBuiltin:boolean,isTemplate:boolean}
    @Input() closingTab = false
    @Output() settingsChange = new EventEmitter<SerialRecordingSettings>()
    private readonly opener: CurrentLogOpener
    private readonly starter: ManualRecordingStart
    savingSettings=false
    settingsMessage:string|null=null
    settingsSaveFailed=false

    get openingCurrentLog (): boolean { return this.opener.opening }
    get openLogError (): string|null { return this.opener.error }
    get currentLogLabel (): string { return this.opener.label }
    get rawLogLabel (): string { return this.opener.rawLabel }
    get startingRecording (): boolean { return this.starter.pending }
    get startLogError (): string|null { return this.starter.error }
    get statusLabel (): string { return this.recording.isPaused?'Paused · RX not recorded':recordingStatusLabel(this.recording.status) }
    get canSaveSettings (): boolean { return !!this.configStore&&!!this.profileIdentity&&canSaveProfileRecordingSettings(this.configStore,this.profileIdentity) }

    constructor (platform: PlatformService) {
        this.opener = new CurrentLogOpener(platform, () => this.recording)
        this.starter=new ManualRecordingStart(platform,()=>this.connected&&!this.closingTab&&this.sessionIdentity?{
            recording:this.recording,session:this.sessionIdentity,profile:this.profileName,endpoint:this.port,settings:this.settings,
        }:null,settings=>this.updateSettings(settings))
    }

    ngOnDestroy (): void { this.opener.destroy();this.starter.destroy() }
    async openCurrentLog (): Promise<void> { await this.opener.open() }
    async revealRawLog (): Promise<void> { await this.opener.revealRaw() }

    updateSettings (settings:SerialRecordingSettings):void {
        this.settings=settings
        this.settingsMessage=null
        this.starter.clearError()
        this.settingsChange.emit(settings)
    }
    async start (): Promise<void> {
        this.opener.clearError()
        await this.starter.start()
    }
    async stop (): Promise<void> { await this.recording.stop() }
    async openDirectory (): Promise<void> { await this.opener.openDirectory() }
    async saveSettings ():Promise<void> {
        if(!this.canSaveSettings||!this.configStore||!this.profileIdentity||this.savingSettings||this.startingRecording||this.recording.needsClose||this.closingTab)return
        this.savingSettings=true
        try{
            const error=await saveProfileRecordingSettings(this.configStore,this.profileIdentity,this.settings??{})
            this.settingsSaveFailed=!!error
            this.settingsMessage=error??'Logging settings saved for future sessions of this profile.'
        }finally{this.savingSettings=false}
    }
}
