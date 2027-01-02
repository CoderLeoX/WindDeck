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
class EventEmitter {
    values = []
    emit (value) { this.values.push(value) }
    next (value) { this.emit(value) }
}
class DirectoryUpload {
    constructor (children, name = '') { this.children = children; this.name = name }
    getChildrens () { return this.children }
    getName () { return this.name }
}
const fromSource = (text, className, bindings) => {
    const body = text.slice(text.indexOf('export class ' + className))
        .replace('export class', 'class')
        .replace(/@(?:Input|Output)\(\)\s*/g, '')
    return new Function(...Object.keys(bindings),
        stripTypeScriptTypes(body, { mode: 'transform' }) + '\nreturn ' + className)(...Object.values(bindings))
}
const Panel = fromSource(source('../src/components/sftpPanel.component.ts'), 'SFTPPanelComponent', {
    EventEmitter, DirectoryUpload, path,
})
const SFTP = fromSource(source('../src/session/sftp.ts'), 'SFTPSession', {
    russh: { OPEN_READ: 1 },
})
function file (name) {
    return { name, cancelled: 0, getName () { return name }, isCancelled () { return this.cancelled > 0 }, cancel () { this.cancelled++ } }
}
async function panelFixture (platform = {}, sftpOverrides = {}) {
    const writes = [], mkdirs = []
    const sftp = {
        readdir: async () => [],
        mkdir: async p => { mkdirs.push(p) },
        upload: async p => { writes.push(p) },
        ...sftpOverrides,
    }
    const panel = new Panel({}, { error () {}, notice () {} }, platform, {})
    panel.session = { openSFTP: async () => sftp }
    panel.path = '/original'
    await panel.ngOnInit()
    return { panel, writes, mkdirs, sftp }
}

test('actual folder upload stays at original target while navigating during first file, including nested files', async () => {
    const blocked = deferred(), started = deferred(), writes = []
    const { panel } = await panelFixture({}, {
        upload: async p => {
            writes.push(p)
            if (writes.length === 1) { started.resolve(); await blocked.promise }
        },
    })
    const batch = new DirectoryUpload([file('a.bin'), new DirectoryUpload([file('b.bin')], 'nested')])
    const uploading = panel.uploadOneFolder(batch)
    await started.promise
    await panel.navigate('/new')
    blocked.resolve()
    await uploading
    assert.deepEqual(writes, ['/original/a.bin', '/original/nested/b.bin'])
    assert.equal(panel.path, '/new')
})

test('file dialog captures directory before awaiting selection and never redirects on navigation', async () => {
    const selected = deferred()
    const { panel, writes } = await panelFixture({ startUpload: () => selected.promise })
    const uploading = panel.upload()
    await panel.navigate('/new')
    selected.resolve([file('firmware.bin'), file('readme.txt')])
    await uploading
    assert.deepEqual(writes, ['/original/firmware.bin', '/original/readme.txt'])
    assert.equal(panel.path, '/new')
})

test('directory dialog captures original directory even when navigation changes', async () => {
    const selected = deferred()
    const { panel, writes } = await panelFixture({ startUploadDirectory: () => selected.promise })
    const uploading = panel.uploadFolder()
    await panel.navigate('/new')
    selected.resolve(new DirectoryUpload([file('a.bin')]))
    await uploading
    assert.deepEqual(writes, ['/original/a.bin'])
})

test('stale file and directory selections after session change or panel destroy are cancelled before remote I/O', async () => {
    for (const kind of ['file', 'folder']) {
        const selected = deferred()
        const f = file('a.bin'), g = file('b.bin')
        const { panel, writes } = await panelFixture({
            startUpload: () => selected.promise, startUploadDirectory: () => selected.promise,
        })
        const uploading = kind === 'file' ? panel.upload() : panel.uploadFolder()
        if (kind === 'file') {
            const original = panel.session
            panel.session = { openSFTP: async () => ({}) }
            panel.ngOnChanges()
            panel.session = original // Switching away/back never revives a stale picker.
            assert.equal(panel.closed.values.length, 1)
            selected.resolve([f, g])
        } else {
            panel.close() // Explicit close is stale before Angular invokes ngOnDestroy.
            selected.resolve(new DirectoryUpload([f, new DirectoryUpload([g], 'nested')]))
        }
        await uploading
        assert.deepEqual(writes, [])
        assert.equal(f.cancelled, 1)
        assert.equal(g.cancelled, 1)
    }
})

test('failed first batch member closes never-attempted opened local files', async () => {
    const f = file('a.bin'), g = file('b.bin')
    const { panel } = await panelFixture({}, { upload: async () => { throw Error('upload failed') } })
    await assert.rejects(panel.uploadOneFolder(new DirectoryUpload([f, new DirectoryUpload([g], 'nested')])), /upload failed/)
    assert.equal(g.cancelled, 1)
    // SFTPSession is responsible for cleanup of the attempted transfer.
    assert.equal(f.cancelled, 0)
})

test('late SFTP open after component destruction cannot navigate the old session', async () => {
    const opened = deferred()
    let reads = 0
    const panel = new Panel({}, { error () {} }, {}, {})
    panel.session = { openSFTP: () => opened.promise }
    const init = panel.ngOnInit()
    panel.ngOnDestroy()
    opened.resolve({ readdir: async () => { reads++; return [] } })
    await init
    assert.equal(reads, 0)
})

test('a stale save dialog never downloads from the previous connection', async () => {
    const selected = deferred(), transfer = file('download.bin')
    let reads = 0
    const { panel } = await panelFixture({ startDownload: () => selected.promise }, { download: async () => { reads++ } })
    const downloading = panel.download('/original/download.bin', 0, 1)
    panel.ngOnDestroy()
    selected.resolve(transfer)
    await downloading
    assert.equal(transfer.cancelled, 1)
    assert.equal(reads, 0)
})

function downloadFixture (handleOverrides = {}) {
    const calls = [], transfer = {
        cancelled: false,
        isCancelled () { return this.cancelled },
        async write () { calls.push('local-write') },
        close () { calls.push('local-close') },
        async finalizeTransfer () { this.close() },
        cancel () { this.cancelled = true; calls.push('local-cancel') },
        setStatus (s) { calls.push('status:' + s) },
    }
    let reads = 0
    const session = Object.create(SFTP.prototype)
    session.logger = { info () {}, warn () { calls.push('warn') } }
    session.open = async () => {
        calls.push('remote-open')
        return {
            async read () { calls.push('remote-read'); return reads++ ? new Uint8Array(0) : new Uint8Array([1]) },
            async close () { calls.push('remote-close') },
            ...handleOverrides,
        }
    }
    return { session, transfer, calls }
}

test('download success awaits remote handle close before local completion', async () => {
    const gate = deferred(), closing = deferred()
    const f = downloadFixture({ async close () { f.calls.push('remote-close'); closing.resolve(); await gate.promise } })
    const downloading = f.session.download('/file', f.transfer)
    await closing.promise
    assert.ok(!f.calls.includes('local-close'))
    gate.resolve()
    await downloading
    assert.deepEqual(f.calls, ['remote-open', 'remote-read', 'local-write', 'remote-read', 'remote-close', 'local-close'])
})

test('download read and write failures close remote handle and cancel local exactly once', async () => {
    for (const kind of ['read', 'write']) {
        const f = downloadFixture(kind === 'read' ? { async read () { throw Error('read failed') } } : {})
        if (kind === 'write') f.transfer.write = async () => { throw Error('write failed') }
        await assert.rejects(f.session.download('/file', f.transfer), new RegExp(kind + ' failed'))
        assert.equal(f.calls.filter(x => x === 'remote-close').length, 1)
        assert.equal(f.calls.filter(x => x === 'local-cancel').length, 1)
        assert.ok(!f.calls.includes('local-close'))
    }
})

test('cancel during pending remote read closes remote handle, writes nothing and does not cancel twice', async () => {
    const gate = deferred(), started = deferred()
    const f = downloadFixture({ async read () { started.resolve(); return gate.promise } })
    const downloading = f.session.download('/file', f.transfer)
    await started.promise
    f.transfer.cancel()
    gate.resolve(new Uint8Array([1]))
    await assert.rejects(downloading, /Download cancelled/)
    assert.equal(f.calls.filter(x => x === 'remote-close').length, 1)
    assert.equal(f.calls.filter(x => x === 'local-cancel').length, 1)
    assert.ok(!f.calls.includes('local-write'))
})

test('pre-cancelled download never opens a remote handle', async () => {
    const f = downloadFixture()
    f.transfer.cancel()
    await assert.rejects(f.session.download('/file', f.transfer), /Download cancelled/)
    assert.ok(!f.calls.includes('remote-open'))
    assert.equal(f.calls.filter(x => x === 'local-cancel').length, 1)
})

test('actual SSH SFTP opener guards both deferred CWD lookup and delayed panel show across reconnect', async () => {
    const text = source('../src/components/sshTab.component.ts')
    const start = text.indexOf('    async openSFTP ()')
    const end = text.indexOf('\n    }', start)
    const body = text.slice(text.indexOf('{', start) + 1, end)
    const timers = []
    const open = new Function('setTimeout', 'return async function () {' + body + '}')(fn => timers.push(fn))
    const cwd = deferred()
    const tab = {
        connectionGeneration: 1, sftpPath: '/fallback', sftpPanelVisible: false,
        session: { open: true, getWorkingDirectory: () => cwd.promise },
        connectionIsCurrent (g) { return g === this.connectionGeneration },
    }
    const opening = open.call(tab)
    tab.connectionGeneration++
    cwd.resolve('/obsolete')
    await opening
    assert.equal(tab.sftpPath, '/fallback')
    assert.equal(timers.length, 0)
    tab.session = { open: true, getWorkingDirectory: async () => '/current' }
    await open.call(tab)
    assert.equal(tab.sftpPath, '/current')
    tab.connectionGeneration++
    timers.shift()()
    assert.equal(tab.sftpPanelVisible, false)
    await open.call(tab)
    timers.shift()()
    assert.equal(tab.sftpPanelVisible, true)
})

test('remote history only records successful current locations and does not discard forward on refresh', async () => {
    const { panel } = await panelFixture({}, {
        readdir: async p => {
            if (p === '/unreadable') throw Error('permission denied')
            return [{ name: 'Log.txt', isDirectory: false }]
        },
    })
    assert.equal(panel.canGoBack, false)
    await panel.navigate('/second')
    await panel.navigate('/third')
    await panel.goBack()
    assert.equal(panel.path, '/second')
    assert.equal(panel.canGoForward, true)
    panel.showFilter = true
    panel.filterText = 'log'
    await panel.refreshRemote()
    assert.equal(panel.filterText, 'log')
    assert.equal(panel.canGoForward, true)
    await panel.navigate('/unreadable')
    assert.equal(panel.path, '/second')
    assert.equal(panel.canGoForward, true)
    await panel.goForward()
    assert.equal(panel.path, '/third')
    await panel.goBack()
    await panel.navigate('/different')
    assert.equal(panel.canGoForward, false)
    await panel.goBack()
    assert.equal(panel.path, '/second')
})

test('late listings are not added to remote history and history cannot operate after invalidation', async () => {
    const slow = deferred()
    const { panel } = await panelFixture({}, { readdir: p => p === '/slow' ? slow.promise : Promise.resolve([]) })
    const pending = panel.navigate('/slow')
    assert.equal(panel.canGoBack, false)
    await panel.navigate('/fast')
    slow.resolve([])
    await pending
    await panel.goBack()
    assert.equal(panel.path, '/original')
    await panel.goForward()
    assert.equal(panel.path, '/fast')
    panel.invalidate()
    assert.equal(panel.canGoBack, false)
    await panel.goBack()
    assert.equal(panel.path, '/fast')
})

test('SFTP clipboard exact raw path and POSIX shell quoting via actual context provider, no remote I/O', async () => {
    const item = { name: "a b'$(x).txt", fullPath: "/original/a b'$(x).txt", isDirectory: false }
    const clipboard = [], reads = []
    const {panel}=await panelFixture({setClipboard: c=>clipboard.push(c.text)}, {readdir: async p=>{reads.push(p);return [item]}})
    panel.session.open=true
    const Provider=fromSource(source('../../tabby-electron/src/sftpContextMenu.ts'), 'EditSFTPContextMenu', {
        CommandProvider: class {}, CommandLocation: {SFTPItemMenu:'sftp-item-menu'},
    })
    const provider=new Provider({instant:x=>x},panel.platform)
    const choices=await provider.provide({sftpItem:item,sftpPanel:panel})
    assert.deepEqual(clipboard,[])
    const raw=choices.find(c=>c.id==='electron:sftp-copy-full-path')
    const shell=choices.find(c=>c.id==='electron:sftp-copy-shell-path')
    assert.equal(raw.label,'Copy full path');assert.equal(shell.label,'Copy shell-quoted path')
    panel.copyRemoteDirectory()
    await raw.run();await shell.run();await raw.run()
    assert.deepEqual(clipboard,['/original',item.fullPath,"'/original/a b'"+String.fromCharCode(92,39,39)+"$(x).txt'"])
    assert.deepEqual(reads,['/original'])
})

test('SFTP captured clipboard action rejects stale listing, item, filter, path, session or closed connection', async () => {
    for(const kind of ['navigate','refresh','filter','item','list','session','disconnect','close']){
        const item={name:'old.txt',fullPath:'/original/old.txt',isDirectory:false}
        const clipboard=[]
        const {panel}=await panelFixture({setClipboard:c=>clipboard.push(c.text)},{readdir:async()=>[item]})
        panel.session.open=true
        const action=panel.createRemotePathCopy(item,true);assert.ok(action)
        if(kind==='navigate')await panel.navigate('/elsewhere')
        if(kind==='refresh')await panel.refreshRemote()
        if(kind==='filter')panel.filteredFileList=[]
        if(kind==='item')item.fullPath='/original/replaced.txt'
        if(kind==='list')panel.fileList=[item]
        if(kind==='session')panel.session={...panel.session}
        if(kind==='disconnect')panel.session.open=false
        if(kind==='close')panel.invalidate()
        action();assert.deepEqual(clipboard,[],kind)
    }
})

test('SFTP clipboard preserves legal Unicode punctuation but rejects ambiguous/control and unsafe multiline paths',async()=>{
    const item={name:'path',fullPath:'/original/path',isDirectory:false},clipboard=[]
    const {panel}=await panelFixture({setClipboard:c=>clipboard.push(c.text)},{readdir:async()=>[item]})
    panel.session.open=true
    for(const bad of ['relative','a/relative','/a\nb','/a\rb','/a\tb','/a\0b','/a\x1bb','/a\x7fb','/a\x85b','/a\u202eb','/a\u2066b','/a\u206fb','/a\u200fb','/a\u061cb','/a\u2028b','/a\ud800b','/'+ 'x'.repeat(16384)]){
        item.fullPath=bad;assert.equal(panel.createRemotePathCopy(item),null,bad)
        assert.equal(panel.createRemotePathCopy(item,true),null,bad)
    }
    item.fullPath='/original/正常 文件🙂 #$;\\x';const copy=panel.createRemotePathCopy(item,true);assert.ok(copy);copy()
    assert.deepEqual(clipboard,["'/original/正常 文件🙂 #$;\\x'"])
    assert.equal(panel.createRemotePathCopy({...item}),null)
    panel.path='/bad\npath';assert.equal(panel.canCopyRemoteDirectory,false);panel.copyRemoteDirectory();assert.equal(clipboard.length,1)
})
