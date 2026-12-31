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
const keyboardSetup=transpile('function attach(frontend){(function(){const keyboardEventHandler='+keyboard+';this.xterm.attachCustomKeyEventHandler('+action+')}).call(frontend)}')
const temp=mkdtempSync(join(tmpdir(),'winddeck-quickbar-hotkey-')),entry=join(temp,'entry.mjs'),out=join(temp,'out.js')
writeFileSync(entry,`
import 'zone.js';import '@angular/compiler';
import {Component,Input,ViewChildren,CUSTOM_ELEMENTS_SCHEMA,HostListener,Inject,Optional,NgZone,ChangeDetectorRef,inject} from '@angular/core';
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
import {Subject,filter} from 'rxjs';import {Terminal} from '@xterm/xterm';import {firstBy} from 'thenby';import FuzzySearch from 'fuzzy-search';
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
${keyboardSetup}
class Event{listeners=new Set();subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}emit(){this.listeners.forEach(fn=>fn())}}
class BaseTerminalTabComponent{
 constructor(type,name){this.profile={type,name,options:{}};this.displayTitle=name;this.session={open:true,supportsWorkingDirectory:()=>false};this.canSendQuickCommand=true;this.quickCommandEndpoint=type==='ssh'?'SSH configured destination at shell creation: a.invalid:22':'Serial open port: COMTEST';this.sent=[];this.blurred$=new Event();this.sessionChanged$=new Event();this.destroyed$=new Event()}
 sendInput(s){this.sent.push(...new TextEncoder().encode(s))}
}
class ConnectableTerminalTabComponent extends BaseTerminalTabComponent{}
class SplitTabComponent{}
let selectorAdapter;
class Picker extends SelectorModalComponent{
 constructor(){super({close:v=>selectorAdapter.close(v),dismiss:()=>selectorAdapter.dismiss()})}
}
Input()(Picker.prototype,'options');Input()(Picker.prototype,'name');Input()(Picker.prototype,'terminalSafeKeyboard');ViewChildren('item')(Picker.prototype,'itemChildren');
Component({selector:'selector-modal',standalone:true,imports:[CommonModule,FormsModule],schemas:[CUSTOM_ELEMENTS_SCHEMA],host:{'(keydown)':'onKeyDown($event)','(keyup)':'onKeyUp($event)','(focusout)':'onFocusOut()','(document:keyup)':'onOutsideKeyUp($event)','(window:blur)':'onWindowBlur()'},template:${JSON.stringify(template)}})(Picker)
class Fixture{
 constructor(){
  this.config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:JSON.parse(localStorage.getItem('quickbar-picker-hotkeys')||'{}'),commandBlacklist:[],terminal:{quickCommands:[{title:'Storage',commands:[{title:'Portable control',text:'\\\\x03',appendCR:false,escaped:true}]},{title:'Inspect',commands:[{title:'Other',text:'echo OTHER',appendCR:true}]}]}},save:()=>localStorage.setItem('quickbar-picker-hotkeys',JSON.stringify(this.config.store.hotkeys))};
  this.settings=new ActualSettings(this.config);this.detect=inject(ChangeDetectorRef);this.ngZone=inject(NgZone);
  this.a=new BaseTerminalTabComponent('ssh','A');this.b=new BaseTerminalTabComponent('serial','B');
  this.app={activeTab:this.a,tabs:[this.a,this.b],activeTabChange$:new Event()};
  this.options=null;this.name='';this.opens=0;this.confirmations=[];this.notices=[];this.events=[];this.trusted=[];
  selectorAdapter={get active(){return !!window.fixture.options},show:(name,options,keyboardScope)=>this.ngZone.run(()=>{this.name=name;this.options=options;this.terminalSafeKeyboard=keyboardScope?.terminalSafeKeyboard===true;this.opens++;this.detect.detectChanges();return new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;setTimeout(()=>document.querySelector('selector-modal input')?.focus(),20)})}),close:v=>{this.options=null;this.resolve(v)},dismiss:()=>{this.options=null;this.reject(Error('cancelled'))}};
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
   attach({xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:this.hotkeys,input:{next:b=>tab.sent.push(...b)},profileType:tab.profile.type,isAlternateScreenActive:()=>false,logBrowseMode:false});tab.term=term;
  }
  this.a.term.focus();window.ready=true;
 }
 select(tab){if(this.app.activeTab!==tab){this.app.activeTab.blurred$.emit();this.app.activeTab=tab;this.app.activeTabChange$.emit()}tab.term.focus()}
 bind(){this.settings.setHotkeys('quickbar-picker',[{strokes:'F6'}])}
 snapshot(){return {a:[...this.a.sent],b:[...this.b.sent],opens:this.opens,events:[...this.events],confirmations:[...this.confirmations],binding:this.config.store.hotkeys['quickbar-picker']??[],trusted:[...this.trusted],notices:[...this.notices]}}
}
Component({selector:'fixture-app',standalone:true,imports:[CommonModule,FormsModule,Picker],schemas:[CUSTOM_ELEMENTS_SCHEMA],template:'<button id="bind" (click)="bind()">Bind F6</button><button id="choose-a" (click)="select(a)">Focus A</button><button id="choose-b" (click)="select(b)">Focus B</button><input id="editor"><button id="local-button">Local button</button><div id="term-a" style="width:800px;height:170px"></div><div id="term-b" style="width:800px;height:170px"></div><ngb-modal-window *ngIf="options"><selector-modal [name]="name" [options]="options" [terminalSafeKeyboard]="terminalSafeKeyboard"></selector-modal></ngb-modal-window>'})(Fixture);
bootstrapApplication(Fixture).catch(console.error);
`)
let browser,server
try{
 await build({entryPoints:[entry],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
 server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end('<!DOCTYPE html><meta charset="utf-8"><style>ngb-modal-window{display:block;position:absolute;top:30px;left:30px;background:white;z-index:20;padding:20px;min-width:400px;border:1px solid black}.active{background:lightblue}</style><fixture-app></fixture-app><script src="/app.js"></script>')}})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1100,height:700}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready)
 const snap=()=>page.evaluate(()=>window.fixture.snapshot())
 const focus=async selector=>{await page.locator(selector).click();await page.waitForFunction(()=>document.activeElement?.matches('.xterm-helper-textarea'))}
 const picker=page.locator('selector-modal input')
 const waitPicker=()=>page.waitForFunction(()=>document.activeElement?.closest('selector-modal')!==null&&!!document.querySelector('selector-modal input'))
 const closePicker=()=>page.waitForFunction(()=>!document.querySelector('selector-modal'))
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
 await page.keyboard.press('Escape');await closePicker();assert.equal((await snap()).confirmations.length,0)
 await focus('#choose-a');await open();await choose()
 page.once('dialog',d=>d.dismiss());await page.keyboard.press('Enter');await closePicker();await settle()
 assert.deepEqual((await snap()).a,baseline);assert.equal((await snap()).confirmations[0].defaultId,0);assert.equal((await snap()).confirmations[0].cancelId,0)
 await focus('#choose-a');await open();await choose()
 page.once('dialog',d=>d.accept());await page.keyboard.press('Enter');await closePicker();await settle()
 const accepted=[...baseline,3];assert.deepEqual((await snap()).a,accepted);assert.deepEqual((await snap()).b,[])
 await focus('#choose-b');await open();await choose()
 page.once('dialog',d=>{assert.match(d.message(),/COMTEST/);return d.dismiss()});await page.keyboard.press('Enter');await closePicker();await settle()
 assert.deepEqual((await snap()).b,[]);assert.deepEqual((await snap()).a,accepted)
 // Focus outside terminal, blacklist or unavailable tab must not open.
 const count=(await snap()).opens
 for(const target of ['#editor','#local-button']){await page.locator(target).focus();await page.keyboard.press('F6');await settle();assert.equal((await snap()).opens,count)}
 await focus('#choose-a');await page.evaluate(()=>window.fixture.config.store.commandBlacklist=['terminal:quickbar']);await page.keyboard.press('F6');await settle();assert.equal((await snap()).opens,count)
 await page.evaluate(()=>{window.fixture.config.store.commandBlacklist=[];window.fixture.a.canSendQuickCommand=false});await page.keyboard.press('F6');await settle();assert.equal((await snap()).opens,count)
 await page.evaluate(()=>window.fixture.a.canSendQuickCommand=true);await open();await choose()
 const previousConf=(await snap()).confirmations.length;await page.evaluate(()=>window.fixture.config.store.commandBlacklist=['terminal:quickbar']);await page.keyboard.press('Enter');await closePicker();await settle();assert.equal((await snap()).confirmations.length,previousConf)
 await page.evaluate(()=>{window.fixture.config.store.commandBlacklist=[];window.fixture.blacklistOnConfirm=true});await focus('#choose-a');await open();await choose();page.once('dialog',d=>d.accept());await page.keyboard.press('Enter');await closePicker();await settle();assert.deepEqual((await snap()).a,accepted)
 await page.evaluate(()=>window.fixture.config.store.commandBlacklist=[]);await focus('#choose-a');await open();await choose()
 const beforeStale=(await snap()).confirmations.length
 await page.evaluate(()=>{const f=window.fixture;f.a.blurred$.emit();f.app.activeTab=f.b;f.app.activeTabChange$.emit();f.app.activeTab=f.a;f.app.activeTabChange$.emit()})
 await page.keyboard.press('Enter');await closePicker();await settle();assert.equal((await snap()).confirmations.length,beforeStale);assert.deepEqual((await snap()).a,accepted)
 await page.evaluate(()=>{window.fixture.config.store.commandBlacklist=[];window.fixture.invalidate=true});await focus('#choose-a');await open();await choose();page.once('dialog',d=>d.accept());await page.keyboard.press('Enter');await closePicker();await settle();assert.deepEqual((await snap()).a,accepted)
 assert.deepEqual((await snap()).b,[]);assert.ok((await snap()).trusted.every(Boolean))
 await page.reload();await page.waitForFunction(()=>window.ready);assert.deepEqual((await snap()).binding,['F6']);assert.deepEqual((await snap()).a,[])
 await open();await choose();await page.keyboard.press('Escape');await closePicker();await settle();assert.deepEqual((await snap()).a,[]);assert.deepEqual((await snap()).b,[]);assert.deepEqual(errors,[])
 console.log('QuickBar opt-in picker: actual xterm unbound/bound/held/repeat F6, actual Angular selector label/group/Arrow/Enter/Escape, default Cancel/stale/blacklist/no wrong TX, persisted binding reload PASS')
}finally{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
