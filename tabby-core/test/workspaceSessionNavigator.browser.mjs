// Real Angular NgbModal/HotkeysService/xterm and actual app-root methods.
// Synthetic loopback byte sinks only, no network or physical hardware.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const base=new URL('../src/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const extract=(p,n,methods)=>{const a=ast(p),nodes=cls(a,n).members.filter(m=>methods.includes(m.name?.getText(a)));assert.equal(nodes.length,methods.length);return nodes.map(m=>m.getText(a)).join('\n')}
const plain=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const path='components/workspaceSessionNavigatorModal.component.ts',modalAST=ast(path)
const dialog=cls(modalAST,'WorkspaceSessionNavigatorModalComponent').getText(modalAST).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const hs=ast('services/hotkeys.service.ts'),hotkeys=cls(hs,'HotkeysService').getText(hs).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const rootMethods=['canBrowseWorkspaceSessions','workspaceNavigatorLauncherDown','workspaceNavigatorLauncherUp','workspaceNavigatorLauncherBlur','workspaceNavigatorAdapter','workspaceNavigatorRows','browseWorkspaceSessions']
const root=plain('class ActualRoot{'+extract('components/appRoot.component.ts','AppRootComponent',rootMethods)+'}')
const x=ast('../../tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const keyboardSetup=plain('function attach(frontend){(function(){const keyboardEventHandler='+keyboard+';this.xterm.attachCustomKeyEventHandler('+action+')}).call(frontend)}')
const focus=plain('class ActualFrontend{'+extract('../../tabby-terminal/src/frontends/xtermFrontend.ts','XTermFrontend',['focus'])+'}')
const pugSource=read('components/appRoot.component.pug')
const start=pugSource.indexOf('        button.btn.workspace-menu-button.workspace-address-navigator('),end=pugSource.indexOf('        button.btn.workspace-menu-button.workspace-address-locate(',start);assert.ok(start>=0&&end>start)
const button=pug.render(pugSource.slice(start,end).split('\n').map(line=>line.slice(8)).join('\n'))
const template=pug.render(read('components/workspaceSessionNavigatorModal.component.pug'))
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Pipe,Input,ViewChild,ElementRef,HostListener,Inject,NgZone,EventEmitter,inject} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser'
import {NgbModule,NgbModal,NgbActiveModal} from '@ng-bootstrap/ng-bootstrap'
import {Subject,filter,firstValueFrom} from 'rxjs';import {Terminal} from '@xterm/xterm'
import {getOpenSessions,selectOpenSession,savedProfileKey} from './components/profileTreeOpenSessions.ts'
import {navigatorRows,navigatorScopeMatches,sameNavigatorRow} from './components/workspaceSessionNavigator.ts'
import {WorkspaceNavigatorKeyboard} from './components/workspaceNavigatorKeyboard.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'},WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
${plain(read('services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
${keyboardSetup}
${focus}
${root}
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
${plain(dialog)}
WorkspaceSessionNavigatorModalComponent.ctorParameters=()=>[{type:NgbActiveModal},{type:ElementRef}]
Component({selector:'workspace-session-navigator-modal',standalone:true,imports:[CommonModule,FormsModule,Translate],template:${JSON.stringify(template)}})(WorkspaceSessionNavigatorModalComponent)
const groups=()=>[{id:'parent',name:'Lab'},{id:'a',name:'Room A',parentGroupId:'parent'},{id:'b',name:'Room B',parentGroupId:'parent'},{id:'other',name:'Other'}]
const profiles=()=>[{id:'ssh-a',type:'ssh',name:'Same',group:'a',options:{host:'a.local',port:22,password:'SYNTHETIC_SECRET'}},{id:'serial-b',type:'serial',name:'Same',group:'b',options:{port:'COM3'}},{id:'ssh-c',type:'ssh',name:'Same',group:'other',options:{host:'c.local',port:22}},{id:'dup',type:'ssh',name:'Duplicate',options:{host:'user:secret'}},{id:'dup',type:'ssh',name:'Duplicate'}]
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{groups:groups(),profiles:profiles(),profileBlacklist:[],hotkeys:{},commandBlacklist:[]}}
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
let creates=0,saves=0,located=[],tx={A1:[],A2:[],B1:[],Q1:[]},activeRoot=null,filterTree=false
class Leaf{constructor(id,profile){this.id=id;this.profile=profile;this.displayTitle=profile.name;this.parent=null}}
class SplitTabComponent{constructor(id,leaves){this.id=id;this.leaves=leaves;this.focused=leaves[0];for(const l of leaves)l.parent=this}getAllTabs(){return this.leaves}getFocusedTab(){return this.focused}focus(t){if(!this.leaves.includes(t))throw Error('wrong leaf');this.focused=t;t.term.focus()}}
const a1=new Leaf('A1',config.store.profiles[0]),a2=new Leaf('A2',config.store.profiles[0]),b1=new Leaf('B1',config.store.profiles[1]),q1=new Leaf('Q1',{type:'ssh',name:'Quick',options:{host:'q.local',port:22}})
const a=new SplitTabComponent('A',[a1,a2]),b=new SplitTabComponent('B',[b1]),q=new SplitTabComponent('Q',[q1])
const app={tabs:[a,b,q],get activeTab(){return activeRoot},selectTab(root){if(!this.tabs.includes(root))throw Error('wrong root');activeRoot=root;root.getFocusedTab().term.focus()}}
activeRoot=a
const actualProfiles={getProviders:()=>[{id:'ssh'},{id:'serial'}]}
let ref,rootInstance
class Fixture extends ActualRoot{
 constructor(){super();const zone=inject(NgZone),ngb=inject(NgbModal);Object.assign(this,{hotkeys,config,app,profiles:actualProfiles,translate:{instant:x=>x},showWorkbench:true,workspaceFocusLayout:false,workspaceAddressEditing:false,workspaceNavigatorOpen:false,showProfileSidebar:true,workspaceProfileTree:{canRevealSavedProfile:p=>!filterTree, revealSavedProfile:(p,guard)=>{if(guard())located.push(p.id)}},ngbModal:{open:(...args)=>ref=ngb.open(...args)}})
 rootInstance=this
 window.snapshot=()=>({active:app.activeTab.id,leaf:app.activeTab.getFocusedTab().id,tx:JSON.parse(JSON.stringify(tx)),located:located.slice(),creates,saves,modal:!!document.querySelector('workspace-session-navigator-modal'),enabled:hotkeys.isEnabled(),roots:app.tabs.map(t=>t.id)})
 window.mutate=kind=>zone.run(()=>{if(kind==='targetReplace')config.store.profiles[1]={...config.store.profiles[1]};if(kind==='targetGroup')config.store.groups[2]={...config.store.groups[2]};if(kind==='targetEndpoint')config.store.profiles[1].options.port='COM9';if(kind==='sourceChange'){activeRoot=q;q1.term.focus()}if(kind==='closeLive')a.leaves=[a1];if(kind==='filter')filterTree=true;if(kind==='hidden')this.showProfileSidebar=false})
 window.reset=()=>zone.run(()=>{config.store.groups=groups();config.store.profiles=profiles();a1.profile=config.store.profiles[0];a2.profile=config.store.profiles[0];b1.profile=config.store.profiles[1];a.leaves=[a1,a2];a.focused=a1;activeRoot=a;filterTree=false;this.showProfileSidebar=true;located=[]})
 window.addMany=()=>zone.run(()=>{for(let i=0;i<220;i++)config.store.profiles.push({id:'bulk-'+i,type:'ssh',name:'Bulk '+i,group:'a',options:{host:'bulk.local'}})})
 window.forceTerminal=()=>a1.term.focus()
 window.queuedTerminal=()=>a1.frontend.focus()
 window.forceClose=()=>zone.run(()=>ref.close(null))
 }
 get currentConnectionTab(){return app.activeTab.getFocusedTab()}
 ngAfterViewInit(){for(const l of [a1,a2,b1,q1]){const area=document.querySelector('#term-'+l.id),term=new Terminal({cols:45,rows:5});term.open(area);term.onData(s=>tx[l.id].push(...new TextEncoder().encode(s)));attach({xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,input:{next:b=>tx[l.id].push(...b)},profileType:l.profile.type,isAlternateScreenActive:()=>false,logBrowseMode:false});l.term=term;l.frontend=Object.assign(new ActualFrontend(),{element:area,xterm:term});term.write('RX:'+l.id+' one\\r\\n')}window.ready=true}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,NgbModule,Translate],template:${JSON.stringify(button+'<div id="term-A1"></div><div id="term-A2"></div><div id="term-B1"></div><div id="term-Q1"></div>')}})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'navigator-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const css=readFileSync(new URL('../../node_modules/bootstrap/dist/css/bootstrap.min.css',import.meta.url),'utf8')+readFileSync(new URL('../../node_modules/@xterm/xterm/css/xterm.css',import.meta.url),'utf8')+'[id^=term-]{width:600px;height:90px}'+read('components/openSessionFinderModal.component.scss')
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><style>'+css+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>')}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:900,height:650}}),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);page.setDefaultTimeout(10000)
 const opener=page.getByRole('button',{name:'Browse sessions'}),modal=page.locator('workspace-session-navigator-modal'),scope=page.locator('#workspace-navigator-scope'),search=page.locator('#workspace-navigator-search'),rows=page.locator('.workspace-navigator-row'),cancel=modal.getByRole('button',{name:'Cancel'})
 const snap=()=>page.evaluate(()=>window.snapshot()),open=async()=>{await opener.click();await modal.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('#workspace-navigator-search'))},closed=async()=>{await modal.waitFor({state:'detached'});await page.waitForFunction(()=>window.snapshot().enabled);await page.waitForTimeout(100)}
 const noTX=async()=>{const x=await snap();assert.deepEqual(x.tx,{A1:[],A2:[],B1:[],Q1:[]});assert.equal(x.creates,0);assert.equal(x.saves,0);assert.deepEqual(x.roots,['A','B','Q'])}
 const rowText=()=>rows.allTextContents(),reset=()=>page.evaluate(()=>window.reset())
 await open();assert.equal(await scope.inputValue(),'folder');assert.equal(await rows.count(),3);assert.ok((await rowText()).every(x=>x.includes('Room A')));assert.ok(!(await rowText()).join('').includes('SYNTHETIC_SECRET'))
 await scope.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');assert.equal(await scope.inputValue(),'level');assert.equal(await rows.count(),5);assert.ok((await rowText()).some(x=>x.includes('COM3')))
 await scope.selectOption('protocol');assert.equal(await rows.count(),5);assert.ok((await rowText()).some(x=>x.includes('q.local')))
 await scope.selectOption('all');assert.equal(await rows.count(),7);await search.fill('COM3');assert.equal(await rows.count(),2)
 await search.focus();await page.evaluate(()=>window.queuedTerminal());await page.waitForTimeout(100);assert.equal(await search.evaluate(e=>document.activeElement===e),true)
 await page.locator('ngb-modal-window').focus();await page.evaluate(()=>window.queuedTerminal());await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>document.activeElement.matches('ngb-modal-window')),true);await search.focus()
 await page.keyboard.press('ArrowDown');assert.equal(await rows.first().evaluate(e=>document.activeElement===e),true)
 await page.keyboard.down('Enter');await page.keyboard.down('Enter');assert.equal((await snap()).modal,true);await page.keyboard.up('Enter');await closed();assert.equal((await snap()).leaf,'B1');await noTX()
 await reset();await open();await scope.selectOption('level');await search.fill('COM3');await rows.last().click();await closed();assert.deepEqual((await snap()).located,['serial-b']);assert.equal((await snap()).leaf,'A1');await noTX()
 for(const kind of ['targetReplace','targetGroup','targetEndpoint','sourceChange']){await reset();await open();await scope.selectOption('all');await search.fill('COM3');await page.evaluate(k=>window.mutate(k),kind);await rows.last().click();await closed();assert.deepEqual((await snap()).located,[]);await noTX()}
 await reset();await open();await page.evaluate(()=>window.mutate('closeLive'));await rows.nth(1).click();await closed();assert.equal((await snap()).leaf,'A1');await noTX()
 for(const kind of ['filter','hidden']){await reset();await page.evaluate(k=>window.mutate(k),kind);await open();await scope.selectOption('all');await search.fill('COM3');assert.equal(await rows.last().isDisabled(),true);assert.equal(await rows.first().isDisabled(),false);await cancel.click();await closed();await noTX()}
 await reset();await page.evaluate(()=>window.addMany());await open();assert.equal(await rows.count(),200);assert.ok((await modal.textContent()).includes('Showing the first 200 matches'));await search.fill('Bulk 219');assert.equal(await rows.count(),1);await cancel.click();await closed();await noTX()
 await reset()
 for(const [first,second] of [['Escape','Enter'],['Space','Enter']]){
  await opener.focus();await page.keyboard.down(first);await page.keyboard.down(second);await page.keyboard.up(second);await page.keyboard.down(first);await page.keyboard.up(first);assert.equal((await snap()).modal,false);await noTX()
 }
 await opener.focus();await page.keyboard.down('Enter');await opener.click();assert.equal((await snap()).modal,false);await page.evaluate(()=>window.forceTerminal());await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.equal((await snap()).modal,false);await noTX()
 // Launcher and modal key releases, cross-held blur, real xterm focus race,
 // ordinary form controls and forced closure quarantine.
 await opener.focus();await page.keyboard.down('Enter');await page.keyboard.down('Enter');assert.equal((await snap()).modal,false);await page.keyboard.up('Enter');await modal.waitFor();await search.focus()
 await page.keyboard.down('Enter');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.down('Escape');await page.keyboard.up('Escape');assert.equal((await snap()).modal,true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.equal((await snap()).modal,true);await page.keyboard.press('Escape');await closed();await noTX()
 await open();await rows.first().focus();await page.keyboard.down('Space');await page.keyboard.down('Escape');await page.keyboard.up('Escape');await page.keyboard.down('Space');await page.keyboard.up('Space');assert.equal((await snap()).modal,true);await cancel.click();await closed();await noTX()
 await open();await search.focus();await page.keyboard.down('Enter');await page.evaluate(()=>window.forceTerminal());assert.equal(await page.evaluate(()=>document.activeElement.matches('.xterm-helper-textarea')),true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await page.keyboard.press('z');assert.equal((await snap()).modal,true);await search.focus();await page.keyboard.press('Escape');await closed();await noTX()
 await open();await search.focus();await page.keyboard.down('Enter');await cancel.click();assert.equal((await snap()).modal,true);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await page.keyboard.press('Escape');await closed();await noTX()
 // Held printable text must not leak through Escape or mouse cancel.
 for(const close of ['escape','mouse']){
  await open();await search.focus();await page.keyboard.down('x');assert.equal(await search.inputValue(),'x')
  if(close==='escape')await page.keyboard.press('Escape');else await cancel.click()
  assert.equal((await snap()).modal,true);await page.keyboard.down('x');await page.keyboard.up('x');assert.equal((await snap()).modal,true);await search.focus();await search.fill('');await search.press('a');await search.press('Space');await search.press('b');assert.equal(await search.inputValue(),'a b')
  await page.keyboard.press('Escape');await closed();await noTX()
 }
 // Blur with lost physical release cannot be retired by a different key or
 // synthetic release; a fresh same-code stroke is a safe recovery.
 await open();await search.focus();await page.keyboard.down('x');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.press('Escape');assert.equal((await snap()).modal,true)
 await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keyup',{key:'x',code:'KeyX',bubbles:true,cancelable:true})));await cancel.click();assert.equal((await snap()).modal,true)
 await search.focus();const cdp=await page.context().newCDPSession(page)
 await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'x',code:'KeyX',windowsVirtualKeyCode:88,autoRepeat:false});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'x',code:'KeyX',windowsVirtualKeyCode:88});await page.keyboard.up('x')
 await page.keyboard.press('Escape');await closed();await noTX()
 // A forced close of a held printable key also quarantines just that code.
 await open();await search.focus();await page.keyboard.down('x');await page.evaluate(()=>window.forceClose());await closed();await page.evaluate(()=>window.forceTerminal());await page.keyboard.down('x');await page.keyboard.up('x');await noTX()
 await open();await search.focus();await page.keyboard.down('Escape');await page.keyboard.down('Enter');await page.evaluate(()=>window.forceClose());await closed();await page.evaluate(()=>window.forceTerminal());await page.keyboard.down('Escape');await page.keyboard.up('Escape');await page.keyboard.down('Enter');await page.keyboard.up('Enter');await noTX()
 await page.evaluate(()=>window.forceTerminal());await page.keyboard.press('z');assert.deepEqual((await snap()).tx,{A1:[122],A2:[],B1:[],Q1:[]});assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,scopeCounts:[3,5,5,7],mixedProtocol:true,staleIdentityRejected:true,hiddenFilterLocateDisabled:true,liveExactSelection:true,savedLocateNoFocusChange:true,heldKeysNoTX:true,launcherCrossKeysNoTX:true,heldPrintableNoTX:true,sameCodeRecovery:true,forcedCloseNoTX:true,renderedBound200:true,positiveHex:'7a'}))
}finally{await browser?.close();await new Promise(r=>server.close(r))}
