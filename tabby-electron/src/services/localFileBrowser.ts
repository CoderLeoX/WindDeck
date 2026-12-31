import * as path from 'path'
import * as fs from 'fs/promises'
import type { LocalDirectoryListing, LocalFileEntry, LocalAtomicDestination } from 'tabby-core'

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


async function requireNewPath (file: string): Promise<void> {
    try {
        await fs.lstat(file)
    } catch (error) {
        if (error.code === 'ENOENT') return
        throw error
    }
    throw new Error('Destination already exists. Choose a new filename.')
}

/** The user has explicitly chosen this path through a native dialog. Resolve
 * the parent and bind its identity before starting the serial transfer. */
export async function prepareLocalAtomicDestination (file: string): Promise<LocalAtomicDestination> {
    if (!path.isAbsolute(file)) throw new Error('Choose an absolute local destination')
    const name = path.basename(file)
    validateLocalFilename(name)
    const directory = await resolveDirectory(path.dirname(file))
    const identity = localFileIdentity(await fs.lstat(directory, { bigint: true }))
    const target = await resolveLocalDownload(directory, name, identity)
    await requireNewPath(target)
    return { directory, name, identity, path: target }
}

/** Stage the entire verified binary in the selected directory, then use a
 * hard link for atomic create-only commit (rename may replace on Windows).
 * No fallback to an overwrite or partial final file on unsupported FS. */
export async function saveLocalAtomicFile (destination: LocalAtomicDestination, bytes: Uint8Array, isCurrent: () => boolean): Promise<void> {
    if (bytes.length > 64 * 1024 * 1024) throw new Error('Local receive exceeds 64 MiB')
    const guard = () => { if (!isCurrent()) throw new Error('Local receive cancelled before save') }
    guard()
    const target = await resolveLocalDownload(destination.directory, destination.name, destination.identity)
    if (target !== destination.path) throw new Error('Local destination changed')
    await requireNewPath(target)
    guard()
    const stagingDir = await fs.mkdtemp(path.join(destination.directory, '.winddeck-receive-'))
    const stagingIdentity = localFileIdentity(await fs.lstat(stagingDir, { bigint: true }))
    const stagedFile = path.join(stagingDir, 'payload')
    let file: fs.FileHandle | undefined
    let stagedIdentity: string | undefined
    try {
        await unchangedDirectory(destination.directory, destination.identity)
        await unchangedDirectory(stagingDir, stagingIdentity)
        guard()
        file = await fs.open(stagedFile, 'wx', 0o600)
        stagedIdentity = localFileIdentity(await file.stat({ bigint: true }))
        await verifyLocalDownload(stagedFile, stagingIdentity, stagedIdentity)
        guard()
        await file.writeFile(bytes)
        await file.sync()
        if (Number((await file.stat()).size) !== bytes.length) throw new Error('Local receive write incomplete')
        await file.close()
        file = undefined
        await unchangedDirectory(destination.directory, destination.identity)
        await verifyLocalDownload(stagedFile, stagingIdentity, stagedIdentity)
        guard()
        // Commit point: link cannot replace any existing target, including
        // one created while staging. Do not remove the final path afterward.
        await fs.link(stagedFile, target)
        await verifyLocalDownload(target, destination.identity, stagedIdentity)
    } finally {
        await file?.close().catch(() => undefined)
        // Remove only the staging directory/path we created and verified.
        // Never remove a substituted path or an existing final file.
        try {
            await unchangedDirectory(destination.directory, destination.identity)
            await unchangedDirectory(stagingDir, stagingIdentity)
            if (stagedIdentity) {
                await verifyLocalDownload(stagedFile, stagingIdentity, stagedIdentity)
                await fs.unlink(stagedFile)
            }
            await fs.rmdir(stagingDir)
        } catch { /* If a local path changed, leave it alone rather than delete unrelated data. */ }
    }
}
