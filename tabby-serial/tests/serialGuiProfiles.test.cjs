// Real locked SerialPortStream + MockBinding and real RxJS/clone-deep.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { isDeepStrictEqual } = require('node:util')
const ts = require('typescript')
const deepClone = require('clone-deep')
const { Subject, firstValueFrom, map, debounceTime, distinctUntilChanged } = require('rxjs')
const { SerialPortStream } = require('@serialport/stream')
const { MockBinding } = require('@serialport/binding-mock')
const root = resolve(__dirname, '../..')
const source = name => readFileSync(resolve(root, name), 'utf8')
const deferred = () => {
    let resolve, reject
    const promise = new Promise((a, b) => { resolve = a; reject = b })
    return { promise, resolve, reject }
}
const identity = x => x
class Dummy {}
class QuickConnectProfileProvider {}
class BaseSession {
    constructor (logger) { this.logger = logger; this.middleware = [] }
    setLoginScriptsOptions () {}
    emitOutput () {}
    async destroy () { this.open = false }
}
class Processor { start () {} resize () {} }
class SerialXModemController { protocolOwnsReceive = false; disconnected () {} }
class SerialPayloadQueueGate { onClose () {} onDrain () {} }
class LogService {}
class NotificationsService {}
class NgZone {}
const platform = { Windows: 'Windows', Web: 'Web' }
const stubs = {
    '@ng-bootstrap/ng-bootstrap': { ModalDismissReasons: { BACKDROP_CLICK: 0, ESC: 1 } },
    '@angular/core': { Injectable: () => identity, Component: () => identity, Injector: Dummy, NgZone },
    '@biesbjerg/ngx-translate-extract-marker': { marker: identity },
    'tabby-core': { Platform: platform, QuickConnectProfileProvider, LogService, NotificationsService },
    'tabby-terminal': { BaseSession, TerminalStreamProcessor: Processor, InputProcessor: Dummy, UTF8SplitterMiddleware: Dummy, SessionMiddleware: Dummy },
    'clone-deep': deepClone,
    'slugify': identity,
    'strip-ansi': identity,
    'rxjs': { Subject, map, debounceTime, distinctUntilChanged },
    '@serialport/stream': { SerialPortStream },
    'serialport-binding-webserialapi': {},
    '@serialport/binding-abstract': Dummy,
    './serialRecording': { normalizeSerialRecordingSettings: () => ({ enabled: false }) },
    '../serialRecording': { normalizeSerialRecordingSettings: () => ({ enabled: false }) },
    './components/serialProfileSettings.component': { SerialProfileSettingsComponent: Dummy },
    './components/serialTab.component': { SerialTabComponent: Dummy },
    './serialPayload': { SerialPayloadQueueGate, dispatchSerialReceiveChunk () {} },
    './xmodemSession': { SerialXModemController },
}
function load (name, bindings = {}) {
    const { outputText } = ts.transpileModule(source(name), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } })
    const module = { exports: {} }
    new Function('require', 'module', 'exports', outputText)(id => bindings[id] ?? stubs[id] ?? require(id), module, module.exports)
    return module.exports
}
const configSource = source('tabby-core/src/services/config.service.ts')
const configBody = configSource.slice(configSource.indexOf('function isStructuralMember'), configSource.indexOf("@Injectable({ providedIn: 'root' })"))
const configJS = ts.transpileModule(configBody, { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText
const configModule = { exports: {} }
new Function('deepClone', 'deepEqual', 'exports', configJS)(deepClone, isDeepStrictEqual, configModule.exports)
const { ConfigProxy } = configModule.exports
const windows = load('tabby-serial/src/services/windowsBinding.ts')
let nativeBinding = MockBinding
const { SerialService } = load('tabby-serial/src/services/serial.service.ts', {
    '@serialport/bindings-cpp': { autoDetect: () => nativeBinding },
    './windowsBinding': windows,
})
const { SerialSession, BAUD_RATES } = load('tabby-serial/src/api.ts', {
    './services/serial.service': { SerialService },
    './services/windowsBinding': windows,
})
const { SerialProfilesService } = load('tabby-serial/src/profiles.ts', {
    './services/serial.service': { SerialService },
    './api': { BAUD_RATES },
})
const { SerialProfileSettingsComponent } = load('tabby-serial/src/components/serialProfileSettings.component.ts', {
    '../services/serial.service': { SerialService },
    '../api': { BAUD_RATES },
    '../profiles': { SerialProfilesService },
})
const translate = { instant: x => x }
function provider (service, selection = [], messages = []) {
    return new SerialProfilesService({ show: async (_title, options) => {
        const value = selection.shift()
        if (value && typeof value === 'object' && 'dismiss' in value) throw value.dismiss
        assert.ok(options.some(option => option.result === value))
        return value
    } }, service, { platform: platform.Windows }, translate, { error: m => messages.push(m) })
}
function configProfile (p, options = {}) {
    const real = { type: 'serial', name: 'fixture', options }
    const defaults = { ...p.configDefaults, type: 'serial', name: '' }
    return { real, profile: new ConfigProxy(real, defaults) }
}
function sessionFixture (profile, binding) {
    const logs = [], messages = []
    const services = new Map([
        [LogService, { create: () => ({ info: (...args) => logs.push(args.join(' ')) }) }],
        [NgZone, { run: cb => cb() }],
        [NotificationsService, { error: m => messages.push(m) }],
        [SerialService, { detectBinding: () => windows.guardWindowsBinding(binding), listPorts: async () => [] }],
    ])
    const session = new SerialSession({ get: x => services.get(x) }, profile)
    return { session, logs, messages }
}

test('profile Device typeahead and formatter remain usable during a delayed native enumeration', async () => {
    const gate = deferred()
    const c = new SerialProfileSettingsComponent({ listPorts: () => gate.promise }, { platform: platform.Windows })
    const init = c.ngOnInit()
    const input = new Subject()
    const first = firstValueFrom(c.portsAutocomplete(input))
    input.next('')
    assert.deepEqual(await first, [])
    assert.equal(c.portsFormatter('COM10'), 'COM10')
    gate.resolve([{ name: 'COM10', description: 'fixture' }])
    await init
    const later = firstValueFrom(c.portsAutocomplete(input))
    input.next('')
    assert.deepEqual(await later, ['COM10'])
    assert.equal(c.portsFormatter('COM10'), 'COM10 (fixture)')
})

test('Ask every time selection produces detached per-tab port and baud without modifying saved ConfigProxy', async () => {
    const p = provider({ listPorts: async () => [{ name: 'COM9' }, { name: 'COM10' }] }, ['COM10', 115200, 'COM9', 9600])
    const { real, profile } = configProfile(p)
    const first = (await p.getNewTabParameters(profile)).inputs.profile
    assert.equal(first.options.port, 'COM10')
    assert.equal(first.options.baudrate, 115200)
    assert.equal(first.options.databits, 8)
    assert.equal(profile.options.port, null)
    assert.equal(profile.options.baudrate, null)
    assert.equal(real.options.port, undefined)
    assert.equal(real.options.baudrate, undefined)
    const second = (await p.getNewTabParameters(profile)).inputs.profile
    assert.equal(second.options.port, 'COM9')
    assert.equal(second.options.baudrate, 9600)
    assert.equal(first.options.port, 'COM10')
    assert.equal(first.options.baudrate, 115200)
})

test('real COM10+ built-in profile keeps port/default line settings and opens exact MockBinding transport', async () => {
    MockBinding.createPort('COM10', { echo: true, record: true })
    nativeBinding = MockBinding
    const svc = new SerialService({ platform: platform.Windows })
    const p = provider(svc, [115200])
    const builtin = (await p.getBuiltinProfiles()).find(x => x.options?.port === 'COM10')
    assert.ok(builtin)
    const { profile } = configProfile(p, builtin.options)
    const selected = (await p.getNewTabParameters(profile)).inputs.profile
    assert.equal(selected.options.port, 'COM10')
    assert.equal(selected.options.baudrate, 115200)
    assert.equal(selected.options.databits, 8)
    assert.equal(selected.options.stopbits, 1)
    assert.equal(selected.options.parity, 'none')
    const f = sessionFixture(selected, MockBinding)
    await f.session.start()
    assert.equal(f.session.serial.path, 'COM10')
    assert.equal(f.session.serial.baudRate, 115200)
    await f.session.destroy()
    assert.equal(p.quickConnect('COM10@230400').options.baudrate, 230400)
    assert.equal(p.quickConnect('COM10').options.baudrate, 115200)
})

test('native list failure does not break shared picker, but explicit selection/editor distinguish no device from failed enumeration', async () => {
    nativeBinding = { list: async () => { throw Error('fixture enumeration denied') } }
    const svc = new SerialService({ platform: platform.Windows })
    const messages = [], p = provider(svc, [], messages)
    const originalConsole = console.error
    console.error = () => {}
    try {
        assert.deepEqual(await svc.listPorts(), [])
        await assert.rejects(svc.listPorts(true), /enumerate serial ports: fixture enumeration denied/)
        const { profile } = configProfile(p)
        await assert.rejects(p.getNewTabParameters(profile), /enumerate serial ports/)
        assert.match(messages[0], /enumeration denied/)
        const c = new SerialProfileSettingsComponent(svc, { platform: platform.Windows })
        await c.ngOnInit()
        assert.deepEqual(c.foundPorts, [])
        assert.match(c.portsError, /enumeration denied/)
        nativeBinding = { list: async () => [] }
        await assert.rejects(p.getNewTabParameters(profile), /No serial ports found/)
        assert.equal(messages[1], 'No serial ports found')
    } finally {
        console.error = originalConsole
        nativeBinding = MockBinding
    }
})

test('native open error is preserved, diagnostic contains status and guarded port can retry', async () => {
    MockBinding.createPort('COM11', { echo: true })
    for (const detail of ['Access denied', 'Port is busy']) {
        let attempts = 0
        const p = provider({}), { profile } = configProfile(p, { port: 'COM11', baudrate: 115200 })
        const binding = { open: async options => { if (!attempts++) throw Error(detail); return MockBinding.open(options) } }
        const first = sessionFixture(profile, binding)
        await assert.rejects(first.session.start(), new RegExp(detail))
        assert.ok(first.logs.some(message => message.includes('Serial open failed') && message.includes(detail)))
        await first.session.destroy()
        const retry = sessionFixture(profile, binding)
        await retry.session.start()
        assert.equal(retry.session.serial.isOpen, true)
        await retry.session.destroy()
    }
})

test('actual SerialPortStream close disconnect error retains the original hot unplug reason', async () => {
    MockBinding.createPort('COM12', {})
    const p = provider({}), { profile } = configProfile(p, { port: 'COM12', baudrate: 115200 })
    const binding = { open: async options => {
        const port = await MockBinding.open(options)
        port.read = async () => { throw Error('fixture USB unplugged') }
        return port
    } }
    const f = sessionFixture(profile, binding)
    await f.session.start()
    for (let i = 0; i < 100 && f.session.open; i++) await new Promise(resolve => setTimeout(resolve, 2))
    assert.equal(f.session.open, false)
    assert.ok(f.logs.some(message => message.includes('Port disconnected: fixture USB unplugged')))
    await f.session.destroy()
})


test('second-level Serial selector user dismissal returns no tab and never changes saved Ask settings', async () => {
    for (const reason of [0, 1, undefined]) {
        for (const selectPort of [false, true]) {
            const p = provider({ listPorts: async () => [{ name: 'COM9' }, { name: 'COM10' }] }, [
                ...(selectPort ? ['COM10'] : []), { dismiss: reason },
            ])
            const { profile } = configProfile(p)
            assert.equal(await p.getNewTabParameters(profile), null)
            assert.equal(profile.options.port, null)
            assert.equal(profile.options.baudrate, null)
        }
    }
    const p = provider({ listPorts: async () => [{ name: 'COM9' }, { name: 'COM10' }] }, [{ dismiss: Error('real selector failure') }])
    await assert.rejects(p.getNewTabParameters(configProfile(p).profile), /real selector failure/)
})

test('cancelled newTabParameters does not add a profile to recents', async () => {
    const s = source('tabby-core/src/services/profiles.service.ts')
    const start = s.indexOf('    async launchProfile (')
    const end = s.indexOf('\n    }', start)
    const window = { localStorage: { recentProfiles: '[]' } }
    const body = 'async function launch (profile) {' + s.slice(s.indexOf('{', start) + 1, end) + '}'
    const js = ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
    const launch = new Function('window', js + '\nreturn launch')(window)
    const self = { openNewTabForProfile: async () => null, config: { store: { terminal: { showRecentProfiles: 10 } } } }
    await launch.call(self, { name: 'fixture', group: '' })
    assert.equal(window.localStorage.recentProfiles, '[]')
    self.openNewTabForProfile = async () => ({})
    await launch.call(self, { name: 'fixture', group: '' })
    assert.match(window.localStorage.recentProfiles, /fixture/)
})
