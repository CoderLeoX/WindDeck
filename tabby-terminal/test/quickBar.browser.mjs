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
const template=pug.render(read('tabby-terminal/src/components/quickBarEditorModal.component.pug'))
const temp=mkdtempSync(join(tmpdir(),'winddeck-quickbar-'))
const entry=join(temp,'entry.mjs'),out=join(temp,'out.js')
writeFileSync(entry,`
import 'zone.js';import '@angular/compiler';
import {Component,Pipe} from '@angular/core';import {CommonModule} from '@angular/common';
import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
import {parseEditableQuickCommandGroups,captureQuickCommandTarget,matchingQuickCommand,normalizeQuickCommands,quickCommandPreview,quickCommandTargetLabel} from ${JSON.stringify(resolve(root,'tabby-terminal/src/quickCommands.ts'))};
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
class Fixture extends QuickBarEditorModalComponent{
 constructor(){
   super({close:groups=>{this.saved=groups;this.config.store.terminal.quickCommands=groups},dismiss:()=>{this.cancelled++}});
   this.cancelled=0;this.saved=[];this.events=[];this.confirmations=[];this.notices=[];
   this.a=new BaseTerminalTabComponent('ssh');this.b=new BaseTerminalTabComponent('serial');this.app={activeTab:this.a,tabs:[this.a,this.b],activeTabChange$:new Event()};
   this.config={store:{terminal:{quickCommands:[]}}};
   this.tool=new TerminalToolbarComponent(this.app,this.config,{active:false},
     {showMessageBox:async options=>{this.confirmations.push(options);const answer=window.confirm(options.message+'\\n'+options.detail);if(this.invalidate){this.a.session={open:true};this.a.sessionChanged$.emit();this.invalidate=false}return {response:answer?1:0}}},
     {instant:x=>x},{notice:x=>this.notices.push(x),error:x=>this.notices.push(x)});
   this.tool.tab=this.a;this.groups=[{title:'Group 1',commands:[{title:'Control',text:'\\\\x03',appendCR:false},{title:'Literal',text:'\\\\x03',appendCR:false}]},{title:'Group 2',commands:[]}];
   document.addEventListener('click',e=>this.events.push(e.isTrusted));
   window.fixture=this;
 }
 send(i){return this.tool.openQuickBar(this.tool.quickCommands[i])}
}
Component({selector:'quickbar-fixture',standalone:true,imports:[CommonModule,FormsModule,Translate],template:${JSON.stringify(template)}+'<button id="send0" (click)="send(0)">Activate first</button><button id="send1" (click)="send(1)">Activate second</button>'})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`)
let browser,server
try{
 await build({entryPoints:[entry],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
 server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end('<!DOCTYPE html><meta charset="utf-8"><quickbar-fixture></quickbar-fixture><script src="/app.js"></script>')}})
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:1000,height:800}});const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.fixture)
 const snap=()=>page.evaluate(()=>({saved:window.fixture.saved,a:window.fixture.a.sent,b:window.fixture.b.sent,c:window.fixture.confirmations,events:window.fixture.events,notices:window.fixture.notices}))
 await page.getByLabel('Interpret escape sequences').first().check()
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
 assert.ok(final.events.length>=8&&final.events.every(Boolean));assert.deepEqual(errors,[])
 console.log('QuickBar Angular Chromium trusted editor+reorder+native browser confirmation: exact literal/escape, Cancel/reconnect zero extra TX',final.events.length)
}finally{
 await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));rmSync(temp,{recursive:true,force:true})
}
