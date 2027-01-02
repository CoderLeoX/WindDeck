// Optional Chromium source-template fixture. The menu, modal and confirmation
// platform adapters render test controls; no native Electron/backend operations.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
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
const baseline=process.env.BASELINE==='1'
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=async path=>baseline
    ?execFileSync('git',['show','da79b7d796d46239ad3fea32e0b16f36b35a90af:'+path],{cwd:root,encoding:'utf8'})
    :readFile(join(root,path),'utf8')
const base=new URL('../src/components/',import.meta.url)
const template=pug.render(await read('tabby-core/src/components/profileTree.component.pug'),{pretty:true})
const style=sass.compileString(await read('tabby-core/src/components/profileTree.component.scss')).css
function extract(text,cls,names,label){
    const ast=ts.createSourceFile(cls+'.ts',text,ts.ScriptTarget.Latest,true)
    const decl=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)===cls)
    assert.ok(decl)
    const members=decl.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
    assert.equal(members.length,names.length)
    return ts.transpileModule('class '+label+' { '+members.join('\n')+' }',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
}
const baseMethods=['openSessions','trackOpenSession','activateOpenSession','openSessionAdapter','profileSessionIndex','profileSessionSummary',
    'focusOpenProfileSession','isWindowsProfileTree','canManageProfiles','profileContextMenu','showProfileEditor','launchProfile','openProfileManager']
const groupMethods=['openSessionGroups','trackOpenSessionGroup','openSessionRootIndex','isOpenRootCollapsed','toggleOpenRootCollapsed']
const visibilityMethods=['readProfileGroupCollapse','persistProfileGroupCollapse','saveProfileGroupCollapse','canChangeAllGroups','setAllGroupsCollapsed']
const managementMethods=['managedProfile','moveFolderChoices','duplicateSavedEndpoint','canMoveWithoutDefaults','moveSavedProfile','hideSavedProfile']
const treeBody=extract(await read('tabby-core/src/components/profileTree.component.ts'),'ProfileTreeComponent',
    baseline?baseMethods:[...baseMethods,...groupMethods,...managementMethods,...visibilityMethods],'Actual')
const serviceBody=baseline?'class SourceService {}':extract(await read('tabby-core/src/services/profiles.service.ts'),'ProfilesService',
    ['resolveEditableProfile','setProfileHidden','newProfile'],'SourceService')
const settingsBody=baseline?'class Settings {}':extract(await read('tabby-settings/src/components/profilesSettingsTab.component.ts'),'ProfilesSettingsTabComponent',
    ['unblacklistProfile'],'Settings')
const entry=`
import 'zone.js'
import '@angular/compiler'
import { Component, Pipe, Input, NgZone } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { bootstrapApplication } from '@angular/platform-browser'
import { groupOpenSessions,getOpenSessions,indexOpenProfiles,nextOpenProfilePane,savedProfileKey,selectOpenSession } from './profileTreeOpenSessions.ts'
import { duplicateEndpointDraft,sessionFolderChoices } from './profileTreeManagement.ts'
import { showWorkspaceProfileEditor,openWorkspaceProfileManager } from './workspaceProfileActions.ts'
const Platform={Windows:'windows'}
class SplitTabComponent{}
class EditProfileModalComponent{}
class SettingsTabComponent{}
window.nodeRequire=()=>({EditProfileModalComponent,SettingsTabComponent})
const deepClone=structuredClone,slugify=s=>s.replace(/ /g,'-'),uuidv4=()=> 'synthetic-new-id'
${treeBody}
${serviceBody}
${settingsBody}
const sourceProfile={id:'build',name:'Build server',group:'A',type:'ssh',options:{host:'192.0.2.44',port:22,password:'SYNTHETIC-NOT-COPIED',user:'synthetic-user'}}
const sameName={id:'other',name:'Build server',group:'B',type:'ssh',options:{host:'192.0.2.45',port:22}}
const consoleProfile={id:'board',name:'Board serial',group:'C',type:'serial',options:{port:'COM47',baudrate:115200}}
const folders=[{id:'A',name:'Lab'},{id:'B',name:'Office'},{id:'C',name:'Servers',parentGroupId:'A'},
    {id:'D',name:'Servers',parentGroupId:'B'},{id:'E',name:'Sensitive',defaults:{ssh:{options:{user:'synthetic'}}}}]
const providers=[{id:'ssh'},{id:'serial'}]
const active={tabs:[{profile:sourceProfile,displayTitle:'existing build pane'}],activeTab:null,
    selectTab(root){this.activeTab=root;if(root instanceof SettingsTabComponent)manager++},
    openNewTabRaw({type,inputs}){const tab=new type();Object.assign(tab,inputs);this.tabs.push(tab);this.selectTab(tab);settingsOpened++}}
active.activeTab=active.tabs[0]
let dialog=null, menuItems=[], launches=0, saves=0, edits=0, manager=0, settingsOpened=0, lastDraft=null
const overlay=()=>document.getElementById('overlay')
function clearOverlay(){overlay().replaceChildren();dialog=null}
function renderMenu(items){
    menuItems=items
    clearOverlay()
    const menu=document.createElement('div');menu.className='native-menu-adapter'
    for(const item of items){
        if(item.type==='separator'){menu.append(document.createElement('hr'));continue}
        const button=document.createElement('button');button.textContent=item.label+(item.submenu?'  ›':'');button.disabled=item.enabled===false;button.dataset.label=item.label
        button.addEventListener('click',()=>{if(item.submenu)renderMenu(item.submenu);else{clearOverlay();item.click?.()}})
        menu.append(button)
    }
    overlay().append(menu)
}
function renderDialog(title,detail,buttons,choose,defaultId=1,editor=false){
    clearOverlay()
    const modal=document.createElement('div');modal.className='dialog-adapter'
    const h=document.createElement('strong');h.textContent=title;modal.append(h)
    const p=document.createElement('p');p.textContent=detail;modal.append(p)
    if(editor){const inp=document.createElement('input');inp.id='draft-name';inp.value=lastDraft.name;modal.append(inp)}
    const ops=document.createElement('div');ops.className='dialog-buttons'
    for(let i=0;i<buttons.length;i++){
        const b=document.createElement('button');b.dataset.label=buttons[i];b.textContent=buttons[i];b.addEventListener('click',()=>{const name=document.getElementById('draft-name')?.value;clearOverlay();choose(i,name)})
        ops.append(b);if(i===defaultId)queueMicrotask(()=>b.focus())
    }
    modal.append(ops);overlay().append(modal)
    dialog={title,detail,buttons,defaultId,editor}
}
class Fixture extends Actual{
    constructor(){
        super()
        this.hostApp={platform:'windows'}
        this.app=active
        this.translate={instant:(s,values={})=>s.replace(/\\{(\\w+)\\}/g,(_,key)=>String(values[key]??''))}
        this.filter='';this.profileTreeDestroyed=false;this.openSessionsCollapsed=false;this.collapsedOpenRoots=new WeakSet();this.canQuickConnect=false
        this.config={store:{profiles:[sourceProfile,sameName,consoleProfile],profileBlacklist:[]},
            enabledServices:xs=>xs,save:async()=>{saves++;this.rebuild()}}
        const service=new SourceService();service.config=this.config
        service.getProviders=()=>providers
        service.providerForProfile=p=>providers.find(x=>x.id===p.type)
        service.getSyncProfileGroups=()=>folders.map(g=>({...g}))
        service.resolveProfileGroup=id=>folders.find(g=>g.id===id)
        service.getProviderProfileGroupDefaults=(id,provider)=>folders.find(g=>g.id===id)?.defaults?.[provider.id]??{}
        service.launchProfile=()=>{launches++}
        this.profilesService=service
        this.platform={popupContextMenu:renderMenu,showMessageBox:options=>new Promise(resolve=>{
            renderDialog(options.message,options.detail??'',options.buttons,i=>resolve({response:i}),options.defaultId??0)
        })}
        this.ngbModal={open:type=>{
            if(type!==EditProfileModalComponent)throw Error('unexpected modal')
            const componentInstance={}
            const result=new Promise((resolve,reject)=>queueMicrotask(()=>{
                lastDraft=componentInstance.partialProfile
                renderDialog('Review duplicate endpoint','Synthetic editor adapter: explicit Save or Cancel. Authentication is not copied.',
                    ['Save','Cancel'],(i,name)=>i===0?resolve({...lastDraft,name}):reject(Error('cancel')),1,true)
            }))
            return {componentInstance,result}
        }}
        this.settings=new Settings()
        this.settings.config=this.config
        this.settings.profilesService=service
        this.rebuild()
        window.fixture=this
        window.snapshot=()=>({menus:menuItems.map(x=>x.label??'-'),dialog,focus:document.activeElement?.textContent?.trim(),
            profiles:this.config.store.profiles.map(p=>({id:p.id,name:p.name,group:p.group,keys:Object.keys(p.options??{}).sort()})),
            hidden:[...this.config.store.profileBlacklist],draft:lastDraft?{...lastDraft,options:{...lastDraft.options}}:null,
            visible:[...document.querySelectorAll('.profile-row a.tree-item')].map(row=>row.textContent.trim()),
            launches,saves,edits,manager,settingsOpened,paneCount:active.tabs.filter(x=>!(x instanceof SettingsTabComponent)).length,
        })
    }
    rebuild(){
        const groups=folders.map(g=>({...g,collapsed:false,children:[],profiles:[]}))
        for(const g of groups){g.profiles=this.config.store.profiles.filter(p=>p.group===g.id&&!this.config.store.profileBlacklist.includes(p.id))}
        for(const g of groups){if(g.parentGroupId)groups.find(x=>x.id===g.parentGroupId).children.push(g)}
        this.profileGroups=groups
        this.rootGroups=groups.filter(g=>!g.parentGroupId)
    }
    canCreateProfile(){return false}
    toggleGroupCollapse(group){group.collapsed=!group.collapsed}
    openConnectionSelector(){}
    createProfile(){}
    createProfileGroup(){}
    editProfile(){edits++}
    onFilterChange(){}
    openUniqueSearchResult(){}
    clearSessionSearch(){}
    groupContextMenu(){}
    startResize(){}
}
class Icon {constructor(){this.icon='';this.color=''}}
Input()(Icon.prototype,'icon');Input()(Icon.prototype,'color')
Component({standalone:true,selector:'profile-icon',template:'<span aria-hidden="true">◈</span>'})(Icon)
class Translate {transform(value){return value}}
Pipe({standalone:true,name:'translate'})(Translate)
Component({selector:'test-tree',standalone:true,imports:[CommonModule,FormsModule,Icon,Translate],template:${JSON.stringify(template)},styles:[${JSON.stringify(style)}]})(Fixture)
bootstrapApplication(Fixture).then(ref=>{
    const zone=ref.injector.get(NgZone)
    document.getElementById('show-hidden').addEventListener('click',()=>zone.run(()=>window.fixture.settings.unblacklistProfile(sourceProfile)))
    window.ready=true
}).catch(error=>{window.fixtureError=String(error?.stack??error);console.error(error)})
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'profile-management-fixture.js'},bundle:true,
    platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const html=`<!doctype html><html><head><meta charset="utf-8"><style>
:root{--theme-bg-more-2:#20242b;--theme-secondary:#384857;--theme-secondary-fg:#b8c7d3;--theme-primary:#8ec2ff;--spaciness:1}
*{box-sizing:border-box} body{margin:0;background:#171b21;color:#e8edf2;font:14px Arial,sans-serif} .d-flex{display:flex}.flex-column{flex-direction:column}.align-items-center{align-items:center}
.p-2{padding:8px}.mb-2{margin-bottom:8px}.mb-1{margin-bottom:4px}.ms-1{margin-left:4px}.ms-2{margin-left:8px}.me-auto{margin-right:auto}.w-100{width:100%}.h-100{height:100%}
.no-wrap{white-space:nowrap}.btn{font:inherit;color:inherit;background:transparent;border:0;cursor:pointer}.form-control{background:#171b21;color:inherit;padding:6px;border-radius:3px}.fw-semibold{font-weight:600}
.fa{display:inline-block;width:1em}.fa-circle-check:before{content:'✓'}.fa-window-restore:before{content:'▣'}.fa-chevron-right:before{content:'▸'}.fa-chevron-down:before{content:'▾'}
.profile-new-menu .dropdown-menu{display:none}.profile-new-menu>button{width:100%;border:1px solid #506172;padding:4px;border-radius:4px}.layout{height:100vh;display:grid;grid-template-columns:320px 1fr}test-tree{display:block;min-width:0}.terminal-mock{padding:20px;color:#a7b4c0;border-left:1px solid #384857}
#overlay{position:fixed;top:180px;left:105px;z-index:5}
.native-menu-adapter,.dialog-adapter{width:max-content;max-width:340px;background:#252c35;border:1px solid #596b7b;box-shadow:0 8px 20px #090b1077;border-radius:4px;padding:5px;color:#e8edf2}
.native-menu-adapter button{display:block;text-align:left;width:100%;padding:7px 14px;border:0;background:transparent;color:inherit;font:inherit;cursor:pointer}
.native-menu-adapter button:hover,.native-menu-adapter button:focus-visible{background:#384857}.native-menu-adapter button:disabled{opacity:.45;cursor:default}
.native-menu-adapter hr{border:0;border-top:1px solid #596b7b;margin:3px 5px}
.dialog-adapter{padding:14px}.dialog-adapter p{line-height:1.4}.dialog-buttons{display:flex;gap:7px}.dialog-buttons button,#show-hidden{background:#354654;color:inherit;padding:8px 12px;border:1px solid #697f91;border-radius:4px;cursor:pointer}
button:focus-visible{outline:2px solid #8ec2ff}.dialog-adapter input{padding:7px;background:#151a20;color:inherit;border:1px solid #596b7b;margin:0 0 12px}
</style></head><body><main class="layout"><test-tree></test-tree><div class="terminal-mock"><strong>WindDeck source-template fixture</strong><p>Native-menu/editor/confirmation adapters; synthetic tabs only.</p><button id="show-hidden">Existing Settings: Show profile</button></div></main><div id="overlay"></div>
<script src="/fixture.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const tmp=await mkdtemp(join(tmpdir(),'winddeck-profile-management-browser-'))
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
    const snap=()=>evaluate('snapshot()')
    const click=async(expression,button='left')=>{
        const b=await evaluate('(()=>{const el='+expression+';const b=el.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()')
        await cdp('Input.dispatchMouseEvent',{type:'mousePressed',...b,button,clickCount:1})
        await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',...b,button,clickCount:1})
    }
    const right=async index=>click('document.querySelectorAll(".profile-row a.tree-item")['+index+']','right')
    const choose=label=>click('[...document.querySelectorAll("#overlay button")].find(b=>b.dataset.label==='+JSON.stringify(label)+')')
    const screenshot=async path=>{if(path){const png=await cdp('Page.captureScreenshot',{format:'png'});await writeFile(path,Buffer.from(png.data,'base64'))}}
    if(!baseline){
        const count=(await snap()).visible.length
        assert.ok(count>0)
        await click(`document.querySelector('button[aria-label="Collapse all folders"]')`)
        await poll(async()=> (await snap()).visible.length===0)
        assert.equal((await snap()).launches,0)
        assert.ok(Object.values(await evaluate('JSON.parse(localStorage.profileGroupCollapsed)')).every(Boolean))
        await click(`document.querySelector('button[aria-label="Expand all folders"]')`)
        await poll(async()=> (await snap()).visible.length===count)
        assert.equal((await snap()).launches,0)
        assert.ok(Object.values(await evaluate('JSON.parse(localStorage.profileGroupCollapsed)')).every(x=>x===false))
    }
    await right(0)
    await poll(async()=> (await snap()).menus.length>0)
    if(baseline){
        assert.deepEqual((await snap()).menus,['Run','Edit profile'])
        await screenshot(process.env.SCREENSHOT_PATH)
        console.log('Exact parent source template: two native menu entries')
    }else{
        assert.deepEqual((await snap()).menus,['Run','Edit profile','-','Duplicate endpoint (review settings)...','Move to folder','Hide profile...','Manage profiles'])
        await screenshot(process.env.SCREENSHOT_PATH)
        await choose('Duplicate endpoint (review settings)...')
        await poll(async()=> (await snap()).dialog?.editor)
        let s=await snap()
        assert.deepEqual(s.draft.options,{host:'192.0.2.44',port:22})
        assert.equal(s.draft.id,undefined)
        await choose('Cancel')
        await poll(async()=> !(await snap()).dialog)
        assert.equal((await snap()).saves,0)
        await right(0);await choose('Duplicate endpoint (review settings)...')
        await poll(async()=> (await snap()).dialog?.editor)
        await choose('Save')
        await poll(async()=> (await snap()).saves===1)
        s=await snap()
        assert.equal(s.profiles.length,4)
        assert.equal(s.profiles.at(-1).id,'ssh:custom:Build-server-copy:synthetic-new-id')
        assert.deepEqual(s.profiles.at(-1).keys,['host','port'])
        await right(0);await choose('Move to folder')
        await screenshot(process.env.FOLDERS_SCREENSHOT_PATH)
        assert.ok((await snap()).menus.includes('Folder: Lab / Servers'))
        assert.ok((await snap()).menus.includes('Folder: Office / Servers'))
        await choose('Folder: Office / Servers')
        await poll(async()=> (await snap()).dialog?.title?.startsWith('Move'))
        assert.equal((await snap()).dialog.defaultId,1)
        assert.equal((await snap()).dialog.detail,'Office / Servers')
        await choose('Cancel')
        assert.equal((await snap()).saves,1)
        await right(0);await choose('Move to folder');await choose('Folder: Office / Servers')
        await poll(async()=> (await snap()).dialog?.title?.startsWith('Move'));await choose('Move')
        await poll(async()=> (await snap()).saves===2)
        s=await snap()
        assert.equal(s.profiles.find(p=>p.id==='build').group,'D')
        assert.equal(s.profiles.find(p=>p.id==='other').group,'B')
        // Lab copy, Board serial, Other Build, moved Build.
        await right(3);await choose('Move to folder');await choose('Folder: Sensitive')
        await poll(async()=> (await snap()).dialog?.title?.startsWith('Folder settings'))
        assert.equal((await snap()).saves,2);await choose('OK')
        await right(3);await choose('Hide profile...')
        await poll(async()=> (await snap()).dialog?.title?.startsWith('Hide'))
        assert.equal((await snap()).dialog.defaultId,1)
        await choose('Keep')
        assert.deepEqual((await snap()).hidden,[])
        await right(3);await choose('Hide profile...')
        await poll(async()=> (await snap()).dialog?.title?.startsWith('Hide'));await choose('Hide')
        await poll(async()=> {const s=await snap();return s.saves===3&&s.visible.length===3})
        s=await snap();assert.deepEqual(s.hidden,['build']);assert.equal(s.profiles.length,4);assert.equal(s.visible.length,3)
        await click('document.getElementById("show-hidden")')
        await poll(async()=> {const s=await snap();return s.saves===4&&s.visible.length===4})
        s=await snap();assert.deepEqual(s.hidden,[]);assert.equal(s.visible.length,4)
        assert.equal(s.launches,0);assert.equal(s.paneCount,1)
        await right(0);await choose('Manage profiles');await poll(async()=> (await snap()).manager===1)
        await right(0);await choose('Manage profiles');await poll(async()=> (await snap()).manager===2)
        s=await snap();assert.equal(s.settingsOpened,1);assert.equal(s.paneCount,1);assert.equal(s.launches,0)
        // Existing explicit Run is retained, unlike all management actions above.
        await right(0);await choose('Run');await poll(async()=> (await snap()).launches===1)
        console.log(JSON.stringify({passed:true,actualPug:true,actualAngular:true,actualTreeMethods:baseMethods.length+managementMethods.length,
            nativeBrowserEvents:true,menuPlatformAdapter:true,editorPlatformAdapter:true,exactDuplication:true,moveCancelAndSave:true,
            blockedGroupDefaults:true,folderExpandCollapseAll:true,hideCancelAndShow:true,settingsTabDeduplicated:true,managementAutolaunches:0,explicitRunLaunches:1,paneCount:1,physicalPorts:false},null,2))
    }
}finally{
    socket?.close();browser?.kill()
    await new Promise(resolve=>server.close(resolve))
    await rm(tmp,{recursive:true,force:true}).catch(()=>{})
}
