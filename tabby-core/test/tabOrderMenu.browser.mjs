// Real Angular TabHeader contextmenu listener + mapped command callbacks.
// Native OS menus are represented by fixture controls; no physical I/O.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
const base=new URL('../src/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const extract=(p,n,methods)=>{const a=ast(p);return cls(a,n).members.filter(m=>methods.includes(m.name?.getText(a))).map(m=>m.getText(a)).join('\n')}
const transpile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const hotkeys=cls(ast('services/hotkeys.service.ts'),'HotkeysService').getText().replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const methods=transpile('class ActualApp{'+extract('services/app.service.ts','AppService',['getPinnedTabCount','getTabReorderBounds','clampTabIndexToBounds','moveTabToIndex'])+'} class ActualCore{'+extract('commands.ts','CoreCommandProvider',['provide','tabOrderCommands','layoutSaveGuard'])+'} class ActualCommands{'+extract('services/commands.service.ts','CommandService',['getCommands','buildContextMenu'])+'} class ActualRecovery{'+extract('services/tabRecovery.service.ts','TabRecoveryService',['saveTabs','recoverTabs'])+'}')
const header=extract('components/tabHeader.component.ts','TabHeaderComponent',['buildContextMenu','onContextMenu']).replace(/@HostListener.*?async /,'async ')
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Input,HostListener,NgZone,Inject,EventEmitter,inject} from '@angular/core'
import {CommonModule} from '@angular/common'
import {bootstrapApplication} from '@angular/platform-browser'
import {Subject,filter} from 'rxjs'
const CommandLocation={TabHeaderMenu:'header',TabBodyMenu:'body',StartPage:'start',LeftToolbar:'left'},Platform={Windows:'windows',Web:'web'},TAB_COLORS=[],require=()=>'',Command={},ToolbarButton=class{}
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
${transpile(read('services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
${methods}
class SplitContainer{};class SplitTabComponent{constructor(id,pinned){this.id=id;this.pinned=pinned;this.title='Same';this.displayTitle='Same';this.leaves=[{id:id+'1',parent:this},{id:id+'2',parent:this}];this.focused=this.leaves[1];this.root=Object.assign(new SplitContainer(),{children:this.leaves,ratios:[.5,.5],orientation:'h'})}getAllTabs(){return this.leaves}getFocusedTab(){return this.focused}}
const make=(id,pinned)=>new SplitTabComponent(id,pinned)
const app=Object.assign(new ActualApp(),{tabs:[],changes:0,selectTab(){throw Error('unexpected select')},duplicateTab(){throw Error('unexpected duplicate')},closeTab(){throw Error('unexpected close')}})
const rec=Object.assign(new ActualRecovery(),{enabled:true,config:{store:{recoverTabs:true}},getFullRecoveryToken:async t=>({id:t.id,pinned:t.pinned}),recoverTab:async t=>make(t.id,t.pinned)})
let pending=Promise.resolve(),tx=[],menu=[],visible=false,fixtureZone
app.tabsChanged={next:()=>{app.changes++;pending=rec.saveTabs(app.tabs)}}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s??[],store:{hotkeys:{home:['Home'],end:['End']},commandBlacklist:[]}}
const core=Object.assign(new ActualCore(),{app,hostApp:{platform:'windows'},translate:{instant:x=>x},profilesService:{getRecentProfiles:()=>[]}})
const commands=Object.assign(new ActualCommands(),{config,app,toolbarButtonProviders:[],contextMenuProviders:null,commandProviders:[core],lastCommand:Promise.resolve()})
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
hotkeys.hotkey$.subscribe(id=>{if(id==='home'||id==='end')tx.push({target:app.activeTab.focused.id,id})})
${transpile('class Header{'+header+'}')}
Input()(Header.prototype,'tab')
Component({selector:'tab-header',standalone:true,host:{'(contextmenu)':'onContextMenu($event)'},template:'<span class="name">{{tab.title}}</span>'})(Header)
Header.prototype.commands=commands
Header.prototype.platform={popupContextMenu:(items,event)=>{fixtureZone.run(()=>{menu=items;visible=true})}}
class Fixture{
 constructor(){const zone=inject(NgZone);fixtureZone=zone;this.app=app
 window.snapshot=()=>({order:app.tabs.map(t=>t.id),active:app.activeTab.id,focused:app.activeTab.focused.id,changes:app.changes,tx:[...tx],visible,stored:JSON.parse(localStorage.tabsRecovery||'[]')})
 window.mutate=kind=>zone.run(()=>{const i=app.tabs.findIndex(t=>t.id==='B');if(kind==='retitle')app.tabs[i].displayTitle='Changed';if(kind==='remove')app.tabs.splice(i,1);if(kind==='move')[app.tabs[i],app.tabs[i+1]]=[app.tabs[i+1],app.tabs[i]]})
 window.stored=()=>pending
 }
 get menu(){return menu}
 get visible(){return visible}
 get submenu(){return menu.find(i=>i.label==='Move tab within pin section')?.submenu??[]}
 choose(item){visible=false;Promise.resolve(item.click()).then(()=>fixtureZone.run(()=>{}))}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,Header],template:'<tab-header *ngFor="let tab of app.tabs" [tab]="tab" [attr.data-id]="tab.id"></tab-header><section *ngIf="visible"><button *ngFor="let item of submenu" [disabled]="item.enabled===false" (click)="choose(item)">{{item.label}}</button></section><textarea id="term" class="xterm-helper-textarea"></textarea>'})(Fixture)
;(async()=>{app.tabs=await rec.recoverTabs();if(!app.tabs.length)app.tabs=[make('P1',true),make('P2',true),make('A',false),make('B',false),make('C',false)];app.activeTab=app.tabs.find(t=>t.id==='A');await bootstrapApplication(Fixture);window.ready=true})().catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'tab-order-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><fixture></fixture><script src="/fixture.js"></script>')}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage(),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
 const ready=()=>page.waitForFunction(()=>window.ready)
 await page.goto('http://127.0.0.1:'+server.address().port);await ready();page.setDefaultTimeout(5000)
 const snap=()=>page.evaluate(()=>window.snapshot()),open=id=>page.locator('tab-header[data-id="'+id+'"]').click({button:'right'})
 const action=name=>page.getByRole('button',{name,exact:true})
 await open('B');const earlier=action('Move earlier');const box=await earlier.boundingBox();assert.ok(box);await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();assert.equal((await snap()).changes,0);await page.mouse.up();await page.evaluate(()=>window.stored())
 assert.deepEqual((await snap()).order,['P1','P2','B','A','C'])
 assert.equal((await snap()).changes,1);assert.equal((await snap()).active,'A');assert.equal((await snap()).focused,'A2')
 await open('B');assert.equal(await action('Move earlier').isDisabled(),true);assert.equal(await action('Move to first in section').isDisabled(),true)
 await action('Move to last in section').click();await page.evaluate(()=>window.stored())
 await open('P2');assert.equal(await action('Move later').isDisabled(),true);await action('Move to first in section').click();await page.evaluate(()=>window.stored())
 assert.deepEqual((await snap()).order,['P2','P1','A','C','B'])
 assert.equal((await snap()).changes,3);assert.deepEqual((await snap()).tx,[])
 await page.reload();await ready();assert.deepEqual((await snap()).order,['P2','P1','A','C','B']);assert.equal((await snap()).focused,'A2')
 await open('B');await page.evaluate(()=>window.mutate('retitle'));await action('Move earlier').click();assert.equal((await snap()).changes,0)
 await open('B');await page.evaluate(()=>window.mutate('remove'));await action('Move earlier').click();assert.equal((await snap()).changes,0)
 assert.deepEqual((await snap()).order,['P2','P1','A','C']);assert.deepEqual((await snap()).tx,[])
 await page.locator('#term').focus();await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90})
 assert.deepEqual((await snap()).tx,[{target:'A2',id:'home'},{target:'A2',id:'end'}]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,actualAngularContextmenu:true,actualCommandMapping:true,pinnedBoundary:true,inactivePreserved:true,restart:true,staleRejected:true,terminalPositiveControl:true,result:await snap()}))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
