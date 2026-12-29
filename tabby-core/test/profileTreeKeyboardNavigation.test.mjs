import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import * as sass from 'sass'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('../src/components/profileTree.component.ts')
const ast = ts.createSourceFile('profileTree.component.ts', source, ts.ScriptTarget.Latest, true)
let member
function visit (node) {
    if (ts.isMethodDeclaration(node) && node.name.getText(ast) === 'navigateTree') { member = node.getText(ast) }
    ts.forEachChild(node, visit)
}
visit(ast)
assert.ok(member)
const actual = ts.transpileModule('class Actual { ' + member + ' }; return Actual', {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText

function fixture () {
    const document = { activeElement: null }
    const calls = []
    const groups = { root: { collapsed: false }, nested: { collapsed: false }, empty: { collapsed: true } }
    const rows = ['root:0', 'ssh:1', 'nested:1', 'serial:2', 'empty:0'].map(entry => {
        const [name, depth] = entry.split(':')
        return {
            name, dataset: { treeDepth: depth },
            focus () { document.activeElement = this; calls.push(['focus', name]) },
            closest (selector) { assert.equal(selector, '.profile-tree-container'); return container },
        }
    })
    const container = { querySelectorAll: () => rows.filter(row => {
        if (row.name === 'ssh' || row.name === 'nested') { return !groups.root.collapsed }
        if (row.name === 'serial') { return !groups.root.collapsed && !groups.nested.collapsed }
        return true
    }) }
    const Actual = new Function('document', actual)(document)
    const tree = new Actual()
    tree.isWindowsProfileTree = true
    tree.toggleGroupCollapse = group => { group.collapsed = !group.collapsed; calls.push(['collapse', group.collapsed]) }
    tree.launchProfile = () => assert.fail('navigation must not launch')
    const select = name => { document.activeElement = rows.find(x => x.name === name) }
    const send = (key, overrides={}) => {
        const row = document.activeElement
        const event = { key, type:'keydown', currentTarget:row, preventDefault(){ calls.push(['prevent']) }, stopPropagation(){ calls.push(['stop']) }, ...overrides }
        tree.navigateTree(event, groups[row?.name])
        return document.activeElement?.name
    }
    return { document, tree, groups, rows, calls, select, send }
}

test('actual source navigates visible rows and bounded edges; no opening or global event', () => {
    const f = fixture()
    f.select('root')
    assert.equal(f.send('ArrowUp'),'root')
    assert.equal(f.send('ArrowDown'),'ssh')
    assert.equal(f.send('ArrowDown'),'nested')
    assert.equal(f.send('ArrowDown'),'serial')
    assert.equal(f.send('End'),'empty')
    assert.equal(f.send('ArrowDown'),'empty')
    assert.equal(f.send('Home'),'root')
    assert.equal(f.send('ArrowRight'),'ssh')
})

test('actual source expands and collapses current group; moves to direct child and nearest parent', () => {
    const f = fixture()
    f.select('serial')
    assert.equal(f.send('ArrowLeft'),'nested')
    assert.equal(f.send('ArrowLeft'),'nested')
    assert.equal(f.groups.nested.collapsed,true)
    assert.equal(f.send('ArrowLeft'),'root')
    assert.equal(f.send('ArrowLeft'),'root')
    assert.equal(f.groups.root.collapsed,true)
    assert.equal(f.send('ArrowDown'),'empty') // hidden descendants skipped
    assert.equal(f.send('ArrowRight'),'empty')
    assert.equal(f.groups.empty.collapsed,false)
    assert.equal(f.send('ArrowLeft'),'empty')
    assert.equal(f.groups.empty.collapsed,true)
    assert.equal(f.send('Home'),'root')
    assert.equal(f.send('ArrowRight'),'root')
    assert.equal(f.groups.root.collapsed,false)
    assert.equal(f.send('ArrowRight'),'ssh')
    assert.equal(f.send('ArrowDown'),'nested')
    assert.equal(f.send('ArrowRight'),'nested')
    assert.equal(f.groups.nested.collapsed,false)
    assert.equal(f.send('ArrowRight'),'serial')
})

test('actual source ignores IME/modifiers/stale focus/other keys and non-Windows; stops keyup without movement', () => {
    const f = fixture()
    f.select('ssh')
    for(const override of [{isComposing:true},{ctrlKey:true},{altKey:true},{metaKey:true},{shiftKey:true},{defaultPrevented:true},{currentTarget:f.rows[0]}]) {
        assert.equal(f.send('ArrowDown',override),'ssh')
        assert.equal(f.calls.length,0)
    }
    assert.equal(f.send('Enter'),'ssh')
    assert.equal(f.send('Tab'),'ssh')
    assert.equal(f.calls.length,0)
    assert.equal(f.send('ArrowDown',{type:'keyup'}),'ssh')
    assert.deepEqual(f.calls,[['prevent'],['stop']])
    f.calls.length = 0
    f.tree.isWindowsProfileTree = false
    assert.equal(f.send('ArrowDown'),'ssh')
    assert.equal(f.calls.length,0)
    f.tree.isWindowsProfileTree = true
    f.tree.profileTreeDestroyed = true
    assert.equal(f.send('ArrowDown'),'ssh')
    assert.equal(f.calls.length,0)
})

test('actual Pug compiles and keyboard handlers are scoped to tree anchors with depth and group expansion', () => {
    const parsed = parseTemplate(pug.render(read('../src/components/profileTree.component.pug')), 'profileTree')
    assert.deepEqual(parsed.errors ?? [], [])
    const elements = []
    function visitNodes (nodes) {
        for (const node of nodes) {
            if (node.name) { elements.push(node) }
            if (node.children) { visitNodes(node.children) }
        }
    }
    visitNodes(parsed.nodes)
    const bound = elements.filter(node => node.outputs?.some(x => x.handler?.source?.includes('navigateTree(')))
    assert.equal(bound.length,2)
    for (const row of bound) {
        assert.equal(row.name,'a')
        assert.ok(row.attributes.some(x=>x.name==='class'&&x.value.includes('tree-item')))
        assert.ok(row.inputs.some(x=>x.name==='data-tree-depth'))
        assert.ok(row.outputs.some(x=>x.name==='keydown'))
        assert.ok(row.outputs.some(x=>x.name==='keyup'))
    }
    const group = bound.find(row => row.inputs.some(x=>x.name==='aria-expanded'))
    assert.ok(group)
    const profile = bound.find(row=>row!==group)
    assert.ok(profile.outputs.some(x=>x.name==='dblclick'))
    assert.ok(profile.outputs.some(x=>x.name==='keydown.enter'))
    const styles = sass.compileString(read('../src/components/profileTree.component.scss')).css
    assert.match(styles,/\.tree-item:focus-visible/)
})
