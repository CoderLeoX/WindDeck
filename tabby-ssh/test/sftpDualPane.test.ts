import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { posix as path } from 'node:path'
import { test } from 'node:test'

const source = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')
const deferred = () => {
    let resolve
    const promise = new Promise(r => { resolve = r })
    return { promise, resolve }
}
function loadClass (text, className, bindings, end?: string) {
    let body = text.slice(text.indexOf('class ' + className))
    if (end) body = body.slice(0, body.indexOf(end))
    body = body.replace(/@(?:Input|Output)\(\)\s*/g, '')
    return new Function(...Object.keys(bindings), stripTypeScriptTypes(body, { mode: 'transform' }) + '\nreturn ' + className)(...Object.values(bindings))
}
const fakeStat = (kind, size = 0, ino = 1) => ({ isDirectory: () => kind === 'dir', isFile: () => kind === 'file', size, dev: 1, ino, mtime: new Date(0) })
let dirIdentity = 10, redirected = false
const fakeFS = {
    realpath: async p => p === '/pick' ? '/root' : p === '/root' && redirected ? '/elsewhere' : p,
    stat: async () => fakeStat('dir'),
    readdir: async () => [
        { name: 'z.txt', isFile: () => true, isDirectory: () => false },
        { name: 'dir', isFile: () => false, isDirectory: () => true },
        { name: 'symlink', isFile: () => false, isDirectory: () => false },
        { name: 'changed', isFile: () => true, isDirectory: () => false },
    ],
    lstat: async p => ['/root', '/elsewhere'].includes(p) ? fakeStat('dir', 0, dirIdentity) : p.endsWith('/dir') ? fakeStat('dir', 0, 11) : p.endsWith('/z.txt') ? fakeStat('file', 3, 12) : fakeStat('link'),
}
const core = source('../../tabby-electron/src/services/localFileBrowser.ts')
    .replace(/^import .*$/gm, '').replace(/\bexport (?=(?:async )?function)/g, '')
const browser = new Function('fs', 'path', stripTypeScriptTypes(core, { mode: 'transform' }) +
    '\nreturn { validateLocalFilename, readLocalDirectory, resolveLocalUpload, resolveLocalDownload, verifyLocalDownload, localFileIdentity }')(fakeFS, path)
test('desktop local listing filters nonregular/link entries, preserves actual resolved path and sorts directories first', async () => {
    const listing = await browser.readLocalDirectory('/pick')
    assert.equal(listing.path, '/root')
    assert.equal(listing.parent, '/')
    assert.equal(listing.identity, '1:10')
    assert.deepEqual(listing.entries.map(x => x.name), ['dir', 'z.txt'])
    await assert.rejects(browser.readLocalDirectory('relative'))
    assert.equal(await browser.resolveLocalUpload('/root/z.txt', '1:12', '1:10'), '/root/z.txt')
    for (const p of ['/root/symlink', '/root/dir', 'relative']) await assert.rejects(browser.resolveLocalUpload(p, '1:12', '1:10'))
})
test('untrusted remote names cannot escape local directory, access devices or alternate data streams', async () => {
    for (const name of ['..', '.', 'a\u202eb', '../x', 'a/b', 'a\\b', '/root', 'C:x', 'a:stream', 'NUL.txt', 'COM1', 'LPT9 .txt', 'CONIN$', 'trailing.', 'trailing ', 'a\0b', '']) {
        assert.throws(() => browser.validateLocalFilename(name), /valid local filename/)
        await assert.rejects(browser.resolveLocalDownload('/root', name, '1:10'))
    }
    assert.equal(await browser.resolveLocalDownload('/root', '正常 文件.bin', '1:10'), '/root/正常 文件.bin')
})
test('captured directory identity refuses redirection/replacement and verifies actual destination handle before writing', async () => {
    const expected = '1:10'
    try {
        dirIdentity = 99
        await assert.rejects(browser.readLocalDirectory('/root', expected), /directory changed/)
        await assert.rejects(browser.resolveLocalDownload('/root', 'new.bin', expected), /directory changed/)
        await assert.rejects(browser.resolveLocalUpload('/root/z.txt', '1:12', expected), /directory changed/)
        dirIdentity = 10
        redirected = true
        await assert.rejects(browser.readLocalDirectory('/root', expected), /directory changed/)
        await assert.rejects(browser.resolveLocalDownload('/root', 'new.bin', expected), /directory changed/)
        redirected = false
        await assert.rejects(browser.resolveLocalUpload('/root/z.txt', '1:13', expected), /file changed/)
        await assert.rejects(browser.verifyLocalDownload('/root/z.txt', expected, '1:13'), /destination changed/)
        await browser.verifyLocalDownload('/root/z.txt', expected, '1:12')
    } finally {
        dirIdentity = 10
        redirected = false
    }
})
test('production local download uses exclusive wx and original dialog path retains w, close is idempotent', async () => {
    const calls = []
    class FileDownload { setTotalSize () {} }
    const fs = { open: async (p, flags) => { calls.push([p, flags]); if (flags === 'wx' && p === '/exists') throw Object.assign(Error('exists'), { code: 'EEXIST' }); return { close: async () => { calls.push('close') } } } }
    const electron = { powerSaveBlocker: { start: () => 1, stop: () => { calls.push('stop') } } }
    const D = loadClass(source('../../tabby-electron/src/services/platform.service.ts'), 'ElectronFileDownload', { FileDownload, fs, path }, '\nclass ElectronDirectoryDownload')
    const noOverwrite = new D('/exists', 0, 1, electron, '1:10')
    await assert.rejects(noOverwrite.open(), /exists/)
    noOverwrite.close(); noOverwrite.close()
    const legacy = new D('/exists', 0, 1, electron)
    await legacy.open(); legacy.close(); legacy.close()
    assert.deepEqual(calls, [['/exists', 'wx'], 'stop', ['/exists', 'w'], 'stop', 'close'])
})
const SFTP = loadClass(source('../src/session/sftp.ts'), 'SFTPSession', {
    russh: { OPEN_WRITE: 2, OPEN_CREATE: 8 },
    OPEN_EXCLUSIVE: 0x20, posixPath: path,
    crypto: { randomBytes: () => Buffer.alloc(16) },
    publishUpload: async () => { throw Error('No-overwrite must never call publishUpload') },
})
function transferFixture () {
    const transfer = {
        cancelled: false, status: '', reads: 0, closes: 0,
        isCancelled () { return this.cancelled },
        cancel () { this.cancelled = true; this.closes++ },
        close () { this.closes++ },
        async finalizeTransfer () { this.close() },
        read: async () => transfer.reads++ ? new Uint8Array(0) : new Uint8Array([1]),
        setStatus (s) { this.status = s },
    }
    return transfer
}
test('exclusive remote upload atomically rejects existing destination and never renames or deletes it', async () => {
    const calls = []
    const session = Object.create(SFTP.prototype)
    session.uploads = new Map()
    session.logger = { info () {}, warn () {} }
    session.open = async (name, mode) => { calls.push([name, mode]); throw Error('File already exists') }
    session.unlink = async () => { calls.push('unlink') }
    const transfer = transferFixture()
    await assert.rejects(session.upload('/remote/same', transfer, false), /exists/)
    assert.deepEqual(calls, [['/remote/same', 2 | 8 | 0x20]])
    assert.equal(transfer.cancelled, true)
    assert.equal(transfer.closes, 1)
    assert.equal(transfer.reads, 0)
})
test('exclusive remote write preserves no-overwrite and reports possible partial rather than deleting another writer path', async () => {
    for (const fail of [false, true]) {
        const calls = []
        const session = Object.create(SFTP.prototype)
        session.uploads = new Map()
        session.logger = { info () {}, warn () {} }
        session.open = async (name, flags) => {
            calls.push([name, flags])
            return { write: async () => { calls.push('write'); if (fail) throw Error('wire failed') }, close: async () => { calls.push('close') } }
        }
        session.unlink = async () => { calls.push('unlink') }
        const t = transferFixture()
        if (fail) {
            await assert.rejects(session.upload('/remote/new', t, false), /wire failed/)
            assert.match(t.status, /possible incomplete file: \/remote\/new/)
        } else {
            await session.upload('/remote/new', t, false)
        }
        assert.deepEqual(calls, [['/remote/new', 2 | 8 | 0x20], 'write', 'close'])
        assert.equal(t.closes, 1)
    }
})
class EventEmitter { emit () {} next () {} }
class DirectoryUpload {}
const Panel = loadClass(source('../src/components/sftpPanel.component.ts'), 'SFTPPanelComponent', {
    EventEmitter, DirectoryUpload, path,
})
async function panelFixture (desktop = true) {
    const confirmed = deferred(), selected = deferred(), calls = []
    const transfer = transferFixture()
    const local = { name: 'image.bin', fullPath: '/local/image.bin', identity: 'file-id', isDirectory: false, size: 1 }
    const remote = { name: 'log.txt', fullPath: '/remote/log.txt', isDirectory: false, isSymlink: false, size: 1, mode: 0 }
    const sftp = {
        readdir: async p => p === '/remote' ? [remote] : [],
        upload: async (...args) => { calls.push(['upload', ...args]) },
        download: async (...args) => { calls.push(['download', ...args]) },
    }
    const platform = {
        supportsLocalFileBrowser: desktop,
        listLocalFiles: async p => ({ path: p, identity: 'dir-id', parent: '/', entries: [local] }),
        showMessageBox: async () => confirmed.promise,
        startLocalFileUpload: async (...args) => { calls.push(['local-upload', ...args]); return selected.promise },
        startLocalFileDownload: async (...args) => { calls.push(['local-download', ...args]); return selected.promise },
    }
    const panel = new Panel({}, { error () {}, notice () {} }, platform, {})
    panel.session = { open: true, profile: { options: { host: 'fixture' } }, openSFTP: async () => sftp }
    panel.path = '/remote'
    await panel.ngOnInit()
    panel.toggleLocalPane()
    await panel.navigateLocal('/local')
    if (desktop) {
        await panel.selectLocal(local)
        await panel.selectRemote(remote)
    }
    return { panel, confirmed, selected, calls, transfer }
}
test('actual pane upload snapshots local file, remote directory and alternate name at explicit confirmation', async () => {
    const f = await panelFixture()
    f.panel.uploadName = 'new.bin'
    const uploading = f.panel.uploadSelectedLocal()
    await f.panel.navigate('/wrong')
    await f.panel.navigateLocal('/wrong-local')
    f.panel.uploadName = 'wrong-name'
    f.confirmed.resolve({ response: 1 })
    f.selected.resolve(f.transfer)
    await uploading
    assert.deepEqual(f.calls, [['local-upload', '/local/image.bin', 'file-id', 'dir-id'], ['upload', '/remote/new.bin', f.transfer, false]])
})
test('actual pane download snapshots original remote file, local directory, alternate name', async () => {
    const f = await panelFixture()
    f.panel.downloadName = 'new.txt'
    const downloading = f.panel.downloadSelectedRemote()
    await f.panel.navigate('/wrong')
    await f.panel.navigateLocal('/wrong-local')
    f.panel.downloadName = 'wrong-name'
    f.confirmed.resolve({ response: 1 })
    f.selected.resolve(f.transfer)
    await downloading
    assert.deepEqual(f.calls, [['local-download', '/local', 'new.txt', 0, 1, 'dir-id'], ['download', '/remote/log.txt', f.transfer]])
})
test('cancel, Web and stale session cannot start the direct transfer', async () => {
    for (const mode of ['cancel', 'stale', 'web']) {
        const f = await panelFixture(mode !== 'web')
        const transferring = f.panel.uploadSelectedLocal()
        if (mode === 'stale') f.panel.session.open = false
        f.confirmed.resolve({ response: mode === 'cancel' ? 0 : 1 })
        f.selected.resolve(f.transfer)
        await transferring
        if (mode === 'web') assert.equal(f.panel.canShowLocalPane, false)
        assert.deepEqual(f.calls, [])
    }
})
test('session invalidated while local handle opens cancels it without remote upload', async () => {
    const f = await panelFixture()
    const transferring = f.panel.uploadSelectedLocal()
    f.confirmed.resolve({ response: 1 })
    while (!f.calls.length) await Promise.resolve()
    f.panel.close()
    f.selected.resolve(f.transfer)
    await transferring
    assert.deepEqual(f.calls, [['local-upload', '/local/image.bin', 'file-id', 'dir-id']])
    assert.equal(f.transfer.cancelled, true)
    assert.equal(f.transfer.closes, 1)
})

test('stale destination creation is cancelled without downloading from an old SSH session', async () => {
    const f = await panelFixture()
    const transferring = f.panel.downloadSelectedRemote()
    f.confirmed.resolve({ response: 1 })
    while (!f.calls.length) await Promise.resolve()
    f.panel.session.open = false
    f.selected.resolve(f.transfer)
    await transferring
    assert.deepEqual(f.calls, [['local-download', '/local', 'log.txt', 0, 1, 'dir-id']])
    assert.equal(f.transfer.cancelled, true)
    assert.equal(f.transfer.closes, 1)
})


// Evaluate the actual parent methods, not a substitute that duplicates their
// implementation. The case intentionally does not destroy the Angular view.
const sshTabSource = source('../src/components/sshTab.component.ts')
function parentMethod (signature: string) {
    const start = sshTabSource.indexOf(signature)
    assert.ok(start !== -1, signature)
    return sshTabSource.slice(start, sshTabSource.indexOf('\n    }', start) + 6)
}
const Parent = new Function(stripTypeScriptTypes('class Parent {' +
    parentMethod('    private hideSFTPPanel ()') +
    parentMethod('    private invalidateConnection ()') +
    parentMethod('    onClick ()') +
    '}', { mode: 'transform' }) + '\nreturn Parent')()
function shellOwner (panel) {
    const parent = new Parent()
    parent.sftpPanel = panel
    parent.sftpPanelVisible = true
    parent.connectionGeneration = 0
    parent.session = { open: true }
    parent.stopSpinner = () => {}
    return parent
}

test('parent close/reconnect rejects delayed dual-pane confirmations on a still-live shared transport before view destruction', async () => {
    for (const action of ['uploadSelectedLocal', 'downloadSelectedRemote']) {
        const f = await panelFixture()
        const owner = shellOwner(f.panel)
        let closedEvents = 0
        f.panel.closed.emit = () => { closedEvents++ }
        const transferring = f.panel[action]()
        owner.invalidateConnection()
        assert.equal(owner.connectionGeneration, 1)
        assert.equal(owner.sftpPanelVisible, false)
        assert.equal(f.panel.session.open, true) // another multiplexed shell
        assert.equal(f.panel.canShowLocalPane, false)
        f.confirmed.resolve({ response: 1 })
        f.selected.resolve(f.transfer)
        await transferring
        assert.deepEqual(f.calls, [])
        assert.equal(closedEvents, 0)
    }
})

test('parent hide while local handle opens cancels it exactly once, without remote I/O or recursive closed events', async () => {
    const f = await panelFixture()
    const owner = shellOwner(f.panel)
    let closedEvents = 0
    f.panel.closed.emit = () => { closedEvents++ }
    const transferring = f.panel.uploadSelectedLocal()
    f.confirmed.resolve({ response: 1 })
    while (!f.calls.length) await Promise.resolve()
    owner.onClick()
    f.selected.resolve(f.transfer)
    await transferring
    assert.deepEqual(f.calls, [['local-upload', '/local/image.bin', 'file-id', 'dir-id']])
    assert.equal(f.transfer.cancelled, true)
    assert.equal(f.transfer.closes, 1)
    assert.equal(closedEvents, 0)
    f.panel.ngOnDestroy()
    assert.equal(closedEvents, 0)
})

test('explicit close and session replacement emit one close event and invalidate both generations', async () => {
    for (const replaceSession of [false, true]) {
        const f = await panelFixture()
        const owner = shellOwner(f.panel)
        let closedEvents = 0
        f.panel.closed.emit = () => { closedEvents++; owner.hideSFTPPanel() }
        if (replaceSession) {
            f.panel.session = { ...f.panel.session }
            f.panel.ngOnChanges()
        } else {
            f.panel.close()
        }
        f.panel.close()
        f.panel.ngOnDestroy()
        assert.equal(closedEvents, 1)
        assert.equal(owner.sftpPanelVisible, false)
    }
})

test('local refresh uses the listed directory identity and clears stale selection', async () => {
    const f = await panelFixture()
    const calls = []
    f.panel.platform.listLocalFiles = async (p, identity) => {
        calls.push([p, identity])
        return { path: p, identity, parent: '/', entries: [] }
    }
    await f.panel.refreshLocal()
    assert.deepEqual(calls, [['/local', 'dir-id']])
    assert.equal(f.panel.localSelected, null)
    assert.equal(f.panel.canUploadLocal, false)
})
