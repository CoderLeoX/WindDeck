// Real Angular root Pug sections + NgbDropdown, synthetic panel and active-session adapters.
// No physical IO, process control, credentials or actual recording files.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import ts from 'typescript'
import pug from 'pug'
import * as sass from 'sass'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
const require=createRequire(import.meta.url)
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const executable=process.env.CHROMIUM_EXECUTABLE;assert.ok(executable,'Set CHROMIUM_EXECUTABLE')
const rootPug=read('tabby-core/src/components/appRoot.component.pug')
const top=rootPug.slice(rootPug.indexOf('nav.workspace-menubar'),rootPug.indexOf('\n.window.d-flex'))
const sidebar=rootPug.slice(rootPug.indexOf('.window.d-flex'),rootPug.indexOf('    .content.main.h-100'))
const bottom=rootPug.slice(rootPug.indexOf('// A shortcut strip'),rootPug.indexOf('\nng-template(ngbModalContainer)'))
const main=`    .fixture-terminal
        span#running {{tick}}
        span#sessionId simulated session {{session.id}}
        textarea(aria-label='Terminal adapter', (input)='onTerminalInput($event)')
        button(type='button') Stop test recording
`
const template=pug.render(top+'\n'+sidebar+main+'\n'+bottom,{doctype:'html'})
const src=read('tabby-core/src/components/appRoot.component.ts')
const ast=ts.createSourceFile('appRoot.component.ts',src,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='AppRootComponent')
const names=['showWorkbench','showWindowsProfileControls','showProfileSidebar','showSessionStatusBar','toggleWorkspaceFocusLayout','toggleProfileTree','toggleQuickBarPanel','toggleSessionStatusBar','workspaceSidebarOnRight','readWorkspaceSidebarDock','canDockWorkspaceSidebar','toggleWorkspaceSidebarDock','runWorkspaceAction','canNavigateWorkspaceTabs','canNavigateWorkspacePanes','canFocusWorkspacePane','workspaceNavigatorLauncherBlur','setWorkspaceTabLocation']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(methods.length,names.length)
const body=ts.transpileModule('class ActualRoot{'+methods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const style=sass.compileString(read('tabby-core/src/components/appRoot.component.scss')).css
const treeStyle=sass.compileString(read('tabby-core/src/components/profileTree.component.scss')).css
const treeSource=read('tabby-core/src/components/profileTree.component.ts')
const treeAst=ts.createSourceFile('profileTree.component.ts',treeSource,ts.ScriptTarget.Latest,true)
const treeClass=treeAst.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(treeAst)==='ProfileTreeComponent')
const resizeNames=['startResize','onMouseMove','stopResize','panelWidth']
const resizeMethods=treeClass.members.filter(x=>resizeNames.includes(x.name?.getText(treeAst))).map(x=>x.getText(treeAst).replace(/^@Host[^\n]+\n/gm,''))
assert.equal(resizeMethods.length,5)
const treeBody=ts.transpileModule('class ActualTree{'+resizeMethods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const treePug=read('tabby-core/src/components/profileTree.component.pug')
const grabber=pug.render(treePug.slice(treePug.lastIndexOf('\n.grabber')),{doctype:'html'})
const entry=`
import 'zone.js';import '@angular/compiler';import '@angular/localize/init';
import {Component,Pipe,Input,HostBinding,HostListener} from '@angular/core';import {CommonModule} from '@angular/common';
import {bootstrapApplication} from '@angular/platform-browser';import {NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';
import {canShowWindowsProfileTree,windowsProfileTreeWidth} from './tabby-core/src/components/profileTreeLayout.ts';
const Platform={Windows:'windows',macOS:'macOS'}
// This fixture uses the ordinary single-tab adapter; spatial split behavior has its own real-browser gate.
class SplitTabComponent {}
${body}
${treeBody}
let nextId=0,destroyed=0
class FakeTree extends ActualTree {
 constructor(){super();this.id=++nextId;this.dockRight=false;this.isWindowsProfileTree=true;this.panelMinWidth=200;this.panelMaxWidth=600;this.panelInternalWidth=Number(localStorage.profileTreeWidth??300);this.panelIsResizing=false;window.treeInstance=this}
 ngOnDestroy(){destroyed++}
}
Input()(FakeTree.prototype,'dockRight');HostBinding('class.workspace-dock-right')(FakeTree.prototype,'dockRight');HostBinding('style.width.px')(FakeTree.prototype,'panelWidth');
HostListener('document:mousemove',['$event'])(FakeTree.prototype,'onMouseMove');HostListener('document:mouseup')(FakeTree.prototype,'stopResize');
Component({selector:'profile-tree',standalone:true,styles:[${JSON.stringify(treeStyle)}],template:'<div class="tree-instance">Sidebar instance {{id}} <input aria-label="Tree filter"></div><div class="fake-scroll" style="height:100px;overflow:auto"><div style="height:1000px">Scrollable groups</div></div>'+${JSON.stringify(grabber)}})(FakeTree)
class TranslatePipe{transform(x){return x}};Pipe({name:'translate',standalone:true})(TranslatePipe)
class Fixture extends ActualRoot{
 constructor(){super();this.ready=true;this.Platform=Platform;this.viewportWidth=window.innerWidth;this.workspaceFocusLayout=false;
 this.hostApp={platform:'windows'};this.hostWindow={isFullscreen:false};this.saves=0;this.actions=0;this.tx='';this.lastAction='';this.app={activeTab:null,tabs:[]};
 this.commands={getActiveContexts:()=>[{tab:this.app.activeTab}],getCommandsWithContexts:async contexts=>contexts[0].tab?['duplicate-tab','rename-tab','pin-tab','close-tab','split-l','split-t','previous-tab','next-tab','toggle-last-tab','pane-nav-previous','pane-nav-next','pane-maximize','save-split-tab-as-profile'].map(name=>({id:'core:'+name,run:async()=>{this.lastAction='core:'+name;this.actions++}})):[]};
 this.config={store:{commandBlacklist:[],showProfileTree:true,showSessionStatusBar:true,appearance:{frame:'full',tabsLocation:'top'},terminal:{showQuickBarPanel:true}},save:async()=>{this.saves++}};
 this.session={id:'unchanged',recording:true};this.tick=0;this.sessionStatus={open:true,title:'Synthetic SSH',protocol:'SSH',serialDetails:''};this.workspaceConnection={phase:'Connected',canReconnect:true,canDisconnect:true};
 this.quickBarProvider={groups:[{title:'Test',commands:[{title:'Sample'}]}],get visibleGroups(){return this.groups},available:true,target:'Synthetic'};
 this.canCreateSavedSession=false;
 setInterval(()=>this.tick++,25);window.addEventListener('resize',()=>this.viewportWidth=window.innerWidth);
 window.fixture=this;window.snapshot=()=>({saves:this.saves,config:structuredClone(this.config.store),focus:this.workspaceFocusLayout,
    sidebarCreated:nextId,sidebarDestroyed:destroyed,tx:this.tx,actions:this.actions,tick:this.tick,session:this.session.id,recording:this.session.recording,dock:this.workspaceSidebarOnRight,storedSide:localStorage.profileTreeDockSide,storedWidth:localStorage.profileTreeWidth,treeId:window.treeInstance?.id,
    toolbarWidth:document.querySelector('.workspace-toolbar').clientWidth,toolbarScroll:document.querySelector('.workspace-toolbar').scrollWidth});
 }
 get canSplitWorkspace(){return !!this.app.activeTab}
 hasProtocol(){return true}canCreateWorkspaceProtocol(){return false}newWorkspaceSession(){}openProfileManager(){}openProtocol(){this.actions++}showCommands(){this.actions++}runCurrentConnectionAction(){this.actions++}trackQuickBarIndex(i){return i}activateQuickBarItem(){this.actions++}
 onTerminalInput(e){this.tx=e.target.value}
}
Component({selector:'app-root',standalone:true,imports:[CommonModule,NgbDropdownModule,TranslatePipe,FakeTree],template:${JSON.stringify(template)},styles:[${JSON.stringify(style)}]})(Fixture);
bootstrapApplication(Fixture).catch(console.error)
`
const temp=mkdtempSync(join(tmpdir(),'winddeck-focus-layout-'))
const entryPath=join(temp,'fixture.mjs'),out=join(temp,'app.js')
writeFileSync(entryPath,entry.replace("'./tabby-core/src/components/profileTreeLayout.ts'",JSON.stringify(resolve(root,'tabby-core/src/components/profileTreeLayout.ts'))))
await build({entryPoints:[entryPath],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
const css=`body{background:#18212a;color:#d5e2eb;font:13px system-ui;margin:0} app-root{--theme-bg-more-2:#22303a;--theme-secondary:#43535f;--theme-secondary-fg:#ebfffc;--spaciness:1} .btn,.dropdown-menu{color:#d6e2eb}.dropdown-menu{background:#334050;border:1px solid #596b7b}.dropdown-item{color:#e3effa}.dropdown-item:hover{background:#4a5b70;color:#fff}profile-tree{width:240px;background:#273540}.tree-instance{padding:14px}.fixture-terminal{flex:1;padding:12px;background:#14212a;min-width:0}.fixture-terminal textarea{display:block;color:#e3f0fc;background:#14212a;min-width:95%;height:42vh}.fixture-terminal span{padding-right:10px}.fixture-terminal button{display:block}`
const bootstrap=readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${bootstrap}\n${css}</style></head><body><app-root></app-root><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1024,height:660}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot)
 const snap=()=>page.evaluate(()=>window.snapshot())
 const sidebar=page.locator('profile-tree'),status=page.locator('.workspace-session-status'),saved=page.locator('.workspace-quickbar-panel')
 const initial=await snap();assert.equal(initial.sidebarCreated,1)
 assert.equal(await sidebar.isVisible(),true);assert.equal(await status.isVisible(),true);assert.equal(await saved.isVisible(),true)
 const original=initial.config
 const layoutDock=page.getByRole('button',{name:'Layout',exact:true})
 const terminal=page.locator('.fixture-terminal')
 const side=async()=>({tree:await sidebar.boundingBox(),term:await terminal.boundingBox(),grab:await sidebar.locator('.grabber').boundingBox()})
 const left=await side();assert.ok(left.tree.x < left.term.x);assert.ok(left.grab.x>left.tree.x+left.tree.width-10)
 await sidebar.getByRole('textbox',{name:'Tree filter'}).fill('keep this filter')
 await sidebar.locator('.fake-scroll').evaluate(x=>x.scrollTop=260)
 const initialScroll=await sidebar.locator('.fake-scroll').evaluate(x=>x.scrollTop)
 assert.equal(initialScroll,260)
 if(process.env.DOCK_BEFORE_SCREENSHOT)await page.screenshot({path:process.env.DOCK_BEFORE_SCREENSHOT})
 await layoutDock.click();await page.getByRole('button',{name:'Dock sidebar right',exact:true}).click()
 let right=await side();assert.ok(right.term.x < right.tree.x);assert.ok(right.grab.x<right.tree.x+2)
 assert.equal((await snap()).dock,true);assert.equal((await snap()).storedSide,'right');assert.equal((await snap()).treeId,initial.treeId)
 assert.equal(await sidebar.getByRole('textbox',{name:'Tree filter'}).inputValue(),'keep this filter')
 assert.equal(await sidebar.locator('.fake-scroll').evaluate(x=>x.scrollTop),initialScroll)
 assert.equal((await snap()).saves,0);assert.equal((await snap()).actions,0);assert.equal((await snap()).tx,'')
 await page.mouse.move(right.grab.x+3,right.grab.y+10);await page.mouse.down();await page.mouse.move(right.grab.x-27,right.grab.y+10,{steps:4});await page.mouse.up()
 const grown=await side();assert.equal(Math.round(grown.tree.width-right.tree.width),30);assert.equal(Number((await snap()).storedWidth),Math.round(grown.tree.width));assert.equal((await snap()).treeId,initial.treeId)
 if(process.env.DOCK_AFTER_SCREENSHOT)await page.screenshot({path:process.env.DOCK_AFTER_SCREENSHOT})
 const focus=page.getByRole('button',{name:'Focus layout',exact:true})
 await focus.focus();await focus.press('Space')
 assert.equal((await snap()).focus,true)
 for(const p of [sidebar,status,saved,page.locator('.workspace-quick-actions')]){assert.equal(await p.isVisible(),false);assert.equal(await p.count(),1)}
 assert.equal(await page.getByRole('button',{name:'Stop test recording'}).isVisible(),true)
 assert.equal((await snap()).sidebarCreated,1);assert.equal((await snap()).sidebarDestroyed,0)
 await page.getByRole('textbox',{name:'Terminal adapter'}).fill('no shortcut interception')
 const during=await snap();assert.equal(during.tx,'no shortcut interception');assert.equal(during.actions,0);assert.deepEqual(during.config,original)
 await page.waitForFunction(n=>window.snapshot().tick>n,during.tick)
 assert.equal((await snap()).recording,true);assert.equal((await snap()).session,'unchanged')
 await page.getByRole('button',{name:'Layout',exact:true}).click()
 for(const name of ['Session tree','Dock sidebar left','Saved commands','Session status bar','Tabs: top','Tabs: bottom','Tabs: left','Tabs: right']) {
    assert.equal(await page.locator('.workspace-layout-menu').getByRole('button',{name,exact:true}).isDisabled(),true)
 }
 await page.getByRole('button',{name:'Layout',exact:true}).click()
 if(process.env.FOCUS_SCREENSHOT)await page.screenshot({path:process.env.FOCUS_SCREENSHOT})
 await page.getByRole('button',{name:'Exit focus layout',exact:true}).click()
 assert.equal(await sidebar.isVisible(),true);assert.equal(await status.isVisible(),true);assert.equal(await saved.isVisible(),true)
 const after=await snap();assert.equal(after.saves,0);assert.equal(after.sidebarCreated,1);assert.equal(after.sidebarDestroyed,0)
 assert.deepEqual(after.config,original);assert.equal(after.actions,0)
 right=await side();assert.ok(right.term.x < right.tree.x);assert.equal((await snap()).storedSide,'right')
 assert.equal(await sidebar.getByRole('textbox',{name:'Tree filter'}).inputValue(),'keep this filter')
 assert.equal(await sidebar.locator('.fake-scroll').evaluate(x=>x.scrollTop),initialScroll)
 // Explicit layout preference toggles persisted independently; focus never overwrites.
 const layout=page.getByRole('button',{name:'Layout',exact:true})
 await layout.click();await page.locator('.workspace-layout-menu').getByRole('button',{name:'Saved commands'}).click()
 assert.equal(await saved.count(),0);assert.equal((await snap()).saves,1)
 await layout.click();await page.locator('.workspace-layout-menu').getByRole('button',{name:'Session status bar'}).click()
 assert.equal(await status.count(),0);assert.equal((await snap()).saves,2)
 await focus.click();await page.getByRole('button',{name:'Exit focus layout',exact:true}).click()
 assert.equal(await saved.count(),0);assert.equal(await status.count(),0);assert.equal((await snap()).saves,2)
 // Resize below sidebar minimum: Layout remains accessible, disabled tree preference preserved.
 await page.setViewportSize({width:800,height:620})
 await layout.click();assert.equal(await page.locator('.workspace-layout-menu').getByRole('button',{name:'Session tree',exact:true}).isDisabled(),true)
 assert.equal((await snap()).config.showProfileTree,true)
 assert.equal(await page.getByRole('button',{name:'Dock sidebar left',exact:true}).isDisabled(),true)
 await layout.click();assert.equal(await focus.isVisible(),true)
 assert.equal((await snap()).storedSide,'right');assert.equal((await snap()).sidebarDestroyed,1)
 await page.setViewportSize({width:1024,height:660});await sidebar.waitFor()
 const restored=await side();assert.ok(restored.term.x < restored.tree.x);assert.equal(Math.round(restored.tree.width),Math.round(grown.tree.width))
 // Keep the original 640px content reservation at the exact sidebar threshold,
 // even with the right dock resized to its maximum in a short window.
 await page.setViewportSize({width:1280,height:360});await sidebar.waitFor()
 const maximumStart=await side()
 await page.mouse.move(maximumStart.grab.x+3,maximumStart.grab.y+10);await page.mouse.down();await page.mouse.move(10,maximumStart.grab.y+10,{steps:5});await page.mouse.up()
 const maximum=await side();assert.equal(Math.round(maximum.tree.width),600);assert.equal(Math.round(maximum.term.width),680)
 assert.equal(Number((await snap()).storedWidth),600)
 await page.setViewportSize({width:840,height:360});await sidebar.waitFor()
 await page.waitForFunction(()=>Math.round(document.querySelector('profile-tree').getBoundingClientRect().width)===200)
 const minimum=await side();assert.equal(Math.round(minimum.tree.width),200);assert.equal(Math.round(minimum.term.width),640);assert.equal(Number((await snap()).storedWidth),600)
 await page.setViewportSize({width:839,height:360});await sidebar.waitFor({state:'detached'})
 assert.equal((await snap()).storedSide,'right');assert.equal(Number((await snap()).storedWidth),600)
 await page.setViewportSize({width:1280,height:360});await sidebar.waitFor()
 assert.equal(Math.round((await side()).tree.width),600)
 await page.reload();await page.waitForFunction(()=>window.snapshot);await sidebar.waitFor()
 assert.equal((await snap()).storedSide,'right');assert.equal((await snap()).dock,true);const restart=await side();assert.ok(restart.term.x<restart.tree.x)
 await layout.click();await page.getByRole('button',{name:'Dock sidebar left',exact:true}).click()
 const back=await side();assert.ok(back.tree.x < back.term.x);assert.ok(back.grab.x>back.tree.x+back.tree.width-10)
 await page.mouse.move(back.grab.x+3,back.grab.y+10);await page.mouse.down();await page.mouse.move(back.grab.x-17,back.grab.y+10,{steps:4});await page.mouse.up()
 assert.equal(Math.round(back.tree.width-(await side()).tree.width),20)
 assert.equal((await snap()).storedSide,'left');assert.equal((await snap()).actions,0);assert.equal((await snap()).tx,'')
 const sessionMenu=page.getByRole('button',{name:'Session',exact:true})
 await sessionMenu.click()
 for(const name of ['Duplicate tab','Rename tab','Pin tab','Close tab']) assert.equal(await page.getByRole('button',{name,exact:true}).isDisabled(),true)
 await sessionMenu.click()
 await page.evaluate(()=>{window.fixture.app.activeTab={pinned:true,effectivelyPinned:true,getAllTabs:()=>[{}]};window.fixture.config.store.commandBlacklist=['core:duplicate-tab']})
 await sessionMenu.click()
 assert.equal(await page.getByRole('button',{name:'Close tab',exact:true}).isDisabled(),true)
 assert.equal(await page.getByRole('button',{name:'Duplicate tab',exact:true}).isDisabled(),true)
 await page.getByRole('button',{name:'Rename tab',exact:true}).click()
 assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:rename-tab')
 await page.evaluate(()=>{window.fixture.app.activeTab.pinned=false;window.fixture.app.activeTab.effectivelyPinned=false;window.fixture.config.store.commandBlacklist=[]})
 await sessionMenu.click();await page.getByRole('button',{name:'Duplicate tab',exact:true}).click()
 assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:duplicate-tab')
 await sessionMenu.click();await page.getByRole('button',{name:'Pin tab',exact:true}).click()
 assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:pin-tab')
 await sessionMenu.click();await page.getByRole('button',{name:'Close tab',exact:true}).click()
 assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:close-tab')
 const viewMenu=page.getByRole('button',{name:'View',exact:true})
 await viewMenu.click();await page.getByRole('button',{name:'Split to the left',exact:true}).click()
 assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:split-l')
 await viewMenu.click();await page.getByRole('button',{name:'Split up',exact:true}).click()
 assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:split-t')
 assert.equal((await snap()).actions,6);assert.equal((await snap()).tx,'')
 // Navigation commands use existing action dispatch and never create a connection or send TX.
 await page.evaluate(()=>{const f=window.fixture;f.app.activeTab.getAllTabs=()=>[{},{}];f.app.tabs=[f.app.activeTab,{}]})
 for(const [name,id] of [['Previous tab','previous-tab'],['Next tab','next-tab'],['Toggle last tab','toggle-last-tab']]){
   await sessionMenu.click();await page.getByRole('button',{name,exact:true}).click()
   assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:'+id)
 }
 for(const [name,id] of [['Focus previous pane','pane-nav-previous'],['Focus next pane','pane-nav-next'],['Maximize or restore pane','pane-maximize'],['Save layout as profile','save-split-tab-as-profile']]){
   await viewMenu.click();await page.getByRole('button',{name,exact:true}).click()
   assert.equal(await page.evaluate(()=>window.fixture.lastAction),'core:'+id)
 }
 await page.evaluate(()=>window.fixture.config.store.commandBlacklist=['core:next-tab','core:pane-maximize'])
 await sessionMenu.click();assert.equal(await page.getByRole('button',{name:'Next tab',exact:true}).isDisabled(),true);await sessionMenu.click()
 await viewMenu.click();assert.equal(await page.getByRole('button',{name:'Maximize or restore pane',exact:true}).isDisabled(),true);await viewMenu.click()
 // Existing tabsLocation preference is shared with Settings. No duplicate store or keybinding.
 const priorSaves=(await snap()).saves
 for(const position of ['left','bottom','right','top','top']){
   await layout.click()
   await page.getByRole('button',{name:'Tabs: '+position,exact:true}).click()
   assert.equal((await snap()).config.appearance.tabsLocation,position)
 }
 assert.equal((await snap()).saves,priorSaves+4)
 assert.equal((await snap()).actions,13);assert.equal((await snap()).tx,'')

 assert.deepEqual(errors,[])
 console.log(JSON.stringify({passed:true,actualPug:true,actualAngular:true,actualNgbDropdown:true,nativeBrowserEvents:true,focusNoDestroy:true,preferenceSaves2:true,mountedPanelsPreserved:true,simulatedSessionAndRecordingContinued:true,terminalInputNotIntercepted:true,dockFlipMounted:true,mirroredResize:true,dockSearchScrollPreserved:true,dockRestartRestores:true,dockNarrowPreserved:true,dockMax600AndExact840: true,shortWindow360:true,explicitActions:0,menuCommandActions:13,menuGuards:true,tabLocations:4,tabNavigation:3,paneNavigation:4,physicalPorts:false,realRecording:false,window1024And800:true},null,2))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
