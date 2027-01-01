import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const base=new URL('../src/',import.meta.url),read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const extract=(p,n,methods)=>{const a=ast(p),nodes=cls(a,n).members.filter(m=>methods.includes(m.name?.getText(a)));assert.equal(nodes.length,methods.length);return nodes.map(m=>m.getText(a)).join('\n')}
const plain=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const settings='../../tabby-settings/src/components/'
const modalAST=ast(settings+'windTermImportModal.component.ts')
const modalClass=cls(modalAST,'WindTermImportModalComponent').getText(modalAST).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const hs=ast('services/hotkeys.service.ts'),hotkeys=cls(hs,'HotkeysService').getText(hs).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const rootMethods=['windTermLauncher','windTermDialog','windTermImporting','windTermDisposed','canImportWindTerm','windTermProviders','windTermLauncherDown','windTermLauncherUp','windTermLauncherBlur','ngOnDestroy','importWindTermSessions']
const root=plain('class ActualSettings extends BaseComponent{'+extract(settings+'profilesSettingsTab.component.ts','ProfilesSettingsTabComponent',rootMethods)+'}')
const x=ast('../../tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const keyboardSetup=plain('function attach(frontend){(function(){const keyboardEventHandler='+keyboard+';this.xterm.attachCustomKeyEventHandler('+action+')}).call(frontend)}')
const focus=plain('class ActualFrontend{'+extract('../../tabby-terminal/src/frontends/xtermFrontend.ts','XTermFrontend',['focus'])+'}')
const pugSource=read(settings+'profilesSettingsTab.component.pug')
const start=pugSource.indexOf('                button.btn.btn-secondary.ms-3.flex-shrink-0.windterm-import-launcher('),end=pugSource.indexOf('                div(ngbDropdown)',start)
assert.ok(start>=0&&end>start)
const button=pug.render(pugSource.slice(start,end).split('\n').map(line=>line.slice(16)).join('\n'))
const template=pug.render(read(settings+'windTermImportModal.component.pug'))
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Pipe,ViewChild,ElementRef,HostListener,Inject,NgZone,EventEmitter,inject} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser'
import {NgbModule,NgbModal,NgbActiveModal} from '@ng-bootstrap/ng-bootstrap'
import {Subject,filter,firstValueFrom} from 'rxjs';import {Terminal} from '@xterm/xterm'
import {WINDTERM_IMPORT_MAX_BYTES,windTermImportContext,planWindTermImport,materializeWindTermImport,parseWindTermSessions} from './components/windTermSessionImport.ts'
import {WorkspaceNavigatorKeyboard} from './components/workspaceNavigatorKeyboard.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'},WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
${plain(read('services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
${keyboardSetup}
${focus}
class BaseComponent{ngOnDestroy(){}}
${root}
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
${plain(modalClass)}
WindTermImportModalComponent.ctorParameters=()=>[{type:NgbActiveModal},{type:ElementRef}]
Component({selector:'windterm-session-import-modal',standalone:true,imports:[CommonModule,FormsModule,Translate],template:${JSON.stringify(template)}})(WindTermImportModalComponent)
const existing=()=>({profiles:[{id:'existing',type:'ssh',group:'old',name:'Existing',options:{host:'existing.local',port:22,user:'alice',password:'EXISTING-FAKE-SECRET'}}],groups:[{id:'old',name:'WindTerm import'}]})
let tx=[],hotkeyEvents=[],saves=0,notices=[],creates=0,enabled=['ssh','serial'],fail=false,ref
const original=JSON.parse(localStorage.getItem('wd-wind-import')||JSON.stringify(existing()))
const config={ready$:{toPromise:()=>Promise.resolve()},changed$:new Subject(),enabledServices:xs=>xs.filter(x=>!x.id||enabled.includes(x.id)),store:{...original,hotkeys:{home:['Home'],end:['End'],'ctrl-c':['Ctrl-C']},commandBlacklist:[]},save:async()=>{if(fail){config.store.groups.push({id:'concurrent',name:'Concurrent edit'});throw Error('synthetic save failure')}saves++;localStorage.setItem('wd-wind-import',JSON.stringify({profiles:config.store.profiles,groups:config.store.groups}));config.changed$.next()}}
const providers=['ssh','serial'].map(id=>({id,getNewTabParameters(){creates++;throw Error('unexpected connect')}}))
const hk=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'});hk.hotkey$.subscribe(id=>hotkeyEvents.push(id));window.emitHotkey=id=>hk._hotkey.next(id)
class Fixture extends ActualSettings{
 constructor(){super();const zone=inject(NgZone),ngb=inject(NgbModal);Object.assign(this,{config,profilesService:{getProviders:()=>providers,openNewTabForProfile(){creates++;throw Error('unexpected connect')}},translate:{instant:x=>x},platform:{showMessageBox:async o=>{notices.push(o.message);return{response:0}}},ngbModal:{open:(...args)=>ref=ngb.open(...args)}})
 window.snapshot=()=>({profiles:config.store.profiles,groups:config.store.groups,saves,notices,tx,hotkeyEvents,creates,modal:!!document.querySelector('windterm-session-import-modal')})
 window.forceClose=()=>zone.run(()=>ref.close(null))
 window.mutate=k=>zone.run(()=>{if(k==='config'){config.store.groups.push({id:'extra',name:'External'});config.changed$.next()}else if(k==='silent')config.store.profiles[0].name='Externally renamed';else if(k==='disable')enabled=['ssh'];else if(k==='restore')enabled=['ssh','serial'];else if(k==='fail')fail=true})
 window.forceTerminal=()=>window.term.focus();window.queuedTerminal=()=>window.frontend.focus()
 }
 ngAfterViewInit(){const area=document.querySelector('#term'),term=new Terminal({cols:60,rows:6});term.open(area);term.onData(s=>tx.push(...new TextEncoder().encode(s)));attach({xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:hk,input:{next:b=>tx.push(...b)},profileType:'ssh',isAlternateScreenActive:()=>false,logBrowseMode:false});window.term=term;window.frontend=Object.assign(new ActualFrontend(),{element:area,xterm:term});term.focus();window.ready=true}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,NgbModule,Translate],template:${JSON.stringify(button+'<div id="term"></div>')}})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'windterm-import-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const css=readFileSync(new URL('../../node_modules/bootstrap/dist/css/bootstrap.min.css',import.meta.url),'utf8')+readFileSync(new URL('../../node_modules/@xterm/xterm/css/xterm.css',import.meta.url),'utf8')+'#term{width:700px;height:160px}'
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><style>'+css+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>')}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1000,height:850}}),errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text())})
 const ready=()=>page.waitForFunction(()=>window.ready)
 await page.goto('http://127.0.0.1:'+server.address().port);await ready();page.setDefaultTimeout(10000)
 const opener=page.getByRole('button',{name:'Import WindTerm sessions',exact:true}),modal=page.locator('windterm-session-import-modal'),choose=modal.getByRole('button',{name:'Choose session file'}),cancel=modal.getByRole('button',{name:'Cancel'}),confirm=()=>modal.getByRole('button',{name:/^Import \d+ sessions$/})
 const snap=()=>page.evaluate(()=>window.snapshot()),open=async()=>{await opener.click();await modal.waitFor();await choose.focus();await page.waitForTimeout(250);await page.waitForFunction(()=>document.activeElement?.textContent.trim()==='Choose session file')},closed=()=>modal.waitFor({state:'detached'})
 const baseData=await snap()
 const ssh=(name='SSH 设备',target='alice@lab.local',group='研发/实验')=>({'session.protocol':'SSH','session.target':target,'session.label':name,'session.group':group,'session.port':22,'session.autoLogin':'SOURCE-FAKE-SECRET','process.arguments':'SOURCE-FAKE-COMMAND'})
 const serial={'session.protocol':'Serial','session.target':'COM192','session.label':'串口','session.group':'研发','serial.baudRate':115200,'session.logFilePath':'SOURCE-FAKE-PATH'}
 const rows=[ssh(),serial,ssh('Existing','alice@existing.local'),ssh('SSH 设备','alice@other.local'),{'session.protocol':'TELNET','session.target':'host'},ssh('bad','u:password@host')]
 const file=data=>({name:'user.sessions',mimeType:'application/json',buffer:Buffer.isBuffer(data)?data:Buffer.from(JSON.stringify(data))})
 const load=async data=>{await modal.locator('input[type=file]').setInputFiles(file(data));await page.waitForFunction(()=>!document.querySelector('windterm-session-import-modal')?.textContent.includes('Reading sessions'))}
 const unchanged=async()=>{const s=await snap();assert.deepEqual(s.profiles,baseData.profiles);assert.deepEqual(s.groups,baseData.groups);assert.equal(s.saves,0);assert.deepEqual(s.tx,[]);assert.deepEqual(s.hotkeyEvents,[]);assert.equal(s.creates,0)}
 // Actual native file chooser opens from a release-only button, not held Enter.
 await open();await page.keyboard.down('Enter');await page.waitForTimeout(80);assert.equal(await modal.count(),1)
 const chooserPromise=page.waitForEvent('filechooser');await page.keyboard.up('Enter');const chooser=await chooserPromise;await chooser.setFiles(file(rows))
 await modal.getByText('2 ready to import', {exact:false}).waitFor();assert.match(await modal.innerText(),/4 skipped \(2 conflicts\)/)
 assert.match(await modal.innerText(),/WindTerm import \(2\)/);assert.match(await modal.innerText(),/alice@lab.local:22/);assert.match(await modal.innerText(),/COM192/)
 assert.doesNotMatch(await modal.innerText(),/SOURCE-FAKE-|EXISTING-FAKE-/);await unchanged()
 await choose.focus();await page.keyboard.press('Home');await page.keyboard.press('End');await page.keyboard.press('Control+c');await page.evaluate(()=>window.emitHotkey('home'));await unchanged();await page.evaluate(()=>window.queuedTerminal());await page.waitForTimeout(100);assert.equal(await choose.evaluate(e=>e===document.activeElement),true)
 await page.keyboard.down('x');await page.keyboard.press('Escape');await modal.waitFor();await cancel.click();await modal.waitFor()
 await page.evaluate(()=>window.forceTerminal());await page.keyboard.down('x');await page.keyboard.up('x');await unchanged();await cancel.click();await closed();await unchanged()
 // Malformed and over-limit files do not expose raw values or save anything.
 for(const bad of [Buffer.from('invalid JSON'),Buffer.from([0xff,0xfe,0xfd]),Buffer.alloc(2*1024*1024+1,32)]){
  await open();await load(bad);await modal.getByRole('alert').waitFor();assert.equal(await confirm().isDisabled(),true);await cancel.click();await closed();await unchanged()
 }
 // A held opener character cannot open via another key/pointer, or escape to terminal.
 await opener.focus();await page.keyboard.down('x');await page.keyboard.press('Enter');assert.equal(await modal.count(),0)
 await opener.click();assert.equal(await modal.count(),0);await page.evaluate(()=>window.forceTerminal());await page.keyboard.down('x');await page.keyboard.up('x');await unchanged()
 await open();await load(rows);await choose.focus();await page.keyboard.down('x');await page.evaluate(()=>window.forceClose());await closed();await page.evaluate(()=>window.forceTerminal());await page.keyboard.down('x');await page.keyboard.up('x');await unchanged()
 // Stale config/provider both fail closed with no new session.
 await open();await load(rows);await page.evaluate(()=>window.mutate('config'));await confirm().click();await closed()
 let state=await snap();assert.equal(state.saves,0);assert.equal(state.profiles.length,1);assert.equal(state.groups.at(-1).id,'extra');assert.match(state.notices.at(-1),/changed while importing/)
 await open();await load(rows);await page.evaluate(()=>window.mutate('silent'));await confirm().click();await closed()
 state=await snap();assert.equal(state.profiles.length,1);assert.equal(state.profiles[0].name,'Externally renamed');assert.equal(state.saves,0)
 await open();await load(rows);await page.evaluate(()=>window.mutate('disable'));await confirm().click();await closed()
 state=await snap();assert.equal(state.saves,0);assert.equal(state.profiles.length,1)
 await page.evaluate(()=>window.mutate('restore'));await page.reload();await ready()
 // Explicit import only, existing config untouched, one save, exact isolated hierarchy.
 await open();await load(rows);assert.equal((await snap()).saves,0);await confirm().click();await closed()
 state=await snap();assert.equal(state.saves,1);assert.equal(state.creates,0);assert.deepEqual(state.tx,[])
 assert.deepEqual(state.profiles[0],baseData.profiles[0]);assert.deepEqual(state.groups[0],baseData.groups[0])
 assert.equal(state.profiles.length,3);assert.equal(state.groups.length,4)
 const a=state.profiles.find(p=>p.name==='SSH 设备'),b=state.profiles.find(p=>p.name==='串口'),root=state.groups.find(g=>g.name==='WindTerm import (2)'),lab=state.groups.find(g=>g.name==='研发'),room=state.groups.find(g=>g.name==='实验')
 assert.equal(lab.parentGroupId,root.id);assert.equal(room.parentGroupId,lab.id);assert.equal(a.group,room.id);assert.equal(b.group,lab.id)
 assert.equal(a.options.password,null);assert.deepEqual(a.options.scripts,[]);assert.deepEqual(a.options.privateKeys,[]);assert.equal(a.options.proxyCommand,null);assert.equal(a.options.recording.autoStart,false);assert.equal(b.options.baudrate,115200)
 assert.doesNotMatch(JSON.stringify(state.profiles.slice(1)),/SOURCE-FAKE-/)
 await page.reload();await ready();assert.deepEqual((await snap()).profiles,state.profiles);assert.deepEqual((await snap()).groups,state.groups)
 await open();await load(rows);assert.equal(await confirm().isDisabled(),true);await cancel.click();await closed()
 // Save failure rolls back exact additions but preserves concurrent unrelated edit.
 await open();await load([ssh('New unique','alice@another.local')]);await page.evaluate(()=>window.mutate('fail'));await confirm().click();await closed()
 const failed=await snap();assert.deepEqual(failed.profiles,state.profiles);assert.equal(failed.groups.at(-1).id,'concurrent');assert.equal(failed.saves,0);assert.equal(failed.creates,0);assert.deepEqual(failed.tx,[]);assert.match(failed.notices.at(-1),/Could not save/)
 // Positive control: deliberately focus xterm after release and send one byte.
 await page.evaluate(()=>window.forceTerminal());await page.keyboard.press('z');assert.deepEqual((await snap()).tx,[122]);await page.evaluate(()=>window.emitHotkey('home'));assert.deepEqual((await snap()).hotkeyEvents,['home'])
 assert.deepEqual(errors,[]);console.log(JSON.stringify({pass:true,actualNativeFileChooser:true,previewExact:true,credentialGuard:true,heldOutsideZero:true,forcedCloseZero:true,staleContext:true,saveRollback:true,exactHierarchy:true,repeatImportZero:true,sourceRows:6,imported:2,skipped:4,conflicts:2,deliberateTX:[122]}))
}finally{await browser?.close();await new Promise(r=>server.close(r))}
