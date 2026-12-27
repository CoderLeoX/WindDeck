import * as path from 'path'
import * as fs from 'fs'
import { desktopAppId, desktopPortableDataName } from '../../tabby-core/src/api/applicationIdentity'

/** ZIP portable mode is explicit via the independent marker, never old adjacent data/. */
export function independentDataPath (appData: string, executable: string, exists: (path: string) => boolean = fs.existsSync): string {
    const portable = path.join(path.dirname(executable), desktopPortableDataName)
    return exists(portable) ? portable : path.join(appData, desktopAppId)
}

export function ensureIndependentDataPath (directory: string): void {
    fs.mkdirSync(directory, { recursive: true })
    const stat = fs.lstatSync(directory)
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
        throw new Error('Independent application data must be a real directory.')
    }
}
