import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import { Subject, filter } from 'rxjs'

const source = readFileSync(new URL('../src/services/hotkeys.service.ts', import.meta.url), 'utf8')
const ast = ts.createSourceFile('hotkeys.service.ts', source, ts.ScriptTarget.Latest, true)
const service = ast.statements.find(n => ts.isClassDeclaration(n) && n.name?.text === 'HotkeysService')
const getter = service.members.find(n => ts.isGetAccessorDeclaration(n) && n.name?.getText(ast) === 'hotkey$')
const code = ts.transpileModule(`class Probe { ${getter.getText(ast)} }; return Probe`, {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText

test('focused inputs, selects and ordinary textareas suppress terminal hotkeys without silencing xterm textarea', () => {
    let focused = 'input'
    // This small DOM adapter supports normal CSS :focus selector lists. A
    // separate Chromium test exercises native select keyboard events.
    const document = { querySelectorAll: selector => selector.split(',').map(x => x.trim()).some(x =>
        x === focused + ':focus' ||
        (focused === 'textarea' && x === 'textarea:focus:not(.xterm-helper-textarea)'),
    ) ? [{}] : [] }
    const Probe = new Function('document', 'filter', code)(document, filter)
    const service = Object.assign(new Probe(), { _hotkey: new Subject() })
    const received = []
    service.hotkey$.subscribe(x => received.push(x))
    service._hotkey.next('home')
    focused = 'select'
    service._hotkey.next('home')
    service._hotkey.next('end')
    assert.deepEqual(received, [])
    focused = 'textarea'
    service._hotkey.next('home')
    service._hotkey.next('end')
    service._hotkey.next('ctrl-c')
    service._hotkey.next('delete-previous-word')
    assert.deepEqual(received, [])
    focused = 'xterm-helper-textarea'
    service._hotkey.next('home')
    service._hotkey.next('end')
    focused = 'body'
    service._hotkey.next('ctrl-c')
    assert.deepEqual(received, ['home', 'end', 'ctrl-c'])
})
