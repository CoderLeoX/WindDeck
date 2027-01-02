// Actual production Angular template/component, real xterm and HotkeysService.
// A synthetic text RX source uses the production BaseTerminalTab admission order.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import { createRequire } from 'node:module'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import * as sass from 'sass'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const base=new URL('../src/components/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const plain=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const componentAST=ast('rxRecordView.component.ts')
const componentClass=cls(componentAST,'RxRecordViewComponent').getText(componentAST).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const keyGuards=componentAST.statements.filter(n=>ts.isFunctionDeclaration(n)||ts.isVariableStatement(n)).map(n=>n.getText(componentAST)).join('\n')
const hs=ast('../../../tabby-core/src/services/hotkeys.service.ts')
const hotkeys=cls(hs,'HotkeysService').getText(hs).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const serialAST=ast('../../../tabby-serial/src/components/serialTab.component.ts')
const hook=cls(serialAST,'SerialTabComponent').members.find(x=>x.name?.getText(serialAST)==='ngOnInit').body.statements.find(x=>x.getText(serialAST).includes('this.hotkeys.hotkey$')).getText(serialAST)
const baseAST=ast('../api/baseTerminalTab.component.ts'),baseClass=cls(baseAST,'BaseTerminalTabComponent')
const baseHook=baseClass.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(baseAST).includes("case 'ctrl-c'")).getText(baseAST)
const nav=baseClass.members.find(x=>x.name?.getText(baseAST)==='sendNavigationHotkey').getText(baseAST)
const paneMethods=baseClass.members.filter(x=>['canShowRxRecordView','toggleRxRecordView','closeRxRecordView'].includes(x.name?.getText(baseAST))).map(x=>x.getText(baseAST)).join('\n')
const xtermAST=ast('../frontends/xtermFrontend.ts'),focus=cls(xtermAST,'XTermFrontend').members.find(x=>x.name?.getText(xtermAST)==='focus').getText(xtermAST)
const baseTemplate=read('baseTerminalTab.component.pug').split('\n').find(l=>l.startsWith('rx-record-view('))
const toolbarTemplate=read('terminalToolbar.component.pug').split('\n').find(l=>l.includes("*ngIf='tab.canShowRxRecordView"))
assert.ok(baseTemplate&&toolbarTemplate)
const paneTemplate=pug.render(toolbarTemplate.replaceAll('tab.','').trim())+pug.render(baseTemplate)+'<div #term></div>'
const template=pug.render(read('rxRecordView.component.pug'))
const styles=sass.compileString(read('rxRecordView.component.scss')).css
const require=createRequire(import.meta.url),css=['bootstrap/dist/css/bootstrap.min.css','@xterm/xterm/css/xterm.css'].map(m=>readFileSync(require.resolve(m),'utf8')).join('\n')
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Input,Output,EventEmitter,NgZone,inject,Inject,HostListener,ViewChild,ElementRef} from '@angular/core'
import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser'
import {Subject,Subscription,filter} from 'rxjs';import {Terminal} from '@xterm/xterm';import {RxRecordCapture,findRxRecords} from '../recording/rxRecordTimeline.ts'
const process={platform:'win32'},deprecate=f=>f,Platform={Windows:'windows',Web:'web'},HotkeyProvider=class{},WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
${plain(read('../../../tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End'],'ctrl-c':['Ctrl-C']}}}
const peerTX=[],terminalTX=[];const hk=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
${plain('class SerialAdapter{'+nav+' init(){'+hook+';'+baseHook+'}}')}
const peer=Object.assign(new SerialAdapter(),{hotkeys:hk,hasFocus:true,subscribeUntilDestroyed(o,f){o.subscribe(f)},logBrowseMode:false,frontendIsReady:false,frontend:{getSelection:()=>''},forEachFocusedTerminalPane(f){f(this)},sendInput(s){peerTX.push(...new TextEncoder().encode(s))}});peer.init()
${plain(keyGuards+"\n"+componentClass)}
RxRecordViewComponent.ctorParameters=()=>[{type:NgZone},{type:ElementRef}]
Component({selector:'rx-record-view',standalone:true,imports:[CommonModule],template:${JSON.stringify(template)},styles:[${JSON.stringify(styles)}]})(RxRecordViewComponent)
class Pane {
 constructor(){this.showRxRecordView=false;this.output$=new Subject();this.sessionChanged$=new Subject();this.session={receivedOutput$:new Subject()};this.profile={type:'serial'};this.hasFocus=true;this.multifocus={cancel:()=>window.broadcastCancelled=(window.broadcastCancelled??0)+1};this.zone=inject(NgZone);this.element=inject(ElementRef)}
 ngAfterViewInit(){this.xterm=new Terminal({cols:40,rows:12,scrollback:80,allowProposedApi:true});this.xterm.open(this.term.nativeElement);this.frontend={element:this.term.nativeElement,xterm:this.xterm,focus:(${plain('class Proto{'+focus+'}').match(/focus\([^)]*\)\s*\{[\s\S]*\n    \}/)[0].replace(/^focus\(/,'function(')})};this.xterm.onData(s=>terminalTX.push({id:this.id,bytes:[...new TextEncoder().encode(s)]}));window[this.id]=this;window.ready=!!window.A&&!!window.B}
 forceDestroyReader(){this.zone.run(()=>this.showRxRecordView=false)}
 rx(s){const bytes=typeof s==='string'?new TextEncoder().encode(s):s;const at=Date.now();this.session?.receivedOutput$.next({data:bytes,receivedAt:at,omittedPrefixBytes:0});return new Promise(r=>this.xterm.write(bytes,r))}
 local(s){this.output$.next(s);return new Promise(r=>this.xterm.write(s,r))}
 reconnect(){this.oldSession=this.session;this.session=null;this.sessionChanged$.next(null);this.session={receivedOutput$:new Subject()};this.sessionChanged$.next(this.session)}
 ${plain('class Proto{'+paneMethods+'}').replace(/^class Proto\s*\{/, '').trim().replace(/\}\s*$/, '')}
}
Input()(Pane.prototype,'id');ViewChild('term',{static:true})(Pane.prototype,'term')
Component({selector:'fixture-pane',standalone:true,imports:[CommonModule,RxRecordViewComponent],template:${JSON.stringify(paneTemplate)},styles:[':host{display:block;position:relative;width:100%;height:390px;border:1px solid #999}:host([hidden]){display:none!important}']})(Pane)
class Fixture{constructor(){this.zone=inject(NgZone);this.active='A';window.peerTX=peerTX;window.terminalTX=terminalTX;window.switchPane=id=>this.zone.run(()=>{this.active=id;window.A.hasFocus=id==='A';window.B.hasFocus=id==='B';window[id].frontend.focus()})}}
Component({selector:'fixture',standalone:true,imports:[CommonModule,Pane],template:${JSON.stringify(`<fixture-pane id="A" [hidden]="active!=='A'"></fixture-pane><fixture-pane id="B" [hidden]="active!=='B'"></fixture-pane>`)}})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'rx-record-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const html='<html><head><style>'+css+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready)
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 const noTX=async()=>assert.deepEqual(await page.evaluate(()=>({peer:peerTX,term:terminalTX})),{peer:[],term:[]})
 const active=()=>page.locator('fixture-pane:visible'),view=()=>active().locator('rx-record-view'),box=()=>view().getByRole('textbox',{name:'Read-only timestamped RX records'}),btn=name=>view().getByRole('button',{name,exact:true})
 assert.equal(await view().count(),0);assert.deepEqual(await page.evaluate(()=>[A.session.receivedOutput$.observers.length,B.session.receivedOutput$.observers.length]),[0,0]);await page.evaluate(()=>A.rx('before open\r\n'));const beforeOpen=await page.evaluate(()=>({cols:A.xterm.cols,rows:A.xterm.rows,viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()}))
 await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor();assert.equal(await btn('Pause capture').evaluate(e=>e===document.activeElement),true);assert.equal(await page.evaluate(()=>broadcastCancelled),1);assert.deepEqual(await page.evaluate(()=>({cols:A.xterm.cols,rows:A.xterm.rows,viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()})),beforeOpen)
 for(const width of [1280,800,640]){await page.setViewportSize({width,height:720});const bounds=await view().evaluate(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,scroll:e.scrollWidth,client:e.clientWidth}});assert.ok(bounds.left>=0&&bounds.right<=width&&bounds.bottom<=720&&bounds.scroll<=bounds.client+1,JSON.stringify({width,bounds}))}
 await page.setViewportSize({width:1280,height:720})
 await page.evaluate(async()=>{const bytes=new TextEncoder().encode('中文🙂\r\nrepeat\r\nrepeat\r\n\x1b[31mred\x1b[0m\r\n');for(let i=0;i<bytes.length;i++)await A.rx(bytes.subarray(i,i+1));await A.local('LOCAL_SYNTHETIC_ECHO\r\n');await B.rx('PRIVATE B\r\n')})
 await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('\\x1b[31mred\\x1b[0m'))
 const initial=await box().inputValue();assert.match(initial,/中文🙂/);assert.equal(initial.match(/repeat/g).length,2);assert.ok(!initial.includes('before open')&&!initial.includes('PRIVATE B')&&!initial.includes('LOCAL_SYNTHETIC_ECHO'))
 // Actual textarea focus freezes snapshot and trusted clipboard/keys stay local.
 await box().click();await box().press('Control+a');await box().press('Control+c');assert.ok(!initial.includes('\r'));assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),process.platform==='win32'?initial.replace(/\n/g,'\r\n'):initial)
 await box().press('Home');await box().press('End');await page.evaluate(()=>A.frontend.focus());await page.waitForTimeout(600);assert.equal(await box().evaluate(e=>e===document.activeElement),true)
 const state=await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()}))
 await page.evaluate(async()=>{await A.rx('new live\r\n');A.xterm.resize(17,7);A.xterm.resize(55,12);A.xterm.scrollToTop();A.xterm.reset()})
 await page.waitForTimeout(600);assert.equal(await box().inputValue(),initial,'focused text changed unexpectedly')
 await page.keyboard.press('Tab');assert.equal(await btn('Pause capture').evaluate(e=>e===document.activeElement),true)
 await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('new live'))
 assert.ok((await box().inputValue()).includes(initial),'reflow/reset altered prior immutable RX records')
 await noTX()
 const beforePause=await box().inputValue();await page.keyboard.down('Enter');assert.equal(await btn('Pause capture').isVisible(),true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await btn('Resume capture').waitFor()
 await page.evaluate(()=>A.rx('PAUSED HIDDEN\r\n'));await page.waitForTimeout(600);assert.equal(await box().inputValue(),beforePause);assert.match(await view().getByRole('status').textContent(),/15 paused bytes skipped/)
 await page.keyboard.press('Space');await btn('Pause capture').waitFor();await page.evaluate(()=>A.rx('resumed\r\n'));await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('resumed'))
 await page.evaluate(()=>switchPane('B'));assert.equal(await view().count(),0);await active().getByRole('button',{name:'RX time',exact:true}).click();await page.evaluate(()=>B.rx('B only\r\n'));await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('B only'));assert.ok(!(await box().inputValue()).includes('resumed'))
 await page.evaluate(()=>switchPane('A'));await view().waitFor();assert.ok((await box().inputValue()).includes('resumed'));assert.ok(!(await box().inputValue()).includes('B only'))
 // Concurrent actual xterm RX in two explicitly open panes, one hidden.
 // Keep both subscriptions bounded; viewport reflow/trim is independent.
 const sustained=await page.evaluate(async()=>{const start=performance.now(),costs=[];for(let i=0;i<100;i++){const t=performance.now();await Promise.all([A.rx(('AONLY '+i+' 中文🙂\r\n').repeat(12)),B.rx(('BONLY '+i+' 中文🙂\r\n').repeat(12))]);costs.push(performance.now()-t);await new Promise(r=>setTimeout(r,30))}return {elapsedMS:performance.now()-start,p95WriteMS:costs.sort((a,b)=>a-b)[95],recordsPerPane:1200}})
 await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('AONLY 99'))
 assert.ok(!(await box().inputValue()).includes('BONLY'));assert.match(await view().getByRole('status').textContent(),/1024 retained records/)
 await box().click();await page.keyboard.down('Escape');assert.equal(await view().isVisible(),true);await page.evaluate(()=>switchPane('B'));await page.keyboard.up('Escape');await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('BONLY 99'));assert.ok(!(await box().inputValue()).includes('AONLY'));assert.match(await view().getByRole('status').textContent(),/1024 retained records/)
 // Closing this pane's reader must not dispose A's subscriber or record set.
 await btn('Close RX records').click();await view().waitFor({state:'detached'});assert.deepEqual(await page.evaluate(()=>[A.session.receivedOutput$.observers.length,B.session.receivedOutput$.observers.length,B.sessionChanged$.observers.length]),[1,0,0]);await page.evaluate(()=>switchPane('A'));await view().waitFor();assert.ok((await box().inputValue()).includes('AONLY 99'));await noTX()
 await page.evaluate(()=>{A.reconnect();A.oldSession.receivedOutput$.next({data:new TextEncoder().encode('STALE_OLD_SESSION\n'),receivedAt:Date.now(),omittedPrefixBytes:0})});assert.equal(await page.evaluate(()=>A.oldSession.receivedOutput$.observers.length),0);await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value==='');await page.evaluate(()=>A.rx('new generation\r\n'));await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('new generation'))
 const afterReconnect=await box().inputValue();assert.ok(!afterReconnect.includes('resumed')&&!afterReconnect.includes('AONLY')&&!afterReconnect.includes('STALE_OLD_SESSION'))
 // Actual xterm alternate screen/scrollback trim must not change logical record history or input focus.
 await page.evaluate(async()=>{await A.rx('\x1b[?1049hALT\r\n\x1b[?1049l');await A.rx('tail\r\n'.repeat(140))});await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('\\x1b[?1049hALT'))
 const beforeLocal=await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()}));await box().click();await box().press('Home');await box().press('End');assert.deepEqual(await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()})),beforeLocal)
 const perf=await page.evaluate(async()=>{const start=performance.now();let total=0;for(let i=0;i<150;i++){const s=('IPC '+i+' 中文🙂\r\n').repeat(10);total+=s.length;A.session.receivedOutput$.next({data:new TextEncoder().encode(s),receivedAt:Date.now(),omittedPrefixBytes:0})}return {ms:performance.now()-start,units:total}})
 await page.keyboard.press('Tab');await page.waitForTimeout(700);assert.match(await view().getByRole('status').textContent(),/1024 retained records/);assert.ok((await box().inputValue()).length<400000);await noTX()
 // Adversarial real held-key closure gates: all ordered pairs, a
 // readonly text target, pointer Close, actual terminal focus, blur and
 // external component destruction. No hidden terminal keystroke.
 const crossKeys=[]
 for(const first of ['Enter','Escape','Space'])for(const second of ['Enter','Escape','Space'])if(first!==second){
  await btn('Close RX records').focus();await page.keyboard.down(first);await page.keyboard.down(second);await page.keyboard.up(second);assert.equal(await view().isVisible(),true)
  await page.keyboard.down(first);assert.equal(await view().isVisible(),true);await page.keyboard.up(first);assert.equal(await view().isVisible(),true);await noTX();crossKeys.push(first+'→'+second)
 }
 for(const first of ['Enter','Space']){await box().click();await page.keyboard.down(first);await page.keyboard.press('Escape');assert.equal(await view().isVisible(),true);await page.keyboard.down(first);await page.keyboard.up(first);assert.equal(await view().isVisible(),true);await noTX()}
 await btn('Close RX records').focus();await page.keyboard.down('Enter');await btn('Close RX records').click();assert.equal(await view().isVisible(),true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.equal(await view().isVisible(),true);await noTX()
 // Click actual terminal while an earlier local key is held. The capture
 // guard must intercept the repeat before xterm sees it, not merely block Close.
 await btn('Close RX records').focus();await page.keyboard.down('Enter');await active().locator('.xterm-screen').click({position:{x:12,y:10}});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.equal(await view().isVisible(),true);await noTX()
 await btn('Close RX records').focus();await page.keyboard.down('Space');await page.evaluate(()=>switchPane('B'));await page.waitForFunction(()=>document.activeElement===B.xterm.textarea);await page.keyboard.down('Space');await page.keyboard.up('Space');await noTX();await page.evaluate(()=>switchPane('A'));await view().waitFor()
 await btn('Close RX records').focus();await page.keyboard.down('Enter');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.press('Escape');assert.equal(await view().isVisible(),true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await noTX()
 // An external tab/reader destruction must not retain the component,
 // while already-held local key repeats are still quarantined globally.
 await btn('Close RX records').focus();await page.keyboard.down('Escape');await page.evaluate(()=>{A.forceDestroyReader();A.xterm.focus()});await view().waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await page.keyboard.down('Escape');await page.keyboard.up('Escape');await noTX();assert.deepEqual(await page.evaluate(()=>[A.session.receivedOutput$.observers.length,A.sessionChanged$.observers.length]),[0,0])
 await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor();assert.equal(await box().inputValue(),'')
 // Simulate an OS-lost release: after blur, a fresh trusted SAME key
 // stroke (not autoRepeat) can re-arm, and never clears another held key.
 const cdp=await page.context().newCDPSession(page);await btn('Close RX records').focus();const down={type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:false};await cdp.send('Input.dispatchKeyEvent',down);await page.evaluate(()=>window.dispatchEvent(new Event('blur')));assert.equal(await view().isVisible(),true);await cdp.send('Input.dispatchKeyEvent',down);await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await view().waitFor({state:'detached'});await noTX();await cdp.detach()
 await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 await btn('Close RX records').dispatchEvent('keydown',{key:'Enter',code:'Enter',bubbles:true});await btn('Close RX records').click();await view().waitFor({state:'detached'});await noTX();await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 // Actual local Escape release closes and unsubscribes; reopen starts clean.
 await page.keyboard.down('Escape');assert.equal(await view().isVisible(),true);await page.keyboard.up('Escape');await view().waitFor({state:'detached'});assert.deepEqual(await page.evaluate(()=>[A.session.receivedOutput$.observers.length,A.sessionChanged$.observers.length]),[0,0]);await noTX()
 await page.evaluate(()=>A.rx('closed hidden\r\n'));await active().getByRole('button',{name:'RX time',exact:true}).focus();await page.keyboard.down('Enter');await view().waitFor();await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.equal(await btn('Pause capture').isVisible(),true);assert.equal(await box().inputValue(),'');await btn('Close RX records').click();await view().waitFor({state:'detached'});await page.evaluate(()=>A.xterm.focus());await page.keyboard.press('q');await page.keyboard.press('Enter');assert.deepEqual(await page.evaluate(()=>terminalTX),[{id:'A',bytes:[113]},{id:'A',bytes:[13]}]);assert.deepEqual(errors,[])
 // RC25 exact retained record search. Both independent peers continue
 // receiving while an explicit find snapshot stays frozen.
 const findBaseline=await page.evaluate(()=>terminalTX.slice())
 const checkFindNoTX=async()=>{assert.deepEqual(await page.evaluate(()=>terminalTX),findBaseline);assert.deepEqual(await page.evaluate(()=>peerTX),[])}
 await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 await page.evaluate(async()=>{await A.rx('ERROR 中文🙂 [.*] first\r\nnoise\r\n'+'filler\r\n'.repeat(160)+'error 中文🙂 last\r\n');await B.rx('B_ONLY_SECRET\r\n');await A.local('LOCAL_NOT_RX\r\n')})
 await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('error 中文🙂 last'))
 const frozenRecords=await box().inputValue(),expectedRecords=frozenRecords.split('\n').filter(line=>line.toLowerCase().includes('error'))
 assert.equal(expectedRecords.length,2);assert.ok(!frozenRecords.includes('B_ONLY_SECRET')&&!frozenRecords.includes('LOCAL_NOT_RX'))
 const terminalBeforeFind=await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()}))
 await btn('Find records').click();const query=view().getByRole('textbox',{name:'Literal record query'}),result=view().getByRole('status',{name:'Find result'}),matchCase=view().getByRole('checkbox',{name:'Match case'})
 await query.waitFor();assert.equal(await query.evaluate(e=>e===document.activeElement),true);assert.deepEqual(await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()})),terminalBeforeFind)
 await query.pressSequentially('error');assert.equal((await result.textContent()).trim(),'0 / 2 matching records')
 await page.keyboard.press('Space');assert.equal(await query.inputValue(),'error ');await page.keyboard.press('Backspace');assert.equal(await query.inputValue(),'error')
 await page.keyboard.press('Tab');assert.equal(await matchCase.evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Shift+Tab');assert.equal(await query.evaluate(e=>e===document.activeElement),true);await checkFindNoTX()

 await page.evaluate(()=>A.rx('ERROR newer\r\n'));await page.waitForTimeout(700);const terminalWithRX=await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()}))
 assert.equal(await box().inputValue(),frozenRecords);assert.equal((await result.textContent()).trim(),'0 / 2 matching records')
 await page.keyboard.down('Enter');await page.keyboard.down('Escape');await page.keyboard.up('Escape');await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.equal(await query.isVisible(),true);assert.equal((await result.textContent()).trim(),'0 / 2 matching records');await checkFindNoTX()
 await query.press('Enter');assert.equal(await box().evaluate(e=>e===document.activeElement),true);assert.equal((await result.textContent()).trim(),'1 / 2 matching records')
 const selectedRecord=()=>box().evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd))
 assert.equal(await selectedRecord(),expectedRecords[0]);await box().press('Control+c');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expectedRecords[0])
 await btn('Next record').click();assert.equal(await selectedRecord(),expectedRecords[1]);assert.ok(await box().evaluate(e=>e.scrollTop)>0);assert.equal((await result.textContent()).trim(),'2 / 2 matching records')
 await btn('Next record').click();assert.equal(await selectedRecord(),expectedRecords[0]);await btn('Previous record').click();assert.equal(await selectedRecord(),expectedRecords[1])
 await query.fill('ERROR');await matchCase.check();assert.equal((await result.textContent()).trim(),'0 / 1 matching records')
 // Match-case checkbox uses the same trusted release ownership.
 await matchCase.evaluate(e=>{window.findCaseChanges=0;e.addEventListener('change',()=>window.findCaseChanges++)})
 await matchCase.focus();await page.keyboard.down('Space');await page.keyboard.down('Space');assert.equal(await matchCase.isChecked(),true)
 await page.keyboard.up('Space');assert.equal(await matchCase.isChecked(),false);assert.equal((await result.textContent()).trim(),'0 / 2 matching records');assert.equal(await page.evaluate(()=>window.findCaseChanges),1)
 await page.keyboard.down('Space');await page.keyboard.down('Escape');await page.keyboard.up('Escape');await page.keyboard.down('Space');await page.keyboard.up('Space')
 assert.equal(await matchCase.isChecked(),false);assert.ok(await view().isVisible());assert.equal(await page.evaluate(()=>window.findCaseChanges),1);await checkFindNoTX()
 await page.keyboard.down('Space');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.up('Space');assert.equal(await matchCase.isChecked(),false);assert.equal(await page.evaluate(()=>window.findCaseChanges),1)
 await page.keyboard.press('Space');assert.equal(await matchCase.isChecked(),true);assert.equal((await result.textContent()).trim(),'0 / 1 matching records');assert.equal(await page.evaluate(()=>window.findCaseChanges),2);await checkFindNoTX()
 await matchCase.click();assert.equal(await matchCase.isChecked(),false);await matchCase.click();assert.equal(await matchCase.isChecked(),true);assert.equal(await page.evaluate(()=>window.findCaseChanges),4)

 await query.fill('[.*]');assert.equal((await result.textContent()).trim(),'0 / 1 matching records')
 await query.fill('中文🙂');assert.equal((await result.textContent()).trim(),'0 / 2 matching records')
 await query.fill('missing');assert.equal((await result.textContent()).trim(),'0 / 0 matching records');assert.ok(await btn('Next record').isDisabled())
 await matchCase.uncheck();await query.fill('error');await btn('Refresh view').click();const refreshed=await box().inputValue()
 assert.ok(refreshed.includes('ERROR newer'));assert.equal((await result.textContent()).trim(),'0 / 3 matching records')
 assert.deepEqual(await page.evaluate(()=>({viewport:A.xterm.buffer.active.viewportY,selection:A.xterm.getSelection()})),terminalWithRX);await checkFindNoTX()
 await page.evaluate(()=>switchPane('B'));assert.equal(await view().count(),0);await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor();await btn('Find records').click();assert.equal(await query.inputValue(),'');assert.equal((await result.textContent()).trim(),'0 / 0 matching records')
 await page.evaluate(()=>B.rx('ERROR B only\r\n'));await btn('Refresh view').click();await query.fill('error');assert.equal((await result.textContent()).trim(),'0 / 1 matching records');assert.ok(!(await box().inputValue()).includes('ERROR newer'));await btn('Close RX records').click();await view().waitFor({state:'detached'})
 await page.evaluate(()=>switchPane('A'));await view().waitFor();assert.equal(await query.inputValue(),'error');assert.equal((await result.textContent()).trim(),'0 / 3 matching records')
 await query.click();await page.keyboard.down('Enter');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.down('Escape');await page.keyboard.up('Escape');await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.ok(await view().isVisible());assert.equal((await result.textContent()).trim(),'0 / 3 matching records');await checkFindNoTX()
 await page.evaluate(()=>A.reconnect());await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value==='');assert.equal(await query.inputValue(),'');assert.equal((await result.textContent()).trim(),'0 / 0 matching records');assert.equal(await page.evaluate(()=>A.oldSession.receivedOutput$.observers.length),0)
 await page.evaluate(()=>A.rx('ERROR fresh generation\r\n'));await btn('Refresh view').click();await query.fill('error');assert.equal((await result.textContent()).trim(),'0 / 1 matching records');await query.press('Enter');assert.match(await selectedRecord(),/ERROR fresh generation$/);assert.ok(!(await box().inputValue()).includes('ERROR newer'))
 // Deliver the bulk in realistic bounded chunks, not one truncated event.
 await page.evaluate(async()=>{for(let batch=0;batch<11;batch++)await A.rx(Array.from({length:100},(_,i)=>'FIND_BULK_'+(batch*100+i)+' 中文🙂 '+ 'x'.repeat(120)+'\r\n').join(''))})
 assert.equal(await query.getAttribute('maxlength'),'128')
 await btn('Refresh view').click();await query.fill('FIND_BULK_');assert.equal((await result.textContent()).trim(),'0 / 1024 matching records')
 const fullFind=await box().inputValue();assert.equal(fullFind.split('\n').length,1024);assert.ok(!fullFind.includes('FIND_BULK_0 ')&&!fullFind.includes('ERROR fresh generation'))
 const findUICosts=[]
 for(let i=0;i<12;i++){const began=performance.now();await query.fill(i%2?'FIND_BULK_':'中文🙂');assert.equal((await result.textContent()).trim(),'0 / 1024 matching records');findUICosts.push(performance.now()-began)}
 await btn('Previous record').click();assert.match(await selectedRecord(),/FIND_BULK_1099 中文🙂/);assert.equal((await result.textContent()).trim(),'1024 / 1024 matching records');await checkFindNoTX()
 const findEvidence={exactRecordClipboard:true,wrapAndReveal:true,frozenRefresh:true,caseAndUnicodeLiteral:true,perPaneAndGeneration:true,heldAndBlurZeroTX:true,caseKeyboardReleaseOnly:true,boundedMatchingRecords:1024,renderedUnits:fullFind.length,uiFindP95MS:findUICosts.sort((a,b)=>a-b)[11]}
 // Newly editable query ownership must survive actual focus and reader
 // lifecycle; local held printable/editing keys must never become TX.
 await query.focus();await page.keyboard.down('a');await page.keyboard.press('Escape');await view().waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await page.keyboard.down('a');await page.keyboard.up('a');await checkFindNoTX()
 await page.keyboard.press('a');findBaseline.push({id:'A',bytes:[97]});await checkFindNoTX()
 const openFind=async()=>{await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor();await btn('Find records').click();await query.waitFor();assert.equal(await query.inputValue(),'')}
 await openFind();await query.focus();await page.keyboard.down('b');await active().locator('.xterm-screen').click({position:{x:12,y:10}});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await page.keyboard.down('b');await page.keyboard.up('b');await checkFindNoTX()
 // A physical code must survive modifier release and collapsing Find.
 await query.focus();await page.keyboard.down('Shift');await page.keyboard.down('d');await page.keyboard.up('Shift');await btn('Close find').click();await active().locator('.xterm-screen').click({position:{x:12,y:10}});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea);await page.keyboard.down('d');await page.keyboard.up('d');await checkFindNoTX()
 await btn('Find records').click();assert.equal(await query.inputValue(),'')
 // Focus moves to another actual pane while held, even after blur.
 await query.focus();await page.keyboard.down('f');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.evaluate(()=>switchPane('B'));await page.waitForFunction(()=>document.activeElement===B.xterm.textarea);await page.keyboard.down('f');await page.keyboard.up('f');await checkFindNoTX();await page.evaluate(()=>switchPane('A'));await view().waitFor()
 // Two outstanding keys survive external destroy/reopen independently.
 await query.focus();await page.keyboard.down('h');await page.keyboard.down('j');await page.evaluate(()=>{A.forceDestroyReader();A.xterm.focus()});await view().waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea)
 await page.keyboard.down('h');await page.keyboard.up('h');await openFind();await page.keyboard.down('j');assert.equal(await query.inputValue(),'');await page.keyboard.up('j');await query.press('j');assert.equal(await query.inputValue(),'j');await checkFindNoTX()
 // Fresh same-code stroke after OS-lost release is deliberate. Unrelated
 // keys never retire a different held code.
 await query.focus();const queryCDP=await page.context().newCDPSession(page);const g={type:'keyDown',key:'g',code:'KeyG',text:'g',windowsVirtualKeyCode:71,autoRepeat:false};await queryCDP.send('Input.dispatchKeyEvent',g);await btn('Close RX records').click();await view().waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea)
 await page.keyboard.press('z');findBaseline.push({id:'A',bytes:[122]});await checkFindNoTX()
 await queryCDP.send('Input.dispatchKeyEvent',{...g,autoRepeat:true});await checkFindNoTX()
 await queryCDP.send('Input.dispatchKeyEvent',g);findBaseline.push({id:'A',bytes:[103]});await queryCDP.send('Input.dispatchKeyEvent',{type:'keyUp',key:'g',code:'KeyG',windowsVirtualKeyCode:71});await queryCDP.detach();await checkFindNoTX()
 await openFind();await query.focus();await page.keyboard.down('k');await page.keyboard.down('Escape');await page.evaluate(()=>{A.forceDestroyReader();A.xterm.focus()});await view().waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===A.xterm.textarea)
 await page.keyboard.down('k');await page.keyboard.up('k');await page.keyboard.down('Escape');await page.keyboard.up('Escape');await checkFindNoTX()
 await openFind();const heldPrintableEvidence={escape:true,terminalFocus:true,physicalModifierChange:true,collapseFind:true,otherPaneBlur:true,externalDestroyAndReopenTwoKeys:true,lostReleaseFreshCode:true,combinedClosingKey:true,positiveBytes:[97,122,103]}
 await btn('Close find').click();assert.equal(await query.count(),0);await page.evaluate(()=>A.rx('LIVE resumed after find\r\n'));await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('LIVE resumed after find'))
 await btn('Find records').click();assert.equal(await query.inputValue(),'');await query.fill('ERROR');await query.focus();await page.keyboard.down('Enter');await page.evaluate(()=>{A.forceDestroyReader();A.xterm.focus()});await view().waitFor({state:'detached'});await page.keyboard.down('Enter');await page.keyboard.up('Enter');await checkFindNoTX()
 assert.deepEqual(await page.evaluate(()=>[A.session.receivedOutput$.observers.length,A.sessionChanged$.observers.length]),[0,0]);assert.deepEqual(errors,[])
 // New timestamp presentation and explicitly held view do not change RX
 // capture, terminal contents, or keyboard/peer transmission.
 await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 await page.evaluate(async()=>{await A.rx('MODE 中文🙂\r');await A.rx('\n');await A.rx('MODE second\r\n')})
 await btn('Refresh view').click()
 const modeButton=view().getByRole('button',{name:'Cycle RX timestamp format'})
 const localMode=await box().inputValue()
 assert.match(localMode,/^\[\d{4}-\d{2}-\d{2} .* [+-]\d{2}:\d{2}\] \[capture boundary\] MODE 中文🙂/)
 await modeButton.click()
 assert.match(await box().inputValue(),/^\[\d{4}-\d{2}-\d{2}T.*Z\] \[capture boundary\] MODE 中文🙂/)
 await modeButton.click()
 assert.match(await box().inputValue(),/^\[\+0\.000s\] \[capture boundary\] MODE 中文🙂/)
 await modeButton.click()
 assert.equal(await box().inputValue(),'[capture boundary] MODE 中文🙂\nMODE second')
 await btn('Hold view').click()
 const heldView=await box().inputValue()
 await page.evaluate(()=>A.rx('HELD still captured\r\n'))
 await page.waitForTimeout(1100)
 assert.equal(await box().inputValue(),heldView)
 await btn('Resume live view').click()
 await page.waitForFunction(()=>document.querySelector('fixture-pane:not([hidden]) textarea[aria-label="Read-only timestamped RX records"]').value.includes('HELD still captured'))
 await modeButton.click()
 assert.equal((await box().inputValue()).split('\n').slice(0,2).join('\n'),localMode)
 // Search uses the current rendered offsets after formatting.
 await btn('Find records').click();await query.fill('MODE');assert.equal((await result.textContent()).trim(),'0 / 2 matching records')
 await modeButton.click();await btn('Next record').click();assert.match(await selectedRecord(),/^\[.*Z\] \[capture boundary\] MODE 中文🙂$/);await checkFindNoTX()
 await btn('Close find').click();await modeButton.focus();await page.keyboard.down('Enter');await page.keyboard.down('Enter')
 assert.match(await modeButton.textContent(),/utc/)
 await page.keyboard.up('Enter');assert.match(await modeButton.textContent(),/elapsed/)
 await modeButton.focus();await page.keyboard.down('Enter');await page.evaluate(()=>A.forceDestroyReader());await page.waitForFunction(()=>!document.querySelector('fixture-pane:not([hidden]) rx-record-view'));await page.evaluate(()=>A.xterm.focus())
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');await checkFindNoTX()
 const timestampModes={localUTCElapsedHidden:true,immutableIdentity:true,holdCaptureResume:true,findReformattedOffsets:true,releaseOnlyAndHeldDestroyZeroTX:true}
 // Reopen the pane-local reader without capture inheritance; preference
 // survives close only in this pane. Copy captures precisely the displayed
 // immutable text (even when held and new RX is already arriving).
 await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 const copyModeButton=view().getByRole('button',{name:'Cycle RX timestamp format'})
 assert.match(await copyModeButton.textContent(),/elapsed/)
 assert.equal(await box().inputValue(),'')
 assert.ok(await btn('Copy records').isDisabled())
 await page.evaluate(()=>A.rx('COPY 中文🙂\r\nCOPY second\r\n'))
 await btn('Refresh view').click();await btn('Hold view').click()
 const copyText=await box().inputValue()
 assert.match(copyText,/^\[\+0\.000s\] \[capture boundary\] COPY 中文🙂/)
 await page.evaluate(()=>A.rx('NEW not displayed\r\n'))
 await btn('Copy records').click()
 await page.waitForFunction(()=>document.querySelector('[aria-label="RX copy status"]').textContent.includes('Copied 2 displayed records'))
 const expectedClipboard=process.platform==='win32'?copyText.replace(/\n/g,'\r\n'):copyText
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expectedClipboard)
 assert.equal(await box().inputValue(),copyText)
 await checkFindNoTX()
 // Failure is local: no new terminal focus, clipboard mutation or TX.
 await page.evaluate(()=>{window.originalClipWrite=navigator.clipboard.writeText;navigator.clipboard.writeText=()=>Promise.reject(new Error('denied'))})
 await btn('Copy records').click()
 await page.waitForFunction(()=>document.querySelector('[aria-label="RX copy status"]').textContent.includes('Copy unavailable'))
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expectedClipboard)
 assert.equal(await box().inputValue(),copyText)
 await page.evaluate(()=>navigator.clipboard.writeText=window.originalClipWrite)
 await checkFindNoTX()
 await btn('Close RX records').click();await view().waitFor({state:'detached'})
 await page.evaluate(()=>switchPane('B'));await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 assert.match(await view().getByRole('button',{name:'Cycle RX timestamp format'}).textContent(),/local/)
 assert.equal(await box().inputValue(),'')
 await btn('Close RX records').click();await view().waitFor({state:'detached'})
 await page.evaluate(()=>switchPane('A'));await active().getByRole('button',{name:'RX time',exact:true}).click();await view().waitFor()
 assert.match(await view().getByRole('button',{name:'Cycle RX timestamp format'}).textContent(),/elapsed/)
 assert.equal(await box().inputValue(),'')
 await btn('Close RX records').click();await view().waitFor({state:'detached'})
 await checkFindNoTX()
 const copyPreferenceEvidence={panePreferenceReopen:true,independentPanes:true,noCaptureInheritance:true,copyDisplayedFrozenText:true,clipboardDeniedNoTX:true}
 // DECSET 1004 intentionally requests terminal focus notifications. Viewer
 // does not change that existing VT contract; ensure only focus reports and
 // never accidental user key bytes while its controls own focus.
 await page.evaluate(async()=>{await A.rx('\x1b[?1004h');A.xterm.focus()});await page.waitForTimeout(100)
 const focusBaseline=await page.evaluate(()=>{const b=document.createElement('button');b.id='baseline-focus';b.textContent='Baseline local control';document.body.append(b);return terminalTX.length})
 await page.locator('#baseline-focus').click();await page.evaluate(()=>A.xterm.focus());await page.waitForTimeout(100)
 const baselineFocusProtocol=await page.evaluate(n=>terminalTX.slice(n),focusBaseline)
 await page.evaluate(()=>document.querySelector('#baseline-focus').remove())
 const readerBaseline=await page.evaluate(()=>terminalTX.length)
 await active().getByRole('button',{name:'RX time',exact:true}).click();await box().click();await box().press('Home');await box().press('End');await box().press('Control+c');await box().press('Escape');await view().waitFor({state:'detached'});await page.waitForTimeout(100)
 const focusProtocol=await page.evaluate(n=>terminalTX.slice(n),readerBaseline)
 assert.deepEqual(focusProtocol,baselineFocusProtocol);assert.deepEqual(focusProtocol,[{id:'A',bytes:[27,91,79]},{id:'A',bytes:[27,91,73]}]);assert.ok(focusProtocol.every(v=>v.id==='A'&&JSON.stringify(v.bytes)===JSON.stringify([27,91,v.bytes[2]])&&[73,79].includes(v.bytes[2])),JSON.stringify(focusProtocol))
 assert.deepEqual(await page.evaluate(()=>peerTX),[]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({angular:'PASS',recordIdentity:'PASS',focusAndClipboard:'PASS',reflowResetAlt:'PASS',paneReconnect:'PASS',pauseClose:'PASS',zeroTX:'PASS',positiveQ:true,positiveEnter:true,crossKeys,pointerHeld:true,blurHeld:true,externalDestroyHeld:true,freshSameKey:true,focusProtocol,baselineFocusProtocol,sustained,perf,timestampModes,copyPreferenceEvidence,findEvidence:{...findEvidence,heldPrintableEvidence},errors,state}))
}finally{await browser?.close();await new Promise(r=>server.close(r))}
