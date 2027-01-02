// Real Angular dynamic ViewChild lifecycle, actual product ngOnInit/attach/destroy
// and SubscriptionContainer, real xterm + trusted CDP input. Only the window
// scheduler, frontend backend transport and dialog responder are test adapters.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const root=new URL('../../',import.meta.url)
const read=p=>readFileSync(new URL(p,root),'utf8')
const ast=(p)=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const klass=(a,name)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===name)
const base=ast('tabby-terminal/src/api/baseTerminalTab.component.ts')
const cls=klass(base,'BaseTerminalTabComponent')
const content=cls.members.find(x=>x.name?.getText(base)==='content').getText(base)
assert.match(content,/@ViewChild\('content'\)/,'must use actual dynamic ViewChild declaration')
const required=['ngOnInit','onFrontendReady','attachTermContainerHandlers','detachTermContainerHandlers','cancelSearchCloseFocus','handleClipboardPasteEvent','sendInput','paste','ngOnDestroy','destroy','input$','alternateScreenActive$','frontendReady$','sessionChanged$','binaryOutput$','pasteSessionGeneration','pasteConfirmationPending']
const optional=['scheduleFrontendAttach','attachClipboardPasteHandler','termContainerGeneration','ngAfterViewInit']
const members=cls.members.filter(x=>required.includes(x.name?.getText(base))||optional.includes(x.name?.getText(base)))
for(const n of required)assert.ok(members.some(x=>x.name?.getText(base)===n),'Missing production member '+n)
const subAst=ast('tabby-core/src/components/base.component.ts')
const sub=klass(subAst,'SubscriptionContainer').getText(subAst).replace('export class','class')
const helpers=read('tabby-terminal/src/helpers.ts')
const normal=helpers.slice(helpers.indexOf('export function normalizePasteLineEndings')).replace('export function','function')
const transpile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const body=transpile('class Actual extends FixtureBase {\n'+members.map(x=>x.getText(base)).join('\n')+'\n}')
const templateLine=read('tabby-terminal/src/components/baseTerminalTab.component.pug').split('\n').find(x=>x.startsWith('.content(#content'))
assert.ok(templateLine)
const template=pug.render(templateLine+'\ninput.local-input(aria-label="Local sibling control")',{doctype:'html'})
const entry=`
import 'zone.js';import '@angular/compiler';import {Component,Input,ViewChild,ElementRef,NgZone,inject} from '@angular/core';import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser';import {Subject,first,take,auditTime,debounce,interval} from 'rxjs';import {Terminal} from '@xterm/xterm';
const traces={},tx={},calls={},panes={},dead={},old={},tasks=[];
const setImmediate=fn=>tasks.push(fn);
const flush=()=>{for(const fn of tasks.splice(0))fn()};
const shouldUseWebGL=()=>false,INACTIVE_TAB_UNLOAD_DELAY=30000;
class Buffer extends Uint8Array {static from(s){return new Buffer(typeof s==='string'?new TextEncoder().encode(s):s)} equals(b){return this.length===b.length&&this.every((v,i)=>v===b[i])}}
const OSC_FOCUS_IN=Buffer.from('\\x1b[I'),OSC_FOCUS_OUT=Buffer.from('\\x1b[O');
${transpile(sub)}
${transpile(normal)}
class FixtureBase {
 constructor(){this.focused$=new Subject();this.blurred$=new Subject();this.visibility$=new Subject();this.hasFocus=false}
 subscribeUntilDestroyed(s,f){s.subscribe(f)}
 ngOnDestroy(){}
 destroy(){}
}
class XTermFrontend {
 constructor(injector){this.owner=injector;this.input$=new Subject();this.resize$=new Subject();this.title$=new Subject();this.mouseEvent$=new Subject();this.bell$=new Subject();this.alternateScreenActive$=new Subject();this.term=new Terminal({cols:80,rows:12});this.term.onData(s=>this.input$.next(Buffer.from(s)));this.enableResizing=true}
 async attach(host){traces[this.owner.id].attaches++;traces[this.owner.id].captureBeforeAttach=this.owner.termContainerSubscriptions.events.some(e=>e.element===host&&e.event==='paste'&&e.options===true);this.host=host;this.term.open(host);this.resize$.next({columns:80,rows:12});if(this.owner.hasFocus)this.term.focus()}
 configure(){traces[this.owner.id].configured++}
 focus(){if(this.term.element?.isConnected)this.term.focus()}
 supportsBracketedPaste(){return this.term.modes.bracketedPasteMode}
 detach(host){if(this.host===host)this.term.element?.remove()}
 destroy(){this.term.dispose();this.resize$.complete();this.title$.complete();this.mouseEvent$.complete();this.bell$.complete();this.alternateScreenActive$.complete() /* adversarial retained input$ checks unsubscribe */}
 reactivate(){const element=this.term.element;if(element&&this.host){element.remove();this.host.append(element)}this.focus()}
}
const XTermWebGLFrontend=XTermFrontend;
${body}
class Pane extends Actual {
 constructor(){super();this.zone=inject(NgZone);this.element=inject(ElementRef);this.injector=this;
  this.frontendReady=new Subject();this.sessionChanged=new Subject();this.output=new Subject();this.binaryOutput=new Subject();this.termContainerSubscriptions=new SubscriptionContainer();this.frontendIsReady=false;this.recentInputs='';this.logBrowseMode=false;this.alternateScreenActive=false;this.enableToolbar=false;this.decorators=[];
  this.config={store:{terminal:{frontend:'xterm',rightClick:'off',pasteOnMiddleClick:false,bell:'off',bellFlashFrame:false,scrollOnInput:false,bracketedPaste:true,warnOnMultilinePaste:true,trimWhitespaceOnPaste:true,replaceNewlinesWithSpacesOnPaste:false},hacks:{disableGPU:true}},enabledServices:a=>a};
  this.platform={themeChanged$:new Subject(),displayMetricsChanged$:new Subject(),readClipboard:()=>'',showMessageBox:opts=>{calls[this.id].push(opts);return Promise.resolve({response:1})}};
  this.hostWindow={windowMoved$:new Subject()};this.multifocus={cancel(){}};this.translate={instant:s=>s};this.notifications={error(){}};this.logger={warn(){},debug(){}};
  this.profile={type:'ssh'};this.disableDynamicTitle=true;
  this.session={open:true,feedFromTerminal:b=>tx[this.id].push(...b),resize(){},releaseInitialDataBuffer(){},destroy:async()=>{this.session.open=false}};
 }
 ngOnInit(){this.hasFocus=this.activeInitially;panes[this.id]=this;tx[this.id]=[];calls[this.id]=[];traces[this.id]={contentAtInit:!!this.content,afterInit:false,contentAfterView:false,attaches:0,captureBeforeAttach:false,configured:0};super.ngOnInit();traces[this.id].afterInit=true}
 ngAfterViewInit(){traces[this.id].contentAfterView=!!this.content}
 ngOnDestroy(){super.ngOnDestroy();dead[this.id]={subscriptionsEmpty:this.termContainerSubscriptions.isEmpty(),generation:this.termContainerGeneration??null};}
 configure(){}
 setTitle(){}
 displayActivity(){}
 stopSpinner(){}
 activate(){this.hasFocus=true;this.focused$.next()}
}
Input()(Pane.prototype,'id');Input()(Pane.prototype,'activeInitially');ViewChild('content')(Pane.prototype,'content');
Component({selector:'actual-pane',standalone:true,template:${JSON.stringify(template)}})(Pane)
class Root {
 constructor(){this.zone=inject(NgZone);this.showA=true;this.showB=true;this.showC=false;this.showD=false;window.root=this
  window.snapshot=()=>({traces,tx,calls:Object.fromEntries(Object.entries(calls).map(([k,v])=>[k,v.map(p=>({message:p.message,detail:p.detail,defaultId:p.defaultId,cancelId:p.cancelId}))])),dead})
  window.flushAttach=()=>this.zone.run(flush)
  window.show=id=>this.zone.run(()=>this['show'+id]=true)
  window.activate=id=>this.zone.run(()=>{for(const p of Object.values(panes))p.hasFocus=false;panes[id].activate()})
  window.reactivate=id=>this.zone.run(()=>panes[id].frontend.reactivate())
  window.destroyPane=async id=>{const p=panes[id];old[id]={p,frontend:p.frontend,host:p.content?.nativeElement};await p.destroy();this.zone.run(()=>this['show'+id]=false)}
  window.lateFocus=id=>this.zone.run(()=>old[id].p.focused$.next())
  window.lateInput=id=>{const {frontend,host}=old[id];frontend?.input$.next(Buffer.from('late'));const e=new ClipboardEvent('paste',{bubbles:true,cancelable:true});host?.dispatchEvent(e);return {prevented:e.defaultPrevented}}
 }
}
Component({selector:'fixture-root',standalone:true,imports:[CommonModule,Pane],template:'<actual-pane *ngIf="showA" id="A" [activeInitially]="true"></actual-pane><actual-pane *ngIf="showB" id="B" [activeInitially]="false"></actual-pane><actual-pane *ngIf="showC" id="C" [activeInitially]="true"></actual-pane><actual-pane *ngIf="showD" id="D" [activeInitially]="false"></actual-pane>'})(Root);
bootstrapApplication(Root).then(()=>window.ready=true).catch(console.error);
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(new URL('tabby-terminal/src/',root)),sourcefile:'paste-lifecycle-angular.js'},bundle:true,platform:'browser',format:'iife',write:false})
const css=readFileSync(new URL('node_modules/@xterm/xterm/css/xterm.css',root),'utf8')+' actual-pane{display:block;margin:5px}.content{width:800px;height:200px}'
const html='<!doctype html><html><head><style>'+css+'</style></head><body><fixture-root></fixture-root><script src="/fixture.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1024,height:800}}),errors=[]
 page.on('pageerror',e=>errors.push(e.message));page.on('console',m=>{if(m.type()==='error'){errors.push(m.text());console.error('CONSOLE',m.text())}})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.root&&window.snapshot().traces.A)
 const state=()=>page.evaluate(()=>window.snapshot()),calls=id=>page.evaluate(id=>window.snapshot().calls[id],id),tx=id=>page.evaluate(id=>window.snapshot().tx[id],id),view=id=>page.locator('actual-pane[id="'+id+'"] .xterm-helper-textarea')
 const focus=async id=>{await view(id).waitFor({state:'attached'});await view(id).evaluate(e=>e.focus());assert.equal(await view(id).evaluate(e=>document.activeElement===e),true)}
 const bytes=s=>Array.from(Buffer.from(s))
 await page.evaluate(()=>window.flushAttach());await focus('A')
 const initial=await state();assert.equal(initial.traces.A.contentAtInit,false);assert.equal(initial.traces.B.contentAtInit,false)
 await page.keyboard.insertText('LIFECYCLE_NONCE');await page.keyboard.press('z');await page.waitForTimeout(100)
 if(process.env.EXPECT_BROKEN==='1'){
   assert.ok(errors.some(e=>/nativeElement|undefined/.test(e)),JSON.stringify(errors))
   assert.equal(initial.traces.A.afterInit,false);assert.deepEqual(await tx('A'),[])
   console.log('EXPECTED_BROKEN: actual Angular dynamic ViewChild unavailable during ngOnInit; ordinary input not delivered after xterm attach')
 }else{
   assert.equal(initial.traces.A.afterInit,true);assert.equal(initial.traces.A.contentAfterView,true);assert.equal(initial.traces.A.captureBeforeAttach,true)
   assert.equal(initial.traces.A.attaches,1);assert.equal(initial.traces.B.attaches,0)
   assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEz'));assert.deepEqual(await tx('B'),[])
   await page.context().grantPermissions(['clipboard-read','clipboard-write'])
   await page.evaluate(()=>navigator.clipboard.writeText('ordinary'));await focus('A');await page.keyboard.press('Control+Shift+v');await page.waitForTimeout(100)
   assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEzordinary'))
   await page.evaluate(()=>navigator.clipboard.writeText('literal\x03safe'))
   await page.keyboard.press('Control+Shift+v');await page.waitForTimeout(100)
   assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEzordinary'));assert.deepEqual(await calls('A'),[{message:'Paste text containing control characters?',detail:'literal\\x03safe',defaultId:1,cancelId:1}])
   const sibling=page.locator('actual-pane[id="A"] input.local-input');await sibling.focus();await page.evaluate(()=>navigator.clipboard.writeText('local'));await page.keyboard.press('Control+v');assert.equal(await sibling.inputValue(),'local');assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEzordinary'))
   // Move/reappend actual xterm beneath same captured host; no duplicate input.
   await page.evaluate(()=>window.reactivate('A'));await focus('A');await page.keyboard.insertText('R');await page.evaluate(()=>navigator.clipboard.writeText('P'));await page.keyboard.press('Control+Shift+v');await page.waitForTimeout(100)
   assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEzordinaryRP'))
   // Delayed unmounted background pane: no attach after explicit destroy.
   await page.evaluate(()=>window.destroyPane('B'));await page.locator('actual-pane[id="B"]').waitFor({state:'detached'});await page.evaluate(()=>window.lateFocus('B'));await page.evaluate(()=>window.flushAttach())
   let s=await state();assert.equal(s.traces.B.attaches,0);assert.equal(s.dead.B.subscriptionsEmpty,true);assert.deepEqual(await tx('B'),[])
   // Stale attach callback queued before actual Angular component removal.
   await page.evaluate(()=>window.show('C'));await page.waitForFunction(()=>window.snapshot().traces.C?.contentAfterView===true)
   await page.evaluate(()=>window.destroyPane('C'));await page.locator('actual-pane[id="C"]').waitFor({state:'detached'});await page.evaluate(()=>window.flushAttach())
   s=await state();assert.equal(s.traces.C.attaches,0);assert.equal(s.dead.C.subscriptionsEmpty,true)
   // Valid inactive pane attaches on later real focus, owns only exact TX.
   await page.evaluate(()=>window.show('D'));await page.waitForFunction(()=>window.snapshot().traces.D?.contentAfterView===true);await page.evaluate(()=>window.flushAttach())
   assert.equal((await state()).traces.D.attaches,0);await page.evaluate(()=>window.activate('D'));await focus('D');await page.keyboard.insertText('D')
   assert.deepEqual(await tx('D'),bytes('D'));assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEzordinaryRP'))
   assert.equal((await state()).traces.D.captureBeforeAttach,true)
   // Both actual destruction and listener cleanup; retained old subjects/host
   // cannot route late bytes or intercept a local event after disposal.
   await page.evaluate(()=>window.destroyPane('A'));await page.locator('actual-pane[id="A"]').waitFor({state:'detached'})
   assert.deepEqual(await page.evaluate(()=>window.lateInput('A')),{prevented:false});assert.deepEqual(await tx('A'),bytes('LIFECYCLE_NONCEzordinaryRP'));assert.equal((await state()).dead.A.subscriptionsEmpty,true)
   assert.deepEqual(errors,[]);console.log(JSON.stringify({pass:true,actualAngularDynamicViewChild:true,actualNgOnInitAndAttach:true,realXterm:true,ordinaryInsertTextAndKey:true,nativePasteControls:true,localSiblingUntouched:true,reattachNoDuplicate:true,staleFocusedAndPreAttachDestroy:true,validDelayedFocus:true,lateInputAndListenerCleanup:true,txA:(await tx('A')).length,txD:await tx('D')}))
 }
}finally{await browser?.close();await new Promise(r=>server.close(r))}
