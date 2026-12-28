import * as path from 'path'
import * as fs from 'fs/promises'
import type { LocalDirectoryListing, LocalFileEntry } from 'tabby-core'

/** Local selections are explicit absolute desktop paths. Remote names never
 * become paths, device names, alternate data streams or relative traversal. */
export function validateLocalFilename (name: string): void {
    if (!name || name === '.' || name === '..' || /[<>:"/\\|?*\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(name) ||
        /[. ]$/.test(name) || /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[1-9¹²³]|LPT[1-9¹²³])$/i.test(name.split('.')[0].trimEnd())) {
        throw new Error('Choose a valid local filename')
    }
}

export function localFileIdentity (stat: { dev: number|bigint, ino: number|bigint }): string {
    return `${stat.dev}:${stat.ino}`
}

async function resolveDirectory (directory: string): Promise<string> {
    if (!path.isAbsolute(directory)) throw new Error('Choose an absolute local directory')
    const resolved = await fs.realpath(directory)
    if (!(await fs.lstat(resolved)).isDirectory()) throw new Error('Choose a local directory')
    return resolved
}

async function unchangedDirectory (directory: string, expectedIdentity: string): Promise<string> {
    const resolved = await resolveDirectory(directory)
    // A user may explicitly browse through a link, but the selected canonical
    // directory must not be redirected or replaced between list and transfer.
    if (path.relative(directory, resolved) !== '' ||
        localFileIdentity(await fs.lstat(resolved, { bigint: true })) !== expectedIdentity) {
        throw new Error('Local directory changed. Browse again.')
    }
    return resolved
}

export async function readLocalDirectory (directory: string, expectedIdentity?: string): Promise<LocalDirectoryListing> {
    const resolved = expectedIdentity === undefined ? await resolveDirectory(directory) : await unchangedDirectory(directory, expectedIdentity)
    const identity = localFileIdentity(await fs.lstat(resolved, { bigint: true }))
    const entries: LocalFileEntry[] = []
    for (const item of await fs.readdir(resolved, { withFileTypes: true })) {
        // Do not follow links or special files; only explicit regular files
        // and real directories are available to the one-file workbench.
        if (!item.isFile() && !item.isDirectory()) continue
        const fullPath = path.join(resolved, item.name)
        const stat = await fs.lstat(fullPath, { bigint: true }).catch(() => null)
        if (!stat || (!stat.isFile() && !stat.isDirectory())) continue
        entries.push({ name: item.name, fullPath, identity: localFileIdentity(stat), isDirectory: stat.isDirectory(), size: Number(stat.size), modified: stat.mtime })
    }
    entries.sort((a, b) => Number(b.isDirectory) - Number(a.isDirectory) || a.name.localeCompare(b.name))
    await unchangedDirectory(resolved, identity)
    const parent = path.dirname(resolved)
    return { path: resolved, identity, parent: parent === resolved ? null : parent, entries }
}

export async function resolveLocalUpload (filePath: string, fileIdentity: string, directoryIdentity: string): Promise<string> {
    if (!path.isAbsolute(filePath)) throw new Error('Select a regular local file')
    await unchangedDirectory(path.dirname(filePath), directoryIdentity)
    const stat = await fs.lstat(filePath, { bigint: true })
    if (!stat.isFile() || localFileIdentity(stat) !== fileIdentity) throw new Error('Local file changed. Select it again.')
    return filePath
}

export async function resolveLocalDownload (directory: string, name: string, directoryIdentity: string): Promise<string> {
    validateLocalFilename(name)
    return path.join(await unchangedDirectory(directory, directoryIdentity), name)
}

/** Verify the exclusive handle before any payload is written. Never remove a
 * file on mismatch: another process might have replaced that pathname. */
export async function verifyLocalDownload (filePath: string, directoryIdentity: string, fileIdentity: string): Promise<void> {
    await unchangedDirectory(path.dirname(filePath), directoryIdentity)
    const stat = await fs.lstat(filePath, { bigint: true })
    if (!stat.isFile() || localFileIdentity(stat) !== fileIdentity) throw new Error('Local destination changed. Check the possible empty file.')
}
