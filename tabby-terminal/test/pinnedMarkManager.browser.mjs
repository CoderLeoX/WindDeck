import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import * as sass from 'sass'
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
const template=pug.render(read('searchPanel.component.pug'))
const panelStyles=sass.compileString(read('searchPanel.component.scss')).css
const require=createRequire(import.meta.url)
const css=['bootstrap/dist/css/bootstrap.min.css','@xterm/xterm/css/xterm.css'].map(m=>readFileSync(require.resolve(m),'utf8')).join('\n')
const termMethods=cls(xtermAST,'XTermFrontend').members.filter(x=>ts.isMethodDeclaration(x)&&['focus','getSearchOptions','wrapSearchResult','findNext','findPrevious','hasPinnedMarks','getPinnedMarkSnapshot','setPinnedMarks','cancelSearch'].includes(x.name.getText(xtermAST))).map(x=>x.getText(xtermAST)).join('\n')
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Directive,Pipe,Input,Output,EventEmitter,NgZone,inject,HostListener,Inject,ViewChild,ElementRef} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms'
import {bootstrapApplication} from '@angular/platform-browser';import {NgbTooltipModule} from '@ng-bootstrap/ng-bootstrap'
import {Subject,filter,debounceTime} from 'rxjs'
import {Terminal} from '@xterm/xterm';import {SearchAddon} from '@xterm/addon-search';import {WebglAddon} from '@xterm/addon-webgl'
import {PinnedMarks} from '../frontends/pinnedMarks.ts';import {PINNED_MARK_PALETTE,wholeWordMarkPattern} from '../frontends/literalMarkPattern.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'}
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
const require=()=>''
${plain(read('../../../tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
class NotificationsService{};class TranslateService{};class ConfigService{}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End'],'ctrl-c':['Ctrl-C']},terminal:{searchOptions:{}}},save(){}}
const peerTX=[],terminalTX=[];const hk=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
${plain('class SerialAdapter{'+nav+' init(){'+hook+';'+baseHook+'}}')}
class MarkFrontend {
 constructor(id,host){this.id=id;this.element=host;this.xterm=new Terminal({cols:40,rows:8,scrollback:2500,allowProposedApi:true});this.xterm.open(host);this.search=new SearchAddon();this.xterm.loadAddon(this.search);this.searchResults=new Subject();this.searchResults$=this.searchResults;this.pinnedMarkResults=new Subject();this.pinnedMarkResults$=this.pinnedMarkResults;this.searchState={resultCount:0};this.search.onDidChangeResults(s=>{this.searchState=s;this.searchResults.next(s)});this.xterm.onData(s=>terminalTX.push({id,bytes:[...new TextEncoder().encode(s)]}))}
 getSelection(){return this.xterm.getSelection()}
 clearSelection(){this.xterm.clearSelection()}
 write(s){return new Promise(r=>this.xterm.write(s,r))}
 marks(){return (this.pinnedMarks?.marks??[]).map(m=>({id:m.marker.id,row:m.marker.line,x:m.x,width:m.width,color:m.color,disposed:m.decoration.isDisposed||m.marker.isDisposed}))}
 close(){this.setPinnedMarks(null);this.xterm.dispose();this.searchResults.complete();this.pinnedMarkResults.complete()}
 ${plain('class Proto{'+termMethods+'}').replace(/^class Proto\s*\{/, '').trim().replace(/\}\s*$/, '')}
}
const peer=Object.assign(new SerialAdapter(),{hotkeys:hk,hasFocus:true,subscribeUntilDestroyed(o,f){o.subscribe(f)},logBrowseMode:false,frontendIsReady:false,frontend:{getSelection:()=>''},forEachFocusedTerminalPane(f){f(this)},sendInput(s){peerTX.push(...new TextEncoder().encode(s))}});peer.init()
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
class Fast{};Input()(Fast.prototype,'fastHtmlBind');Directive({selector:'[fastHtmlBind]',standalone:true})(Fast)
${plain(panelClass)}
SearchPanelComponent.ctorParameters=()=>[{type:NotificationsService},{type:TranslateService},{type:ConfigService},{type:NgZone}]
Component({selector:'search-panel',standalone:true,imports:[CommonModule,FormsModule,Translate,Fast,NgbTooltipModule],template:${JSON.stringify(template)},styles:[${JSON.stringify(panelStyles)}]})(SearchPanelComponent)
class Fixture{constructor(){this.visible=false;this.active='A';this.zone=inject(NgZone);window.peerTX=peerTX;window.terminalTX=terminalTX;window.closeCalls=0;window.reopen=()=>this.zone.run(()=>this.visible=true)}
 ngAfterViewInit(){this.a=new MarkFrontend('A',document.querySelector('#a'));this.b=new MarkFrontend('B',document.querySelector('#b'));window.a=this.a;window.b=this.b;window.switchPane=id=>this.zone.run(()=>{this.active=id;this.frontend=id==='A'?this.a:this.b});window.queuedFocus=()=>this.frontend.focus();window.replaceA=()=>this.zone.run(()=>{this.a.close();document.querySelector('#a').replaceChildren();this.a=new MarkFrontend('A2',document.querySelector('#a'));window.a=this.a;this.frontend=this.a;this.active='A'});setTimeout(()=>this.zone.run(()=>{this.frontend=this.a;this.visible=true;window.ready=true}))}
 close(){window.closeCalls++;this.frontend.cancelSearch();this.visible=false}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,SearchPanelComponent],template:${JSON.stringify('<search-panel *ngIf="visible && frontend" [frontend]="frontend" (close)="close()"></search-panel><div id="a" [hidden]="active!==\'A\'" style="width:800px;height:220px"></div><div id="b" [hidden]="active!==\'B\'" style="width:800px;height:220px"></div>')}})(Fixture)
bootstrapApplication(Fixture,{providers:[{provide:NotificationsService,useValue:{notice(){}}},{provide:TranslateService,useValue:{instant:x=>x}},{provide:ConfigService,useValue:config}]}).catch(console.error)
window.WebglAddon=WebglAddon
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'mark-focus-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const html='<html><head><style>'+css+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']})
 const page=await browser.newPage(),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,{},{timeout:5000})
 const noTX=async()=>assert.deepEqual(await page.evaluate(()=>({peer:window.peerTX,term:window.terminalTX})),{peer:[],term:[]})
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 await page.evaluate(async()=>{await a.write('WARN first\r\nERROR 中文\r\n中文 WARN\r\n');await b.write('TAIL B\r\n')})
 const query=page.locator('.search-input'),mark=page.getByRole('button',{name:'Mark',exact:true})
 await mark.click();await query.fill('WARN|ERROR|中文');await page.waitForTimeout(400)
 await page.getByRole('button',{name:'Pin',exact:true}).click()
 await page.waitForFunction(()=>a.getPinnedMarkSnapshot()?.patterns[0].matches===2)
 assert.equal(await page.getByRole('group',{name:'Pinned mark patterns'}).count(),0)
 await page.getByRole('button',{name:'Marks',exact:true}).click()
 const drawer=page.getByRole('group',{name:'Pinned mark patterns'});await drawer.waitFor()
 const snapshot=()=>page.evaluate(()=>a.getPinnedMarkSnapshot())
 assert.deepEqual((await snapshot()).patterns.map(p=>[p.text,p.matches]),[['WARN',2],['ERROR',1],['中文',2]])
 for(const width of [1280,800,640]){await page.setViewportSize({width,height:720});const bounds=await drawer.evaluate(e=>({left:e.getBoundingClientRect().left,right:e.getBoundingClientRect().right,scroll:e.scrollWidth,client:e.clientWidth}));assert.ok(bounds.left>=0&&bounds.right<=width&&bounds.scroll<=bounds.client+1,JSON.stringify({width,bounds}));const toolbar=await page.locator('search-panel').evaluate(e=>{const r=e.getBoundingClientRect();return [...e.children].filter(x=>x.tagName==='BUTTON').every(x=>{const b=x.getBoundingClientRect();return b.left>=r.left-1&&b.right<=r.right+1})});assert.equal(toolbar,true)}
 await page.setViewportSize({width:1280,height:720})
 // Find one pinned row locally without recoloring/removing the others.
 const findCJK=drawer.getByRole('button',{name:'Find mark 中文',exact:true});const unchangedBefore=await snapshot()
 await findCJK.focus();await page.keyboard.down('Enter');await page.evaluate(()=>a.xterm.focus())
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');await noTX();assert.equal(await query.inputValue(),'WARN|ERROR|中文')
 await page.keyboard.press('Enter')
 const freshAfterFindHold=await page.evaluate(()=>window.terminalTX.slice());assert.deepEqual(freshAfterFindHold,[{id:'A',bytes:[13]}])
 await page.evaluate(()=>window.terminalTX.splice(0,1));await noTX()

 // Blur invalidates the pending activation but retains physical ownership.
 await findCJK.focus();await page.keyboard.down('Enter')
 await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.up('Enter')
 assert.equal(await query.inputValue(),'WARN|ERROR|中文');await noTX()
 await findCJK.focus();await page.keyboard.down('Enter');assert.equal(await query.inputValue(),'WARN|ERROR|中文')
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');await page.waitForFunction(()=>document.querySelector('.search-input')?.value==='中文')
 await page.waitForTimeout(350);assert.equal(await query.evaluate(e=>e===document.activeElement),true)
 assert.deepEqual((await snapshot()).patterns,unchangedBefore.patterns);assert.equal(await page.evaluate(()=>a.getSelection()),'中文');await noTX()
 const caseOption=mark.locator('xpath=preceding-sibling::button[1]')
 await caseOption.click();assert.match(await caseOption.getAttribute('class'),/btn-info/)
 await findCJK.click();assert.doesNotMatch(await caseOption.getAttribute('class'),/btn-info/)
 await mark.click();assert.match(await caseOption.getAttribute('class'),/btn-info/)
 await mark.click();await caseOption.click();assert.doesNotMatch(await caseOption.getAttribute('class'),/btn-info/)
 await query.fill('WARN|ERROR|中文');await page.waitForTimeout(350)
 const before=await page.evaluate(()=>({marks:a.marks(),selection:a.getSelection(),viewport:a.xterm.buffer.active.viewportY}))
 const off=drawer.getByRole('button',{name:'Disable mark WARN',exact:true});await off.focus();await page.keyboard.down('Enter');assert.equal(await off.getAttribute('aria-pressed'),'true');await page.keyboard.down('Enter');await page.keyboard.up('Enter')
 assert.equal(await drawer.getByRole('button',{name:'Find mark WARN',exact:true}).isDisabled(),true)
 const on=drawer.getByRole('button',{name:'Enable mark WARN',exact:true});await on.waitFor();assert.equal(await on.evaluate(e=>e===document.activeElement),true)
 assert.equal((await snapshot()).patterns[0].matches,0)
 const after=await page.evaluate(()=>({marks:a.marks(),selection:a.getSelection(),viewport:a.xterm.buffer.active.viewportY}));assert.deepEqual(after.marks.map(m=>m.id),before.marks.filter(m=>m.color!=='#a33131').map(m=>m.id));assert.equal(after.selection,before.selection);assert.equal(after.viewport,before.viewport)
 await on.press('Home');await on.press('End');await on.press('Control+c');await page.evaluate(()=>window.queuedFocus());await page.waitForTimeout(100);assert.equal(await on.evaluate(e=>e===document.activeElement),true)
 await on.press('Space');await drawer.getByRole('button',{name:'Disable mark WARN',exact:true}).waitFor();assert.equal((await snapshot()).patterns[0].matches,2)
 const text=drawer.getByRole('textbox',{name:'Mark text ERROR',exact:true});await text.focus();await text.press('Control+a');await text.press('Control+c');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'ERROR')
 await page.evaluate(()=>a.write('ERROR appended\r\n'));await page.waitForFunction(()=>a.getPinnedMarkSnapshot().patterns[1].matches===2);assert.equal(await text.evaluate(e=>e===document.activeElement),true);assert.deepEqual(await text.evaluate(e=>[e.selectionStart,e.selectionEnd]),[0,5]);await text.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.closest('.pinned-mark-list')!==null),true)
 const color=drawer.getByRole('combobox',{name:'Color for ERROR',exact:true});const keepIds=await page.evaluate(()=>a.marks().filter(m=>m.color!=='#255c9e').map(m=>m.id));await color.focus();await color.selectOption({label:'Teal'});assert.equal((await snapshot()).patterns[1].color,'#006f77');assert.deepEqual(await page.evaluate(()=>a.marks().filter(m=>m.color!=='#006f77').map(m=>m.id)),keepIds);await color.press('Home');await color.press('End');await color.press('Control+c');await page.evaluate(()=>window.queuedFocus());await page.waitForTimeout(100);assert.equal(await color.evaluate(e=>e===document.activeElement),true);await color.press('Escape');await drawer.waitFor({state:'detached'});assert.equal(await query.evaluate(e=>e===document.activeElement),true);await page.getByRole('button',{name:'Marks',exact:true}).click();await drawer.waitFor();await drawer.locator('.pinned-mark-caption').click();assert.equal(await query.evaluate(e=>e===document.activeElement),true);await noTX()
 await drawer.getByRole('button',{name:'Remove mark 中文',exact:true}).click();assert.equal(await query.evaluate(e=>e===document.activeElement),true);assert.deepEqual((await snapshot()).patterns.map(p=>p.text),['WARN','ERROR'])
 await query.fill('TAIL|WARN');await page.waitForTimeout(400);const beforeAdd=await page.evaluate(()=>({selection:a.getSelection(),viewport:a.xterm.buffer.active.viewportY}));await drawer.getByRole('button',{name:'Add from query',exact:true}).click();assert.deepEqual((await snapshot()).patterns.map(p=>p.text),['WARN','ERROR','TAIL']);assert.deepEqual(await page.evaluate(()=>({selection:a.getSelection(),viewport:a.xterm.buffer.active.viewportY})),beforeAdd)
 await drawer.getByRole('textbox',{name:'Mark text TAIL',exact:true}).focus();await page.keyboard.down('Escape');assert.equal(await drawer.isVisible(),true);await page.keyboard.up('Escape');await drawer.waitFor({state:'detached'});assert.equal(await query.evaluate(e=>e===document.activeElement),true)
 await page.getByRole('button',{name:'Marks',exact:true}).click();await drawer.waitFor();await caseOption.click();assert.match(await caseOption.getAttribute('class'),/btn-info/);await drawer.getByRole('button',{name:'Find mark ERROR',exact:true}).click();assert.doesNotMatch(await caseOption.getAttribute('class'),/btn-info/);await drawer.getByRole('button',{name:'Disable mark WARN',exact:true}).focus();await page.keyboard.down('Enter');await page.evaluate(()=>window.switchPane('B'));await drawer.waitFor({state:'detached'});assert.equal(await query.evaluate(e=>e===document.activeElement),true);await page.evaluate(()=>window.queuedFocus());await page.waitForTimeout(100);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await noTX();assert.equal(await page.evaluate(()=>b.getPinnedMarkSnapshot()),null);assert.deepEqual((await snapshot()).patterns.map(p=>p.text),['WARN','ERROR','TAIL']);assert.match(await caseOption.getAttribute('class'),/btn-info/);await caseOption.click();assert.doesNotMatch(await caseOption.getAttribute('class'),/btn-info/)
 await mark.click();await query.fill('TAIL');await page.waitForTimeout(400);await page.getByRole('button',{name:'Pin',exact:true}).click();await page.waitForFunction(()=>b.getPinnedMarkSnapshot()?.patterns[0].matches===1);assert.deepEqual((await snapshot()).patterns.map(p=>p.text),['WARN','ERROR','TAIL'])
 await page.evaluate(()=>window.switchPane('A'));await page.getByRole('button',{name:'Marks',exact:true}).click();await drawer.waitFor();const layout=await page.evaluate(()=>{a.xterm.resize(11,8);return a.getPinnedMarkSnapshot().patterns.map(p=>p.matches)});assert.deepEqual(layout,[0,0,0]);await page.waitForFunction(()=>a.getPinnedMarkSnapshot().patterns[0].matches===2)
 for(const term of ['WARN','ERROR','TAIL'])await drawer.getByRole('button',{name:'Disable mark '+term,exact:true}).click();assert.equal(await page.evaluate(()=>a.marks().length),0);assert.equal((await snapshot()).scannedRows,0)
 await page.evaluate(()=>a.write('WARN while disabled\r\n'));await page.waitForTimeout(400);assert.deepEqual((await snapshot()).patterns.map(p=>p.matches),[0,0,0])
 for(const term of ['WARN','ERROR','TAIL'])await drawer.getByRole('button',{name:'Enable mark '+term,exact:true}).click();assert.equal((await snapshot()).patterns[0].matches,3)
 const gpu=await page.evaluate(async()=>{let gl;try{gl=new WebglAddon();a.xterm.loadAddon(gl)}catch(e){return {available:false,error:String(e)}}await new Promise(r=>setTimeout(r,300));const before=a.marks().map(m=>m.id);gl.dispose();gl=new WebglAddon();a.xterm.loadAddon(gl);await new Promise(r=>setTimeout(r,300));const after=a.marks().map(m=>m.id);gl.dispose();return {available:true,before,after}});if(gpu.available)assert.deepEqual(gpu.after,gpu.before)
 // Exact pipe/backslash/CJK is one literal, never three alternatives.
 const literal='a|b'+String.fromCharCode(92)+'中文';await page.evaluate(v=>a.write(v+'\r\n'),literal)
 await mark.click();await query.fill(literal.replace(/[\\|]/g,'\\$&'));await page.waitForTimeout(350)
 await drawer.getByRole('button',{name:'Add from query',exact:true}).click()
 const literalRow=drawer.getByRole('button',{name:'Find mark '+literal,exact:true})
 await literalRow.click();await page.waitForTimeout(350)
 assert.equal(await page.evaluate(()=>a.getSelection()),literal)
 assert.equal((await snapshot()).patterns.at(-1).text,literal);await noTX()
 await drawer.getByRole('button',{name:'Remove mark '+literal,exact:true}).click()
 await drawer.getByRole('button',{name:'Clear all',exact:true}).focus();await page.keyboard.down('Enter');assert.equal(await drawer.isVisible(),true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await drawer.waitFor({state:'detached'});assert.equal(await page.evaluate(()=>a.getPinnedMarkSnapshot()),null);assert.equal(await query.evaluate(e=>e===document.activeElement),true)
 // Replacement frontend is a new pane owner; old pin is disposed, no inheritance.
 await page.evaluate(()=>window.switchPane('B'));await page.evaluate(()=>window.switchPane('A'));await mark.click();await query.fill('WARN');await page.waitForTimeout(400);await page.getByRole('button',{name:'Pin',exact:true}).click();await page.waitForFunction(()=>a.getPinnedMarkSnapshot()?.patterns[0].matches===3);await page.evaluate(()=>window.replaceA());assert.equal(await page.evaluate(()=>a.getPinnedMarkSnapshot()),null);assert.equal(await page.evaluate(()=>b.getPinnedMarkSnapshot().patterns[0].text),'TAIL')
 // A held Find action also retains custody after actual Close destroys its view.
 await page.evaluate(()=>window.switchPane('B'));await page.getByRole('button',{name:'Marks',exact:true}).click();await drawer.waitFor()
 await drawer.getByRole('button',{name:'Find mark TAIL',exact:true}).focus();await page.keyboard.down('Space')
 await page.locator('search-panel > button').last().click();await drawer.waitFor({state:'detached'})
 await page.evaluate(()=>b.xterm.focus());await page.keyboard.down('Space');await page.keyboard.up('Space');await noTX()
 await page.evaluate(()=>window.reopen());await query.waitFor();await page.evaluate(()=>window.switchPane('A'))
 // Actual 10k-row buffer, >1000 tracked matches, and independent literal,
 // regex and escaped multi-literal modes. Use existing production controls.
 await page.evaluate(async()=>{a.xterm.options.scrollback=10000;await a.write(Array.from({length:10000},(_,i)=>i<1100?'WD_DENSE '+i:'plain row '+i).join('\r\n')+'\r\n'+'WD_DENSE end [invalid\r\n')})
 const counter=page.locator('.result-counter')
 const regex=page.getByRole('button',{name:'Regular expression',exact:true})
 await query.fill('WD_DENSE')
 await page.waitForFunction(()=>a.searchState.resultCount===1000)
 assert.match(await counter.textContent(),/\/ 1000\+/)
 assert.match(await counter.getAttribute('title'),/tracked and highlighted/)
 // Previous/next can choose a match outside the capped highlight tracker;
 // never manufacture index 1 when the addon reports resultIndex=-1.
 await page.evaluate(()=>a.xterm.select(0,a.xterm.buffer.active.length-1,0))
 await query.press('ArrowUp')
 await page.waitForFunction(()=>a.searchState.resultIndex===-1)
 assert.equal((await counter.textContent()).trim(),'– / 1000+')
 assert.equal(await page.evaluate(()=>a.getSelection()),'WD_DENSE')
 await regex.click();await query.fill('WD_DENSE.*')
 await page.waitForFunction(()=>a.searchState.resultCount===1000)
 assert.match(await counter.textContent(),/1000\+/);assert.equal(await regex.getAttribute('aria-pressed'),'true')
 await query.fill('[invalid')
 await page.waitForFunction(()=>document.querySelector('.result-counter')?.textContent.includes('Invalid regex'))
 assert.equal(await query.getAttribute('aria-invalid'),'true');assert.equal(await page.evaluate(()=>a.getSelection()),'')
 await query.press('ArrowUp');await query.press('ArrowDown');await page.waitForTimeout(350)
 assert.equal((await counter.textContent()).trim(),'Invalid regex');await noTX()
 // The same characters are a valid literal in Mark, while the original
 // ordinary regex query and saved preference remain unchanged.
 await mark.click();await page.waitForFunction(()=>a.searchState.resultCount===1)
 assert.equal(await regex.isDisabled(),true);assert.equal(await regex.getAttribute('aria-pressed'),'false')
 assert.equal(await query.getAttribute('aria-invalid'),'false');assert.equal(await page.evaluate(()=>a.getSelection()),'[invalid')
 await mark.click()
 assert.equal(await regex.getAttribute('aria-pressed'),'true');assert.equal(await query.inputValue(),'[invalid')
 assert.equal((await counter.textContent()).trim(),'Invalid regex')
 await regex.click();await page.waitForFunction(()=>a.getSelection()==='[invalid' && document.querySelector('.result-counter')?.textContent.includes('/ 1'))
 assert.equal(await page.evaluate(()=>a.getSelection()),'[invalid')
 // A bounded colored scan advertises painted, partial counts, not an
 // exact total: keep the two-pane workflow and resize safety intact.
 await mark.click();await query.fill('WD_DENSE|plain row');await page.waitForFunction(()=>a.searchState.resultCount===1000)
 assert.match(await counter.textContent(),/1000\+/)
 await page.getByRole('button',{name:'Pin',exact:true}).click()
 await page.waitForFunction(()=>a.getPinnedMarkSnapshot()?.limited===true)
 await page.getByRole('button',{name:'Marks',exact:true}).click();await drawer.waitFor()
 assert.match(await drawer.locator('.pinned-mark-caption').textContent(),/painted matches.*partial counts/)
 assert.match(await drawer.locator('.pinned-mark-count').first().getAttribute('title'),/not the total scrollback count/)
 await page.evaluate(()=>a.xterm.resize(30,8));await page.waitForFunction(()=>a.getPinnedMarkSnapshot()?.limited===true)
 assert.equal(await page.evaluate(()=>a.marks().every(m=>!m.disposed&&m.x+m.width<=a.xterm.cols)),true)
 await page.evaluate(()=>window.switchPane('B'));assert.equal(await query.inputValue(),'')
 assert.equal(await counter.count(),0);assert.equal(await page.evaluate(()=>b.getPinnedMarkSnapshot().patterns[0].text),'TAIL')
 await page.evaluate(()=>window.switchPane('A'));await noTX()
 const searchCapEvidence={dense10k:true,literalRegexMarkCap:true,outsideCapUnknownIndex:true,invalidRegexClears:true,markLiteralPreservesRegex:true,pinnedPartialCounts:true,resizePaneIsolation:true}
 await noTX();await page.evaluate(()=>a.xterm.focus());await page.keyboard.press('q');const positive=await page.evaluate(()=>terminalTX.slice());assert.deepEqual(positive,[{id:'A2',bytes:[113]}]);assert.deepEqual(errors,[]);console.log(JSON.stringify({angular:'PASS',gpu,perPattern:'PASS',findPinnedLiteral:'PASS',findHeldCrossingNoTX:true,findHeldCloseNoTX:true,findWindowBlurNoAction:true,findOptionsRestore:true,searchCapEvidence,freshAfterFindHold,paneIsolation:'PASS',zeroTX:'PASS',visualWidths:[1280,800,640],positive,errors}))
}finally{await browser?.close();await new Promise(r=>server.close(r))}
