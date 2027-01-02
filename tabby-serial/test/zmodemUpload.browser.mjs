// Actual Chromium/Angular JIT for the production SerialTab panel and upload
// methods. Only the native picker/dialog/port/file system boundaries are
// explicit adapters; separate native MockBinding/PTY tests cover them.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:http'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url)),read=p=>readFileSync(resolve(root,p),'utf8')
const executablePath=process.env.CHROMIUM_EXECUTABLE;assert.ok(executablePath)
const text=read('tabby-serial/src/components/serialTab.component.ts'),ast=ts.createSourceFile('serialTab.component.ts',text,ts.ScriptTarget.Latest,true)
const klass=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='SerialTabComponent');assert.ok(klass)
const names=['xmodemBusy','xmodemReceiveAvailable','ymodemUploadAvailable','zmodemUploadAvailable','ymodemReceiveAvailable','chooseXmodemFile','chooseZmodemBatchFiles','zmodemBatchUploadAvailable','startZmodemBatchUpload','startZmodemUpload','cancelXmodem','yReceiveLauncherKey','yReceiveLauncherClick']
const methods=names.map(name=>{const m=klass.members.find(x=>x.name?.getText(ast)===name);assert.ok(m,name);return m.getText(ast)})
const guards=text.slice(text.indexOf('// Only keys physically born'),text.indexOf('/** @hidden */'));const actual=ts.transpileModule(guards+'\nclass ActualUploadActions {'+methods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const source=read('tabby-serial/src/components/serialTab.component.pug'),at=source.indexOf('    .serial-payload-panel(*ngIf=')
assert.ok(at>=0);const panel=pug.render(source.slice(at).split('\n').map(l=>l.slice(4)).join('\n'),{doctype:'html'})
const modal='<section *ngIf="question" role="dialog" aria-label="Synthetic native confirmation"><p>{{question.message}}</p><pre>{{question.detail}}</pre><button *ngFor="let label of question.buttons;let i=index" (click)="answer(i)" [attr.data-default]="i===question.defaultId">{{label}}</button></section>'
function adapterSource(){
 class Peer {
  constructor(){this.controller=new SerialXModemController();this.open=true;this.tx=[];this.writes=[];this.ordinary=[];this.holdPreDrain=false}
  get ordinaryInputAvailable(){return this.open&&!this.controller.blocksOrdinaryInput}
  get isTransferActive(){return this.controller.active}
  reserveZmodemUpload(name,size){
   const token=this.controller.reserveZmodemUpload(name,size),isCurrent=()=>this.open&&this.controller.ownsZmodemReservation(token)
   return {baudRate:115200,isCurrent,release:()=>this.controller.releaseZmodemReservation(token),send:async(bytes,progress)=>{
    if(!isCurrent())throw Error('stale test port')
    const result=await this.controller.startZmodemUpload(token,bytes,{responseTimeoutMs:3000,handshakeTimeoutMs:3000,beforeFirstFrame:()=>this.holdPreDrain?new Promise(r=>{this.drainPending=true;this.releaseDrain=()=>{this.drainPending=false;r()}}):Promise.resolve(),write:async bytes=>{this.tx.push(...bytes);this.writes.push([...bytes])},onProgress:progress})
    if(result.requiresClose)this.open=false;return result
   }}
  }
  reserveZmodemBatchUpload(entries){
   const token=this.controller.reserveZmodemBatchUpload(entries),isCurrent=()=>this.open&&this.controller.ownsZmodemBatchReservation(token)
   return {baudRate:115200,isCurrent,release:()=>this.controller.releaseZmodemBatchReservation(token),send:async(bytes,progress)=>{
    if(!isCurrent())throw Error('stale test port')
    const result=await this.controller.startZmodemBatchUpload(token,bytes,{responseTimeoutMs:3000,handshakeTimeoutMs:3000,beforeFirstFrame:()=>this.holdPreDrain?new Promise(r=>{this.drainPending=true;this.releaseDrain=()=>{this.drainPending=false;r()}}):Promise.resolve(),write:async bytes=>{this.tx.push(...bytes);this.writes.push([...bytes])},onProgress:progress})
    if(result.requiresClose)this.open=false;return result
   }}
  }
  cancelXmodem(){this.controller.cancel()}
  inject(bytes){const r=this.controller.splitReceive(Uint8Array.from(bytes));this.ordinary.push(...r.ordinary)}
 }
 class Fixture extends ActualUploadActions{
  ngAfterViewInit(){
   const create=(id,send)=>{const term=new Terminal({cols:80,rows:8});term.open(document.querySelector(id));term.onData(send);return [term,Object.assign(new ActualFrontend(),{xterm:term,element:term.element,closed:false})]}
   ;[this.term,this.frontend]=create('#terminal',data=>{if(this.session.ordinaryInputAvailable)this.session.tx.push(...new TextEncoder().encode(data))})
   ;[this.termB,this.frontendB]=create('#terminal-b',data=>this.otherTx.push(...new TextEncoder().encode(data)))
  }
  constructor(){
   super();this.ngZone=inject(NgZone);this.session=new Peer();this.otherTx=[];this.quickCommandEndpoint='Serial open port: COM293';this.sessionGeneration=1;this.inputSafetyGeneration=0;this.hasFocus=true;this.blurred$=new Subject();this.tabClosing=false;this.logBrowseMode=false;this.alternateScreenActive=false;this.recovering=false;this.changingBaud=false;this.xmodemSession=null;this.xmodemGeneration=0;this.xmodemPanelOpen=true;this.xmodemSaving=false;this.xmodemBlockSize=128;this.xmodemReceiveMode='crc';this.xmodemSent=0;this.xmodemTotal=0;this.xmodemStatus='';this.xmodemFile=null;this.zmodemBatchFiles=[];this.question=null;this.events=[];this.yn=0
   this.platform={supportsLocalFileBrowser:true,showMessageBox:q=>new Promise(r=>{this.ngZone.run(()=>{this.question=q;this.confirmResolve=r})})}
   window.fixture=this;document.addEventListener('click',e=>this.events.push({trusted:e.isTrusted,label:e.target.textContent.trim()}))
  }
  answer(i){const r=this.confirmResolve;this.question=null;r({response:i})}
  awayBack(){this.hasFocus=false;this.blurred$.next();this.hasFocus=true}
  reset(){this.oldSession=this.session;this.zmodemBatchFiles=[];this.session=new Peer();this.otherTx=[];this.sessionGeneration++;this.xmodemStatus='';this.xmodemSent=0;this.xmodemTotal=0;this.xmodemSession=null}
  cancelPacedSend(){} startXmodem(){} startYmodemUpload(){} startXmodemReceive(){} startYmodemReceive(){this.yn++}
  peer(t,p=0){this.session.inject(zmodemHexHeader(t,p))}
 }
 Component({selector:'wd-z-upload',standalone:true,imports:[CommonModule,FormsModule],template:panelHtml})(Fixture)
 bootstrapApplication(Fixture).catch(e=>console.error(e))
}
const frontendPath='tabby-terminal/src/frontends/xtermFrontend.ts'
const fa=ts.createSourceFile(frontendPath,read(frontendPath),ts.ScriptTarget.Latest,true)
const fc=fa.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const focus=fc.members.find(x=>x.name?.getText(fa)==='focus').getText(fa)
const frontend=ts.transpileModule('class ActualFrontend{'+focus+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const entry=[
 "import 'zone.js';import '@angular/compiler';import {Component,NgZone,inject} from '@angular/core';import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';import {Subject} from 'rxjs';import {Terminal} from '@xterm/xterm';",
 'import {SerialXModemController} from '+JSON.stringify(resolve(root,'tabby-serial/src/xmodemSession.ts'))+';',
 'import {zmodemHexHeader} from '+JSON.stringify(resolve(root,'tabby-serial/src/zmodemUpload.ts'))+';',
 actual,frontend,
 'const panelHtml='+JSON.stringify('<button id="away" (click)="awayBack()">Switch away and back</button><button (click)="reset()">New test session</button>'+panel+modal+'<div id="terminal" style="width:800px;height:160px"></div><div id="terminal-b" style="width:800px;height:160px"></div>')+';',
 '('+adapterSource.toString()+')();',
].join('\n')
const directory=mkdtempSync(join(tmpdir(),'wd-z-tx-browser-')),input=join(directory,'entry.mjs'),out=join(directory,'app.js')
writeFileSync(input,entry)
await build({entryPoints:[input],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
const html='<!doctype html><html><body><wd-z-upload></wd-z-upload><script src="/app.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser

try{
 browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});const page=await browser.newPage();page.setDefaultTimeout(10000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port)
 const start=page.getByRole('button',{name:'Upload with ZMODEM',exact:true}),receive=page.getByRole('button',{name:'Receive with YMODEM',exact:true})
 const state=()=>page.evaluate(()=>({tx:fixture.session.tx,writes:fixture.session.writes,other:fixture.otherTx,ordinary:fixture.session.ordinary,busy:fixture.xmodemBusy,status:fixture.xmodemStatus,question:fixture.question,yn:fixture.yn}))
 const wait=async f=>page.waitForFunction(f),peer=async(t,p=0)=>page.evaluate(([t,p])=>fixture.peer(t,p),[t,p]),click=async label=>page.getByRole('button',{name:label,exact:true}).click()
 const dialogClick=label=>page.getByRole('dialog',{name:'Synthetic native confirmation'}).getByRole('button',{name:label,exact:true}).click()
 const choose=()=>page.locator('input[aria-label="XMODEM file"]').setInputFiles({name:'source.bin',mimeType:'application/octet-stream',buffer:Buffer.of(0,4,24,255,26)})
 const reset=async()=>{await click('New test session');await choose()}
 const focusB=async()=>{await page.evaluate(()=>fixture.frontendB.focus());await wait(()=>document.activeElement===fixture.termB.textarea)}
 await choose();assert.equal(await start.isEnabled(),true)
 // Prearm fresh-looking ZRINIT never triggers transfer or sends data.
 await peer(1,0x23000000);assert.equal((await state()).tx.length,0);assert.ok((await state()).ordinary.length>0)
 await start.click();await wait(()=>fixture.question);let s=await state();assert.equal(s.question.defaultId,0);assert.deepEqual(s.question.buttons,['Cancel','Upload']);assert.match(s.question.detail,/Serial open port: COM293 at 115200 baud/);assert.match(s.question.detail,/source\.bin \(5 bytes\)/);assert.match(s.question.detail,/SHA-256: [a-f0-9]{64}/);assert.match(s.question.detail,/64 MiB, maximum 2 hours/);assert.deepEqual(s.tx,[])
 await dialogClick('Cancel');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 await start.click();await wait(()=>fixture.question);await click('Switch away and back');await dialogClick('Upload');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 // Actual confirmation and pre-existing drain. Initial response before drain stays ordinary and is not replayed.
 await reset();await page.evaluate(()=>fixture.session.holdPreDrain=true);await start.click();await wait(()=>fixture.question);await dialogClick('Upload');await wait(()=>fixture.session.drainPending)
 await peer(1,0x23000000);assert.deepEqual((await state()).tx,[]);assert.ok((await state()).ordinary.length>0)
 await page.evaluate(()=>fixture.session.releaseDrain());await page.waitForTimeout(30);assert.deepEqual((await state()).tx,[])
 await peer(1,0x23000000);await wait(()=>fixture.session.writes.length===1)
 await peer(9,0);await wait(()=>fixture.session.writes.length===2)
 await peer(3,5);await wait(()=>fixture.session.writes.length===3)
 await peer(1,0x23000000);await wait(()=>fixture.session.writes.length===4)
 await peer(8,0);await wait(()=>!fixture.xmodemBusy)
 s=await state();assert.equal(s.writes.length,5);assert.deepEqual(s.writes.at(-1),[79,79]);assert.match(s.status,/acknowledged by receiver/);assert.deepEqual(s.other,[])
 // Guard applies only to the selected launcher, but a key born there cannot leak to a different actual xterm.
 await reset();await start.focus();await page.keyboard.down('Enter');await page.keyboard.down('Enter');assert.equal(await page.evaluate(()=>fixture.question),null)
 await start.click();assert.equal(await page.evaluate(()=>fixture.question),null);await receive.click();assert.equal((await state()).yn,0)
 await focusB();await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.deepEqual((await state()).other,[]);await page.keyboard.press('Enter');assert.deepEqual((await state()).other,[13])
 await reset();await start.focus();await page.keyboard.down('x');await page.keyboard.down('Enter');await page.keyboard.up('Enter')
 assert.equal(await page.evaluate(()=>fixture.question),null);await start.click();assert.equal(await page.evaluate(()=>fixture.question),null);await focusB();await page.keyboard.down('x');await page.keyboard.up('x');assert.deepEqual((await state()).other,[])
 await page.keyboard.press('x');await wait(()=>fixture.otherTx.length===1);assert.deepEqual((await state()).other,[120])
 await reset();for(const key of ['Enter','Space']){await start.focus();await page.keyboard.down(key);assert.equal(await page.evaluate(()=>fixture.question),null);await page.keyboard.up(key);await wait(()=>fixture.question);await dialogClick('Cancel');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])}
 // A synthetic untrusted release must not retire the guard. Fresh exact key recovery safe.
 await reset();await start.focus();await page.keyboard.down('Enter');await focusB();await page.evaluate(()=>{document.activeElement.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',bubbles:true}));window.dispatchEvent(new Event('blur'))})
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.deepEqual((await state()).other,[]);await page.keyboard.press('Enter');assert.deepEqual((await state()).other,[13])
 await reset();await start.focus();await page.keyboard.press('Control+Enter');await page.keyboard.press('Shift+Space');assert.equal(await page.evaluate(()=>fixture.question),null);assert.deepEqual((await state()).tx,[])
 // Actual batch picker, exact native consent, stale target and independent protocol controls.
 const batch=page.getByRole('button',{name:'Upload batch with ZMODEM',exact:true})
 const chooseBatch=async(count=2)=>page.locator('input[aria-label="ZMODEM batch files"]').setInputFiles([
   {name:'first.bin',mimeType:'application/octet-stream',buffer:Buffer.of(0,4,24,255,26)},
   {name:'second.bin',mimeType:'application/octet-stream',buffer:Buffer.of(1,2,3)},
   ...(count===3?[{name:'third.bin',mimeType:'application/octet-stream',buffer:Buffer.of(7)}]:[]),
 ])
 const resetBatch=async(count=2)=>{await click('New test session');await chooseBatch(count)}
 await resetBatch();await batch.click();await wait(()=>fixture.question);s=await state()
 assert.equal(s.question.message,'Upload selected files over ZMODEM?');assert.equal(s.question.defaultId,0);assert.equal(s.question.cancelId,0);assert.deepEqual(s.question.buttons,['Cancel','Upload batch'])
 assert.match(s.question.detail,/COM293 at 115200 baud/);assert.match(s.question.detail,/first\.bin \(5 bytes\)/);assert.match(s.question.detail,/second\.bin \(3 bytes\)/);assert.match(s.question.detail,/Batch SHA-256: [a-f0-9]{64}/);assert.deepEqual(s.tx,[])
 await dialogClick('Cancel');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[]);assert.equal(await batch.isEnabled(),false)
 await resetBatch();await batch.click();await wait(()=>fixture.question);await click('Switch away and back');await dialogClick('Upload batch');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 await resetBatch();await batch.click();await wait(()=>fixture.question);await page.evaluate(()=>fixture.zmodemBatchFiles=[]);await dialogClick('Upload batch');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 await resetBatch();await batch.click();await wait(()=>fixture.question);await click('New test session');await dialogClick('Upload batch');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[]);assert.deepEqual(await page.evaluate(()=>fixture.oldSession.tx),[])
 for(const width of [16,32]){
   await resetBatch();await batch.click();await wait(()=>fixture.question);await dialogClick('Upload batch')
   const init=width===32?0x23000000:0x03000000
   await peer(1,init);await wait(()=>fixture.session.writes.length===1);await peer(9,0);await wait(()=>fixture.session.writes.length===2)
   await peer(3,5);await wait(()=>fixture.session.writes.length===3);await peer(1,init);await wait(()=>fixture.session.writes.length===4)
   await peer(9,0);await wait(()=>fixture.session.writes.length===5);await peer(3,3);await wait(()=>fixture.session.writes.length===6)
   await peer(1,init);await wait(()=>fixture.session.writes.length===7);await peer(8,0);await wait(()=>!fixture.xmodemBusy)
   s=await state();assert.equal(s.writes.length,8);assert.deepEqual(s.writes.at(-1),[79,79]);assert.match(s.status,/ZMODEM batch acknowledged by receiver/);assert.equal(s.writes[0][2],width===32?67:65);assert.equal(s.writes[3][2],width===32?67:65)
 }
 await resetBatch(3);await batch.click();await wait(()=>fixture.question);await dialogClick('Upload batch');await peer(1,0x23000000);await wait(()=>fixture.session.writes.length===1);await peer(9,0);await wait(()=>fixture.session.writes.length===2);await peer(3,5);await wait(()=>fixture.session.writes.length===3);await peer(1,0x23000000);await wait(()=>fixture.session.writes.length===4);await peer(5,0);await wait(()=>!fixture.xmodemBusy)
 s=await state();assert.equal(s.writes.length,4);assert.match(s.status,/protected/);assert.equal(await page.evaluate(()=>fixture.session.open),false)
 await resetBatch();await batch.focus();await page.keyboard.down('Enter');await focusB();await page.keyboard.up('Enter');assert.deepEqual((await state()).other,[]);assert.deepEqual((await state()).tx,[])
 assert.deepEqual(errors,[]);const events=await page.evaluate(()=>fixture.events);assert.ok(events.length>=12&&events.every(e=>e.trusted));console.log(JSON.stringify({pass:true,trustedClicks:events.length,actualAngularPug:true,actualTwoXterms:true,productionUploadMethods:true,productionTransferController:true,prearmZeroTX:true,preDrainNoReplay:true,defaultCancel:true,staleAwayBackZeroTX:true,explicitFinishOO:true,heldKeysNoCrossPeerTX:true,nativeDialogAdapter:true,batchNativeConsent:true,batchCRC16And32:true,batchStaleIdentityZeroTX:true,batchSkipStopsQueue:true}))
 await page.close()
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(directory,{recursive:true,force:true})}
