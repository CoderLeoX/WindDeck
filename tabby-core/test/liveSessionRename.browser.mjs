// Actual Angular RenameTabModal + AppService rename method + live session menu.
// Browser fixture models tabs/transports; no physical IO or saved profile data.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import pug from 'pug'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
const base=new URL('../src/components/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const getClass=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const extract=(p,n,methods)=>{const a=ast(p);return getClass(a,n).members.filter(m=>methods.includes(m.name?.getText(a))).map(m=>m.getText(a)).join('\n')}
const transpile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const modalAST=ast('renameTabModal.component.ts')
const modalClass=getClass(modalAST,'RenameTabModalComponent').getText(modalAST).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const tree=extract('profileTree.component.ts','ProfileTreeComponent',['currentOpenSession','openSessionContextMenu','openSessionGroups','trackOpenSessionGroup','openSessionRootIndex','isOpenRootCollapsed','toggleOpenRootCollapsed'])
const app=extract('../services/app.service.ts','AppService',['renameTab'])
const s=ast('../services/hotkeys.service.ts')
const service=getClass(s,'HotkeysService').getText(s).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const modalTemplate=pug.render(read('renameTabModal.component.pug'))
const source=read('profileTree.component.pug').split('\n')
const start=source.findIndex(x=>x.trim()==='.open-session-group(')
const indent=source[start].match(/^\s*/)[0].length
const end=source.findIndex((x,i)=>i>start&&x.trim()&&x.match(/^\s*/)[0].length<indent)
assert.ok(start>=0&&end>start)
const rowTemplate=pug.render(source.slice(start,end).map(x=>x.slice(indent)).join('\n'))
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Pipe,Input,ViewChild,HostListener,Inject,NgZone,EventEmitter,inject} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms'
import {bootstrapApplication} from '@angular/platform-browser'
import {NgbModule,NgbModal,NgbActiveModal} from '@ng-bootstrap/ng-bootstrap'
import {Subject,filter} from 'rxjs'
import {savedProfileKey,groupOpenSessions} from './profileTreeOpenSessions.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'}
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
${transpile(read('../services/hotkeys.util.ts').replace(/export /g,'')+service)}
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
class Icon{};Input()(Icon.prototype,'icon');Input()(Icon.prototype,'color');Component({selector:'profile-icon',standalone:true,template:''})(Icon)
${transpile(modalClass)}
RenameTabModalComponent.ctorParameters=()=>[{type:NgbActiveModal}]
Component({selector:'rename-tab-modal',standalone:true,imports:[CommonModule,FormsModule,Translate],template:${JSON.stringify(modalTemplate)}})(RenameTabModalComponent)
${transpile('class ActualTree{'+tree+'} class ActualApp{'+app+'}')}
const mk=id=>({id,title:'Same',customTitle:'',profile:{id:'saved-'+id,name:'Saved '+id},setCustomTitle(v){this.customTitle=v}})
const a=mk('a'),b=mk('b'),replacement=mk('replacement'),rootA={},rootB={}
let rows=[{tab:a,root:rootA},{tab:b,root:rootB}]
let focus='b',tx=[],changes=0,windowTitles=[],menu=[]
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End']},commandBlacklist:[]}}
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
hotkeys.hotkey$.subscribe(id=>{if(id==='home'||id==='end')tx.push({target:focus,id})})
class Fixture extends ActualTree {
 constructor(){super();this.config=config;this.translate={instant:x=>x};this.platform={popupContextMenu:(items)=>{menu=items;this.visible=true}}
 this.visible=false;this.profileTreeDestroyed=false;this.collapsedOpenRoots=new WeakSet();this.app=Object.assign(new ActualApp(),{ngbModal:inject(NgbModal),_activeTab:b,tabs:[rootA,rootB],hostWindow:{setTitle:x=>windowTitles.push(x)},emitTabsChanged:()=>changes++})
 const zone=inject(NgZone)
 window.move=()=>zone.run(()=>{rows=[{tab:a,root:rootB},{tab:b,root:rootB}]})
 window.replace=()=>zone.run(()=>{rows=[{tab:replacement,root:rootA},{tab:b,root:rootB}]})
 window.restore=()=>zone.run(()=>{rows=[{tab:a,root:rootA},{tab:b,root:rootB}]})
 window.blacklist=()=>zone.run(()=>config.store.commandBlacklist=['core:rename-pane'])
 window.unblacklist=()=>zone.run(()=>config.store.commandBlacklist=[])
 window.renameActive=()=>zone.run(()=>this.app.renameTab(b))
 window.renameNested=()=>zone.run(()=>this.app.renameTab(a))
 window.snapshot=()=>({a:a.customTitle,b:b.customTitle,replacement:replacement.customTitle,focus,tx:[...tx],changes,windowTitles:[...windowTitles],saved:[a.profile.name,b.profile.name],modal:!!document.querySelector('rename-tab-modal')})
 }
 get openSessions(){return rows.map((r,i)=>({...r,title:r.tab.customTitle||r.tab.title,ordinal:i+1,duplicateCount:2,active:r.tab.id===focus}))}
 get sessions(){return this.openSessions}
 canRevealSavedProfile(){return false}
 get items(){return menu}
 trackOpenSession(_i,e){return e.tab}
 activateOpenSession(e){focus=e.tab.id}
 selectMenu(item){this.visible=false;item.click()}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,FormsModule,Translate,Icon,NgbModule],template:${JSON.stringify(rowTemplate)}+
 '<section *ngIf="visible"><button *ngFor="let item of items" [disabled]="item.enabled===false" (click)="selectMenu(item)">{{item.label}}</button></section><textarea class="xterm-helper-textarea" id="term" aria-label="Terminal"></textarea>'})(Fixture)
bootstrapApplication(Fixture).then(()=>window.ready=true).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'live-rename-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const bootstrap=readFileSync(new URL('../../node_modules/bootstrap/dist/css/bootstrap.min.css',import.meta.url),'utf8')
const html='<!doctype html><html><head><style>'+bootstrap+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:800,height:600}}),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error('CONSOLE',m.text())}})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);page.setDefaultTimeout(10000)
 const snap=()=>page.evaluate(()=>window.snapshot()),rows=page.locator('.open-session-row')
 const rename=page.getByRole('button',{name:'Rename session...'}),input=page.locator('rename-tab-modal input')
 const originalRows=await rows.elementHandles();assert.equal(originalRows.length,2)
 const open=async()=>{await rows.first().click({button:'right'});await rename.click();await input.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('rename-tab-modal input'))}
 const closed=async()=>{await input.waitFor({state:'detached'})}
 await open();await input.fill('IPC A')
 await page.keyboard.press('Home');await page.keyboard.press('End')
 await page.keyboard.down('Enter');assert.equal((await snap()).modal,true);assert.equal((await snap()).a,'')
 await page.keyboard.up('Enter');await closed();assert.equal((await snap()).a,'IPC A');assert.equal((await snap()).b,'')
 assert.deepEqual((await snap()).saved,['Saved a','Saved b']);assert.equal((await snap()).changes,1);assert.equal((await snap()).focus,'b')
 assert.equal(await originalRows[0].evaluate(e=>e===document.querySelectorAll('.open-session-row')[0]),true);assert.equal(await originalRows[1].evaluate(e=>e===document.querySelectorAll('.open-session-row')[1]),true)
 await open();await input.fill('Stale');await page.evaluate(()=>window.move());await page.keyboard.press('Enter');await closed()
 assert.equal((await snap()).a,'IPC A');assert.equal((await snap()).changes,1)
 await page.evaluate(()=>window.restore())
 await open();await input.fill('Replacement');await page.evaluate(()=>window.replace());await page.keyboard.press('Enter');await closed()
 assert.equal((await snap()).replacement,'');assert.equal((await snap()).a,'IPC A')
 await page.evaluate(()=>window.restore())
 await open();await input.fill('Canceled');await page.keyboard.down('Escape');assert.equal((await snap()).modal,true);await page.keyboard.up('Escape');await closed()
 assert.equal((await snap()).a,'IPC A')
 await open();await input.fill('Should not save');const save=page.getByRole('button',{name:'Save',exact:true})
 await page.keyboard.down('Enter');await save.focus();await input.focus();await page.keyboard.up('Enter')
 assert.equal((await snap()).modal,true);assert.equal((await snap()).a,'IPC A')
 await page.keyboard.press('Control+Enter');assert.equal((await snap()).modal,true)
 await input.fill('IPC A2')
 await save.focus();await page.keyboard.press('Home');await page.keyboard.press('End')
 await page.keyboard.down('Enter');assert.equal((await snap()).modal,true);await page.keyboard.up('Enter');await closed()
 assert.equal((await snap()).a,'IPC A2');assert.equal((await snap()).changes,2);assert.equal((await snap()).b,'')
 await open();await input.fill('Cancel keyboard');const cancel=page.getByRole('button',{name:'Cancel',exact:true})
 await cancel.focus();await page.keyboard.down('Space');assert.equal((await snap()).modal,true);await page.keyboard.up('Space');await closed()
 assert.equal((await snap()).a,'IPC A2');assert.equal((await snap()).changes,2)
 await open();await input.fill('Late blacklist');await page.evaluate(()=>window.blacklist());await page.keyboard.press('Enter');await closed()
 assert.equal((await snap()).a,'IPC A2');assert.equal((await snap()).changes,2)
 await page.evaluate(()=>window.blacklist());await rows.first().click({button:'right'});assert.equal(await rename.isDisabled(),true)
 assert.deepEqual((await snap()).tx,[])
 await page.evaluate(()=>window.unblacklist())
 await page.evaluate(()=>window.renameActive());await input.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('rename-tab-modal input'))
 await input.fill('Active title');await page.keyboard.press('Enter');await closed()
 assert.equal((await snap()).b,'Active title');assert.deepEqual((await snap()).windowTitles,['Active title'])
 await page.evaluate(()=>window.renameNested());await input.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('rename-tab-modal input'))
 await input.fill('Nested title');await page.keyboard.press('Enter');await closed()
 assert.equal((await snap()).a,'Nested title');assert.equal((await snap()).b,'Active title')
 assert.deepEqual((await snap()).saved,['Saved a','Saved b']);assert.deepEqual((await snap()).tx,[])
 await page.locator('#term').focus();await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90})
 assert.deepEqual((await snap()).tx,[{target:'b',id:'home'},{target:'b',id:'end'}])
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,realAngularModal:true,actualGroupedRowTemplate:true,stableRowDOM:true,actualMenuAndAppRename:true,exactIdentity:true,staleMoveReplacementRejected:true,localKeys:true,terminalPositiveControl:true,result:await snap()}))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
