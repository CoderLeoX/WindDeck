import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { DailySessionLog } from '../../tabby-terminal/src/recording/dailySessionLog'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording'
import { receiveSSHShellData } from '../src/session/shellReceive'
import { openShellChannelForProfile } from '../src/session/shellChannel'

async function temp (fn: (dir: string) => Promise<void>): Promise<void> {
    const dir = await mkdtemp(join(tmpdir(), 'winddeck-ssh-log-'))
    try { await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

test('synthetic authenticated channel captures first shell bytes before request reply, even while display is buffered', () => temp(async dir => {
    const controller = new SerialRecordingController((() => {}), (options, notify) => new DailySessionLog({ ...options, maxSegmentBytes: 3 }, notify, { now: () => new Date(2026, 11, 27, 23, 59) }))
    const config = { directory: dir, autoStart: true, timestampText: true }
    const displayed: Buffer[] = []
    const receiptTimes: number[] = []
    const captureAt = (day: number) => new Date(2026, 11, day, day === 27 ? 23 : 0, day === 27 ? 59 : 0)
    await controller.prepareConnection(config, 'synthetic', 'example.invalid:22')
    const first = new Uint8Array([0, 255, 1, 2])
    await openShellChannelForProfile({
        async openShellChannel (_options, ready) {
            const channel = { receive: (data: Uint8Array) => receiveSSHShellData(data, (bytes, at) => {displayed.push(bytes); receiptTimes.push(at.getTime())}, controller, captureAt(27)) }
            ready?.(channel)
            channel.receive(first)
            first.fill(0x77)
            return channel
        },
    }, { options: { x11: false } }, channel => assert.equal(typeof channel.receive, 'function'))
    await controller.flush()
    // A reconnect retains the same recorder; day rotation uses capture time.
    await controller.prepareConnection(config, 'synthetic', 'example.invalid:22')
    receiveSSHShellData(Uint8Array.from([3, 128]), (bytes, at) => {displayed.push(bytes); receiptTimes.push(at.getTime())}, controller, captureAt(28))
    const result = await controller.stop()
    assert.equal(result.state, 'closed')
    assert.equal(result.writtenRawBytes, 6)
    assert.deepEqual(Buffer.concat(displayed), Buffer.from([0, 255, 1, 2, 3, 128]))
    assert.deepEqual(receiptTimes, [captureAt(27).getTime(), captureAt(28).getTime()])
    const files = (await readdir(dir)).filter(name => name.endsWith('.raw')).sort()
    assert.equal(files.length, 3)
    assert.deepEqual(Buffer.concat(await Promise.all(files.map(name => readFile(join(dir, name))))), Buffer.from([0, 255, 1, 2, 3, 128]))
    assert.equal((await readdir(dir)).filter(name => name.endsWith('.log')).length, 3)
}))

test('no consent means shell display still works and no files are created; manual stop is sticky across reconnect', () => temp(async dir => {
    const controller = new SerialRecordingController()
    const config = { directory: dir, autoStart: false }
    const displayed: Buffer[] = []
    const output = (b: Buffer) => displayed.push(b)
    await controller.prepareConnection(config, 'synthetic', 'example.invalid:22')
    receiveSSHShellData(Buffer.from('not recorded'), output, controller)
    assert.deepEqual(await readdir(dir), [])
    assert.equal(controller.start(config, 'synthetic', 'example.invalid:22'), true)
    receiveSSHShellData(Buffer.from('recorded'), output, controller)
    const status = await controller.stop()
    await controller.prepareConnection({ ...config, autoStart: true }, 'synthetic', 'example.invalid:22')
    receiveSSHShellData(Buffer.from('not recorded again'), output, controller)
    assert.equal(await readFile(status.rawPath!, 'utf8'), 'recorded')
    assert.equal(Buffer.concat(displayed).toString(), 'not recordedrecordednot recorded again')
}))

test('log storage failure does not suppress live RX and is visible in status', () => temp(async dir => {
    const controller = new SerialRecordingController(undefined, (options, notify) => new DailySessionLog(options, notify, {
        storage: { mkdir: async () => { throw new Error('synthetic ENOSPC') }, openExclusive: async () => { throw new Error('unreachable') } },
    }))
    await controller.prepareConnection({ directory: dir, autoStart: true }, 'synthetic', 'example.invalid:22')
    const displayed: Buffer[] = []
    receiveSSHShellData(Buffer.from([42]), b => displayed.push(b), controller)
    assert.deepEqual(displayed, [Buffer.from([42])])
    assert.equal((await controller.stop()).state, 'failed')
    assert.match(controller.status.error!, /synthetic ENOSPC/)
}))

test('real shell session adapter receives bytes emitted during shell request; TX and service messages are excluded', () => temp(async dir => {
    const { readFileSync } = await import('node:fs')
    const ts = (await import('typescript')).default
    const { outputText } = ts.transpileModule(readFileSync(new URL('../src/session/shell.ts', import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    })
    class Signal<T> {
        handlers = new Set<(data: T) => void>()
        subscribe (handler: (data: T) => void) {
            this.handlers.add(handler)
            return { unsubscribe: () => this.handlers.delete(handler) }
        }
        next (data: T) { for (const handler of this.handlers) handler(data) }
        complete () { this.handlers.clear() }
    }
    const raw = new Signal<Uint8Array>(), eof = new Signal<void>(), closed = new Signal<void>()
    const sent: Uint8Array[] = [], displayed: Buffer[] = []
    class BaseSession {
        open = false
        middleware = { push () {} }
        logger
        constructor (logger: unknown) { this.logger = logger }
        setLoginScriptsOptions () {}
        emitOutput (bytes: Buffer) { displayed.push(bytes) }
        async destroy () { this.open = false }
    }
    const channel = {
        data$: raw, eof$: eof, closed$: closed, write: async (bytes: Uint8Array) => { sent.push(bytes) }, close: async () => {},
    }
    const ssh = {
        profile: { options: { host: 'example.invalid', port: 22 } },
        serviceMessage$: new Signal<string>(), willDestroy$: new Signal<void>(), ref () {}, unref () {},
        async openShellChannel (_options: unknown, onReady: (ch: typeof channel) => void) {
            onReady(channel)
            raw.next(Uint8Array.from([0, 255]))
            return channel
        },
    }
    const modules = {
        'rxjs': { Subject: Signal }, 'strip-ansi': (s: string) => s,
        '@angular/core': {}, 'tabby-core': { LogService: class {} },
        'tabby-terminal': { BaseSession, UTF8SplitterMiddleware: class {}, InputProcessor: class {}, formatSSHQuickCommandEndpoint: () => '' },
        './shellChannel': { openShellChannelForProfile }, './shellReceive': { receiveSSHShellData }, 'russh': {},
    }
    const module = { exports: {} as { SSHShellSession: any } }
    new Function('require', 'module', 'exports', outputText)((name: keyof typeof modules) => modules[name], module, module.exports)
    const recorder = new SerialRecordingController()
    const profile = { name: 'synthetic', options: { host: 'example.invalid', port: 22, input: {}, scripts: [], recording: { directory: dir, autoStart: true } } }
    for (const key of ['password', 'privateKeys', 'user', 'auth']) {
        Object.defineProperty(profile.options, key, { get () { throw new Error('auth material accessed by logger') } })
    }
    const logger = { debug () {}, info () {}, error () {} }
    const session = new module.exports.SSHShellSession({ get: () => ({ create: () => logger }) }, ssh, profile, recorder)
    await session.start()
    session.write(Buffer.from('synthetic TX only'))
    session.emitServiceMessage('synthetic service message')
    raw.next(Uint8Array.from([1, 128]))
    await session.destroy()
    raw.next(Uint8Array.from([99])) // Obsolete channel after reconnect/close.
    const status = await recorder.stop()
    assert.deepEqual(await readFile(status.rawPath!), Buffer.from([0, 255, 1, 128]))
    assert.deepEqual(Buffer.concat(displayed), Buffer.from([0, 255, 1, 128]))
    assert.equal(Buffer.from(sent[0]).toString(), 'synthetic TX only')
}))
