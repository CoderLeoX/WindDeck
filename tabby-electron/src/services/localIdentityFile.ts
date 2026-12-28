import * as fs from 'fs/promises'
import { constants } from 'fs'
import type { BigIntStats } from 'fs'

export function validateLocalIdentityLimit (limit: number): void {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1024 * 1024) {
        throw new Error('Invalid SSH identity size limit')
    }
}

function sameRegularFile (before: BigIntStats, after: BigIntStats): boolean {
    return after.isFile() && before.dev === after.dev && before.ino === after.ino &&
        before.size === after.size && before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs
}

/** Read only a file selected by the native one-time identity picker. No upload
 * stream or UI transfer registration; no pathname or native error escapes.
 * The caller must wipe a successful result. Immutable JavaScript strings or
 * a native parser's key internals cannot be reliably zeroed by this helper. */
export async function readLocalIdentityFile (filePath: string, limit: number, isCurrent: () => boolean = () => true): Promise<Uint8Array|null> {
    validateLocalIdentityLimit(limit)
    let file: fs.FileHandle|undefined
    let bytes: Buffer|undefined
    let accepted = false
    const extra = Buffer.alloc(1)
    try {
        if (!isCurrent()) return null
        const selected = await fs.lstat(filePath, { bigint: true })
        if (!isCurrent()) return null
        if (!selected.isFile() || selected.size < BigInt(1) || selected.size > BigInt(limit)) {
            throw new Error('Selected identity is not a bounded regular file')
        }
        // On POSIX, avoid a symlink/FIFO swap blocking or redirecting open.
        // Windows has no equivalent flags; verify the opened handle identity.
        const flags = constants.O_RDONLY | (process.platform === 'win32' ? 0 :
            (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
        file = await fs.open(filePath, flags)
        if (!isCurrent()) return null
        const opened = await file.stat({ bigint: true })
        if (!isCurrent()) return null
        if (!sameRegularFile(selected, opened)) throw new Error('Selected identity changed')

        bytes = Buffer.alloc(Number(opened.size))
        for (let offset = 0; offset < bytes.length;) {
            if (!isCurrent()) return null
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
            if (!isCurrent()) return null
            if (bytesRead <= 0 || bytesRead > bytes.length - offset) throw new Error('Selected identity changed')
            offset += bytesRead
        }
        // Read one bounded probe byte to reject concurrent growth, rather than
        // allocating again or silently accepting a prefix of a changed key.
        if (!isCurrent()) return null
        const probe = await file.read(extra, 0, 1, bytes.length)
        if (!isCurrent()) return null
        if (probe.bytesRead !== 0) throw new Error('Selected identity changed')
        const after = await file.stat({ bigint: true })
        if (!isCurrent()) return null
        if (!sameRegularFile(opened, after)) throw new Error('Selected identity changed')
        accepted = true
    } catch {
        if (!isCurrent()) return null
        throw new Error('Could not read the selected SSH identity')
    } finally {
        extra.fill(0)
        try {
            await file?.close()
        } catch {
            accepted = false
            bytes?.fill(0)
            throw new Error('Could not close the selected SSH identity')
        }
        // Close is asynchronous. A stale connection may be cancelled while
        // the handle is closing; never return its already-read secret.
        if (!accepted || !isCurrent()) {
            accepted = false
            bytes?.fill(0)
        }
    }
    return accepted ? bytes! : null
}
