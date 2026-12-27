import { normalizeWindowsPort } from './windowsBinding'

/** Hardware recovery is an explicit compatibility workaround, not a driver fix.
 * Caller supplies the Windows SerialService binding (which enforces port leases).
 * No login scripts, data writes or persistent changes to the profile are performed. */
export async function recoverCH340 (
    binding: {
        list (): Promise<{ path: string, vendorId?: string, productId?: string }[]>
        open (options: any): Promise<{ close (): Promise<void> }>
    },
    options: { path: string, baudRate: number },
    isCurrent: () => boolean,
): Promise<boolean> {
    if (!isCurrent()) {
        return false
    }
    const devices = await binding.list()
    if (!isCurrent()) {
        return false
    }
    const device = devices.find(x => normalizeWindowsPort(x.path) === normalizeWindowsPort(options.path))
    if (!device || device.vendorId?.toLowerCase() !== '1a86' || device.productId?.toLowerCase() !== '7523') {
        throw new Error('The selected port is not a verified CH340 (1a86:7523).')
    }
    const port = await binding.open({
        ...options,
        baudRate: options.baudRate === 9600 ? 115200 : 9600,
    })
    // Always close even when cancellation occurs while native open is pending.
    // A failed native close must propagate; the binding guard quarantines the port.
    await port.close()
    return isCurrent()
}
