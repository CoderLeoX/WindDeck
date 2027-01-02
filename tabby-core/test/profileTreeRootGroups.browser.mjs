// Actual Pug group section and product pointer handlers, real Chromium trusted mouse.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import * as sass from 'sass'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const executable=process.env.CHROMIUM_EXECUTABLE;assert.ok(executable)
const directory='tabby-core/src/components/'
const treePug=read(directory+'profileTree.component.pug')
const section=treePug.slice(treePug.indexOf('            ng-container(*ngIf=\'openSessions as sessions\')'),treePug.indexOf("\n            ng-container(*ngFor='let group of rootGroups')")).split('\n').map(x=>x.slice(12)).join('\n')
const template=pug.render(section,{doctype:'html'})
const ast=ts.createSourceFile('profileTree.component.ts',read(directory+'profileTree.component.ts'),ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='ProfileTreeComponent')
const names=['openSessionGroups','trackOpenSessionGroup','openSessionRootIndex','startOpenRootDrag','finishOpenRootDrag','cancelOpenRootDrag','cancelOpenRootDragOnBlur','isDraggingOpenRoot','trackOpenSession','isOpenRootCollapsed','toggleOpenRootCollapsed','updateOpenRootDrag','resolveOpenRootDragTarget','clearOpenRootDrag']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast).replace(/^@Host[^\n]+\n/gm,''))
assert.equal(methods.length,names.length)
const body=ts.transpileModule('class ActualTree{'+methods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const styles=sass.compileString(read(directory+'profileTree.component.scss')).css
const entry=`
import 'zone.js';import '@angular/compiler';import '@angular/localize/init';
import {Component,Pipe,Input,HostListener} from '@angular/core';import {CommonModule} from '@angular/common';
import {bootstrapApplication} from '@angular/platform-browser';
import {groupOpenSessions,beginOpenRootReorder,resolveOpenRootReorder,getOpenSessions} from ${JSON.stringify(resolve(root,directory+'profileTreeOpenSessions.ts'))}
${body}
class TranslatePipe{transform(x){return x}};Pipe({name:'translate',standalone:true})(TranslatePipe)
class FakeIcon{};Input()(FakeIcon.prototype,'icon');Input()(FakeIcon.prototype,'color');Component({selector:'profile-icon',standalone:true,template:'·'})(FakeIcon)
class Fixture extends ActualTree{
 constructor(){super();this.isWindowsProfileTree=true;this.profileTreeDestroyed=false;this.openSessionsCollapsed=false;this.collapsedOpenRoots=new WeakSet();this.canFindOpenSessions=false;this.calls=[];this.tx='';this.pinned={displayTitle:'Pinned',pinned:true};this.a={displayTitle:'A'};this.b={displayTitle:'B'};this.c={displayTitle:'C'};this.hidden={hidden:true};this.split={displayTitle:'Split',leaves:[this.a,this.b]};this.app={tabs:[this.pinned,this.split,this.hidden,this.c],activeTab:this.c,moveTabToIndex:(tab,index)=>{this.calls.push([tab.displayTitle,index]);this.app.tabs.splice(this.app.tabs.indexOf(tab),1);this.app.tabs.splice(index,0,tab)}};
 window.fixture=this;window.snap=()=>({roots:this.app.tabs.map(x=>x.displayTitle??'hidden'),leaves:this.split.leaves.map(x=>x.displayTitle),calls:this.calls,tx:this.tx,active:this.app.activeTab.displayTitle,dragging:this.isDraggingOpenRoot,preview:this.openRootDragTargetIndex});
 }
 get openSessions(){return getOpenSessions(this.app.tabs,this.app.activeTab,{leaves:r=>r.leaves??[r],focusedLeaf:r=>r.leaves?.[0]??r,isSession:r=>!r.hidden,title:r=>r.displayTitle})}
 activateOpenSession(e){this.app.activeTab=e.root}
 openSessionContextMenu(){}findOpenSessions(){}
}
HostListener('window:blur')(Fixture.prototype,'cancelOpenRootDragOnBlur');
Component({selector:'profile-tree',standalone:true,imports:[CommonModule,TranslatePipe,FakeIcon],styles:[${JSON.stringify(styles)}],template:${JSON.stringify(template)}})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`
const temp=mkdtempSync(join(tmpdir(),'winddeck-root-groups-')),out=join(temp,'app.js'),entryPath=join(temp,'entry.mjs')
writeFileSync(entryPath,entry)
await build({entryPoints:[entryPath],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
const html='<!doctype html><html><head><style>body{font:14px sans-serif;margin:0}profile-tree{display:block;width:300px;--theme-secondary:#474747;--theme-secondary-fg:#666;--spaciness:1}.btn{padding:6px}.open-root-grip{min-width:18px}.open-session-group{margin:5px}.open-session-row{width:100%} .terminal{position:absolute;left:400px;top:100px;width:300px;height:300px}</style></head><body><profile-tree></profile-tree><textarea class="terminal" aria-label="Terminal adapter"></textarea><script src="/app.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else res.end(html)})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try {
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:900,height:650}});const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snap)
 const snap=()=>page.evaluate(()=>window.snap())
 const groups=page.locator('.open-session-group')
 assert.equal(await groups.count(),3)
 assert.equal(await groups.nth(1).locator('.open-session-row').count(),2)
 const splitLabel=groups.nth(1).locator('.open-session-group-label')
 assert.equal(await splitLabel.innerText(),'Split group 2')
 const paneRef=await groups.nth(1).locator('.open-session-row').nth(1).elementHandle()
 await splitLabel.click();assert.equal(await splitLabel.getAttribute('aria-expanded'),'false')
 assert.equal(await groups.nth(1).locator('.open-session-row').nth(1).isVisible(),false)
 assert.equal(await splitLabel.evaluate(x=>x===document.activeElement),true)
 await splitLabel.press('Space');assert.equal(await splitLabel.getAttribute('aria-expanded'),'true')
 assert.equal(await groups.nth(1).locator('.open-session-row').nth(1).isVisible(),true)
 assert.equal(await paneRef.evaluate((x)=>x===document.querySelectorAll('.open-session-split .open-session-row')[1]),true,'pane DOM identity preserved')
 assert.equal((await snap()).active,'C');assert.equal((await snap()).calls.length,0)
 const drag=async(from,to,afterDown=async()=>{},beforeUp=async()=>{})=>{
   const a=await from.boundingBox(), b=await to.boundingBox()
   assert.ok(a&&b)
   await page.mouse.move(a.x+a.width/2,a.y+a.height/2);await page.mouse.down();await afterDown();await page.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:5});await beforeUp();await page.mouse.up()
 }
 await drag(groups.nth(1).locator('.open-root-grip'),groups.nth(2),async()=>{},async()=>{assert.equal((await snap()).preview,3);assert.equal(await page.locator('.open-session-drop-target').count(),1)})
 assert.deepEqual((await snap()).roots,['Pinned','hidden','C','Split'])
 assert.deepEqual((await snap()).leaves,['A','B'])
 assert.deepEqual((await snap()).calls,[['Split',3]])
 await drag(groups.nth(2).locator('.open-root-grip'),groups.nth(0))
 assert.equal((await snap()).calls.length,1,'pin boundary');assert.equal(await page.locator('.open-session-drop-target').count(),0)
 await drag(groups.nth(2).locator('.open-root-grip'),page.locator('textarea'))
 assert.equal((await snap()).calls.length,1,'outside drop')
 await drag(groups.nth(2).locator('.open-root-grip'),groups.nth(1),()=>page.evaluate(()=>{window.fixture.c.pinned=true}))
 assert.equal((await snap()).calls.length,1,'stale pin')
 await page.evaluate(()=>{window.fixture.c.pinned=false})
 await groups.nth(2).getByRole('button',{name:'B'}).click()
 assert.equal((await snap()).active,'Split')
 assert.equal(await page.locator('textarea').inputValue(),'')
 assert.equal((await snap()).dragging,false);assert.equal(await page.locator('.open-session-drop-target').count(),0)
 assert.deepEqual(errors,[])
 console.log('PASS actual group section: collapse/expand preserves row identity and focus, trusted root drag/preview, hidden root order, cross-pin/outside/stale abort, pane click, zero TX')
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})}
