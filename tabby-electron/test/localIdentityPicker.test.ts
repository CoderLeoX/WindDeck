import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, rm, symlink } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { stripTypeScriptTypes } from 'node:module'
import { readLocalIdentityFile, validateLocalIdentityLimit } from '../src/services/localIdentityFile.ts'

const secret = Buffer.from('synthetic-private-key-only-for-test')
const deferred = () => {
    let resolve!: () => void
    const promise = new Promise<void>(r => { resolve = r })
    return { promise, resolve }
}

test('native sensitive reader returns an exact bounded regular file and rejects empty, oversized and directory inputs without path disclosure', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'winddeck-sensitive-'))
    try {
        const key = join(directory, 'synthetic-name')
        const empty = join(directory, 'empty')
        const subdir = join(directory, 'dir')
        await writeFile(key, secret)
        await writeFile(empty, '')
        await mkdir(subdir)
        const bytes = await readLocalIdentityFile(key, secret.length)
        assert.deepEqual(Buffer.from(bytes!), secret)
        bytes!.fill(0)
        assert.ok(bytes!.every(x => x === 0))
        for (const [file, max] of [[key, secret.length - 1], [empty, 1024], [subdir, 1024], [join(directory, 'missing'), 1024]] as const) {
            await assert.rejects(readLocalIdentityFile(file, max), error => {
                assert.equal((error as Error).message, 'Could not read the selected SSH identity')
                return true
            })
        }
        if (process.platform !== 'win32') {
            const link = join(directory, 'link')
            await symlink(key, link)
            await assert.rejects(readLocalIdentityFile(link, 1024), /Could not read the selected SSH identity/)
        }
        for (const limit of [0, 1.5, NaN, 1024 * 1024 + 1]) {
            await assert.rejects(readLocalIdentityFile(key, limit), /Invalid SSH identity size limit/)
        }
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
})

const source = readFileSync(new URL('../src/services/localIdentityFile.ts', import.meta.url), 'utf8')
const text = source.replace(/^import .*$/gm, '').replace(/\bexport (?=(?:async )?function)/g, '')
const code = stripTypeScriptTypes(text, { mode: 'transform' })
function fixture (mode: 'short'|'read-error'|'growth'|'close-error'|'stale-read'|'stale-close'|'stale-lstat'|'substitution') {
    let current = true, opens = 0, closes = 0
    const targets: Uint8Array[] = []
    const readGate = deferred(), closeGate = deferred(), lstatGate = deferred(), readStarted = deferred(), closeStarted = deferred()
    const stat = { isFile: () => true, dev: 1n, ino: 2n, size: BigInt(secret.length), mtimeNs: 3n, ctimeNs: 4n }
    const fs = {
        async lstat () {
            if (mode === 'stale-lstat') await lstatGate.promise
            return stat
        },
        async open () {
            opens++
            return {
                async stat () { return mode === 'substitution' ? { ...stat, ino: 5n } : stat },
                async read (target: Uint8Array, offset: number, length: number, position: number) {
                    targets.push(target)
                    if (position === secret.length) {
                        if (mode === 'growth') { target[0] = 99; return { bytesRead: 1 } }
                        return { bytesRead: 0 }
                    }
                    target.set(secret.subarray(position, position + length), offset)
                    if (mode === 'short') return { bytesRead: 0 }
                    if (mode === 'read-error') throw Error('synthetic-sensitive-path and bytes')
                    if (mode === 'stale-read') { readStarted.resolve(); await readGate.promise }
                    return { bytesRead: length }
                },
                async close () {
                    closes++
                    closeStarted.resolve()
                    if (mode === 'stale-close') await closeGate.promise
                    if (mode === 'close-error') throw Error('synthetic-sensitive-path')
                },
            }
        },
    }
    const reader = new Function('fs', 'constants', code + '\nreturn readLocalIdentityFile')(fs, { O_RDONLY: 0, O_NOFOLLOW: 1, O_NONBLOCK: 2 })
    return { reader, target: targets, run: () => reader('/synthetic-sensitive-path', 1024, () => current), cancel: () => { current = false },
        get opens () { return opens }, get closes () { return closes }, readStarted, closeStarted, readGate, closeGate, lstatGate }
}

test('short/failed sensitive read, growth or close error zeroes every captured target and releases admitted handle without native path in error', async () => {
    for (const mode of ['short', 'read-error', 'growth', 'close-error', 'substitution'] as const) {
        const f = fixture(mode)
        await assert.rejects(f.run(), error => {
            assert.match((error as Error).message, /^Could not (read|close) the selected SSH identity$/)
            assert.doesNotMatch((error as Error).message, /synthetic-sensitive/)
            return true
        })
        assert.equal(f.opens, 1)
        assert.equal(f.closes, 1)
        assert.ok(f.target.every(buffer => buffer.every(x => x === 0)))
    }
})

test('target stale during lstat does not open; stale during read or closing wipes bytes and returns no secret only after close settles', async () => {
    const lstat = fixture('stale-lstat')
    const waiting = lstat.run()
    lstat.cancel(); lstat.lstatGate.resolve()
    assert.equal(await waiting, null)
    assert.equal(lstat.opens, 0)
    for (const mode of ['stale-read', 'stale-close'] as const) {
        const f = fixture(mode)
        let finished = false
        const pending = f.run().then((value: unknown) => { finished = true; return value })
        await (mode === 'stale-read' ? f.readStarted.promise : f.closeStarted.promise)
        f.cancel()
        assert.equal(finished, false)
        if (mode === 'stale-read') f.readGate.resolve()
        else f.closeGate.resolve()
        assert.equal(await pending, null)
        assert.equal(f.opens, 1); assert.equal(f.closes, 1)
        assert.ok(f.target.every(buffer => buffer.every(x => x === 0)))
    }
})

test('actual Electron identity picker is native single-selection and stale/cancel/multi never starts reading or publishes a normal transfer', async () => {
    const service = readFileSync(new URL('../src/services/platform.service.ts', import.meta.url), 'utf8')
    const begin = service.indexOf('    async pickLocalIdentity (')
    const end = service.indexOf('    async startLocalFileUpload (', begin)
    assert.ok(begin >= 0 && end > begin)
    const method = stripTypeScriptTypes('class Picker {' + service.slice(begin, end) + '}', { mode: 'transform' })
    const opened: string[] = []
    const Picker = new Function('readLocalIdentityFile', 'validateLocalIdentityLimit', method + '\nreturn Picker')(
        async (file: string, _max: number, current: () => boolean) => {
            assert.ok(current()); opened.push(file); return Buffer.from(secret)
        }, validateLocalIdentityLimit,
    )
    const picker = new Picker()
    const flags: unknown[] = []
    let choice = { canceled: false, filePaths: ['/synthetic-one'] }
    picker.electron = { dialog: { async showOpenDialog (_window: unknown, options: unknown) { flags.push(options); return choice } } }
    picker.hostWindow = { getWindow: () => null }
    picker.translate = { instant: (s: string) => s }
    Object.defineProperty(picker, 'fileTransferStarted', { get () { throw Error('identity path must not publish file transfers') } })
    const bytes = await picker.pickLocalIdentity(1024)
    assert.deepEqual(Buffer.from(bytes), secret)
    bytes.fill(0)
    assert.deepEqual(opened, ['/synthetic-one'])
    assert.deepEqual((flags[0] as any).properties, ['openFile', 'showHiddenFiles'])
    choice = { canceled: true, filePaths: ['/synthetic-one'] }
    assert.equal(await picker.pickLocalIdentity(1024), null)
    choice = { canceled: false, filePaths: ['/synthetic-one', '/synthetic-two'] }
    assert.equal(await picker.pickLocalIdentity(1024), null)
    const gate = deferred()
    picker.electron.dialog.showOpenDialog = async () => { await gate.promise; return { canceled: false, filePaths: ['/synthetic-late'] } }
    let current = true
    const pending = picker.pickLocalIdentity(1024, () => current)
    current = false; gate.resolve()
    assert.equal(await pending, null)
    assert.deepEqual(opened, ['/synthetic-one'])
    assert.equal(await picker.pickLocalIdentity(1024, () => false), null)
})
