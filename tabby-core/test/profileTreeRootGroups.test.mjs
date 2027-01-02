import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { getOpenSessions, groupOpenSessions, beginOpenRootReorder, resolveOpenRootReorder } from '../src/components/profileTreeOpenSessions.ts'

const root = (title, pinned = false) => ({ title, pinned })
const pin = item => item.pinned

test('split panes remain individually navigable but group under exact root identity', () => {
    const a = root('same'), b = root('same'), c = root('same')
    const group = { leaves: [a, b], focused: b, pinned: false }
    const adapter = { leaves: r => r.leaves ?? [r], focusedLeaf: r => r.focused ?? r, isSession: r => !!r.title, title: r => r.title }
    const groups = groupOpenSessions(getOpenSessions([group, c], group, adapter))
    assert.deepEqual(groups.map(g => [g.root, g.entries.map(e => [e.tab, e.active, e.ordinal])]), [
        [group, [[a, false, 1], [b, true, 2]]], [c, [[c, false, 3]]],
    ])
})

test('root reorder snapshot accepts a visible root move without changing tab or pane topology', () => {
    const a = root('same'), b = root('hidden'), c = root('same')
    const roots = [a, b, c]
    const drag = beginOpenRootReorder(roots, a, pin)
    assert.equal(resolveOpenRootReorder(drag, roots, 2, pin), 2)
    assert.deepEqual(roots, [a, b, c])
    for (const i of [-1, 0, 3, 1.5, NaN]) { assert.equal(resolveOpenRootReorder(drag, roots, i, pin), undefined) }
    assert.equal(beginOpenRootReorder(roots, root('stale'), pin), undefined)
})

test('root reorder rejects stale order, closed/replaced roots, inserted tabs, pin changes and cross-pin drag', () => {
    const pinned = root('Pinned', true), a = root('same'), b = root('same')
    const roots = [pinned, a, b], drag = beginOpenRootReorder(roots, a, pin)
    assert.equal(resolveOpenRootReorder(drag, roots, 2, pin), 2)
    assert.equal(resolveOpenRootReorder(drag, roots, 0, pin), undefined)
    for (const stale of [[pinned, b, a], [a,b], [pinned,a,root('same')], [pinned,a,b,root('other')]]) {
        assert.equal(resolveOpenRootReorder(drag, stale, 2, pin), undefined)
    }
    b.pinned = true
    assert.equal(resolveOpenRootReorder(drag, roots, 2, pin), undefined)
    assert.equal(beginOpenRootReorder([a,a], a, pin), undefined)
})

test('actual Pug binds a non-transferring pointer-only root handle and preserves existing row activation', () => {
    const pug = readFileSync(new URL('../src/components/profileTree.component.pug', import.meta.url), 'utf8')
    const ts = readFileSync(new URL('../src/components/profileTree.component.ts', import.meta.url), 'utf8')
    assert.match(pug, /pointerdown.*startOpenRootDrag/)
    assert.match(pug, /pointerup.*finishOpenRootDrag/)
    assert.match(pug, /pointercancel.*cancelOpenRootDrag/)
    assert.match(pug, /lostpointercapture.*cancelOpenRootDrag/)
    assert.match(pug, /click.*activateOpenSession\(entry\)/)
    assert.match(ts, /handle.setPointerCapture\(event.pointerId\)/)
    assert.match(ts, /this.app.moveTabToIndex\(drag.snapshot.source, to\)/)
    const methods = ts.slice(ts.indexOf('    startOpenRootDrag'), ts.indexOf('    get profileSessionIndex'))
    assert.doesNotMatch(methods, /emitTabDrag|combineTabsInto|explodeTab|dataTransfer|\.write\(/)
})
