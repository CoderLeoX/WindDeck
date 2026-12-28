import { marker as _ } from '@biesbjerg/ngx-translate-extract-marker'
import slugify from 'slugify'
import { Injectable } from '@angular/core'
import { ModalDismissReasons } from '@ng-bootstrap/ng-bootstrap'
import { NewTabParameters, PartialProfile, SelectorService, HostAppService, Platform, TranslateService, QuickConnectProfileProvider, NotificationsService, SelectorOption } from 'tabby-core'
import { SerialProfileSettingsComponent } from './components/serialProfileSettings.component'
import { SerialTabComponent } from './components/serialTab.component'
import { SerialService } from './services/serial.service'
import { BAUD_RATES, SerialProfile } from './api'
import { normalizeSerialRecordingSettings } from './serialRecording'

@Injectable({ providedIn: 'root' })
export class SerialProfilesService extends QuickConnectProfileProvider<SerialProfile> {
    id = 'serial'
    name = _('Serial')
    settingsComponent = SerialProfileSettingsComponent
    configDefaults = {
        options: {
            port: null,
            baudrate: null,
            databits: 8,
            stopbits: 1,
            parity: 'none',
            rtscts: false,
            xon: false,
            xoff: false,
            xany: false,
            inputMode: null,
            outputMode: null,
            inputNewlines: null,
            outputNewlines: null,
            scripts: [],
            slowSend: false,
            input: { backspace: 'backspace' },
            recording: normalizeSerialRecordingSettings(),
        },
        clearServiceMessagesOnConnect: false,
    }

    constructor (
        private selector: SelectorService,
        private serial: SerialService,
        private hostApp: HostAppService,
        private translate: TranslateService,
        private notifications: NotificationsService,
    ) {
        super()
    }

    async getBuiltinProfiles (): Promise<SerialProfile[]> {
        if (this.hostApp.platform === Platform.Web) {
            return [
                {
                    id: `serial:web`,
                    type: 'serial',
                    name: this.translate.instant('Serial connection'),
                    icon: 'fas fa-microchip',
                    isBuiltin: true,
                } as SerialProfile,
            ]
        }

        return [
            {
                id: `serial:template`,
                type: 'serial',
                name: this.translate.instant('Serial connection'),
                icon: 'fas fa-microchip',
                isBuiltin: true,
                isTemplate: true,
            } as SerialProfile,
            ...(await this.serial.listPorts()).map(p => ({
                id: `serial:port-${slugify(p.name).replace('.', '-')}`,
                type: 'serial',
                name: p.description ?
                    this.translate.instant('Serial: {description}', p) :
                    this.translate.instant('Serial'),
                icon: 'fas fa-microchip',
                isBuiltin: true,
                options: {
                    port: p.name,
                },
            } as SerialProfile)),
        ]
    }

    private async selectOrCancel<T> (name: string, options: SelectorOption<T>[]): Promise<T|null> {
        try {
            return await this.selector.show(name, options)
        } catch (error) {
            if (error === undefined || error === ModalDismissReasons.ESC || error === ModalDismissReasons.BACKDROP_CLICK) {
                return null
            }
            throw error
        }
    }

    async getNewTabParameters (profile: SerialProfile): Promise<NewTabParameters<SerialTabComponent>|null> {
        // No device set: ask. The web build picks its own port when the session starts.
        const askForPort = !profile.options.port && this.hostApp.platform !== Platform.Web
        if (askForPort || !profile.options.baudrate) {
            // ConfigProxy is a class, so clone-deep retains its nested instances.
            // Materialize this one-off connection without changing saved defaults.
            profile = JSON.parse(JSON.stringify(profile)) as SerialProfile
        }

        if (askForPort) {
            const ports = await this.serial.listPorts(true).catch(error => {
                this.notifications.error(error.message)
                throw error
            })
            if (!ports.length) {
                this.notifications.error(this.translate.instant('No serial ports found'))
                throw new Error('No serial ports found')
            }
            const port = ports.length === 1 ? ports[0].name : await this.selectOrCancel(
                this.translate.instant('Select a serial port'),
                ports.map(p => ({
                    name: p.name,
                    description: p.description,
                    result: p.name,
                })),
            )
            if (port === null) return null
            profile.options.port = port
        }

        if (!profile.options.baudrate) {
            const baudrate = await this.selectOrCancel(
                this.translate.instant('Baud rate'),
                BAUD_RATES.map(x => ({
                    name: x.toString(), result: x, weight: x,
                })),
            )
            if (baudrate === null) return null
            profile.options.baudrate = baudrate
        }
        return {
            type: SerialTabComponent,
            inputs: { profile },
        }
    }

    getSuggestedName (profile: SerialProfile): string {
        return this.getDescription(profile)
    }

    getDescription (profile: SerialProfile): string {
        return profile.options.port
    }

    quickConnect (query: string): PartialProfile<SerialProfile> {
        // Device paths may contain ':' or '@' (for example a Linux by-id link).
        // Interpret only a trailing decimal integer as a speed suffix.
        // Existing Linux device paths win even when their last component ends
        // in a number. Colon is only a speed separator for non-by-id paths;
        // use @baud for by-id shorthand, or the explicit profile fields.
        const isById = query.startsWith('/dev/serial/by-id/')
        const suffix = (isById ? /^(.*)@(\d+)$/ : /^(.*)[@:](\d+)$/).exec(query)
        const parsedBaud = suffix ? Number(suffix[2]) : 0
        const validSuffix = !!suffix && Number.isSafeInteger(parsedBaud) && parsedBaud > 0
        const exactDevice = validSuffix && this.hostApp.platform === Platform.Linux && query.startsWith('/dev/') && require('fs').existsSync(query)
        const hasBaud = validSuffix && !exactDevice
        const port = hasBaud ? suffix![1] : query
        const baudrate = hasBaud ? parsedBaud : 115200

        return {
            name: query,
            type: 'serial',
            options: {
                port,
                baudrate,
            },
        }
    }

    intoQuickConnectString (profile: SerialProfile): string|null {
        if (!profile.options.port) {
            return null
        }
        // baudrate defaults to null ("not chosen yet"), unlike ssh/telnet's real port
        // defaults - so null and 115200 both render bare, and both parse back to 115200
        const { port, baudrate } = profile.options
        return baudrate && baudrate !== 115200 ? `${port}@${baudrate}` : port
    }
}
