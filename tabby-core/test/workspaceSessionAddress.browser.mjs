// Real Angular/Pug root address and recursive tree, with synthetic profile/service adapters.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url)),read=p=>readFileSync(resolve(root,p),'utf8')
function extract(path,cls,names,label){const ast=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true),d=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)===cls)
const a=d.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast));assert.equal(a.length,names.length)
return ts.transpileModule('class '+label+'{'+a.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText}
const src='tabby-core/src/components/'
const rootBody=extract(src+'appRoot.component.ts','AppRootComponent',['sessionStatus','currentConnectionTab','workspaceSessionAddress','currentSavedWorkspaceProfile','canLocateWorkspaceSession','locateWorkspaceSession','showWindowsProfileControls','showProfileSidebar','showWorkbench','workspaceSidebarOnRight','readWorkspaceSidebarDock','canDockWorkspaceSidebar','toggleWorkspaceSidebarDock'],'ActualRoot')
const treeBody=extract(src+'profileTree.component.ts','ProfileTreeComponent',['managedProfile','canRevealSavedProfile','revealSavedProfile'],'ActualTree')
const svcBody=extract('tabby-core/src/services/profiles.service.ts','ProfilesService',['resolveEditableProfile','resolveProfileGroup','resolveProfileGroupPath'],'ActualService')
const rp=read(src+'appRoot.component.pug'),tp=read(src+'profileTree.component.pug')
const rawAddress=rp.slice(rp.indexOf('    .workspace-session-address'),rp.indexOf('    .workspace-layout-menu'))
const treeTemplate=pug.render(tp,{doctype:'html'})
const rawLayout=rp.slice(rp.indexOf('    .workspace-layout-menu'),rp.indexOf('    button.btn.workspace-menu-button.workspace-focus-toggle'))
const rootTemplate=pug.render('nav.workspace-menubar\n'+rawAddress+rawLayout+'\nprofile-tree(#workspaceProfileTree, *ngIf="showProfileSidebar", [hidden]="workspaceFocusLayout", [dockRight]="showWorkbench && workspaceSidebarOnRight")\nbutton(type="button", (click)="select(0)") SSH A\nbutton(type="button", (click)="select(1)") SSH B\nbutton(type="button", (click)="select(2)") Serial\nbutton(type="button", (click)="select(3)") Quick\nbutton(type="button", (click)="workspaceFocusLayout=!workspaceFocusLayout") Focus\nbutton(type="button", (click)="config.store.showProfileTree=!config.store.showProfileTree") Sidebar\n',{doctype:'html'})
const entry=`
import 'zone.js'; import '@angular/compiler'; import '@angular/localize/init';
import {Component,Pipe,Input,ViewChild,enableProdMode} from '@angular/core'; import {CommonModule} from '@angular/common'; import {FormsModule} from '@angular/forms';
import {bootstrapApplication} from '@angular/platform-browser'; import {NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';
import {savedProfileKey} from ${JSON.stringify(resolve(root,src+'profileTreeOpenSessions.ts'))};
import {describeWorkspaceSession} from ${JSON.stringify(resolve(root,src+'workspaceSessionStatus.ts'))};
import {canShowWindowsProfileTree} from ${JSON.stringify(resolve(root,src+'profileTreeLayout.ts'))};
const Platform={Windows:'windows'};
${rootBody}${treeBody}${svcBody}
const profiles=[{id:'same-ssh-A',type:'ssh',name:'Same',group:'Achild',options:{password:'not displayed'}},{id:'same-ssh-B',type:'ssh',name:'Same',group:'B'},{id:'same-serial',type:'serial',name:'Same',group:'Achild'}]
const groups=[{id:'A',name:'Lab',collapsed:true,profiles:[],children:[]},{id:'Achild',name:'Servers',parentGroupId:'A',collapsed:true,profiles:[profiles[0],profiles[2]],children:[]},{id:'B',name:'Office',collapsed:true,profiles:[profiles[1]],children:[]}]
groups[0].children.push(groups[1])
const config={store:{profiles,groups,profileBlacklist:[],commandBlacklist:[],showProfileTree:true,appearance:{tabsLocation:'top'},terminal:{showQuickBarPanel:true}},enabledServices:x=>x,save:()=>{saves++}}
const svc=new ActualService();svc.config=config;svc.getProviders=()=>[{id:'ssh'},{id:'serial'}]
let launches=0,saves=0,scrolls=[],clicked=[]
const originalScroll=Element.prototype.scrollIntoView;Element.prototype.scrollIntoView=function(opts){scrolls.push(this.dataset.savedProfileId);return originalScroll.call(this,opts)}
const leaves=[...profiles.map(p=>({profile:{...p},displayTitle:'Dynamic same',session:{open:true}})),{profile:{type:'ssh',isBuiltin:true},displayTitle:'Transient',session:{open:true}}]
class SplitTabComponent{constructor(){this.focused=leaves[0]}getFocusedTab(){return this.focused}}
const split=new SplitTabComponent()
class Translate {transform(x){return x}};Pipe({name:'translate',standalone:true})(Translate)
class Icon{};Input()(Icon.prototype,'icon');Input()(Icon.prototype,'color');Component({selector:'profile-icon',standalone:true,template:'<span>◈</span>'})(Icon)
let treeInstances=0
class Tree extends ActualTree{
 constructor(){super();this.instance=++treeInstances;this.dockRight=false;this.config=config;this.profilesService=svc;this.profileTreeDestroyed=false;this.treeGeneration=1;this.filter='';this.rootGroups=[groups[0],groups[2]];this.canManageProfiles=true;this.isWindowsProfileTree=true;this.canQuickConnect=false;this.canChangeAllGroups=false;this.openSessions=[];this.profileSessionIndex=new Map();window.tree=this}
 profileSessionSummary(){return undefined}canCreateProfile(){return false}toggleGroupCollapse(g){g.collapsed=!g.collapsed}onFilterChange(){}openUniqueSearchResult(){}clearSessionSearch(){}navigateTree(){}groupContextMenu(){}profileContextMenu(p,e){e.preventDefault();clicked.push(p.id)}focusOpenProfileSession(){}launchProfile(){launches++;fetch('/connect')}openConnectionSelector(){}createProfile(){}createProfileGroup(){}openProfileManager(){}setAllGroupsCollapsed(){}startResize(){}
}
Input()(Tree.prototype,'dockRight')
Component({selector:'profile-tree',standalone:true,imports:[CommonModule,FormsModule,NgbDropdownModule,Translate,Icon],template:${JSON.stringify(treeTemplate)}})(Tree)
class Root extends ActualRoot{
 constructor(){super();this.ready=true;this.config=config;this.hostApp={platform:'windows'};this.hostWindow={isFullscreen:false};this.viewportWidth=window.innerWidth;window.addEventListener('resize',()=>this.viewportWidth=window.innerWidth);this.workspaceFocusLayout=false;this.app={activeTab:split};this.profiles=svc;this.translate={instant:s=>s};window.fixture=this;window.snapshot=()=>({launches,saves,scrolls:[...scrolls],clicked:[...clicked],focused:split.focused.profile.id,filter:window.tree?.filter,collapsed:groups.map(g=>g.collapsed),treeInstance:window.tree?.instance,dockRight:window.tree?.dockRight,storedSide:localStorage.profileTreeDockSide})}
 select(i){split.focused=leaves[i]}
 toggleProfileTree(){this.config.store.showProfileTree=!this.config.store.showProfileTree}
}
ViewChild('workspaceProfileTree')(Root.prototype,'workspaceProfileTree')
Component({selector:'app-root',standalone:true,imports:[CommonModule,NgbDropdownModule,Translate,Tree],template:${JSON.stringify(rootTemplate)}})(Root)
// Match the packaged app's production-mode ViewChild lifecycle.
enableProdMode();bootstrapApplication(Root)
`
const temp=mkdtempSync(join(tmpdir(),'wd-address-')),entryPath=join(temp,'fixture.mjs'),out=join(temp,'app.js');writeFileSync(entryPath,entry)
await build({entryPoints:[entryPath],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
let connects=0
const bootstrap=read('node_modules/bootstrap/dist/css/bootstrap.min.css')
const pageHTML='<html><head><style>'+bootstrap+'\nnav.workspace-menubar{display:flex;align-items:center;width:100%}.workspace-layout-menu{margin-inline-start:auto;flex:none}</style></head><body><app-root></app-root><script src="/app.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/connect')connects++;if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(pageHTML)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1024,height:660}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot)
 const address=page.locator('.workspace-address-text'),locate=page.getByRole('button',{name:'Locate saved session'}),snap=()=>page.evaluate(()=>window.snapshot())
 await address.waitFor();assert.equal(await address.textContent(),'SSH / Lab / Servers / Same');assert.ok(!(await address.textContent()).includes('password'))
 await locate.click();await page.waitForFunction(()=>window.snapshot().scrolls.length===1)
 assert.deepEqual((await snap()).scrolls,['same-ssh-A']);assert.deepEqual((await snap()).collapsed,[false,false,true]);assert.equal((await snap()).focused,'same-ssh-A')
 await page.locator('[data-saved-profile-id="same-ssh-A"] a.tree-item').click({button:'right'});assert.deepEqual((await snap()).clicked,['same-ssh-A'])
 await page.getByRole('button',{name:'SSH B',exact:true}).click();assert.equal(await address.textContent(),'SSH / Office / Same')
 await locate.click();await page.waitForFunction(()=>window.snapshot().scrolls.length===2);assert.deepEqual((await snap()).scrolls,['same-ssh-A','same-ssh-B'])
 await page.getByRole('button',{name:'Serial',exact:true}).click();assert.equal(await address.textContent(),'Serial / Lab / Servers / Same')
 await locate.click();await page.waitForFunction(()=>window.snapshot().scrolls.length===3);assert.equal((await snap()).scrolls.at(-1),'same-serial')
 await page.getByPlaceholder('Search sessions').fill('keep filter');assert.equal(await locate.isDisabled(),true);assert.equal((await snap()).filter,'keep filter')
 const oldTree=(await snap()).treeInstance
 const layout=page.getByRole('button',{name:'Layout',exact:true})
 await layout.click();await page.getByRole('button',{name:'Dock sidebar right',exact:true}).click()
 let docked=await snap();assert.equal(docked.treeInstance,oldTree);assert.equal(docked.dockRight,true);assert.equal(docked.storedSide,'right');assert.equal(docked.filter,'keep filter');assert.equal(docked.focused,'same-serial');assert.equal(await locate.isDisabled(),true)
 assert.deepEqual(docked.collapsed,[false,false,false]);assert.equal(docked.launches,0);assert.equal(docked.saves,0)
 await page.getByPlaceholder('Search sessions').fill('')
 await locate.click();await page.waitForFunction(()=>window.snapshot().scrolls.length===4);assert.equal((await snap()).scrolls.at(-1),'same-serial')
 await page.getByRole('button',{name:'Focus',exact:true}).click();assert.equal(await locate.isDisabled(),true)
 await page.getByRole('button',{name:'Focus',exact:true}).click();await page.getByRole('button',{name:'Sidebar',exact:true}).click();assert.equal(await locate.isDisabled(),true)
 await page.getByRole('button',{name:'Sidebar',exact:true}).click()
 await page.setViewportSize({width:800,height:660});await page.waitForFunction(()=>!document.querySelector('profile-tree'));assert.equal(await locate.isDisabled(),true)
 await page.setViewportSize({width:1024,height:660});await page.waitForFunction(()=>!!document.querySelector('profile-tree'));assert.equal(await locate.isDisabled(),false)
 // Deferred scroll must not target an obsolete split leaf.
 await page.evaluate(()=>{window.__oldRAF=requestAnimationFrame;window.requestAnimationFrame=callback=>{window.__deferredReveal=callback;return 1}})
 await locate.click()
 await page.getByRole('button',{name:'SSH A',exact:true}).click()
 await page.evaluate(()=>{window.requestAnimationFrame=window.__oldRAF;window.__deferredReveal(0)})
 assert.equal((await snap()).scrolls.length,4,'stale split did not scroll another profile')
 await page.getByRole('button',{name:'Quick',exact:true}).click();assert.equal(await address.textContent(),'SSH / Transient');assert.equal(await locate.isDisabled(),true)
 assert.equal((await snap()).launches,0);assert.equal((await snap()).saves,0);assert.equal(connects,0);assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,realAngular:true,realRootAndTreePug:true,exactSameNameGroupsAndTypes:true,splitIdentity:true,quickConnectNoLocate:true,focusHiddenAndNarrowNoLocate:true,staleSplitNoScroll:true,searchPreserved:true,dockMountedExactSavedIdentity:true,launches:0,configSaves:0,networkConnectionRequests:0}))
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(temp,{recursive:true,force:true})}
