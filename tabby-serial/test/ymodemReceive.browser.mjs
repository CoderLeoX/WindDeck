// Actual Chromium/Angular JIT for the production SerialTab panel and receive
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
const names=['xmodemBusy','xmodemReceiveAvailable','ymodemReceiveAvailable','startYmodemReceive','cancelXmodem','yReceiveLauncherKey','yReceiveLauncherClick']
const methods=names.map(name=>{const m=klass.members.find(x=>x.name?.getText(ast)===name);assert.ok(m,name);return m.getText(ast)})
const guards=text.slice(text.indexOf('// Only keys physically born'),text.indexOf('/** @hidden */'));const actual=ts.transpileModule(guards+'\nclass ActualReceiveActions {'+methods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const source=read('tabby-serial/src/components/serialTab.component.pug'),at=source.indexOf('    .serial-payload-panel(*ngIf=')
assert.ok(at>=0);const panel=pug.render(source.slice(at).split('\n').map(l=>l.slice(4)).join('\n'),{doctype:'html'})
const modal='<section *ngIf="chooser" role="dialog" aria-label="Synthetic chooser"><button (click)="pick(true)">Select local destination</button><button (click)="pick(false)">Cancel chooser</button></section>'+
    '<section *ngIf="question" role="dialog" aria-label="Synthetic native confirmation"><p>{{question.message}}</p><pre>{{question.detail}}</pre><button *ngFor="let label of question.buttons;let i=index" (click)="answer(i)" [attr.data-default]="i===question.defaultId">{{label}}</button></section>'
function adapterSource(){
 class Peer {
  constructor(){this.controller=new SerialXModemController();this.open=true;this.tx=[];this.ordinary=[]}
  get ordinaryInputAvailable(){return this.open&&!this.controller.blocksOrdinaryInput}
  get isTransferActive(){return this.controller.active}
  reserveYmodemReceive(){
   const token=this.controller.reserveYmodemReceive();const isCurrent=()=>this.open&&this.controller.ownsYmodemReceiveReservation(token)
   return {baudRate:115200,isCurrent,release:()=>this.controller.releaseYmodemReceiveReservation(token),receive:async progress=>{
    if(!isCurrent())throw Error('stale test port');const result=await this.controller.startYmodemReceive(token,{responseTimeoutMs:3000,write:async bytes=>{this.tx.push(...bytes)},onProgress:progress})
    if(result.requiresClose)this.open=false;return result
   }}
  }
  cancelXmodem(){this.controller.cancel()}
  inject(bytes){const r=this.controller.splitReceive(Uint8Array.from(bytes));this.ordinary.push(...r.ordinary)}
 }
 class Fixture extends ActualReceiveActions{
  ngAfterViewInit(){const term=new Terminal({cols:80,rows:8});term.open(document.querySelector('#terminal'));term.onData(data=>{if(this.session.ordinaryInputAvailable)this.session.tx.push(...new TextEncoder().encode(data))});this.term=term;this.frontend=Object.assign(new ActualFrontend(),{xterm:term,element:term.element,closed:false})}
  constructor(){
   super();this.session=new Peer();this.quickCommandEndpoint='COM293';this.sessionGeneration=1;this.inputSafetyGeneration=0;this.hasFocus=true;this.blurred$=new Subject();this.tabClosing=false;this.logBrowseMode=false;this.alternateScreenActive=false;this.recovering=false;this.changingBaud=false;this.xmodemSession=null;this.xmodemGeneration=0;this.xmodemPanelOpen=true;this.xmodemSaving=false;this.xmodemBlockSize=128;this.xmodemReceiveMode='crc';this.xmodemSent=0;this.xmodemTotal=0;this.xmodemStatus='';this.zmodemBatchFiles=[];this.zmodemBatchUploadAvailable=false;this.xmodemFile=null;this.ymodemUploadAvailable=false;this.saved=[];this.chooser=false;this.question=null;this.events=[]
   const target={directory:'/owned-test',identity:'test',name:'selected.bin',path:'/owned-test/selected.bin'}
   this.platform={supportsLocalFileBrowser:true,
    pickLocalAtomicDestination:suggested=>new Promise(r=>{this.suggestion=suggested;this.chooser=true;this.pickResolve=r}),
    showMessageBox:q=>new Promise(r=>{this.question=q;this.confirmResolve=r}),
    saveLocalAtomicFile:async(d,b,guard)=>{if(!guard())throw Error('stale save');this.saved.push({path:d.path,bytes:Array.from(b)})}
   }
   this.target=target;window.fixture=this;document.addEventListener('click',e=>this.events.push({trusted:e.isTrusted,label:e.target.textContent.trim()}))
  }
  pick(yes){const r=this.pickResolve;this.chooser=false;r(yes?this.target:null)}
  answer(i){const r=this.confirmResolve;this.question=null;r({response:i})}
  awayBack(){this.hasFocus=false;this.blurred$.next();this.hasFocus=true}
  reset(){this.session=new Peer();this.sessionGeneration++;this.xmodemStatus='';this.xmodemSent=0;this.xmodemTotal=0;this.xmodemSession=null}
  cancelPacedSend(){} chooseXmodemFile(){} startXmodem(){} startYmodemUpload(){} startXmodemReceive(){}
  peer(event){const p=new Uint8Array(128);if(event==='header')p.set(new TextEncoder().encode('remote.bin\0'+'5 0 0 0'))
   if(event==='header')this.session.inject(makeFrame(0,p,'crc',128))
   else if(event==='data')this.session.inject(makeFrame(1,Uint8Array.of(0,4,24,255,26),'crc',128))
   else if(event==='eot')this.session.inject([EOT])
   else if(event==='trailer')this.session.inject(makeFrame(0,p,'crc',128))
   else this.session.inject([CRC_REQUEST,1,24,24,4])
  }
 }
 Component({selector:'wd-y-receive',standalone:true,imports:[CommonModule,FormsModule],template:panelHtml})(Fixture)
 bootstrapApplication(Fixture).catch(e=>console.error(e))
}
const frontendPath='tabby-terminal/src/frontends/xtermFrontend.ts'
const fa=ts.createSourceFile(frontendPath,read(frontendPath),ts.ScriptTarget.Latest,true)
const fc=fa.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const focus=fc.members.find(x=>x.name?.getText(fa)==='focus').getText(fa)
const frontend=ts.transpileModule('class ActualFrontend{'+focus+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const entry=[
 "import 'zone.js';import '@angular/compiler';import {Component} from '@angular/core';import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';import {Subject} from 'rxjs';import {Terminal} from '@xterm/xterm';",
 'import {SerialXModemController} from '+JSON.stringify(resolve(root,'tabby-serial/src/xmodemSession.ts'))+';',
 'import {makeFrame,CRC_REQUEST,EOT} from '+JSON.stringify(resolve(root,'tabby-serial/src/xmodemSender.ts'))+';',
 actual,frontend,
 'const panelHtml='+JSON.stringify('<button id="away" (click)="awayBack()">Switch away and back</button><button (click)="reset()">New test session</button>'+panel+modal+'<div id="terminal" style="width:800px;height:160px"></div>')+';',
 '('+adapterSource.toString()+')();',
].join('\n')
const directory=mkdtempSync(join(tmpdir(),'wd-y-rx-browser-')),input=join(directory,'entry.mjs'),out=join(directory,'app.js')
writeFileSync(input,entry)
await build({entryPoints:[input],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
const html='<!doctype html><html><body><wd-y-receive></wd-y-receive><script src="/app.js"></script></body></html>'
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
 browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port)
 const start=page.getByRole('button',{name:'Receive with YMODEM',exact:true}),state=()=>page.evaluate(()=>({tx:fixture.session.tx,ordinary:fixture.session.ordinary,saved:fixture.saved,busy:fixture.xmodemBusy,status:fixture.xmodemStatus,question:fixture.question,suggestion:fixture.suggestion}))
 const wait=async f=>page.waitForFunction(f),peer=async event=>page.evaluate(e=>fixture.peer(e),event),click=async label=>page.getByRole('button',{name:label,exact:true}).click()
 await start.click();await wait(()=>fixture.chooser);assert.equal(await start.isDisabled(),true);await peer('unarmed');assert.deepEqual((await state()).ordinary,[67,1,24,24,4]);assert.deepEqual((await state()).tx,[])
 await click('Cancel chooser');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 await start.click();await click('Select local destination');await wait(()=>fixture.question);let s=await state();assert.equal(s.suggestion,'received-ymodem.bin');assert.equal(s.question.defaultId,0);assert.equal(s.question.cancelId,0);assert.deepEqual(s.question.buttons,['Cancel','Receive']);assert.match(s.question.detail,/COM293 at 115200 baud/);assert.match(s.question.detail,/Destination: \/owned-test\/selected.bin/);assert.deepEqual(s.tx,[])
 await page.getByRole('dialog',{name:'Synthetic native confirmation'}).getByRole('button',{name:'Cancel',exact:true}).click();await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 await start.click();await click('Select local destination');await click('Switch away and back');await click('Receive');await wait(()=>!fixture.xmodemBusy);assert.deepEqual((await state()).tx,[])
 await start.click();await click('Select local destination');await click('Receive');await wait(()=>fixture.session.tx.length===1)
 assert.deepEqual((await state()).tx,[67]);assert.deepEqual((await state()).saved,[])
 await peer('header');await wait(()=>fixture.session.tx.length===3);await peer('data');await wait(()=>fixture.session.tx.length===4);await peer('eot');await wait(()=>fixture.session.tx.length===5);await peer('eot');await wait(()=>fixture.session.tx.length===7)
 assert.deepEqual((await state()).saved,[]);await peer('trailer');await wait(()=>!fixture.xmodemBusy)
 s=await state();assert.deepEqual(s.tx,[67,6,67,6,21,6,67,6]);assert.deepEqual(s.saved,[{path:'/owned-test/selected.bin',bytes:[0,4,24,255,26]}]);assert.match(s.status,/file saved.*Exact declared byte count/)
 await click('New test session');await start.click();await click('Select local destination');await click('Receive');await wait(()=>fixture.session.tx.length===1);await click('Cancel');await peer('unarmed');await wait(()=>!fixture.xmodemBusy);s=await state();assert.deepEqual(s.tx,[67]);assert.deepEqual(s.ordinary,[]);assert.equal(s.saved.length,1);assert.deepEqual(errors,[])
 // Real xterm: a held launcher key cannot open or leak on focus change.
 await click('New test session');await start.focus();await page.keyboard.down('Enter');await page.keyboard.down('Enter')
 assert.equal(await page.evaluate(()=>fixture.chooser),false)
 await start.click();assert.equal(await page.evaluate(()=>fixture.chooser),false)
 await page.evaluate(()=>fixture.frontend.focus());await page.waitForFunction(()=>document.activeElement===fixture.term.textarea)
 await page.keyboard.down('Enter');await page.keyboard.up('Enter');assert.deepEqual((await state()).tx,[])
 await page.keyboard.press('Enter');assert.deepEqual((await state()).tx,[13])
 await click('New test session');for(const key of ['Enter','Space']){
  await start.focus();await page.keyboard.down(key);assert.equal(await page.evaluate(()=>fixture.chooser),false)
  await page.keyboard.up(key);await wait(()=>fixture.chooser);await click('Cancel chooser');await wait(()=>!fixture.xmodemBusy)
  assert.deepEqual((await state()).tx,[])
 }
 // Cross-key hold cannot trigger chooser or hand a repeat to terminal.
 await start.focus();await page.keyboard.down('x');await page.keyboard.down('Enter');await page.keyboard.up('Enter')
 assert.equal(await page.evaluate(()=>fixture.chooser),false);await start.click();assert.equal(await page.evaluate(()=>fixture.chooser),false)
 await page.evaluate(()=>fixture.frontend.focus());await page.waitForFunction(()=>document.activeElement===fixture.term.textarea);await page.keyboard.down('x');await page.keyboard.up('x');assert.deepEqual((await state()).tx,[])
 await page.keyboard.press('x');await wait(()=>fixture.session.tx.length===1);assert.deepEqual((await state()).tx,[120])
 // Fresh exact same key after an unobserved release retires the orphan; a
 // synthetic release must never retire it.
 await click('New test session');await start.focus();await page.keyboard.down('Enter')
 await page.evaluate(()=>{fixture.frontend.focus();document.activeElement.dispatchEvent(new KeyboardEvent('keyup',{key:'Enter',code:'Enter',bubbles:true}));window.dispatchEvent(new Event('blur'))})
 await page.waitForFunction(()=>document.activeElement===fixture.term.textarea);await page.keyboard.down('Enter');assert.deepEqual((await state()).tx,[]);await page.keyboard.up('Enter')
 await page.keyboard.press('Enter');assert.deepEqual((await state()).tx,[13])
 // Native modifier shortcuts do not activate the launcher.
 await click('New test session');await start.focus();await page.keyboard.press('Control+Enter');assert.equal(await page.evaluate(()=>fixture.chooser),false)
 await page.keyboard.press('Shift+Space');assert.equal(await page.evaluate(()=>fixture.chooser),false);assert.deepEqual((await state()).tx,[])
 // Lost trusted release recovery: native fresh keydown is distinct from repeat.
 await start.focus();await page.keyboard.down('Enter');await page.evaluate(()=>fixture.frontend.focus());await page.waitForFunction(()=>document.activeElement===fixture.term.textarea)
 const cdp=await page.context().newCDPSession(page);await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13,autoRepeat:false});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,nativeVirtualKeyCode:13});assert.deepEqual((await state()).tx,[13]);await page.keyboard.up('Enter')
 await cdp.detach()
 const events=await page.evaluate(()=>fixture.events);assert.ok(events.length>=15&&events.every(e=>e.trusted));console.log(JSON.stringify({pass:true,trustedClicks:events.length,actualAngularPug:true,productionReceiveMethods:true,productionTransferController:true,unarmedZeroTX:true,defaultCancel:true,staleAwayBackZeroTX:true,explicitSaved:s.saved,activeCancelQuarantine:true,nativeDialogAdapter:true}))
 await page.close()
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(directory,{recursive:true,force:true})}
