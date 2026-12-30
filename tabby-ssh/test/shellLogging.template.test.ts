import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import ts from 'typescript'
import { CurrentLogOpener } from '../../tabby-terminal/src/recording/currentLogOpener'
import { ManualRecordingStart } from '../../tabby-terminal/src/recording/manualRecordingStart'
import { normalizeSerialRecordingSettings, SerialRecordingClosePreparation } from '../../tabby-terminal/src/recording/serialRecording'

function source (path: string) { return readFileSync(new URL('../src/components/' + path, import.meta.url), 'utf8') }

test('SSH profile logging and toolbar parse as real Pug/Angular and expose opt-in and current-file controls', () => {
    const profile = parseTemplate(pug.render(source('sshProfileSettings.component.pug')), 'profile')
    assert.deepEqual(profile.errors ?? [], [])
    // Existing legacy animation markup lies outside the changed toolbar.
    const toolbar = parseTemplate(pug.render(source('sshTab.component.pug').split('\nsftp-panel.')[0]), 'toolbar')
    assert.deepEqual(toolbar.errors ?? [], [])
    const html = pug.render(source('sshTab.component.pug').split('\nsftp-panel.')[0])
    assert.match(html, /startRecording\(\)/)
    assert.match(html, /stopRecording\(\)/)
    assert.match(html, /openCurrentLog\(\)/)
    assert.match(html, /revealRawLog\(\)/)
    assert.match(html, /!recording.currentRawLogPath \|\| openingCurrentLog/)
    assert.match(html, /rawLogLabel/)
    assert.match(html, /recording.status.error/)
})

test('SSH recording panel owns vertical scrolling within a short split pane', () => {
    const html = pug.render(source('sshTab.component.pug').split('\nsftp-panel.')[0])
    assert.match(html, /class="ssh-recording-panel p-2"/)
    const scrollRule = source('sshTab.component.scss').match(/\.ssh-recording-panel\s*\{([^}]+)\}/)?.[1] ?? ''
    assert.match(scrollRule, /min-width:\s*0;/)
    assert.match(scrollRule, /min-height:\s*0;/)
    assert.match(scrollRule, /overflow-y:\s*auto;/)
    assert.match(scrollRule, /overflow-wrap:\s*anywhere;/)
})

test('actual SSH tab close preflight drains accepted RX before final destruction', async () => {
    const { outputText } = ts.transpileModule(source('sshTab.component.ts'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true, esModuleInterop: true },
    })
    let finish!: () => void
    const gate = new Promise<void>(resolve => { finish = resolve })
    const events: string[] = []
    class Base {
        zone = { run: (fn: () => void) => fn() }
        notifications = { error: (msg: string) => events.push(msg), notice: (msg: string) => events.push(msg) }
        platform = { showMessageBox: async () => ({ response: 1 }) }
        sessionChanged$ = { subscribe () {} }
        setSession (value: any) { this.session = value }
        session = { open: true, destroy: async () => { events.push('native-close') } }
        stopSpinner () {}
        async initializeSession () {}
        async trackWorkspaceConnectionInitialization (initialize: () => Promise<void>) { await initialize() }
        async reconnect () { events.push('base-reconnect') }
        attachSessionHandler () {}
        async destroy () { events.push('tab-destroy') }
    }
    const fakeRecorder = {
        status: { state: 'recording' },
        needsClose: true,
        recordingGeneration: {},
        freezeStart () { events.push('freeze') },
        resumeStart () {},
        async stop () { await gate; events.push('drained'); return { state: 'closed' } },
        async dispose () { events.push('dispose'); return { state: 'closed' } },
    }
    const modules: Record<string, any> = {
        '@angular/core': { Component: () => (c: any) => c, HostListener: () => () => {}, ViewChild: () => () => {} },
        'tabby-core': { Platform: {} },
        'tabby-terminal': {
            BaseTerminalTabComponent: { template: '', styles: [], animations: [] },
            ConnectableTerminalTabComponent: Base,
            CurrentLogOpener, ManualRecordingStart, normalizeSerialRecordingSettings, SerialRecordingController: class { constructor () { return fakeRecorder } },
            SerialRecordingClosePreparation,
        },
        '../session/shell': { SSHShellSession: class { constructor () { events.push('unexpected-new-shell') } } },
        'ansi-colors': {}, 'russh': {}, '@biesbjerg/ngx-translate-extract-marker': {},
        '@ng-bootstrap/ng-bootstrap': {}, './sshTab.component.pug': '', './sshTab.component.scss': '',
    }
    // Only construction/close are exercised; all other dependencies are inert.
    const m = { exports: {} as { SSHTabComponent: any } }
    new Function('require', 'module', 'exports', outputText)((name: string) => modules[name] ?? {}, m, m.exports)
    let sharedRefs = 1 // another live tab owns a multiplexed SSH transport
    const shared = { open: true, ref: () => { sharedRefs++ }, unref: () => { sharedRefs-- } }
    const tab = new m.exports.SSHTabComponent({}, {}, {}, {}, { getSession: async () => shared })
    const profile = { options: { reuseSession: true } }
    const sharedLease = await tab.setupOneSession({}, profile)
    assert.equal(sharedLease, shared)
    assert.equal(sharedRefs, 2)
    sharedLease.unref()
    assert.equal(sharedRefs, 1) // release only the temporary setup lease
    tab.session = { open: true, destroy: async () => { events.push('native-close') } }
    let releaseSetup!: () => void
    const setupGate = new Promise<void>(resolve => { releaseSetup = resolve })
    const leased = { unref: () => events.push('release-late-lease') }
    let setupCalls = 0
    tab.setupOneSession = async () => {
        setupCalls++
        await setupGate
        return leased
    }
    const initialConnection = tab.initializeSession()
    await Promise.resolve()
    assert.equal(setupCalls, 1)
    const owner = {}
    const preflight = tab.prepareForClose(owner)
    await Promise.resolve()
    assert.deepEqual(events, ['freeze', 'native-close'])
    await tab.reconnect()
    await tab.initializeSession()
    assert.equal(setupCalls, 1)
    assert.ok(!events.includes('base-reconnect'))
    const competing = await tab.prepareForClose({})
    assert.equal(competing, false)
    await tab.destroy(false, {})
    assert.ok(!events.includes('tab-destroy'))
    finish()
    assert.equal(await preflight, true)
    await tab.destroy(false, owner)
    assert.deepEqual(events, ['freeze', 'native-close', 'drained', 'dispose', 'tab-destroy'])
    releaseSetup()
    await initialConnection
    // Auth/lookup completing after actual tab destruction cannot attach a
    // shell or execute scripts. It releases only its own lease.
    assert.deepEqual(events, ['freeze', 'native-close', 'drained', 'dispose', 'tab-destroy', 'release-late-lease'])
    await tab.reconnect()
    assert.equal(setupCalls, 1)
})
