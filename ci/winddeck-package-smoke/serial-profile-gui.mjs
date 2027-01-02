// Actual packaged renderer UI, with only the serial hardware boundary replaced.
// Import from an immutable-package smoke on a disposable Windows runner. Never
// invoke on a user workstation or claim the synthetic open is a physical test.
import assert from 'node:assert/strict'
import {contextualLogRequired,chooseEndpointPreset,assertLogExamples,profileStamp} from './context-log-native.mjs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { poll, delay, samePath } from './smoke-lib.mjs'

export const serialFixturePorts = ['COM291', 'COM292']
const fixtureKey = '__winddeckSyntheticSerialGui'
const askName = 'WD-RC6-SERIAL-ASK'
const cancelledName = 'WD-RC6-SERIAL-CANCEL'
const synthDenied = 'WD_FIXTURE_SERIAL_ACCESS_DENIED'
const synthListFailure = 'WD_FIXTURE_SERIAL_ENUMERATION_FAILED'
const js = JSON.stringify

// Serialized into the actual renderer. It must patch the same persistent C++
// binding object consumed by SerialService, with no call through to physical open.
export function installSerialFixture (key, paths, denied, listFailure) {
    if (window[key]) throw Error('A serial fixture already owns this renderer')
    const nativeRequire = window.nodeRequire || (typeof require === 'function' ? require : window.require)
    if (typeof nativeRequire !== 'function') throw Error('No runtime native module loader')
    const module = nativeRequire('@serialport/bindings-cpp')
    const binding = module.autoDetect()
    if (!binding || binding !== module.autoDetect() || typeof binding.list !== 'function' || typeof binding.open !== 'function') {
        throw Error('Unsafe or nonpersistent native serial binding object')
    }
    const descriptors = { list: Object.getOwnPropertyDescriptor(binding, 'list'), open: Object.getOwnPropertyDescriptor(binding, 'open') }
    const restore = name => {
        const d = descriptors[name]
        if (d) Object.defineProperty(binding, name, d)
        else delete binding[name]
    }
    const state = {
        mode: 'normal', listCalls: 0, pending: [], opens: [],
        // No call to original native open, even if an unexpected path appears.
        dispose () {
            if (this.pending.length) throw Error('Fixture enumeration still pending')
            restore('list')
            restore('open')
            delete window[key]
        },
        setMode (mode) {
            if (!['normal', 'hold', 'empty', 'failure'].includes(mode)) throw Error('Unknown fixture mode')
            this.mode = mode
        },
        release () {
            this.mode = 'normal'
            for (const resolve of this.pending.splice(0)) resolve(ports())
        },
    }
    const ports = () => paths.map((path, i) => ({ path, manufacturer: 'WD synthetic adapter ' + (i + 1), serialNumber: '' }))
    const rejectOpen = async options => {
        if (!paths.includes(options.path)) throw Error('Refusing unexpected serial path in synthetic fixture')
        state.opens.push({ path: options.path, baudRate: options.baudRate, dataBits: options.dataBits, stopBits: options.stopBits, parity: options.parity })
        throw Error(denied)
    }
    const list = async () => {
        ++state.listCalls
        if (state.mode === 'hold') return new Promise(resolve => state.pending.push(resolve))
        if (state.mode === 'empty') return []
        if (state.mode === 'failure') throw Error(listFailure)
        return ports()
    }
    try {
        Object.defineProperty(binding, 'open', { enumerable: descriptors.open?.enumerable ?? true, configurable: true, writable: true, value: rejectOpen })
        Object.defineProperty(binding, 'list', { enumerable: descriptors.list?.enumerable ?? true, configurable: true, writable: true, value: list })
        if (module.autoDetect().open !== rejectOpen || module.autoDetect().list !== list) throw Error('Cannot verify synthetic native boundary')
        Object.defineProperty(window, key, { value: state, configurable: true })
    } catch (error) {
        restore('list')
        restore('open')
        throw error
    }
    return true
}

function selectorText (selector, text) {
    return `[...document.querySelectorAll(${js(selector)})].find(e=>e.getClientRects().length&&e.textContent.trim()===${js(text)})`
}

async function wait (label, fn, timeout = 15000) {
    try { return await poll(fn, timeout) } catch { throw Error('Serial GUI: timed out waiting for ' + label) }
}

async function click (cdp, selector, text) {
    const expr = text === undefined ? `document.querySelector(${js(selector)})` : selectorText(selector, text)
    const point = await wait('visible enabled ' + (text ?? selector), () => cdp.eval(`(()=>{const e=${expr};if(!e||!e.getClientRects().length||e.disabled)return false;e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,hit=document.elementFromPoint(x,y);if(!hit||(!e.contains(hit)&&!hit.contains(e)))return false;return{x,y}})()`))
    await cdp.call('Input.dispatchMouseEvent', { ...point, type: 'mousePressed', button: 'left', clickCount: 1 })
    await cdp.call('Input.dispatchMouseEvent', { ...point, type: 'mouseReleased', button: 'left', clickCount: 1 })
}

async function fill (cdp, selector, value) {
    await wait('editable ' + selector, () => cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});if(!e?.getClientRects().length)return false;e.focus();e.select();return document.activeElement===e})()`))
    if (value) {
        await cdp.call('Input.insertText', { text: value })
    } else {
        await cdp.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
        await cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
    }
    await wait('input value ' + selector, () => cdp.eval(`document.querySelector(${js(selector)})?.value===${js(value)}`))
}

async function escape (cdp) {
    await cdp.call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
    await cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 })
}

async function choose (cdp, text) {
    // Title text, not accessibility labels from an internal Angular object.
    await wait('selector item ' + text, () => cdp.eval(`!!(${selectorText('selector-modal a.list-group-item .title', text)})`))
    await click(cdp, 'selector-modal a.list-group-item .title', text)
}

const device = 'ngb-modal-window input[placeholder="Ask every time"][type="text"]'
const baud = 'ngb-modal-window input[placeholder="Ask every time"][type="number"]'
const nameInput = 'ngb-modal-window input[autofocus][type="text"]'
const fixture = (cdp, expression) => cdp.eval(`(()=>{const f=window[${js(fixtureKey)}];if(!f)throw Error('Missing fixture');return ${expression}})()`)
const stats = cdp => fixture(cdp, '({calls:f.listCalls,pending:f.pending.length,opens:f.opens})')
const mode = (cdp, m) => fixture(cdp, `(f.setMode(${js(m)}), true)`)
const release = cdp => fixture(cdp, '(f.release(),true)')

async function manager (cdp) {
    await click(cdp, '.workspace-toolbar button.workspace-action', 'Sessions')
    await wait('Profiles settings', () => cdp.eval(`!!(${selectorText('h3','Profiles')})`))
}

async function beginNew (cdp, slow = false) {
    await manager(cdp)
    await click(cdp, 'button', 'New')
    await click(cdp, 'button', 'New profile')
    await wait('template selector', () => cdp.eval(`document.querySelector('selector-modal input')?.placeholder==='Select a base profile to use as a template'`))
    if (slow) await mode(cdp, 'hold')
    await choose(cdp, 'Serial connection')
    await wait('serial Device/Baud settings', () => cdp.eval(`!!document.querySelector(${js(device)})&&!!document.querySelector(${js(baud)})`))
}

async function readFields (cdp) {
    return cdp.eval(`(()=>{const d=document.querySelector(${js(device)}),b=document.querySelector(${js(baud)});return d&&b?{port:d.value,baud:b.value}:null})()`)
}

async function assertLineDefaults (cdp) {
    await click(cdp, 'ngb-modal-window a.nav-link', 'Advanced')
    const actual = await wait('advanced 8N1 controls', () => cdp.eval(`(()=>{const rows=[...document.querySelectorAll('ngb-modal-window .form-line')];const value=t=>rows.find(x=>x.querySelector('.title')?.textContent.trim()===t)?.querySelector('input,select')?.value;const d=value('Data bits'),s=value('Stop bits'),p=value('Parity');return d&&s&&p?{dataBits:d,stopBits:s,parity:p}:false})()`))
    assert.deepEqual(actual, { dataBits: '8', stopBits: '1', parity: 'none' })
    await click(cdp, 'ngb-modal-window a.nav-link', 'General')
    await wait('General controls', () => readFields(cdp))
    return actual
}

async function dismissEditor (cdp) {
    await click(cdp, 'ngb-modal-window .modal-footer button', 'Cancel')
    await wait('editor dismissed', () => cdp.eval('!document.querySelector("ngb-modal-window")'))
}

async function editSaved (cdp) {
    await manager(cdp)
    await click(cdp, '.collapse-item span.no-wrap', askName)
    await wait('saved serial settings', () => readFields(cdp))
    assert.deepEqual(await readFields(cdp), { port: '', baud: '' })
}

async function launchAsk (cdp) {
    await click(cdp, '.workspace-toolbar button.workspace-action', 'Serial')
    await choose(cdp, askName)
}

async function choosePort (cdp, path) {
    await wait('port prompt', () => cdp.eval(`document.querySelector('selector-modal input')?.placeholder==='Select a serial port'`))
    await choose(cdp, path)
    await wait('baud prompt', () => cdp.eval(`document.querySelector('selector-modal input')?.placeholder==='Baud rate'`))
}

async function closeSerial (cdp) {
    await click(cdp, 'tab-header.active .buttons button', '×')
    await wait('serial tab closes', () => cdp.eval('!document.querySelector("serial-tab")'))
}

async function visibleText (cdp, selector, text) {
    return cdp.eval(`[...document.querySelectorAll(${js(selector)})].some(e=>e.getClientRects().length&&e.textContent.includes(${js(text)}))`)
}

async function capture (cdp, evidenceDir, name) {
    if (!evidenceDir) return
    const shot = await cdp.call('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const bytes = Buffer.from(shot.data, 'base64')
    assert.ok(bytes.length > 1000 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    await writeFile(join(evidenceDir, name), bytes)
}

/** Call after normal-mode/isolated profile and artifact checks, while the
 * real packaged renderer is open. Caller owns process shutdown on failure. */
export async function verifySerialProfileGui (cdp, { configFile, evidenceDir }) {
    assert.equal(process.platform, 'win32', 'Disposable Windows only')
    assert.ok(process.env.GITHUB_ACTIONS === 'true' || process.env.ALLOW_DISPOSABLE_SMOKE === 'yes')
    const url = new URL(cdp.ws.url)
    assert.equal(url.hostname, '127.0.0.1', 'Only the existing isolated loopback CDP')
    assert.ok(configFile && samePath(dirname(configFile), await cdp.eval("require('@electron/remote').app.getPath('userData')")), 'Not the isolated fixture configuration')
    assert.match(dirname(configFile), /[\\/]data-winddeck$/i)
    const initial = await readFile(configFile, 'utf8')
    assert.ok(!initial.includes(askName) && !initial.includes(cancelledName) && serialFixturePorts.every(p=>!initial.includes(p)), 'Synthetic fixture already exists')
    await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();w.setSize(1280,800);return true})()`)
    await wait('normal workbench', () => cdp.eval('!window.safeModeReason&&!!document.querySelector(".workspace-toolbar")&&!document.querySelector("serial-tab")'))
    const eventsAtStart = cdp.events.length
    const evidence = { syntheticNativeBoundary: true, physicalSerialOpenTested: false, physicalSerialRxTxTested: false }
    assert.ok(await cdp.eval('(' + installSerialFixture.toString() + ')(' + [fixtureKey, serialFixturePorts, synthDenied, synthListFailure].map(js).join(',') + ')'))
    try {
        // Prove actual GUI enumeration uses our patched object before allowing any
        // GUI path which could attempt a serial open. The open itself always fails.
        await beginNew(cdp, true)
        await wait('actual delayed list call in editor', async()=> (await stats(cdp)).pending > 0)
        assert.deepEqual(await readFields(cdp), { port: '', baud: '' })
        await fill(cdp, device, serialFixturePorts[0])
        await fill(cdp, baud, '115200')
        assert.deepEqual(await readFields(cdp), { port: serialFixturePorts[0], baud: '115200' })
        await capture(cdp, evidenceDir, 'serial-editor-delayed.png')
        await release(cdp)
        await delay(250)
        await fill(cdp, device, serialFixturePorts[1])
        const defaults = await assertLineDefaults(cdp)
        await fill(cdp, nameInput, cancelledName)
        if(contextualLogRequired){
            await click(cdp,'ngb-modal-window a.nav-link','Logging')
            const scope='ngb-modal-window serial-log-settings'
            await chooseEndpointPreset(cdp,scope)
            const check=scope+' .form-line.flex-column input[type="checkbox"]'
            if(!await cdp.eval(`document.querySelector(${js(check)})?.checked`))await click(cdp,check)
            await fill(cdp,scope+' input[aria-label="Log timestamp format"]',profileStamp)
            evidence.contextLogSavedSerialForm={...await assertLogExamples(cdp,scope,cancelledName,serialFixturePorts[1]),trustedPreset:true,noPhysicalOpen:true}
            assert.deepEqual((await stats(cdp)).opens,[])
        }
        await dismissEditor(cdp)
        assert.ok(!(await readFile(configFile,'utf8')).includes(cancelledName), 'Cancelled new profile was saved')
        evidence.delayedEnumerationManualInput = true
        evidence.defaultLineSettings = defaults
        evidence.cancelledEditorNotSaved = true

        await beginNew(cdp)
        assert.deepEqual(await readFields(cdp), { port: '', baud: '' })
        await fill(cdp, nameInput, askName)
        await click(cdp, 'ngb-modal-window .modal-footer button', 'Save')
        await wait('Ask profile persisted', async()=> (await readFile(configFile,'utf8')).includes(askName))

        // Cancel after selecting the first COM but before choosing baud. There
        // must be no tab/native-open, and no persisted change to either Ask field.
        await launchAsk(cdp)
        await choosePort(cdp, serialFixturePorts[0])
        const cancelEventStart = cdp.events.length
        await escape(cdp)
        await wait('cancelled baud prompt closes', () => cdp.eval('!document.querySelector("selector-modal")'))
        await delay(250)
        assert.deepEqual((await stats(cdp)).opens, [])
        assert.equal(await cdp.eval('!!document.querySelector("serial-tab")'), false)
        const cancelEvents = cdp.events.slice(cancelEventStart)
        assert.ok(!cancelEvents.some(x=>/Uncaught \(in promise\)|Unhandled Promise|Error: Uncaught/i.test(x)), 'Serial selector cancellation escaped as a rejected promise')
        await editSaved(cdp)
        await dismissEditor(cdp)
        evidence.cancelAfterPortNoOpen = true

        const selections = [{ path: serialFixturePorts[0], baudRate: 115200 }, { path: serialFixturePorts[1], baudRate: 9600 }]
        for (const [i, selection] of selections.entries()) {
            await launchAsk(cdp)
            await choosePort(cdp, selection.path)
            await choose(cdp, String(selection.baudRate))
            const reached = await wait('actual native open attempted', async()=> (await stats(cdp)).opens.length === i + 1 ? (await stats(cdp)).opens[i] : false)
            assert.deepEqual(reached, { ...selection, dataBits: 8, stopBits: 1, parity: 'none' })
            await wait('actual native error rendered in terminal', ()=>visibleText(cdp,'serial-tab .xterm-rows',synthDenied))
            await wait('diagnostic open error recorded',()=>cdp.events.some(x=>x.includes('Serial open failed:')&&x.includes(synthDenied)))
            await capture(cdp,evidenceDir,'serial-synthetic-open-error-'+i+'.png')
            await closeSerial(cdp)
            await editSaved(cdp)
            await dismissEditor(cdp)
        }
        evidence.perConnectionAskChoices = (await stats(cdp)).opens
        evidence.syntheticNativeErrorsRendered = true
        evidence.savedAskFieldsUnchanged = true

        // Actual empty enumeration and actual native-list rejection are distinct
        // GUI outcomes. The product handles them; no physical binding is used.
        await mode(cdp, 'empty')
        await launchAsk(cdp)
        await wait('no serial ports notification',()=>visibleText(cdp,'.toast,.toast-message,[role="alert"]','No serial ports found'))
        await beginNew(cdp)
        assert.deepEqual(await readFields(cdp), { port: '', baud: '' })
        await fill(cdp, device, serialFixturePorts[1])
        await fill(cdp, baud, '9600')
        await dismissEditor(cdp)
        evidence.emptyEnumerationManualInput = true
        await mode(cdp, 'failure')
        await editSaved(cdp)
        await wait('Native list error in profile settings',()=>visibleText(cdp,'ngb-modal-window .text-warning',synthListFailure))
        await fill(cdp, device, serialFixturePorts[0])
        await capture(cdp,evidenceDir,'serial-editor-enumeration-failed.png')
        await dismissEditor(cdp)
        await mode(cdp, 'normal')
        await editSaved(cdp)
        await dismissEditor(cdp)

        const written = await readFile(configFile,'utf8')
        assert.ok(written.includes(askName) && !written.includes(cancelledName))
        assert.ok(serialFixturePorts.every(p=>!written.includes(p)), 'Temporary selected physical address leaked to the saved config')
        const result = await stats(cdp)
        assert.equal(result.pending,0)
        assert.equal(result.opens.length,2)
        assert.ok(result.calls>=3,'fixture did not reach actual enumeration')
        assert.ok(!cdp.events.slice(eventsAtStart).some(x=>/Cannot read properties of undefined \(reading ['"](?:map|find)['"]\)/.test(x)), 'undefined-list UI exception')
        evidence.explicitEmptyVsFailedEnumeration = true
        evidence.portSelectionNotPersisted = true
        evidence.enumerationCallCount = result.calls
        evidence.pass = true
        if (evidenceDir) await writeFile(join(evidenceDir,'serial-profile-gui.json'),JSON.stringify(evidence,null,2))
        // Restore only on success and after all serial tabs are gone. On failure,
        // retain the synthetic deny-only boundary until caller kills this process.
        assert.equal(await cdp.eval('!!document.querySelector("serial-tab")'), false)
        await fixture(cdp,'(f.dispose(),true)')
        return evidence
    } catch (error) {
        evidence.pass = false
        evidence.failure = String(error?.message ?? error).slice(0, 300)
        if (evidenceDir) {
            await capture(cdp,evidenceDir,'serial-profile-gui-failure.png').catch(()=>undefined)
            await writeFile(join(evidenceDir,'serial-profile-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)
        }
        throw error
    }
}
