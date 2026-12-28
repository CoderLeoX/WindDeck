/* eslint-disable @typescript-eslint/explicit-module-boundary-types */
import { Component } from '@angular/core'
import { debounceTime, distinctUntilChanged, map } from 'rxjs'
import { FullyDefined, HostAppService, Platform, ProfileSettingsComponent } from 'tabby-core'
import { SerialPortInfo, BAUD_RATES, SerialProfile } from '../api'
import { SerialService } from '../services/serial.service'
import { SerialProfilesService } from '../profiles'
import { normalizeSerialRecordingSettings, type SerialRecordingSettings } from '../serialRecording'

/** @hidden */
@Component({
    templateUrl: './serialProfileSettings.component.pug',
})
export class SerialProfileSettingsComponent implements ProfileSettingsComponent<SerialProfile, SerialProfilesService> {
    profile: FullyDefined<SerialProfile>
    foundPorts: SerialPortInfo[] = []
    portsError = ''
    Platform = Platform

    constructor (
        private serial: SerialService,
        public hostApp: HostAppService,
    ) { }

    portsAutocomplete = text$ => text$.pipe(map(() => {
        return this.foundPorts.map(x => x.name)
    }))

    baudratesAutocomplete = text$ => text$.pipe(
        debounceTime(200),
        distinctUntilChanged(),
        map((q: string) => [
            null,
            ...BAUD_RATES.filter(x => !q || x.toString().startsWith(q)),
        ]),
    )

    portsFormatter = port => {
        const p = this.foundPorts.find(x => x.name === port)
        if (p?.description) {
            return `${port} (${p.description})`
        }
        return port
    }

    updateRecording (settings: SerialRecordingSettings): void {
        const current = normalizeSerialRecordingSettings(this.profile.options.recording)
        // ConfigProxy has a structural getter for recording, not a writable
        // object. Only change differing leaf values; the rest remain inherited.
        for (const key of Object.keys(current) as (keyof SerialRecordingSettings)[]) {
            if (current[key] !== settings[key]) {
                this.profile.options.recording[key] = settings[key] as never
            }
        }
    }

    async ngOnInit () {
        try {
            this.foundPorts = await this.serial.listPorts(true)
        } catch (error) {
            this.portsError = error instanceof Error ? error.message : String(error)
        }
    }
}
