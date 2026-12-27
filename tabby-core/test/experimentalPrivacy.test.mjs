import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const root = new URL('../../', import.meta.url)
const read = file => readFileSync(new URL(file, root), 'utf8')
const decorators = { Injectable: () => x => x, Inject: () => () => undefined }

function load (source, stubs = {}, environment = {}, window = {}, fetch = () => assert.fail('Unexpected fetch')) {
    const { outputText } = ts.transpileModule(source, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, experimentalDecorators: true },
    })
    const module = { exports: {} }
    const isolatedRequire = name => {
        assert.ok(Object.hasOwn(stubs, name), 'Unexpected module: ' + name)
        return stubs[name]
    }
    new Function('require', 'module', 'exports', 'process', 'window', 'fetch', outputText)(
        isolatedRequire, module, module.exports, { env: environment, platform: 'win32' }, window, fetch,
    )
    return module.exports
}

function analytics (enableAnalytics, environment = {}, storage = {}) {
    const calls = []
    const { HomeBaseService } = load(read('tabby-core/src/services/homeBase.service.ts'), {
        '@angular/core': decorators,
        mixpanel: { init: token => { calls.push(['init', token]); return { track: (...args) => calls.push(['track', ...args]) } } },
        uuid: { v4: () => 'synthetic-uuid' },
        './config.service': {},
        '../api': { BOOTSTRAP_DATA: 'test' },
    }, environment, { localStorage: storage })
    const config = { store: { enableAnalytics, enableWelcomeTab: false } }
    const service = new HomeBaseService(config, { getAppVersion: () => 'test-version', getOSRelease: () => 'test-os' }, {}, {})
    return { service, calls, storage, config }
}

test('fresh defaults disable analytics and upstream automatic update preference', () => {
    const defaults = read('tabby-core/src/configDefaults.yaml')
    assert.match(defaults, /^enableAnalytics: false$/m)
    assert.match(defaults, /^enableAutomaticUpdates: false$/m)
})

test('persisted analytics opt-in without an explicit project collector initializes nothing', () => {
    for (const env of [{}, { WINDTERM_ANALYTICS_TOKEN: '' }, { WINDTERM_ANALYTICS_TOKEN: '   ' }]) {
        const { service, calls, storage } = analytics(true, env)
        assert.equal(service.analyticsAvailable, false)
        service.enableAnalytics()
        assert.deepEqual(calls, [])
        assert.deepEqual(storage, {})
    }
})

test('a collector alone cannot activate analytics; only boolean consent and configured collector may track', () => {
    for (const value of [false, 'true', 'false', 1, undefined, null]) {
        const { service, calls, storage } = analytics(value, { WINDTERM_ANALYTICS_TOKEN: 'test-project-token' })
        service.enableAnalytics()
        assert.deepEqual(calls, [])
        assert.deepEqual(storage, {})
    }
    const { calls, service } = analytics(true, { WINDTERM_ANALYTICS_TOKEN: ' test-project-token ' })
    assert.equal(service.analyticsAvailable, true)
    assert.deepEqual(calls, [
        ['init', 'test-project-token'],
        ['track', 'freshInstall', { distinct_id: 'synthetic-uuid', platform: 'win32', os: 'test-os', version: 'test-version' }],
        ['track', 'launch', { distinct_id: 'synthetic-uuid', platform: 'win32', os: 'test-os', version: 'test-version' }],
    ])
})

test('development analytics stays inert even if config and project collector are enabled', () => {
    const { calls } = analytics(true, { WINDTERM_ANALYTICS_TOKEN: 'test-project-token', TABBY_DEV: '1' })
    assert.deepEqual(calls, [])
})

test('normal packaged main/preload crash integration is inert and retains local error logger', () => {
    const sentry = read('app/lib/sentry.ts')
    for (const type of ['main', 'renderer']) {
        assert.deepEqual(load(sentry, {}, { type }), {})
    }
    assert.doesNotMatch(sentry, /sentry\.io|@sentry\/electron|\.init\(/i)
    assert.match(read('app/lib/errors.ts'), /main-process-errors\.log/)
    assert.match(read('app/lib/index.ts'), /import '\.\/sentry'/)
    assert.match(read('app/lib/window.ts'), /preload: path\.join\(__dirname, 'sentry\.js'\)/)
})

test('old auto-update true cannot trigger runtime network; manual check and apply inert', async () => {
    class UpdaterService { available = true }
    const { ElectronUpdaterService } = load(read('tabby-electron/src/services/updater.service.ts'), {
        '@angular/core': decorators, 'tabby-core': { UpdaterService },
    })
    let subscriptions = 0
    const config = { store: { enableAutomaticUpdates: true }, ready$: { toPromise () { subscriptions++; return Promise.resolve() } } }
    const updater = new ElectronUpdaterService({}, config, {}, {}, {})
    assert.equal(updater.available, false)
    assert.equal(await updater.check(), false)
    await updater.update()
    assert.equal(subscriptions, 0)
})

test('old renderer updater IPC still gets harmless unavailable response; installation no-op', () => {
    const source = read('app/lib/window.ts')
    assert.doesNotMatch(source, /from 'electron-updater'|autoUpdater\.checkForUpdates\(|autoUpdater\.quitAndInstall\(/)
    const start = source.indexOf('    private setupUpdater () {')
    const end = source.indexOf('\n    private destroy () {', start)
    assert.ok(start >= 0 && end > start)
    const method = source.slice(start, end)
    const { Fixture } = load(`export class Fixture { ${method} }`)
    const handlers = {}, responses = []
    const fixture = new Fixture()
    fixture.on = (name, handler) => { handlers[name] = handler }
    fixture.send = name => responses.push(name)
    fixture.setupUpdater()
    handlers['updater:check-for-updates']()
    handlers['updater:quit-and-install']()
    assert.deepEqual(responses, ['updater:update-not-available'])
})

test('normal renderer uses production plugins and unavailable controls are labeled', () => {
    assert.match(read('app/src/plugins.ts'), /resourcesPath, 'builtin-plugins'/)
    assert.match(read('tabby-core/src/components/appRoot.component.ts'), /this\.updater\.available && this\.config\.store\.enableAutomaticUpdates/)
    assert.match(read('tabby-core/src/components/welcomeTab.component.pug'), /Analytics unavailable/)
    const settings = read('tabby-settings/src/components/settingsTab.component.pug')
    assert.match(settings, /updater\.available && !updateAvailable/)
    assert.match(settings, /No independent update feed is configured/)
    assert.match(settings, /homeBase\.analyticsAvailable/)
    assert.match(settings, /Updates unavailable in this experimental build/)
})
