import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getOpenSessions, selectOpenSession } from '../src/components/profileTreeOpenSessions.ts'

const leaf = (title, profile = 'test') => ({title, profile})
const split = (...leaves) => ({leaves, focused: leaves[0] ?? null})
const adapter = {
    leaves: root => root.leaves ?? [root],
    focusedLeaf: root => root.leaves ? root.focused : root,
    isSession: tab => !!tab.profile,
    title: tab => tab.title,
}
const snapshot = (roots, active = null) => getOpenSessions(roots, active, adapter)
const click = (getRoots, tab, calls) => selectOpenSession(getRoots, tab, adapter,
    root => calls.push(['select', root]), (root, child) => calls.push(['focus', root, child]))
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')

test('empty workbench and non-session tabs have no open session entries', () => {
    assert.deepEqual(snapshot([]), [])
    assert.deepEqual(snapshot([leaf('Settings', null), leaf('Welcome', null)]), [])
})

test('open and active are independent: only the exact active root is current', () => {
    const a = leaf('serial'), b = leaf('SSH')
    const rows = snapshot([a,b], b)
    assert.deepEqual(rows.map(x => [x.tab,x.active]), [[a,false],[b,true]])
    assert.equal(snapshot([a,b]).some(x => x.active),false)
})

test('same profile and duplicate title preserve separate object identity and ordinal', () => {
    const a = leaf('build','same'), b = leaf('build','same'), c = leaf('build','other')
    const rows = snapshot([a,b,c],b)
    assert.deepEqual(rows.map(x => [x.tab,x.ordinal,x.duplicateCount,x.active]), [[a,1,3,false],[b,2,3,true],[c,3,3,false]])
    const calls=[]
    assert.equal(click(() => [a,b,c],c,calls),true)
    assert.deepEqual(calls,[['select',c]])
})

test('active split pane determined by native focused leaf, not all open children', () => {
    const a=leaf('serial'), b=leaf('build'), c=leaf('other')
    const group=split(a,b)
    group.focused=b
    assert.deepEqual(snapshot([group,c],group).map(x=>[x.root,x.tab,x.active]),[[group,a,false],[group,b,true],[c,c,false]])
    group.focused=a
    assert.equal(snapshot([group,c],group).find(x=>x.active).tab,a)
    group.focused=null
    assert.equal(snapshot([group,c],group).some(x=>x.active),false)
})

test('selecting a split leaf switches parent then focuses exact child', () => {
    const a=leaf('serial'), b=leaf('build'), group=split(a,b), calls=[]
    assert.equal(click(()=>[group],b,calls),true)
    assert.deepEqual(calls,[['select',group],['focus',group,b]])
})

test('detached stale row never reopens a connection or targets a replacement', () => {
    const old=leaf('COM'), fresh=leaf('COM'), calls=[]
    assert.equal(click(()=>[fresh],old,calls),false)
    assert.deepEqual(calls,[])
    assert.equal(snapshot([fresh]).length,1)
})

test('a dragged pane resolves its new root at the click boundary', () => {
    const pane=leaf('COM'), old=split(pane), current=split(pane), calls=[]
    assert.equal(snapshot([old],old)[0].root,old)
    assert.equal(click(()=>[current],pane,calls),true)
    assert.deepEqual(calls,[['select',current],['focus',current,pane]])
})

test('a row removed synchronously while selecting root does not focus a destroyed child', () => {
    const pane=leaf('COM'), root=split(pane), calls=[]
    let roots=[root]
    assert.equal(selectOpenSession(()=>roots,pane,adapter,x=>{calls.push(x);roots=[]},()=>{assert.fail('stale focus')}),true)
    assert.deepEqual(calls,[root])
})

test('duplicate transient leaf references do not yield duplicate buttons', () => {
    const pane=leaf('COM'), a=split(pane), b=split(pane)
    assert.equal(snapshot([a,b],a).length,1)
})

test('title changes and close events rebuild order from existing identities', () => {
    const a=leaf('same'), b=leaf('same'), c=leaf('other')
    const roots=[a,b,c]
    assert.equal(snapshot(roots)[1].duplicateCount,2)
    b.title='new title'
    roots.shift()
    assert.deepEqual(snapshot(roots,c).map(x=>[x.title,x.duplicateCount,x.active]),[['new title',1,false],['other',1,true]])
})

test('1,000 existing session identities remain individually navigable', () => {
    const leaves=Array.from({length:1000},()=>leaf('COM'))
    const rows=snapshot(leaves,leaves[999])
    assert.equal(rows.length,1000)
    assert.equal(rows[999].ordinal,1000)
    assert.equal(rows[999].duplicateCount,1000)
    assert.equal(rows[999].active,true)
    assert.equal(new Set(rows.map(x=>x.tab)).size,1000)
})

test('component is Windows-gated, tracks identity and preserves the original launch gesture', () => {
    const source=read('../src/components/profileTree.component.ts')
    const template=read('../src/components/profileTree.component.pug')
    const styles=read('../src/components/profileTree.component.scss')
    assert.match(source,/this\.isWindowsProfileTree && !this\.profileTreeDestroyed/)
    assert.match(source,/selectOpenSession\(\(\) => this\.app\.tabs, entry\.tab/)
    assert.match(source,/root => this\.app\.selectTab\(root\)/)
    assert.match(source,/root instanceof SplitTabComponent\) \{ root\.focus\(leaf\) \}/)
    assert.match(source,/return entry\.tab/)
    assert.match(template,/\(dblclick\)='launchProfile\(profile\)'/)
    assert.match(template,/\(click\)='activateOpenSession\(entry\)'/)
    assert.match(template,/\[attr\.aria-current\]='entry\.active \? "true" : null'/)
    assert.match(template,/trackBy: trackOpenSession/)
    assert.match(styles,/background-color: var\(--theme-secondary\)/)
    assert.match(styles,/text-overflow: ellipsis/)
})
