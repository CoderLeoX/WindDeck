import { Injectable } from '@angular/core'
import { desktopAppName, desktopWindowsShellKey, ownsDesktopShellCommand, HostAppService, Platform } from 'tabby-core'
import { ElectronService } from '../services/electron.service'

/* eslint-disable block-scoped-var */
try {
    var wnr = require('windows-native-registry') // eslint-disable-line @typescript-eslint/no-var-requires, no-var
} catch (_) { }

@Injectable({ providedIn: 'root' })
export class ShellIntegrationService {
    private registryKeys = [
        {
            path: 'Software\\Classes\\Directory\\Background\\shell\\' + desktopWindowsShellKey,
            value: 'Open ' + desktopAppName + ' here',
            command: 'open "%V"',
        },
        {
            path: 'Software\\Classes\\Directory\\shell\\' + desktopWindowsShellKey,
            value: 'Open ' + desktopAppName + ' here',
            command: 'open "%V"',
        },
        {
            path: 'Software\\Classes\\*\\shell\\' + desktopWindowsShellKey,
            value: 'Paste path into ' + desktopAppName,
            command: 'paste "%V"',
        },
    ]

    private constructor (
        private electron: ElectronService,
        private hostApp: HostAppService,
    ) {
        // No automatic registry/Automator migration or ownership updates on startup.
    }

    private get executable (): string {
        return this.electron.app.getPath('exe')
    }

    private owns (entry: { path: string, command: string }): boolean {
        if (!wnr.getRegistryKey(wnr.HK.CU, entry.path)) { return false }
        const value = wnr.getRegistryValue(wnr.HK.CU, entry.path + '\\command', '')
        return ownsDesktopShellCommand(value, this.executable, entry.command)
    }

    async isInstalled (): Promise<boolean> {
        return this.hostApp.platform === Platform.Windows && !!wnr && this.registryKeys.every(entry => this.owns(entry))
    }

    async install (): Promise<void> {
        if (this.hostApp.platform !== Platform.Windows || !wnr) {
            return
        }
        // Do not overwrite a handler pointing to a different installation or command.
        for (const entry of this.registryKeys) {
            if (wnr.getRegistryKey(wnr.HK.CU, entry.path) && !this.owns(entry)) {
                throw new Error('An independent shell integration key belongs to another installation.')
            }
        }
        const exe = this.executable
        for (const entry of this.registryKeys) {
            wnr.createRegistryKey(wnr.HK.CU, entry.path)
            wnr.createRegistryKey(wnr.HK.CU, entry.path + '\\command')
            wnr.setRegistryValue(wnr.HK.CU, entry.path, '', wnr.REG.SZ, entry.value)
            wnr.setRegistryValue(wnr.HK.CU, entry.path, 'Icon', wnr.REG.SZ, '"' + exe + '"')
            wnr.setRegistryValue(wnr.HK.CU, entry.path + '\\command', '', wnr.REG.SZ, '"' + exe + '" ' + entry.command)
        }
    }

    async remove (): Promise<void> {
        if (this.hostApp.platform === Platform.Windows && wnr) {
            for (const entry of this.registryKeys) {
                if (this.owns(entry)) {
                    wnr.deleteRegistryKey(wnr.HK.CU, entry.path)
                }
            }
        }
    }
}
