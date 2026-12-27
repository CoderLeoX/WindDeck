import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'

const compile = source => {
    const url = new URL(source, import.meta.url)
    const html = pug.render(readFileSync(url,'utf8'),{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')})
    const result=parseTemplate(html,source)
    assert.deepEqual(result.errors ?? [],[],result.errors?.map(x=>x.msg).join('\n'))
    return result.nodes
}
const elements = nodes => nodes.flatMap(node=>[...(node.name?[node]:[]),...elements(node.children??[])])
const withClass = (nodes, cls) => elements(nodes).find(node=>node.attributes?.some(a=>a.name==='class'&&a.value.split(' ').includes(cls)))

test('actual app root Pug compiles a footer outside the orientation-specific window', () => {
    const nodes=compile('../src/components/appRoot.component.pug')
    const footer=withClass(nodes,'workspace-session-status')
    assert.equal(footer?.name,'footer')
    const window=withClass(nodes,'window')
    assert.ok(window)
    assert.equal(withClass(window.children,'workspace-session-status'),undefined)
    assert.ok(withClass(footer.children,'workspace-session-state'))
    assert.ok(withClass(footer.children,'workspace-session-live'))
    assert.equal(elements(footer.children).some(node=>node.outputs?.length),false)
})

test('actual settings Pug compiles the Windows status visibility preference', () => {
    const nodes=compile('../../tabby-settings/src/components/windowSettingsTab.component.pug')
    assert.ok(elements(nodes).some(node=>node.name==='toggle'&&node.inputs?.some(input=>input.name==='ngModel'&&input.value?.source==='config.store.showSessionStatusBar')))
})
