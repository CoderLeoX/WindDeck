// Exercise Angular's actual DI resolver and the emitted TypeScript decorator
// metadata in the production bootstrap declaration order. No DOM or user data.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import '@angular/compiler'
import { Injector, InjectionToken } from '@angular/core'
import ts from 'typescript'

const files = {
    HotkeysService: '../src/services/hotkeys.service.ts',
    AppHotkeyProvider: '../src/hotkeys.ts',
    ProfilesService: '../src/services/profiles.service.ts',
    SelectorService: '../src/services/selector.service.ts',
}
const source = name => readFileSync(new URL(files[name], import.meta.url), 'utf8')
function constructorDependencies (name) {
    const ast = ts.createSourceFile(files[name], source(name), ts.ScriptTarget.Latest, true)
    const cls = ast.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === name)
    const ctor = cls.members.find(ts.isConstructorDeclaration)
    return ctor.parameters.map(p => {
        const inject = ts.getDecorators(p)?.find(d => d.expression.getText(ast).startsWith('Inject('))
        return inject ? inject.expression.arguments[0].getText(ast) : p.type.getText(ast)
    })
}

test('actual Angular startup dependency graph has no eager selector-to-hotkeys DI cycle', () => {
    const graph = Object.fromEntries(Object.keys(files).map(name => [name, constructorDependencies(name)]))
    assert.ok(graph.HotkeysService.includes('HotkeyProvider'))
    assert.ok(graph.AppHotkeyProvider.includes('ProfilesService'))
    assert.ok(graph.ProfilesService.includes('SelectorService'))
    const boot = g => {
        const names = new Set([...Object.values(g).flat(), ...Object.keys(g)])
        const tokens = Object.fromEntries([...names].map(name => [name, new InjectionToken(name)]))
        tokens.Injector = Injector
        const providers = [...names].filter(name => !(name in g) && name !== 'HotkeyProvider' && name !== 'Injector')
            .map(name => ({ provide: tokens[name], useValue: {} }))
        for (const [name, deps] of Object.entries(g)) {
            // Constructor dependency wiring comes from production TS; unrelated
            // constructor bodies and platform services are inert for this test.
            providers.push({ provide: tokens[name], deps: deps.map(dep => tokens[dep]), useFactory: (...args) => ({ name, args }) })
        }
        providers.push({ provide: tokens.HotkeyProvider, multi: true, useExisting: tokens.AppHotkeyProvider })
        return Injector.create({ providers }).get(tokens.HotkeysService)
    }
    assert.equal(boot(graph).name, 'HotkeysService')
    // Preserve the exact RC24 failed constructor dependency as negative control.
    assert.throws(() => boot({ ...graph, SelectorService: ['NgbModal', 'HotkeysService'] }), /NG0200|Circular dependency/)
})

function evaluateInPackageOrder (text) {
    const emitted = ts.transpileModule(text, { compilerOptions: {
        module: ts.ModuleKind.ES2015, target: ts.ScriptTarget.ES2016,
        experimentalDecorators: true, emitDecoratorMetadata: true,
    } }).outputText
    // Actual packaged bundle declares SelectorService before HotkeysService;
    // module imports/exports are flattened, but metadata and class body are
    // preserved. Recreate that specific lexical declaration order.
    const flattened = emitted.replace(/^import .*;\s*$/gm, '').replace(/^export \{ SelectorService \};\s*$/gm, '')
    assert.match(flattened, /design:paramtypes/)
    return new Function('Injector', 'Injectable', 'NgbModal', 'SelectorModalComponent', flattened + '\nclass HotkeysService {}\nreturn {SelectorService, HotkeysService}')(Injector, () => cls => cls, class {}, class {})
}

test('emitted selector decorator metadata evaluates before the later HotkeysService binding', async () => {
    const fixed = source('SelectorService')
    const { SelectorService, HotkeysService } = evaluateInPackageOrder(fixed)
    // The previous exact eager injection throws before the class can be used.
    assert.throws(() => evaluateInPackageOrder(fixed.replace('private injector: Injector,', 'private hotkeys: HotkeysService,')), /Cannot access 'HotkeysService' before initialization/)
    const opens = []
    let finish, fail, resolutions = 0, clears = 0
    const modal = { open (...args) {
        const ref = { componentInstance: {}, result: new Promise((resolve, reject) => { finish = resolve; fail = reject }) }
        opens.push({ args, ref })
        return ref
    } }
    const selector = new SelectorService(modal, { get (token) {
        assert.equal(token, HotkeysService)
        resolutions++
        return { clearCurrentKeystrokes: () => clears++ }
    } })
    let result = selector.show('Ordinary', [])
    assert.equal(resolutions, 0)
    assert.equal(opens[0].args.length, 1)
    finish('generic')
    assert.equal(await result, 'generic')
    assert.equal(selector.active, false)
    assert.equal(clears, 0)
    result = selector.show('Picker', [], { terminalSafeKeyboard: true })
    assert.equal(resolutions, 1)
    assert.equal(clears, 1)
    assert.deepEqual(opens[1].args[1], { keyboard: false, backdrop: 'static' })
    fail(new Error('explicit cancel'))
    await assert.rejects(result, /explicit cancel/)
    assert.equal(selector.active, false)
    assert.equal(clears, 2)
    assert.equal(resolutions, 1, 'close reuses the already resolved instance')
})
