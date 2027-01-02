// Test-only helper for an explicitly requested future exact package fixture.
// Never opens a real serial port, mutates a user's config or sends terminal keys.
import assert from 'node:assert/strict'
import {poll,delay} from './smoke-lib.mjs'
const js=JSON.stringify
export const contextualLogRequired=process.env.WINDDECK_REQUIRE_CONTEXT_LOG_FORMAT==='1'
export const endpointPattern='{port}_%Y-%m-%d_%H-%M-%S'
export const profileStamp='[%n] %v'
const wait=(fn)=>poll(fn,10000,100)
function token(s){return s.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,48)||'session'}
export async function assertLogExamples(cdp,scope,profile,endpoint,pattern=endpointPattern,stamp=profileStamp){
    const filename=pattern===endpointPattern
        ?token(endpoint)+'_2026-12-30_12-34-56'
        :token(profile)+'_2026-12-30'
    const expectedFilename='Example (sample date/ID): '+filename+'-0123456789abcdef-0001.raw'
    const expectedTimestamp=stamp===profileStamp?'Example (sample date): ['+token(profile)+'] Sample RX':'Example (sample date): [2026-12-30 12:34:56.789] Sample RX'
    const result=await cdp.eval(`(()=>{const p=document.querySelector(${js(scope)});if(!p)return null;const lines=[...p.querySelectorAll('.small')].map(x=>x.textContent.trim());return {filename:lines.find(x=>x.startsWith('Example (sample date/ID):')),stamp:lines.find(x=>x.startsWith('Example (sample date):'))}})()`)
    assert.deepEqual(result,{filename:expectedFilename,stamp:expectedTimestamp})
    return result
}
export async function chooseEndpointPreset(cdp,scope){
    const selector=scope+' select[aria-label="Log file name preset"]'
    await wait(()=>cdp.eval(`(()=>{const e=document.querySelector(${js(selector)});if(!e||e.disabled||e.value!==''||!e.getClientRects().length)return false;e.scrollIntoView({block:'center',inline:'nearest'});const b=e.getBoundingClientRect(),h=document.elementFromPoint(b.x+b.width/2,b.y+b.height/2);if(!(h===e||e.contains(h)))return false;e.focus();return document.activeElement===e})()`))
    const options=await cdp.eval(`[...document.querySelector(${js(selector)}).options].map(o=>({label:o.textContent.trim(),value:o.value}))`)
    assert.equal(options.findIndex(o=>o.label==='Endpoint + date/time'&&o.value===endpointPattern),3)
    await cdp.eval(`(()=>{window.__wdContextPresetChanges=[];const e=document.querySelector(${js(selector)});e.addEventListener('change',event=>window.__wdContextPresetChanges.push({trusted:event.isTrusted}),{once:true});return true})()`)
    const key=async(k,code,num,modifiers=0)=>{
        await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:num,modifiers})
        await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num,modifiers})
    }
    // Native select popup: keyboard navigation remains pending until Enter.
    // Do not programmatically set the select or dispatch a synthetic change.
    await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Alt',code:'AltLeft',windowsVirtualKeyCode:18,modifiers:1})
    await key('ArrowDown','ArrowDown',40,1)
    await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Alt',code:'AltLeft',windowsVirtualKeyCode:18,modifiers:0})
    for(let i=0;i<3;i++)await key('ArrowDown','ArrowDown',40)
    await key('Enter','Enter',13)
    await wait(()=>cdp.eval(`document.querySelector(${js(selector)})?.value===''&&document.querySelector(${js(scope+' input[aria-label="Log file name pattern"]')})?.value===${js(endpointPattern)}&&window.__wdContextPresetChanges?.length===1`))
    assert.deepEqual(await cdp.eval('window.__wdContextPresetChanges'),[{trusted:true}])
    await delay(100)
}
export async function rendererClock(cdp,day){
    await cdp.eval(`(()=>{if(!window.__wdFormatNativeDate){window.__wdFormatNativeDate=Date;const N=Date;window.Date=class extends N{constructor(...a){super(...(a.length?a:[window.__wdFormatEpoch]))}}}const N=window.__wdFormatNativeDate;window.__wdFormatEpoch=new N(2030,0,${day},${day===1?23:0},${day===1?59:0},${day===1?50:10}).getTime();return true})()`)
}
export async function restoreRendererClock(cdp){
    await cdp.eval("(()=>{if(window.__wdFormatNativeDate){window.Date=window.__wdFormatNativeDate;delete window.__wdFormatNativeDate;delete window.__wdFormatEpoch}return true})()")
}
