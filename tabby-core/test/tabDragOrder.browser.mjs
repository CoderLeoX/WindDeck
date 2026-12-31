import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'

// Actual locked Angular CDK 15.2.9 pointer events, production drag handlers,
// AppService order and recovery methods, and a real xterm positive TX sink.
const base=new URL('../src/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const methods=(p,n,names)=>{
 const a=ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
 return a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n).members
  .filter(m=>names.includes(m.name?.getText(a))).map(m=>m.getText(a)).join('\n')
}
const tr=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const service=tr('class ActualApp{'+methods('services/app.service.ts','AppService',['getPinnedTabCount','getTabReorderBounds','clampTabIndexToBounds','moveTabToIndex','emitTabDragStarted','emitTabDragEnded','emitTabsChanged','moveDraggedRootTabToIndex','rootTabDrag'])+'}')
const root=tr('class ActualRoot{'+methods('components/appRoot.component.ts','AppRootComponent',['onTabsReordered'])+'}')
const header=tr('class ActualHeader{'+methods('components/tabHeader.component.ts','TabHeaderComponent',['onTabDragStart','onTabDragEnd'])+'}')
const appSource=read('services/app.service.ts')
const subscription=appSource.slice(appSource.indexOf('        this.tabsChanged$.subscribe(() => {'),appSource.indexOf('        setInterval(() => {',appSource.indexOf('        this.tabsChanged$.subscribe(() => {')))
assert.ok(subscription.includes('this.recoveryStateChangedHint.next()'))
const recovery=tr('class ActualRecovery{'+methods('services/tabRecovery.service.ts','TabRecoveryService',['saveTabs','recoverTabs'])+'}')
const headerText=read('components/tabHeader.component.pug')
const name=pug.render(headerText.slice(headerText.indexOf('.name('),headerText.indexOf('.buttons')))
const entry=`
import 'zone.js';import '@angular/compiler';import {Component,Input,NgZone,inject} from '@angular/core';import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser';import {DragDropModule} from '@angular/cdk/drag-drop';import {BehaviorSubject,Subject} from 'rxjs';import {Terminal} from '@xterm/xterm';
${service}
${root}
${header}
${recovery}
class SplitTabComponent{}
const tabs=()=>['P1','P2','A','B','C'].map(id=>({id,title:id,displayTitle:id,pinned:id.startsWith('P'),parent:null,focused:id+'2'}))
let zone,changes=0,events=[],tx=[],connects=0
const app=new ActualApp();app.tabs=tabs();app.activeTab=app.tabs[2];app.tabDragActive=new BehaviorSubject(null);app.tabsChanged=new Subject();app.tabsChanged$=app.tabsChanged;app.recoveryStateChangedHint=new Subject()
const rec=new ActualRecovery();rec.enabled=true;rec.config={store:{recoverTabs:true}};rec.getFullRecoveryToken=async t=>({id:t.id,pinned:t.pinned});rec.recoverTab=async t=>({...t,title:t.id,displayTitle:t.id,parent:null,focused:t.id+'2'})
let pending=Promise.resolve();app.tabsChanged.subscribe(()=>{changes++;pending=rec.saveTabs(app.tabs)});(function(){${subscription}}).call(app)
app.selectTab=tab=>{app.activeTab=tab;events.push({kind:'click',tab:tab.id})}
app.wrapAndAddTab=()=>{connects++;throw Error('unexpected reparent')}
const cfg={store:{terminal:{hideCloseButton:false,hideTabOptionsButton:false}}}
class Header extends ActualHeader{app=app;config=cfg}
Input()(Header.prototype,'tab');Input()(Header.prototype,'index')
Component({selector:'tab-header',standalone:true,imports:[CommonModule,DragDropModule],template:'<span class="index">{{index+1}}</span>'+${JSON.stringify(name)}})(Header)
class Fixture extends ActualRoot{
 constructor(){super();zone=inject(NgZone);this.app=app;this.orientation='horizontal';window.fixture=this;window.snapshot=async()=>{await pending;return {order:app.tabs.map(t=>t.id),active:app.activeTab.id,leaf:app.activeTab.focused,changes,events,tx,connects,stored:JSON.parse(localStorage.tabsRecovery||'[]').map(t=>t.id)}}}
 ngAfterViewInit(){const term=new Terminal({cols:70,rows:8});term.open(document.querySelector('#term'));term.onData(s=>tx.push({peer:app.activeTab.focused,hex:[...new TextEncoder().encode(s)]}));window.term=term;term.focus();window.ready=true}
 onTabsReordered(e){events.push({kind:'drop',same:e.previousContainer===e.container,over:e.isPointerOverContainer,index:e.currentIndex,previous:e.previousIndex,tab:e.item.data.id});super.onTabsReordered(e)}
 reset(orientation='horizontal'){zone.run(()=>{app.tabs=tabs();app.activeTab=app.tabs[2];events=[];changes=0;tx=[];connects=0;pending=rec.saveTabs(app.tabs);this.orientation=orientation})}
 mutate(kind){zone.run(()=>{if(kind==='pin')app.tabs[4].pinned=true;if(kind==='swap')[app.tabs[3],app.tabs[4]]=[app.tabs[4],app.tabs[3]];if(kind==='remove')app.tabs.splice(3,1);if(kind==='close-other')app.tabs.splice(4,1);if(kind==='replace')app.tabs[3]={...app.tabs[3]};if(kind==='transient'){[app.tabs[3],app.tabs[4]]=[app.tabs[4],app.tabs[3]];app.tabsChanged.next();[app.tabs[3],app.tabs[4]]=[app.tabs[4],app.tabs[3]];app.tabsChanged.next();changes=0}})}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,DragDropModule,Header],template:'<div class="tabs" cdkDropList [cdkDropListOrientation]="orientation" [class.vertical]="orientation===&quot;vertical&quot;" (cdkDropListDropped)="onTabsReordered($event)"><tab-header *ngFor="let tab of app.tabs; let idx=index" [tab]="tab" [index]="idx" [attr.data-id]="tab.id" (click)="app.selectTab(tab)"></tab-header></div><div id="outside">Outside strip</div><div id="term"></div>'})(Fixture)
;(async()=>{const restored=await rec.recoverTabs();if(restored.length){app.tabs=restored;app.activeTab=app.tabs.find(t=>t.id==='A')}await bootstrapApplication(Fixture)})().catch(console.error)
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'tab-drag-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><style>body{margin:0}.tabs{display:flex;width:750px;height:48px;background:#ccc}.tabs.vertical{width:160px;height:auto;flex-direction:column}.tabs tab-header{height:48px;width:145px;display:flex;background:#eee;border:1px solid #aaa;box-sizing:border-box;align-items:center;flex:none}.name{flex:1;cursor:move}.index{padding:6px}.cdk-drag-placeholder{opacity:.1}#outside{position:absolute;top:300px;left:400px;width:400px;height:60px;background:#ccc}#term{position:absolute;top:380px;width:700px;height:170px}</style><fixture></fixture><script src="/fixture.js"></script>')}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const p=await browser.newPage({viewport:{width:900,height:650}}),errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 await p.goto('http://127.0.0.1:'+server.address().port);await p.waitForFunction(()=>window.ready);p.setDefaultTimeout(5000)
 const snap=()=>p.evaluate(()=>window.snapshot())
 const pos=async id=>{const b=await p.locator('tab-header[data-id="'+id+'"] .name').boundingBox();assert.ok(b);return{x:b.x+b.width/2,y:b.y+b.height/2}}
 const start=async id=>{const a=await pos(id);await p.mouse.move(a.x,a.y);await p.mouse.down();await p.mouse.move(a.x+8,a.y+3,{steps:3})}
 const finish=async (x,y)=>{await p.mouse.move(x,y,{steps:16});await p.mouse.up();await p.waitForTimeout(350)}
 const reset=(orientation='horizontal')=>p.evaluate(o=>window.fixture.reset(o),orientation).then(()=>p.waitForTimeout(60))
 const before=['P1','P2','A','B','C']
 await reset();await start('B');await finish(735,25);const inside=await snap();console.log('inside',JSON.stringify(inside));assert.deepEqual(inside.order,['P1','P2','A','C','B'])
 await p.reload();await p.waitForFunction(()=>window.ready);assert.deepEqual((await snap()).order,inside.order);assert.equal((await snap()).active,'A')
 await reset()
 await start('B');await p.mouse.move(735,25,{steps:16});await finish(600,330);const outside=await snap();console.log('outside',JSON.stringify(outside))
 // Baseline may be deliberately re-run with former source as negative proof.
 if(process.env.WD_DRAG_BASELINE){
  assert.deepEqual(outside.order,['P1','P2','A','C','B']);assert.equal(outside.events.find(e=>e.kind==='drop').over,false)
 }else{
  assert.deepEqual(inside.order,['P1','P2','A','C','B']);assert.equal(inside.changes,1)
  assert.deepEqual(outside.order,before);assert.equal(outside.changes,0);assert.deepEqual(outside.stored,before)
  const zero=async expected=>{const x=await snap();assert.deepEqual(x.order,expected);assert.equal(x.changes,0);assert.equal(x.active,'A');assert.equal(x.leaf,'A2');assert.equal(x.connects,0);assert.deepEqual(x.tx,[]);return x}
  await reset();const small=await pos('B');await p.mouse.move(small.x,small.y);await p.mouse.down();await p.mouse.move(small.x+1,small.y+1);await p.mouse.up()
  const click=await snap();assert.deepEqual(click.order,before);assert.equal(click.active,'B');assert.equal(click.changes,0);assert.deepEqual(click.events,[{kind:'click',tab:'B'}])
  await reset();const same=await pos('B');await start('B');await finish(same.x,same.y);const noOp=await zero(before);assert.equal(noOp.events.find(e=>e.kind==='drop')?.over,true)
  await reset();await start('B');await finish(20,25);const unpinned=await snap();assert.deepEqual(unpinned.order,['P1','P2','B','A','C']);assert.equal(unpinned.changes,1);assert.equal(unpinned.active,'A');assert.deepEqual(unpinned.tx,[])
  await reset();await start('P1');await finish(735,25);const pinned=await snap();assert.deepEqual(pinned.order,['P2','P1','A','B','C']);assert.equal(pinned.changes,1);assert.equal(pinned.active,'A');assert.deepEqual(pinned.tx,[])
  const stale=[]
  for(const [kind,expected] of [['pin',before],['swap',['P1','P2','A','C','B']],['close-other',['P1','P2','A','B']],['transient',before],['replace',before],['remove',['P1','P2','A','C']]]){
   await reset();await start('B');await p.evaluate(k=>window.fixture.mutate(k),kind);await p.waitForTimeout(30);await finish(20,25)
   const result=await zero(expected);if(!['replace','remove'].includes(kind)){const d=result.events.find(e=>e.kind==='drop');assert.ok(d?.over&&d.index!==d.previous,kind+' must witness a nontrivial stale drop')}stale.push({kind,result})
  }
  await reset('vertical');await start('B');await finish(80,231);const vertical=await snap();assert.deepEqual(vertical.order,['P1','P2','A','C','B']);assert.equal(vertical.changes,1);assert.equal(vertical.active,'A');assert.equal(vertical.leaf,'A2');assert.deepEqual(vertical.tx,[])
  await reset('vertical');await start('B');await p.mouse.move(80,231,{steps:16});await finish(600,330);const verticalOutside=await zero(before);assert.equal(verticalOutside.events.find(e=>e.kind==='drop')?.over,false)
  await p.evaluate(()=>window.term.focus());await p.keyboard.press('x');const positive=await snap();assert.deepEqual(positive.tx,[{peer:'A2',hex:[120]}]);assert.equal(positive.connects,0)
  console.log(JSON.stringify({click,noOp,unpinned,pinned,stale,vertical,verticalOutside,positive}))
 }
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,inside,outside}))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
