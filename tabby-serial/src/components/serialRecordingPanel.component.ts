import { Component, EventEmitter, Input, Output } from '@angular/core'
import { ConfigService } from 'tabby-core'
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
    @Input() connected = false
    @Input() configStore?: ConfigService
    @Input() profileIdentity?: {id:string,type:string,isBuiltin:boolean,isTemplate:boolean,name?:string,options?:{port?:string,recording?:unknown}}
    @Input() closingTab = false
    @Output() settingsChange = new EventEmitter<SerialRecordingSettings>()
    @Input() opener!: CurrentLogOpener
    @Input() starter!: ManualRecordingStart
    private destroyed = false
    private startingHere = false
    private openingHere = false
    private openingToken?: object
    savingSettings=false
    settingsMessage:string|null=null
    settingsSaveFailed=false

    get openingCurrentLog (): boolean { return this.openingHere||this.opener.opening }
    get openLogError (): string|null { return this.opener.error }
    get currentLogLabel (): string { return this.opener.label }
    get rawLogLabel (): string { return this.opener.rawLabel }
    get startingRecording (): boolean { return this.starter.pending }
    get startLogError (): string|null { return this.starter.error }
    get statusLabel (): string { return this.recording.isPaused?'Paused · RX not recorded':recordingStatusLabel(this.recording.status) }
    get canSaveSettings (): boolean { return !!this.configStore&&!!this.profileIdentity&&canSaveProfileRecordingSettings(this.configStore,this.profileIdentity) }

    ngOnDestroy (): void {
        // A collapsed panel may not complete its own pending action, but it
        // never destroys (or cancels) the same tab's direct-menu action owner.
        this.destroyed=true
        if(this.startingHere)this.starter.cancelPending()
        if(this.openingHere&&this.openingToken)this.opener.cancelPending(this.openingToken)
    }
    private async openHere (action: () => Promise<void>): Promise<void> {
        if(this.destroyed||this.openingHere||this.opener.opening)return
        this.openingHere=true
        const task=action()
        this.openingToken=this.opener.pendingToken
        try{await task}finally{this.openingHere=false;this.openingToken=undefined}
    }
    async openCurrentLog (): Promise<void> { await this.openHere(()=>this.opener.open()) }
    async revealRawLog (): Promise<void> { await this.openHere(()=>this.opener.revealRaw()) }

    updateSettings (settings:SerialRecordingSettings):void {
        if(this.destroyed)return
        this.settings=settings
        this.settingsMessage=null
        this.starter.clearError()
        this.settingsChange.emit(settings)
    }
    async start (): Promise<void> {
        if(this.destroyed||this.starter.pending)return
        this.opener.clearError()
        this.startingHere=true
        try{await this.starter.start()}finally{this.startingHere=false}
    }
    async stop (): Promise<void> { if(!this.destroyed)await this.recording.stop() }
    async openDirectory (): Promise<void> { await this.openHere(()=>this.opener.openDirectory()) }
    async saveSettings ():Promise<void> {
        if(this.destroyed||!this.canSaveSettings||!this.configStore||!this.profileIdentity||this.savingSettings||this.startingRecording||this.recording.needsClose||this.closingTab)return
        this.savingSettings=true
        try{
            const error=await saveProfileRecordingSettings(this.configStore,this.profileIdentity,this.settings??{})
            this.settingsSaveFailed=!!error
            this.settingsMessage=error??'Logging settings saved for future sessions of this profile.'
        }finally{this.savingSettings=false}
    }
}
