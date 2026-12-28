import assert from 'node:assert/strict'
import { test } from 'node:test'
import { installSerialFixture, serialFixturePorts } from './serial-profile-gui.mjs'

const key = '__serialFixtureUnitTest'
function harness (binding) {
    globalThis.window = { nodeRequire: id => {
        assert.equal(id, '@serialport/bindings-cpp')
        return { autoDetect: () => binding }
    } }
}

test('synthetic GUI fixture gates all native opens and never delegates to real binding', async () => {
    let listCalls = 0, openCalls = 0
    const native = {
        async list () { listCalls++; return [{ path: 'COM6' }] },
        async open () { openCalls++; throw Error('physical access would be unsafe') },
    }
    const original = { ...native }
    harness(native)
    try {
        assert.ok(installSerialFixture(key,serialFixturePorts,'denied','list failed'))
        const f = window[key]
        assert.deepEqual((await native.list()).map(p=>p.path),serialFixturePorts)
        f.setMode('hold')
        const pending = native.list()
        assert.equal(f.pending.length,1)
        assert.throws(()=>f.dispose(),/pending/)
        f.release()
        assert.deepEqual((await pending).map(p=>p.path),serialFixturePorts)
        f.setMode('empty')
        assert.deepEqual(await native.list(),[])
        f.setMode('failure')
        await assert.rejects(native.list(),/list failed/)
        await assert.rejects(native.open({path:'COM6'}),/unexpected serial path/)
        const options = {path:serialFixturePorts[0],baudRate:115200,dataBits:8,stopBits:1,parity:'none'}
        await assert.rejects(native.open(options),/denied/)
        assert.deepEqual(f.opens,[options])
        assert.equal(f.listCalls,4)
        assert.equal(listCalls,0)
        assert.equal(openCalls,0)
        f.dispose()
        assert.equal(native.list,original.list)
        assert.equal(native.open,original.open)
        assert.equal(window[key],undefined)
    } finally { delete globalThis.window }
})

test('fixture refuses a nonpersistent binding and a second owner without touching physical APIs', () => {
    globalThis.window = { nodeRequire: () => ({ autoDetect: () => ({list(){},open(){}}) }) }
    try { assert.throws(()=>installSerialFixture(key,serialFixturePorts,'denied','failed'),/nonpersistent/) }
    finally { delete globalThis.window }
    const native = { list(){},open(){} }
    harness(native)
    try {
        installSerialFixture(key,serialFixturePorts,'denied','failed')
        assert.throws(()=>installSerialFixture(key,serialFixturePorts,'denied','failed'),/already owns/)
        window[key].dispose()
    } finally { delete globalThis.window }
})

test('failed boundary installation restores the original methods, never opens physical hardware', () => {
    const originalOpen = () => { throw Error('must never be called') }
    const originalList = () => { throw Error('must never be called') }
    const binding = { open: originalOpen }
    Object.defineProperty(binding,'list',{value:originalList,configurable:false,writable:false})
    harness(binding)
    try {
        assert.throws(()=>installSerialFixture(key,serialFixturePorts,'denied','failed'))
        assert.equal(binding.open,originalOpen)
        assert.equal(binding.list,originalList)
        assert.equal(window[key],undefined)
    } finally { delete globalThis.window }
})
