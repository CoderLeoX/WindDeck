// Actual QuickBar editor template/classes and toolbar confirmation path in Angular Chromium.
// This uses a browser-native confirmation and synthetic SSH/Serial byte sinks, not Electron or physical COM.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const executable=process.env.CHROMIUM_EXECUTABLE
assert.ok(executable,'Set CHROMIUM_EXECUTABLE')
function classBody(path,name){
 const tree=ts.createSourceFile(path,read(path),ts.ScriptTarget.Latest,true)
 const cls=tree.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(tree)===name)
 assert.ok(cls)
 const withoutDecorators=cls.getText(tree).slice(cls.getText(tree).indexOf('export class')).replace(/^export /,'')
 return ts.transpileModule(withoutDecorators,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
}
const editor=classBody('tabby-terminal/src/components/quickBarEditorModal.component.ts','QuickBarEditorModalComponent')
const toolbar=classBody('tabby-terminal/src/components/terminalToolbar.component.ts','TerminalToolbarComponent')
const appSrc=ts.createSourceFile('app.service.ts',read('tabby-core/src/services/app.service.ts'),ts.ScriptTarget.Latest,true)
const appCls=appSrc.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='AppService')
const focusHook=appCls.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(appSrc).startsWith('hostWindow.windowFocused$.subscribe')).getText(appSrc)
const frontendSrc=ts.createSourceFile('xtermFrontend.ts',read('tabby-terminal/src/frontends/xtermFrontend.ts'),ts.ScriptTarget.Latest,true)
const frontendCls=frontendSrc.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const focusMethod=frontendCls.members.find(x=>x.name?.getText(frontendSrc)==='focus').getText(frontendSrc)
const frontendFocus=ts.transpileModule('class ActualFrontend{'+focusMethod+'}',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const hotkeysSrc=ts.createSourceFile('hotkeys.service.ts',read('tabby-core/src/services/hotkeys.service.ts'),ts.ScriptTarget.Latest,true)
const hotkeysCls=hotkeysSrc.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='HotkeysService')
const hotkeysGetter=hotkeysCls.members.find(x=>x.name?.getText(hotkeysSrc)==='hotkey$').getText(hotkeysSrc)
const hotkeysBody=ts.transpileModule('class ActualHotkeys{'+hotkeysGetter+'}',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const provider=classBody('tabby-terminal/src/services/workspaceQuickBar.service.ts','TerminalWorkspaceQuickBar')
const workbenchPug=read('tabby-core/src/components/appRoot.component.pug')
const groupPanel=pug.render(workbenchPug.slice(workbenchPug.indexOf('.workspace-quickbar-panel('),workbenchPug.indexOf('footer.workspace-session-status')),{doctype:'html'})
const template=pug.render(read('tabby-terminal/src/components/quickBarEditorModal.component.pug'))
const temp=mkdtempSync(join(tmpdir(),'winddeck-quickbar-'))
const entry=join(temp,'entry.mjs'),out=join(temp,'out.js')
writeFileSync(entry,`
import 'zone.js';import '@angular/compiler';
import {Component,Pipe,CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';import {CommonModule} from '@angular/common';
import {FormsModule} from '@angular/forms';import {Subject,filter} from 'rxjs';import {bootstrapApplication} from '@angular/platform-browser';
import {composeQuickBarSequence,parseEditableQuickCommandGroups,parseQuickBarGroupTransfer,serializeQuickBarGroupTransfer,QUICKBAR_GROUP_TRANSFER_LIMIT,captureQuickCommandTarget,matchingQuickCommand,normalizeQuickCommands,quickCommandPayload,quickCommandPreview,quickCommandTargetLabel} from ${JSON.stringify(resolve(root,'tabby-terminal/src/quickCommands.ts'))};
const Input=()=>()=>{};const HostListener=()=>()=>{};
${editor}
${toolbar}
class Translate{transform(x){return x}};Pipe({name:'translate',standalone:true})(Translate)
class Event{listeners=new Set();subscribe(fn){this.listeners.add(fn);return{unsubscribe:()=>this.listeners.delete(fn)}}emit(){this.listeners.forEach(fn=>fn())}}
class BaseTerminalTabComponent{
 constructor(type){this.profile={type,name:type+'-test'};this.displayTitle=type;this.session={open:true};this.canSendQuickCommand=true;this.quickCommandEndpoint=type==='ssh'?'SSH configured destination at shell creation: local.invalid:22':'Serial open port: COMTEST';this.sent=[];this.blurred$=new Event();this.sessionChanged$=new Event();this.destroyed$=new Event()}
 sendInput(s){this.sent.push(...new TextEncoder().encode(s))}
}
class SplitTabComponent{}
class WorkspaceQuickBarProvider{}
${provider}
${frontendFocus}
${hotkeysBody}
class Fixture extends QuickBarEditorModalComponent{
 constructor(){
   super({close:groups=>{this.saved=groups;localStorage.setItem("quickbar-fixture",JSON.stringify(groups));this.config.store.terminal.quickCommands=groups;this.config.changed$.emit()},dismiss:()=>{this.cancelled++}});
   this.cancelled=0;this.saved=[];this.events=[];this.confirmations=[];this.notices=[];
   this.a=new BaseTerminalTabComponent('ssh');this.b=new BaseTerminalTabComponent('serial');this.app={activeTab:this.a,tabs:[this.a,this.b],activeTabChange$:new Event()};
   this.config={changed$:new Event(),store:{commandBlacklist:[],terminal:{quickCommands:[],showQuickBarPanel:true}}};this.showWorkbench=true;this.workspaceFocusLayout=false;
   this.tool=new TerminalToolbarComponent(this.app,this.config,{active:false},
     {showMessageBox:async options=>{this.confirmations.push(options);const answer=window.confirm(options.message+'\\n'+options.detail);if(this.invalidate){this.a.session={open:true};this.a.sessionChanged$.emit();this.invalidate=false}return {response:answer?1:0}}},
     {instant:x=>x},{notice:x=>this.notices.push(x),error:x=>this.notices.push(x)});
   this.tool.tab=this.a;this.tool.ngOnInit();this.quickBarProvider=new TerminalWorkspaceQuickBar(this.app,this.config);this.groups=[{title:'Group 1',commands:[{title:'Control',text:'\\\\x03',appendCR:false},{title:'Literal',text:'\\\\x03',appendCR:false}]},{title:'Group 2',commands:[{title:'Other',text:'echo OTHER',appendCR:false}]}];
   const persisted=JSON.parse(localStorage.getItem('quickbar-fixture')||'null');if(persisted){this.saved=persisted;this.config.store.terminal.quickCommands=persisted;this.groups=parseEditableQuickCommandGroups(persisted);this.config.changed$.emit()}
   document.addEventListener('click',e=>this.events.push(e.isTrusted));this.changes=[];document.addEventListener('change',e=>{if(e.target.matches('.quickbar-group-filter'))this.changes.push(e.isTrusted)});
   this.focusEmits=0;this.terminalFocuses=0;this.keyTx=[];this.globalTx=[];this.trustedKeys=[];
   this.hk=new ActualHotkeys();this.hk._hotkey=new Subject();this.hk.hotkey$.subscribe(id=>this.globalTx.push(id));
   document.addEventListener('keydown',e=>{
     const id=e.ctrlKey&&e.key==='c'?'copy':e.ctrlKey&&e.key==='v'?'paste':e.ctrlKey&&e.key==='Backspace'?'delete-previous-word':e.key==='Home'?'home':e.key==='End'?'end':null;
     if(id){this.trustedKeys.push(e.isTrusted);this.hk._hotkey.next(id)}
   });
   this.frontend=new ActualFrontend();
   this.frontend.xterm={get textarea(){return document.querySelector('.xterm-helper-textarea')},focus:()=>{this.terminalFocuses++;document.querySelector('.xterm-helper-textarea').focus()}};
   this._activeTab={emitFocused:()=>{this.focusEmits++;this.frontend.focus()}};
   const hostWindow={windowFocused$:{subscribe:fn=>{this.windowFocus=fn}}};
   ${focusHook}
   window.fixture=this;
 }
 onTerminalKey(e){this.keyTx.push(e.key)}
 trackQuickBarIndex(i){return i}
 activateQuickBarItem(item){return this.quickBarProvider.activate(item)}
 send(i){return this.tool.openQuickBar(this.tool.quickCommands[i])}
}
Component({selector:'quickbar-fixture',standalone:true,imports:[CommonModule,FormsModule,Translate],schemas:[CUSTOM_ELEMENTS_SCHEMA],template:${JSON.stringify("<ngb-modal-window>"+template+"</ngb-modal-window>"+groupPanel)}+'<textarea class="xterm-helper-textarea" aria-label="Terminal sink" (keydown)="onTerminalKey($event)"></textarea><button id="send0" (click)="send(0)">Activate first</button><button id="send1" (click)="send(1)">Activate second</button>'})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`)
let browser,server
try{
 await build({entryPoints:[entry],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
 server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end('<!DOCTYPE html><meta charset="utf-8"><quickbar-fixture></quickbar-fixture><script src="/app.js"></script>')}})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1000,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.fixture)
 const snap=()=>page.evaluate(()=>({saved:window.fixture.saved,a:window.fixture.a.sent,b:window.fixture.b.sent,c:window.fixture.confirmations,events:window.fixture.events,notices:window.fixture.notices,changes:window.fixture.changes,keyTx:window.fixture.keyTx,focusEmits:window.fixture.focusEmits,terminalFocuses:window.fixture.terminalFocuses,globalTx:window.fixture.globalTx,trustedKeys:window.fixture.trustedKeys}))
 await page.getByRole('button',{name:'Export group'}).first().click()
 const exportBox=page.getByLabel('Exported group JSON (copy manually)')
 const original=JSON.parse(await exportBox.inputValue())
 assert.equal(original.kind,'winddeck.quickbar.group');assert.equal(original.group.title,'Group 1')
 assert.equal(original.group.commands.length,2);assert.equal(await exportBox.evaluate(e=>e.readOnly),true)
 await exportBox.focus();await page.evaluate(()=>{window.fixture.frontend.focus();window.fixture.windowFocus()})
 await page.waitForTimeout(35);assert.equal(await exportBox.evaluate(e=>document.activeElement===e),true)
 await exportBox.press('Control+a');await exportBox.press('Control+c');assert.deepEqual((await snap()).globalTx,[])
 await page.getByRole('button',{name:'Import group'}).click()
 const importBox=page.getByLabel('QuickBar group JSON')
 await importBox.fill(JSON.stringify(original))
 await importBox.focus();await page.evaluate(()=>{window.fixture.frontend.focus();window.fixture.windowFocus()})
 await page.waitForTimeout(35);assert.equal(await importBox.evaluate(e=>document.activeElement===e),true)
 await importBox.press('Home');await importBox.press('End');assert.deepEqual((await snap()).globalTx,[]);assert.ok((await snap()).trustedKeys.every(Boolean))
 await page.getByRole('button',{name:'Add to draft'}).click()
 assert.match(await page.locator('.text-danger').innerText(),/already exists/)
 original.group.title='Imported';original.group.commands[0].escaped=true
 await importBox.fill(JSON.stringify(original))
 await page.getByRole('button',{name:'Add to draft'}).click()
 assert.equal(await page.evaluate(()=>window.fixture.groups[2].title),'Imported')
 assert.deepEqual((await snap()).saved,[]);assert.deepEqual((await snap()).a,[]);assert.deepEqual((await snap()).b,[])
 await page.getByRole('button',{name:'Hide export'}).click()
 // Draft import is discarded on Cancel. A fresh editor rehydrates the original detached config.
 await page.getByRole('button',{name:'Cancel',exact:true}).last().click()
 assert.deepEqual((await snap()).saved,[]);assert.equal(await page.evaluate(()=>window.fixture.cancelled),1)
 await page.evaluate(()=>{window.fixture.groups=window.fixture.groups.slice(0,2);window.fixture.focusEmits=0})
 await page.getByLabel('Interpret escape sequences').first().check()
 assert.match(await page.locator('code').first().innerText(),/\\u0003/)
 await page.getByRole('button',{name:'Move group down'}).first().click()
 await page.getByRole('button',{name:'Move group up'}).last().click()
 await page.getByRole('button',{name:'Save',exact:true}).click()
 assert.equal((await snap()).saved[0].commands[0].escaped,true)
 assert.equal((await snap()).saved[0].commands[1].escaped,undefined)
 page.once('dialog',async d=>{assert.match(d.message(),/\\u0003/);assert.match(d.message(),/local.invalid:22/);await d.dismiss()})
 await page.locator('#send0').click();assert.deepEqual((await snap()).a,[]);assert.equal((await snap()).c[0].defaultId,0);assert.equal((await snap()).c[0].cancelId,0)
 page.once('dialog',d=>d.accept());await page.locator('#send0').click();assert.deepEqual((await snap()).a,[3])
 page.once('dialog',d=>d.accept());await page.locator('#send1').click();assert.deepEqual((await snap()).a,[3,92,120,48,51])
 await page.evaluate(()=>window.fixture.invalidate=true)
 page.once('dialog',d=>d.accept());await page.locator('#send0').click();const final=await snap()
 assert.deepEqual(final.a,[3,92,120,48,51]);assert.deepEqual(final.b,[]);assert.equal(final.notices.length,1)
 const group=page.getByLabel('Show command group')
 assert.equal(await group.inputValue(),'')
 await group.focus()
 await page.evaluate(()=>{window.fixture.frontend.focus();window.fixture.windowFocus()})
 await page.waitForTimeout(35)
 assert.equal(await group.evaluate(e=>document.activeElement===e),true)
 assert.equal((await snap()).focusEmits,0);assert.equal((await snap()).terminalFocuses,0)
 await group.press('End');await group.press('Enter')
 await page.waitForFunction(()=>window.fixture.quickBarProvider.selectedGroup==='Group 2')
 assert.equal(await page.getByRole('button',{name:'Group 1: Control',exact:true}).count(),0)
 assert.equal(await page.getByRole('button',{name:'Group 2: Other',exact:true}).count(),1)
 assert.deepEqual((await snap()).a,[3,92,120,48,51]);assert.deepEqual((await snap()).b,[])
 await group.focus();await group.press('Home');await group.press('Enter')
 await page.waitForFunction(()=>window.fixture.quickBarProvider.selectedGroup===null)
 assert.equal(await page.getByRole('button',{name:'Group 1: Control',exact:true}).count(),1)
 assert.ok((await snap()).changes.length>=2&&(await snap()).changes.every(Boolean))
 assert.deepEqual((await snap()).keyTx,[]);assert.deepEqual((await snap()).globalTx,[])
 await page.getByLabel('Terminal sink').click()
 await page.evaluate(()=>window.fixture.windowFocus())
 await page.waitForFunction(()=>window.fixture.terminalFocuses===1)
 await page.keyboard.press('Escape');await page.keyboard.press('Home')
 assert.deepEqual((await snap()).keyTx,['Escape','Home']);assert.deepEqual((await snap()).globalTx,['home'])
 assert.deepEqual((await snap()).a,[3,92,120,48,51]);assert.deepEqual((await snap()).b,[])
 assert.ok(final.events.length>=8&&final.events.every(Boolean));assert.deepEqual(errors,[])
 // Import a fresh command, Save and reload browser storage. Transfer itself never sends.
 await page.getByRole('button',{name:'Import group'}).click()
 await page.getByLabel('QuickBar group JSON').fill(JSON.stringify(original))
 await page.getByRole('button',{name:'Add to draft'}).click()
 assert.equal((await snap()).saved.length,2);assert.deepEqual((await snap()).a,[3,92,120,48,51])
 await page.getByRole('button',{name:'Save',exact:true}).click()
 assert.equal((await snap()).saved[2].title,'Imported')
 await page.reload();await page.waitForFunction(()=>window.fixture)
 assert.equal((await snap()).saved[2].title,'Imported');assert.deepEqual((await snap()).a,[]);assert.deepEqual((await snap()).b,[])
 const importedButton=page.getByRole('button',{name:'Imported: Control',exact:true})
 page.once('dialog',d=>d.dismiss());await importedButton.click()
 assert.deepEqual((await snap()).a,[])
 page.once('dialog',d=>d.accept());await importedButton.click()
 assert.deepEqual((await snap()).a,[3]);assert.deepEqual((await snap()).b,[])
 assert.deepEqual(errors,[])
 // OneKey authoring through the real detached editor: no execution until
 // Save + existing single-target confirmation. Old group rows stay identical.
 const beforeBurst=(await snap()).saved,oldTX=(await snap()).a
 await page.getByRole('button',{name:'Add group',exact:true}).click()
 const card=page.locator('.card.mb-3').last()
 await card.getByLabel('Group name').fill('Board sequence')
 const compose=card.getByRole('button',{name:'Create one-key sequence'})
 assert.equal(await compose.isDisabled(),true)
 for(const [title,text] of [['Command A','echo literal'],['Command B','中文🙂']]){
   await card.getByRole('button',{name:'Add command'}).click()
   await card.getByLabel('Command name').last().fill(title)
   await card.getByLabel('Command text (single line)').last().fill(text)
   await card.getByLabel('Append Enter').last().check()
 }
 assert.equal(await compose.isEnabled(),true)
 await compose.click()
 assert.equal(await compose.isDisabled(),true)
 const wire='echo literal\r中文🙂\r'
 assert.ok((await card.locator('code').last().innerText()).includes(JSON.stringify(wire)))
 assert.deepEqual((await snap()).saved,beforeBurst);assert.deepEqual((await snap()).a,oldTX);assert.deepEqual((await snap()).b,[])
 await page.getByRole('button',{name:'Save',exact:true}).click()
 const afterBurst=(await snap()).saved
 assert.deepEqual(afterBurst.slice(0,beforeBurst.length),beforeBurst)
 assert.deepEqual(afterBurst.at(-1).commands.slice(0,2),[{title:'Command A',text:'echo literal',appendCR:true},{title:'Command B',text:'中文🙂',appendCR:true}])
 assert.equal(afterBurst.at(-1).commands[2].escaped,true)
 assert.deepEqual((await snap()).a,oldTX)
 const launchBurst=page.getByRole('button',{name:'Board sequence: One-key sequence',exact:true})
 page.once('dialog',async d=>{assert.ok(d.message().includes(JSON.stringify(wire)));assert.match(d.message(),/no waiting for prompts/);await d.dismiss()});await launchBurst.click();assert.deepEqual((await snap()).a,oldTX)
 await page.evaluate(()=>window.fixture.invalidate=true)
 page.once('dialog',d=>d.accept());await launchBurst.click();assert.deepEqual((await snap()).a,oldTX)
 page.once('dialog',d=>d.accept());await launchBurst.click()
 assert.deepEqual((await snap()).a,[...oldTX,...Buffer.from(wire,'utf8')]);assert.deepEqual((await snap()).b,[])
 assert.deepEqual(errors,[])
 console.log('QUICKBAR_ONEKEY_PASS: trusted group authoring, exact wire preview, no TX until Save+Send, cancel/reconnect zero TX and UTF-8+Enter exact single target')
 console.log('QuickBar Angular Chromium trusted editor/reorder/native confirm/group keys, zero unintended TX', {clicks:final.events.length, groupChanges:2, focusPreserved:true, importedGroupReload:true})
}finally{
 await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})
}
