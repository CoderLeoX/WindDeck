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
const names=['showWorkbench','showWindowsProfileControls','showProfileSidebar','showSessionStatusBar','toggleWorkspaceFocusLayout','toggleProfileTree','toggleQuickBarPanel','toggleSessionStatusBar']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(methods.length,names.length)
const body=ts.transpileModule('class ActualRoot{'+methods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const style=sass.compileString(read('tabby-core/src/components/appRoot.component.scss')).css
const entry=`
import 'zone.js';import '@angular/compiler';import '@angular/localize/init';
import {Component,Pipe} from '@angular/core';import {CommonModule} from '@angular/common';
import {bootstrapApplication} from '@angular/platform-browser';import {NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';
import {canShowWindowsProfileTree} from './tabby-core/src/components/profileTreeLayout.ts';
const Platform={Windows:'windows',macOS:'macOS'}
${body}
let nextId=0,destroyed=0
class FakeTree { constructor(){this.id=++nextId} ngOnDestroy(){destroyed++} }
Component({selector:'profile-tree',standalone:true,template:'<div class="tree-instance">Sidebar instance {{id}}</div>'})(FakeTree)
class TranslatePipe{transform(x){return x}};Pipe({name:'translate',standalone:true})(TranslatePipe)
class Fixture extends ActualRoot{
 constructor(){super();this.ready=true;this.Platform=Platform;this.viewportWidth=window.innerWidth;this.workspaceFocusLayout=false;
 this.hostApp={platform:'windows'};this.hostWindow={isFullscreen:false};this.saves=0;this.actions=0;this.tx='';
 this.config={store:{commandBlacklist:[],showProfileTree:true,showSessionStatusBar:true,appearance:{frame:'full'},terminal:{showQuickBarPanel:true}},save:async()=>{this.saves++}};
 this.session={id:'unchanged',recording:true};this.tick=0;this.sessionStatus={open:true,title:'Synthetic SSH',protocol:'SSH',serialDetails:''};this.workspaceConnection={phase:'Connected',canReconnect:true,canDisconnect:true};
 this.quickBarProvider={groups:[{title:'Test',commands:[{title:'Sample'}]}],available:true,target:'Synthetic'};
 this.canSplitWorkspace=true;this.canCreateSavedSession=false;
 setInterval(()=>this.tick++,25);window.addEventListener('resize',()=>this.viewportWidth=window.innerWidth);
 window.fixture=this;window.snapshot=()=>({saves:this.saves,config:structuredClone(this.config.store),focus:this.workspaceFocusLayout,
    sidebarCreated:nextId,sidebarDestroyed:destroyed,tx:this.tx,actions:this.actions,tick:this.tick,session:this.session.id,recording:this.session.recording,
    toolbarWidth:document.querySelector('.workspace-toolbar').clientWidth,toolbarScroll:document.querySelector('.workspace-toolbar').scrollWidth});
 }
 hasProtocol(){return true}canCreateWorkspaceProtocol(){return false}newWorkspaceSession(){}openProfileManager(){}openProtocol(){this.actions++}runWorkspaceAction(){this.actions++}showCommands(){this.actions++}runCurrentConnectionAction(){this.actions++}trackQuickBarIndex(i){return i}activateQuickBarItem(){this.actions++}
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
 const page=await browser.newPage({viewport:{width:1024,height:660}});const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot)
 const snap=()=>page.evaluate(()=>window.snapshot())
 const sidebar=page.locator('profile-tree'),status=page.locator('.workspace-session-status'),saved=page.locator('.workspace-quickbar-panel')
 const initial=await snap();assert.equal(initial.sidebarCreated,1)
 assert.equal(await sidebar.isVisible(),true);assert.equal(await status.isVisible(),true);assert.equal(await saved.isVisible(),true)
 const original=initial.config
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
 for(const name of ['Session tree','Saved commands','Session status bar']) {
    assert.equal(await page.locator('.workspace-layout-menu').getByRole('button',{name,exact:true}).isDisabled(),true)
 }
 await page.getByRole('button',{name:'Layout',exact:true}).click()
 if(process.env.FOCUS_SCREENSHOT)await page.screenshot({path:process.env.FOCUS_SCREENSHOT})
 await page.getByRole('button',{name:'Exit focus layout',exact:true}).click()
 assert.equal(await sidebar.isVisible(),true);assert.equal(await status.isVisible(),true);assert.equal(await saved.isVisible(),true)
 const after=await snap();assert.equal(after.saves,0);assert.equal(after.sidebarCreated,1);assert.equal(after.sidebarDestroyed,0)
 assert.deepEqual(after.config,original);assert.equal(after.actions,0)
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
 await layout.click();assert.equal(await page.locator('.workspace-layout-menu').getByRole('button',{name:'Session tree'}).isDisabled(),true)
 assert.equal((await snap()).config.showProfileTree,true)
 await layout.click();assert.equal(await focus.isVisible(),true)
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({passed:true,actualPug:true,actualAngular:true,actualNgbDropdown:true,nativeBrowserEvents:true,focusNoDestroy:true,preferenceSaves2:true,mountedPanelsPreserved:true,simulatedSessionAndRecordingContinued:true,terminalInputNotIntercepted:true,explicitActions:0,physicalPorts:false,realRecording:false,window1024And800:true},null,2))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
