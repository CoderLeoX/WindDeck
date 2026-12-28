import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'

// Run the production class body, not a duplicated implementation. Angular
// inputs/decorators and the base component are supplied by a small lifecycle
// double; the subscription emits synchronously, as RxJS BehaviorSubject does.
const source = readFileSync(new URL('../src/components/splitTabDropZone.component.ts', import.meta.url), 'utf8')
const body = source.slice(source.indexOf('export class SplitTabDropZoneComponent'))
    .replace('export class', 'class')
    .replace(/@(?:Input|Output)\(\)\s*/g, '')
    .replace(/@HostBinding\('[^']+'\)\s*/g, '')
class Positioning {
    dimensions = []
    subscribeUntilDestroyed (observable, callback) { observable.subscribe(callback) }
    setDimensions (...values) { this.dimensions.push(values) }
}
class EventEmitter {}
const Component = new Function('SelfPositioningComponent', 'EventEmitter',
    stripTypeScriptTypes(body, { mode: 'strip' }) + '\nreturn SplitTabDropZoneComponent')(Positioning, EventEmitter)
function fixture (initial = null) {
    let callback
    const app = { tabDragActive$: { subscribe (fn) { callback = fn; fn(initial) } } }
    const component = new Component({}, app)
    return { component, emit: tab => callback(tab) }
}
const a = {}, b = {}, outsider = {}
const relative = { type: 'relative', relativeTo: a, x: 1, y: 2, w: 3, h: 4 }
const absolute = { type: 'absolute', container: { children: [a, b] }, position: 1, x: 5, y: 6, w: 7, h: 8 }
const parent = { getAllTabs: () => [a, b] }

test('synchronous initial null before @Input assignment must not throw', () => {
    const { component } = fixture()
    assert.deepEqual(component.dimensions, [])
    assert.equal(component.isActive, false)
    component.parent = parent
    component.dropZone = relative
    component.ngOnChanges()
    assert.deepEqual(component.dimensions.at(-1), [1, 2, 3, 4])
})

test('synchronous active drag before parent/dropZone is safe and reevaluated when inputs arrive', () => {
    const { component } = fixture(outsider)
    assert.equal(component.isActive, false)
    component.dropZone = relative
    component.ngOnChanges()
    assert.equal(component.isActive, false)
    component.parent = parent
    component.ngOnChanges()
    assert.equal(component.isActive, true)
    assert.deepEqual(component.dimensions.at(-1), [1, 2, 3, 4])
})

test('drag activation preserves relative, absolute, own-parent and only-pane rules', () => {
    const { component, emit } = fixture()
    component.parent = parent
    component.dropZone = relative
    component.ngOnChanges()
    emit(a); assert.equal(component.isActive, false)
    emit(b); assert.equal(component.isActive, true)
    emit(parent); assert.equal(component.isActive, false)
    component.dropZone = absolute
    component.ngOnChanges()
    emit(b); assert.equal(component.isActive, false)
    emit(a); assert.equal(component.isActive, true)
    assert.deepEqual(component.dimensions.at(-1), [5, 6, 7, 8])
    component.parent = { getAllTabs: () => [a] }
    component.ngOnChanges()
    assert.equal(component.isActive, false)
    emit(null); assert.equal(component.isActive, false)
})

test('inputs can change while drag remains active without another emission', () => {
    const { component } = fixture(a)
    component.parent = parent
    component.dropZone = relative
    component.ngOnChanges()
    assert.equal(component.isActive, false)
    component.dropZone = absolute
    component.ngOnChanges()
    assert.equal(component.isActive, true)
    assert.deepEqual(component.dimensions.at(-1), [5, 6, 7, 8])
    component.dropZone = undefined
    component.ngOnChanges()
    assert.equal(component.isActive, false)
})
