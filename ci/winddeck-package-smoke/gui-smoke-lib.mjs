import assert from 'node:assert/strict'
import { poll } from './smoke-lib.mjs'

const js = JSON.stringify
// Click only actual rendered UI controls; no Angular services or internal
// component methods are called by the acceptance driver.
async function clickText (cdp, selector, text) {
    return poll(() => cdp.eval(`(()=>{const el=[...document.querySelectorAll(${js(selector)})].find(x=>x.getClientRects().length&&x.textContent.trim()===${js(text)});if(!el)return false;el.click();return true})()`),15000)
}
async function fill (cdp, selector, value) {
    await poll(() => cdp.eval(`(()=>{const el=document.querySelector(${js(selector)});if(!el||!el.getClientRects().length)return false;el.focus();return document.activeElement===el})()`),15000)
    await cdp.call('Input.insertText',{text:value})
}
async function openSelector (cdp) {
    // The desktop runner can have a small default window; increase viewport
    // to the same normal desktop size as the target, without altering app state.
    await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();w.setSize(1280,800);return true})()`)
    const clicked = await cdp.eval(`(()=>{for(const selector of ['profile-tree button','start-page a']){const el=[...document.querySelectorAll(selector)].find(x=>x.getClientRects().length&&['Quick connect','Profiles & connections'].includes(x.textContent.trim()));if(el){el.click();return true}}return false})()`)
    if(!clicked) {
        // Real desktop shortcut for Profiles & connections; no direct calls
        // to command/provider internals. Small/empty windows can use it too.
        const key={key:'E',code:'KeyE',windowsVirtualKeyCode:69,nativeVirtualKeyCode:69,modifiers:10}
        await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',...key})
        await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',...key})
    }
    console.error('WINDDECK_GUI_SELECTOR_ENTRY '+(clicked?'visible-button':'desktop-hotkey'))
    await poll(() => cdp.eval(`!!document.querySelector('selector-modal input.form-control')`),15000)
}
export async function openGuiSsh (cdp, {info, user, password, portPaths}) {
    console.error('WINDDECK_GUI_PHASE open-selector')
    await openSelector(cdp)
    console.error('WINDDECK_GUI_PHASE check-serial-list')
    // Built-in rows are created via ProfilesService -> SerialProfilesService ->
    // SerialService.listPorts. Unlike native require(), this proves GUI routing.
    const guiSerialCount = await poll(() => cdp.eval(`(()=>{const rows=[...document.querySelectorAll('selector-modal a.list-group-item')];if(!rows.length)return false;const paths=${js(portPaths.map(x=>x.toUpperCase()))};const shown=rows.map(r=>r.querySelector('.description')?.textContent.trim().toUpperCase());return paths.every(p=>shown.includes(p))?{count:paths.length}:false})()`),15000)
    assert.equal(guiSerialCount.count,portPaths.length)
    console.error('WINDDECK_GUI_PHASE fill-quick-connect')
    await fill(cdp,'selector-modal input.form-control',user+'@127.0.0.1:'+info.port)
    console.error('WINDDECK_GUI_PHASE choose-ssh')
    // Explicit provider choice; pressing Enter may select the default provider.
    await poll(() => cdp.eval(`(()=>{const row=[...document.querySelectorAll('selector-modal a.list-group-item')].find(x=>x.getClientRects().length&&x.querySelector('.description')?.textContent.trim()==='(SSH)'&&x.querySelector('.title')?.textContent.includes('127.0.0.1'));if(!row)return false;row.click();return true})()`),15000)
    console.error('WINDDECK_GUI_PHASE verify-hostkey')
    // The peer is isolated loopback and has a fresh generated key. Compare the
    // exact displayed digest before accepting; no prepopulated known-host data.
    await poll(() => cdp.eval(`(()=>{const modal=[...document.querySelectorAll('ngb-modal-window')].find(x=>x.textContent.includes('Host key verification'));return !!modal&&[...modal.querySelectorAll('code')].some(x=>x.textContent.trim()===${js(info.digest)})})()`),20000)
    await clickText(cdp,'ngb-modal-window button','Accept just this once')
    console.error('WINDDECK_GUI_PHASE password-prompt')
    await fill(cdp,'ngb-modal-window input[type=password]',password)
    await clickText(cdp,'ngb-modal-window button','OK')
    console.error('WINDDECK_GUI_PHASE submitted-password')
    return {serialGuiEnumerationPassed:true,serialGuiPortCount:guiSerialCount.count,serialPhysicalOpenTested:false,sshGuiQuickConnect:true,sshHostKeyPrompt:true,sshPasswordPrompt:true}
}
export async function waitRenderedText (cdp, text) {
    // The fixture disables GPU so xterm uses the actual visible DOM renderer.
    await poll(() => cdp.eval(`(()=>[...document.querySelectorAll('ssh-tab .xterm-rows')].some(el=>el.getClientRects().length&&el.textContent.includes(${js(text)})))()`),15000)
}
export function layoutErrorCount (events) {
    return events.filter(x=>/Cannot read properties of undefined \(reading ['"]x['"]\)|SplitTabDropZoneComponent\.layout/.test(x)).length
}
