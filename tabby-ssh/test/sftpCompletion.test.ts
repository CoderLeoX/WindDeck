import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { posix as path } from 'node:path'
import { test } from 'node:test'

const source = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const deferred = () => {
    let resolve, reject
    const promise = new Promise((a, b) => { resolve = a; reject = b })
    return { promise, resolve, reject }
}
function load (text, name, bindings, end?: string) {
    let body = text.slice(text.indexOf('class ' + name))
    if (end) body = body.slice(0, body.indexOf(end))
    if (name === 'FileTransfer') body = 'abstract ' + body
    return new Function(...Object.keys(bindings), stripTypeScriptTypes(body, { mode: 'transform' }) + '\nreturn ' + name)(...Object.values(bindings))
}
const FileTransfer = load(source('../../tabby-core/src/api/platform.ts'), 'FileTransfer', {}, '\nexport abstract class FileDownload')
const SFTP = load(source('../src/session/sftp.ts'), 'SFTPSession', {
    russh: { OPEN_READ: 1, OPEN_WRITE: 2, OPEN_CREATE: 8 },
    OPEN_EXCLUSIVE: 0x20, posixPath: path,
    crypto: { randomBytes: () => Buffer.alloc(16) },
})
class Transfer extends FileTransfer {
    constructor (private size: number, private chunks: Uint8Array[] = []) { super() }
    close () {}
    getName () { return 'fixture.bin' }
    getSize () { return this.size }
    async read () {
        const chunk = this.chunks.shift() ?? new Uint8Array(0)
        this.increaseProgress(chunk.length)
        if (this.getCompletedBytes() >= this.getSize()) this.setCompleted(true)
        return chunk
    }
    async write (chunk) {
        this.increaseProgress(chunk.length)
        if (this.getCompletedBytes() >= this.getSize()) this.setCompleted(true)
    }
}
function session (open) {
    const s = Object.create(SFTP.prototype)
    s.uploads = new Map()
    s.logger = { info () {}, warn () {} }
    s.open = open
    return s
}

test('legacy byte-count completion remains unchanged; explicit zero byte file waits for close', async () => {
    const legacy = new Transfer(0)
    assert.equal(legacy.isComplete(), true)
    const direct = new Transfer(0)
    direct.requireFinalization()
    assert.equal(direct.isComplete(), false)
    const gate = deferred()
    direct.close = () => gate.promise
    const finishing = direct.finalizeTransfer()
    assert.equal(direct.isComplete(), false)
    gate.resolve()
    await finishing
    assert.equal(direct.isComplete(), true)
})

test('last upload chunk is not success until remote write and close; cancel still works', async () => {
    for (const cancelled of [false, true]) {
        const gate = deferred(), started = deferred()
        const t = new Transfer(3, [new Uint8Array([1, 2, 3])])
        t.requireFinalization()
        const s = session(async () => ({
            async write () { started.resolve(); await gate.promise },
            async close () {},
        }))
        const pending = s.upload('/dest.bin', t, false)
        await started.promise
        assert.equal(t.getCompletedBytes(), 3)
        assert.equal(t.isComplete(), false)
        if (cancelled) t.cancel()
        gate.resolve()
        if (cancelled) {
            await assert.rejects(pending, /cancelled/)
            assert.equal(t.isComplete(), false)
            assert.match(t.getStatus(), /possible incomplete file: \/dest.bin/)
        } else {
            await pending
            assert.equal(t.isComplete(), true)
        }
    }
})

test('download success waits for remote and local close and rejects early EOF or local close failure', async () => {
    for (const failure of ['none', 'short', 'local-close']) {
        const gate = deferred(), started = deferred()
        const t = new Transfer(failure === 'short' ? 4 : 3)
        t.requireFinalization()
        const close = deferred()
        t.close = () => close.promise
        let reads = 0
        const s = session(async () => ({
            async read () { return reads++ ? new Uint8Array(0) : new Uint8Array([1, 2, 3]) },
            async close () { started.resolve(); await gate.promise },
        }))
        const pending = s.download('/source.bin', t)
        await started.promise
        assert.equal(t.isComplete(), false)
        gate.resolve()
        await Promise.resolve()
        assert.equal(t.isComplete(), false)
        if (failure === 'local-close') {
            // Match Electron's observed-close behavior even on cancellation.
            void close.promise.catch(() => null)
            close.reject(Error('local close failed'))
        } else close.resolve()
        if (failure === 'none') {
            await pending
            assert.equal(t.isComplete(), true)
        } else {
            await assert.rejects(pending, /File size changed|local close failed/)
            assert.equal(t.isComplete(), false)
            assert.equal(t.isCancelled(), true)
        }
    }
})


test('transfer menu shows 99% at finalizing, zero bytes pending as 0%, and completed as 100%', async () => {
    const text = source('../../tabby-core/src/components/transfersMenu.component.ts')
    const begin = text.indexOf('    getProgress (')
    const end = text.indexOf('\n    }', begin)
    const method = new Function('return function (transfer) {' + text.slice(text.indexOf('{', begin) + 1, end) + '}')()
    const pending = new Transfer(1, [new Uint8Array([1])])
    pending.requireFinalization()
    assert.equal(method(pending), 0)
    await pending.read()
    assert.equal(method(pending), 99)
    await pending.finalizeTransfer()
    assert.equal(method(pending), 100)
    const empty = new Transfer(0)
    empty.requireFinalization()
    assert.equal(method(empty), 0)
    await empty.finalizeTransfer()
    assert.equal(method(empty), 100)
})
