// Real Angular JIT template, production SFTP methods, and real Chromium trusted
// keyboard events. Transport/FS are deterministic synthetic adapters; never
// connects to an SSH endpoint or serial device.
// Run alongside normal source dependencies with test-only esbuild@0.25.0 and
// playwright-core@1.58.1. CHROMIUM_EXECUTABLE points at a local Chromium.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import pug from 'pug'
import ts from 'typescript'
import { chromium } from 'playwright-core'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = p => readFileSync(new URL('../'+p, import.meta.url), 'utf8')
const source = read('src/components/sftpPanel.component.ts')
const template = pug.render(read('src/components/sftpPanel.component.pug').replace(/!\{require\([^\n]+\)\}/g, ''))
const deco = source.match(/@Component\((\{[\s\S]*?\})\)\s*export class/)[1]
    .replace("templateUrl: './sftpPanel.component.pug'", 'template: '+JSON.stringify(template))
    .replace("styleUrls: ['./sftpPanel.component.scss'],", '')
const body = source.slice(source.indexOf('export class SFTPPanelComponent'))
    .replace('export class','class').replace(/@(?:Input|Output)\(\)\s*/g,'')
// Reuse real HotkeysService, the actual SSH/base subscriptions and
// xterm input routing, not a reimplementation of the terminal TX decision.
const rootRead=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8')
const syntax=p=>ts.createSourceFile(p,rootRead(p),ts.ScriptTarget.Latest,true)
const cls=(a,name)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===name)
const serviceSource=syntax('tabby-core/src/services/hotkeys.service.ts')
let hotkeyService=cls(serviceSource,'HotkeysService').getText(serviceSource)
    .replace(/^@Injectable[^\n]+\n/,'').replace('export class','class').replace(/@Inject\(HotkeyProvider\)\s*/g,'')
if(process.env.EXPECT_UNGUARDED){
 const before=hotkeyService;
 hotkeyService=hotkeyService.replace(/if \(document\.activeElement\?\.closest\('sftp-panel'\) && \[([\s\S]*?)\]\.includes\(hotkey\)\) return false/,'')
 assert.notEqual(hotkeyService,before,'negative control failed to remove focused-SFTP action guard')
}
const hotkeyUtil=rootRead('tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')
const method=(a,c,name)=>c.members.find(m=>m.name?.getText(a)===name)
const methods=(p,c,names)=>{const a=syntax(p),k=cls(a,c);return names.map(n=>method(a,k,n).getText(a)).join('\n')}
const sshSyntax=syntax('tabby-ssh/src/components/sshTab.component.ts')
const sshHotkey=method(sshSyntax,cls(sshSyntax,'SSHTabComponent'),'ngOnInit').body.statements.find(x=>x.getText(sshSyntax).includes('this.hotkeys.hotkey$')).getText(sshSyntax)
const baseSyntax=syntax('tabby-terminal/src/api/baseTerminalTab.component.ts')
const baseCtor=cls(baseSyntax,'BaseTerminalTabComponent').members.find(m=>ts.isConstructorDeclaration(m))
const baseHotkey=baseCtor.body.statements.find(x=>x.getText(baseSyntax).includes('this.hotkeys.hotkey$')).getText(baseSyntax)
const baseMethods=methods('tabby-terminal/src/api/baseTerminalTab.component.ts','BaseTerminalTabComponent',['sendInput','sendNavigationHotkey','forEachFocusedTerminalPane'])
const inputMethods=methods('tabby-terminal/src/frontends/frontend.ts','Frontend',['input$','emitNavigationHotkey'])
const broadcastMethods=methods('tabby-terminal/src/services/multifocus.service.ts','MultifocusService',['start','cancel'])
const x=syntax('tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const editSyntax=syntax('tabby-electron/src/sftpContextMenu.ts')
const editProvide=method(editSyntax,cls(editSyntax,'EditSFTPContextMenu'),'provide').getText(editSyntax)
const fixture = `
import 'zone.js';
import '@angular/compiler';
import { Component, NgModule, EventEmitter, Pipe } from '@angular/core';
import { BrowserModule } from '@angular/platform-browser';
import { FormsModule } from '@angular/forms';
import { platformBrowserDynamic } from '@angular/platform-browser-dynamic';
import { Terminal } from '@xterm/xterm';
import { Subject, filter } from 'rxjs';
const C={S_IFDIR:16384,S_IRUSR:256,S_IWUSR:128,S_IXUSR:64,S_IRGRP:32,S_IWGRP:16,S_IXGRP:8,S_IROTH:4,S_IWOTH:2,S_IXOTH:1}
const path={dirname:p=>p==='/'?'/':p.slice(0,p.lastIndexOf('/'))||'/',basename:p=>p.split('/').at(-1),join:(...p)=>p.join('/').replace(/\\/+/g,'/'),resolve:(...p)=>p.join('/')}
const clipboard=[],reads=[],localReads=[],errors=[],tx=[],siblingTx=[],globalKeys=[],matched=[],rawMatched=[];
const process={platform:'win32'}, deprecate=f=>f, Platform={Web:'web',Windows:'windows',Linux:'linux',macOS:'macOS'};
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'];
${hotkeyUtil}
${hotkeyService}
const bindings={home:['Home','F6'],end:['End'], 'ctrl-c':['Ctrl-C'],'previous-word':['Ctrl-Left'],'next-word':['Ctrl-Right'],'delete-line':['Ctrl-Shift-Backspace'],'delete-previous-word':['Ctrl-Backspace'],'delete-next-word':['Ctrl-Delete'],'insert-new-line':['Alt-Shift-Enter'],paste:['F7'],clear:['F8'],copy:['F9'],'toggle-fullscreen':['F11'],'workspace-focus-layout':['Alt-Enter']};
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:bindings}};
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows});
hotkeys.hotkey$.subscribe(id=>matched.push(id));hotkeys.unfilteredHotkey$.subscribe(id=>rawMatched.push(id))
class Buffer extends Uint8Array{static from(s){return new Buffer(typeof s==='string'?new TextEncoder().encode(s):s)}}
class FrontendInput{input=new Subject();logBrowseMode=false;${inputMethods}}
class Pane{frontendIsReady=true;logBrowseMode=false;config={store:{terminal:{scrollOnInput:false}}};${baseMethods} initBase(){${baseHotkey}}}
const BaseTerminalTabComponent=Pane;
class SSHFixture extends Pane{init(){${sshHotkey}}}
class SplitTabComponent{_allFocusMode=false;layout(){}getAllTabs(){return [pane,sibling]}}
class MultifocusFixture{inputSubscription=null;currentTab=null;warningElement=document.createElement('div');${broadcastMethods}}
const multifocus=new MultifocusFixture();
const peer=(target,active)=>Object.assign(new SSHFixture(),{hostApp:{platform:Platform.Windows},hasFocus:active,hotkeys,subscribeUntilDestroyed(o,f){o.subscribe(f)},session:{feedFromTerminal(data){target.push(...data)}}})
const pane=peer(tx,true),sibling=peer(siblingTx,false);pane.initBase();pane.init();sibling.initBase();sibling.init();

const file=(p,name,isDirectory=false)=>({name,isDirectory,isSymlink:false,fullPath:p==='/'?p+name:p+'/'+name,mode:420,size:12,modified:new Date(0)})
let clipboardRows=false;const names=p=>p==='/'?[file('/','a',true),file('/','b',true),file('/','top.txt'),...(clipboardRows?[file('/',"file with 'quotes.txt"),file('/','unsafe\\npath')]:[])]:p==='/a'?[file('/a','child',true),file('/a','a.txt')]:p==='/b'?[file('/b','b.txt')]:p==='/slow'?[file('/slow','slow.txt')]:[file(p,'child.txt')]
let releaseSlow;
const sftp={readdir:async p=>{
 reads.push(p);
 if(p==='/denied')throw Error('denied');
 if(p==='/slow')await new Promise(r=>{releaseSlow=r});
 return names(p);
}};
const fixtureSession={open:true,openSFTP:async()=>sftp};
const platform={supportsLocalFileBrowser:true,listLocalFiles:async (p,id)=>{
 localReads.push([p,id??null]);const dir=p==='L:/root'?{name:'child',isDirectory:true,fullPath:'L:/root/child',identity:'child-id'}:null;
 return {path:p,parent:p==='L:/root/child'?'L:/root':null,identity:p==='L:/root'?'root-id':'child-id',entries:[...(dir?[dir]:[]),{name:'local.txt',isDirectory:false,fullPath:p+'/local.txt',identity:'file-id',size:7}]}
},pickDirectory:async()=>null,openExternal:()=>{},setClipboard:c=>clipboard.push(c.text),
 popupContextMenu:items=>{
  document.querySelector('#fixture-context-menu')?.remove();const menu=document.createElement('div');menu.id='fixture-context-menu'
  for(const item of items){const b=document.createElement('button');b.textContent=item.label;b.onclick=()=>{menu.remove();void item.run()};menu.append(b)}
  document.body.appendChild(menu)
 }};const CommandLocation={SFTPItemMenu:'sftp-item-menu'}
 const contextProvider={translate:{instant:x=>x},${editProvide}}

const modal={open(){throw Error('unrequested modal')}}, notifications={error:e=>errors.push(e),notice:()=>{}};
${body}
class TestPanel extends SFTPPanelComponent {
 constructor(){super(modal,notifications,platform,{buildContextMenu:async contexts=>contextProvider.provide(contexts[0])});this.session=fixtureSession;this.cwdDetectionAvailable=true;window.panel=this}
}
Component(${deco})(TestPanel);
class FormatPipe { transform(v){return String(v)} }
Pipe({name:'filesize'})(FormatPipe);
class DatePipe { transform(v){return String(v)} }
Pipe({name:'tabbyDate'})(DatePipe);
class AppModule {}
NgModule({imports:[BrowserModule,FormsModule],declarations:[TestPanel,FormatPipe,DatePipe],bootstrap:[TestPanel]})(AppModule);
const term=new Terminal({cols:80,rows:8});term.open(document.querySelector('#term'));
const frontend=Object.assign(new FrontendInput(),{xterm:term,getSelection:()=>term.getSelection(),hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,profileType:'ssh',isAlternateScreenActive:()=>term.buffer.active.type==='alternate'});
pane.frontend=frontend;frontend.input$.subscribe(data=>pane.sendInput(data));term.onData(s=>frontend.input.next(Buffer.from(s)));
(function(){const keyboardEventHandler=${keyboard};this.xterm.attachCustomKeyEventHandler(${action})}).call(frontend)
pane.parent=new SplitTabComponent();multifocus.start(pane,[pane,sibling]);
window.stopBroadcast=()=>multifocus.cancel();
window.startBroadcast=()=>multifocus.start(pane,[pane,sibling]);

document.addEventListener('keydown',e=>{if(!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&(e.key==='F5'||e.key==='Backspace'||e.altKey&&['Enter','ArrowLeft','ArrowRight','d','D'].includes(e.key)))globalKeys.push({key:e.key,alt:e.altKey,target:e.target?.tagName,trusted:e.isTrusted})});
window.addClipboardRows=()=>{clipboardRows=true;return window.panel.refreshRemote()};
window.state=()=>({clipboard:[...clipboard],reads:[...reads],localReads:[...localReads],errors:[...errors],tx:[...tx],siblingTx:[...siblingTx],matched:[...matched],rawMatched:[...rawMatched],globalKeys:[...globalKeys],path:window.panel?.path,back:window.panel?.canGoBack,forward:window.panel?.canGoForward,active:document.activeElement?.getAttribute('aria-label')??document.activeElement?.textContent?.trim()?.slice(0,40),editing:window.panel?.editingPath,local:window.panel?.localListing?.path});
window.release=()=>releaseSlow?.();window.termFocus=()=>term.focus();
window.clearWitness=()=>{globalKeys.splice(0);tx.splice(0);siblingTx.splice(0);matched.splice(0);rawMatched.splice(0)};
window.trusted=[];for(const name of ['keydown','keyup'])document.querySelector('sftp-panel').addEventListener(name,e=>window.trusted.push({type:name,key:e.key,trusted:e.isTrusted}),true);
platformBrowserDynamic().bootstrapModule(AppModule).then(()=>window.ready=true);
`
const bundle = await build({stdin:{contents:fixture,resolveDir:root,loader:'ts'},bundle:true,write:false,platform:'browser',target:'es2016',format:'iife',logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'}})
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE??'/usr/bin/chromium',headless:true,args:['--no-sandbox']})
try {
 const page=await browser.newPage({viewport:{width:1280,height:800}})
 page.setDefaultTimeout(8000); const failures=[];page.on('console',m=>{if(m.type()==='error')console.error(m.text())});page.on('pageerror',e=>{failures.push(e.message);console.error(e.stack)})
 await page.route('http://127.0.0.1:18765/**', route=>route.fulfill({contentType:'text/html',body:'<style>sftp-panel{display:block}.body,.local-pane{min-height:50px;display:block}.list-group-item{display:block}#term{height:200px}</style><app-root></app-root><sftp-panel></sftp-panel><div id="term"></div>'}))
 await page.goto('http://127.0.0.1:18765/')
 await page.addScriptTag({content:bundle.outputFiles[0].text})
 await page.waitForFunction(()=>window.ready&&window.panel?.fileList?.length)
 const state=()=>page.evaluate(()=>window.state())
 const expect=async (p,reads)=>{await page.waitForFunction(([path,n])=>window.panel.path===path&&window.panel.fileList!==null&&window.state().reads.length===n,[p,reads]);const s=await state();assert.equal(s.path,p);assert.equal(s.reads.length,reads);assert.deepEqual(s.tx,[]);assert.deepEqual(s.siblingTx,[]);assert.deepEqual(s.globalKeys,[]);return s}
 const press=async key=>{await page.keyboard.press(key);await page.waitForTimeout(50)}
 const remoteRow=name=>page.locator('sftp-panel .body .list-group-item').filter({has:page.getByText(name,{exact:true})}).first()
 const body=page.locator('sftp-panel .body')
 if(process.env.EXPECT_UNGUARDED){
  await remoteRow('top.txt').focus();await press('F6');await press('Control+c')
  const bad=await state();assert.deepEqual(bad.tx,[27,79,72,3]);assert.deepEqual(bad.siblingTx,bad.tx)
  console.log(JSON.stringify({negativeControl:true,primaryTx:bad.tx,siblingTx:bad.siblingTx,matched:bad.matched}))
 }else{
 const results=[]
 await body.focus();await press('Alt+ArrowLeft');await press('Alt+ArrowRight');await expect('/',1)
 await remoteRow('a').focus(); await press('Enter');results.push(['enter directory',await expect('/a',2)])
 await press('Alt+ArrowLeft');results.push(['back',await expect('/',3)])
 await press('Alt+ArrowRight');results.push(['forward',await expect('/a',4)])
 await press('Backspace');results.push(['up',await expect('/',5)])
 await press('Backspace');results.push(['disabled up at root',await expect('/',5)])
 await page.keyboard.down('F5');await page.keyboard.down('F5');await page.keyboard.up('F5')
 results.push(['refresh (held key once)',await expect('/',6)])
 await remoteRow('top.txt').focus()
 await press('Home');assert.match((await state()).active,/Open folder a/)
 await press('End');assert.equal((await state()).active,'top.txt')
 // Actual action IDs include user remaps (F6/F7/F8/F9). All must be
 // filtered before real active-tab/base/SSH subscriptions or broadcast.
 const protectedIds=['home','ctrl-c','previous-word','next-word','delete-line','delete-previous-word','delete-next-word','insert-new-line','paste','clear','copy']
 const protectedKeys=['F6','Control+c','Control+ArrowLeft','Control+ArrowRight','Control+Shift+Backspace','Control+Backspace','Control+Delete','Alt+Shift+Enter','F7','F8','F9']
 for(const k of protectedKeys)await press(k)
 let guarded=await state();assert.deepEqual(guarded.tx,[]);assert.deepEqual(guarded.siblingTx,[])
 assert.deepEqual(guarded.matched,[]);assert.deepEqual(guarded.rawMatched,protectedIds);assert.equal(guarded.reads.length,6)
 // Fullscreen is a legitimate global UI action, not terminal TX.
 await press('F11');assert.deepEqual((await state()).matched,['toggle-fullscreen'])
 await page.evaluate(()=>window.clearWitness());await press('Alt+Enter');results.push(['reserved alt-enter',await expect('/',6)])
 // Real editable path focus and normal text editing are local, not navigation.
 await press('Alt+d')
 const input=page.locator('sftp-panel .header input[type=text]')
 await input.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('sftp-panel .header input'))
 assert.equal(await input.inputValue(),'/');assert.equal(await input.evaluate(e=>e.selectionStart===0&&e.selectionEnd===e.value.length),true)
 await page.keyboard.type('/b');await press('Home');assert.equal(await input.evaluate(e=>e.selectionStart),0)
 await press('End');assert.equal(await input.evaluate(e=>e.selectionStart),2)
 await press('Backspace');assert.equal(await input.inputValue(),'/')
 assert.equal((await state()).reads.length,6)
 await press('Escape');assert.equal(await body.evaluate(e=>document.activeElement===e),true)
 await press('Alt+d');await input.fill('/b')
 await page.keyboard.press('End');await press('Enter')
 await page.evaluate(()=>window.clearWitness());results.push(['address path',await expect('/b',7)])
 await press('Alt+ArrowLeft');results.push(['history after address',await expect('/',8)])
 // Failed path keeps prior destination and forward; stale late result is ignored.
 await press('Alt+d');await input.fill('/denied');await press('Enter')
 await page.evaluate(()=>window.clearWitness());results.push(['denied fallback',await expect('/',10)]);assert.equal((await state()).forward,true)
 await press('Alt+d');await input.fill('/slow');await press('Enter')
 await page.waitForFunction(()=>window.state().reads.at(-1)==='/slow')
 await press('F5');assert.equal((await state()).reads.length,11)
 await press('Alt+d');await input.fill('/a');await press('Enter')
 await page.evaluate(()=>window.release());await page.evaluate(()=>window.clearWitness())
 results.push(['late response ignored',await expect('/a',12)])
 await page.waitForTimeout(100);assert.equal(await remoteRow('child').count(),1);assert.equal(await remoteRow('slow.txt').count(),0)
 await press('Alt+ArrowLeft');results.push(['back skips stale',await expect('/',13)])
 // Local pane focus operates only local filesystem; no remote navigation.
 await page.locator('sftp-panel button').filter({hasText:'Local files'}).click()
 const localInput=page.locator('input[aria-label="Local directory"]')
 await localInput.fill('L:/root');await press('Enter')
 await page.waitForFunction(()=>window.panel.localListing?.path==='L:/root')
 await page.locator('sftp-panel .local-list button').filter({hasText:'child'}).focus()
 await press('Enter');await page.waitForFunction(()=>window.panel.localListing?.path==='L:/root/child')
 assert.equal((await state()).localReads.length,2)
 await press('F5');await page.waitForFunction(()=>window.state().localReads.length===3&&window.panel.localListing?.path==='L:/root/child')
 await press('Backspace');await page.waitForFunction(()=>window.panel.localListing?.path==='L:/root')
 await press('Alt+ArrowLeft');await press('Alt+ArrowRight');assert.equal((await state()).localReads.length,4)
 await page.locator('sftp-panel .local-list button').filter({hasText:'local.txt'}).focus()
 await press('Home');assert.match((await state()).active,/child/)
 await press('End');assert.match((await state()).active,/local.txt/)
 await page.evaluate(()=>window.clearWitness())
 for(const k of protectedKeys)await press(k)
 await press('Alt+Enter')
 assert.deepEqual((await state()).globalKeys,[]);assert.deepEqual((await state()).tx,[]);assert.deepEqual((await state()).siblingTx,[]);assert.deepEqual((await state()).matched,[]);assert.deepEqual((await state()).rawMatched,protectedIds)
 await press('Alt+d');assert.equal(await localInput.evaluate(e=>document.activeElement===e),true)
 await page.keyboard.type('X');assert.equal(await localInput.inputValue(),'X')
 assert.deepEqual((await state()).reads,['/','/a','/','/a','/','/','/b','/','/denied','/','/slow','/a','/'])
 await page.evaluate(()=>window.clearWitness())
 // Terminal remains a real separate xterm receiving ordinary keys.
 await page.evaluate(()=>window.termFocus());await press('Home');await press('End')
 const homeEnd=[27,79,72,27,79,70]
 const both=await state();assert.deepEqual(both.tx,homeEnd);assert.deepEqual(both.siblingTx,homeEnd)
 await page.evaluate(()=>{window.stopBroadcast();window.clearWitness();window.termFocus()})
 await press('Enter');await press('F5');await press('Home');await press('End')
 const terminalTx=[13,27,91,49,53,126,...homeEnd]
 const end=await state();assert.deepEqual(end.tx,terminalTx);assert.deepEqual(end.siblingTx,[])
 const trusted=await page.evaluate(()=>window.trusted)
 assert.ok(trusted.length>20&&trusted.every(e=>e.trusted),'all pane events must be browser-trusted')
 const ime=await page.evaluate(()=>{const row=document.querySelector('sftp-panel .body .list-group-item[tabindex="0"]');row.focus();window.clearWitness();const e=new KeyboardEvent('keydown',{key:'Home',code:'Home',isComposing:true,bubbles:true,cancelable:true});row.dispatchEvent(e);return {composing:e.isComposing,defaultPrevented:e.defaultPrevented,tx:window.state().tx,siblingTx:window.state().siblingTx}})
 assert.deepEqual(ime,{composing:true,defaultPrevented:false,tx:[],siblingTx:[]})
 assert.deepEqual(failures,[])
 // Clipboard-only controls through actual Pug and Electron context provider.
 await page.evaluate(()=>window.addClipboardRows());await page.waitForFunction(()=>window.panel.fileList?.length===5)
 let copyReads=(await state()).reads.length
 await page.getByRole('button',{name:'Copy remote directory path'}).click()
 assert.deepEqual((await state()).clipboard,['/'])
 const context=page.locator('#fixture-context-menu'),quoteRow=remoteRow("file with 'quotes.txt")
 await quoteRow.click({button:'right'});await context.getByRole('button',{name:'Copy full path'}).click()
 await quoteRow.click({button:'right'});await context.getByRole('button',{name:'Copy shell-quoted path'}).click()
 const copied=['/',"/file with 'quotes.txt","'/file with "+String.fromCharCode(39,92,39,39)+"quotes.txt'"]
 assert.deepEqual((await state()).clipboard,copied);assert.equal((await state()).reads.length,copyReads)
 const invalid=page.locator('sftp-panel .body .list-group-item[tabindex="0"]').filter({hasText:/unsafe/})
 await invalid.click({button:'right'});assert.equal(await context.getByRole('button',{name:'Copy full path'}).count(),0);assert.equal(await context.getByRole('button',{name:'Copy shell-quoted path'}).count(),0)
 await quoteRow.click({button:'right'});await remoteRow('a').click();await page.waitForFunction(()=>window.panel.path==='/a'&&window.panel.fileList!==null)
 await context.getByRole('button',{name:'Copy shell-quoted path'}).click();assert.deepEqual((await state()).clipboard,copied)
 await page.getByRole('button',{name:'Remote parent directory'}).click();await quoteRow.click({button:'right'});await page.evaluate(()=>window.panel.session.open=false);await page.getByRole('button',{name:'Filter',exact:true}).click()
 assert.equal(await page.getByRole('button',{name:'Copy remote directory path'}).isDisabled(),true)
 await context.getByRole('button',{name:'Copy full path'}).click();assert.deepEqual((await state()).clipboard,copied)
 assert.deepEqual((await state()).tx,[]);assert.deepEqual((await state()).siblingTx,[]);assert.deepEqual(failures,[])
 console.log('SFTP_CLIPBOARD_PATH_PASS: trusted copy controls, exact raw and POSIX quoted path, invalid/stale/disconnected writes rejected, no network reads during copy, zero terminal TX')
 console.log(JSON.stringify({pass:true,results:results.map(([name,s])=>({name,path:s.path,reads:s.reads.length})),localReads:end.localReads,terminalTx,dualPeerHomeEnd:homeEnd,protectedIds,protectedKeys,imeBoundary:ime,nonPaneUiAction:'toggle-fullscreen',trusted:trusted.length,errors:failures}))
 }
} finally { await browser.close() }
