import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'

test('real workbench Pug parses and has native accessible activation controls', () => {
    const source = readFileSync(new URL('../src/components/profileTree.component.pug', import.meta.url), 'utf8')
    const parsed = parseTemplate(pug.render(source, {pretty: true}), 'profileTree.component.html')
    assert.deepEqual(parsed.errors ?? [], [], parsed.errors?.map(error => error.msg).join('\n'))
    const buttons = []
    const visit = nodes => {
        for (const node of nodes) {
            if (node.name === 'button') { buttons.push(node) }
            if (node.children) { visit(node.children) }
        }
    }
    visit(parsed.nodes)
    const find = cls => buttons.find(x => x.attributes.some(a => a.name === 'class' && a.value.split(' ').includes(cls)))
    const heading = find('open-session-heading')
    const row = find('open-session-row')
    assert.ok(heading)
    assert.ok(row)
    assert.ok(heading.inputs.some(x => x.name === 'aria-expanded'))
    assert.ok(row.inputs.some(x => x.name === 'aria-current'))
    assert.ok(row.inputs.some(x => x.name === 'open-session-active'))
    assert.ok(row.outputs.some(x => x.name === 'click'))
    assert.ok(row.attributes.some(x => x.name === 'type' && x.value === 'button'))
})
