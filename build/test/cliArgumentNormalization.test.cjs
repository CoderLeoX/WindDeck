const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { createRequire } = require('node:module')
const { resolve } = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')

// Use the real source parser and the app's locked yargs, not a parser mock.
const appRequire = createRequire(resolve(__dirname, '../../app/package.json'))
const source = readFileSync(resolve(__dirname, '../../app/lib/cli.ts'), 'utf8')
const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    reportDiagnostics: true,
})
assert.deepEqual(diagnostics?.filter(x => x.category === ts.DiagnosticCategory.Error) ?? [], [])
function loadParser(platform) {
    const m = { exports: {} }
    new Function('require', 'module', 'exports', 'process', outputText)(name => {
        if (name === 'electron') return { app: { getVersion: () => '0.1.0-rc.7' } }
        return appRequire(name)
    }, m, m.exports, { platform })
    return m.exports.parseArgs
}
const parseArgs = loadParser('win32')
const parseLinux = loadParser('linux')
const exe = 'D:/WindDeck/WindDeck.exe'
const cwd = 'D:/synthetic'
const parse = (...args) => parseArgs([exe, ...args], cwd, true)
const assertPaste = (result, text) => {
    assert.deepEqual(result._, ['paste'])
    assert.equal(result.text, text)
}

test('normal packaged and development command line still preserves exact paste text', () => {
    assertPaste(parse('paste', 'a b'), 'a b')
    assertPaste(parseArgs(['node.exe', 'electron-entry.js', 'paste', 'two words'], cwd), 'two words')
    assertPaste(parse('paste', 'payload --disable-gpu'), 'payload --disable-gpu')
    // Explicit source ID value on a normal first invocation is unchanged,
    // even when its value happens to equal a public CLI command.
    const first = parseArgs([exe, '--source-app-id', 'paste', 'profile', 'ordinary profile'], cwd)
    assert.equal(first.sourceAppId, 'paste')
    assert.deepEqual(first._, ['profile'])
    assert.equal(first.profileName, 'ordinary profile')
    const linux = parseLinux([exe, '--source-app-id', 'paste', 'profile', 'ordinary profile'], cwd, true)
    assert.equal(linux.sourceAppId, 'paste')
    assert.equal(linux.profileName, 'ordinary profile')
})
test('only the Windows second-instance injected source app ID cannot consume paste command', () => {
    const forward = readFileSync(resolve(__dirname, '../../app/lib/window.ts'), 'utf8')
    assert.match(forward, /parseArgs\(argv, cwd, secondInstance\)/)
    for (const prefix of [['--source-app-id'], ['--hidden', '--source-app-id']]) {
        const argv = [exe, ...prefix, 'paste', 'synthetic text']
        assertPaste(parseArgs(argv, cwd, true), 'synthetic text')
        assert.deepEqual(argv, [exe, ...prefix, 'paste', 'synthetic text'])
        assertPaste(parseArgs(['node.exe', 'electron-entry.js', ...prefix, 'paste', 'synthetic text'], cwd, true), 'synthetic text')
    }
})
test('mixed Chromium valued switches, negated runtime switch and user boolean flags are preserved', () => {
    // The actual packaged second-instance negative had source-app-id="paste"
    // and lost the public command after the following runtime switch prefix.
    const actual = parse('--allow-file-access-from-files', '--disable-gpu', '--disable-http-cache',
        '--lang=EN', '--max-active-webgl-contexts=9000', '--source-app-id', 'paste', 'exact payload')
    assertPaste(actual, 'exact payload')
    assert.equal(actual.sourceAppId, '')
    const result = parse('--allow-file-access-from-files', '--lang=EN', '--max-active-webgl-contexts=9000',
        '--no-sandbox', '--disable-gpu=false', '--source-app-id=synthetic-app', '--hidden', '--debug', 'paste', 'exact payload')
    assertPaste(result, 'exact payload')
    assert.equal(result.lang, 'EN')
    assert.equal(result.maxActiveWebglContexts, 9000)
    assert.equal(result.sandbox, false)
    assert.equal(result.disableGpu, 'false')
    assert.equal(result.sourceAppId, 'synthetic-app')
    const separatedValue = parse('--source-app-id', 'synthetic-app', 'paste', 'payload')
    assertPaste(separatedValue, 'payload')
    assert.equal(separatedValue.sourceAppId, 'synthetic-app')
    assert.equal(result.hidden, true)
    assert.equal(result.debug, true)
})
test('unknown prefix options retain delimiter and values instead of absorbing a CLI command after known flags', () => {
    const result = parse('--user-unknown=kept', '--unknown-bare', '--source-app-id', 'paste', 'payload')
    assertPaste(result, 'payload')
    assert.equal(result.userUnknown, 'kept')
    assert.equal(result.unknownBare, true)
    const unsupported = parse('--not-a-runtime-switch', 'paste', 'payload')
    assert.deepEqual(unsupported._, ['payload'])
    assert.equal(unsupported.notARuntimeSwitch, 'paste')
})
test('post-command flags, separator and a user text equal to a runtime switch are not normalized', () => {
    const exact = parse('--source-app-id', 'paste', '--text=--source-app-id')
    assertPaste(exact, '--source-app-id')
    assert.equal(exact.sourceAppId, '')
    const postCommand = parse('paste', 'payload', '--source-app-id')
    assertPaste(postCommand, 'payload')
    assert.equal(postCommand.sourceAppId, true)
    const afterSeparator = parse('--source-app-id', '--', 'paste', '--source-app-id')
    assert.deepEqual(afterSeparator._, ['paste', '--source-app-id'])
    assert.equal(afterSeparator.sourceAppId, true)
})
test('other public CLI commands, escape flag and existing options remain supported', () => {
    assert.equal(parse('--source-app-id', 'profile', 'Example profile').profileName, 'Example profile')
    assert.deepEqual(parse('--source-app-id', 'profile', 'Example profile')._, ['profile'])
    const paste = parse('--source-app-id', 'paste', '-e', 'payload')
    assertPaste(paste, 'payload')
    assert.equal(paste.escape, true)
    const hidden = parse('--hidden=false', '--source-app-id', 'paste', 'payload')
    assertPaste(hidden, 'payload')
    assert.equal(hidden.hidden, false)
})
