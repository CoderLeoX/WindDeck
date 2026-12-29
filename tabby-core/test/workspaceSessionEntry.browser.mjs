// Optional Chromium fixture for the actual workbench templates and controllers.
// Synthetic editor/settings/provider adapters: no Electron, credentials or devices.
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
const barPug=rootPug.slice(rootPug.indexOf('nav.workspace-menubar'),rootPug.indexOf('\n.window.d-flex'))
const treePug=read('tabby-core/src/components/profileTree.component.pug')
const treeActions=treePug.slice(treePug.indexOf('    .profile-actions'),treePug.indexOf('    input.form-control')).split('\n').map(x=>x.slice(4)).join('\n')
const toolbarHtml=pug.render(barPug,{doctype:'html'})
const sidebarHtml=pug.render(treeActions,{doctype:'html'})
function extract(path, cls, names, resultClass){
    const ast=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true)
    const decl=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)===cls);assert.ok(decl)
    const actual=decl.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast));assert.equal(actual.length,names.length)
    return ts.transpileModule('class '+resultClass+' { '+actual.join('\n')+' }',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
}
const body=extract('tabby-core/src/components/appRoot.component.ts','AppRootComponent',[
    'hasProtocol','openProtocol','canCreateSavedSession','canCreateWorkspaceProtocol','newWorkspaceSession','openProfileManager'], 'ActualRoot')
const treeBody=extract('tabby-core/src/components/profileTree.component.ts','ProfileTreeComponent',[
    'canCreateProfile','createProfile','showProfileEditor','openProfileManager'], 'ActualTree')
const style=sass.compileString(read('tabby-core/src/components/appRoot.component.scss')).css
const sidebarCSS=sass.compileString(read('tabby-core/src/components/profileTree.component.scss')).css.replace(/:host/g,'.fixture-sidebar')
const entry=`
import 'zone.js';import '@angular/compiler';import '@angular/localize/init';
import {Component,Pipe} from '@angular/core';import {CommonModule} from '@angular/common';
import {bootstrapApplication} from '@angular/platform-browser';import {NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';
import {createWorkspaceSession,openWorkspaceProfileManager,showWorkspaceProfileEditor} from './tabby-core/src/components/workspaceProfileActions.ts';
${body}\n${treeBody}
class SettingsTabComponent {} class EditProfileModalComponent {}
window.nodeRequire=n=>{if(n==='tabby-settings')return {SettingsTabComponent,EditProfileModalComponent};throw Error('unexpected module')}
class TranslatePipe{transform(x){return x}}
Pipe({name:'translate',standalone:true})(TranslatePipe)
class Fixture extends ActualRoot{
 constructor(){super();this.showWorkbench=true;this.showWindowsProfileControls=true;this.showProfileSidebar=true;this.canSplitWorkspace=true;
 this.saved=[];this.launches=[];this.saves=0;this.settingsOpened=0;this.settingsSelected=0;this.selectors=[];this.showTree=true;this.disabled=[];
 this.config={store:{commandBlacklist:[]},enabledServices:xs=>xs.filter(x=>!this.disabled.includes(x.id)),save:async()=>{this.saves++}};
 this.translate={instant:x=>x};this.platform={showMessageBox:async()=>{this.warning=true}};
 this.profiles={getProviders:()=>[{id:'ssh',getSuggestedName:()=> 'New SSH'},{id:'serial',getSuggestedName:()=> 'New serial'}],
 resolveProfileGroup:()=>undefined,getConfigProxyForProfile:p=>p,newProfile:async p=>this.saved.push({...p}),
 showProfileSelector:type=>{this.selectors.push(type??'all');return new Promise(resolve=>{this.selector={type,resolve}})},
 launchProfile:async p=>this.launches.push(p.type)};
 this.ngbModal={open:type=>{if(type!==EditProfileModalComponent)throw Error('unexpected editor');const componentInstance={};
 const result=new Promise((resolve,reject)=>{this.editor={componentInstance,resolve,reject};});return {componentInstance,result}}};
 this.app={tabs:[],selectTab:()=>this.settingsSelected++,openNewTabRaw:({type,inputs})=>{const tab=new type();Object.assign(tab,inputs);this.app.tabs.push(tab);this.settingsOpened++}};
 this.workspaceConnection={canReconnect:true,canDisconnect:true};this.sessionStatus={open:true};this.tree=new ActualTree();
 Object.assign(this.tree,{app:this.app,config:this.config,profilesService:this.profiles,translate:this.translate,platform:this.platform,ngbModal:this.ngbModal,canManageProfiles:true,profileTreeDestroyed:false,openConnectionSelector:()=>this.openProtocol()});
 window.fixture=this;window.snapshot=()=>({saved:this.saved.map(p=>({type:p.type,name:p.name,keys:Object.keys(p.options)})),launches:this.launches,saves:this.saves,settingsOpened:this.settingsOpened,settingsSelected:this.settingsSelected,selectors:this.selectors,editor:this.editor?.componentInstance?.partialProfile??null,toolbarWidth:document.querySelector('.workspace-toolbar').clientWidth,toolbarScrollWidth:document.querySelector('.workspace-toolbar').scrollWidth});}
 get canQuickConnect(){return true}get canManageProfiles(){return true}canCreateProfile(type){return this.tree.canCreateProfile(type)}
 createProfile(type){return this.tree.createProfile(type)}createProfileGroup(){}openConnectionSelector(){return this.openProtocol()}
 treeProfileManager(){return this.tree.openProfileManager()}
 toggleProfileTree(){this.showTree=!this.showTree;this.showProfileSidebar=this.showTree}runWorkspaceAction(){}showCommands(){}runCurrentConnectionAction(){}
 finishEditor(save){const e=this.editor;this.editor=null;if(save)e.resolve({...e.componentInstance.partialProfile,name:'Saved '+e.componentInstance.partialProfile.type});else e.reject(Error('cancel'))}
 finishSelector(connect){const s=this.selector;this.selector=null;s.resolve(connect?{type:s.type??'ssh',name:'Synthetic endpoint'}:null)}
}
const template=${JSON.stringify(toolbarHtml)}+'<div class="fixture-layout"><aside class="fixture-sidebar" *ngIf="showTree"><h6>Session tree</h6>'+${JSON.stringify(sidebarHtml.replace(/openProfileManager\(\)/g,'treeProfileManager()'))}+'<div class="fixture-profiles"><p>▾ Lab / Hardware</p><p>　SSH test endpoint</p><p>　Board console</p><p *ngFor="let profile of saved">　{{profile.name}}</p></div></aside><main><div class="fixture-tabs">SSH test endpoint　　Board console</div><div class="fixture-terminal">Source-template interactive fixture<br>Connected to synthetic endpoints only.<br><br><span>$</span> dmesg -w<br>[ 0.024] system initialized<br>[ 1.812] MMC card detected<br>[ 2.018] log capture active<br>_</div></main></div><footer class="workspace-session-status">SSH | Synthetic endpoint | Connected</footer><div class="fixture-dialog" *ngIf="editor"><h4>New {{editor.componentInstance.partialProfile?.type}} session</h4><p>Blank draft · native editor adapter</p><button id="save" (click)="finishEditor(true)">Save</button><button id="cancel" (click)="finishEditor(false)">Cancel</button></div><div class="fixture-dialog" *ngIf="selector"><h4>Quick connect {{selector.type||\"all\"}}</h4><button id="connect" (click)="finishSelector(true)">Connect</button><button id="dismiss" (click)="finishSelector(false)">Cancel</button></div>';
Component({selector:'app-root',standalone:true,imports:[CommonModule,NgbDropdownModule,TranslatePipe],template,styles:[${JSON.stringify(style)},${JSON.stringify(sidebarCSS)}]})(Fixture);
bootstrapApplication(Fixture).catch(console.error);
`
const temporary=mkdtempSync(join(tmpdir(),'winddeck-workbench-entry-'))
const entryPath=join(temporary,'fixture.mjs'),out=join(temporary,'app.js')
writeFileSync(entryPath,entry.replace("'./tabby-core/src/components/workspaceProfileActions.ts'",JSON.stringify(resolve(root,'tabby-core/src/components/workspaceProfileActions.ts'))))
await build({entryPoints:[entryPath],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
const css=`body {background:#17212a;color:#d6e2eb;font:13px system-ui;margin:0} app-root{--theme-bg-more-2:#222f3a;--theme-secondary:#43535f;--spaciness:1} .btn,.dropdown-menu{color:#d6e2eb}.dropdown-menu{background:#2b3b48;border:1px solid #546673}.dropdown-item{color:#d6e2eb}.dropdown-item:hover{background:#455b68;color:#fff}.fixture-layout{display:flex;flex:1;min-height:0}.fixture-sidebar{width:240px;padding:12px;background:#202c36}.fixture-profiles{margin-top:20px}.fixture-layout main{flex:1;background:#121b22}.fixture-tabs{padding:9px 15px;background:#2d414c}.fixture-terminal{padding:25px;line-height:1.7;font:14px/1.7 Consolas,monospace}.fixture-terminal span{color:#56cf85}.fixture-dialog{position:fixed;left:35%;top:26%;width:30%;padding:20px;background:#344957;border:1px solid #617889;z-index:2000}.fixture-dialog button{margin:5px;padding:5px}.workspace-divider{opacity:.75}`
const bootstrap=readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')
const fa=require.resolve('@fortawesome/fontawesome-free/css/all.min.css'),fontDir=resolve(fa,'../../webfonts')
const html=`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/fa.css"><style>${bootstrap}\n${css}</style></head><body><app-root></app-root><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{const p=req.url;if(p==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else if(p==='/fa.css'){res.setHeader('Content-Type','text/css');res.end(readFileSync(fa))}else if(p.startsWith('/webfonts/')){try{res.end(readFileSync(join(fontDir,p.split('/').pop())))}catch{res.statusCode=404;res.end()}}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1024,height:640},deviceScaleFactor:1});const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot)
 const snap=()=>page.evaluate(()=>window.snapshot());const bar=page.locator('.workspace-toolbar');const menu=page.getByRole('button',{name:'New saved session'})
 await menu.click();await page.getByRole('button',{name:'New SSH session',exact:true}).click();await page.locator('#cancel').click()
 assert.equal((await snap()).saved.length,0);assert.equal((await snap()).saves,0)
 await menu.click();await page.getByRole('button',{name:'New serial session',exact:true}).click()
 assert.deepEqual((await snap()).editor,{type:'serial',name:'',group:'',options:{},icon:'fas fa-microchip'})
 await page.locator('#save').click();await page.waitForFunction(()=>window.snapshot().saves===1)
 assert.deepEqual((await snap()).saved,[{type:'serial',name:'Saved serial',keys:[]}]);assert.deepEqual((await snap()).launches,[])
 await bar.getByRole('button',{name:'Quick connect'}).click();await page.locator('#connect').click();await page.waitForFunction(()=>window.snapshot().launches.length===1)
 assert.deepEqual((await snap()).selectors,['all']);assert.deepEqual((await snap()).launches,['ssh']);assert.equal((await snap()).saves,1)
 await bar.getByRole('button',{name:'Manage profiles'}).click();await bar.getByRole('button',{name:'Manage profiles'}).click()
 assert.equal((await snap()).settingsOpened,1);assert.equal((await snap()).settingsSelected,1)
 await page.locator('.fixture-sidebar').getByRole('button',{name:'New session'}).click();await page.getByRole('button',{name:'Manage profiles',exact:true}).filter({hasNot:page.locator('i')}).click()
 assert.equal((await snap()).settingsOpened,1);assert.equal((await snap()).settingsSelected,2)
 await bar.getByRole('button',{name:'Session tree'}).click();assert.equal(await page.locator('.fixture-sidebar').count(),0)
 await menu.click();await page.getByRole('button',{name:'New SSH session',exact:true}).click();await page.locator('#save').click();await page.waitForFunction(()=>window.snapshot().saves===2)
 assert.equal((await snap()).saved.length,2);assert.deepEqual((await snap()).launches,['ssh']);assert.equal((await snap()).toolbarWidth,(await snap()).toolbarScrollWidth)
 await bar.getByRole('button',{name:'Session tree'}).click();await menu.click();await page.getByRole('button',{name:'New SSH session',exact:true}).waitFor()
 if(process.env.SCREENSHOT)await page.screenshot({path:process.env.SCREENSHOT})
 assert.deepEqual(errors,[]);console.log(JSON.stringify({passed:true,viewport:1024,checks:['new menu Save/Cancel','blank no credentials','Quick connect no save','manager deduplicated across tree and toolbar','New with sidebar hidden','toolbar fits and labels accessible','browser errors zero'],...await snap()}))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(temporary,{recursive:true,force:true})}
