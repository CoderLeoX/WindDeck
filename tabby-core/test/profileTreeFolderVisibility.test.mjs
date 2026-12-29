import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('../src/components/profileTree.component.ts')
const ast = ts.createSourceFile('profileTree.component.ts', source, ts.ScriptTarget.Latest, true)
const names = new Set(['readProfileGroupCollapse', 'persistProfileGroupCollapse', 'saveProfileGroupCollapse', 'toggleGroupCollapse', 'canChangeAllGroups', 'setAllGroupsCollapsed'])
const members = []
function visit(node) {
    if ((ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node)) && names.has(node.name.getText(ast))) {
        members.push(node.getText(ast))
    }
    ts.forEachChild(node, visit)
}
visit(ast)
assert.equal(members.length, names.size)
const actual = ts.transpileModule('class Actual { ' + members.join('\n') + ' }; return Actual', {
    compilerOptions: { target: ts.ScriptTarget.ES2020 },
}).outputText
function fixture(stored) {
    let value = stored
    let saves = 0
    const window = { localStorage: {get profileGroupCollapsed() { return value }, set profileGroupCollapsed(v) { value = v; saves++ }} }
    const tree = new (new Function('window', actual)(window))()
    const nested = {id: 'nested', collapsed: false}
    const root = {id: 'root', collapsed: true, children: [nested]}
    tree.profileGroups = [root, nested, {id: 'ungrouped', collapsed: false}]
    tree.rootGroups = [root]
    tree.isWindowsProfileTree = true
    tree.filter = ''
    tree.openSessionsCollapsed = false
    tree.launchProfile = () => assert.fail('must not connect')
    return {tree, root, nested, window, saves: () => saves, stored: () => JSON.parse(value)}
}
test('collapse and expand all persisted exactly once, including hidden nested folders; leaves live sessions untouched', () => {
    const f = fixture('{"previous":true}')
    assert.equal(f.tree.canChangeAllGroups, true)
    f.tree.setAllGroupsCollapsed(true)
    assert.deepEqual(f.tree.profileGroups.map(x=>x.collapsed),[true,true,true])
    assert.deepEqual(f.stored(), {previous:true,root:true,nested:true,ungrouped:true})
    assert.equal(f.saves(),1)
    f.tree.setAllGroupsCollapsed(false)
    assert.deepEqual(f.tree.profileGroups.map(x=>x.collapsed),[false,false,false])
    assert.deepEqual(f.stored(), {previous:true,root:false,nested:false,ungrouped:false})
    assert.equal(f.saves(),2)
    assert.equal(f.tree.openSessionsCollapsed,false)
})
test('disabled during search, on non-Windows and stale/destroyed instance', () => {
    const f = fixture('{}')
    for(const state of [{filter:'needle'}, {filter:'',isWindowsProfileTree:false}, {isWindowsProfileTree:true,profileTreeDestroyed:true}]) {
        Object.assign(f.tree,state)
        assert.equal(f.tree.canChangeAllGroups,false)
        f.tree.setAllGroupsCollapsed(true)
    }
    assert.equal(f.saves(),0)
    assert.equal(f.nested.collapsed,false)
})
test('corrupted or legacy invalid preferences cannot disable tree or poison keys', () => {
    for(const raw of ['{','null','[]','123','"text"','{"root":"true","nested":true,"__proto__":true}']) {
        const f=fixture(raw)
        const values=f.tree.readProfileGroupCollapse()
        assert.equal(Object.getPrototypeOf(values),null)
        assert.notEqual(values.root,'true')
        f.tree.toggleGroupCollapse(f.nested)
        assert.equal(f.stored().nested,true)
    }
})
test('best effort persistence when storage unavailable', () => {
    const f=fixture('{}')
    Object.defineProperty(f.window,'localStorage',{get(){throw Error('unavailable')}})
    f.tree.setAllGroupsCollapsed(true)
    assert.equal(f.nested.collapsed,true)
})
test('actual Pug parses; toolbar has two accessible buttons and disabled search guard', () => {
    const parsed=parseTemplate(pug.render(read('../src/components/profileTree.component.pug')),'tree')
    assert.deepEqual(parsed.errors??[],[])
    const matches=[]
    function visit(nodes) { for(const node of nodes) {
        if(node.outputs?.some(x=>x.handler?.source?.includes('setAllGroupsCollapsed('))) matches.push(node)
        if(node.children) visit(node.children)
    }}
    visit(parsed.nodes)
    assert.equal(matches.length,2)
    for (const button of matches) {
        assert.equal(button.name,'button')
        assert.ok(button.inputs.some(x=>x.name==='disabled'))
        assert.ok(button.inputs.some(x=>x.name==='aria-label'))
    }
})
