import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
const base=new URL('../src/components/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const plain=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const a=ast('searchPanel.component.ts')
const panelClass=cls(a,'SearchPanelComponent').getText(a).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const hs=ast('../../../tabby-core/src/services/hotkeys.service.ts')
const hotkeys=cls(hs,'HotkeysService').getText(hs).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const serialAST=ast('../../../tabby-serial/src/components/serialTab.component.ts')
const hook=cls(serialAST,'SerialTabComponent').members.find(x=>x.name?.getText(serialAST)==='ngOnInit').body.statements.find(x=>x.getText(serialAST).includes('this.hotkeys.hotkey$')).getText(serialAST)
const baseAST=ast('../api/baseTerminalTab.component.ts')
const baseClass=cls(baseAST,'BaseTerminalTabComponent')
const baseHook=baseClass.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(baseAST).includes("case 'ctrl-c'")).getText(baseAST)
const nav=baseClass.members.find(x=>x.name?.getText(baseAST)==='sendNavigationHotkey').getText(baseAST)
const xtermAST=ast('../frontends/xtermFrontend.ts')
const focus=cls(xtermAST,'XTermFrontend').members.find(x=>x.name?.getText(xtermAST)==='focus').getText(xtermAST)
const template=pug.render(read('searchPanel.component.pug'))
const animation=baseClass.members.find(x=>x.name?.getText(baseAST)==='animations').initializer.getText(baseAST)
const methods=baseClass.members.filter(x=>['cancelSearchCloseFocus','closeSearchPanel','finishSearchPanelClose','showSearch','detachTermContainerHandlers'].includes(x.name?.getText(baseAST))).map(x=>x.getText(baseAST)).join('\n')
const onBlur=baseClass.members.find(x=>x.name?.getText(baseAST)==='ngOnInit').body.statements.find(x=>x.getText(baseAST).includes('this.blurred$.subscribe')).getText(baseAST)
const hostTemplate=pug.render('doctype html\n'+read('baseTerminalTab.component.pug').match(/^search-panel\([\s\S]*?\n\)/m)[0]).replace(/^<!DOCTYPE html>/i,'')
const cancelSearch=cls(xtermAST,'XTermFrontend').members.find(x=>x.name?.getText(xtermAST)==='cancelSearch').getText(xtermAST)
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Directive,Pipe,Input,Output,EventEmitter,NgZone,inject,HostListener,Inject,ViewChild,ElementRef} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms'
import {bootstrapApplication} from '@angular/platform-browser'
import {provideAnimations} from '@angular/platform-browser/animations'
import {trigger,transition,style,animate} from '@angular/animations'
import {Terminal} from '@xterm/xterm'
import {NgbTooltipModule} from '@ng-bootstrap/ng-bootstrap'
import {Subject,filter,debounceTime} from 'rxjs'
import {PINNED_MARK_PALETTE,wholeWordMarkPattern} from '../frontends/literalMarkPattern.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'}
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
const require=()=>''
${plain(read('../../../tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
class NotificationsService{};class TranslateService{};class ConfigService{}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End'],'ctrl-c':['Ctrl-C']},terminal:{searchOptions:{}}},save(){}}
const tx=[],navigation={next:0,previous:0},frontend={
 searchResults$:new Subject(),cancelSearch(){},findNext(){navigation.next++;return {resultCount:2,resultIndex:navigation.next%2}},findPrevious(){navigation.previous++;return {resultCount:2,resultIndex:navigation.previous%2}},
 setPinnedMarks(p){this.pins=p},hasPinnedMarks(){return !!this.pins}}
const hk=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
${plain('class SerialAdapter{'+nav+' init(){'+hook+';'+baseHook+'}} class XTermFrontend{'+focus+cancelSearch+'}')}
const peer=Object.assign(new SerialAdapter(),{hotkeys:hk,hasFocus:true,subscribeUntilDestroyed(o,f){o.subscribe(f)},logBrowseMode:false,frontendIsReady:false,frontend:{getSelection:()=>''},forEachFocusedTerminalPane(f){f(this)},sendInput(s){tx.push(...new TextEncoder().encode(s))}})
peer.init()
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
class Fast{};Input()(Fast.prototype,'fastHtmlBind');Directive({selector:'[fastHtmlBind]',standalone:true})(Fast)
${plain(panelClass)}
SearchPanelComponent.ctorParameters=()=>[{type:NotificationsService},{type:TranslateService},{type:ConfigService},{type:NgZone}]
Component({selector:'search-panel',standalone:true,imports:[CommonModule,FormsModule,Translate,Fast,NgbTooltipModule],template:${JSON.stringify(template)}})(SearchPanelComponent)
class Pane{
 constructor(){this.showSearchPanel=false;this.hasFocus=false;this.config={store:{accessibility:{animations:true}}};this.element=inject(ElementRef);this.zone=inject(NgZone);this.blurred$=new Subject();this.pasteSessionGeneration=0;this.multifocus={cancel(){}};this.termContainerGeneration=0;this.termContainerSubscriptions={cancelAll(){}};${onBlur}}
 ngAfterViewInit(){const root=this.term.nativeElement;const f=new XTermFrontend();const xterm=new Terminal({cols:40,rows:12});xterm.open(root);f.xterm=xterm;f.element=root;Object.assign(f,{...frontend,search:{clearDecorations(){}} ,getSelection:()=>xterm.getSelection()});delete f.cancelSearch;this.frontend=f;this.xterm=xterm;window[this.id]=this;xterm.onData(s=>window.tx.push({pane:this.id,bytes:[...new TextEncoder().encode(s)]}));window.ready=!!window.A&&!!window.B}
 ngOnDestroy(){this.detachTermContainerHandlers();this.xterm?.dispose()}
 ${plain('class Proto{'+methods+'}').replace(/^class Proto\s*\{/, '').trim().replace(/\}\s*$/, '')}
}
Input()(Pane.prototype,'id');ViewChild('term',{static:true})(Pane.prototype,'term');ViewChild(SearchPanelComponent,{static:false})(Pane.prototype,'searchPanel')
Component({selector:'fixture-pane',standalone:true,imports:[CommonModule,SearchPanelComponent],animations:${animation},template:${JSON.stringify('<button class="open-search" (click)="showSearch()">Search</button>'+hostTemplate+'<div #term></div>')},styles:[':host{display:block;width:700px;height:260px}']})(Pane)
class Fixture{constructor(){this.active='A';this.showA=true;this.zone=inject(NgZone);window.tx=[];window.events=[];window.setImmediate=f=>setTimeout(f,0);window.switchPane=id=>this.zone.run(()=>this.switch(id));window.destroyA=()=>this.zone.run(()=>this.showA=false);document.addEventListener('focusin',e=>events.push(['focusin',performance.now(),e.target.className]),true);document.addEventListener('focusout',e=>events.push(['focusout',performance.now(),e.target.className]),true)}
 ngAfterViewInit(){window.A.hasFocus=true}
 switch(id){if(this.active===id)return;const previous=window[this.active];previous.hasFocus=false;previous.blurred$.next();this.active=id;window[id].hasFocus=true;window[id].frontend.focus()}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,Pane],template:${JSON.stringify(`<input id="external"><div id="outside-space" style="width:100px;height:25px">Blank</div><button id="switch-a" (click)="switch('A')">A</button><button id="switch-b" (click)="switch('B')">B</button><fixture-pane *ngIf="showA" id="A"></fixture-pane><fixture-pane id="B"></fixture-pane>`)}})(Fixture)
bootstrapApplication(Fixture,{providers:[provideAnimations(),{provide:NotificationsService,useValue:{notice(){}}},{provide:TranslateService,useValue:{instant:x=>x}},{provide:ConfigService,useValue:config}]}).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'mark-focus-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const html='<html><body><fixture></fixture><script src="/fixture.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const context=await browser.newContext(),page=await context.newPage(),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,{},{timeout:5000})
 const a=page.locator('fixture-pane#A'),b=page.locator('fixture-pane#B'),input=a.locator('search-panel input.search-input'),tx=()=>page.evaluate(()=>window.tx),noTX=()=>tx().then(v=>assert.deepEqual(v,[]));const fromA=()=>page.evaluate(()=>document.activeElement===A.xterm.textarea),fromB=()=>page.evaluate(()=>document.activeElement===B.xterm.textarea)
 async function open(){await a.locator('.open-search').click();await input.waitFor({state:'visible'});await page.waitForFunction(()=>document.activeElement===document.querySelector('fixture-pane#A .search-input'));await page.waitForTimeout(160)}
 async function close(){await page.keyboard.down('Escape');await page.keyboard.down('Escape');assert.ok(await input.isVisible());await page.keyboard.up('Escape')}
 await open();await close();await input.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await noTX();await page.keyboard.press('q');assert.deepEqual(await tx(),[{pane:'A',bytes:[113]}]);await page.evaluate(()=>tx.splice(0));
 await open();const closeIcon=a.locator('search-panel button').last();await closeIcon.evaluate(e=>e.addEventListener('click',v=>window.closeIconTrusted=v.isTrusted,{once:true}));await closeIcon.click();await input.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);assert.equal(await page.evaluate(()=>window.closeIconTrusted),true);await noTX()
 await open();const outside=await page.locator('#outside-space').evaluate(el=>{el.addEventListener('pointerdown',e=>window.outsidePointer={trusted:e.isTrusted,outside:!e.target.closest('search-panel')},{once:true,capture:true});const r=el.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}});await close();assert.equal(await page.evaluate(()=>!!A.searchCloseFocus),true);await page.mouse.click(outside.x,outside.y);assert.equal(await page.evaluate(()=>!!A.searchCloseFocus),false);await input.waitFor({state:'detached'});await page.waitForTimeout(150);assert.deepEqual(await page.evaluate(()=>window.outsidePointer),{trusted:true,outside:true});assert.equal(await fromA(),false);await noTX()
 await open();await close();await page.locator('#external').click();await input.waitFor({state:'detached'});await page.waitForTimeout(150);assert.equal(await page.locator('#external').evaluate(e=>e===document.activeElement),true);await noTX()
 await open();await close();await page.evaluate(()=>switchPane('B'));await b.locator('.xterm-screen').click();await input.waitFor({state:'detached'});await page.waitForTimeout(150);assert.equal(await fromB(),true);await noTX();await page.evaluate(()=>switchPane('A'));await page.waitForFunction(()=>document.activeElement===A.xterm.textarea)
 await open();await close();await page.evaluate(()=>A.zone.run(()=>A.showSearch()));await page.waitForTimeout(200);assert.equal(await page.evaluate(()=>document.activeElement===A.searchPanel.inputElement),true);await noTX();await close();await input.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea)
 await page.evaluate(()=>A.config.store.accessibility.animations=false);await open();await close();await input.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await noTX();await page.evaluate(()=>A.config.store.accessibility.animations=true)
 await open();await close();assert.equal(await page.evaluate(()=>!!A.searchCloseFocus),true);await page.evaluate(()=>window.dispatchEvent(new Event('blur')));assert.equal(await page.evaluate(()=>!!A.searchCloseFocus),false);await input.waitFor({state:'detached'});await page.waitForTimeout(150);assert.equal(await fromA(),false);await noTX()
 await open();await close();await page.evaluate(()=>destroyA());await a.waitFor({state:'detached'});await b.locator('.xterm-screen').click();await page.waitForTimeout(150);assert.equal(await fromB(),true);await noTX();assert.deepEqual(errors,[]);console.log(JSON.stringify({actualAngularAnimation:true,actualXterm:true,heldEscapeNoTX:true,freshExactA:[113],closeIconTrusted:true,outsidePointerCancelled:true,externalFocusPreserved:true,paneChangePreserved:true,reopenPreserved:true,disabledAnimationRestored:true,windowBlurCancelled:true,syntheticWindowBlur:true,destroyCancelled:true,errors}))
}finally{await browser?.close();await new Promise(r=>server.close(r))}
