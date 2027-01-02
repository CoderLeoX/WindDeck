// Real Angular floating sidebar/Pug and xterm, trusted Chromium pointer/keyboard.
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
const main=`    .fixture-terminal((pointerdown)='closeWorkspaceSidebarOnContentPointer($event)')
        span#running {{tick}}
        span#sessionId simulated session {{session.id}}
        div#terminal-host(aria-label='Terminal adapter')
        button(type='button') Stop test recording
`
const template=pug.render(top+'\n'+sidebar+main+'\n'+bottom,{doctype:'html'})
const src=read('tabby-core/src/components/appRoot.component.ts')
const ast=ts.createSourceFile('appRoot.component.ts',src,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='AppRootComponent')
const names=['showWorkbench','showWindowsProfileControls','showProfileSidebar','showSessionStatusBar','toggleWorkspaceFocusLayout','toggleProfileTree','toggleQuickBarPanel','toggleSessionStatusBar','workspaceSidebarOnRight','readWorkspaceSidebarDock','canDockWorkspaceSidebar','toggleWorkspaceSidebarDock','runWorkspaceAction','canNavigateWorkspaceTabs','canNavigateWorkspacePanes','setWorkspaceTabLocation','workspaceSidebarPinned','workspaceSidebarRevealed','readWorkspaceSidebarPin','workspaceSidebarAutoHideActive','workspaceSidebarDrawerHidden','blurWorkspaceSidebarFocus','toggleWorkspaceSidebarPin','toggleWorkspaceSidebarReveal','closeWorkspaceSidebarOnContentPointer','workspaceSidebarEscape','workspaceSidebarFloating','workspaceSidebarFloatingOpen','workspaceSidebarFloatingPosition','workspaceSidebarFloatingPreview','workspaceSidebarFloatDrag','readWorkspaceFloatingMode','readWorkspaceFloatingPosition','workspaceSidebarFloatingActive','workspaceSidebarFloatingHidden','workspaceSidebarFloatingWidth','workspaceSidebarFloatingPoint','focusLayoutBeforeFloatingHide','toggleWorkspaceSidebarFloating','toggleWorkspaceSidebarFloatingOpen','getWorkspaceFloatFrame','startWorkspaceSidebarFloatDrag','resolveWorkspaceFloatPoint','moveWorkspaceSidebarFloatDrag','finishWorkspaceSidebarFloatDrag','clearWorkspaceSidebarFloatDrag','cancelWorkspaceSidebarFloatDrag']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast).replace(/^@Host[^\n]+\n/gm,''))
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
import {bootstrapApplication} from '@angular/platform-browser';import {Terminal} from '@xterm/xterm';import {NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';
import {canShowWindowsProfileTree,windowsProfileTreeWidth} from './tabby-core/src/components/profileTreeLayout.ts';
import {parseFloatingSidebarPoint,clampFloatingSidebarPoint} from ${JSON.stringify(resolve(root,"tabby-core/src/components/workspaceFloatingSidebar.ts"))};
const Platform={Windows:'windows',macOS:'macOS'}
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
    sidebarCreated:nextId,sidebarDestroyed:destroyed,tx:this.tx,actions:this.actions,tick:this.tick,session:this.session.id,recording:this.session.recording,dock:this.workspaceSidebarOnRight,storedSide:localStorage.profileTreeDockSide,storedWidth:localStorage.profileTreeWidth,treeId:window.treeInstance?.id,pinned:this.workspaceSidebarPinned,revealed:this.workspaceSidebarRevealed,storedPin:localStorage.profileTreePinned,floating:this.workspaceSidebarFloating,floatOpen:this.workspaceSidebarFloatingOpen,floatPosition:this.workspaceSidebarFloatingPoint,storedFloat:localStorage.profileTreeFloating,storedFloatPosition:localStorage.profileTreeFloatingPosition,
    terminalCols:this.term?.cols,terminalViewport:document.querySelector('#terminal-host')?.clientWidth,terminalActive:document.activeElement?.classList.contains('xterm-helper-textarea'),terminalId:this.terminalId,toolbarWidth:document.querySelector('.workspace-toolbar').clientWidth,toolbarScroll:document.querySelector('.workspace-toolbar').scrollWidth});
 }
 canFocusWorkspacePane(){return false}focusWorkspacePane(){}
 get canSplitWorkspace(){return !!this.app.activeTab}
 hasProtocol(){return true}canCreateWorkspaceProtocol(){return false}newWorkspaceSession(){}openProfileManager(){}openProtocol(){this.actions++}showCommands(){this.actions++}runCurrentConnectionAction(){this.actions++}trackQuickBarIndex(i){return i}activateQuickBarItem(){this.actions++}
 ngAfterViewInit(){
   const host=document.getElementById('terminal-host');this.terminalId='original-xterm';
   this.term=new Terminal({cols:80,rows:24,fontSize:13});this.term.open(host);this.term.onData(data=>this.tx+=data);
   this.fit=()=>{const cols=Math.max(2,Math.floor(host.clientWidth/9));if(this.term.cols!==cols)this.term.resize(cols,24)};
   this.observer=new ResizeObserver(()=>this.fit());this.observer.observe(host);this.fit();this.term.write('persistent terminal output');
 }
 ngOnDestroy(){this.observer?.disconnect();this.term?.dispose()}
}
HostListener('window:blur')(Fixture.prototype,'clearWorkspaceSidebarFloatDrag');
Component({selector:'app-root',standalone:true,imports:[CommonModule,NgbDropdownModule,TranslatePipe,FakeTree],template:${JSON.stringify(template)},styles:[${JSON.stringify(style)}]})(Fixture);
bootstrapApplication(Fixture).catch(console.error)
`
const temp=mkdtempSync(join(tmpdir(),'winddeck-sidebar-floating-'))
const entryPath=join(temp,'fixture.mjs'),out=join(temp,'app.js')
writeFileSync(entryPath,entry.replace("'./tabby-core/src/components/profileTreeLayout.ts'",JSON.stringify(resolve(root,'tabby-core/src/components/profileTreeLayout.ts'))))
await build({entryPoints:[entryPath],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
const css=`body{background:#18212a;color:#d5e2eb;font:13px system-ui;margin:0} app-root{--theme-bg-more-2:#22303a;--theme-secondary:#43535f;--theme-secondary-fg:#ebfffc;--spaciness:1} .btn,.dropdown-menu{color:#d6e2eb}.dropdown-menu{background:#334050;border:1px solid #596b7b}.dropdown-item{color:#e3effa}.dropdown-item:hover{background:#4a5b70;color:#fff}profile-tree{width:240px;background:#273540}.tree-instance{padding:14px}.fixture-terminal{flex:1;padding:12px;background:#14212a;min-width:0}.fixture-terminal #terminal-host{display:block;width:100%;height:42vh;overflow:hidden}.fixture-terminal span{padding-right:10px}.fixture-terminal button{display:block}`
const bootstrap=readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')+'\n'+readFileSync(resolve(root,'node_modules/@xterm/xterm/css/xterm.css'),'utf8')
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${bootstrap}\n${css}</style></head><body><app-root></app-root><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1180,height:700}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot&&window.fixture.term?.element)
 const snap=()=>page.evaluate(()=>window.snapshot())
 const sidebar=page.locator('profile-tree'),terminal=page.locator('.fixture-terminal'),rail=page.locator('.workspace-sidebar-rail'),chrome=page.locator('.workspace-sidebar-floating-chrome'),grip=chrome.locator('.workspace-sidebar-floating-grip'),close=chrome.locator('.workspace-sidebar-floating-close'),dock=chrome.locator('.workspace-sidebar-floating-dock')
 const menu=page.getByRole('button',{name:'Layout',exact:true}),filter=sidebar.getByRole('textbox',{name:'Tree filter'})
 const initial=await snap(), config=initial.config
 const treeRef=await sidebar.elementHandle()
 assert.equal(initial.floating,false);assert.equal(await chrome.count(),0)
 await filter.fill('same mounted filter')
 await menu.click();await page.getByRole('button',{name:'Auto-hide session tree',exact:true}).click()
 assert.equal((await snap()).storedPin,'false');assert.equal(await sidebar.isVisible(),false)
 await menu.click();await page.getByRole('button',{name:'Float session tree',exact:true}).click()
 assert.equal(await chrome.isVisible(),true);assert.equal(await rail.count(),0)
 assert.equal((await snap()).storedFloat,'true');assert.equal((await snap()).storedPin,'false')
 assert.equal(await filter.inputValue(),'same mounted filter')
 assert.equal(await treeRef.evaluate(x=>x===document.querySelector('profile-tree')),true)
 await page.waitForFunction(()=>window.fixture.term.cols===Math.max(2,Math.floor(document.querySelector('#terminal-host').clientWidth/9)))
 const expanded=await snap()
 const frame=()=>page.locator('.window.d-flex').boundingBox()
 const within=async()=>{const f=await frame(),h=await chrome.boundingBox(),b=await sidebar.boundingBox();assert.ok(f&&h&&b);assert.ok(h.x>=f.x+7&&h.y>=f.y+7);assert.ok(h.x+h.width<=f.x+f.width-7);assert.ok(b.y+b.height<=f.y+f.height-7);assert.ok(b.x>=h.x-1&&Math.abs(b.width-h.width)<1);assert.ok(h.width<=f.width-640+1)}
 await within()
 const drag=async(x,y,afterMove=async()=>{})=>{
   const g=await grip.boundingBox();assert.ok(g)
   await page.mouse.move(g.x+g.width/2,g.y+g.height/2);await page.mouse.down()
   await page.mouse.move(x,y,{steps:8});await afterMove();await page.mouse.up()
 }
 await drag(1170,690,async()=>{assert.equal((await snap()).storedFloatPosition,undefined);await within()})
 const moved=await snap();assert.ok(JSON.parse(moved.storedFloatPosition).x>24)
 await within();assert.equal(moved.terminalCols,expanded.terminalCols);assert.equal(moved.terminalViewport,expanded.terminalViewport)
 assert.equal(moved.tx,'');assert.equal(await page.evaluate(()=>window.fixture.term.hasSelection()),false)
 const saved=moved.storedFloatPosition
 await drag(100,140,async()=>{assert.equal((await snap()).storedFloatPosition,saved);await page.evaluate(()=>window.dispatchEvent(new Event('blur')))})
 assert.equal((await snap()).storedFloatPosition,saved);assert.deepEqual((await snap()).floatPosition,JSON.parse(saved))
 await page.setViewportSize({width:1024,height:768});await page.waitForTimeout(100);await within()
 assert.equal((await snap()).storedFloatPosition,saved,'viewport clamp not persisted')
 await close.focus();await close.press('Space')
 assert.equal(await sidebar.count(),1);assert.equal(await sidebar.isVisible(),false);assert.equal(await sidebar.getAttribute('inert'),'');assert.equal(await chrome.count(),0)
 assert.equal(await menu.evaluate(x=>x===document.activeElement),true);assert.equal((await snap()).tx,'')
 await menu.click();await page.getByRole('button',{name:'Show floating session tree',exact:true}).click()
 assert.equal(await chrome.isVisible(),true);assert.equal(await filter.inputValue(),'same mounted filter');assert.equal(await treeRef.evaluate(x=>x===document.querySelector('profile-tree')),true)
 await filter.focus();await page.keyboard.down('Escape');await page.keyboard.down('Escape');await page.keyboard.up('Escape')
 assert.equal(await sidebar.isVisible(),false);assert.equal(await menu.evaluate(x=>x===document.activeElement),true);assert.equal((await snap()).tx,'')
 await menu.click();await page.getByRole('button',{name:'Show floating session tree',exact:true}).click()
 // Re-docking restores prior unpinned rail state, and keeps sidebar object alive.
 await dock.focus();await dock.press('Space')
 assert.equal(await chrome.count(),0);assert.equal(await rail.isVisible(),true);assert.equal(await sidebar.isVisible(),false)
 assert.equal((await snap()).storedFloat,'false');assert.equal((await snap()).storedPin,'false');assert.equal(await treeRef.evaluate(x=>x===document.querySelector('profile-tree')),true)
 await menu.click();await page.getByRole('button',{name:'Float session tree',exact:true}).click();await within()
 await terminal.locator('.xterm-screen').click({position:{x:80,y:100}});await page.keyboard.type('intentional terminal bytes')
 assert.equal((await snap()).tx,'intentional terminal bytes')
 assert.equal(await page.evaluate(()=>window.fixture.term.buffer.active.getLine(0).translateToString(true)),'persistent terminal output')
 assert.deepEqual((await snap()).config,config);assert.equal((await snap()).saves,0);assert.equal((await snap()).actions,0)
 await page.evaluate(()=>{window.beforeNarrowTerminal=window.fixture.term})
 await page.setViewportSize({width:800,height:650})
 await page.waitForFunction(()=>!document.querySelector('profile-tree'))
 assert.equal(await chrome.count(),0);assert.equal(await rail.count(),0)
 assert.equal(await page.evaluate(()=>window.beforeNarrowTerminal===window.fixture.term),true)
 assert.equal((await snap()).storedFloatPosition,saved)
 await page.setViewportSize({width:1024,height:768});await chrome.waitFor();await within()
 assert.equal(await page.evaluate(()=>window.beforeNarrowTerminal===window.fixture.term),true)
 await page.evaluate(()=>{window.beforeFullscreenTerminal=window.fixture.term;window.fixture.hostWindow.isFullscreen=true})
 await page.waitForFunction(()=>!document.querySelector('profile-tree'));assert.equal(await chrome.count(),0)
 assert.equal(await page.evaluate(()=>window.beforeFullscreenTerminal===window.fixture.term),true)
 await page.evaluate(()=>{window.fixture.hostWindow.isFullscreen=false});await chrome.waitFor()
 await within();assert.equal(await page.evaluate(()=>window.beforeFullscreenTerminal===window.fixture.term),true)
 await page.reload();await page.waitForFunction(()=>window.snapshot&&window.fixture.term?.element)
 assert.equal((await snap()).storedFloat,'true');assert.equal((await snap()).storedPin,'false')
 assert.equal((await snap()).storedFloatPosition,saved);await within();assert.equal(await chrome.isVisible(),true)
 assert.deepEqual(errors,[])
 console.log('PASS real Angular/Pug + xterm floating panel: pointer preview/bounds/commit, blur cancel rollback, no TX/selection, same mounted DOM and buffer, close/Escape/re-dock, narrow/fullscreen/restart')
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
