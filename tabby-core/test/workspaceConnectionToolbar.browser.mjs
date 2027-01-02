// Real Angular/Pug connection toolbar and address editor with trusted xterm mouse, keyboard and clipboard.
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
const names=['showWorkbench','showWindowsProfileControls','showProfileSidebar','showSessionStatusBar','toggleWorkspaceFocusLayout','toggleProfileTree','toggleQuickBarPanel','toggleSessionStatusBar','workspaceSidebarOnRight','readWorkspaceSidebarDock','canDockWorkspaceSidebar','toggleWorkspaceSidebarDock','runWorkspaceAction','canNavigateWorkspaceTabs','canNavigateWorkspacePanes','setWorkspaceTabLocation','workspaceSidebarPinned','workspaceSidebarRevealed','readWorkspaceSidebarPin','workspaceSidebarAutoHideActive','workspaceSidebarDrawerHidden','blurWorkspaceSidebarFocus','toggleWorkspaceSidebarPin','toggleWorkspaceSidebarReveal','closeWorkspaceSidebarOnContentPointer','workspaceSidebarEscape','workspaceSidebarFloating','workspaceSidebarFloatingOpen','workspaceSidebarFloatingPosition','workspaceSidebarFloatingPreview','workspaceSidebarFloatDrag','readWorkspaceFloatingMode','readWorkspaceFloatingPosition','workspaceSidebarFloatingActive','workspaceSidebarFloatingHidden','workspaceSidebarFloatingWidth','workspaceSidebarFloatingPoint','focusLayoutBeforeFloatingHide','toggleWorkspaceSidebarFloating','toggleWorkspaceSidebarFloatingOpen','getWorkspaceFloatFrame','startWorkspaceSidebarFloatDrag','resolveWorkspaceFloatPoint','moveWorkspaceSidebarFloatDrag','finishWorkspaceSidebarFloatDrag','clearWorkspaceSidebarFloatDrag','cancelWorkspaceSidebarFloatDrag','workspaceConnectionToolbarVisible','readWorkspaceConnectionToolbar','canToggleWorkspaceConnectionToolbar','toggleWorkspaceConnectionToolbar','workspaceAddressEditing','workspaceAddressDraft','workspaceAddressError','workspaceAddressLaunching','workspaceAddressFocusToken','canEditWorkspaceAddress','beginWorkspaceAddressEdit','cancelWorkspaceAddressEdit','workspaceAddressKeydown','submitWorkspaceAddress']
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
import {parseWorkspaceSSHAddress} from ${JSON.stringify(resolve(root,"tabby-core/src/components/workspaceAddress.ts"))};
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
 this.hostApp={platform:'windows'};this.hostWindow={isFullscreen:false};this.saves=0;this.actions=0;this.tx='';this.lastAction='';this.app={activeTab:null,tabs:[]};this.currentConnectionTab=null;
 this.commands={getActiveContexts:()=>[{tab:this.app.activeTab}],getCommandsWithContexts:async contexts=>contexts[0].tab?['duplicate-tab','rename-tab','pin-tab','close-tab','split-l','split-t','previous-tab','next-tab','toggle-last-tab','pane-nav-previous','pane-nav-next','pane-maximize','save-split-tab-as-profile'].map(name=>({id:'core:'+name,run:async()=>{this.lastAction='core:'+name;this.actions++}})):[]};
 this.config={store:{commandBlacklist:[],showProfileTree:true,showSessionStatusBar:true,appearance:{frame:'full',tabsLocation:'top'},terminal:{showQuickBarPanel:true}},save:async()=>{this.saves++}};
 this.session={id:'unchanged',recording:true};this.tick=0;this.sessionStatus={open:true,title:'Synthetic SSH',protocol:'SSH',serialDetails:''};this.workspaceConnection={phase:'Connected',canReconnect:true,canDisconnect:true};
 this.quickBarProvider={groups:[{title:'Test',commands:[{title:'Sample'}]}],get visibleGroups(){return this.groups},available:true,target:'Synthetic'};
 this.canCreateSavedSession=false;
 setInterval(()=>this.tick++,25);window.addEventListener('resize',()=>this.viewportWidth=window.innerWidth);
 window.fixture=this;window.snapshot=()=>({saves:this.saves,config:structuredClone(this.config.store),focus:this.workspaceFocusLayout,
    sidebarCreated:nextId,sidebarDestroyed:destroyed,tx:this.tx,actions:this.actions,tick:this.tick,session:this.session.id,recording:this.session.recording,dock:this.workspaceSidebarOnRight,storedSide:localStorage.profileTreeDockSide,storedWidth:localStorage.profileTreeWidth,treeId:window.treeInstance?.id,pinned:this.workspaceSidebarPinned,revealed:this.workspaceSidebarRevealed,storedPin:localStorage.profileTreePinned,floating:this.workspaceSidebarFloating,floatOpen:this.workspaceSidebarFloatingOpen,floatPosition:this.workspaceSidebarFloatingPoint,storedFloat:localStorage.profileTreeFloating,storedFloatPosition:localStorage.profileTreeFloatingPosition,
    toolbarVisible:this.workspaceConnectionToolbarVisible,storedToolbar:localStorage.workspaceConnectionToolbarVisible,terminalRows:this.term?.rows,terminalHeight:document.querySelector('#terminal-host')?.clientHeight,terminalCols:this.term?.cols,terminalViewport:document.querySelector('#terminal-host')?.clientWidth,terminalActive:document.activeElement?.classList.contains('xterm-helper-textarea'),terminalId:this.terminalId,toolbarWidth:document.querySelector('.workspace-toolbar').clientWidth,toolbarScroll:document.querySelector('.workspace-toolbar').scrollWidth});
 }
 get workspaceAddressInput(){const nativeElement=document.querySelector('.workspace-address-form input');return nativeElement?{nativeElement}:undefined}
 get workspaceAddressButton(){const nativeElement=document.querySelector('.workspace-address-edit');return nativeElement?{nativeElement}:undefined}
 canFocusWorkspacePane(){return false}focusWorkspacePane(){}
 get canSplitWorkspace(){return !!this.app.activeTab}
 hasProtocol(){return true}canCreateWorkspaceProtocol(){return false}newWorkspaceSession(){}openProfileManager(){}openProtocol(){this.actions++}showCommands(){this.actions++}runCurrentConnectionAction(){this.actions++}trackQuickBarIndex(i){return i}activateQuickBarItem(){this.actions++}
 ngAfterViewInit(){
   const host=document.getElementById('terminal-host');this.terminalId='original-xterm';
   this.term=new Terminal({cols:80,rows:24,fontSize:13});this.term.open(host);this.term.onData(data=>this.tx+=data);
   this.fit=()=>{const cols=Math.max(2,Math.floor(host.clientWidth/9)),rows=Math.max(2,Math.floor(host.clientHeight/15));if(this.term.cols!==cols||this.term.rows!==rows)this.term.resize(cols,rows)};
   this.observer=new ResizeObserver(()=>this.fit());this.observer.observe(host);this.fit();this.term.write('persistent terminal output');
 }
 ngOnDestroy(){this.observer?.disconnect();this.term?.dispose()}
}
HostListener('window:blur')(Fixture.prototype,'clearWorkspaceSidebarFloatDrag');
Component({selector:'app-root',standalone:true,imports:[CommonModule,NgbDropdownModule,TranslatePipe,FakeTree],template:${JSON.stringify(template)},styles:[${JSON.stringify(style)}]})(Fixture);
bootstrapApplication(Fixture).catch(console.error)
`
const temp=mkdtempSync(join(tmpdir(),'winddeck-connection-toolbar-'))
const entryPath=join(temp,'fixture.mjs'),out=join(temp,'app.js')
writeFileSync(entryPath,entry.replace("'./tabby-core/src/components/profileTreeLayout.ts'",JSON.stringify(resolve(root,'tabby-core/src/components/profileTreeLayout.ts'))))
await build({entryPoints:[entryPath],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
const css=`body{background:#18212a;color:#d5e2eb;font:13px system-ui;margin:0} app-root{--theme-bg-more-2:#22303a;--theme-secondary:#43535f;--theme-secondary-fg:#ebfffc;--spaciness:1} .btn,.dropdown-menu{color:#d6e2eb}.dropdown-menu{background:#334050;border:1px solid #596b7b}.dropdown-item{color:#e3effa}.dropdown-item:hover{background:#4a5b70;color:#fff}profile-tree{width:240px;background:#273540}.tree-instance{padding:14px}.fixture-terminal{flex:1;padding:12px;background:#14212a;min-width:0}.fixture-terminal{display:flex;flex-direction:column}.fixture-terminal #terminal-host{display:block;width:100%;flex:1 1 0;min-height:0;overflow:hidden}.fixture-terminal span{padding-right:10px}.fixture-terminal button{display:block}`
const bootstrap=readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')+'\n'+readFileSync(resolve(root,'node_modules/@xterm/xterm/css/xterm.css'),'utf8')
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${bootstrap}\n${css}</style></head><body><app-root></app-root><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const context=await browser.newContext({viewport:{width:1024,height:768},permissions:['clipboard-read','clipboard-write']})
 const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot&&window.fixture.term?.element)
 const snap=()=>page.evaluate(()=>window.snapshot())
 const toolbar=page.locator('.workspace-toolbar'),menu=page.getByRole('button',{name:'Layout',exact:true}),item=page.locator('.workspace-layout-menu').getByRole('button',{name:'Connection toolbar',exact:true}),terminal=page.locator('.fixture-terminal'),sidebar=page.locator('profile-tree')
 const syncFit=()=>page.waitForFunction(()=>window.fixture.term.rows===Math.max(2,Math.floor(document.querySelector('#terminal-host').clientHeight/15)))
 await syncFit()
 const original=await snap(),config=original.config,toolbarNode=await toolbar.elementHandle(),toolbarHeight=(await toolbar.boundingBox()).height
 assert.equal(original.toolbarVisible,true);assert.ok(toolbarHeight>=34)
 await menu.click();assert.equal(await item.getAttribute('aria-pressed'),'true');await item.click()
 await syncFit();const hidden=await snap()
 assert.equal(await toolbar.count(),1);assert.equal(await toolbar.isVisible(),false);assert.equal(await toolbar.getAttribute('inert'),'');assert.equal(await toolbar.getAttribute('aria-hidden'),'true')
 assert.equal(await toolbarNode.evaluate(x=>x===document.querySelector('.workspace-toolbar')),true)
 assert.equal(await sidebar.isVisible(),true);assert.equal(hidden.storedToolbar,'false')
 assert.ok(hidden.terminalHeight-original.terminalHeight>=Math.round(toolbarHeight)-1)
 assert.ok(hidden.terminalRows>=original.terminalRows+2)
 assert.equal(hidden.terminalViewport,original.terminalViewport);assert.equal(hidden.tx,'')
 // The separate address bar stays accessible, and pasted text never reaches xterm.
 await page.getByRole('button',{name:'Enter SSH address',exact:true}).click()
 const editor=page.getByRole('textbox',{name:'SSH host address'})
 await editor.focus()
 await page.evaluate(()=>navigator.clipboard.writeText('ssh://192.0.2.10:22'))
 await editor.press('Control+V');assert.equal(await editor.inputValue(),'ssh://192.0.2.10:22')
 assert.equal((await snap()).tx,'')
 await menu.click();assert.equal(await item.isDisabled(),true);await menu.click()
 assert.equal(await editor.inputValue(),'ssh://192.0.2.10:22')
 await page.getByRole('button',{name:'Cancel address editing'}).click()
 for(const phase of ['Connecting','Authenticating','Transfer or I/O busy']){
   await page.evaluate(p=>window.fixture.workspaceConnection.phase=p,phase)
   await menu.click();assert.equal(await item.isDisabled(),true);await menu.click()
 }
 await page.evaluate(()=>{window.fixture.workspaceConnection.phase='Connected';window.fixture.workspaceAddressLaunching=true})
 await menu.click();assert.equal(await item.isDisabled(),true);await menu.click()
 await page.evaluate(()=>window.fixture.workspaceAddressLaunching=false)
 await menu.click();assert.equal(await item.isDisabled(),false);await item.click();await syncFit()
 assert.equal(await toolbar.isVisible(),true);assert.equal(await toolbarNode.evaluate(x=>x===document.querySelector('.workspace-toolbar')),true)
 assert.equal((await snap()).terminalHeight,original.terminalHeight);assert.equal((await snap()).terminalRows,original.terminalRows)
 // If the focused action owns the toolbar when a toggle is invoked, focus moves only to Layout.
 await toolbar.locator('button.workspace-primary').first().focus()
 await page.evaluate(()=>window.fixture.toggleWorkspaceConnectionToolbar());await toolbar.waitFor({state:'hidden'});await syncFit()
 assert.equal(await toolbar.isVisible(),false);assert.equal(await menu.evaluate(x=>x===document.activeElement),true);assert.equal((await snap()).tx,'')
 const focus=page.getByRole('button',{name:'Focus layout',exact:true});await focus.click()
 await menu.click();assert.equal(await item.isDisabled(),true);await menu.click()
 await page.getByRole('button',{name:'Exit focus layout',exact:true}).click()
 assert.equal(await toolbar.isVisible(),false);assert.equal((await snap()).storedToolbar,'false')
 await page.evaluate(()=>{window.beforeResizeTerminal=window.fixture.term})
 await page.setViewportSize({width:800,height:650});await syncFit()
 assert.equal(await toolbar.isVisible(),false);assert.equal(await sidebar.count(),0)
 assert.equal(await page.evaluate(()=>window.beforeResizeTerminal===window.fixture.term),true)
 await page.setViewportSize({width:1024,height:768});await syncFit()
 assert.equal(await sidebar.isVisible(),true);assert.equal(await toolbar.isVisible(),false)
 await page.evaluate(()=>window.fixture.hostWindow.isFullscreen=true);await page.waitForFunction(()=>!document.querySelector('.workspace-toolbar'))
 assert.equal(await page.evaluate(()=>window.beforeResizeTerminal===window.fixture.term),true)
 await page.evaluate(()=>window.fixture.hostWindow.isFullscreen=false);await toolbar.waitFor({state:'attached'})
 assert.equal(await toolbar.isVisible(),false);assert.equal((await snap()).storedToolbar,'false')
 assert.equal(await page.evaluate(()=>window.beforeResizeTerminal===window.fixture.term),true)
 // A floating panel at the lower edge remains reachable when the toolbar
 // changes the available shell height; the clamp must not overwrite its saved location.
 await menu.click();await page.getByRole('button',{name:'Float session tree',exact:true}).click()
 const floatingChrome=page.locator('.workspace-sidebar-floating-chrome'),grip=floatingChrome.locator('.workspace-sidebar-floating-grip')
 const gripBox=await grip.boundingBox();assert.ok(gripBox)
 await page.mouse.move(gripBox.x+gripBox.width/2,gripBox.y+gripBox.height/2);await page.mouse.down();await page.mouse.move(1020,760,{steps:8});await page.mouse.up()
 const savedFloat=(await snap()).storedFloatPosition
 assert.ok(savedFloat)
 const checkFloatBounds=async()=>{const frame=await page.locator('.window.d-flex').boundingBox(),header=await floatingChrome.boundingBox(),body=await sidebar.boundingBox();assert.ok(frame&&header&&body);assert.ok(header.x>=frame.x&&header.y>=frame.y);assert.ok(header.x+header.width<=frame.x+frame.width);assert.ok(body.y+body.height<=frame.y+frame.height);assert.equal((await snap()).storedFloatPosition,savedFloat)}
 await checkFloatBounds()
 await menu.click();await item.click();await syncFit();assert.equal(await toolbar.isVisible(),true);await checkFloatBounds()
 await menu.click();await item.click();await syncFit();assert.equal(await toolbar.isVisible(),false);await checkFloatBounds()
 await floatingChrome.getByRole('button',{name:'Dock floating session tree',exact:true}).click()
 assert.equal(await floatingChrome.count(),0);assert.equal(await sidebar.isVisible(),true);assert.equal((await snap()).tx,'')
 await terminal.locator('.xterm-screen').click({position:{x:100,y:100}});await page.keyboard.type('intentional bytes')
 assert.equal((await snap()).tx,'intentional bytes');assert.equal(await page.evaluate(()=>window.fixture.term.buffer.active.getLine(0).translateToString(true)),'persistent terminal output')
 assert.deepEqual((await snap()).config,config);assert.equal((await snap()).saves,0);assert.equal((await snap()).actions,0)
 await page.reload();await page.waitForFunction(()=>window.snapshot&&window.fixture.term?.element)
 assert.equal((await snap()).storedToolbar,'false');assert.equal(await toolbar.isVisible(),false)
 assert.deepEqual(errors,[])
 console.log('PASS connection toolbar real Pug/Angular/xterm: '+(hidden.terminalHeight-original.terminalHeight)+'px / '+(hidden.terminalRows-original.terminalRows)+' rows recovered, address clipboard zero TX, pending guards, same DOM, focus/fullscreen/narrow/restart, floating bounds coexist, exact intentional bytes')
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
