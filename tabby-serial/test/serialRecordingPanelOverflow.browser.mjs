// Full production serial sender, XMODEM, recording settings and recording panel
// Pug/CSS in Chromium Angular JIT; fixture state only, no device or actual writes.
// Optional PACKAGED_*_CSS inputs permit negative-control tests against exact
// generated styles from an already built package, without re-building it.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import pug from 'pug'
import * as sass from 'sass'
import ts from 'typescript'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
const root=fileURLToPath(new URL('../../',import.meta.url)), require=createRequire(import.meta.url)
const read=p=>readFileSync(resolve(root,p),'utf8')
const exe=process.env.CHROMIUM_EXECUTABLE;assert.ok(exe,'Set CHROMIUM_EXECUTABLE')
const serialHtml=pug.render(read('tabby-serial/src/components/serialTab.component.pug'),{doctype:'html'})
let style=sass.compile(resolve(root,'tabby-serial/src/components/serialTab.component.scss')).css
if(process.env.EXPECT_OLD_OVERFLOW)style=style.replace(/:host serial-recording-panel\s*\{[^}]*\}/,'')
const logHtml=pug.render(read('tabby-serial/src/components/serialRecordingPanel.component.pug'),{doctype:'html'})
const settingsHtml=pug.render(read('tabby-serial/src/components/serialLogSettings.component.pug'),{doctype:'html'})
const panelStyle=read('tabby-serial/src/components/serialRecordingPanel.component.ts').match(/styles:\['([^']+)'\]/)[1]
const globalStyle=sass.compile(resolve(root,'app/src/global.scss')).css
const baseStyle=process.env.PACKAGED_BASE_CSS?readFileSync(process.env.PACKAGED_BASE_CSS,'utf8'):sass.compile(resolve(root,'tabby-terminal/src/components/baseTerminalTab.component.scss')).css
const toolbarStyle=sass.compile(resolve(root,'tabby-terminal/src/components/terminalToolbar.component.scss')).css
const theme=process.env.PACKAGED_THEME_CSS?readFileSync(process.env.PACKAGED_THEME_CSS,'utf8'):readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')
const toolbarAst=ts.createSourceFile('baseTerminalTab.component.ts',read('tabby-terminal/src/api/baseTerminalTab.component.ts'),ts.ScriptTarget.Latest,true)
const toolbarClass=toolbarAst.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='BaseTerminalTabComponent')
const toolbarMethods=['showToolbar','hideToolbar','togglePinToolbar'].map(name=>{const n=toolbarClass.members.find(x=>x.name?.getText(toolbarAst)===name);assert.ok(n);return n.getText(toolbarAst)})
const actualToolbarState=ts.transpileModule('class ActualToolbarState {'+toolbarMethods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const entry=`
import 'zone.js';import '@angular/compiler';import {Component,Input,Output,EventEmitter,CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
class Toolbar {tab}
Input()(Toolbar.prototype,'tab');Component({selector:'terminal-toolbar',standalone:true,template:'<div class="content"><ng-content></ng-content><button class="btn btn-sm btn-link" (click)="tab.togglePinToolbar()" (mouseenter)="tab.showToolbar()" (mouseleave)="tab.hideToolbar()">{{tab.pinToolbar ? "Unpin" : "Pin"}}</button></div>',host:{'(mouseenter)':'tab.showToolbar()','(mouseleave)':'tab.hideToolbar()'},styles:[${JSON.stringify(toolbarStyle)}]})(Toolbar)
class LogSettings {constructor(){this.disabled=false;this.showAutoStart=true;this.choosingDirectory=false;this.directoryError=null;this.settingsChange=new EventEmitter;this.config={directory:'C:/fixture/logs',filenamePattern:'{profile}-{port}-{date}-{session}',maxFileSizeMiB:0,autoStart:false,timestampText:true,maxTextFileSizeMiB:0,recordProtocolRx:false};this.logFilenameExample='Example-2026-12-30-0001.raw';this.timestampFormatValue='[%Y-%m-%d %H:%M:%S.%e %z] %v';this.logTimestampExample='[2026-12-30 12:34:56.789 +00:00] Sample RX'}update(k,v){this.config={...this.config,[k]:v}}chooseDirectory(){}}
for(const p of ['settings','disabled','showAutoStart','profileName','endpoint'])Input()(LogSettings.prototype,p);Output()(LogSettings.prototype,'settingsChange');Component({selector:'serial-log-settings',standalone:true,imports:[CommonModule,FormsModule],template:${JSON.stringify(settingsHtml)}})(LogSettings)
class PreviewFixture {}
Input()(PreviewFixture.prototype,'recording');Component({selector:'log-tail-preview',standalone:true,template:''})(PreviewFixture)
class RecordingPanel {constructor(){this.settingsChange=new EventEmitter;this.connected=true;this.closingTab=false;this.canSaveSettings=true;this.savingSettings=false;this.startingRecording=false;this.openingCurrentLog=false;this.currentLogLabel='Open current log';this.statusLabel='Idle';this.startLogError=null;this.settingsMessage=null}updateSettings(s){this.settings=s}saveSettings(){}openCurrentLog(){}openDirectory(){}start(){this.recording.needsClose=true;this.recording.status.state='recording';this.statusLabel='Recording';window.fixture.calls.push('logStart')}stop(){this.recording.needsClose=false;this.recording.status.state='closed';this.statusLabel='Stopped';window.fixture.calls.push('logStop')}}
for(const p of ['recording','settings','profileName','port','connected','closingTab','sessionIdentity','configStore','profileIdentity'])Input()(RecordingPanel.prototype,p);Output()(RecordingPanel.prototype,'settingsChange');Component({selector:'serial-recording-panel',standalone:true,imports:[CommonModule,FormsModule,LogSettings,PreviewFixture],template:${JSON.stringify(logHtml)},styles:[${JSON.stringify(panelStyle)}]})(RecordingPanel)
${actualToolbarState}
class Fixture extends ActualToolbarState {
 constructor(){super();this.pinToolbar=true;this.revealToolbar=false;this.toolbarRevealTimeout={clear:()=>clearTimeout(this.hideTimer),set:()=>{clearTimeout(this.hideTimer);this.hideTimer=setTimeout(()=>this.revealToolbar=false,1000)}};this.session={open:true,rxBytes:4,txQueuedBytes:0};this.workspaceConnection={phase:'Connected',canReconnect:true,canDisconnect:true};this.profile={name:'Synthetic COM',options:{port:'COM293',baudrate:115200}};this.hostApp={platform:'Windows'};this.Platform={Web:'Web'};
 this.recording={needsClose:false,canStart:true,status:{state:'idle',writtenRawBytes:0,rawPendingBytes:0,pendingBytes:0}};this.recordingPanelOpen=true;this.serialLineSettings='115200 · 8N1 · No flow control';
 this.payloadPanelOpen=true;this.receiveHexDump=false;this.xmodemPanelOpen=true;this.xmodemBusy=false;this.pacedSending=false;this.pacedSendEnabled=true;this.pacedIntervalMs=100;
 this.payloadMode='text';this.textPayload='WD_LINE_1_测试\\nWD_LINE_2\\nWD_LINE_3';this.hexPayload='';this.lineEnding='crlf';this.payloadStatus='Queued 3 lines';this.payloadError=null;this.xmodemBlockSize=128;
 this.zmodemBatchFiles=[];this.zmodemBatchUploadAvailable=false;this.xmodemFile={name:'WD-SYNTHETIC-XMODEM-1025.bin',size:1025};this.xmodemSent=0;this.xmodemTotal=1025;this.xmodemStatus='Cancelled';this.logBrowseMode=false;this.rxHexCapture={text:''};this.calls=[];window.fixture=this;}
 changeBaudRate(){this.calls.push('baud')}get canDisconnectFromPane(){return this.workspaceConnection.canDisconnect}disconnectFromPane(){this.runWorkspaceConnectionAction('disconnect')}runWorkspaceConnectionAction(action){this.calls.push(action==='disconnect'?'disconnect':'connect')}setReceiveHexDump(v){this.receiveHexDump=v}resetTrafficCounters(){}recoverCH340(){}clearRxHex(){}
 sendSerialPayload(){this.calls.push('send');this.pacedSending=true}cancelPacedSend(){this.calls.push('cancel-paced');this.pacedSending=false}chooseXmodemFile(){this.calls.push('file')}startXmodem(){this.calls.push('start');this.xmodemBusy=true}cancelXmodem(){this.calls.push('cancel-xmodem');this.xmodemBusy=false}
}
Component({selector:'serial-tab',standalone:true,imports:[CommonModule,FormsModule,Toolbar,RecordingPanel],schemas:[CUSTOM_ELEMENTS_SCHEMA],host:{'[class.toolbar-pinned]':'pinToolbar','[class.toolbar-revealed]':'revealToolbar'},template:'<div class="terminal-toolbar-spacer"></div><div class="content" style="opacity:1;min-height:60px">Synthetic terminal rendering fixture</div><button class="toolbar-pin-button" *ngIf="!pinToolbar" (mouseenter)="showToolbar()" (mouseleave)="hideToolbar()" (click)="togglePinToolbar()">Reveal toolbar</button>'+${JSON.stringify(serialHtml)},styles:[${JSON.stringify(style)},${JSON.stringify(baseStyle)}]})(Fixture);bootstrapApplication(Fixture).catch(console.error);
`
const temporary=mkdtempSync(join(tmpdir(),'serial-layout-fixture-')),inFile=join(temporary,'entry.mjs'),out=join(temporary,'app.js')
writeFileSync(inFile,entry)
await build({entryPoints:[inFile],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
// Actual tab-body has display:flex; flex:auto; position:relative; overflow:hidden;
// body width minus sidebar is the same as the observed packaged screenshot.
const shellCSS=`html,body{margin:0;overflow:hidden;height:100%;font:14px system-ui;background:#181818;color:#ddd;--theme-fg:#ddd;--theme-fg-more-2:#aaa;--theme-bg-more-2:#202020;--theme-secondary:#444;--spaciness:1}header{height:100px}footer{height:100px}.shell{display:flex;height:calc(100vh - 200px);min-width:0}aside{flex:0 0 299px;background:#222}tab-body{display:flex;flex:auto;position:relative;overflow:hidden;min-width:0;min-height:0}tab-body>*{flex:auto}split-tab{display:flex;position:relative;overflow:clip;min-width:0;min-height:0}split-tab>serial-tab{position:absolute;inset:0}.content{color:#ddd}.text-muted{color:#aaa!important}`
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${theme}\n${globalStyle}\n${shellCSS}</style></head><body><header>Fixture workspace top</header><div class="shell"><aside>Session tree fixture (actual screenshot width 299px)</aside><tab-body><split-tab><serial-tab class="toolbar-pinned"></serial-tab></split-tab></tab-body></div><footer>Fixture workspace bottom</footer><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
 browser=await chromium.launch({executablePath:exe,headless:true,args:['--no-sandbox']});const results=[]
 for(const [width,height] of [[1280,762],[1024,762],[800,762],[800,600]]){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>document.querySelector('serial-recording-panel button'))
  const rec=page.locator('serial-recording-panel'), work=page.locator('.serial-workbench-panel'), toolbar=page.locator('serial-tab terminal-toolbar')
  const measure=()=>page.evaluate(()=>{const shape=e=>{const r=e.getBoundingClientRect();return{w:e.clientWidth,sw:e.scrollWidth,h:e.clientHeight,sh:e.scrollHeight,l:e.scrollLeft,t:e.scrollTop,rect:[r.left,r.top,r.right,r.bottom],overflowY:getComputedStyle(e).overflowY}};return {body:shape(document.querySelector('tab-body')),split:shape(document.querySelector('split-tab')),host:shape(document.querySelector('serial-tab')),log:shape(document.querySelector('serial-recording-panel')),work:document.querySelector('.serial-workbench-panel')?shape(document.querySelector('.serial-workbench-panel')):null}})
  const checkHit=async(e)=>e.evaluate(n=>{n.scrollIntoView({block:'center'});const r=n.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{reachable:n===h||n.contains(h),rect:[r.left,r.top,r.right,r.bottom],bodyLeft:document.querySelector('tab-body').scrollLeft,splitLeft:document.querySelector('split-tab').scrollLeft,hostLeft:document.querySelector('serial-tab').scrollLeft}})
  // The previous underlying ordinary serial recording gate opens only Logs.
  await toolbar.getByRole('button',{name:'File transfer',exact:true}).click();await toolbar.getByRole('button',{name:'Send bytes',exact:true}).click();const old=await measure();const ordinary=await checkHit(rec.getByRole('button',{name:'Start recording',exact:true}));
  if(process.env.EXPECT_OLD_OVERFLOW){assert.ok(!ordinary.reachable||old.log.rect[3]>old.body.rect[3],`old recording panel should clip: ${JSON.stringify({old,ordinary})}`);results.push({width,height,old,ordinary});await page.close();continue}
  assert.ok(ordinary.reachable,JSON.stringify({old,ordinary}));await rec.getByRole('button',{name:'Start recording',exact:true}).click();assert.ok((await checkHit(rec.getByRole('button',{name:'Stop recording and flush',exact:true}))).reachable);await rec.getByRole('button',{name:'Stop recording and flush',exact:true}).click()
  await toolbar.getByRole('button',{name:'Send bytes',exact:true}).click();await toolbar.getByRole('button',{name:'File transfer',exact:true}).click();const dual=await measure();assert.ok(dual.log.h>20&&dual.work.h>20,JSON.stringify(dual));
  for(const e of await rec.locator('button:not([disabled]),input:not([disabled])').all()){const r=await checkHit(e);assert.ok(r.reachable&&!r.bodyLeft&&!r.splitLeft&&!r.hostLeft,`log control ${await e.textContent()||await e.getAttribute('aria-label')} ${JSON.stringify(r)}`)}
  for(const e of await work.locator('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled])').all()){const r=await checkHit(e);assert.ok(r.reachable&&!r.bodyLeft&&!r.splitLeft&&!r.hostLeft,`work control ${await e.textContent()||await e.getAttribute('aria-label')} ${JSON.stringify(r)}`)}
  await work.getByLabel('Line ending').selectOption('lf');assert.equal(await work.getByLabel('Line ending').inputValue(),'lf');await toolbar.getByRole('button',{name:'File transfer',exact:true}).hover();
  assert.ok((await checkHit(rec.getByRole('button',{name:'Start recording',exact:true}))).reachable);await rec.getByRole('button',{name:'Start recording',exact:true}).click();assert.ok((await checkHit(rec.getByRole('button',{name:'Stop recording and flush',exact:true}))).reachable);await rec.getByRole('button',{name:'Stop recording and flush',exact:true}).click();const final=await measure()
  for(const x of [dual,final])for(const k of ['body','split','host','log','work']){assert.ok(x[k].sw<=x[k].w+1,`${width} ${k} overflow ${JSON.stringify(x[k])}`);assert.equal(x[k].l,0)}
  assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['logStart','logStop','logStart','logStop']);assert.deepEqual(errors,[]);results.push({width,height,old,ordinary,dual,final});await page.close()
 }
 console.log(JSON.stringify({pass:true,oldOverflow:!!process.env.EXPECT_OLD_OVERFLOW,results}))
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(temporary,{recursive:true,force:true})}
