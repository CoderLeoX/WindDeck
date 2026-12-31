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
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Directive,Pipe,Input,Output,EventEmitter,NgZone,inject,HostListener,Inject,ViewChild,ElementRef} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms'
import {bootstrapApplication} from '@angular/platform-browser'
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
${plain('class SerialAdapter{'+nav+' init(){'+hook+';'+baseHook+'}} class XtermFocus{'+focus+'}')}
const peer=Object.assign(new SerialAdapter(),{hotkeys:hk,hasFocus:true,subscribeUntilDestroyed(o,f){o.subscribe(f)},logBrowseMode:false,frontendIsReady:false,frontend:{getSelection:()=>''},forEachFocusedTerminalPane(f){f(this)},sendInput(s){tx.push(...new TextEncoder().encode(s))}})
peer.init()
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
class Fast{};Input()(Fast.prototype,'fastHtmlBind');Directive({selector:'[fastHtmlBind]',standalone:true})(Fast)
${plain(panelClass)}
SearchPanelComponent.ctorParameters=()=>[{type:NotificationsService},{type:TranslateService},{type:ConfigService},{type:NgZone}]
Component({selector:'search-panel',standalone:true,imports:[CommonModule,FormsModule,Translate,Fast,NgbTooltipModule],template:${JSON.stringify(template)}})(SearchPanelComponent)
class Fixture{constructor(){this.frontend=frontend;this.visible=true;window.tx=tx;window.navigation=navigation;window.closeCalls=0
 const zone=inject(NgZone);window.reopen=()=>zone.run(()=>this.visible=true)
 const focus=new XtermFocus();focus.xterm={get textarea(){return document.querySelector('.xterm-helper-textarea')},focus(){this.textarea.focus()}}
 window.queuedFocus=()=>focus.focus()
 }
 close(){window.closeCalls++;this.visible=false;setTimeout(()=>document.querySelector('.xterm-helper-textarea').focus())}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,SearchPanelComponent],template:'<search-panel *ngIf="visible" [frontend]="frontend" (close)="close()"></search-panel><textarea class="xterm-helper-textarea" aria-label="Terminal"></textarea>'})(Fixture)
bootstrapApplication(Fixture,{providers:[{provide:NotificationsService,useValue:{notice(){}}},{provide:TranslateService,useValue:{instant:x=>x}},{provide:ConfigService,useValue:config}]}).then(()=>window.ready=true).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'mark-focus-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const html='<html><body><fixture></fixture><script src="/fixture.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage(),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error')console.error(m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,{},{timeout:5000})
 const readTX=()=>page.evaluate(()=>[...window.tx])
 const local=async button=>{await button.focus();assert.equal(await button.evaluate(x=>x===document.activeElement),true);await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90});await page.keyboard.press('Control+c',{delay:90});await page.evaluate(()=>window.queuedFocus());await page.waitForTimeout(100);assert.equal(await button.evaluate(x=>x===document.activeElement),true);const got=await readTX();await page.evaluate(()=>window.tx.splice(0));return got}
 const normal=page.locator('.search-input')
 // Local input remains a real native text box, including copy and paste;
 // scope intentionally does not seize its editing or ordinary Tab traversal.
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 await normal.fill('local-copy');await page.waitForTimeout(400)
 await normal.press('Control+a')
 assert.deepEqual(await normal.evaluate(x=>[x.selectionStart,x.selectionEnd]),[0,10])
 await normal.press('Control+c')
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'local-copy')
 await page.evaluate(()=>navigator.clipboard.writeText('local-paste'))
 await normal.press('Control+v');assert.equal(await normal.inputValue(),'local-paste')
 await page.waitForTimeout(400)
 const normalBefore=await page.evaluate(()=>({...window.navigation}))
 await normal.press('ArrowDown');await normal.press('ArrowUp')
 const normalAfter=await page.evaluate(()=>({...window.navigation}))
 assert.equal(normalAfter.next,normalBefore.next+1);assert.equal(normalAfter.previous,normalBefore.previous+1)
 await normal.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.closest('search-panel')!==null&&document.activeElement.tagName==='BUTTON'),true)
 await page.keyboard.press('Shift+Tab');assert.equal(await normal.evaluate(x=>x===document.activeElement),true)
 assert.deepEqual(await readTX(),[])
 await page.keyboard.down('Escape');assert.equal(await normal.isVisible(),true)
 await page.keyboard.up('Escape');await normal.waitFor({state:'detached'})
 await page.waitForFunction(()=>document.activeElement.matches('.xterm-helper-textarea'));assert.equal(await page.evaluate(()=>window.closeCalls),1)
 assert.deepEqual(await readTX(),[])
 await page.evaluate(()=>window.reopen());await normal.waitFor()
 const mark=page.getByRole('button',{name:'Mark',exact:true});const markTX=await local(mark)
 // Trusted actual ArrowDown/ArrowUp must match Angular's normalized event
 // names. Previous fixtures manually wired these handlers and missed the bug.
 await mark.focus();await page.keyboard.down('Enter');assert.equal(await mark.getAttribute('aria-pressed'),'false')
 await page.keyboard.down('Enter');assert.equal(await mark.getAttribute('aria-pressed'),'false')
 await page.keyboard.up('Enter');assert.equal(await mark.getAttribute('aria-pressed'),'true')
 const input=page.locator('.search-input');assert.equal(await input.evaluate(x=>x===document.activeElement),true)
 await input.fill('ERROR|WARN');await page.waitForTimeout(400)
 const before=await page.evaluate(()=>({...window.navigation}))
 await input.press('ArrowDown');await input.press('ArrowUp')
 const after=await page.evaluate(()=>({...window.navigation}))
 assert.equal(after.next,before.next+1);assert.equal(after.previous,before.previous+1)
 const results={markTX,before,after,normalBefore,normalAfter}
 const pin=page.getByRole('button',{name:'Pin',exact:true});await pin.waitFor();results.pinTX=await local(pin)
 await pin.focus();await page.keyboard.down('Space');assert.equal(await pin.getAttribute('aria-pressed'),'false');await page.keyboard.up('Space')
 const unpin=page.getByRole('button',{name:'Unpin',exact:true});await unpin.waitFor();results.unpinTX=await local(unpin)
 await unpin.click();assert.equal(await pin.getAttribute('aria-pressed'),'false')
 const close=page.locator('search-panel button').last()
 results.closeTX=await local(close)
 await close.focus();await page.keyboard.down('Enter');assert.equal(await input.isVisible(),true)
 await page.keyboard.down('Enter');assert.equal(await input.isVisible(),true)
 await page.keyboard.up('Enter');await input.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement.matches('.xterm-helper-textarea'));assert.equal(await page.evaluate(()=>window.closeCalls),2)
 await page.getByRole('textbox',{name:'Terminal'}).focus();await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90});await page.keyboard.press('Control+c',{delay:90});const positive=await readTX()
 assert.deepEqual(positive,[27,91,72,27,91,70,3]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({...results,positive,errors}))
 for(const [name,bytes] of Object.entries(results)){if(name.endsWith('TX'))assert.deepEqual(bytes,[])}
}finally{await browser?.close();await new Promise(r=>server.close(r))}
