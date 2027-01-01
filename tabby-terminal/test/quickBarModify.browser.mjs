// Actual Angular JIT, NgbModal and xterm with synthetic SSH/serial byte sinks.
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const transpile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
function cls(p,n){const a=ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true);return [a,a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)]}
function body(p,n){const[a,c]=cls(p,n);return c.getText(a).slice(c.getText(a).indexOf('export class')).replace(/^export /,'')}
function methods(p,n,names){const[a,c]=cls(p,n);return names.map(k=>c.members.find(m=>m.name?.getText(a)===k).getText(a)).join('\n')}
const editorPath='tabby-terminal/src/components/quickBarCommandEditorModal.component.ts'
const orphan=read(editorPath).slice(read(editorPath).indexOf('const orphanedEditKeys'),read(editorPath).indexOf('@Component('))
const editor=transpile(orphan+body(editorPath,'QuickBarCommandEditorModalComponent').replace(/@HostListener\([^\n]+?\)\s*/g,''))
const provider=transpile(body('tabby-terminal/src/services/workspaceQuickBar.service.ts','TerminalWorkspaceQuickBar'))
const toolbar=transpile(body('tabby-terminal/src/components/terminalToolbar.component.ts','TerminalToolbarComponent'))
const frontend=transpile('class ActualFrontend{'+methods('tabby-terminal/src/frontends/xtermFrontend.ts','XTermFrontend',['focus'])+'}')
const app=transpile('class ActualPanel{'+methods('tabby-core/src/components/appRoot.component.ts','AppRootComponent',['trackQuickBarIndex','activateQuickBarItem','modifyQuickBarItem','onQuickBarModifyKeyDown'])+'}')
const template=pug.render(read('tabby-terminal/src/components/quickBarCommandEditorModal.component.pug'))
const appPug=read('tabby-core/src/components/appRoot.component.pug')
const panel=pug.render(appPug.slice(appPug.indexOf('.workspace-quickbar-panel('),appPug.indexOf('footer.workspace-session-status')),{doctype:'html'})
const temp=mkdtempSync(join(tmpdir(),'winddeck-quickbar-modify-')),entry=join(temp,'entry.mjs'),out=join(temp,'out.js')
writeFileSync(entry,`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler';
import {Component,Directive,ElementRef,Input,CUSTOM_ELEMENTS_SCHEMA,HostListener,inject,NgZone,Pipe} from '@angular/core';
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
import {NgbModal,NgbActiveModal,NgbModule} from '@ng-bootstrap/ng-bootstrap';import {Terminal} from '@xterm/xterm';
import {encodeQuickBarMultiline,parseEditableQuickCommandGroups,captureQuickCommandTarget,matchingQuickCommand,normalizeQuickCommands,quickCommandPayload,quickCommandPreview,quickCommandTargetLabel} from ${JSON.stringify(resolve(root,'tabby-terminal/src/quickCommands.ts'))};
const NotificationsService=class{};
class Event{listeners=new Set();subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}emit(){this.listeners.forEach(fn=>fn())}}
class BaseTerminalTabComponent{constructor(type,name){this.profile={type,name};this.displayTitle=name;this.session={open:true,supportsWorkingDirectory:()=>false};this.canSendQuickCommand=true;this.quickCommandEndpoint=type==='ssh'?'SSH configured destination at shell creation: a.invalid:22':'Serial open port: COMTEST';this.sent=[];this.blurred$=new Event();this.sessionChanged$=new Event();this.destroyed$=new Event()}sendInput(s){this.sent.push(...new TextEncoder().encode(s))}}
class SplitTabComponent{}
class WorkspaceQuickBarProvider{}
${editor}
${provider}
${toolbar}
${frontend}
${app}
class Translate{transform(x){return x}};Pipe({name:'translate',standalone:true})(Translate)
class Editor extends QuickBarCommandEditorModalComponent{constructor(){super(inject(NgbActiveModal),inject(ElementRef))}}
Component({selector:'quickbar-command-editor',standalone:true,imports:[CommonModule,FormsModule,Translate],host:{'(keydown)':'onKeyDown($event)','(keyup)':'onKeyUp($event)','(focusout)':'onFocusOut()','(window:blur)':'onWindowBlur()'},template:${JSON.stringify(template)}})(Editor)
class Fixture extends ActualPanel{
 constructor(){
  super();this.showWorkbench=true;this.workspaceFocusLayout=false;this.a=new BaseTerminalTabComponent('ssh','A');this.b=new BaseTerminalTabComponent('serial','B');this.app={activeTab:this.a,tabs:[this.a,this.b],activeTabChange$:new Event()};this.notices=[];this.confirms=[];this.saves=0;this.trusted=[];
  const initial=[{title:'Storage',commands:[{title:'Read',text:'echo OLD'},{title:'Other',text:'echo OTHER',appendCR:false}]},{title:'Inspect',commands:[{title:'Status',text:'show state'}]}];
  this.config={changed$:new Event(),store:{commandBlacklist:[],terminal:{showQuickBarPanel:true,quickCommands:JSON.parse(localStorage.getItem('qb-modify')||JSON.stringify(initial))}},save:async()=>{this.saves++;localStorage.setItem('qb-modify',JSON.stringify(this.config.store.terminal.quickCommands));this.config.changed$.emit()}};
  const native=inject(NgbModal),zone=inject(NgZone),notify={notice:m=>this.notices.push(m),error:m=>this.notices.push(m)};
  this.quickBarProvider=new TerminalWorkspaceQuickBar(this.app,this.config,{get:token=>token===NgbModal?{open:(_c,o)=>{this.ref=zone.run(()=>native.open(Editor,o));return this.ref}}:notify});
  for(const tab of [this.a,this.b]){const tool=new TerminalToolbarComponent(this.app,this.config,{active:false},{showMessageBox:async o=>{this.confirms.push(o);return{response:window.confirm(o.message+'\\n'+o.detail)?1:0}}},{instant:x=>x},notify);tool.tab=tab;tool.ngOnInit()}
  document.addEventListener('keydown',e=>this.trusted.push({type:e.type,key:e.key,repeat:e.repeat,trusted:e.isTrusted}),true);document.addEventListener('keyup',e=>this.trusted.push({type:e.type,key:e.key,repeat:e.repeat,trusted:e.isTrusted}),true);
  window.fixture=this
 }
 ngAfterViewInit(){for(const [name,tab] of [['a',this.a],['b',this.b]]){const term=new Terminal({cols:80,rows:8});term.open(document.querySelector('#term-'+name));term.onData(s=>tab.sendInput(s));tab.term=term;tab.frontend=Object.assign(new ActualFrontend(),{xterm:term,element:term.element,closed:false})}this.a.term.focus();window.ready=true}
 select(tab){this.app.activeTab=tab;this.app.activeTabChange$.emit();if(tab)tab.term.focus()}
 snap(){return{a:[...this.a.sent],b:[...this.b.sent],config:this.config.store.terminal.quickCommands,saves:this.saves,notices:[...this.notices],confirms:[...this.confirms],keys:[...this.trusted]}}
}
Component({selector:'fixture-app',standalone:true,imports:[CommonModule,FormsModule,NgbModule,Editor,Translate],schemas:[CUSTOM_ELEMENTS_SCHEMA],template:${JSON.stringify(panel)}+'<button id="a" (click)="select(a)">A</button><button id="b" (click)="select(b)">B</button><button id="offline" (click)="select(null)">Offline</button><div id="term-a" style="width:800px;height:160px"></div><div id="term-b" style="width:800px;height:160px"></div>'})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`)
let browser,server
try{
 await build({entryPoints:[entry],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
 const css=readFileSync(resolve(root,'node_modules/bootstrap/dist/css/bootstrap.min.css'))
 server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css)}else{res.setHeader('Content-Type','text/html');res.end('<!DOCTYPE html><meta charset=utf-8><link rel=stylesheet href=/style.css><fixture-app></fixture-app><script src=/app.js></script>')}})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const p=await browser.newPage({viewport:{width:1000,height:850}});const errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto('http://127.0.0.1:'+server.address().port);await p.waitForFunction(()=>window.ready)
 const snap=()=>p.evaluate(()=>window.fixture.snap()),initial=await snap()
 const modal=p.locator('quickbar-command-editor'),closed=()=>modal.waitFor({state:'detached'})
 const edit=()=>p.getByRole('button',{name:'Modify saved command: Storage: Read',exact:true}).click()
 const title=modal.getByLabel('Command name'),command=modal.getByLabel('Command text (single line)')
 const zero=async()=>{const s=await snap();assert.deepEqual(s.a,[]);assert.deepEqual(s.b,[])}
 const same=async()=>{await zero();const s=await snap();assert.deepEqual(s.config,initial.config);assert.equal(s.saves,0)}
 const open=async()=>{await edit();await modal.waitFor({state:'visible'});await title.focus();assert.equal(await command.inputValue(),'echo OLD')}
 // Offline pencil works and only opens exact local draft.
 await p.locator('#offline').click();await open();await command.fill('echo DRAFT');await command.press('Enter');await same();await modal.getByRole('button',{name:'Cancel'}).click();await closed();await same()
 // Trusted keyboard activation remains local; the opener's physical Enter
 // is retained until release, so even an immediate mouse Save cannot close.
 await p.getByRole('button',{name:'Modify saved command: Storage: Read',exact:true}).focus();await p.keyboard.down('Enter');await modal.waitFor({state:'visible'});await modal.getByRole('button',{name:'Save'}).click();await modal.waitFor({state:'visible'});await p.keyboard.down('Enter');await p.keyboard.up('Enter');await modal.waitFor({state:'visible'});await same();await modal.getByRole('button',{name:'Cancel'}).click();await closed();await same()
 // Keyboard opener survives focus escape and external teardown, and its
 // pending repeat is quarantined until release. Space opener is local too.
 const pencil=p.getByRole('button',{name:'Modify saved command: Storage: Read',exact:true})
 await pencil.focus();await p.keyboard.down('Enter');await modal.waitFor({state:'visible'});await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('Enter');await p.evaluate(()=>window.fixture.ref.close(null));await closed();await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('Enter');await p.keyboard.up('Enter');await same()
 await pencil.focus();await p.keyboard.down('Space');await modal.waitFor({state:'visible'});await modal.getByRole('button',{name:'Cancel'}).click();await modal.waitFor({state:'visible'});await p.keyboard.down('Space');await p.keyboard.up('Space');await modal.waitFor({state:'visible'});await command.fill('echo');await command.press('Space');await command.press('N');assert.equal(await command.inputValue(),'echo N');await modal.getByRole('button',{name:'Cancel'}).click();await closed();await same()
 // A physical printable key born on a pencil stays local even before
 // the modal opens. Transfer all such keys, not just the opening Enter.
 await pencil.focus();await p.keyboard.down('x');await p.keyboard.down('Enter');await modal.waitFor({state:'visible'});await p.keyboard.up('Enter');await modal.getByRole('button',{name:'Cancel'}).click();await modal.waitFor({state:'visible'});await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('x');await p.keyboard.up('x');await modal.waitFor({state:'visible'});await same();await modal.getByRole('button',{name:'Cancel'}).click();await closed();await same()
 // Moving to xterm BEFORE an editor opens is also protected; after the
 // actual release a fresh explicit x is ordinary terminal input again.
 await pencil.focus();await p.keyboard.down('x');await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('x');await p.keyboard.up('x');await same();await p.keyboard.press('x');assert.deepEqual((await snap()).a,[120]);await p.evaluate(()=>window.fixture.a.sent=[]);await same()
 // Forced teardown with two transferred keys quarantines both independently.
 await pencil.focus();await p.keyboard.down('x');await p.keyboard.down('Enter');await modal.waitFor({state:'visible'});await p.evaluate(()=>window.fixture.ref.close(null));await closed();await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('x');await p.keyboard.down('Enter');await p.keyboard.up('Enter');await p.keyboard.up('x');await same()
 // An external untrusted release cannot retire a locally owned physical key.
 await pencil.focus();await p.keyboard.down('x');await p.keyboard.down('Enter');await modal.waitFor({state:'visible'});await p.keyboard.up('Enter');await p.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keyup',{key:'x',code:'KeyX',bubbles:true})));await modal.getByRole('button',{name:'Save'}).click();await modal.waitFor({state:'visible'});await p.keyboard.up('x');await modal.getByRole('button',{name:'Cancel'}).click();await closed();await same()
 // Validation refusal must not release the pencil's earlier key ownership.
 await p.evaluate(()=>{window.fixture.config.store.terminal.quickCommands[0].commands.push({title:'Read',text:'duplicate'});window.fixture.config.changed$.emit()})
 // Two same-label pencils are ambiguous; target a specific displayed first control.
 await p.getByRole('button',{name:'Modify saved command: Storage: Read',exact:true}).first().focus();await p.keyboard.down('x');await p.keyboard.down('Enter');await p.keyboard.up('Enter');await p.waitForTimeout(100);assert.equal(await modal.count(),0);await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('x');await p.keyboard.up('x');await zero();await p.evaluate(()=>{window.fixture.config.store.terminal.quickCommands[0].commands.pop();window.fixture.config.changed$.emit()});await same()
 // Actual contextmenu at the original send button, never a send confirmation.
 await p.locator('#a').click();await p.getByRole('button',{name:'Storage: Read',exact:true}).click({button:'right'});await modal.waitFor({state:'visible'});assert.equal(await command.inputValue(),'echo OLD');assert.equal((await snap()).confirms.length,0)
 await title.focus();await title.press('Control+a');await title.press('Control+c');await same();await modal.getByRole('button',{name:'Cancel'}).focus();await p.evaluate(()=>window.fixture.a.frontend.focus());await p.waitForTimeout(40);assert.equal(await modal.getByRole('button',{name:'Cancel'}).evaluate(e=>document.activeElement===e),true);await title.focus();await p.keyboard.down('Escape');await p.keyboard.down('Escape');await modal.getByRole('button',{name:'Cancel'}).click();await modal.waitFor({state:'visible'});await p.keyboard.up('Escape');await modal.waitFor({state:'visible'});await same();await p.keyboard.press('Escape');await closed();await same()
 // Held local letter cannot be converted into TX or close while clicking Save.
 await open();await command.focus();await p.keyboard.down('x');await modal.getByRole('button',{name:'Save'}).click();await modal.waitFor({state:'visible'});await p.keyboard.down('x');await p.keyboard.up('x');await same();await modal.getByRole('button',{name:'Cancel'}).click();await closed()
 // Held cross-key + window blur/outside actual xterm focus, then release.
 for(const [first,second] of [['Escape','Enter'],['Enter','Escape'],['Space','Escape'],['Escape','Space']]){
  await open();if(first==='Space'||first==='Enter')await modal.getByRole('button',{name:'Cancel'}).focus()
  await p.keyboard.down(first);await p.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.fixture.a.term.focus()});await p.keyboard.down(second);await p.keyboard.up(second);await p.keyboard.down(first);await modal.waitFor({state:'visible'});await p.keyboard.up(first);await title.focus();await p.keyboard.press('Escape');await closed();await same()
 }
 // Lost same-key release can be re-armed only by a fresh same physical stroke.
 await open();await p.keyboard.down('Escape');await p.evaluate(()=>window.dispatchEvent(new Event('blur')));const cdp=await p.context().newCDPSession(p)
 await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,autoRepeat:false});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await p.keyboard.up('Escape');await closed();await same()
 // Forced close cannot expose the held editing key to restored xterm.
 await open();await p.keyboard.down('Escape');await p.evaluate(()=>window.fixture.ref.close(null));await closed();await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('Escape');await p.keyboard.up('Escape');await same()
 await open();await command.focus();await p.keyboard.down('x');await p.evaluate(()=>window.fixture.ref.close(null));await closed();await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('x');await p.keyboard.up('x');await same()
 // Fresh terminal Escape is not globally suppressed after release.
 await p.keyboard.press('Escape');assert.deepEqual((await snap()).a,[27]);await p.evaluate(()=>{window.fixture.a.sent=[]});await same()
 // Actual open editor sees concurrent raw config change, refuses overwrite.
 await open();await command.fill('not saved');await p.evaluate(()=>window.fixture.config.store.terminal.quickCommands[1].commands[0].text='concurrent');await modal.getByRole('button',{name:'Save'}).click();await closed();await zero();const stale=await snap();assert.equal(stale.saves,0);assert.equal(stale.config[0].commands[0].text,'echo OLD');assert.equal(stale.config[1].commands[0].text,'concurrent');assert.match(stale.notices.at(-1),/changed while editing/);await p.evaluate(()=>window.fixture.config.store.terminal.quickCommands[1].commands[0].text='show state');await same()
 // Explicit approved draft, preserving untouched raw config entries and target isolation.
 await open();await title.fill('Updated');await command.fill('echo NEW');await modal.getByLabel('Append Enter').check();await same();await modal.getByRole('button',{name:'Save'}).click();await closed();await zero();const saved=await snap();assert.equal(saved.saves,1);assert.deepEqual(saved.config[0].commands[0],{title:'Updated',text:'echo NEW',appendCR:true});assert.deepEqual(saved.config[0].commands[1],initial.config[0].commands[1]);assert.deepEqual(saved.config[1],initial.config[1]);assert.deepEqual(saved.keys.filter(k=>!k.trusted),[{type:'keyup',key:'x',repeat:false,trusted:false}]);assert.ok(saved.keys.some(k=>k.type==='keydown'&&k.repeat&&k.key==='Enter'));assert.ok(saved.keys.some(k=>k.type==='keydown'&&k.repeat&&k.key==='Escape'));assert.ok(saved.keys.some(k=>k.type==='keyup'&&k.key==='Enter'))
 await p.reload();await p.waitForFunction(()=>window.ready);await zero();assert.equal((await snap()).config[0].commands[0].title,'Updated')
 const send=p.getByRole('button',{name:'Storage: Updated',exact:true});p.once('dialog',d=>d.dismiss());await send.click();await zero();assert.equal((await snap()).confirms[0].defaultId,0)
 p.once('dialog',d=>d.accept());await send.click();const final=await snap();assert.deepEqual(final.a,[...new TextEncoder().encode('echo NEW\r')]);assert.deepEqual(final.b,[]);assert.equal(final.confirms.length,2)
 // Direct Remove is a local draft, targeting the original title even if edited.
 await p.reload();await p.waitForFunction(()=>window.ready);await zero()
 const beforeRemove=await snap(), removeBox=modal.getByLabel('Remove this saved command')
 const removePencil=p.getByRole('button',{name:'Modify saved command: Storage: Updated',exact:true})
 const openRemove=async()=>{await removePencil.click();await modal.waitFor({state:'visible'});await removeBox.check();assert.match(await modal.innerText(),/Save will remove the original command:\s*Updated/);assert.equal(await title.isDisabled(),true)}
 const unchangedRemove=async()=>{await zero();const s=await snap();assert.equal(s.saves,0);assert.equal(s.confirms.length,0);assert.deepEqual(s.config,beforeRemove.config)}
 await p.locator('#offline').click();await openRemove();await unchangedRemove();await modal.getByRole('button',{name:'Cancel'}).click();await closed();await unchangedRemove()
 await openRemove();await removeBox.focus();await p.keyboard.press('Escape');await closed();await unchangedRemove()
 // Opening with held keys, stale browser focus and explicit pointer Save.
 await removePencil.focus();await p.keyboard.down('x');await p.keyboard.down('Enter');await modal.waitFor({state:'visible'});await p.keyboard.up('Enter');await removeBox.check();await modal.getByRole('button',{name:'Save'}).click();await modal.waitFor({state:'visible'})
 await p.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.fixture.a.term.focus()});await p.keyboard.down('x');await p.keyboard.up('x');await unchangedRemove();await modal.getByRole('button',{name:'Cancel'}).click();await closed();await unchangedRemove()
 // Checkbox held while forced destruction: orphan guard consumes its repeat.
 await openRemove();await removeBox.focus();await p.keyboard.down('Space');await p.evaluate(()=>window.fixture.ref.close(null));await closed();await p.evaluate(()=>window.fixture.b.term.focus());await p.keyboard.down('Space');await p.keyboard.up('Space');await unchangedRemove()
 // Concurrent raw config mutation prevents removal; no sibling is lost.
 await openRemove();await p.evaluate(()=>window.fixture.config.store.terminal.quickCommands[1].commands[0].text='new concurrent');await modal.getByRole('button',{name:'Save'}).click();await closed();await zero()
 const concurrentRemove=await snap();assert.equal(concurrentRemove.saves,0);assert.equal(concurrentRemove.config[0].commands[0].title,'Updated');assert.equal(concurrentRemove.config[1].commands[0].text,'new concurrent');assert.match(concurrentRemove.notices.at(-1),/changed while editing/)
 await p.evaluate(()=>window.fixture.config.store.terminal.quickCommands[1].commands[0].text='show state');await unchangedRemove()
 // Toggle intent off restores exact edit draft; intent alone never saves.
 await removePencil.click();await modal.waitFor({state:'visible'});await title.fill('not original');await removeBox.check();assert.match(await modal.innerText(),/Save will remove the original command:\s*Updated/);await removeBox.uncheck();assert.equal(await title.inputValue(),'not original');await unchangedRemove();await modal.getByRole('button',{name:'Cancel'}).click();await closed()
 // Explicit Save, only the exact original is removed; peer TX unchanged.
 await openRemove();await unchangedRemove();await modal.getByRole('button',{name:'Save'}).click();await closed();await zero()
 const removed=await snap(),expected=structuredClone(beforeRemove.config);expected[0].commands.splice(0,1);assert.equal(removed.saves,1);assert.deepEqual(removed.config,expected);assert.equal(removed.confirms.length,0);const removeTrustedEvents=removed.keys.filter(k=>k.trusted).length;assert.ok(removeTrustedEvents>=10);assert.ok(removed.keys.some(k=>k.trusted&&k.repeat&&k.key==='x'));assert.ok(removed.keys.some(k=>k.trusted&&k.repeat&&k.key===' '));assert.ok(removed.keys.some(k=>k.trusted&&k.type==='keyup'&&k.key==='Enter'))
 await p.reload();await p.waitForFunction(()=>window.ready);await zero();assert.deepEqual((await snap()).config,expected);assert.equal(await removePencil.count(),0)
 // Removing the last command preserves the explicitly configured group itself.
 await p.getByRole('button',{name:'Modify saved command: Inspect: Status',exact:true}).click();await modal.waitFor({state:'visible'});await removeBox.check();await modal.getByRole('button',{name:'Save'}).click();await closed();expected[1].commands=[];await zero();assert.deepEqual((await snap()).config,expected)
 // Remaining commands stay subject to explicit exact-target confirmation.
 const survivor=p.getByRole('button',{name:'Storage: Other',exact:true});p.once('dialog',d=>d.dismiss());await survivor.click();await zero();p.once('dialog',d=>d.accept());await survivor.click();assert.deepEqual((await snap()).a,[...new TextEncoder().encode('echo OTHER')]);assert.deepEqual((await snap()).b,[])

 // Multiline composer is local-only, nested in the guarded direct editor.
 await p.reload();await p.waitForFunction(()=>window.ready);await zero()
 const beforeMulti=await snap(),multiPencil=p.getByRole('button',{name:'Modify saved command: Storage: Other',exact:true})
 const startMulti=modal.getByRole('button',{name:'Compose multiline literal',exact:true}),discardMulti=modal.getByRole('button',{name:'Discard multiline draft',exact:true})
 const area=modal.getByLabel('Multiline literal text'),ending=modal.getByLabel('Line ending for every newline'),apply=modal.getByRole('button',{name:'Apply multiline to draft',exact:true})
 const multiSave=modal.getByRole('button',{name:'Save',exact:true}),multiCancel=modal.getByRole('button',{name:'Cancel',exact:true})
 const unchangedMulti=async()=>{await zero();const s=await snap();assert.equal(s.saves,0);assert.equal(s.confirms.length,0);assert.deepEqual(s.config,beforeMulti.config)}
 const openMulti=async()=>{await multiPencil.click();await modal.waitFor({state:'visible'});assert.equal(await command.inputValue(),'echo OTHER');await startMulti.click();await area.waitFor();assert.equal(await multiSave.isDisabled(),true);assert.equal(await apply.isDisabled(),true)}
 await p.locator('#offline').click();await openMulti();await area.focus();await p.keyboard.type('first');await p.keyboard.press('Enter');await p.keyboard.type('second');assert.equal(await area.inputValue(),'first\nsecond');assert.equal(await apply.isDisabled(),true)
 await ending.selectOption('lf');assert.equal(await apply.isDisabled(),false);await area.fill('first\n\tsecond');assert.equal(await apply.isDisabled(),true);await area.fill('first\nsecond')
 // Held real textarea key blocks Apply; after outside focus/blur repeat,
 // releasing it does not transmit or remove the local composer.
 await area.focus();await p.keyboard.down('x');await apply.click();await area.waitFor()
 await p.evaluate(()=>{window.dispatchEvent(new Event('blur'));window.fixture.a.term.focus()});await p.keyboard.down('x');await p.keyboard.up('x');await unchangedMulti()
 // Held Enter in the actual textarea may edit a newline but not discard
 // the draft or commit it via a simultaneous mouse click.
 await area.focus();await p.keyboard.down('Enter');await discardMulti.click();await area.waitFor();await p.keyboard.up('Enter');await discardMulti.click();await area.waitFor({state:'detached'});assert.equal(await command.inputValue(),'echo OTHER');await unchangedMulti()
 await multiCancel.click();await closed();await unchangedMulti()
 // Forced teardown while two local keys remain held never leaks to either
 // actual xterm; the next independent command stays unchanged.
 await openMulti();await ending.selectOption('cr');await area.fill('a\nb');await area.focus();await p.keyboard.down('x');await p.keyboard.down('Enter');await p.evaluate(()=>window.fixture.ref.close(null));await closed()
 await p.evaluate(()=>window.fixture.a.term.focus());await p.keyboard.down('Enter');await p.keyboard.up('Enter');await p.evaluate(()=>window.fixture.b.term.focus());await p.keyboard.down('x');await p.keyboard.up('x');await unchangedMulti()
 const multiline='echo literal \\n\n中文🙂\nlast\\\n',wire='echo literal \\n\r\n中文🙂\r\nlast\\\r\n'
 // Exact encoded and decoded preview, no implicit trailing Enter.
 await openMulti();await area.fill(multiline);await ending.selectOption('crlf')
 const draftPreview=modal.getByText('Decoded bytes as escaped text', {exact:true}).locator('..').locator('code')
 const storedPreview=modal.getByText('Stored escaped text',{exact:true}).locator('..').locator('code')
 const encoded=await storedPreview.innerText();assert.equal(JSON.parse(await draftPreview.innerText()),wire);assert.equal(await modal.getByText('Exact UTF-8 hex bytes',{exact:true}).locator('..').locator('code').innerText(),[...new TextEncoder().encode(wire)].map(b=>b.toString(16).padStart(2,'0').toUpperCase()).join(' '));assert.match(await modal.innerText(),new RegExp('4 lines · '+new TextEncoder().encode(wire).length+' UTF-8 bytes'))
 await unchangedMulti();await apply.click();await area.waitFor({state:'detached'});assert.equal(await command.inputValue(),encoded);assert.equal(await modal.getByLabel('Interpret escape sequences').isChecked(),true);assert.equal(await modal.getByLabel('Append Enter').isChecked(),false);await unchangedMulti()
 await multiCancel.click();await closed();await unchangedMulti()
 // Only explicit Apply+Save commits, existing concurrent config guard still
 // prevents replacing newer values.
 await openMulti();await area.fill(multiline);await ending.selectOption('crlf');await apply.click()
 await p.evaluate(()=>window.fixture.config.store.terminal.quickCommands[0].commands[0].text='concurrent replacement');await multiSave.click();await closed();await zero()
 const staleMulti=await snap();assert.equal(staleMulti.saves,0);assert.equal(staleMulti.config[0].commands[0].text,'concurrent replacement');assert.match(staleMulti.notices.at(-1),/changed while editing/)
 await p.evaluate(()=>window.fixture.config.store.terminal.quickCommands[0].commands[0].text='echo OTHER');await unchangedMulti()
 await openMulti();await area.fill(multiline);await ending.selectOption('crlf');await apply.click();await unchangedMulti();await multiSave.click();await closed();await zero()
 const multiSaved=await snap();assert.equal(multiSaved.saves,1);assert.deepEqual(multiSaved.config[0].commands[0],{title:'Other',text:encoded,appendCR:false,escaped:true});assert.deepEqual(multiSaved.config[1],beforeMulti.config[1]);assert.equal(multiSaved.confirms.length,0)
 const multilineTrustedEvents=multiSaved.keys.filter(k=>k.trusted).length;assert.ok(multilineTrustedEvents>=20)
 await p.reload();await p.waitForFunction(()=>window.ready);await zero();assert.deepEqual((await snap()).config,multiSaved.config)
 await p.locator('#a').click();p.once('dialog',d=>d.dismiss());await survivor.click();await zero()
 const mc=(await snap()).confirms[0];assert.equal(mc.defaultId,0);assert.match(mc.message,/interpreted escape sequence/);assert.ok(mc.detail.includes(JSON.stringify(wire)));assert.ok(mc.detail.includes('a.invalid:22'))
 p.once('dialog',d=>d.accept());await survivor.click();const multiFinal=await snap();assert.deepEqual(multiFinal.a,[...new TextEncoder().encode(wire)]);assert.deepEqual(multiFinal.b,[]);assert.equal(multiFinal.confirms.length,2)
 assert.deepEqual(errors,[]);console.log(JSON.stringify({pass:true,multilineLocalDraft:true,multilineHeldOutsideZero:true,multilineForcedCloseZero:true,multilineStaleRejected:true,multilinePersists:true,multilineTrustedEvents,multilineExactBytes:multiFinal.a,multilineOtherPeer:multiFinal.b,removeDraftCancel:true,removeHeldOutsideZero:true,removeForcedCloseZero:true,removeStaleRejected:true,removePersists:true,emptyGroupPreserved:true,removeTrustedEvents,heldCopyZero:true,offlineEdit:true,heldMouseCancel:true,crossBlurOutside:true,sameKeyRecovery:true,forcedCloseGuard:true,seededOpenerGuard:true,pencilAllKeysTransferred:true,pencilOutsideFreshNative:true,failedOpenRetainsOwnership:true,syntheticReleaseRejected:true,trustedEvents:saved.keys.filter(k=>k.trusted).length,persisted:true,explicitBytes:final.a,otherPeer:final.b}))
}finally{if(browser)await browser.close();if(server)await new Promise(r=>server.close(r));rmSync(temp,{recursive:true,force:true})}
