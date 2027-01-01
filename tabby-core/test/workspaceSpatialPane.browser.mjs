// Actual Pug View rows / Angular NgbDropdown, production command array and
// spatial geometry, four real xterms. No transport, profile write or device.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const rootDir=fileURLToPath(new URL('../../',import.meta.url)),read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8'),require=createRequire(import.meta.url)
function method(p,klass,names){const a=ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true);return a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===klass).members.filter(m=>names.includes(m.name?.getText(a))).map(m=>m.getText(a)).join('\n')}
const compile=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const split=compile('class SplitTabComponent{'+method('tabby-core/src/components/splitTab.component.ts','SplitTabComponent',['getFocusedTab','getPaneGeometry','getMaximizedTab','getPaneRect','getNearestPaneInDirection','navigate','focus'])+'}')
const actual=compile('class Actual{'+method('tabby-core/src/components/appRoot.component.ts','AppRootComponent',['canFocusWorkspacePane','focusWorkspacePane','workspaceNavigatorLauncherDown','workspaceNavigatorLauncherUp','workspaceNavigatorLauncherBlur','ngOnDestroy'])+'}')
const commands=ts.createSourceFile('commands.ts',read('tabby-core/src/commands.ts'),ts.ScriptTarget.Latest,true);let actions
function walk(n){if(ts.isVariableDeclaration(n)&&n.name.getText(commands)==='paneActions')actions=n.initializer.getText(commands);ts.forEachChild(n,walk)}walk(commands);assert.ok(actions)
const source=read('tabby-core/src/components/appRoot.component.pug').split('\n'),menu=source.find(l=>l.includes('#workspaceViewMenu=')),toggle=source.find(l=>l.includes('#workspaceViewToggle=')),rows=source.filter(l=>l.includes('focusWorkspacePane("'));assert.equal(rows.length,4)
const template=pug.render(['nav.workspace-menubar',menu,toggle,'        .dropdown-menu(ngbDropdownMenu)',...rows,'div#grid','    div.pane#A','    div.pane#B','    div.pane#C','    div.pane#D'].join('\n'),{pretty:true})
const entry=`import 'zone.js';import '@angular/compiler';import '@angular/localize/init';import {Component,Pipe,NgZone,inject} from '@angular/core';import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser';import {NgbDropdownModule} from '@ng-bootstrap/ng-bootstrap';import {Terminal} from '@xterm/xterm';import {WorkspaceNavigatorKeyboard} from './tabby-core/src/components/workspaceNavigatorKeyboard';
${split}\n${actual}
class TranslatePipe{transform(x){return x}};Pipe({name:'translate',standalone:true})(TranslatePipe)
const ids=['A','B','C','D'],tx=[],actualFocus=[],calls=[]
class Fixture extends Actual {
 constructor(){super();this.zone=inject(NgZone);this.showWorkbench=true;this.workspaceAddressEditing=false;this.config={store:{commandBlacklist:[]},save:()=>{throw Error('Unexpected save')}};this.translate={instant:x=>x};
 const s=this.s=new SplitTabComponent();this.app={activeTab:s,tabs:[s]};s.paneGeometries=new Map();s.viewRefs=new Map();this.panes=ids.map((id,i)=>({id,parent:s,emitBlurred(){},emitFocused(){actualFocus.push(id);this.term?.focus()}}));s.getAllTabs=()=>this.panes;s.focusedTab=this.panes[0];s.maximizedTab=null;s.layout=()=>{};s.focusChanged={next:()=>{}};
 this.commands={getCommandsWithContexts:async contexts=>{const tab=contexts[0].tab,split=tab.parent;if(contexts.length!==1||split!==s)throw Error('Unexpected command context');const list=${actions};return list.map(([hotkey,label,run])=>({id:'core:'+hotkey,run:async()=>{calls.push(hotkey);run()}}))}};
 window.fixture=this;window.snapshot=()=>({active:s.focusedTab.id,focus:actualFocus.slice(),calls:calls.slice(),tx:tx.slice(),order:this.panes.map(x=>x.id),root:this.app.activeTab===s && this.app.tabs.length===1,config:JSON.stringify(this.config.store),activeElement:document.activeElement?.textContent,menu:document.querySelector('.dropdown-menu')?.classList.contains('show')});
 }
 ngAfterViewInit(){for(let i=0;i<this.panes.length;i++){const p=this.panes[i],el=document.getElementById(p.id);const term=new Terminal({cols:35,rows:6});term.open(el);term.onData(data=>tx.push({peer:p.id,bytes:[...new TextEncoder().encode(data)]}));p.term=term;this.s.paneGeometries.set(p,{x:(i%2)*50,y:Math.floor(i/2)*50,w:50,h:50});this.s.viewRefs.set(p,{rootNodes:[el]})}this.panes[0].term.focus();window.ready=true}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,NgbDropdownModule,TranslatePipe],template:${JSON.stringify(template)}})(Fixture);bootstrapApplication(Fixture).catch(console.error);`
const bundle=await build({stdin:{contents:entry,resolveDir:rootDir,sourcefile:'spatial-fixture.ts'},bundle:true,platform:'browser',format:'iife',write:false})
const bootstrap=readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8'),xterm=readFileSync(require.resolve('@xterm/xterm/css/xterm.css'),'utf8')
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else res.end('<!doctype html><style>'+bootstrap+'\n'+xterm+'\nbody{margin:0}#grid{display:grid;width:900px;height:480px;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr}.pane{min-width:0;min-height:0;overflow:hidden;outline:1px solid #555}</style><fixture></fixture><script src="/fixture.js"></script>')})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});const page=await browser.newPage({viewport:{width:1000,height:650}});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready)
 const snap=()=>page.evaluate(()=>window.snapshot()),view=page.getByRole('button',{name:'View',exact:true}),l=page.getByRole('button',{name:'Focus the pane on the left'}),r=page.getByRole('button',{name:'Focus the pane on the right'}),t=page.getByRole('button',{name:'Focus the pane above'}),b=page.getByRole('button',{name:'Focus the pane below'})
 const open=async()=>{await view.click();await r.waitFor({state:'visible'})},closed=async()=>{await page.waitForFunction(()=>!window.snapshot().menu)},state=async(id,expected)=>{await page.waitForFunction(id=>window.snapshot().active===id,id);const s=await snap();assert.equal(s.active,id);assert.deepEqual(s.calls,expected);assert.deepEqual(s.tx,[]);assert.equal(s.root,true);assert.deepEqual(s.order,['A','B','C','D']);assert.equal(s.config,'{"commandBlacklist":[]}')}
 await open();assert.equal(await l.isDisabled(),true);assert.equal(await t.isDisabled(),true);assert.equal(await r.isEnabled(),true);assert.equal(await b.isEnabled(),true)
 await r.click();await closed();await state('B',['pane-nav-right'])
 await open();await b.focus();await page.keyboard.down('Enter');await page.keyboard.down('Enter');await state('B',['pane-nav-right']);await page.keyboard.up('Enter');await closed();await state('D',['pane-nav-right','pane-nav-down'])
 await open();await l.focus();await page.keyboard.down('Space');await page.evaluate(()=>window.fixture.panes[3].term.focus());await page.keyboard.down('Space');await page.keyboard.up('Space');await state('D',['pane-nav-right','pane-nav-down']);if((await snap()).menu)await view.click();await closed()
 await open();await l.focus();await page.keyboard.press('Escape');await closed();assert.equal(await view.evaluate(el=>document.activeElement===el),true);await state('D',['pane-nav-right','pane-nav-down'])
 await open();await l.focus();await page.keyboard.press('ArrowDown');assert.equal(await t.evaluate(el=>document.activeElement===el),true);await page.keyboard.press('Enter');await closed();await state('B',['pane-nav-right','pane-nav-down','pane-nav-up'])
 await open();await l.click();await closed();await state('A',['pane-nav-right','pane-nav-down','pane-nav-up','pane-nav-left'])
 await page.keyboard.type('x');await page.waitForFunction(()=>window.snapshot().tx.length===1);assert.deepEqual((await snap()).tx,[{peer:'A',bytes:[120]}]);assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,actualAngularDropdown:true,productionDirectionalCommand:true,actualFourXterms:true,geometry:['A','B','D','B','A'],noNeighborDisabled:true,heldReleaseOnly:true,crossFocusNoTX:true,escapeCloses:true,keyboardNavigation:true,statePreserved:true,unexpectedTX:0,positiveTX:[120]}))
}finally{await browser?.close();server.close()}
