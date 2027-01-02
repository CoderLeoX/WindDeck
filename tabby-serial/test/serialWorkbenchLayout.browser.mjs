// Real Chromium/Angular JIT layout test for serial sender + XMODEM, using the
// production Pug and Sass. Fixture adapters never open or transmit to a device.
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
const style=process.env.PACKAGED_SERIAL_CSS?readFileSync(process.env.PACKAGED_SERIAL_CSS,'utf8'):sass.compile(resolve(root,'tabby-serial/src/components/serialTab.component.scss')).css
const baseStyle=process.env.PACKAGED_BASE_CSS?readFileSync(process.env.PACKAGED_BASE_CSS,'utf8'):sass.compile(resolve(root,'tabby-terminal/src/components/baseTerminalTab.component.scss')).css
const toolbarStyle=sass.compile(resolve(root,'tabby-terminal/src/components/terminalToolbar.component.scss')).css
const theme=process.env.PACKAGED_THEME_CSS?readFileSync(process.env.PACKAGED_THEME_CSS,'utf8'):readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')
const toolbarAst=ts.createSourceFile('baseTerminalTab.component.ts',read('tabby-terminal/src/api/baseTerminalTab.component.ts'),ts.ScriptTarget.Latest,true)
const toolbarClass=toolbarAst.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='BaseTerminalTabComponent')
const toolbarMethods=['showToolbar','hideToolbar','togglePinToolbar'].map(name=>{const n=toolbarClass.members.find(x=>x.name?.getText(toolbarAst)===name);assert.ok(n);return n.getText(toolbarAst)})
const actualToolbarState=ts.transpileModule('class ActualToolbarState {'+toolbarMethods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const entry=`
import 'zone.js';import '@angular/compiler';import {Component,Input,CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
class Toolbar {tab}
Input()(Toolbar.prototype,'tab');Component({selector:'terminal-toolbar',standalone:true,template:'<div class="content"><ng-content></ng-content><button class="btn btn-sm btn-link" (click)="tab.togglePinToolbar()" (mouseenter)="tab.showToolbar()" (mouseleave)="tab.hideToolbar()">{{tab.pinToolbar ? "Unpin" : "Pin"}}</button></div>',host:{'(mouseenter)':'tab.showToolbar()','(mouseleave)':'tab.hideToolbar()'},styles:[${JSON.stringify(toolbarStyle)}]})(Toolbar)
${actualToolbarState}
class Fixture extends ActualToolbarState {
 constructor(){super();this.pinToolbar=true;this.revealToolbar=false;this.toolbarRevealTimeout={clear:()=>clearTimeout(this.hideTimer),set:()=>{clearTimeout(this.hideTimer);this.hideTimer=setTimeout(()=>this.revealToolbar=false,1000)}};this.session={open:true,rxBytes:4,txQueuedBytes:0};this.workspaceConnection={phase:'Connected',canReconnect:true,canDisconnect:true};this.profile={name:'Synthetic COM',options:{port:'COM293',baudrate:115200}};this.hostApp={platform:'Windows'};this.Platform={Web:'Web'};
 this.recording={status:{state:'idle'}};this.recordingPanelOpen=false;this.serialLineSettings='115200 · 8N1 · No flow control';
 this.payloadPanelOpen=true;this.receiveHexDump=false;this.xmodemPanelOpen=true;this.xmodemBusy=false;this.pacedSending=false;this.pacedSendEnabled=true;this.pacedIntervalMs=100;
 this.payloadMode='text';this.textPayload='WD_LINE_1_测试\\nWD_LINE_2\\nWD_LINE_3';this.hexPayload='';this.lineEnding='crlf';this.payloadStatus='Queued 3 lines';this.payloadError=null;this.xmodemBlockSize=128;
 this.zmodemBatchFiles=[];this.zmodemBatchUploadAvailable=false;this.xmodemFile={name:'WD-SYNTHETIC-XMODEM-1025.bin',size:1025};this.xmodemSent=0;this.xmodemTotal=1025;this.xmodemStatus='Cancelled';this.xmodemReceiveMode='crc';this.xmodemReceiveAvailable=true;this.ymodemUploadAvailable=true;this.zmodemUploadAvailable=true;this.ymodemReceiveAvailable=true;this.logBrowseMode=false;this.rxHexCapture={text:''};this.calls=[];window.fixture=this;}
 changeBaudRate(){this.calls.push('baud')}get canDisconnectFromPane(){return this.workspaceConnection.canDisconnect}disconnectFromPane(){this.runWorkspaceConnectionAction('disconnect')}runWorkspaceConnectionAction(action){this.calls.push(action==='disconnect'?'disconnect':'connect');this.session.open=action!=='disconnect';this.workspaceConnection={phase:this.session.open?'Connected':'Disconnected',canReconnect:true,canDisconnect:this.session.open}}setReceiveHexDump(v){this.receiveHexDump=v}resetTrafficCounters(){}recoverCH340(){}clearRxHex(){}
 sendSerialPayload(){this.calls.push('send');this.pacedSending=true}cancelPacedSend(){this.calls.push('cancel-paced');this.pacedSending=false}chooseXmodemFile(){this.calls.push('file')}startXmodem(){this.calls.push('start');this.xmodemBusy=true}startXmodemReceive(){}startYmodemUpload(){}startZmodemUpload(){}startYmodemReceive(){}yReceiveLauncherKey(){}yReceiveLauncherClick(){}cancelXmodem(){this.calls.push('cancel-xmodem');this.xmodemBusy=false}
}
Component({selector:'serial-tab',standalone:true,imports:[CommonModule,FormsModule,Toolbar],schemas:[CUSTOM_ELEMENTS_SCHEMA],host:{'[class.toolbar-pinned]':'pinToolbar','[class.toolbar-revealed]':'revealToolbar'},template:'<div class="terminal-toolbar-spacer"></div><div class="content" style="opacity:1;min-height:60px">Synthetic terminal rendering fixture</div><button class="toolbar-pin-button" *ngIf="!pinToolbar" (mouseenter)="showToolbar()" (mouseleave)="hideToolbar()" (click)="togglePinToolbar()">Reveal toolbar</button>'+${JSON.stringify(serialHtml)},styles:[${JSON.stringify(style)},${JSON.stringify(baseStyle)}]})(Fixture);bootstrapApplication(Fixture).catch(console.error);
`
const temporary=mkdtempSync(join(tmpdir(),'serial-layout-fixture-')),inFile=join(temporary,'entry.mjs'),out=join(temporary,'app.js')
writeFileSync(inFile,entry)
await build({entryPoints:[inFile],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
// Actual tab-body has display:flex; flex:auto; position:relative; overflow:hidden;
// body width minus sidebar is the same as the observed packaged screenshot.
const shellCSS=`html,body{margin:0;overflow:hidden;height:100%;font:14px system-ui;background:#181818;color:#ddd;--theme-fg:#ddd;--theme-fg-more-2:#aaa;--theme-bg-more-2:#202020;--theme-secondary:#444;--spaciness:1}header{height:100px}footer{height:100px}.shell{display:flex;height:calc(100vh - 200px);min-width:0}aside{flex:0 0 299px;background:#222}tab-body{display:flex;flex:auto;position:relative;overflow:hidden;min-width:0;min-height:0}tab-body>*{flex:auto}.content{color:#ddd}.text-muted{color:#aaa!important}`
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${theme}\n${shellCSS}</style></head><body><header>Fixture workspace top</header><div class="shell"><aside>Session tree fixture (actual screenshot width 299px)</aside><tab-body><serial-tab class="toolbar-pinned"></serial-tab></tab-body></div><footer>Fixture workspace bottom</footer><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
 browser=await chromium.launch({executablePath:exe,headless:true,args:['--no-sandbox']});const results=[]
 for(const [width,height] of [[1280,762],[1024,762],[800,762],[800,600]]){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});const errors=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>document.querySelector('[aria-label="XMODEM file"]'))
  const measure=()=>page.evaluate(()=>{
   const body=document.querySelector('tab-body'), host=document.querySelector('serial-tab'), panel=document.querySelector('.serial-workbench-panel'); const rect=e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};const shape=e=>({client:e.clientWidth,scroll:e.scrollWidth,left:e.scrollLeft,rect:rect(e),clientHeight:e.clientHeight,scrollHeight:e.scrollHeight,top:e.scrollTop})
   const controls=[...panel.querySelectorAll('button,input,select,textarea')].filter(e=>e.getClientRects().length).map(e=>({name:e.getAttribute('aria-label')||e.textContent.trim()||e.placeholder, ...rect(e)}))
   return {body:shape(body),host:shape(host),panel:shape(panel),row:[...panel.querySelectorAll('.serial-payload-controls')].map(shape),controls}
  })
  assert.equal(await page.getByRole('button',{name:'Receive with YMODEM',exact:true}).count(),1)
  assert.equal(await page.getByRole('button',{name:'Upload with ZMODEM',exact:true}).count(),1)
  const before=await measure();await page.locator('.serial-payload-panel').getByRole('button',{name:'Start',exact:true}).evaluate(e=>e.scrollIntoView({block:'center'}));const after=await measure()
  if(process.env.EXPECT_OVERFLOW){assert.ok(before.body.scroll>before.body.client+20||before.host.scroll>before.host.client+20||before.panel.scroll>before.panel.client+20,'negative control must already overflow before scrollIntoView');assert.ok(after.body.left>0||after.host.left>0||after.panel.left>0,'demonstrate horizontal displacement after scrollIntoView')}
  else{
   for(const sample of [before,after]){
    for(const key of ['body','host','panel']){assert.ok(sample[key].scroll<=sample[key].client+1,`${width} ${key} horizontal overflow ${sample[key].scroll}/${sample[key].client}`);assert.equal(sample[key].left,0)}
    assert.ok(sample.controls.every(r=>r.left>=sample.body.rect.left-1&&r.right<=sample.body.rect.right+1),`${width} offscreen horizontal control ${JSON.stringify(sample.controls.filter(r=>r.left<sample.body.rect.left-1||r.right>sample.body.rect.right+1))}`)
   }
   const controls=page.locator('.serial-workbench-panel button,.serial-workbench-panel select,.serial-workbench-panel textarea,.serial-workbench-panel input');for(const e of await controls.all()){
    await e.scrollIntoViewIfNeeded();const p=await e.evaluate(n=>{const b=n.getBoundingClientRect(),h=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return{reachable:n.disabled||!!h&&(h===n||n.contains(h)),bodyLeft:document.querySelector('tab-body').scrollLeft}});assert.ok(p.reachable,`control clipped at ${width}: ${await e.getAttribute('aria-label')||await e.textContent()}`);assert.equal(p.bodyLeft,0)
   }
   const toolbar=page.locator('serial-tab terminal-toolbar')
   const measureToolbar=()=>toolbar.evaluate(t=>({client:t.clientWidth,scroll:t.scrollWidth,buttons:[...t.querySelectorAll('button')].filter(b=>b.getClientRects().length).map(b=>{const r=b.getBoundingClientRect(),p=t.getBoundingClientRect(),h=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return{label:b.textContent.trim(),contained:r.left>=p.left&&r.right<=p.right&&r.top>=p.top&&r.bottom<=p.bottom,reachable:b.disabled||!!h&&(h===b||b.contains(h))}})}))
   const toolbarGeometry=await measureToolbar()
   assert.ok(toolbarGeometry.scroll<=toolbarGeometry.client+1,`${width} toolbar overflow ${JSON.stringify(toolbarGeometry)}`)
   assert.ok(toolbarGeometry.buttons.every(b=>b.contained&&b.reachable),`${width} toolbar clipped ${JSON.stringify(toolbarGeometry)}`)
   const transfer=toolbar.getByRole('button',{name:'File transfer',exact:true});assert.equal(await transfer.getAttribute('aria-expanded'),'true');assert.equal(await page.getByText('File transfer',{exact:true}).count(),2);assert.ok(await page.getByText('Upload X/Y/ZMODEM; receive X/Y/ZMODEM. No automatic detection.',{exact:false}).isVisible())
   await toolbar.getByRole('button',{name:'Send bytes',exact:true}).click();assert.equal(await page.locator('.serial-payload-panel:has([aria-label="Payload format"])').count(),0)
   await toolbar.getByRole('button',{name:'Send bytes',exact:true}).click();await toolbar.getByRole('button',{name:'File transfer',exact:true}).click();assert.equal(await page.locator('[aria-label="XMODEM file"]').count(),0);assert.equal(await transfer.getAttribute('aria-expanded'),'false');assert.deepEqual(await page.evaluate(()=>window.fixture.calls),[])
   await toolbar.getByRole('button',{name:'File transfer',exact:true}).click();assert.equal(await transfer.getAttribute('aria-expanded'),'true')
   await toolbar.getByRole('button',{name:'RX hex',exact:true}).click();assert.equal(await page.locator('[aria-label="Clear RX hex view"]').count(),1)
   await toolbar.getByRole('button',{name:'RX hex',exact:true}).click();assert.equal(await page.locator('[aria-label="Clear RX hex view"]').count(),0)
   await toolbar.getByRole('button',{name:'Logs (idle)',exact:true}).click();assert.equal(await page.locator('serial-recording-panel').count(),1)
   await toolbar.getByRole('button',{name:'Logs (idle)',exact:true}).click();assert.equal(await page.locator('serial-recording-panel').count(),0)
   const pinned=await toolbar.evaluate(t=>({position:getComputedStyle(t).position,bottom:t.getBoundingClientRect().bottom,contentTop:t.parentElement.querySelector('.content').getBoundingClientRect().top}))
   // The first .content is the terminal body when viewed as a direct child.
   const terminalTop=await page.locator('serial-tab > .content').evaluate(e=>e.getBoundingClientRect().top)
   assert.equal(pinned.position,'static');assert.ok(pinned.bottom<=terminalTop+1,`pinned toolbar overlays terminal at ${width}`)
   await toolbar.getByRole('button',{name:'Unpin',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('serial-tab').classList.contains('toolbar-pinned'))
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('serial-tab terminal-toolbar')).position==='absolute')
   const revealed=await measureToolbar();assert.ok(revealed.buttons.every(b=>b.contained&&b.reachable),`${width} revealed toolbar clipping ${JSON.stringify(revealed)}`)
   // Actual mouse leave hides the overlay. Re-enter the pin control to reveal;
   // then pin it back through the same actual base handler.
   await page.mouse.move(10,10);await page.waitForFunction(()=>!document.querySelector('serial-tab').classList.contains('toolbar-revealed'))
   await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('serial-tab terminal-toolbar')).opacity)===0)
   await page.locator('serial-tab .toolbar-pin-button').hover();await page.waitForFunction(()=>document.querySelector('serial-tab').classList.contains('toolbar-revealed'))
   await toolbar.getByRole('button',{name:'Pin',exact:true}).click();await page.waitForFunction(()=>document.querySelector('serial-tab').classList.contains('toolbar-pinned'))
   assert.equal((await measure()).body.left,0)
   const workbench=page.locator('.serial-workbench-panel')
   await workbench.getByRole('button',{name:'Send lines',exact:true}).click();await workbench.locator('[aria-label="Cancel paced serial send"]').click()
   await workbench.getByRole('button',{name:'Start',exact:true}).click();await workbench.locator('.serial-payload-panel:has(select[aria-label="XMODEM block size"])').getByRole('button',{name:'Cancel',exact:true}).click()
   assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['send','cancel-paced','start','cancel-xmodem']);assert.equal((await measure()).body.left,0)
   // Trusted pane-local clicks exercise the new connection path and labels.
   await toolbar.getByRole('button',{name:'Disconnect',exact:true}).click()
   assert.equal(await toolbar.getByRole('button',{name:'Disconnect',exact:true}).count(),0)
   await toolbar.getByRole('button',{name:'Connect',exact:true}).click()
   await toolbar.getByRole('button',{name:'Reconnect',exact:true}).click()
   assert.deepEqual(await page.evaluate(()=>window.fixture.calls),['send','cancel-paced','start','cancel-xmodem','disconnect','connect','connect'])

  }
  if(process.env.SCREENSHOT_DIR)await page.screenshot({path:join(process.env.SCREENSHOT_DIR,(process.env.EXPECT_OVERFLOW?'before-':'after-')+width+'x'+height+'.png')});assert.deepEqual(errors,[])
  results.push({width,height,before,after});await page.close()
 }
 console.log(JSON.stringify({passed:true,negativeControl:!!process.env.EXPECT_OVERFLOW,results}))
}finally{await browser?.close();await new Promise(r=>server.close(r));rmSync(temporary,{recursive:true,force:true})}
