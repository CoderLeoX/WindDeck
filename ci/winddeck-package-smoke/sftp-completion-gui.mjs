// CI-only extension of the RC5 actual packaged SFTP smoke. No product changes.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, mkdir, realpath, lstat, readdir } from 'node:fs/promises'
import { dirname, basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { poll, samePath } from './smoke-lib.mjs'

const js = JSON.stringify
const run = promisify(execFile)
const payload = Buffer.from(Array.from({length:4096},(_,i)=>(i*17+31)&255))
const sha = b=>createHash('sha256').update(b).digest('hex')
const file = (root,name)=>join(root,name)
const fixtures = {
    zeroUpload: { source:'zero-local.bin', destination:'zero-upload.bin' },
    zeroDownload: { source:'zero-remote.bin', destination:'zero-download.bin' },
    blocked: { source:'blocked-local.bin', destination:'blocked-upload.bin' },
    partial: { source:'partial-local.bin', destination:'partial-upload.bin' },
}

async function verifyRoots ({ localRoot, peerRoot, gateRoot }, gatesExist = true) {
    const expected = [[localRoot,'sftp-local-root'],[peerRoot,'sftp-peer-root'],[gateRoot,'sftp-completion-gates']]
    const parent = await realpath(dirname(localRoot))
    for (const [p,name] of expected) {
        assert.equal(basename(p),name)
        assert.ok(samePath(await realpath(dirname(p)),parent),'Fixture roots must share the owned temporary parent')
        if (p===gateRoot && !gatesExist) continue
        const record = await lstat(p)
        const resolved=await realpath(p)
        assert.ok(record.isDirectory()&&!record.isSymbolicLink()&&basename(resolved).toLowerCase()===name.toLowerCase()&&samePath(dirname(resolved),parent),'Refusing redirected or non-directory fixture root')
    }
}

// Call only after the existing disposable runner has created its unique local
// and peer roots, before running the exact-package GUI acceptance.
export async function seedSftpCompletionFixture (roots) {
    await verifyRoots(roots,false)
    await mkdir(roots.gateRoot)
    await writeFile(file(roots.localRoot,fixtures.zeroUpload.source),Buffer.alloc(0),{flag:'wx'})
    await writeFile(file(roots.localRoot,fixtures.blocked.source),payload,{flag:'wx'})
    await writeFile(file(roots.localRoot,fixtures.partial.source),payload,{flag:'wx'})
    await writeFile(file(roots.peerRoot,fixtures.zeroDownload.source),Buffer.alloc(0),{flag:'wx'})
    await writeFile(file(roots.peerRoot,"remote file's name.txt"),Buffer.from('COPY_ONLY_FIXTURE'),{flag:'wx'})
    await verifyRoots(roots)
}

async function check (label,fn,timeout=15000) {
    try{return await poll(fn,timeout)}catch{throw Error('SFTP completion GUI: '+label)}
}
const visibleElement = (selector,text,contains=false)=>`[...document.querySelectorAll(${js(selector)})].find(e=>e.getClientRects().length&&!e.disabled&&${contains?'e.innerText.includes('+js(text)+')':'e.innerText.trim()==='+js(text)})`
async function clickExpr(cdp,expression,label){
    const p=await check('clickable '+label,()=>cdp.eval(`(()=>{const e=${expression};if(!e?.getClientRects().length||e.disabled)return false;e.scrollIntoView({block:'nearest',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:false})()`))
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button:'left',clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button:'left',clickCount:1})
}
const click=(cdp,selector,text,contains=false)=>clickExpr(cdp,visibleElement(selector,text,contains),text)
async function fill(cdp,selector,value){
    await clickExpr(cdp,`document.querySelector(${js(selector)})`,selector)
    await check('focus '+selector,()=>cdp.eval(`document.activeElement===document.querySelector(${js(selector)})`))
    await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2})
    await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2})
    await cdp.call('Input.insertText',{text:value})
    await check('input value '+selector,()=>cdp.eval(`document.querySelector(${js(selector)})?.value===${js(value)}`))
}
const rowExpr = name => `[...document.querySelectorAll('transfers-menu .transfer')].find(e=>e.querySelector('label')?.textContent.trim().startsWith(${js(name)}))`
async function transferRow(cdp,name){
    return cdp.eval(`(()=>{const e=${rowExpr(name)};if(!e?.getClientRects().length)return false;const p=e.querySelector('ngb-progressbar');const b=p?.querySelector('.progress-bar');const tone=['info','success','danger'].find(x=>b?.classList.contains('bg-'+x)||b?.classList.contains('text-bg-'+x));const button=e.querySelector('button.btn-link');return p&&b&&tone?{progress:Number(p.getAttribute('aria-valuenow')),tone,button:!!button&&!button.disabled,status:e.querySelector('label .text-muted')?.textContent.trim()??''}:false})()`)
}
async function expectRow(cdp,name,progress,tone){
    return check(name+' '+tone+' '+progress,async()=>{const r=await transferRow(cdp,name);return r&&r.progress===progress&&r.tone===tone&&r.button?r:false})
}
async function dismissTransferMenu(cdp){
    if(await cdp.eval(`!!document.querySelector('transfers-menu.show')`)){
        await clickExpr(cdp,`document.querySelector('button.btn-tab-bar[aria-expanded="true"]')`,'close transfer menu')
        await check('transfer menu closed',()=>cdp.eval(`!document.querySelector('transfers-menu.show')`))
    }
}
async function removeRow(cdp,name){
    await clickExpr(cdp,`(${rowExpr(name)})?.querySelector('button.btn-link')`,'transfer control '+name)
    await check('removed row '+name,()=>cdp.eval(`!(${rowExpr(name)})`))
}
async function screenshot(cdp,dir,name,transferName){
    if(!dir)return
    if(transferName)await cdp.eval(`(()=>{const e=${rowExpr(transferName)};e?.scrollIntoView({block:'nearest'});return true})()`)
    const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})
    const b=Buffer.from(shot.data,'base64')
    assert.ok(b.length>1000&&b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    await writeFile(file(dir,name),b)
}
const notify = (cdp,text)=>check('notification '+text,()=>cdp.eval(`[...document.querySelectorAll('.toast,.toast-message,[role="alert"]')].some(e=>e.getClientRects().length&&e.textContent.includes(${js(text)}))`))
const sourceRow = async(cdp,kind,name)=>click(cdp,kind==='Upload'?'sftp-panel .local-list button':'sftp-panel .body .list-group-item',name,true)
const setDestination = (cdp,kind,name)=>fill(cdp,kind==='Upload'?'sftp-panel input[aria-label="Remote destination filename"]':'sftp-panel input[aria-label="Local destination filename"]',name)
const actionLabel = kind=>kind==='Upload'?'Upload →':'← Download'
async function ready(cdp,kind){
    return check('idle '+kind,()=>cdp.eval(`!!(${visibleElement('sftp-panel .local-pane button',actionLabel(kind))})`))
}
async function clickNativeConfirm(cdp,pid,kind,source,destination){
    await click(cdp,'sftp-panel .local-pane button',actionLabel(kind))
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
        fileURLToPath(new URL('./sftp-completion-native-confirm.ps1',import.meta.url)),
        '-OwnerPid',String(pid),'-CommandText',source,'-Endpoint','127.0.0.1','-Prompt',kind+' file without overwriting?','-Destination',destination,'-Action',kind],{windowsHide:true,timeout:25000})
    const r=JSON.parse(stdout.trim())
    assert.ok(r.pass&&r.action===kind&&r.defaultCancel&&r.matchingCommandText&&r.matchingEndpoint)
    return true
}

/** Call after the existing RC5 baseline SFTP upload/download/collision smoke,
 * while the two actual panes are still visible and authenticated to the gated
 * synthetic peer. This helper never invokes Angular/internal transfer methods. */
export async function verifySftpCompletionGui(cdp,{ appPid, exe, localRoot, peerRoot, gateRoot, status, evidenceDir }){
    assert.equal(process.platform,'win32')
    assert.ok(process.env.GITHUB_ACTIONS==='true'||process.env.ALLOW_DISPOSABLE_SMOKE==='yes','Disposable Windows only')
    assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
    assert.ok(Number.isInteger(appPid)&&appPid>0&&typeof status==='function')
    const roots={localRoot,peerRoot,gateRoot}
    await verifyRoots(roots)
    assert.deepEqual(await readdir(gateRoot),[],'Existing release token in fixture')
    assert.ok(await cdp.eval("!!document.querySelector('sftp-panel .local-pane')&&!window.safeModeReason"))
    const events=async()=> (await status())?.events??[]
    const event= name=>check('peer event '+name,async()=> (await events()).includes(name))
    const gate= (name,operation)=>event('sftp-completion-gate:'+name+':'+operation)
    const release= (name,operation)=>writeFile(file(gateRoot,'release-'+name+'-'+operation),'release',{flag:'wx'})
    const before = await events()
    assert.ok(!before.some(x=>x.startsWith('sftp-completion-')))
    const evidence={realGui:true,realParamikoPeer:true,peerIsSynthetic:true,remoteCloseFailureTested:false,physicalMachineTested:false}
    async function start(kind,pair){
        await dismissTransferMenu(cdp)
        await sourceRow(cdp,kind,pair.source)
        await setDestination(cdp,kind,pair.destination)
        return clickNativeConfirm(cdp,appPid,kind,pair.source,pair.destination)
    }
    try{
        // Empty files have zero meaningful bytes from the outset, but the
        // peer's CLOSE response is intentionally still pending.
        await start('Upload',fixtures.zeroUpload)
        await gate(fixtures.zeroUpload.destination,'close')
        evidence.zeroUploadPending=await expectRow(cdp,fixtures.zeroUpload.source,0,'info')
        assert.equal((await lstat(file(peerRoot,fixtures.zeroUpload.destination))).size,0)
        await screenshot(cdp,evidenceDir,'sftp-zero-upload-pending.png',fixtures.zeroUpload.source)
        await release(fixtures.zeroUpload.destination,'close')
        await event('sftp-completion-closed:'+fixtures.zeroUpload.destination)
        evidence.zeroUploadSuccess=await expectRow(cdp,fixtures.zeroUpload.source,100,'success')
        await screenshot(cdp,evidenceDir,'sftp-zero-upload-success.png',fixtures.zeroUpload.source)
        assert.equal(sha(await readFile(file(peerRoot,fixtures.zeroUpload.destination))),sha(Buffer.alloc(0)))
        await removeRow(cdp,fixtures.zeroUpload.source)
        await ready(cdp,'Upload')

        await start('Download',fixtures.zeroDownload)
        await gate(fixtures.zeroDownload.source,'close')
        evidence.zeroDownloadPending=await expectRow(cdp,fixtures.zeroDownload.destination,0,'info')
        assert.equal((await lstat(file(localRoot,fixtures.zeroDownload.destination))).size,0)
        await screenshot(cdp,evidenceDir,'sftp-zero-download-pending.png',fixtures.zeroDownload.destination)
        await release(fixtures.zeroDownload.source,'close')
        await event('sftp-completion-closed:'+fixtures.zeroDownload.source)
        evidence.zeroDownloadSuccess=await expectRow(cdp,fixtures.zeroDownload.destination,100,'success')
        await screenshot(cdp,evidenceDir,'sftp-zero-download-success.png',fixtures.zeroDownload.destination)
        assert.equal(sha(await readFile(file(localRoot,fixtures.zeroDownload.destination))),sha(Buffer.alloc(0)))
        await removeRow(cdp,fixtures.zeroDownload.destination)

        // Last block is read by Electron and actually reaches the Paramiko peer,
        // but the peer has not written it yet. 99% and a fully live Cancel control.
        await start('Upload',fixtures.blocked)
        await gate(fixtures.blocked.destination,'write')
        evidence.lastBlockPending=await expectRow(cdp,fixtures.blocked.source,99,'info')
        assert.equal((await lstat(file(peerRoot,fixtures.blocked.destination))).size,0)
        await screenshot(cdp,evidenceDir,'sftp-final-block-pending.png',fixtures.blocked.source)
        await removeRow(cdp,fixtures.blocked.source)
        evidence.cancelButtonRemovedActiveTransfer=true
        await release(fixtures.blocked.destination,'write')
        await event('sftp-completion-closed:'+fixtures.blocked.destination)
        await notify(cdp,'possible incomplete file: /'+fixtures.blocked.destination)
        evidence.cancelNoticeNamesDestination=true
        await screenshot(cdp,evidenceDir,'sftp-final-block-cancelled.png')
        await ready(cdp,'Upload')
        // Cancellation cannot retract an already inflight write; preserve the
        // file for inspection and do not claim transactional rollback.
        const cancelledBytes=await readFile(file(peerRoot,fixtures.blocked.destination))
        assert.ok(cancelledBytes.length<=payload.length&&cancelledBytes.equals(payload.subarray(0,cancelledBytes.length)))
        evidence.cancelledDestinationBytes=cancelledBytes.length

        // The peer commits precisely 32 bytes then returns an actual SFTP
        // failure. The UI must remain non-green and say which partial is left.
        await start('Upload',fixtures.partial)
        await event('sftp-completion-injected-write-failure:'+fixtures.partial.destination)
        await notify(cdp,'possible incomplete file: /'+fixtures.partial.destination)
        evidence.failedTransfer=await expectRow(cdp,fixtures.partial.source,99,'danger')
        assert.match(evidence.failedTransfer.status,/possible incomplete file: \/partial-upload\.bin/)
        await screenshot(cdp,evidenceDir,'sftp-partial-failure.png',fixtures.partial.source)
        const partial=await readFile(file(peerRoot,fixtures.partial.destination))
        assert.ok(partial.equals(payload.subarray(0,32)))
        await removeRow(cdp,fixtures.partial.source)
        await ready(cdp,'Upload')

        // Same name remains protected by true O_EXCL; a user must save under
        // another name, not silently overwrite the prior partial.
        const collisionEvent='sftp-write:'+fixtures.partial.destination+':exclusive=true'
        const attempts=(await events()).filter(e=>e===collisionEvent).length
        await start('Upload',{source:fixtures.blocked.source,destination:fixtures.partial.destination})
        await check('exclusive collision attempt',async()=> (await events()).filter(e=>e===collisionEvent).length===attempts+1)
        await ready(cdp,'Upload')
        const collision=await readFile(file(peerRoot,fixtures.partial.destination))
        assert.ok(collision.equals(partial),'Existing partial destination overwritten')
        evidence.partialRetained=true
        evidence.partialBytes=collision.length
        evidence.partialSha256=sha(collision)
        evidence.exclusiveCollisionPreserved=true
        evidence.peerCompletionEvents=(await events()).filter(e=>e.startsWith('sftp-completion-'))
        await dismissTransferMenu(cdp)
        evidence.rc34PathCopy=await verifyPathCopy(cdp,{appPid,exe,status,evidenceDir})

        evidence.pass=true
        if(evidenceDir)await writeFile(file(evidenceDir,'sftp-completion-gui.json'),JSON.stringify(evidence,null,2))
        return evidence
    }catch(error){
        evidence.pass=false
        evidence.failure=String(error?.message??error).slice(0,300)
        if(evidenceDir){
            await screenshot(cdp,evidenceDir,'sftp-completion-failure.png').catch(()=>undefined)
            await writeFile(file(evidenceDir,'sftp-completion-gui.json'),JSON.stringify(evidence,null,2)).catch(()=>undefined)
        }
        throw error
    }
}

// Real OS clipboard, right-click on exact visible remote item, then choose
// the process-owned actual native menu item. All files and endpoints synthetic.
async function verifyPathCopy(cdp,{appPid,exe,status,evidenceDir}){
    assert.equal(process.platform,'win32')
    const name="remote file's name.txt",path='/'+name
    const quoted="'/remote file'\\''s name.txt'"
    const clip=async (set)=>{
        const input=set===undefined?'':"$s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+Buffer.from(set).toString('base64')+"'));[Windows.Forms.Clipboard]::SetText($s);"
        const {stdout}=await run('powershell.exe',['-NoProfile','-STA','-NonInteractive','-Command',"$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Windows.Forms;"+input+"[Console]::Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([Windows.Forms.Clipboard]::GetText())))"],{windowsHide:true,timeout:10000})
        return Buffer.from(stdout.trim(),'base64').toString('utf8')
    }
    const before=(await status())
    const observe=async()=>{const current=await status();assert.deepEqual(current.events,before.events,'Clipboard action caused SFTP or shell operations');assert.deepEqual(current.copyMetrics,before.copyMetrics,'Clipboard opened remote metadata or sent shell TX')}
    const row=`[...document.querySelectorAll('sftp-panel .body .list-group-item')].find(e=>e.getAttribute('aria-label')===${js(name)})`
    const stages=[]
    const windowState=()=>cdp.eval(`(()=>{const r=require('@electron/remote'),w=r.getCurrentWindow();return {bounds:w.getBounds(),content:w.getContentBounds(),maximized:w.isMaximized(),fullscreen:w.isFullScreen(),width:innerWidth,height:innerHeight}})()`)
    const equalBounds=(a,b)=>['x','y','width','height'].every(k=>Math.abs(a[k]-b[k])<=2)
    const probeNative=async()=>{
        const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-tree-native-right-click.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Probe'],{windowsHide:true,timeout:15000})
        const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.probe&&r.ownerPid>0&&r.targetHwnd);return r
    }
    const original=await windowState();assert.equal(original.maximized,false);assert.equal(original.fullscreen,false)
    const initialProbe=await probeNative(),bounds=[initialProbe.display.monitor,initialProbe.display.work,initialProbe.display.virtual,initialProbe.display.clip]
    const physical={left:Math.max(...bounds.map(r=>r.left))+8,top:Math.max(...bounds.map(r=>r.top))+8,right:Math.min(...bounds.map(r=>r.right))-8,bottom:Math.min(...bounds.map(r=>r.bottom))-8}
    assert.ok(Object.values(physical).every(Number.isInteger)&&physical.right-physical.left>=640&&physical.bottom-physical.top>=360,'physical SFTP owned display/clip too small')
    const fit=await cdp.eval(`(()=>{const r=require('@electron/remote'),w=r.getCurrentWindow(),safe=${js(physical)};const a=r.screen.screenToDipPoint({x:safe.left,y:safe.top}),b=r.screen.screenToDipPoint({x:safe.right,y:safe.bottom}),o=w.getBounds();const width=Math.min(o.width,b.x-a.x),height=Math.min(o.height,b.y-a.y);if(width<640||height<360)return null;const target={x:Math.max(a.x,Math.min(o.x,b.x-width)),y:Math.max(a.y,Math.min(o.y,b.y-height)),width,height};const changed=['x','y','width','height'].some(k=>target[k]!==o[k]);if(changed)w.setBounds(target);return {target,changed,dip:{left:a.x,top:a.y,right:b.x,bottom:b.y}}})()`)
    assert.ok(fit,'could not safely fit exact SFTP disposable window')
    const geometry={original,initialProbe,physical,fit,stages:[],restored:false}
    const persist=async()=>{if(evidenceDir)await writeFile(file(evidenceDir,'sftp-native-display-fit.json'),JSON.stringify(geometry,null,2))}
    try{
    await persist()
    geometry.fitted=await check('physical SFTP window fit settled',async()=>{const w=await windowState();return equalBounds(w.bounds,fit.target)&&Math.abs(w.width-w.content.width)<=3&&Math.abs(w.height-w.content.height)<=3?w:false})
    await persist()
    await clip('WD_COPY_SENTINEL_DIR')
    await clickExpr(cdp,`document.querySelector('sftp-panel button[aria-label="Copy remote directory path"]')`,'copy exact directory path')
    await check('native directory clipboard exact root',async()=>await clip()==='/')
    await observe();stages.push({kind:'directory',text:'/'})
    for(const [kind,expected] of [['Plain',path],['Shell',quoted]]){
        assert.equal(await clip('WD_COPY_SENTINEL_'+kind),'WD_COPY_SENTINEL_'+kind)
        const point=await check('exact file row right-click hit',()=>cdp.eval(`(()=>{const e=${row};if(!e)return null;e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`))
        assert.equal(await cdp.eval(`(()=>{const e=${row};if(!e)return false;window.__wdSftpContext=null;e.addEventListener('contextmenu',v=>window.__wdSftpContext={trusted:v.isTrusted,button:v.button,exact:e.contains(v.target)},{capture:true,once:true});return true})()`),true)
        await cdp.call('Input.dispatchMouseEvent',{...point,type:'mouseMoved',button:'none'})
        const settled=await check('same exact native SFTP row after hover',()=>cdp.eval(`(()=>{const e=${row};if(!e)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return e.contains(document.elementFromPoint(x,y))?{x,y}:null})()`))
        assert.ok(Math.abs(settled.x-point.x)<1&&Math.abs(settled.y-point.y)<1,'SFTP row moved under pointer')
        // Native Electron popup anchors the actual Windows desktop cursor,
        // not a CDP-only renderer pointer. Use the existing verified owner/
        // WindowFromPoint helper to deliver one real physical OS right-click.
        const nativeWindow=await cdp.eval(`(()=>{const remote=require('@electron/remote'),w=remote.getCurrentWindow(),b=w.getContentBounds();if(Math.abs(b.width-innerWidth)>3||Math.abs(b.height-innerHeight)>3||Math.abs(w.webContents.getZoomFactor()-1)>.001||!w.isFocused()||!document.hasFocus())return null;return remote.screen.dipToScreenPoint({x:b.x+Math.round(${settled.x}),y:b.y+Math.round(${settled.y})})})()`)
        assert.ok(nativeWindow&&Number.isInteger(nativeWindow.x)&&Number.isInteger(nativeWindow.y),'Exact native right-click point mapping unavailable')
        const currentProbe=await probeNative()
        const within=r=>nativeWindow.x>=r.left&&nativeWindow.x<r.right&&nativeWindow.y>=r.top&&nativeWindow.y<r.bottom
        const pointerGeometry={kind,point,settled,nativeWindow,currentProbe,withinPhysical:within(physical)&&[currentProbe.display.monitor,currentProbe.display.work,currentProbe.display.virtual,currentProbe.display.clip].every(within)}
        geometry.stages.push(pointerGeometry);await persist()
        assert.ok(pointerGeometry.withinPhysical&&currentProbe.targetHwnd===initialProbe.targetHwnd,'Native right-click point outside exact owned physical display; no click')
        // Physical probe must not have moved the renderer hit; re-check the
        // same semantic row immediately before issuing one guarded native click.
        assert.equal(await cdp.eval(`(()=>{const e=${row};return !!e&&e.contains(document.elementFromPoint(${settled.x},${settled.y}))})()`),true)

        const {stdout:mout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./session-tree-native-right-click.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-X',String(nativeWindow.x),'-Y',String(nativeWindow.y)],{windowsHide:true,timeout:15000})
        const mouse=JSON.parse(mout.trim());assert.ok(mouse.pass&&mouse.nativeRightClick&&mouse.exactForeground&&mouse.exactWindowFromPoint)
        const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./rc34-sftp-copy-menu.ps1',import.meta.url)),'-OwnerPid',String(appPid),'-Exe',exe,'-Action',kind],{windowsHide:true,timeout:25000})
        const native=JSON.parse(stdout.trim());assert.ok(native.pass&&native.nativeMenu&&native.osMouseClick&&native.popupClosed)
        const trusted=await check('trusted exact native right-click',()=>cdp.eval('window.__wdSftpContext'))
        assert.deepEqual(trusted,{trusted:true,button:2,exact:true})
        await check('native clipboard exact '+kind,async()=>await clip()===expected)
        await observe();stages.push({kind,text:expected,native,trusted,mouse,nativeWindow})
    }
    }finally{
        if(fit.changed)await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setBounds(${js(original.bounds)});return true})()`)
        geometry.after=await check('exact original SFTP disposable window geometry restored',async()=>{const w=await windowState();return equalBounds(w.bounds,original.bounds)&&Math.abs(w.width-original.width)<=3&&Math.abs(w.height-original.height)<=3?w:false})
        geometry.restored=true;await persist()
    }
    return {pass:true,stages,exactNativeClipboard:true,noRemoteOperations:true,zeroShellTX:true,copyMetrics:before.copyMetrics,geometry}
}
