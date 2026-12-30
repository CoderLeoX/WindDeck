import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { delay, poll } from './smoke-lib.mjs'

/** Real native context menu; the CDP input only opens the actual menu from the
 * selected leaf. A process-owned Win32 menu witness selects the submenu item
 * with one OS pointer click; no Angular internals or direct controller calls. */
export function createNativeLogMenu(cdp,{run,appPid,exe}) {
    assert.equal(process.platform,'win32')
    assert.equal(process.env.GITHUB_ACTIONS,'true')
    return async (targetExpr,action,mode='Click',header=false)=>{
        const get=()=>cdp.eval(`(()=>{const e=${targetExpr};if(!e||!e.getClientRects().length)return null;
            const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);
            if(r.width<20||r.height<20||!h||!(e===h||e.contains(h)))return null;
            return {x,y,w:r.width,h:r.height}})()`)
        const point=await poll(async()=>{const a=await get();if(!a)return null;await delay(250);const b=await get();return b&&['x','y','w','h'].every(k=>Math.abs(a[k]-b[k])<1)?b:null},15000)
        await cdp.eval(`(()=>{const e=${targetExpr};window.__wdNativeLogAbort?.abort();window.__wdNativeLogAbort=new AbortController();window.__wdNativeLogMenu=[];
            for(const type of ['mousedown','mouseup','contextmenu'])document.addEventListener(type,ev=>window.__wdNativeLogMenu.push({type:ev.type,trusted:ev.isTrusted,button:ev.button,within:!!e&&(ev.target===e||e.contains(ev.target))}),{capture:true,once:true,signal:window.__wdNativeLogAbort.signal});
            return true})()`)
        await cdp.call('Input.dispatchMouseEvent',{x:point.x,y:point.y,type:'mouseMoved',button:'none'})
        await delay(150)
        const hit=await get();assert.ok(hit&&Math.abs(hit.x-point.x)<1&&Math.abs(hit.y-point.y)<1)
        await cdp.call('Input.dispatchMouseEvent',{x:point.x,y:point.y,type:'mousePressed',button:'right',buttons:2,clickCount:1})
        // Clipboard-mode terminals only open a menu on a held right click;
        // never perform a short-click paste. Header context menu is normal.
        await delay(header?100:450)
        await cdp.call('Input.dispatchMouseEvent',{x:point.x,y:point.y,type:'mouseReleased',button:'right',buttons:0,clickCount:1})
        const result=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
            fileURLToPath(new URL('./logging-native-menu.ps1',import.meta.url)),
            '-OwnerPid',String(appPid),'-Exe',exe,'-Action',action,'-Mode',mode],{windowsHide:true,timeout:30000})
        const native=JSON.parse(result.stdout.trim())
        assert.ok(native.pass&&native.nativeMenu&&['Win32 HMENU','Windows UIAutomation'].includes(native.nativeBackend)&&native.popupClosed&&native.ownerPid===Number(appPid)&&native.submenu==='Log'&&native.action===action&&native.mode===mode)
        assert.equal(native.enabled,mode==='Click');assert.equal(native.osMouseClick,mode==='Click')
        const witness=await cdp.eval('window.__wdNativeLogMenu')
        assert.ok(witness.some(x=>x.type==='mousedown'&&x.button===2&&x.trusted&&x.within))
        assert.ok(witness.filter(x=>x.button===2).every(x=>x.trusted&&x.within))
        await cdp.eval('window.__wdNativeLogAbort.abort()')
        return {...native,header,rendererWitness:witness}
    }
}

/** Invoke this with the actual package SSH loopback or deny-native synthetic
 * COM peer. The peer sends each deterministic batch exactly once; the caller
 * returns its exact RX bytes (SSH may count actual monotonic markers).
 * files() returns [{name,bytes:Buffer,text?:Buffer}] for the relevant isolated
 * recording directory. Reveal is verified by the existing Explorer witness.
 * Observe terminal RX separately through the caller's stable actual xterm.
 */
export async function verifyNativeLogCycle({menu,target,header,files,receive,assertNoTX,verifyReveal,observePaused,observeStopped}) {
    const old=await files(),beforeNames=new Set(old.map(x=>x.name)),witness=[]
    const invoke=async(action,mode='Click')=>{const r=await menu(target(),action,mode,header);witness.push(r);return r}
    await invoke('Start')
    const raw=await poll(async()=>{const fresh=(await files()).filter(x=>!beforeNames.has(x.name));return fresh.length===1&&fresh[0].bytes.length===0?fresh[0]:null},20000)
    await invoke('Start','Disabled')
    await invoke('Resume','Disabled')
    const pre=await receive('before');assert.ok(pre.length)
    const exact=bytes=>poll(async()=>{const f=(await files()).find(x=>x.name===raw.name);return f?.bytes.equals(bytes)?f:null},20000)
    await exact(pre)
    await invoke('Pause')
    await invoke('Pause','Disabled')
    const hidden=await receive('paused');assert.ok(hidden.length)
    assert.equal(await observePaused(),hidden.length)
    await exact(pre)
    await invoke('Resume')
    const post=await receive('resumed');assert.ok(post.length)
    const combined=Buffer.concat([pre,post]);await exact(combined)
    await invoke('Stop')
    await observeStopped()
    await invoke('Stop','Disabled')
    const snapshot=await files()
    const late=await receive('stopped');assert.ok(late.length);await delay(350)
    assert.deepEqual(await files(),snapshot,'Stopped native menu should freeze all log files')
    assert.equal((await files()).filter(x=>!beforeNames.has(x.name)).length,1,'Pause/Resume must retain same generation')
    const reveal=await verifyReveal(raw.name,()=>invoke('Reveal'))
    assert.ok(reveal?.nativeExplorer&&reveal?.singleSelection)
    await assertNoTX()
    return {pass:true,witness,raw:raw.name,rawBytes:combined.length,excludedBytes:hidden.length,stoppedBytesIgnored:late.length,reveal,zeroTX:true}
}

/** Call only after the existing online UI explicitly clears the directory.
 * Cancel must leave prior files unchanged and must not persist defaults. */
export async function verifyNativeLogCancel({menu,target,header,files,nativePickerCancel,assertNotRecording,assertNoTX}) {
    const before=await files()
    const clicked=await menu(target(),'Start','Click',header)
    const picker=await nativePickerCancel()
    assert.ok(picker.pass&&picker.nativeDialog&&picker.action==='Cancel')
    await assertNotRecording()
    assert.deepEqual(await files(),before)
    await assertNoTX()
    return {pass:true,clicked,picker,zeroTX:true}
}
