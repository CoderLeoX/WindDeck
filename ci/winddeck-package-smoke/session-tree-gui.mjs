// Disposable Windows fixture. Actual packaged renderer/CDP input only.
// No Angular service/component calls, no physical COM opens, no credentials.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CDP, poll, delay, samePath, validatePage } from './smoke-lib.mjs'

const [rawPort,out,configFile,mode='normal',rawOwnerPid] = process.argv.slice(2)
const port=Number(rawPort), ownerPid=Number(rawOwnerPid)
assert.equal(process.platform,'win32','Windows disposable runner only')
assert.ok(process.env.GITHUB_ACTIONS==='true'||process.env.ALLOW_DISPOSABLE_SMOKE==='yes','Require disposable runner')
assert.ok(Number.isInteger(port)&&port>0&&port<=65535&&out&&configFile&&['normal','restart'].includes(mode)&&Number.isInteger(ownerPid)&&ownerPid>0)
assert.equal(basename(configFile).toLowerCase(),'config.yaml')
assert.equal(basename(dirname(configFile)).toLowerCase(),'data-winddeck')
const exeDir=dirname(dirname(resolve(configFile))),exe=join(exeDir,'WindDeck.exe')
const previous=mode==='restart'?JSON.parse(await readFile(join(out,'session-tree-gui.json'),'utf8')):null
if(previous){assert.equal(previous.pass,true);assert.notEqual(previous.ownerPid,ownerPid,'restart must use a new owned process')}
const fixture={group:'WD-RC6-TREE-GROUP',subgroup:'WD-RC6-TREE-SUBFOLDER',ssh:'WD-RC6-TREE-SSH',
    serial:'WD-RC6-TREE-SERIAL',cancelled:'WD-RC6-TREE-CANCELLED',user:'WD-RC6-NOINDEX-USER',com:'COM947'}
const configText=()=>readFile(configFile,'utf8')
const initialConfig=await configText()
assert.ok(initialConfig.includes('WD-SMOKE-SSH')&&initialConfig.includes('WD-SMOKE-SERIAL'),'missing seeded disposable fixture markers')
if(mode==='normal') for(const marker of [fixture.group,fixture.subgroup,fixture.ssh,fixture.serial,fixture.cancelled]) assert.ok(!initialConfig.includes(marker),'normal mode needs a fresh synthetic config')
await mkdir(out,{recursive:true})

const list=await fetch('http://127.0.0.1:'+port+'/json/list',{signal:AbortSignal.timeout(3000)}).then(r=>r.json())
const page=list.find(x=>x.type==='page'&&x.url.startsWith('file:')&&x.url.replace(/\\/g,'/').includes('/resources/app.asar/'))
assert.ok(page,'actual selected package page missing')
validatePage(page.url,exeDir)
const address=new URL(page.webSocketDebuggerUrl)
assert.equal(address.hostname,'127.0.0.1');assert.equal(Number(address.port),port)
const cdp=new CDP(address)
let probe=null,connections=0,exceptions=0
const evidence={mode,ownerPid,pass:false,checks:{}}
const js=JSON.stringify
const visible='e=>{if(!e)return false;const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.visibility!=="hidden"&&s.display!=="none"&&r.width>0&&r.height>0}'
cdp.ws.addEventListener('message',event=>{try{if(JSON.parse(event.data).method==='Runtime.exceptionThrown')exceptions++}catch{}})
const wait=async(label,fn,timeout=12000)=>{try{return await poll(fn,timeout,150)}catch{throw Error('Timed out: '+label)}}
const selectorText=(selector,txt)=>`[...document.querySelectorAll(${js(selector)})].find(e=>e.textContent.trim()===${js(txt)})`
const query=selector=>`document.querySelector(${js(selector)})`
async function point(expr,enabled=true){
    return cdp.eval(`(()=>{const e=${expr};const visible=${visible};if(!visible(e)||(${enabled}&&e.disabled))return null;const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()`)
}
async function clickExpr(expr,button='left'){
    const p=await wait('visible enabled UI target',()=>point(expr))
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseMoved',button:'none'})
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mousePressed',button,clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...p,type:'mouseReleased',button,clickCount:1})
}
const click=(selector,txt,button='left')=>clickExpr(txt===undefined?query(selector):selectorText(selector,txt),button)
const search='profile-tree input.form-control'
async function fillExpr(expr,value){
    await wait('focus visible editable field',()=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled||e.readOnly)return false;e.focus();e.select();return document.activeElement===e})()`))
    await cdp.call('Input.insertText',{text:value})
}
const field=name=>`(()=>{const l=[...document.querySelectorAll('ngb-modal-window label')].find(e=>e.textContent.trim()===${js(name)}&&(${visible})(e));return l?.parentElement?.querySelector('input')??null})()`
const fillField=(name,value)=>fillExpr(field(name),value)
async function key(key,code,num,modifiers=0){
    await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode:num,modifiers})
    await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:num,modifiers})
}
const enter=()=>key('Enter','Enter',13)
const escape=()=>key('Escape','Escape',27)
async function screenshot(name){
    const shot=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true})
    const bytes=Buffer.from(shot.data,'base64')
    assert.ok(bytes.length>1000&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))
    await writeFile(join(out,name),bytes)
}
const tabNames=()=>cdp.eval(`[...document.querySelectorAll('.window .tabs tab-header .name')].map(e=>e.textContent.trim())`)
const treeRows=()=>cdp.eval(`(()=>{const v=${visible};return [...document.querySelectorAll('profile-tree .profile-tree .tree-item')].filter(v).map(e=>({name:e.textContent.trim(),indent:parseInt(e.style.paddingLeft||'0',10)}))})()`)
const searchRows=async()=> (await treeRows()).filter(e=>e.name!=='Filter results').map(e=>e.name)
const modalGone=()=>cdp.eval("!document.querySelector('ngb-modal-window')")
const treeVisible=()=>cdp.eval(`(${visible})(document.querySelector('profile-tree .profile-new-menu'))`)
async function openNew(item){
    await click('profile-tree .profile-new-menu button','New session')
    await click('body .dropdown-menu.show button',item)
    await wait('existing profile/group editor',()=>cdp.eval(`!!(${field('Name')})`))
}
async function save(){
    await click('ngb-modal-window .modal-footer button','Save')
    await wait('existing editor closes',modalGone)
}
async function cancel(){
    await click('ngb-modal-window .modal-footer button','Cancel')
    await wait('existing editor cancels',modalGone)
}
const digest=async()=>createHash('sha256').update(await readFile(configFile)).digest('hex')
async function stableDigest(){
    let previous=null,seen=0
    return wait('stable disposable config',async()=>{const d=await digest();seen=d===previous?seen+1:0;previous=d;return seen>=2?d:null})
}
async function persisted(){
    const config=await configText()
    return [fixture.group,fixture.subgroup,fixture.ssh,fixture.serial,fixture.com,fixture.user].every(s=>config.includes(s))&&!config.includes(fixture.cancelled)
}
async function groupMenu(group,item){
    await click('profile-tree .profile-tree .tree-item',group,'right')
    const run=promisify(execFile)
    const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
        fileURLToPath(new URL('./session-tree-native-menu.ps1',import.meta.url)),'-OwnerPid',String(ownerPid),'-Exe',exe,'-Item',item],
        {windowsHide:true,timeout:25000})
    const actual=JSON.parse(stdout.trim())
    assert.equal(actual.pass,true);assert.equal(actual.item,item)
    await wait('native context opened expected editor',()=>cdp.eval(`!!(${field('Name')})`))
}
async function querySearch(text,expected){
    await fillExpr(query(search),text)
    return wait('current search results '+text,async()=>{const rows=await searchRows();return rows.length===expected.length&&expected.every(x=>rows.includes(x))?rows:null})
}
async function clearSearch(){
    await escape()
    await wait('Escape clears search',()=>cdp.eval(`document.querySelector(${js(search)})?.value===""`))
    await wait('saved tree restored',async()=>{const rows=await treeRows();return rows.some(e=>e.name===fixture.group)&&rows.some(e=>e.name===fixture.serial)&&rows.some(e=>e.name===fixture.ssh)})
}
async function noNewTab(){
    const before=await tabNames()
    await enter()
    await delay(350)
    assert.deepEqual(await tabNames(),before,'unexpected terminal opened by ambiguous or empty Enter')
}
async function assertNested(){
    // Persisted config and rendered tree refresh are independent asynchronous
    // observations. Wait for the exact visible hierarchy rather than sampling
    // once just after a successful file write. Keep every structural assertion.
    let rows=[]
    let group,serial,sub
    try {
        await wait('saved group children rendered in expected order and depth',async()=>{
            rows=await treeRows()
            group=rows.find(x=>x.name===fixture.group)
            serial=rows.find(x=>x.name===fixture.serial)
            sub=rows.find(x=>x.name===fixture.subgroup)
            return group&&serial&&sub&&serial.indent===group.indent+20&&sub.indent===group.indent+20&&
                rows.indexOf(group)<rows.indexOf(serial)&&rows.indexOf(group)<rows.indexOf(sub)
        })
    } catch(error) {
        evidence.lastFixtureHierarchy=rows.filter(x=>[fixture.group,fixture.serial,fixture.subgroup].includes(x.name))
        throw error
    }
    assert.ok(group&&serial&&sub,'saved group children missing')
    assert.equal(serial.indent,group.indent+20);assert.equal(sub.indent,group.indent+20)
    assert.ok(rows.indexOf(group)<rows.indexOf(serial)&&rows.indexOf(group)<rows.indexOf(sub))
}
const navRows='profile-tree .profile-tree a.tree-item[data-tree-depth]'
async function installKeyboardWitness(){
    await cdp.eval(`(()=>{window.__wdTreeKeys=[];for(const type of ['keydown','keyup']){
        document.addEventListener(type,event=>{
            const target=event.target;const record={type,key:event.key,trusted:event.isTrusted,
                tree:target instanceof Element && target.matches(${js(navRows)}),
                search:target===document.querySelector(${js(search)}),ctrl:event.ctrlKey,composing:event.isComposing}
            window.__wdTreeKeys.push(record)
            setTimeout(()=>{record.prevented=event.defaultPrevented},0)
        },true)
    }return true})()`)
}
async function focusTreeRow(name){
    const expr=selectorText(navRows,name)
    await wait('focus actual tree row '+name,()=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e))return false;e.focus();return document.activeElement===e})()`))
}
const treeFocus=()=>cdp.eval(`document.activeElement?.matches(${js(navRows)})?document.activeElement.textContent.trim():null`)
const groupExpanded=name=>cdp.eval(`(${selectorText(navRows,name)})?.getAttribute('aria-expanded')`)
const keyCode={ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,Home:36,End:35,Enter:13}
async function trustedKey(name,{tree=true,modifiers=0,consumed=true}={}){
    const index=await cdp.eval('window.__wdTreeKeys.length')
    await key(name,name,keyCode[name],modifiers)
    const observed=await wait('trusted '+name+' key/down+up',()=>cdp.eval(`(()=>{const events=window.__wdTreeKeys.slice(${index}).filter(e=>e.key===${js(name)});return events.some(e=>e.type==='keydown'&&e.prevented!==undefined)&&events.some(e=>e.type==='keyup'&&e.prevented!==undefined)?events:null})()`))
    const down=observed.find(e=>e.type==='keydown'),up=observed.find(e=>e.type==='keyup')
    assert.ok(down.trusted&&up.trusted,'CDP must dispatch genuine trusted keyboard input')
    assert.equal(down.tree,tree);assert.equal(down.search,!tree)
    assert.equal(down.ctrl,!!(modifiers&2))
    // For the scoped six navigation keys, both events are handled by the
    // focused row. Ctrl or search editing must not be consumed by this row.
    if(consumed){assert.equal(down.prevented,true);assert.equal(up.prevented,true)}
    else if(!tree||modifiers){assert.equal(down.prevented,false)}
    return observed
}
async function assertKeyboardNavigation(){
    await installKeyboardWitness()
    const before=await tabNames(),attempts=connections
    await focusTreeRow(fixture.group)
    assert.equal(await groupExpanded(fixture.group),'true')
    await trustedKey('ArrowDown');assert.equal(await treeFocus(),fixture.serial)
    await trustedKey('ArrowDown');assert.equal(await treeFocus(),fixture.subgroup)
    await trustedKey('ArrowUp');assert.equal(await treeFocus(),fixture.serial)
    await trustedKey('ArrowLeft');assert.equal(await treeFocus(),fixture.group)
    await trustedKey('ArrowLeft')
    await wait('parent collapsed and children removed',async()=>await groupExpanded(fixture.group)==='false'&&!(await treeRows()).some(row=>row.name===fixture.serial||row.name===fixture.subgroup))
    assert.equal(await treeFocus(),fixture.group)
    await trustedKey('ArrowRight')
    await wait('parent reopened with visible children',async()=>await groupExpanded(fixture.group)==='true'&&(await treeRows()).some(row=>row.name===fixture.serial))
    await assertNested()
    await trustedKey('ArrowRight');assert.equal(await treeFocus(),fixture.serial)
    await trustedKey('ArrowLeft');assert.equal(await treeFocus(),fixture.group)
    const current=await treeRows()
    await trustedKey('End');assert.equal(await treeFocus(),current.at(-1).name)
    await trustedKey('Home');assert.equal(await treeFocus(),current[0].name)
    await focusTreeRow(fixture.serial)
    await trustedKey('ArrowDown',{modifiers:2,consumed:false})
    assert.equal(await treeFocus(),fixture.serial,'Ctrl+arrow is not a tree navigation shortcut')
    assert.ok(await cdp.eval(`(()=>{const e=document.activeElement;return e?.matches(${js(navRows)})&&e.matches(':focus-visible')&&parseFloat(getComputedStyle(e).outlineWidth)>0})()`),'keyboard row has no visible focus ring')
    await screenshot('session-tree-keyboard-focus.png')
    assert.deepEqual(await tabNames(),before)
    assert.equal(connections,attempts,'navigation unexpectedly started a connection')
    evidence.checks.trustedKeyboardNavigationNoLaunch=true

    // Search is a real text editor: the caret must move, and input focus and
    // matching query stay intact. The existing IME test below still runs.
    await querySearch(fixture.com,[fixture.serial])
    const caret=await cdp.eval(`(()=>{const e=document.querySelector(${js(search)});e.setSelectionRange(e.value.length,e.value.length);return e.selectionStart})()`)
    await trustedKey('ArrowLeft',{tree:false,consumed:false})
    assert.equal(await cdp.eval(`(()=>{const e=document.querySelector(${js(search)});return document.activeElement===e&&e.value===${js(fixture.com)}?e.selectionStart:null})()`),caret-1)
    await clearSearch()
    evidence.checks.keyboardSearchCaretPreserved=true
    assert.deepEqual(await tabNames(),before)
    assert.equal(connections,attempts)
}
async function viewport(){
    return cdp.eval(`(()=>{const v=${visible};const tree=document.querySelector('profile-tree');return {width:innerWidth,tree:v(tree),treeWidth:tree?.getBoundingClientRect().width??0,main:v(document.querySelector('.window .content.main')),connect:[...document.querySelectorAll('.workspace-toolbar button.workspace-action')].some(e=>v(e)&&e.textContent.trim()==='Quick connect')}})()`)
}
async function closeFixtureTab(){
    const before=await tabNames(),attempts=connections
    assert.equal(before.filter(name=>name===fixture.ssh).length,1,'exact probe tab must be unique')
    const title=selectorText('tab-header.active .name',fixture.ssh)
    const close=`[...((${title})?.closest('tab-header')?.querySelectorAll('.buttons button')??[])].find(e=>e.textContent.trim()==='×')`
    const hover=await wait('active exact probe tab',()=>point(title))
    await cdp.call('Input.dispatchMouseEvent',{...hover,type:'mouseMoved',button:'none'})
    // The tab controls are opacity-animated on hover (250ms). Only accept a
    // fully revealed X whose center actually hit-tests to that same button.
    // Wait/recompute before clicking; never replay a click that reached X.
    const hit=()=>cdp.eval(`(()=>{const e=${close};if(!(${visible})(e)||e.disabled||Number(getComputedStyle(e.parentElement).opacity)<.99)return null;const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return h&&e.contains(h)?{x,y}:null})()`)
    let target=await wait('fully visible exact probe X hit',hit)
    await cdp.call('Input.dispatchMouseEvent',{...target,type:'mouseMoved',button:'none'})
    target=await wait('stable exact probe X center',async()=>{
        const a=await hit();if(!a)return false
        await delay(50);const b=await hit()
        return b&&Math.abs(a.x-b.x)<=1&&Math.abs(a.y-b.y)<=1?b:false
    })
    await cdp.eval(`(()=>{window.__wdCloseHit=false;document.addEventListener('click',event=>{const e=${close};window.__wdCloseHit=!!e&&event.isTrusted&&e.contains(event.target)},{once:true,capture:true});return true})()`)
    await cdp.call('Input.dispatchMouseEvent',{...target,type:'mousePressed',button:'left',buttons:1,clickCount:1})
    await cdp.call('Input.dispatchMouseEvent',{...target,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
    await wait('trusted exact probe X click hit',()=>cdp.eval('window.__wdCloseHit===true'),2000)
    await wait('probe tab closed',async()=>!(await tabNames()).includes(fixture.ssh),15000)
    assert.deepEqual(await tabNames(),before.filter(name=>name!==fixture.ssh),'only exact probe tab must close')
    assert.equal(connections,attempts,'closing probe must not open a connection')
}
try{
    await cdp.call('Runtime.enable');await cdp.call('Page.enable')
    const identity=await cdp.eval('({pid:process.pid,ppid:process.ppid,exe:process.execPath,normal:!window.safeModeReason})')
    assert.ok(identity.normal&&samePath(identity.exe,exe,true)&&identity.ppid===ownerPid,'wrong candidate renderer, owner or safe mode')
    evidence.rendererPid=identity.pid
    if(previous)assert.notEqual(identity.pid,previous.rendererPid)
    await cdp.eval(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setSize(1280,800);return true})()`)
    await wait('actual wide New session menu',treeVisible)
    if(mode==='normal'){
        // A real loopback-only TCP peer observes the unique Enter launch; it
        // intentionally closes every socket with no SSH auth or credential use.
        probe=createServer(socket=>{connections++;socket.destroy()})
        await new Promise((yes,no)=>{probe.once('error',no);probe.listen(0,'127.0.0.1',yes)})
        const probePort=probe.address().port
        evidence.probePort=probePort
        const endpoint='127.0.0.1:'+probePort
        const tabsBefore=await tabNames()

        const beforeCancel=await stableDigest()
        await openNew('New SSH session')
        await fillField('Name',fixture.cancelled)
        await wait('blank SSH host editor',()=>cdp.eval(`!!(${field('Host')})`))
        await fillField('Host','127.0.0.1')
        await cancel()
        assert.equal(await stableDigest(),beforeCancel,'Cancel changed config bytes')
        assert.ok(!(await configText()).includes(fixture.cancelled))
        assert.deepEqual(await tabNames(),tabsBefore)
        evidence.checks.cancelUnchanged=true

        await openNew('New session folder')
        await fillField('Name',fixture.group)
        await save()
        await wait('saved root folder',async()=> (await treeRows()).some(e=>e.name===fixture.group))
        await openNew('New SSH session')
        await fillField('Name',fixture.ssh)
        await wait('SSH provider fields',()=>cdp.eval(`!!(${field('Host')})&&!!(${field('Port')})&&!!(${field('Username')})`))
        await fillField('Host','127.0.0.1')
        await fillField('Port',String(probePort))
        await fillField('Username',fixture.user)
        await screenshot('session-tree-new-ssh-editor.png')
        await save()
        assert.equal(connections,0,'saving a profile attempted a connection')
        await wait('new SSH profile appears',async()=> (await treeRows()).some(e=>e.name===fixture.ssh))
        await groupMenu(fixture.group,'New serial session')
        await wait('selected parent folder',()=>cdp.eval(`(${field('Group')})?.value===${js(fixture.group)}`))
        await fillField('Name',fixture.serial)
        await wait('serial provider fields',()=>cdp.eval(`!!(${field('Device')})&&!!(${field('Baud rate')})`))
        await fillField('Device',fixture.com)
        await fillField('Baud rate','115200')
        await screenshot('session-tree-new-serial-in-group.png')
        await save()
        await wait('new serial profile appears',async()=> (await treeRows()).some(e=>e.name===fixture.serial))
        await groupMenu(fixture.group,'New session folder')
        await wait('nested parent folder',()=>cdp.eval(`(${field('Parent Group')})?.value===${js(fixture.group)}`))
        await fillField('Name',fixture.subgroup)
        await save()
        await wait('persisted exact fixture markers',persisted)
        await assertNested()
        assert.deepEqual(await tabNames(),tabsBefore)
        evidence.checks.blankCreateSavedNoConnection=true
        evidence.checks.nativeGroupCreate=true
        await screenshot('session-tree-created-group.png')
        await assertKeyboardNavigation()

        await querySearch(fixture.com,[fixture.serial])
        await screenshot('session-tree-search-com.png')
        await clearSearch()
        await noNewTab()
        await querySearch(fixture.user,[]) // username/auth settings are not an indexed endpoint
        await noNewTab()
        await querySearch(fixture.group,[fixture.serial])
        await clearSearch()
        const ambiguous=await querySearch('WD-RC6-TREE',[fixture.ssh,fixture.serial])
        assert.equal(ambiguous.length,2)
        await noNewTab()
        await querySearch(endpoint,[fixture.ssh])
        await screenshot('session-tree-search-ssh.png')
        evidence.checks.endpointAndFolderSearch=true
        evidence.checks.nonEndpointUserNotIndexed=true
        evidence.checks.emptyAndAmbiguousEnterNoLaunch=true

        // Real Chromium composition witness. Do not dispatch synthetic DOM
        // KeyboardEvents or call Angular handlers. The browser may consume
        // Enter as IME commit; either way it must not open another tab.
        await cdp.eval(`(()=>{const e=document.querySelector(${js(search)});e.focus();e.setSelectionRange(e.value.length,e.value.length);
            window.__wdTreeImeWitness={starts:0,ends:0,composingEnter:0};
            e.addEventListener('compositionstart',()=>window.__wdTreeImeWitness.starts++);
            e.addEventListener('compositionend',()=>window.__wdTreeImeWitness.ends++);
            e.addEventListener('keydown',k=>{if(k.key==='Enter'&&k.isComposing)window.__wdTreeImeWitness.composingEnter++});return true})()`)
        await cdp.call('Input.imeSetComposition',{text:'中',selectionStart:1,selectionEnd:1})
        await wait('real compositionstart witness',()=>cdp.eval('window.__wdTreeImeWitness.starts>0'))
        const treeEventsBeforeIme=await cdp.eval('window.__wdTreeKeys.filter(e=>e.tree).length')
        await noNewTab()
        assert.ok(await cdp.eval(`document.activeElement===document.querySelector(${js(search)})`),'IME lost search focus')
        assert.equal(await cdp.eval('window.__wdTreeKeys.filter(e=>e.tree).length'),treeEventsBeforeIme,'IME entered tree navigation')
        evidence.checks.keyboardImeScoped=true
        await cdp.call('Input.imeSetComposition',{text:'',selectionStart:0,selectionEnd:0})
        evidence.imeWitness=await cdp.eval('({starts:window.__wdTreeImeWitness.starts,ends:window.__wdTreeImeWitness.ends,composingEnter:window.__wdTreeImeWitness.composingEnter})')
        evidence.checks.imeCompositionNoLaunch=true
        await querySearch(endpoint,[fixture.ssh])
        await enter()
        await wait('actual unique Enter created exact SSH tab',async()=> (await tabNames()).includes(fixture.ssh))
        await wait('actual loopback TCP connection attempt',()=>connections>0)
        const after=await tabNames()
        assert.equal(after.length,tabsBefore.length+1)
        assert.equal(after.filter(x=>x===fixture.ssh).length,1)
        evidence.checks.uniqueEnterActualTabAndLoopback=true
        evidence.loopbackAttempts=connections
        await screenshot('session-tree-enter-opened.png')
        await closeFixtureTab()
        await fillExpr(query(search),endpoint) // restore input focus after terminal close
        await clearSearch()

        // Separate the existing unique search-Enter acceptance from an
        // explicit tree-row Enter. A second real loopback attempt and exactly
        // one selected SSH tab are mandatory, never a serial launch.
        const beforeRowEnter=await tabNames(),beforeRowAttempt=connections
        await focusTreeRow(fixture.ssh)
        await trustedKey('Enter',{consumed:false})
        await wait('actual row Enter opened matching SSH tab',async()=> (await tabNames()).includes(fixture.ssh))
        await wait('row Enter caused new loopback TCP attempt',()=>connections>beforeRowAttempt)
        const afterRowEnter=await tabNames()
        assert.equal(afterRowEnter.length,beforeRowEnter.length+1)
        assert.deepEqual(afterRowEnter.filter(name=>!beforeRowEnter.includes(name)),[fixture.ssh])
        assert.ok(!afterRowEnter.includes(fixture.serial),'must not open serial profile')
        evidence.checks.focusedRowEnterExactLoopback=true
        evidence.keyboardWitness=await cdp.eval(`window.__wdTreeKeys.filter(e=>e.tree&&e.trusted).length`)
        assert.ok(evidence.keyboardWitness>=22,'insufficient real tree key events')
        await screenshot('session-tree-focused-row-enter.png')
        await closeFixtureTab()

        const wide=await viewport()
        await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setContentSize(800,650);return true})()`)
        await wait('800 CSS-pixel narrow workspace',async()=>{const d=await viewport();return d.width===800&&!d.tree&&d.main&&d.connect})
        await screenshot('session-tree-narrow.png')
        await cdp.eval(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`)
        const restored=await wait('wide sidebar restores',async()=>{const d=await viewport();return d.width>=840&&d.tree&&d.main?d:null})
        assert.ok(Math.abs(restored.treeWidth-wide.treeWidth)<=1,'sidebar width preference lost')
        await assertNested()
        evidence.checks.narrowRestore=true
        // Real native context-menu entry: duplicate endpoint review must not
        // launch a terminal or copy the original synthetic username.
        async function duplicateReview(){
            await groupMenu(fixture.ssh,'Duplicate endpoint (review settings)...')
            assert.equal(await cdp.eval(`(${field('Name')})?.value`),fixture.ssh+' copy')
            assert.equal(await cdp.eval(`(${field('Host')})?.value`),'127.0.0.1')
            assert.equal(await cdp.eval(`Number((${field('Port')})?.value)`),probePort)
            assert.notEqual(await cdp.eval(`(${field('Username')})?.value`),fixture.user,'duplicate copied source username')
        }
        const beforeManage=connections, tabsManage=await tabNames(),configManage=await stableDigest()
        await duplicateReview();await cancel()
        assert.equal(await stableDigest(),configManage)
        assert.equal(connections,beforeManage);assert.deepEqual(await tabNames(),tabsManage)
        await duplicateReview();await fillField('Name','WD-RC10-SAFE-DUPLICATE');await fillField('Port','1')
        await save()
        await wait('duplicate endpoint saved with new name',async()=> (await treeRows()).some(e=>e.name==='WD-RC10-SAFE-DUPLICATE'))
        assert.equal(connections,beforeManage);assert.deepEqual(await tabNames(),tabsManage)
        assert.ok((await configText()).includes('WD-RC10-SAFE-DUPLICATE'))
        evidence.checks.nativeDuplicateCancelAndSaveNoConnection=true
        await screenshot('session-tree-native-duplicate-saved.png')
        const expandedRows=(await treeRows()).filter(e=>[fixture.ssh,fixture.serial,'WD-RC10-SAFE-DUPLICATE'].includes(e.name)).length
        assert.equal(expandedRows,3)
        await click('button[aria-label="Collapse all folders"]')
        await wait('actual collapse hides saved child profiles',async()=> !(await treeRows()).some(e=>[fixture.ssh,fixture.serial,'WD-RC10-SAFE-DUPLICATE'].includes(e.name)))
        assert.equal(connections,beforeManage);assert.deepEqual(await tabNames(),tabsManage)
        await click('button[aria-label="Expand all folders"]')
        await wait('actual expand restores saved profiles',async()=> (await treeRows()).filter(e=>[fixture.ssh,fixture.serial,'WD-RC10-SAFE-DUPLICATE'].includes(e.name)).length===3)
        assert.equal(connections,beforeManage);assert.deepEqual(await tabNames(),tabsManage)
        evidence.checks.expandCollapseAllWithoutConnection=true

    }else{
        assert.ok(await persisted(),'config after actual new process lost fixtures')
        await wait('visible persistent group and children',async()=>{const rows=await treeRows();return [fixture.group,fixture.subgroup,fixture.ssh,fixture.serial].every(n=>rows.some(x=>x.name===n))})
        await assertNested()
        await querySearch(fixture.com,[fixture.serial])
        await querySearch('127.0.0.1:'+previous.probePort,[fixture.ssh])
        await clearSearch()
        evidence.checks.actualNewProcessPersistence=true
        await screenshot('session-tree-after-restart.png')
    }
    // Do not publish raw renderer logs/config. Fail on runtime exception/layout
    // evidence; known synthetic loopback refusal is expected, not success of SSH auth.
    assert.equal(exceptions,0,'unexpected renderer runtime exception')
    assert.ok(!cdp.events.some(x=>/Cannot read properties of undefined \(reading ['"]x['"]\)|SplitTabDropZoneComponent\.layout|JIT compilation failed/i.test(x)))
    evidence.pass=true
    console.log('SESSION_TREE_GUI_PASS '+JSON.stringify(evidence))
}catch(error){
    evidence.failure=String(error.message).slice(0,300)
    try{await screenshot('session-tree-failure.png')}catch{}
    console.log('SESSION_TREE_GUI_FAILURE '+JSON.stringify(evidence))
    process.exitCode=1
}finally{
    if(probe)await new Promise(resolve=>probe.close(resolve))
    await writeFile(join(out,mode==='restart'?'session-tree-restart.json':'session-tree-gui.json'),JSON.stringify({...evidence,exceptions},null,2))
    cdp.close()
}
