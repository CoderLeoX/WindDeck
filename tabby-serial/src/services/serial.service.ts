import { Injectable } from '@angular/core'
import WSABinding from 'serialport-binding-webserialapi'
import AbstractBinding from '@serialport/binding-abstract'
import { autoDetect } from '@serialport/bindings-cpp'
import { HostAppService, Platform } from 'tabby-core'
import { SerialPortInfo } from '../api'
import { guardWindowsBinding } from './windowsBinding'

@Injectable({ providedIn: 'root' })
export class SerialService {
    private constructor (
        private hostApp: HostAppService,
    ) { }

    detectBinding (): typeof AbstractBinding {
        if (this.hostApp.platform === Platform.Web) {
            return WSABinding
        }
        const binding = autoDetect()
        return this.hostApp.platform === Platform.Windows ? guardWindowsBinding(binding) : binding
    }

    async listPorts (throwOnError = false): Promise<SerialPortInfo[]> {
        try {
            return (await this.detectBinding().list()).map(x => ({
                name: x.path,
                description: `${x.manufacturer ?? ''} ${x.serialNumber ?? ''}`.trim() || undefined,
            }))
        } catch (err) {
            console.error('Failed to list serial ports', err)
            // The shared profile picker remains usable even if serial listing fails;
            // explicit serial selection distinguishes a native failure from no ports.
            if (throwOnError) {
                throw new Error('Could not enumerate serial ports: ' + (err instanceof Error ? err.message : String(err)))
            }
            return []
        }
    }
}
