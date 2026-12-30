import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import pug from 'pug'
import { Interpolation, LiteralPrimitive, parseTemplate } from '@angular/compiler'

const text = 'Use {profile}, {port}, {date} and {session}. Date is mandatory; files never overwrite existing logs.'

test('real serial recording Pug template compiles and preserves filename tokens literally', () => {
    const source = readFileSync(new URL('../src/components/serialLogSettings.component.pug', import.meta.url), 'utf8')
    const html = pug.render(source, { pretty: true })
    const result = parseTemplate(html, 'serialLogSettings.component.html')
    assert.deepEqual(result.errors ?? [], [], result.errors?.map(error => error.msg).join('\n'))

    const literals = []
    const visit = nodes => {
        for (const node of nodes) {
            const ast = node.value?.ast
            if (ast instanceof Interpolation) {
                for (const expression of ast.expressions) {
                    if (expression instanceof LiteralPrimitive) {
                        literals.push(expression.value)
                    }
                }
            }
            if (node.children) {
                visit(node.children)
            }
        }
    }
    visit(result.nodes)
    assert.deepEqual(literals.filter(value => value === text), [text])
})

test('normal startup marker follows the normal bootstrap and never the fallback', () => {
    const source = readFileSync(new URL('../../app/src/entry.ts', import.meta.url), 'utf8')
    const marker = "console.info('TABBY_NORMAL_BOOTSTRAP_COMPLETE')"
    assert.equal(source.split(marker).length - 1, 1)
    assert.match(source, /await bootstrap\(bootstrapData, plugins\)\s+console\.info\('TABBY_NORMAL_BOOTSTRAP_COMPLETE'\)\s+\} catch /)
})

test('size-limit control uses numeric input and explains raw vs sidecar/default behavior', () => {
    const source = readFileSync(new URL('../src/components/serialLogSettings.component.pug', import.meta.url), 'utf8')
    const html = pug.render(source, { pretty: true })
    const result = parseTemplate(html, 'serialLogSettings.component.html')
    assert.deepEqual(result.errors ?? [], [], result.errors?.map(error => error.msg).join('\n'))
    assert.match(html, /type="number" min="0" max="4096" step="1"[^>]*config.maxFileSizeMiB/)
    assert.match(html, /0 disables size splitting. Midnight splitting always applies. Timestamped text may be larger. Changes apply next recording./)
})

test('all three logging settings views compile and expose configurable timestamp format and filename example',()=>{
    for(const p of ['../src/components/serialLogSettings.component.pug','../../tabby-ssh/src/components/sshTab.component.pug','../../tabby-ssh/src/components/sshProfileSettings.component.pug']){
        const source=readFileSync(new URL(p,import.meta.url),'utf8')
        const html=pug.render(source.split('\nsftp-panel.')[0],{pretty:true})
        const result=parseTemplate(html,p)
        assert.deepEqual(result.errors ?? [],[],result.errors?.map(e=>e.msg).join('\n'))
        assert.match(html,/aria-label="Log timestamp format"/)
        assert.match(html,/aria-label="Log file name pattern"/)
        assert.match(html,/logFilenameExample/)
        assert.match(html,/logTimestampExample/)
    }
})

test('format presets are real narrow-layout selectors, use the existing field setters, and reset to a neutral selection',()=>{
    for(const p of ['../src/components/serialLogSettings.component.pug','../../tabby-ssh/src/components/sshTab.component.pug','../../tabby-ssh/src/components/sshProfileSettings.component.pug']){
        const source=readFileSync(new URL(p,import.meta.url),'utf8')
        const html=pug.render(source.split('\nsftp-panel.')[0],{pretty:true})
        const result=parseTemplate(html,p)
        assert.deepEqual(result.errors ?? [],[],result.errors?.map(e=>e.msg).join('\n'))
        assert.match(html,/<select[^>]*#filenamePreset=""[^>]*aria-label="Log file name preset"/)
        assert.match(html,/<select[^>]*#timestampPreset=""[^>]*aria-label="Log timestamp preset"/)
        assert.match(html,/filenamePreset.value = &quot;&quot;/)
        assert.match(html,/timestampPreset.value = &quot;&quot;/)
        assert.match(html,/flex-wrap/)
    }
})
