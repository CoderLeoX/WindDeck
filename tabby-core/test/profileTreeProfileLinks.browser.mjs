// Optional Chromium source-template fixture; no Electron, devices or endpoints.
// Run with CHROMIUM_EXECUTABLE and the dev dependencies plus test-only esbuild.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import * as sass from 'sass'
import { build } from 'esbuild'

const executable=process.env.CHROMIUM_EXECUTABLE
assert.ok(executable,'Set CHROMIUM_EXECUTABLE to Chromium')
const base=new URL('../src/components/',import.meta.url)
const source=await readFile(new URL('profileTree.component.ts',base),'utf8')
const template=pug.render(await readFile(new URL('profileTree.component.pug',base),'utf8'),{pretty:true})
const style=sass.compileString(await readFile(new URL('profileTree.component.scss',base),'utf8')).css
const ast=ts.createSourceFile('profileTree.component.ts',source,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='ProfileTreeComponent')
assert.ok(cls)
const names=['openSessions','openSessionGroups','trackOpenSessionGroup','openSessionRootIndex','isOpenRootCollapsed','toggleOpenRootCollapsed','trackOpenSession','activateOpenSession','openSessionAdapter','profileSessionIndex','profileSessionSummary',
    'focusOpenProfileSession','isWindowsProfileTree','navigateTree','launchProfile','currentOpenSession','openSessionContextMenu','closeOpenSession','canRevealSavedProfile','revealSavedProfile']
const actual=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(actual.length,names.length)
const body=ts.transpileModule('class Actual { '+actual.join('\n')+' }',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const entry=`
import 'zone.js'
import '@angular/compiler'
import { Component, Pipe, Input, NgZone } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { bootstrapApplication } from '@angular/platform-browser'
import { groupOpenSessions,getOpenSessions,indexOpenProfiles,nextOpenProfilePane,savedProfileKey,selectOpenSession } from './profileTreeOpenSessions.ts'
const Platform={Windows:'windows'}
class SplitTabComponent{
    constructor(...tabs){this.tabs=tabs;this.focused=tabs[0]}
    getAllTabs(){return this.tabs}
    getFocusedTab(){return this.focused}
    focus(tab){this.focused=tab}
}
${body}
const p=(id,name,type='ssh')=>({id,name,type,icon:'fas fa-terminal'})
const build=p('build','Build server')
const other=p('other','Build server')
const consoleProfile=p('board','Board serial','serial')
const old=p(undefined,'Legacy config')
const closed=p('closed','Not open')
const leaf=(profile,displayTitle)=>({profile,displayTitle})
const b1=leaf(build,'build pane 1'),b2=leaf(build,'build pane 2'),board=leaf(consoleProfile,'board pane'),same=leaf(other,'same named pane')
const split=new SplitTabComponent(b1,board), launched=[]
let finishClose, closeCalls=0, checkedClose=false, pendingDialog
const active={tabs:[split,b2,same],activeTab:same,selectTab(root){this.activeTab=root},
    closeTab:async(tab,check,ignorePinned)=>{
        closeCalls++;checkedClose=check===true&&ignorePinned===undefined
        if(tab!==b1)throw Error('wrong exact pane')
        await new Promise(resolve=>{finishClose=()=>{split.tabs=split.tabs.filter(t=>t!==tab);resolve()}})
    }}
const scrolls=[]
HTMLElement.prototype.scrollIntoView=function(){if(this.dataset?.savedProfileId)scrolls.push([this.dataset.savedProfileType,this.dataset.savedProfileId])}
let menuItems
const overlay=()=>document.getElementById('overlay')
const closeOverlay=()=>overlay().replaceChildren()
function renderMenu(items){
    menuItems=items;closeOverlay()
    for(const item of items){
        const button=document.createElement('button');button.textContent=item.label;button.disabled=item.enabled===false
        button.onclick=()=>{closeOverlay();item.click()};overlay().append(button)
    }
}
function renderDialog(options){return new Promise(resolve=>{
    pendingDialog=options;closeOverlay()
    for(let i=0;i<options.buttons.length;i++){
        const button=document.createElement('button');button.textContent=options.buttons[i]
        button.onclick=()=>{pendingDialog=null;closeOverlay();resolve({response:i})};overlay().append(button)
        if(i===options.defaultId)queueMicrotask(()=>button.focus())
    }
})}
class Fixture extends Actual{
    constructor(){
        super()
        this.hostApp={platform:'windows'}
        this.translate={instant:(x,values={})=>x.replace(/\\{(\\w+)\\}/g,(_,key)=>String(values[key]??''))}
        this.app=active
        this.config={store:{commandBlacklist:[]}}
        this.closingOpenSession=false
        this.platform={popupContextMenu:renderMenu,showMessageBox:renderDialog}
        this.filter=''
        this.profileTreeDestroyed=false;this.treeGeneration=0
        this.openSessionsCollapsed=false;this.collapsedOpenRoots=new WeakSet()
        this.canQuickConnect=false
        this.canManageProfiles=false
        this.profilesService={launchProfile(profile){launched.push(profile.id)}}
        this.rootGroups=[{id:'g1',name:'Servers',collapsed:false,profiles:[build,other,old],children:[
            {id:'g2',name:'Hardware',collapsed:false,profiles:[consoleProfile,closed],children:[]}
        ]}]
        window.fixture=this
        window.getSnapshot=()=>({
            selected:active.activeTab===split?split.focused?.displayTitle:active.activeTab?.displayTitle,launched:[...launched],
            exactSelected:active.activeTab===split?split.focused===b1?'b1':'board':active.activeTab===b2?'b2':'same',
            openCount:document.querySelectorAll('.open-session-row').length,
            splitCount:split.tabs.length,closeCalls,checkedClose,pendingDialog,scrolls:[...scrolls],
            blocked:menuItems?.[2]?.enabled===false,
            menuLabels:menuItems?.map(x=>x.label)??[],
            rows:[...document.querySelectorAll('.profile-row')].map(row=>({
                name:row.querySelector('a.tree-item').textContent.trim(),
                count:row.querySelector('.profile-open-count')?.textContent.trim()??null,
                active:row.classList.contains('profile-row-active'),
                ariaCurrent:row.querySelector('.profile-open-switch')?.getAttribute('aria-current')??null,
            })),
            focus:document.activeElement?.textContent.trim(),
        })
    }
    managedProfile(profile){return [build,other,consoleProfile,closed].find(p=>savedProfileKey(p)===savedProfileKey(profile))}
    canCreateProfile(){return false}
    toggleGroupCollapse(group){group.collapsed=!group.collapsed}
    openConnectionSelector(){}
    createProfile(){}
    createProfileGroup(){}
    openProfileManager(){}
    onFilterChange(){}
    openUniqueSearchResult(){}
    clearSessionSearch(){}
    groupContextMenu(){}
    profileContextMenu(){}
    startResize(){}
}
class Icon {constructor(){this.icon='';this.color=''}}
Input()(Icon.prototype,'icon');Input()(Icon.prototype,'color')
Component({standalone:true,selector:'profile-icon',template:'<span aria-hidden="true">◈</span>'})(Icon)
class Translate {transform(value){return value}}
Pipe({standalone:true,name:'translate'})(Translate)
Component({selector:'profile-tree',standalone:true,imports:[CommonModule,FormsModule,Icon,Translate],template:${JSON.stringify(template)},styles:[${JSON.stringify(style)}]})(Fixture)
bootstrapApplication(Fixture).then(ref=>{
    const zone=ref.injector.get(NgZone)
    window.removeBuildPanes=()=>zone.run(()=>{split.tabs=[board]; active.tabs=[split,same]})
    window.setSameTitle=()=>zone.run(()=>{b1.displayTitle=b2.displayTitle=same.displayTitle='Shared'})
    window.moveFirstPane=()=>zone.run(()=>{split.tabs=[board];active.tabs=[split,b1,b2,same]})
    window.restoreFirstPane=()=>zone.run(()=>{split.tabs=[b1,board];active.tabs=[split,b2,same]})
    window.pinFirst=pin=>zone.run(()=>{b1.effectivelyPinned=pin})
    window.finishClose=()=>zone.run(()=>{finishClose()})
    window.ready=true
}).catch(error=>{window.fixtureError=String(error?.stack??error);console.error(error)})
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'profile-links-fixture.js'},bundle:true,
    platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const html=`<!doctype html><html><head><meta charset="utf-8"><style>
:root{--theme-bg-more-2:#20242b;--theme-secondary:#384857;--theme-secondary-fg:#b8c7d3;--theme-primary:#8ec2ff;--spaciness:1}
*{box-sizing:border-box} body{margin:0;background:#171b21;color:#e8edf2;font:14px Arial,sans-serif} .d-flex{display:flex}.flex-column{flex-direction:column}.align-items-center{align-items:center}
.p-2{padding:8px}.mb-2{margin-bottom:8px}.mb-1{margin-bottom:4px}.ms-1{margin-left:4px}.ms-2{margin-left:8px}.me-auto{margin-right:auto}.w-100{width:100%}.h-100{height:100%}
.no-wrap{white-space:nowrap}.btn{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer}.form-control{background:#171b21;color:inherit;padding:6px;border-radius:3px}.fw-semibold{font-weight:600}
.fa{display:inline-block;width:1em}.fa-circle-check:before{content:'✓'}.fa-window-restore:before{content:'▣'}.fa-chevron-right:before{content:'▸'}.fa-chevron-down:before{content:'▾'}
.layout{height:100vh;display:grid;grid-template-columns:320px 1fr}profile-tree{display:block;min-width:0}.terminal-mock{padding:20px;color:#a7b4c0;border-left:1px solid #384857}

#overlay{position:fixed;top:100px;left:200px;z-index:5;background:#344351;display:flex;flex-direction:column} #overlay button{padding:9px;border:1px solid #8193a2;background:#344351;color:white}
</style></head><body><main class="layout"><profile-tree></profile-tree><div class="terminal-mock"><strong>WindDeck source-template fixture</strong><p>Stub tabs; no real endpoint, serial or TX.</p></div></main>
<div id="overlay"></div><script src="/fixture.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const tmp=await mkdtemp(join(tmpdir(),'winddeck-profile-link-browser-'))
let browser,socket
const delay=ms=>new Promise(r=>setTimeout(r,ms))
const poll=async fn=>{for(let i=0;i<160;i++){try{const v=await fn();if(v)return v}catch{}await delay(50)}throw Error('browser fixture timeout')}
try{
    browser=spawn(executable,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+tmp,'about:blank'],{stdio:'ignore'})
    const port=await poll(async()=>Number((await readFile(join(tmp,'DevToolsActivePort'),'utf8')).split('\n')[0]))
    const page=await poll(async()=> (await fetch('http://127.0.0.1:'+port+'/json/list').then(x=>x.json())).find(x=>x.type==='page'))
    assert.equal(new URL(page.webSocketDebuggerUrl).hostname,'127.0.0.1')
    socket=new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((yes,no)=>{socket.addEventListener('open',yes,{once:true});socket.addEventListener('error',no,{once:true})})
    let id=0;const requests=new Map
    socket.addEventListener('message',e=>{const m=JSON.parse(e.data),p=requests.get(m.id);if(p){requests.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}else if(m.method==='Runtime.consoleAPICalled'&&m.params.type==='error')console.error('browser:',JSON.stringify(m.params.args))})
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{requests.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
    const evaluate=async expression=>{const response=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert.ok(!response.exceptionDetails,JSON.stringify(response.exceptionDetails));return response.result.value}
    await cdp('Runtime.enable')
    await cdp('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'})
    const boot=await poll(()=>evaluate('window.ready===true?"ready":(window.fixtureError||false)'))
    assert.equal(boot,'ready')
    const snapshot=()=>evaluate('getSnapshot()')
    const press=async key=>{
        const data={key,code:key===' '?'Space':key,windowsVirtualKeyCode:key===' '?32:key==='ArrowDown'?40:13}
        await cdp('Input.dispatchKeyEvent',{type:'keyDown',...data,...(key==='Enter'?{text:'\r'}:key===' '?{text:' '}:{} )})
        await cdp('Input.dispatchKeyEvent',{type:'keyUp',...data})
        return snapshot()
    }
    const pick=async(index,selector)=>evaluate('document.querySelectorAll(".profile-row")['+index+'].querySelector('+JSON.stringify(selector)+').focus(); true')
    const click=async(index,selector,count=1)=>{
        const b=await evaluate('(()=>{const b=document.querySelectorAll(".profile-row")['+index+'].querySelector('+JSON.stringify(selector)+').getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()')
        for(let n=1;n<=count;n++){
            await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...b,button:'left',clickCount:n})
            await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...b,button:'left',clickCount:n})
        }
        return snapshot()
    }
    let snap=await snapshot()
    if(!snap.rows.length) console.error(await evaluate('document.querySelector("profile-tree").innerHTML'))
    assert.deepEqual(snap.rows.map(x=>[x.count,x.active]),[['2',false],['1',true],[null,false],['1',false],[null,false]])
    snap=await click(0,'.profile-open-switch')
    assert.equal(snap.selected,'build pane 1')
    assert.deepEqual(snap.launched,[])
    if(process.env.SCREENSHOT_PATH){
        const png=await cdp('Page.captureScreenshot',{format:'png'})
        await writeFile(process.env.SCREENSHOT_PATH,Buffer.from(png.data,'base64'))
    }
    await pick(0,'.profile-open-switch')
    snap=await press('Enter')
    assert.equal(snap.selected,'build pane 2')
    snap=await click(3,'.profile-open-switch')
    assert.equal(snap.selected,'board pane')
    assert.equal(snap.rows[3].ariaCurrent,'true')
    assert.deepEqual(snap.launched,[])
    await pick(0,'a.tree-item')
    snap=await press('ArrowDown')
    assert.match(snap.focus,/Build server/)
    assert.deepEqual(snap.launched,[])
    await pick(0,'a.tree-item')
    snap=await press('Enter')
    assert.deepEqual(snap.launched,['build'])
    snap=await click(1,'a.tree-item',2)
    assert.deepEqual(snap.launched,['build','other'])
    await evaluate('setSameTitle();true')
    const clickTarget=async(expression,button='left')=>{
        const b=await evaluate('(()=>{const b=('+expression+').getBoundingClientRect();return{x:b.x+b.width/2,y:b.y+b.height/2}})()')
        await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...b,button,clickCount:1})
        await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...b,button,clickCount:1})
    }
    const rightFirst=()=>clickTarget('document.querySelectorAll(".open-session-row")[0]','right')
    const choose=text=>clickTarget('[...document.querySelectorAll("#overlay button")].find(x=>x.textContent==='+JSON.stringify(text)+')')
    // Focus exact first split leaf, all three names currently identical.
    await rightFirst();await poll(async()=> (await snapshot()).menuLabels.length===4)
    await choose('Focus session')
    assert.equal((await snapshot()).exactSelected,'b1')
    // Locate saved configuration does not focus the opened row or launch.
    await clickTarget('document.querySelectorAll(".open-session-row")[1]','right')
    await choose('Locate saved session');await poll(async()=> (await snapshot()).scrolls.length===1)
    snap=await snapshot();assert.deepEqual(snap.scrolls,[['serial','board']]);assert.equal(snap.exactSelected,'b1')
    await rightFirst();await evaluate('moveFirstPane();true');await choose('Locate saved session')
    assert.equal((await snapshot()).scrolls.length,1);await evaluate('restoreFirstPane();true')

    // Close cancellation is native adapter's focused default.
    await rightFirst();await choose('Close session...')
    await poll(async()=> (await snapshot()).pendingDialog)
    snap=await snapshot();assert.equal(snap.pendingDialog.defaultId,1);assert.equal(snap.focus,'Cancel')
    await choose('Cancel');await poll(async()=> !(await snapshot()).pendingDialog)
    assert.equal((await snapshot()).closeCalls,0)
    // Pinned leaf must not be closable.
    await evaluate('pinFirst(true);true');await rightFirst()
    assert.equal((await snapshot()).blocked,true)
    await choose('Focus session');await evaluate('pinFirst(false);true')
    // Move after menu and before clicking: stale action does not close.
    await rightFirst();await evaluate('moveFirstPane();true');await choose('Close session...')
    assert.equal((await snapshot()).closeCalls,0);assert.equal((await snapshot()).pendingDialog,null)
    await evaluate('restoreFirstPane();true')
    // Move after opening confirmation: stale confirmation does not close.
    await rightFirst();await choose('Close session...');await poll(async()=> (await snapshot()).pendingDialog)
    await evaluate('moveFirstPane();true');await choose('Close')
    await poll(async()=> !(await snapshot()).pendingDialog)
    assert.equal((await snapshot()).closeCalls,0)
    await evaluate('restoreFirstPane();true')
    // Explicit close only target leaf; simulate async AppService drain boundary.
    await rightFirst();await choose('Close session...');await poll(async()=> (await snapshot()).pendingDialog)
    await choose('Close');await poll(async()=> (await snapshot()).closeCalls===1)
    snap=await snapshot();assert.equal(snap.checkedClose,true);assert.equal(snap.openCount,4);assert.equal(snap.splitCount,2)
    await evaluate('finishClose();true')
    await poll(async()=> (await snapshot()).openCount===3)
    snap=await snapshot();assert.equal(snap.splitCount,1);assert.equal(snap.rows[0].count,'1');assert.equal(snap.rows[1].count,'1');assert.equal(snap.rows[3].count,'1')
    assert.equal(snap.closeCalls,1);assert.deepEqual(snap.launched,['build','other'])
    await evaluate('removeBuildPanes();true')
    await poll(async()=>!(await snapshot()).rows[0].count)
    snap=await snapshot()
    assert.equal(snap.rows[0].count,null)
    assert.equal(snap.rows[1].count,'1')
    assert.equal(snap.rows[3].count,'1')
    console.log(JSON.stringify({passed:true,actualPug:true,actualAngular:true,actualSourceMethods:names.length,
        nativeBrowserEvents:true,highlightedExactProfile:true,splitPaneCycle:true,legacyLaunchGestures:true,closedBadgeRemoved:true,explorerMenuExactIdentity:true,defaultCancel:true,pinnedBlocked:true,staleMenuAndDialogBlocked:true,asyncCloseBoundary:true,splitSiblingRetained:true,physicalPorts:false},null,2))
}finally{
    socket?.close();browser?.kill()
    await new Promise(resolve=>server.close(resolve))
    await rm(tmp,{recursive:true,force:true}).catch(()=>{})
}
