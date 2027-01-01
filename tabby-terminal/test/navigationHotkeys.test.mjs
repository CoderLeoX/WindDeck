import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

const file = new URL('../src/frontends/xtermFrontend.ts', import.meta.url)
const ast = ts.createSourceFile('xtermFrontend.ts', readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
let handler
function visit (n) {
    if (ts.isVariableDeclaration(n) && n.name.getText(ast) === 'keyboardEventHandler') handler = n.initializer.getText(ast)
    ts.forEachChild(n, visit)
}
visit(ast)
assert.ok(handler)
const code = ts.transpileModule('return ' + handler, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
const create = new Function(code)

test('already handled home/end suppress only duplicate xterm input, including user rebound key', () => {
    let matched = null, partial = null
    const frontend = { profileType: 'ssh', isAlternateScreenActive: () => false, hotkeysService: {
        pushKeyEvent: () => matched, matchActiveHotkey: () => partial,
    } }
    const cb = create.call(frontend)
    const event = key => ({ type: 'keydown', key, stopPropagation () { this.stopped = true }, preventDefault () { this.prevented = true } })
    for (const [key, id] of [['Home', 'home'], ['End', 'end'], ['F6', 'home']]) {
        matched = id
        const e = event(key)
        assert.equal(cb('keydown', e), false)
        assert.ok(e.stopped && e.prevented)
    }
    matched = null
    for (const key of ['Home', 'End', 'F6']) {
        const e = event(key)
        assert.equal(cb('keydown', e), true)
        assert.ok(!e.stopped && !e.prevented)
    }
    matched = 'home'
    for (const type of ['telnet', 'third-party', undefined]) {
        frontend.profileType = type
        assert.equal(cb('keydown', event('Home')), true)
    }
    for (const type of ['ssh', 'serial', 'local']) {
        frontend.profileType = type
        assert.equal(cb('keydown', event('Home')), false)
    }
    matched = null
    partial = 'home' // incomplete rebound chord never sent a legacy byte
    assert.equal(cb('keydown', event('H')), true)
    partial = null
    matched = 'other-hotkey'
    assert.equal(cb('keydown', event('F8')), true)
    partial = 'existing-partial'
    assert.equal(cb('keydown', event('F8')), false)
})

test('matched workspace focus/fullscreen, QuickBar picker and intelligent Ctrl+C suppress native duplicate keydown, even without partial match or with a user rebound key', () => {
    let matched = null, partial = null
    const frontend = { profileType: 'ssh', isAlternateScreenActive: () => false, hotkeysService: {
        pushKeyEvent: () => matched, matchActiveHotkey: () => partial,
    } }
    const cb = create.call(frontend)
    const event = (key, type = 'keydown') => ({ type, key, stopPropagation () { this.stopped = true }, preventDefault () { this.prevented = true } })
    for (const profileType of ['ssh', 'serial', 'local', 'telnet', 'third-party', undefined]) {
        frontend.profileType = profileType
        for (const [key, id] of [['Enter', 'workspace-focus-layout'], ['F11', 'toggle-fullscreen'], ['F6', 'workspace-focus-layout'], ['F6', 'quickbar-picker'], ['c', 'ctrl-c'], ['F6', 'ctrl-c']]) {
            matched = id
            for (const p of [null, id]) {
                partial = p
                const e = event(key)
                assert.equal(cb('keydown', e), false)
                assert.ok(e.stopped && e.prevented)
            }
            partial = null
            const release = event(key, 'keyup')
            assert.equal(cb('keyup', release), true)
            assert.ok(!release.stopped && !release.prevented)
        }
        matched = null; partial = null
        for (const key of ['Enter', 'F11', 'F6']) {
            const e = event(key)
            assert.equal(cb('keydown', e), true)
            assert.ok(!e.stopped && !e.prevented)
        }
        matched = 'other-hotkey'; partial = null
        assert.equal(cb('keydown', event('F8')), true)
    }
})

test('navigation input shares the ordinary multifocus stream exactly once across split and root targets', async () => {
    const { Subject, filter } = await import('rxjs')
    const methods = (path, name, names) => {
        const source = readFileSync(new URL(path, import.meta.url), 'utf8')
        const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
        const c = tree.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === name)
        return names.map(n => c.members.find(m => m.name?.getText(tree) === n).getText(tree)).join('\n')
    }
    const compile = (body, bindings) => new Function(...Object.keys(bindings), ts.transpileModule(body, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText)(...Object.values(bindings))
    const Frontend = compile('class Probe { input = new Subject(); logBrowseMode = false; ' +
        methods('../src/frontends/frontend.ts', 'Frontend', ['input$', 'emitNavigationHotkey']) + ' }; return Probe', { Subject, filter, Buffer })
    const Pane = compile('class Probe { ' +
        methods('../src/api/baseTerminalTab.component.ts', 'BaseTerminalTabComponent', ['sendInput', 'sendNavigationHotkey']) + ' }; return Probe', { Buffer })
    class SplitTabComponent { _allFocusMode = false; layout () {} }
    const Multifocus = compile('class Probe { ' +
        methods('../src/services/multifocus.service.ts', 'MultifocusService', ['start', 'cancel']) + ' }; return Probe', { SplitTabComponent, document: { querySelector: () => ({ classList: { add () {}, remove () {} } }) } })
    const probe = () => {
        const bytes = [], pane = Object.assign(new Pane(), {
            frontend: new Frontend(), frontendIsReady: true, logBrowseMode: false,
            session: { feedFromTerminal: data => bytes.push(data.toString('hex')) },
            config: { store: { terminal: { scrollOnInput: false } } },
        })
        pane.frontend.input$.subscribe(data => pane.sendInput(data))
        return { pane, bytes }
    }
    const a = probe(), b = probe(), c = probe(), locked = probe(), omitted = probe()
    const multifocus = Object.assign(new Multifocus(), { inputSubscription: null, currentTab: null, warningElement: { style: {} } })
    a.pane.parent = b.pane.parent = new SplitTabComponent()
    locked.pane.logBrowseMode = true
    const clear = () => [a, b, c, locked, omitted].forEach(x => x.bytes.splice(0))
    for (const targets of [[a, b, locked], [a, b, c, locked]]) {
        multifocus.start(a.pane, targets.map(x => x.pane))
        a.pane.sendNavigationHotkey('\x1bOH')
        a.pane.sendNavigationHotkey('\x1bOF')
        for (const target of [a, b, c]) assert.deepEqual(target.bytes, targets.includes(target) ? ['1b4f48', '1b4f46'] : [])
        assert.deepEqual(locked.bytes, [])
        assert.deepEqual(omitted.bytes, [])
        clear()
        a.pane.logBrowseMode = true
        a.pane.frontend.logBrowseMode = true
        a.pane.sendNavigationHotkey('\x1bOH')
        for (const x of [a, b, c, locked, omitted]) assert.deepEqual(x.bytes, [])
        a.pane.logBrowseMode = false
        a.pane.frontend.logBrowseMode = false
        multifocus.cancel()
        a.pane.sendNavigationHotkey('\x1bOF')
        assert.deepEqual(a.bytes, ['1b4f46'])
        for (const x of [b, c, locked, omitted]) assert.deepEqual(x.bytes, [])
        clear()
    }
    // No frontend (or not yet attached) retains legacy direct session path.
    a.pane.frontendIsReady = false
    a.pane.sendNavigationHotkey('\x1bOH')
    assert.deepEqual(a.bytes, ['1b4f48'])
})
