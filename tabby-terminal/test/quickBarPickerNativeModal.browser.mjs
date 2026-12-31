// Actual xterm + HotkeysService, CommandService routing, Angular SelectorModal
// template/class, toolbar confirmation and settings persistence method.
// Browser-native confirmation and synthetic byte sinks only (no COM/SSH).
import assert from 'node:assert/strict'
import { readFileSync,mkdtempSync,writeFileSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve,join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const syntax=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(p,n)=>{const a=syntax(p);return [a,a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)]}
const transpile=src=>ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
function body(p,n){
 const [a,c]=cls(p,n);assert.ok(c)
 // Strip declaration decorator, retain actual class body.
 return transpile(c.getText(a).slice(c.getText(a).indexOf('export class')).replace(/^export /,''))
}
function methods(p,n,names){
 const [a,c]=cls(p,n);assert.ok(c)
 return names.map(name=>{const m=c.members.find(x=>x.name?.getText(a)===name);assert.ok(m);return m.getText(a)}).join('\n')
}
const selectorService=body('tabby-core/src/services/selector.service.ts','SelectorService')
const service=body('tabby-core/src/services/hotkeys.service.ts','HotkeysService')
const util=read('tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')
const routing=transpile('class ActualRouting {hotkeyProviders=new Map();unclaimedHotkeys=new Map();constructor(app,config,providers){this.app=app;this.config=config;this.commandProviders=providers;}'+methods('tabby-core/src/services/commands.service.ts','CommandService',['runHotkey','getActiveContexts'])+'}')
const provider=body('tabby-terminal/src/commands.ts','TerminalCommandProvider')
const toolbar=body('tabby-terminal/src/components/terminalToolbar.component.ts','TerminalToolbarComponent')
const settings=transpile('class ActualSettings {constructor(config){this.config=config;this.allDuplicateHotkeys=this.getAllDuplicateHotkeys();}'+methods('tabby-settings/src/components/hotkeySettingsTab.component.ts','HotkeySettingsTabComponent',['setHotkeys','getHotkeys','getAllDuplicateHotkeys','detectDuplicates','toHotkeyIdentifier'])+'}')
const [sa,sc]=cls('tabby-core/src/components/selectorModal.component.ts','SelectorModalComponent')
// Reapply Angular metadata to the fixture host instead of pulling in unrelated
// NgbModal runtime. All production selector fields, methods and Pug remain.
const selectorBody=transpile(sc.getText(sa).slice(sc.getText(sa).indexOf('export class')).replace(/^export /,'').replace(/@Input\(\)\s*/g,'').replace(/@ViewChildren\('item'\)\s*/g,'').replace(/@HostListener\([^\n]+?\)\s*/g,''))
const template=pug.render(read('tabby-core/src/components/selectorModal.component.pug'),{doctype:'html'})
const x=syntax('tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const frontendFocus=transpile('class ActualFrontend {'+methods('tabby-terminal/src/frontends/xtermFrontend.ts','XTermFrontend',['focus'])+'}')
const keyboardSetup=transpile('function attach(frontend){(function(){const keyboardEventHandler='+keyboard+';this.xterm.attachCustomKeyEventHandler('+action+')}).call(frontend)}')
const temp=mkdtempSync(join(tmpdir(),'winddeck-quickbar-hotkey-')),entry=join(temp,'entry.mjs'),out=join(temp,'out.js')
writeFileSync(entry,`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler';
import {Component,Directive,ElementRef,Input,ViewChildren,CUSTOM_ELEMENTS_SCHEMA,HostListener,Inject,Optional,NgZone,ChangeDetectorRef,inject} from '@angular/core';
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
import {NgbModal,NgbActiveModal,NgbModule} from '@ng-bootstrap/ng-bootstrap';import {Subject,filter} from 'rxjs';import {Terminal} from '@xterm/xterm';import {firstBy} from 'thenby';import FuzzySearch from 'fuzzy-search';
import {parseEditableQuickCommandGroups,captureQuickCommandTarget,matchingQuickCommand,normalizeQuickCommands,quickCommandPayload,quickCommandPreview,quickCommandTargetLabel} from ${JSON.stringify(resolve(root,'tabby-terminal/src/quickCommands.ts'))};
const process={platform:'win32'}, WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'],UNCLAIMED_HOTKEY_RECHECK_INTERVAL=0;
class EventEmitter extends Subject {emit(v){this.next(v)}};const deprecate=f=>f;
const HotkeyProvider=class{},CommandProvider=class{},TerminalContextMenuItemProvider=class{},CommandLocation={TabHeaderMenu:1,TabBodyMenu:2};
const Platform={Web:'web',Windows:'windows',Linux:'linux',macOS:'macOS'};
class Buffer extends Uint8Array{static from(s,encoding){return new Buffer(typeof s==='string'?encoding==='binary'?Array.from(s,c=>c.charCodeAt(0)&255):new TextEncoder().encode(s):s)}}
${transpile(util)}
${service}
${routing}
${provider}
${toolbar}
${settings}
${selectorBody}
${selectorService}
${keyboardSetup}
${frontendFocus}
class Event{listeners=new Set();subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}emit(){this.listeners.forEach(fn=>fn())}}
class BaseTerminalTabComponent{
 constructor(type,name){this.profile={type,name,options:{}};this.displayTitle=name;this.session={open:true,supportsWorkingDirectory:()=>false};this.canSendQuickCommand=true;this.quickCommandEndpoint=type==='ssh'?'SSH configured destination at shell creation: a.invalid:22':'Serial open port: COMTEST';this.sent=[];this.blurred$=new Event();this.sessionChanged$=new Event();this.destroyed$=new Event()}
 sendInput(s){this.sent.push(...new TextEncoder().encode(s))}
}
class ConnectableTerminalTabComponent extends BaseTerminalTabComponent{}
class SplitTabComponent{}
let selectorAdapter;
class Picker extends SelectorModalComponent{
 constructor(){super(inject(NgbActiveModal))}
}
Input()(Picker.prototype,'options');Input()(Picker.prototype,'name');ViewChildren('item')(Picker.prototype,'itemChildren');
class AutoFocus{constructor(){this.el=inject(ElementRef)}ngAfterViewInit(){this.el.nativeElement.blur();setTimeout(()=>this.el.nativeElement.focus())}};Directive({selector:'[autofocus]',standalone:true})(AutoFocus);
Component({selector:'selector-modal',standalone:true,imports:[CommonModule,FormsModule,AutoFocus],schemas:[CUSTOM_ELEMENTS_SCHEMA],host:{'(keydown)':'onKeyDown($event)','(keyup)':'onKeyUp($event)','(focusout)':'onFocusOut()','(document:keyup)':'onOutsideKeyUp($event)','(window:blur)':'onWindowBlur()'},template:${JSON.stringify(template)}})(Picker)
class Fixture{
 constructor(){
  this.config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:JSON.parse(localStorage.getItem('quickbar-picker-hotkeys')||'{}'),commandBlacklist:[],terminal:{quickCommands:[{title:'Storage',commands:[{title:'Portable control',text:'\\\\x03',appendCR:false,escaped:true}]},{title:'Inspect',commands:[{title:'Other',text:'echo OTHER',appendCR:true}]}]}},save:()=>localStorage.setItem('quickbar-picker-hotkeys',JSON.stringify(this.config.store.hotkeys))};
  this.settings=new ActualSettings(this.config);this.detect=inject(ChangeDetectorRef);this.ngZone=inject(NgZone);
  this.a=new BaseTerminalTabComponent('ssh','A');this.b=new BaseTerminalTabComponent('serial','B');
  this.app={activeTab:this.a,tabs:[this.a,this.b],activeTabChange$:new Event()};
  this.options=null;this.name='';this.opens=0;this.confirmations=[];this.notices=[];this.events=[];this.trusted=[];
  const ngb=inject(NgbModal);let actualSelector;const getSelector=()=>actualSelector??(actualSelector=new SelectorService({open:(_component,options)=>ngb.open(Picker,options)},{get:token=>{if(token!==HotkeysService)throw Error('unexpected deferred dependency');return this.hotkeys}}));selectorAdapter={get active(){return !!actualSelector?.active},show:(name,options,keyboardScope)=>this.ngZone.run(()=>{this.opens++;return getSelector().show(name,options,keyboardScope)})};this.generic=()=>getSelector().show('Generic selector',[{name:'Plain',result:'plain'}]).catch(()=>null);
  const translate={instant:x=>x},notify={notice:x=>this.notices.push(x),error:x=>this.notices.push(x)};
  this.platform={showMessageBox:async opts=>{this.confirmations.push(opts);const accepted=window.confirm(opts.message+'\\n'+opts.detail);if(this.invalidate){this.a.session={open:true,supportsWorkingDirectory:()=>false};this.a.sessionChanged$.emit();this.invalidate=false}if(this.blacklistOnConfirm){this.config.store.commandBlacklist=['terminal:quickbar'];this.blacklistOnConfirm=false}return {response:accepted?1:0}}};
  this.toolA=new TerminalToolbarComponent(this.app,this.config,selectorAdapter,this.platform,translate,notify);this.toolA.tab=this.a;this.toolA.ngOnInit();
  this.toolB=new TerminalToolbarComponent(this.app,this.config,selectorAdapter,this.platform,translate,notify);this.toolB.tab=this.b;this.toolB.ngOnInit();
  this.provider=new TerminalCommandProvider(this.config,null,notify,translate,null,{platform:Platform.Windows},null);
  this.routing=new ActualRouting(this.app,this.config,[this.provider]);
  this.hotkeys=new HotkeysService(this.ngZone,this.config,[{provide:()=>[]}],{platform:Platform.Windows});
  this.hotkeys.hotkey$.subscribe(id=>{this.events.push(id);this.routing.runHotkey(id).catch(e=>console.error(e))});
  document.addEventListener('keydown',e=>{this.trusted.push(e.isTrusted)},true);window.fixture=this;
 }
 ngAfterViewInit(){
  for(const [name,tab] of [['a',this.a],['b',this.b]]){
   const term=new Terminal({cols:80,rows:8});term.open(document.querySelector('#term-'+name));term.onData(s=>tab.sendInput(s));
   const frontend=Object.assign(new ActualFrontend(),{xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:this.hotkeys,input:{next:b=>tab.sent.push(...b)},profileType:tab.profile.type,isAlternateScreenActive:()=>false,logBrowseMode:false});attach(frontend);tab.term=term;tab.frontend=frontend;
  }
  this.a.term.focus();window.ready=true;
 }
 select(tab){if(this.app.activeTab!==tab){this.app.activeTab.blurred$.emit();this.app.activeTab=tab;this.app.activeTabChange$.emit()}tab.term.focus()}
 bind(){this.settings.setHotkeys('quickbar-picker',[{strokes:'F6'}])}
 snapshot(){return {a:[...this.a.sent],b:[...this.b.sent],opens:this.opens,events:[...this.events],confirmations:[...this.confirmations],binding:this.config.store.hotkeys['quickbar-picker']??[],trusted:[...this.trusted],notices:[...this.notices]}}
}
Component({selector:'fixture-app',standalone:true,imports:[CommonModule,FormsModule,Picker,NgbModule],schemas:[CUSTOM_ELEMENTS_SCHEMA],template:'<button id="bind" (click)="bind()">Bind F6</button><button id="generic" (click)="generic()">Generic selector</button><button id="choose-a" (click)="select(a)">Focus A</button><button id="choose-b" (click)="select(b)">Focus B</button><input id="editor"><button id="local-button">Local button</button><div id="term-a" style="width:800px;height:170px"></div><div id="term-b" style="width:800px;height:170px"></div>'})(Fixture);
bootstrapApplication(Fixture).catch(console.error);
`)
let browser,server
try{
 await build({entryPoints:[entry],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
 server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end('<!DOCTYPE html><meta charset="utf-8"><style>'+readFileSync(resolve(root,'node_modules/bootstrap/dist/css/bootstrap.min.css'),'utf8')+'</style><fixture-app></fixture-app><script src="/app.js"></script>')}})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1100,height:700}});await page.context().grantPermissions(['clipboard-read','clipboard-write']);const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready)
 const snap=()=>page.evaluate(()=>window.fixture.snapshot())
 const focus=async selector=>{await page.locator(selector).click();await page.waitForFunction(()=>document.activeElement?.matches('.xterm-helper-textarea'))}
 const picker=page.locator('ngb-modal-window selector-modal input')
 const waitPicker=()=>page.waitForFunction(()=>document.activeElement?.closest('selector-modal')!==null&&!!document.querySelector('ngb-modal-window selector-modal input'))
 const closePicker=()=>page.waitForFunction(()=>!document.querySelector('ngb-modal-window selector-modal'))
 const open=async ()=>{await page.keyboard.press('F6');await waitPicker()}
 const choose=async()=>{await picker.fill('Portable');await page.waitForFunction(()=>document.querySelector('selector-modal .title')?.textContent.trim()==='Portable control')}
 const settle=()=>page.waitForTimeout(80)
 // Old unbound F6 emits the exact xterm sequence and does not open anything.
 await page.keyboard.press('F6');await settle();assert.deepEqual((await snap()).a,[27,91,49,55,126]);assert.equal((await snap()).opens,0)
 await page.locator('#bind').click();assert.deepEqual((await snap()).binding,['F6']);await page.locator('#bind').click();assert.deepEqual((await snap()).binding,['F6']);assert.equal(await page.evaluate(()=>{const h=window.fixture.settings;h.setHotkeys('other-test',[{strokes:'F6'}]);const duplicate=h.getHotkeys('quickbar-picker')[0].isDuplicate;h.setHotkeys('other-test',[]);return duplicate&&!h.getHotkeys('quickbar-picker')[0].isDuplicate}),true);await focus('#choose-a')
 const baseline=(await snap()).a
 await page.keyboard.down('F6');await settle();await page.keyboard.down('F6');await page.keyboard.up('F6');await waitPicker();await settle()
 assert.deepEqual((await snap()).a,baseline);assert.equal((await snap()).opens,1)
 assert.match(await page.locator('selector-modal .active .title').innerText(),/Other/)
 await page.keyboard.press('ArrowDown');assert.match(await page.locator('selector-modal .active .title').innerText(),/Portable control/)
 await page.keyboard.press('ArrowUp');assert.match(await page.locator('selector-modal .active .title').innerText(),/Other/)
 await page.keyboard.press('F6');await settle();assert.equal((await snap()).opens,1);assert.deepEqual((await snap()).a,baseline)
 await picker.fill('Storage');await page.waitForFunction(()=>document.querySelectorAll('selector-modal .title').length===1);assert.match(await page.locator('selector-modal .title').innerText(),/Portable control/)
 // Actual NgbModal must remain mounted/focused throughout held Escape.
 const beforeEscape=(await snap()).opens
 await page.keyboard.down('Escape');await page.waitForTimeout(400)
 assert.equal(await picker.count(),1);assert.equal(await picker.evaluate(e=>e===document.activeElement),true)
 await page.keyboard.down('Escape');await page.waitForTimeout(150)
 assert.equal(await picker.count(),1);assert.deepEqual((await snap()).a,baseline)
 await page.keyboard.up('Escape');await closePicker()
 await page.waitForFunction(()=>document.activeElement?.matches('.xterm-helper-textarea'))
 await settle();assert.equal((await snap()).opens,beforeEscape);assert.deepEqual((await snap()).a,baseline);assert.deepEqual((await snap()).b,[])
 // A fresh deliberate terminal Escape must still transmit exactly one 0x1B.
 await page.keyboard.press('Escape');await settle();const liveA=[...baseline,27];assert.deepEqual((await snap()).a,liveA)
 // Held/repeated Enter selects only on release; browser-native default-Cancel path.
 await open();await choose();const beforeConfirm=(await snap()).confirmations.length
 await page.keyboard.down('Enter');await page.waitForTimeout(400);await page.keyboard.down('Enter');await settle()
 assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,beforeConfirm);assert.deepEqual((await snap()).a,liveA)
 page.once('dialog',d=>d.dismiss());await page.keyboard.up('Enter');await closePicker();await settle()
 assert.equal((await snap()).confirmations.length,beforeConfirm+1);assert.equal((await snap()).confirmations.at(-1).defaultId,0);assert.equal((await snap()).confirmations.at(-1).cancelId,0)
 assert.deepEqual((await snap()).a,liveA);assert.deepEqual((await snap()).b,[])
 // Real form-local clipboard controls with no terminal side effects.
 await focus('#choose-a');await open();await picker.fill('Storage');await page.waitForFunction(()=>document.querySelectorAll('selector-modal .title').length===1)
 await page.keyboard.press('Control+a');await page.keyboard.press('Control+c')
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Storage')
 await page.keyboard.press('Control+a');await page.keyboard.press('Control+v');assert.equal(await picker.inputValue(),'Storage');assert.deepEqual((await snap()).a,liveA)
 // Clicking a result while Escape is held cannot dismiss/select or expose repeats.
 await page.keyboard.down('Escape');await page.locator('selector-modal .list-group-item').click();await page.keyboard.down('Escape');await settle();assert.equal(await picker.count(),1)
 await page.keyboard.up('Escape');await settle();assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,beforeConfirm+1)
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await closePicker();assert.deepEqual((await snap()).a,liveA)
 // A window blur while Escape is held invalidates selection and retains
 // the hold guard. A real release merely cleans up; a fresh stroke cancels.
 await focus('#choose-a');await open();await page.keyboard.down('Escape')
 await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await settle();assert.equal(await picker.count(),1)
 await page.keyboard.up('Escape');await settle();assert.equal(await picker.count(),1)
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await closePicker();assert.deepEqual((await snap()).a,liveA)
 // A different fresh closing stroke after blur cannot retire a previously
 // held key. Both Escape+Enter and Escape+Cancel Space releases stay local.
 for(const otherKey of ['Enter','Space']){
  await focus('#choose-a');await open();await choose();const confirms=(await snap()).confirmations.length
  await page.keyboard.down('Escape');await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
  if(otherKey==='Space'){
   const button=page.getByRole('button',{name:'Cancel',exact:true});await page.waitForTimeout(300);await button.focus();await settle();assert.equal(await button.evaluate(e=>e===document.activeElement),true)
  }
  await page.keyboard.down(otherKey);await page.keyboard.up(otherKey);await settle()
  assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,confirms);assert.deepEqual((await snap()).a,liveA)
  await page.keyboard.down('Escape');await settle();assert.equal(await picker.count(),1);await page.keyboard.up('Escape');await settle()
  assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,confirms);assert.deepEqual((await snap()).a,liveA)
  await page.getByRole('button',{name:'Cancel',exact:true}).click();await closePicker()
 }
 // Reverse order: Enter held, then blur and a new Escape. Enter repeat
 // after Escape release must not become a command or leak CR into xterm.
 await focus('#choose-a');await open();await choose();const reverseConfirms=(await snap()).confirmations.length
 await page.keyboard.down('Enter');await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
 await page.keyboard.down('Escape');await page.keyboard.up('Escape');await settle()
 assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,reverseConfirms);assert.deepEqual((await snap()).a,liveA)
 await page.keyboard.down('Enter');await settle();await page.keyboard.up('Enter');await settle()
 assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,reverseConfirms);assert.deepEqual((await snap()).a,liveA)
 await page.getByRole('button',{name:'Cancel',exact:true}).click();await closePicker()
 // Held Cancel Space -> blur -> fresh Escape must not close before
 // Space itself is released, even with repeated Space events.
 await focus('#choose-a');await open();const reverseSpaceConfirms=(await snap()).confirmations.length
 const reverseSpace=page.getByRole('button',{name:'Cancel',exact:true});await page.waitForTimeout(300);await reverseSpace.focus();await settle()
 assert.equal(await reverseSpace.evaluate(e=>e===document.activeElement),true)
 await page.keyboard.down('Space');await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
 await page.keyboard.down('Escape');await page.keyboard.up('Escape');await settle()
 assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,reverseSpaceConfirms);assert.deepEqual((await snap()).a,liveA)
 await page.keyboard.down('Space');await settle();await page.keyboard.up('Space');await settle()
 assert.equal(await picker.count(),1);assert.equal((await snap()).confirmations.length,reverseSpaceConfirms);assert.deepEqual((await snap()).a,liveA)
 await reverseSpace.click();await closePicker()
 // Model OS-lost keyup at window blur by intercepting a trusted release
 // before the app can see it. A fresh non-repeat SAME key recovers safely.
 await focus('#choose-a');await open();await page.keyboard.down('Escape')
 await page.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.addEventListener('keyup',e=>{window.lostReleaseTrusted=e.isTrusted;e.stopImmediatePropagation()},{capture:true,once:true})})
 await page.keyboard.up('Escape');await settle();assert.equal(await picker.count(),1);assert.equal(await page.evaluate(()=>window.lostReleaseTrusted),true)
 await page.keyboard.down('Escape');await settle();assert.equal(await picker.count(),1);await page.keyboard.up('Escape');await closePicker()
 assert.deepEqual((await snap()).a,liveA);assert.deepEqual((await snap()).b,[])
 // Space release on actual focused mouse Cancel button is local and never runs a command.
 await focus('#choose-a');await open();const cancel=page.getByRole('button',{name:'Cancel',exact:true});await page.waitForTimeout(300);await cancel.focus();await settle();assert.equal(await cancel.evaluate(e=>e===document.activeElement),true)
 await page.keyboard.down('Space');await page.waitForTimeout(350);await page.keyboard.down('Space');assert.equal(await picker.count(),1);assert.equal(await cancel.evaluate(e=>e===document.activeElement),true)
 await page.keyboard.up('Space');await closePicker();await settle();assert.deepEqual((await snap()).a,liveA);assert.equal((await snap()).confirmations.length,beforeConfirm+1)
 // Explicit confirmed selection reaches only the target; second target also
 // verifies correct serial label and safe held Escape.
 await focus('#choose-a');await open();await choose();const beforeStale=(await snap()).confirmations.length
 await page.evaluate(()=>{const f=window.fixture;f.a.session={open:true,supportsWorkingDirectory:()=>false};f.a.sessionChanged$.emit()})
 await page.keyboard.press('Enter');await closePicker();await settle();assert.equal((await snap()).confirmations.length,beforeStale);assert.deepEqual((await snap()).a,liveA)
 await focus('#choose-a');await open();await choose()
 await page.evaluate(()=>{const f=window.fixture;f.a.blurred$.emit();f.app.activeTab=f.b;f.app.activeTabChange$.emit();f.app.activeTab=f.a;f.app.activeTabChange$.emit()})
 await page.keyboard.press('Enter');await closePicker();await settle();assert.equal((await snap()).confirmations.length,beforeStale);assert.deepEqual((await snap()).a,liveA)
 await focus('#choose-a');await open();await choose();page.once('dialog',d=>d.accept());await page.keyboard.press('Enter');await closePicker();await settle()
 const acceptedA=[...liveA,3];assert.deepEqual((await snap()).a,acceptedA);assert.deepEqual((await snap()).b,[])
 await focus('#choose-b');await open();await page.keyboard.down('Escape');await page.waitForTimeout(400);await page.keyboard.down('Escape');assert.equal(await picker.count(),1);await page.keyboard.up('Escape');await closePicker();await settle();assert.deepEqual((await snap()).b,[])
 await focus('#choose-b');await open();await choose();page.once('dialog',d=>{assert.match(d.message(),/COMTEST/);return d.accept()});await page.keyboard.press('Enter');await closePicker();await settle()
 assert.deepEqual((await snap()).a,acceptedA);assert.deepEqual((await snap()).b,[3])
 // Generic selectors keep existing keydown Escape behavior and do not gain
 // QuickBar footer or special modal options.
 await page.locator('#generic').click();await waitPicker();assert.equal(await page.locator('.terminal-picker-cancel').count(),0)
 await page.keyboard.down('Escape');await closePicker();await page.keyboard.up('Escape');await settle();assert.deepEqual((await snap()).a,acceptedA);assert.deepEqual((await snap()).b,[3])
 // A hidden/stale picker marker must not suppress normal focus or a fresh
 // hotkey, and cannot shadow the actually visible new picker.
 await page.evaluate(()=>{const fake=document.createElement('selector-modal');fake.id='hidden-picker-fixture';fake.style.visibility='hidden';fake.innerHTML='<button class="terminal-picker-cancel">Hidden</button>';document.body.prepend(fake)})
 await page.locator('#local-button').focus();await page.evaluate(()=>window.fixture.a.frontend.focus())
 await page.waitForFunction(()=>document.activeElement?.matches('.xterm-helper-textarea'))
 await focus('#choose-a');await open()
 const activeCancel=page.locator('ngb-modal-window .terminal-picker-cancel');await page.waitForTimeout(300);await activeCancel.focus();await settle();assert.equal(await activeCancel.evaluate(e=>e===document.activeElement),true)
 await page.evaluate(()=>{const f=window.fixture;f.config.store.hotkeys['ctrl-c']=['Ctrl-C'];f.a.frontend.focus()});await settle()
 assert.equal(await activeCancel.evaluate(e=>e===document.activeElement),true)
 const beforeLocalEvents=(await snap()).events.length
 await page.keyboard.press('Control+c');await settle();assert.equal((await snap()).events.length,beforeLocalEvents)
 await activeCancel.click();await closePicker();await page.evaluate(()=>document.querySelector('#hidden-picker-fixture').remove());await settle()
 assert.deepEqual((await snap()).a,acceptedA);assert.deepEqual((await snap()).b,[3])
 await focus('#choose-a');await page.keyboard.press('Escape');await settle();assert.deepEqual((await snap()).a,[...acceptedA,27])
 assert.deepEqual(errors,[]);assert.ok((await snap()).trusted.every(Boolean))
 console.log('Actual NgbModal QuickBar picker: held/repeated Escape/Enter/Cancel Space stay local until release, local real clipboard, held-click/blur/cross-key and same-key recovery, exact deliberate Escape and explicit selected A/B bytes; generic selector unchanged')
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
