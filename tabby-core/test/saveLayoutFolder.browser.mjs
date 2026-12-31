// Actual Angular saved-layout dialog, CoreCommandProvider menu command,
// SplitContainer serialization/recovery and real clone-deep/slugify/uuid.
// Browser fixture models connections; never accesses physical terminals.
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
const modalAST=ast('components/saveLayoutModal.component.ts')
const orphanGuard=modalAST.statements.filter(n=>ts.isFunctionDeclaration(n)||ts.isVariableStatement(n)).map(n=>n.getText(modalAST)).join('\n')
const dialog=cls(modalAST,'SaveLayoutModalComponent').getText(modalAST).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const hs=ast('services/hotkeys.service.ts')
const hotkeys=cls(hs,'HotkeysService').getText(hs).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const serialAST=ast('../../tabby-serial/src/components/serialTab.component.ts')
const hook=cls(serialAST,'SerialTabComponent').members.find(x=>x.name?.getText(serialAST)==='ngOnInit').body.statements.find(x=>x.getText(serialAST).includes('this.hotkeys.hotkey$')).getText(serialAST)
const baseAST=ast('../../tabby-terminal/src/api/baseTerminalTab.component.ts')
const baseClass=cls(baseAST,'BaseTerminalTabComponent')
const baseHook=baseClass.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(baseAST).includes("case 'ctrl-c'")).getText(baseAST)
const nav=baseClass.members.find(x=>x.name?.getText(baseAST)==='sendNavigationHotkey').getText(baseAST)
const template=pug.render(read('components/saveLayoutModal.component.pug'))
const cfgAst=ast('services/config.service.ts')
const cfgHelpers=cfgAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&['isStructuralMember','isNonStructuralObjectMember'].includes(n.name?.text)).map(n=>n.getText(cfgAst)).join('\n')
const configProxy=plain(cfgHelpers+'\n'+cls(cfgAst,'ConfigProxy').getText(cfgAst).replace(/^export /,''))
const methods=[
 ['SplitContainer','components/splitTab.component.ts','SplitContainer',['getAllTabs','normalize','serialize','snapshotLayout']],
 ['ActualSplit','components/splitTab.component.ts','SplitTabComponent',['getAllTabs','getRecoveryToken','getLayoutRecoveryToken','recoverContainer','getFocusedTab']],
 ['ActualRecovery','services/tabRecovery.service.ts','TabRecoveryService',['getFullRecoveryToken','recoverTab']],
 ['ActualSplitProvider','components/splitTab.component.ts','SplitTabRecoveryProvider',['applicableTo','recover']],
 ['ActualLayout','profiles.ts','SplitLayoutProfilesService',['createProfile','getNewTabParameters']],
 ['ActualLeaf','../../tabby-terminal/src/api/connectableTerminalTab.component.ts','ConnectableTerminalTabComponent',['getRecoveryToken']],
 ['ActualProfiles','services/profiles.service.ts','ProfilesService',['getSyncProfileGroups','resolveProfileGroup']],
 ['ActualCore','commands.ts','CoreCommandProvider',['provide','tabOrderCommands','layoutSaveGuard','saveSplitLayout']],
 ['ActualApp','services/app.service.ts','AppService',['getPinnedTabCount','getTabReorderBounds']],
 ['ActualFrontend','../../tabby-terminal/src/frontends/xtermFrontend.ts','XTermFrontend',['focus']],
].map(([name,p,klass,m])=>'class '+name+'{'+extract(p,klass,m)+'}').join('\n')
const x=ast('../../tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const keyboardSetup=plain('function attach(frontend){(function(){const keyboardEventHandler='+keyboard+';this.xterm.attachCustomKeyEventHandler('+action+')}).call(frontend)}')
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Pipe,Input,Output,ViewChild,ElementRef,HostListener,Inject,NgZone,EventEmitter,inject} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms'
import {bootstrapApplication} from '@angular/platform-browser';import {NgbModule,NgbModal,NgbActiveModal} from '@ng-bootstrap/ng-bootstrap'
import {Subject,filter} from 'rxjs';import {Terminal} from '@xterm/xterm'
import deepClone from 'clone-deep';import deepEqual from 'deep-equal';import slugify from 'slugify';import {v4 as uuidv4} from 'uuid';import {detachLayoutRecoveryToken} from './layoutRecoverySnapshot.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'}
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
const CommandLocation={TabHeaderMenu:'header',TabBodyMenu:'body',StartPage:'start',LeftToolbar:'left'},TAB_COLORS=[],require=()=>''
${plain(read('services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
${plain('class SerialAdapter{'+nav+' init(){'+hook+';'+baseHook+'}}')}
${plain(methods)}
${keyboardSetup}
${configProxy}
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
${plain(orphanGuard+'\n'+dialog)}
SaveLayoutModalComponent.ctorParameters=()=>[{type:NgbActiveModal},{type:ElementRef}]
Component({selector:'save-layout-modal',standalone:true,imports:[CommonModule,FormsModule,Translate],template:${JSON.stringify(template)}})(SaveLayoutModalComponent)
const folders=()=>[{id:'parent',name:'Servers'},{id:'dest',name:'Lab',parentGroupId:'parent'},{id:'other',name:'QA'}]
let saved=Number(localStorage.layoutSaves||0),created=0,tx=[],notices=[],history=0,waitCapture=null,releaseCapture=null,captureStarted=false,tokenReads=[],restoreOrderAfterSecond=false
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s??[],store:{groups:folders(),profiles:JSON.parse(localStorage.savedLayouts||'[]'),hotkeys:{home:['Home'],end:['End'],'ctrl-c':['Ctrl-C']},commandBlacklist:[]},save:async()=>{saved++;localStorage.layoutSaves=String(saved);localStorage.savedLayouts=JSON.stringify(config.store.profiles)}}
const profileService=Object.assign(new ActualProfiles(),{config,getRecentProfiles:()=>[]})
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
class Leaf extends ActualLeaf{
 constructor(id,parent,profile){super();this.id=id;this.title=id;this.displayTitle=id;this.parent=parent;this.profile=profile??new ConfigProxy({id:'saved-'+id,name:'Saved '+id,type:'ssh',options:{host:'synthetic-'+id,input:{mode:'text'}}},{id:'',name:'',type:'ssh',options:{host:'default',port:22,password:null,input:{mode:'text',echo:false}}});this.frontend={saveState(){history++;throw Error('terminal history captured')}};this.customTitle='';this.customTitleVisible=true;this.disableDynamicTitle=false;this.pinned=false}
 async getRecoveryToken(opts){tokenReads.push(this.id);if(waitCapture){captureStarted=true;await waitCapture}if(restoreOrderAfterSecond&&tokenReads.length===2){a.root.children.splice(0,2,a.leaves[0],inner);a.root.ratios=[.35,.65];restoreOrderAfterSecond=false}return this.unrecoverable?null:super.getRecoveryToken(opts)}
}
class SplitTabComponent extends ActualSplit{
 constructor(id,ids){super();this.id=id;this.displayTitle='Same';this.pinned=false;this.root=new SplitContainer();this.parent=null;this.leaves=ids.map(x=>new Leaf(x,this));this.focusedTab=this.leaves.at(-1);this.root.orientation='h';this.root.children=this.leaves.slice();this.root.ratios=ids.map(()=>1/ids.length);this.attachTabView=()=>{};this.tabRecovery=recovery;this.tabsService={create(params){created++;return new Leaf(params.inputs.profile.id.slice(6),null,params.inputs.profile)}}}
}
const recovery=Object.assign(new ActualRecovery(),{config,tabRecoveryProviders:[new ActualSplitProvider(),{applicableTo:async t=>t.type==='app:ssh-tab',recover:async t=>({type:Leaf,inputs:{profile:t.profile}})}]})
const a=new SplitTabComponent('A',['A1','A2','A3']),b=new SplitTabComponent('B',['B1'])
const inner=new SplitContainer();inner.orientation='v';inner.children=a.leaves.slice(1);inner.ratios=[.4,.6]
a.root.children=[a.leaves[0],inner];a.root.ratios=[.35,.65]
const initialRatios=[.35,.65],initialInner=[.4,.6]
const app=Object.assign(new ActualApp(),{tabs:[a,b],activeTab:b})
const layouts=Object.assign(new ActualLayout(),{id:'split-layout',config,notifications:{error:t=>notices.push(t)},translate:{instant:x=>x},splitTabRecoveryProvider:new ActualSplitProvider()})
const peer=Object.assign(new SerialAdapter(),{hotkeys,hasFocus:true,subscribeUntilDestroyed(o,f){o.subscribe(f)},logBrowseMode:false,frontendIsReady:false,frontend:{getSelection:()=>''},forEachFocusedTerminalPane(f){f(this)},sendInput(s){tx.push(...new TextEncoder().encode(s))}});peer.init()
let queuedFront,command,modal,lastRef
class Fixture{
 constructor(){const zone=inject(NgZone);modal=inject(NgbModal);const core=Object.assign(new ActualCore(),{app,profilesService:profileService,splitLayoutProfilesService:layouts,ngbModal:{open:(...args)=>lastRef=modal.open(...args)},translate:{instant:x=>x},hostApp:{platform:'windows'}})
 this.capture=async()=>{command=(await core.provide({tab:a})).find(c=>c.id==='core:save-split-tab-as-profile');if(!command)throw Error('layout command missing');return true}
 this.open=async()=>{await this.capture();return zone.run(()=>command.run())}
 window.capture=()=>this.capture();window.runCaptured=()=>zone.run(()=>command.run())
 window.queuedFocus=()=>queuedFront.focus();window.forceModalClose=()=>zone.run(()=>lastRef.close(null))
 window.reset=()=>zone.run(()=>{app.tabs=[a,b];a.root.children=[a.leaves[0],inner];a.root.ratios=initialRatios.slice();inner.ratios=initialInner.slice();inner.children=a.leaves.slice(1);for(const leaf of a.leaves){leaf.parent=a;leaf.unrecoverable=false}config.store.groups=folders();waitCapture=null;releaseCapture=null;captureStarted=false;tokenReads=[];restoreOrderAfterSecond=false;for(const leaf of a.leaves){leaf.profile.options.password=null;leaf.profile.options.port=22}})
 window.mutate=kind=>zone.run(()=>{if(kind==='root')app.tabs=[b];if(kind==='ratio')a.root.ratios[0]=.2;if(kind==='leaf'){inner.children=[a.leaves[2],a.leaves[1]]}if(kind==='folder'){config.store.groups[1]={...config.store.groups[1]}}if(kind==='ancestor')config.store.groups[0].name='Changed';if(kind==='deleteFolder')config.store.groups.splice(1,1);if(kind==='cycle')config.store.groups[0].parentGroupId='dest';if(kind==='duplicateFolder')config.store.groups.push({...config.store.groups[1]});if(kind==='profile')a.leaves[0].profile=new ConfigProxy({id:'saved-A1',type:'ssh',options:{host:'synthetic-A1',input:{mode:'text'}}},{id:'',type:'ssh',options:{host:'default',port:22,password:null,input:{mode:'text',echo:false}}});if(kind==='unrecoverable')a.leaves[1].unrecoverable=true;if(kind==='profileEdit'){a.leaves[0].profile.options.host='live-edited';a.leaves[0].profile.options.input.mode='binary'};if(kind==='transientOrder'){a.root.children.splice(0,2,inner,a.leaves[0]);a.root.ratios=[.2,.8];restoreOrderAfterSecond=true};if(kind==='inlinePassword')a.leaves[0].profile.options.password='synthetic-legacy-password';if(kind==='nonfinite')a.leaves[0].profile.options.port=Infinity})
 window.holdCapture=()=>{waitCapture=new Promise(r=>releaseCapture=r);captureStarted=false;tokenReads=[]}
 window.releaseCapture=()=>{const release=releaseCapture;waitCapture=null;releaseCapture=null;release?.()}
 window.snapshot=()=>({saved,created,tx:tx.slice(),notices:notices.slice(),history,active:app.activeTab.id,focused:app.activeTab.focusedTab.id,roots:app.tabs.map(t=>t.id),profiles:deepClone(config.store.profiles),captureStarted,tokenReads:tokenReads.slice(),modal:!!document.querySelector('save-layout-modal')})
 window.restoreSaved=async()=>{const profile=config.store.profiles[0],before=JSON.stringify(profile);const params=await layouts.getNewTabParameters(profile);const result=new params.type('restored',[]);await result.recoverContainer(result.root,params.inputs._recoveredState);const restored={orientation:result.root.orientation,ratios:result.root.ratios.slice(),inner:{orientation:result.root.children[1].orientation,ratios:result.root.children[1].ratios.slice()},ids:result.getAllTabs().map(t=>t.id)};result.root.ratios[0]=.1;const restoredProfile=new ConfigProxy(result.getAllTabs()[0].profile,{id:'',name:'',type:'ssh',options:{host:'default',port:22,password:null,input:{mode:'text',echo:false}}});restoredProfile.options.host='restored-edited';restoredProfile.options.input.mode='hex';assertUnused=JSON.stringify(profile)===before;return {restored,independent:assertUnused,created}}
 }
 ngAfterViewInit(){const area=document.querySelector('#term');const term=new Terminal({cols:80,rows:8});term.open(area);term.onData(s=>tx.push(...new TextEncoder().encode(s)));attach({xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,input:{next:b=>tx.push(...b)},profileType:'serial',isAlternateScreenActive:()=>false,logBrowseMode:false});queuedFront=Object.assign(new ActualFrontend(),{element:area,xterm:term});window.focusTerminal=()=>term.focus()}
}
let assertUnused=false
Component({selector:'fixture',standalone:true,imports:[CommonModule,NgbModule],template:'<button id="save-layout" (click)="open()">Save current layout</button><div id="term" style="width:760px;height:180px"></div>'})(Fixture)
bootstrapApplication(Fixture).then(()=>window.ready=true).catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'save-layout-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const bootstrap=readFileSync(new URL('../../node_modules/bootstrap/dist/css/bootstrap.min.css',import.meta.url),'utf8')+readFileSync(new URL('../../node_modules/@xterm/xterm/css/xterm.css',import.meta.url),'utf8')
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><html><head><style>'+bootstrap+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>')}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:800,height:600}}),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE',m.text())})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);page.setDefaultTimeout(10000);await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 const snap=()=>page.evaluate(()=>window.snapshot()),name=page.locator('#layout-name'),folder=page.locator('#layout-folder')
 const save=page.getByRole('button',{name:'Save',exact:true}),cancel=page.getByRole('button',{name:'Cancel',exact:true})
 const open=async()=>{await page.locator('#save-layout').click();await name.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('#layout-name'))}
 const closed=async()=>{await name.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement===document.querySelector('#save-layout'));await page.waitForTimeout(100)}
 const noChange=async count=>{const s=await snap();assert.equal(s.saved,count);assert.equal(s.profiles.length,count);assert.equal(s.created,0);assert.equal(s.history,0);assert.equal(s.active,'B');assert.equal(s.focused,'B1');assert.deepEqual(s.tx,[])}
 const assertLocal=async locator=>{await locator.focus();await page.evaluate(()=>window.queuedFocus());await page.waitForTimeout(80);assert.equal(await locator.evaluate(e=>e===document.activeElement),true);await page.keyboard.press('Home');await page.keyboard.press('End');await page.keyboard.press('Control+c');assert.deepEqual((await snap()).tx,[])}
 await open();assert.equal(await save.isDisabled(),true)
 assert.deepEqual(await folder.locator('option').allTextContents(),['Ungrouped','Servers','Servers / Lab','QA'])
 await name.fill('  Lab console layout  ')
 await assertLocal(name);await name.focus();await page.keyboard.press('Control+a');await page.keyboard.press('Control+c');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'  Lab console layout  ');await assertLocal(folder);await folder.focus();await page.keyboard.press('Home');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');assert.equal(await folder.inputValue(),'dest');await assertLocal(save);await assertLocal(cancel)
 await save.focus();await page.keyboard.down('Enter');assert.equal((await snap()).modal,true);await noChange(0);await page.keyboard.down('Enter');await page.keyboard.up('Enter');await closed();await noChange(1)
 const profile=(await snap()).profiles[0]
 assert.equal(profile.name,'Lab console layout');assert.equal(profile.group,'dest');assert.equal(profile.type,'split-layout')
 assert.equal(profile.options.recoveryToken.type,'app:split-tab');assert.deepEqual(profile.options.recoveryToken.ratios,[.35,.65]);assert.deepEqual(profile.options.recoveryToken.children[1].ratios,[.4,.6])
 assert.equal(profile.options.recoveryToken.children[0].savedState,false)
 await page.evaluate(()=>{window.mutate('ratio');window.mutate('profileEdit')});assert.deepEqual((await snap()).profiles[0],profile);await page.evaluate(()=>window.reset())
 // Blank/Cancel and stale root/structure/folder identity are nonmutating.
 await open();await name.fill('Cancel');await page.keyboard.down('Escape');assert.equal((await snap()).modal,true);await page.keyboard.up('Escape');await closed();await noChange(1)
 for(const kind of ['root','ratio','leaf','profile','folder','ancestor','deleteFolder','duplicateFolder']){
  await open();await name.fill('Stale '+kind);await folder.selectOption('dest');await page.evaluate(k=>window.mutate(k),kind);await save.click();await closed();await noChange(1);await page.evaluate(()=>window.reset())
 }
 await page.evaluate(async()=>{await window.capture();window.mutate('root');await window.runCaptured()});assert.equal((await snap()).modal,false);await noChange(1);await page.evaluate(()=>window.reset())
 // Capture is async: stale layout/folder while awaiting a leaf's token
 // must not save even when the dialog has already closed.
 for(const kind of ['ratio','folder']){
  await open();await name.fill('Async '+kind);await folder.selectOption('dest');await page.evaluate(()=>window.holdCapture());await save.click();await closed();await page.waitForFunction(()=>window.snapshot().captureStarted)
  await page.evaluate(k=>{window.mutate(k);window.releaseCapture()},kind);await page.waitForTimeout(150);await noChange(1);await page.evaluate(()=>window.reset())
 }
 await open();await name.fill('Transient order');await folder.selectOption('dest');await page.evaluate(()=>window.holdCapture());await save.click();await closed();await page.waitForFunction(()=>window.snapshot().captureStarted)
 await page.evaluate(()=>{window.mutate('transientOrder');window.releaseCapture()});await page.waitForFunction(()=>window.snapshot().saved===2);await noChange(2);assert.deepEqual((await snap()).tokenReads,['A1','A2','A3'])
 const transient=(await snap()).profiles[1].options.recoveryToken;assert.deepEqual(transient.ratios,[.35,.65]);assert.deepEqual([transient.children[0].profile.id,...transient.children[1].children.map(t=>t.profile.id)],['saved-A1','saved-A2','saved-A3']);await page.evaluate(()=>window.reset())
 for(const kind of ['inlinePassword','nonfinite']){
  await open();await name.fill('Rejected '+kind);await folder.selectOption('dest');await page.evaluate(k=>window.mutate(k),kind);await save.click();await closed();await noChange(2);await page.evaluate(()=>window.reset())
 }
 assert.deepEqual((await snap()).notices,['This layout contains an inline SSH password. Use the credential store before saving a new layout.','This layout could not be safely serialized. No profile was saved.'])
 await open();await name.fill('Incomplete layout');await folder.selectOption('dest');await page.evaluate(()=>window.mutate('unrecoverable'));await save.click();await closed();await noChange(2);assert.equal((await snap()).notices.at(-1),'This layout contains panes that cannot be restored. No profile was saved.');await page.evaluate(()=>window.reset())
 await open();await name.fill('Ungrouped layout');await save.click();await closed();await noChange(3);assert.equal('group' in (await snap()).profiles[2],false)
 // Fresh browser renderer reload reads persisted config, then explicit
 // recovery through actual provider reconstructs the normalized layout.
 await page.reload();await page.waitForFunction(()=>window.ready);await noChange(3)
 const loaded=await page.evaluate(()=>window.restoreSaved());assert.deepEqual(loaded.restored,{orientation:'h',ratios:[.35,.65],inner:{orientation:'v',ratios:[.4,.6]},ids:['A1','A2','A3']});assert.equal(loaded.independent,true);assert.equal(loaded.created,3)
 assert.deepEqual((await snap()).profiles[0],JSON.parse(JSON.stringify(profile)))
 assert.deepEqual((await snap()).tx,[]);await page.evaluate(()=>window.focusTerminal());await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90})
 assert.deepEqual((await snap()).tx,[27,91,72,27,91,70]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,folder:'dest',staleRootLayoutFolderRejected:true,asyncCaptureRejected:true,legacyUngrouped:true,persistedReload:true,restored:loaded.restored,noHistory:true,unrecoverableRejected:true,actualConfigProxyDetached:true,transientTopologyCapturedExactly:true,inlinePasswordRejected:true,unsafeTokenRejected:true,positive:(await snap()).tx}))
 // Fresh renderer and empty store for dedicated held-key challenge.
 await page.evaluate(()=>localStorage.clear());await page.reload();await page.waitForFunction(()=>window.ready)
 const openFromTerm=async()=>{await page.evaluate(()=>{window.focusTerminal();window.capture().then(()=>window.runCaptured())});await name.waitFor();await page.waitForFunction(()=>document.activeElement===document.querySelector('#layout-name'));await name.fill('Cross hold')}
 const doCancel=async()=>{await name.focus();await page.keyboard.press('Escape');await name.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement?.matches('.xterm-helper-textarea'))}
 const expectOpen=async()=>{await page.waitForTimeout(80);assert.equal((await snap()).modal,true);await noChange(0)}
 for(const [first,second,button] of [['Escape','Enter',false],['Enter','Escape',false],['Space','Escape',true],['Escape','Space',true],['Space','Escape',false]]){
  await openFromTerm();if(button)await save.focus()
  await page.keyboard.down(first);await page.keyboard.down(second);await page.keyboard.up(second);await expectOpen()
  await page.keyboard.down(first);await page.keyboard.up(first);await expectOpen()
  await doCancel();await noChange(0)
 }
 // A click cannot release the local form while any closing action is held.
 for(const click of [save,cancel,page.locator('ngb-modal-window')]){
  await openFromTerm();await name.focus();await page.keyboard.down('Escape')
  if(click===save||click===cancel)await click.click();else await click.click({position:{x:8,y:8}})
  await expectOpen();await page.keyboard.down('Escape');await page.keyboard.up('Escape');await expectOpen();await doCancel();await noChange(0)
 }
 // Native focus transition invalidates close even if release occurs on the
 // enclosing modal window. A fresh stroke remains functional.
 await openFromTerm();await name.focus();await page.keyboard.down('Enter');await page.locator('ngb-modal-window').focus();await page.keyboard.up('Enter');await expectOpen();await doCancel();await noChange(0)
 await openFromTerm();await name.focus();await page.keyboard.down('Escape');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await page.keyboard.down('Escape');await page.keyboard.up('Escape');await expectOpen();await doCancel();await noChange(0)
 // Cross-key blur: a fresh different closing key cannot retire the
 // first held key even after blur. Test trusted CDP keyboard events.
 for(const [first,second,button] of [['Enter','Escape',false],['Escape','Enter',false],['Space','Escape',true],['Escape','Space',true]]){
  await openFromTerm();if(button)await save.focus()
  await page.keyboard.down(first);await page.evaluate(()=>window.dispatchEvent(new Event('blur')))
  await page.keyboard.down(second);await page.keyboard.up(second);await expectOpen()
  await page.keyboard.down(first);await page.keyboard.up(first);await expectOpen();await doCancel();await noChange(0)
 }
 // A lost OS release may be recovered by a trusted fresh stroke of the
 // SAME key. Neither a synthetic release nor different key closes.
 const cdp=await page.context().newCDPSession(page)
 await openFromTerm();await page.keyboard.down('Escape');await page.evaluate(()=>window.dispatchEvent(new Event('blur')));await cancel.click();await expectOpen()
 await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keyup',{key:'Escape',bubbles:true,cancelable:true})));await expectOpen()
 await cancel.click();await expectOpen()
 await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true})))
 await page.keyboard.up('Enter');await expectOpen()
 await name.focus();await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27,autoRepeat:false})
 await page.keyboard.up('Escape');await name.waitFor({state:'detached'});await noChange(0)
 // Force real terminal focus while the modal exists. Its scoped capture
 // must intercept held closing-key repeats before xterm receives them.
 await openFromTerm();await page.keyboard.down('Enter');await page.evaluate(()=>window.focusTerminal())
 assert.equal(await page.evaluate(()=>document.activeElement?.matches('.xterm-helper-textarea')),true)
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');await expectOpen()
 await doCancel();await noChange(0)
 // Normal Space typing, Enter and mouse cancel still work.
 await openFromTerm();await name.fill('');await name.press('a');await name.press('Space');await name.press('b');assert.equal(await name.inputValue(),'a b');await name.press('Enter');await name.waitFor({state:'detached'});await noChange(1)
 await openFromTerm();await cancel.click();await name.waitFor({state:'detached'});await noChange(1)
 await openFromTerm();await page.locator('ngb-modal-window').click({position:{x:8,y:8}});await name.waitFor({state:'detached'});await noChange(1)
 // External forced close while Enter is down; component teardown must
 // preserve only the held-key quarantine until the actual release.
 await openFromTerm();await page.keyboard.down('Enter');await page.evaluate(()=>window.forceModalClose());await name.waitFor({state:'detached'});await page.waitForFunction(()=>document.activeElement?.matches('.xterm-helper-textarea'))
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');await noChange(1)
 await page.evaluate(()=>window.focusTerminal());await page.keyboard.press('Escape');await page.keyboard.press('Enter');await page.keyboard.press('Space');assert.deepEqual((await snap()).tx,[27,13,32]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,actualNgbModalXterm:true,crossClosingChords:5,heldClickGuard:3,focusBlurRelease:true,crossBlurChords:4,realOutsideXtermFocus:true,syntheticReleaseRejected:true,sameKeyRecovery:true,forcedCloseQuarantine:true,positive:(await snap()).tx}))

}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
