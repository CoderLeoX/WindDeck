// Actual Angular/Pug address entry using a synthetic profile-launch adapter.
// No network transport or physical device is opened by this renderer fixture.
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import ts from 'typescript'
import pug from 'pug'
import * as sass from 'sass'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

const require=createRequire(import.meta.url)
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const executable=process.env.CHROMIUM_EXECUTABLE
assert.ok(executable,'Set CHROMIUM_EXECUTABLE')
const source=read('tabby-core/src/components/appRoot.component.ts')
const ast=ts.createSourceFile('appRoot.component.ts',source,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='AppRootComponent')
const names=['canEditWorkspaceAddress','beginWorkspaceAddressEdit','cancelWorkspaceAddressEdit','workspaceAddressKeydown','submitWorkspaceAddress']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(methods.length,names.length)
// Match tsconfig's ES2016 async transform; native ES2020 await bypasses the fixture's Zone-aware Promise scheduling.
const body=ts.transpileModule('class Actual{'+methods.join('\n')+'}',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const serviceAst=ts.createSourceFile('app.service.ts',read('tabby-core/src/services/app.service.ts'),ts.ScriptTarget.Latest,true)
const serviceClass=serviceAst.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='AppService')
const windowFocusHook=serviceClass.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(serviceAst).startsWith('hostWindow.windowFocused$.subscribe')).getText(serviceAst)
const frontendAst=ts.createSourceFile('xtermFrontend.ts',read('tabby-terminal/src/frontends/xtermFrontend.ts'),ts.ScriptTarget.Latest,true)
const frontendClass=frontendAst.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const frontendFocusMethod=frontendClass.members.find(x=>x.name?.getText(frontendAst)==='focus').getText(frontendAst)
const frontendFocusBody=ts.transpileModule('class ActualFrontend{'+frontendFocusMethod+'}',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const style=sass.compileString(read('tabby-core/src/components/appRoot.component.scss')).css
const rootPug=read('tabby-core/src/components/appRoot.component.pug')
const sections=rootPug.slice(rootPug.indexOf('    .workspace-session-address('),rootPug.indexOf('    .workspace-layout-menu.ms-auto'))
const snippet=String.raw`nav.workspace-menubar([class.workspace-address-editing]='canEditWorkspaceAddress && workspaceAddressEditing')
    button.btn Session
    button.btn View
    button.btn Tools
`+sections+String.raw`    button.btn.ms-auto(type='button', (click)='workspaceSessionAddress = null') Idle fixture
    button.btn(type='button', (click)='workspaceFocusLayout = !workspaceFocusLayout') Focus fixture
div.fixture-terminal-host
    textarea.xterm-helper-textarea(aria-label='Terminal adapter', (input)='terminalInput = $event.target.value', (keydown)='onTerminalKey($event)')
input(aria-label='Ordinary modal/profile input fixture')
button.btn(type='button', (click)='switchTab()') Switch tab fixture
button.btn(type='button', (click)='oldConfig.ssh.verifyHostKeys = !oldConfig.ssh.verifyHostKeys') Host key fixture
section.test-message-box(*ngIf='dialog', role='dialog', [attr.aria-label]='dialog.message')
    p {{dialog.message}}
    p {{dialog.detail}}
    button.btn(*ngFor='let button of dialog.buttons;let i=index', type='button', [attr.data-default]='i===dialog.defaultId', (click)='respond(i)') {{button}}
    button.btn(type='button',(click)='failDialog()') Fail dialog fixture
`
const template=pug.render(snippet,{doctype:'html',pretty:true})
const entry=`
import 'zone.js';
import '@angular/compiler';
import {Component,Pipe,ViewChild} from '@angular/core';
import {CommonModule} from '@angular/common';
import {bootstrapApplication} from '@angular/platform-browser';
import {parseWorkspaceSSHAddress} from ${JSON.stringify(resolve(root,'tabby-core/src/components/workspaceAddress.ts'))};
${body}
function installWindowFocus(hostWindow) { ${windowFocusHook} }
${frontendFocusBody}
class TranslatePipe{transform(x){return x}};Pipe({name:'translate',standalone:true})(TranslatePipe)
class Fixture extends Actual {
 constructor(){super();this.showWorkbench=true;this.workspaceFocusLayout=false;this.workspaceAddressEditing=false;this.workspaceAddressDraft='';this.workspaceAddressError=false;this.canLocateWorkspaceSession=true;
 this.workspaceSessionAddress='SSH / nested / Existing saved identity';this.terminalInput='';this.oldConfig={commandBlacklist:[],ssh:{verifyHostKeys:true}};this.config={store:this.oldConfig,save:()=>{throw Error('Unexpected config save')}};this.locates=0;this.launched=[];this.warnings=[];this.events=[];this.dialogs=[];this.dialog=null;this.terminalKeys=[];this.windowFocusEmits=0;this.terminalFocuses=0;
 this.switchTab();installWindowFocus.call(this.app,{windowFocused$:{subscribe:f=>this.windowFocus=f}});
 this.translate={instant:(s,v)=>v?.address?s.replace('{address}',v.address):s};this.platform={showMessageBox:options=>{this.dialog=options;this.dialogs.push(options);return new Promise((r,j)=>{this.dialogResolve=r;this.dialogReject=j})}};
 this.logger={warn:m=>this.warnings.push(m)};this.profiles={launchProfile:async p=>this.launched.push(p)};
 document.addEventListener('keydown',e=>this.events.push(e.key));window.fixture=this;
 window.snapshot=()=>({launched:this.launched,events:this.events,terminalInput:this.terminalInput,locates:this.locates,config:this.oldConfig,dialogs:this.dialogs,dialog:this.dialog,editing:this.workspaceAddressEditing,focus:this.workspaceFocusLayout,warnings:this.warnings,terminalKeys:this.terminalKeys,windowFocusEmits:this.windowFocusEmits,terminalFocuses:this.terminalFocuses,active:document.activeElement?.getAttribute('aria-label')});
 } hasProtocol(type){return type==='ssh'}locateWorkspaceSession(){this.locates++}
 switchTab(){const tab={emitFocused:()=>{this.windowFocusEmits++;const terminal=document.querySelector('textarea.xterm-helper-textarea');const frontend=new ActualFrontend();frontend.element={parentElement:document.querySelector('.fixture-terminal-host')};frontend.xterm={textarea:terminal,focus:()=>{this.terminalFocuses++;terminal.focus()}};frontend.focus()}};this.app??={};this.app.activeTab=tab;this.app._activeTab=tab;this.currentConnectionTab={}}
 onTerminalKey(e){if(e.key==='Escape')this.terminalKeys.push('1b');if(e.key==='Enter')this.terminalKeys.push('0d')}
 // This simulates Electron's host:window-focused IPC before the native
 // showMessageBox reply. The fixture also invokes the same hook after return.
 respond(i){this.dialog=null;document.activeElement?.blur();this.windowFocus();this.dialogResolve({response:i})}
 failDialog(){this.dialog=null;document.activeElement?.blur();this.windowFocus();this.dialogReject(Error('fixture dialog failed'))}
}
ViewChild('workspaceAddressInput')(Fixture.prototype,'workspaceAddressInput');
ViewChild('workspaceAddressButton')(Fixture.prototype,'workspaceAddressButton');
Component({selector:'app-root',standalone:true,imports:[CommonModule,TranslatePipe],template:${JSON.stringify(template)},styles:[${JSON.stringify(style)}]})(Fixture)
bootstrapApplication(Fixture).catch(console.error)
`
const temp=mkdtempSync(join(tmpdir(),'winddeck-address-entry-'))
const file=join(temp,'fixture.mjs'),out=join(temp,'app.js')
writeFileSync(file,entry)
await build({entryPoints:[file],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'warning'})
const bootstrap=readFileSync(require.resolve('bootstrap/dist/css/bootstrap.min.css'),'utf8')
const html=`<!doctype html><html><head><meta charset="utf-8"><style>${bootstrap}
body{margin:0;background:#16212a;color:#e2e9ef}app-root{--theme-bg-more-2:#22303a;--theme-secondary:#43535f;--theme-fg:#dce8ef}.btn{color:#dce8ef}.workspace-address-form button{width:26px}.workspace-address-form i{display:inline-block;width:8px}.workspace-address-edit i{display:inline-block;width:8px}textarea{width:90%;height:30vh}.test-message-box{border:1px solid #678;padding:8px;position:absolute;top:120px;left:120px;width:500px;background:#22303a}</style></head><body><app-root></app-root><script src="/app.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out))}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:executable,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({viewport:{width:800,height:600}});const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.snapshot)
 const snap=()=>page.evaluate(()=>window.snapshot())
 const address=page.getByRole('button',{name:'Enter SSH address'}),input=page.getByRole('textbox',{name:'SSH host address'})
 const go=page.getByRole('button',{name:'Connect address'}),cancel=page.getByRole('button',{name:'Cancel address editing'})
 await page.getByRole('button',{name:'Locate saved session'}).click();assert.equal((await snap()).locates,1)
 await address.click();await page.waitForFunction(()=>window.snapshot().active==='SSH host address')
 assert.equal(await input.isVisible(),true);assert.equal(await page.locator('.workspace-session-address').isVisible(),false)
 const initial=await snap()
 await input.fill('ssh://127.0.0.1:2222')
 for(const k of ['Home','End','ArrowLeft','ArrowRight','Alt+Enter','Control+Enter'])await input.press(k)
 assert.deepEqual((await snap()).launched,[]);assert.deepEqual((await snap()).dialogs,[]);assert.deepEqual((await snap()).events,initial.events)
 assert.equal((await snap()).terminalInput,'')
 for(const e of [input,go,cancel]){const b=await e.boundingBox();assert.ok(b&&b.width>20&&b.x>=0&&b.x+b.width<=800)}
 await page.getByRole('textbox',{name:'Terminal adapter'}).click();assert.deepEqual((await snap()).launched,[])
 await input.click();await input.press('Escape');assert.equal(await input.count(),0);await page.waitForFunction(()=>window.snapshot().active==='Enter SSH address')
 await address.click();await input.fill('ssh://user:secret@host');await go.click();assert.equal(await input.getAttribute('aria-invalid'),'true');assert.equal(await input.inputValue(),'');assert.deepEqual((await snap()).launched,[]);assert.deepEqual((await snap()).dialogs,[])
 // The renderer uses the real production confirmation call; the native
 // platform adapter is synthetic here and cannot itself create a socket.
 await input.fill('ssh://127.0.0.1:2222');await input.press('Enter');const dialog=page.getByRole('dialog')
 await dialog.waitFor();assert.deepEqual((await snap()).launched,[]);assert.equal((await snap()).dialogs.length,1)
 assert.match(await dialog.innerText(),/ssh:\/\/127\.0\.0\.1:2222 using current SSH settings/)
 for(const term of ['saved credentials','proxy','jump host','login scripts','port forwarding','reuse','Recent sessions','tab recovery','Host key verification'])assert.ok((await dialog.innerText()).includes(term),term)
 assert.equal(await dialog.getByRole('button',{name:'Cancel'}).getAttribute('data-default'),'true')
 // Repeated Enter/Go while confirmation pending still cannot launch or open a second dialog.
 await input.press('Enter');assert.equal((await snap()).dialogs.length,1);assert.deepEqual((await snap()).launched,[])
 await dialog.getByRole('button',{name:'Connect',exact:true}).click();await page.waitForFunction(()=>window.snapshot().launched.length===1)
 assert.deepEqual((await snap()).launched,[{type:'ssh',name:'ssh://127.0.0.1:2222',options:{host:'127.0.0.1',port:2222}}])
 await input.waitFor({state:'detached'});assert.equal(await page.locator('.workspace-session-address').isVisible(),true);await page.waitForFunction(()=>window.snapshot().active==='Terminal adapter')
 await page.getByRole('button',{name:'Idle fixture'}).click();await page.waitForFunction(()=>!document.querySelector('.workspace-session-address'));assert.equal(await address.isVisible(),true)
 await address.click();await input.fill('host.example');await go.click();await dialog.waitFor();const beforeCancel=await snap();await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'})
 await page.waitForTimeout(60);assert.equal((await snap()).windowFocusEmits,beforeCancel.windowFocusEmits+1);assert.equal((await snap()).terminalFocuses,beforeCancel.terminalFocuses)
 assert.equal((await snap()).launched.length,1);assert.equal(await input.inputValue(),'ssh://host.example:22')
 await page.waitForFunction(()=>window.snapshot().active==='SSH host address');await page.waitForTimeout(60)
 const afterNativeCancel=await snap();await page.evaluate(()=>window.fixture.windowFocus())
 assert.equal((await snap()).active,'SSH host address');assert.equal((await snap()).windowFocusEmits,afterNativeCancel.windowFocusEmits)
 // Real Escape now reaches the returned form, not the existing terminal.
 await page.keyboard.press('Escape');await input.waitFor({state:'detached'});assert.deepEqual((await snap()).terminalKeys,[])
 // Explicit terminal click after a subsequent Cancel still owns terminal focus;
 // a later window-focus event must not steal focus back to the address bar.
 await address.click();await input.fill('host.example');await go.click();await dialog.waitFor();await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});await page.waitForFunction(()=>window.snapshot().active==='SSH host address')
 const terminal=page.getByRole('textbox',{name:'Terminal adapter'})
 await terminal.click();const deliberate=await snap();await page.evaluate(()=>window.fixture.windowFocus());await page.waitForFunction(n=>window.snapshot().terminalFocuses>n,deliberate.terminalFocuses);assert.equal((await snap()).active,'Terminal adapter')
 await page.keyboard.press('Escape');assert.deepEqual((await snap()).terminalKeys,['1b']);assert.equal(await input.isVisible(),true)
 // Synthetic adapter permits editing behind its dialog; real native modal does not.
 // Still reject a stale address confirmation rather than launch either address.
 await input.fill('host.example');await go.click();await dialog.waitFor();await input.fill('other.example');await dialog.getByRole('button',{name:'Connect',exact:true}).click();await dialog.waitFor({state:'detached'})
 assert.equal((await snap()).launched.length,1);assert.equal(await input.inputValue(),'other.example');await page.waitForFunction(()=>window.snapshot().active==='Terminal adapter')
 await input.fill('host.example');await go.click();await dialog.waitFor();await page.evaluate(()=>window.fixture.switchTab());await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'})
 await page.waitForFunction(()=>window.snapshot().active==='Terminal adapter');assert.equal((await snap()).launched.length,1)
 await cancel.click();assert.equal(await input.count(),0)
 // Unrelated profile/modal input still follows normal window-focus handling.
 await page.getByRole('textbox',{name:'Ordinary modal/profile input fixture'}).focus();const oldFocus=await snap();await page.evaluate(()=>window.fixture.windowFocus());await page.waitForFunction(()=>window.snapshot().active==='Terminal adapter');assert.equal((await snap()).windowFocusEmits,oldFocus.windowFocusEmits+1)
 await page.getByRole('button',{name:'Focus fixture'}).click();assert.equal(await address.count(),0)
 await page.getByRole('button',{name:'Focus fixture'}).click();assert.equal(await address.isVisible(),true)
 await page.getByRole('button',{name:'Host key fixture'}).click()
 await address.click();await input.fill('host.example');await go.click();await dialog.waitFor();assert.match(await dialog.innerText(),/requires SSH host key verification/)
 assert.equal(await dialog.getByRole('button',{name:'Connect',exact:true}).count(),0);await dialog.getByRole('button',{name:'OK',exact:true}).click();await dialog.waitFor({state:'detached'})
 assert.equal((await snap()).launched.length,1);assert.equal((await snap()).config.ssh.verifyHostKeys,false)
 await page.waitForFunction(()=>window.snapshot().active==='SSH host address');await page.waitForTimeout(60)
 const afterWarning=await snap();await page.evaluate(()=>window.fixture.windowFocus());assert.equal((await snap()).windowFocusEmits,afterWarning.windowFocusEmits);assert.equal((await snap()).active,'SSH host address')
 await page.getByRole('button',{name:'Host key fixture'}).click()
 // Native adapter failure has the same return-to-editor focus guard.
 await input.fill('host.example');await go.click();await dialog.waitFor();await dialog.getByRole('button',{name:'Fail dialog fixture'}).click();await dialog.waitFor({state:'detached'});await page.waitForFunction(()=>window.snapshot().active==='SSH host address');await page.waitForTimeout(60);assert.equal((await snap()).active,'SSH host address')
 assert.equal((await snap()).launched.length,1)
 await input.fill('host.example');await go.click();await dialog.waitFor();assert.equal((await snap()).launched.length,1)
 await dialog.getByRole('button',{name:'Connect',exact:true}).click();await page.waitForFunction(()=>window.snapshot().launched.length===2)
 assert.deepEqual((await snap()).launched[1],{type:'ssh',name:'ssh://host.example:22',options:{host:'host.example',port:22}})
 await page.setViewportSize({width:1280,height:800});await address.waitFor();assert.equal(await address.isVisible(),true)
 const final=await snap();assert.deepEqual(final.config,{commandBlacklist:[],ssh:{verifyHostKeys:true}});assert.equal(final.dialogs.length,8);assert.equal(final.terminalInput,'');assert.deepEqual(final.terminalKeys,['1b']);assert.deepEqual(final.warnings,['Address-bar connection could not launch']);assert.deepEqual(errors,[])
 // Actual Pug/Angular address editor seeds only a validated current leaf.
 await page.evaluate(()=>{window.fixture.currentConnectionTab={profile:{type:'ssh',name:'Hidden display name',options:{host:'BOARD.Example',port:2222,password:'DO_NOT_COPY',proxyCommand:'DO_NOT_COPY'}}}})
 await address.click();await page.waitForFunction(()=>window.snapshot().active==='SSH host address')
 assert.equal(await input.inputValue(),'ssh://board.example:2222')
 const selection=await input.evaluate(el=>({start:el.selectionStart,end:el.selectionEnd,text:el.value.slice(el.selectionStart,el.selectionEnd)}))
 assert.deepEqual(selection,{start:0,end:24,text:'ssh://board.example:2222'})
 await page.keyboard.type('new.example:2223');assert.equal(await input.inputValue(),'new.example:2223')
 await input.press('Alt+Enter');await input.press('Control+Enter');assert.equal((await snap()).dialogs.length,8)
 assert.equal((await snap()).launched.length,2);assert.deepEqual((await snap()).terminalKeys,['1b'])
 await cancel.click();await address.waitFor()
 for(const profile of [{type:'serial',options:{host:'ignored',port:22}},{type:'local',options:{host:'ignored',port:22}},{type:'ssh',options:{host:'[::1]',port:22}},{type:'ssh',options:{host:'secret:pw@host',port:22}},{type:'ssh',options:{host:'host'}}]){
  await page.evaluate(profile=>{window.fixture.currentConnectionTab={profile}},profile);await address.click();await page.waitForFunction(()=>window.snapshot().active==='SSH host address');assert.equal(await input.inputValue(),'');await cancel.click();await address.waitFor()
 }
 const prefillFinal=await snap();assert.equal(prefillFinal.launched.length,2);assert.equal(prefillFinal.dialogs.length,8);assert.deepEqual(prefillFinal.terminalKeys,['1b']);assert.equal(prefillFinal.terminalInput,'');assert.deepEqual(errors,[])
 // Verify IPv6 via real input/confirmation controls; still a synthetic launch adapter.
 await page.evaluate(()=>{window.fixture.currentConnectionTab={profile:{type:'ssh',options:{host:'2001:0DB8::01',port:2222}}}})
 await address.click();await page.waitForFunction(()=>window.snapshot().active==='SSH host address')
 assert.equal(await input.inputValue(),'ssh://[2001:db8::1]:2222')
 await input.fill('ssh://[fe80::1%25eth0]:22');await go.click();assert.equal(await input.getAttribute('aria-invalid'),'true');assert.equal((await snap()).dialogs.length,8)
 await input.fill('[::1]:2222');await go.click();await dialog.waitFor();assert.match(await dialog.innerText(),/ssh:\/\/\[::1\]:2222/)
 assert.equal((await snap()).launched.length,2);await dialog.getByRole('button',{name:'Cancel'}).click();await dialog.waitFor({state:'detached'});assert.equal((await snap()).launched.length,2)
 await input.fill('[::1]:2222');await go.click();await dialog.waitFor()
 await dialog.getByRole('button',{name:'Connect',exact:true}).click();await page.waitForFunction(()=>window.snapshot().launched.length===3)
 assert.deepEqual((await snap()).launched[2],{type:'ssh',name:'ssh://[::1]:2222',options:{host:'::1',port:2222}})
 const ipv6Final=await snap();assert.deepEqual(ipv6Final.config,{commandBlacklist:[],ssh:{verifyHostKeys:true}});assert.deepEqual(ipv6Final.terminalKeys,['1b']);assert.equal(ipv6Final.terminalInput,'');assert.deepEqual(errors,[])
 console.log('WORKSPACE_ADDRESS_IPV6_PASS: canonical prefill, scoped invalid rejection, default Cancel, explicit exact IPv6 launch, no unintended TX')
 console.log('WORKSPACE_ADDRESS_PREFILL_PASS: exact endpoint selected, real typing replaces, serial/local/invalid blank, no extra dialogs/launch/terminal TX')
 console.log('WORKSPACE_ADDRESS_BROWSER_PASS: real Pug/Angular trusted buttons+keyboard, 800px/restore, exact 2 explicitly confirmed launch adapters, Cancel/return-to-editor protected against actual queued xterm focus and late window IPC, stale/tab/host-key/failure guarded, only deliberate terminal Escape TX')
}finally{await browser?.close();server.close();rmSync(temp,{recursive:true,force:true})}
