// Combined RC21 QA overlay only. Requires integrated preview + pinned marks +
// QuickBar group and address focus guards. Run via tsx with CHROMIUM_EXECUTABLE.
// Actual Angular component/template, actual xterm keyboard input and the
// production frontend focus method. Browser-to-Node adapter uses the real
// recorder and preview helper; no native physical serial or remote traffic.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import pug from 'pug'
import ts from 'typescript'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { DailySessionLog } from '../../tabby-terminal/src/recording/dailySessionLog.ts'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording.ts'
import { LogTailPreview } from '../../tabby-terminal/src/recording/logTailPreview.ts'
const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const dir=mkdtempSync(join(tmpdir(),'winddeck-preview-ui-'))
const before=new Date(2026,11,30,23,59,59),after=new Date(2026,11,31,0,0,1)
const controller=new SerialRecordingController(undefined,(o,n)=>new DailySessionLog(o,n,{now:()=>before}))
const helper=new LogTailPreview(controller)
assert.ok(controller.start({directory:dir,timestampText:true,timestampFormat:'%v'},'fixture','COM-FAKE'))
controller.append(Buffer.from('初始 <script>literal</script>🙂\n'),false,before);await controller.flush()
let previews=0
const state=()=>({path:controller.currentLogPath})
const src=read('tabby-terminal/src/components/logTailPreview.component.ts')
const html=pug.render(read('tabby-terminal/src/components/logTailPreview.component.pug'),{doctype:'html'})
const code=ts.transpileModule(src.replace("templateUrl: './logTailPreview.component.pug',", 'template: '+JSON.stringify(html)+', standalone:true, imports:[CommonModule],'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const ast=ts.createSourceFile('xtermFrontend.ts',read('tabby-terminal/src/frontends/xtermFrontend.ts'),ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const focusMethod=cls.members.find(x=>x.name?.getText(ast)==='focus').getText(ast)
    .replace(process.env.EXPECT_OLD_PREVIEW_FOCUS ? ', .log-tail-preview' : 'NO_OLD_FOCUS_OVERRIDE', '')
const focus=ts.transpileModule('class ActualFocus {'+focusMethod+'}',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const appSource=read('tabby-core/src/services/app.service.ts')
const nativeFocusBody=appSource.split('hostWindow.windowFocused$.subscribe(() => {')[1].split('\n        })')[0]
assert.ok(nativeFocusBody.includes('this._activeTab?.emitFocused()'))
const nativeFocus=ts.transpileModule('class NativeFocus { notify() {'+nativeFocusBody+'} }',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const groupLines=read('tabby-core/src/components/appRoot.component.pug').split('    .quickbar-groups\n')[1].split('        .quickbar-group(*ngFor')[0]
const groupHtml=pug.render(groupLines.split('\n').map(x=>x.replace(/^        /,'')).join('\n'),{doctype:'html'})
const entry=`
import 'zone.js';import '@angular/compiler';import * as ng from '@angular/core';import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser';import {Terminal} from '@xterm/xterm';import {PinnedMarks} from ${JSON.stringify(resolve(root,'tabby-terminal/src/frontends/pinnedMarks.ts'))};
const request=async(action)=>{const r=await fetch('/api/'+action);if(!r.ok)throw Error(await r.text());return r.json()};
class ProxyPreview {
 constructor(recording){this.recording=recording;this.opening=false;this.error=null}
 get available(){return this.recording.path?.endsWith('.log')===true}
 get result(){return this.snapshot?.path===this.recording.path?this.snapshot:undefined}
 close(){this.snapshot=null;this.closed=true}
 async refresh(){this.opening=true;try{const d=await request('preview');if(!this.closed){this.recording.path=d.path;this.snapshot=d.result;this.error=d.error}}finally{this.opening=false;window.app?.tick()}}
}
const exp={};new Function('require','exports','CommonModule',${JSON.stringify(code)})(k=>k==='@angular/core'?ng:{LogTailPreview:ProxyPreview},exp,CommonModule);
const {LogTailPreviewComponent}=exp;
${focus}
${nativeFocus}
class Translate {transform(x){return x}};ng.Pipe({name:'translate',standalone:true})(Translate)
const witness=window.witness={global:[],txA:[],txB:[],trusted:[]};
document.addEventListener('keydown',e=>witness.global.push(e.key));
document.addEventListener('keyup',e=>witness.global.push(e.key));
document.addEventListener('keydown',e=>witness.trusted.push(e.isTrusted),true);
class Fixture {
 constructor(){this.quickBarProvider={groups:[{title:'Group A'},{title:'Group B'}],selectedGroup:'',selectGroup(v){this.selectedGroup=v;window.groupSelected=v}};this.recording={path:null};window.fixture=this;request('state').then(s=>Object.assign(this.recording,s))}
 async rotate(){Object.assign(this.recording,await request('rotate'));window.app?.tick()}
}
ng.Component({selector:'wd-fixture',standalone:true,imports:[CommonModule,LogTailPreviewComponent,Translate],template:${JSON.stringify(groupHtml)}+'<div class="workspace-address-form"><input aria-label="Existing address editor"></div><div style="display:flex"><section style="min-width:0;width:50%"><div id="ta"></div><textarea aria-label="Existing local text editor"></textarea><log-tail-preview [recording]="recording"></log-tail-preview></section><section style="min-width:0;width:50%"><div id="tb"></div></section></div>'})(Fixture)
bootstrapApplication(Fixture).then(app=>{
 const a=new Terminal({cols:32,rows:4,allowProposedApi:true}),b=new Terminal({cols:32,rows:4,allowProposedApi:true});
 for(const [t,id,key] of [[a,'ta','txA'],[b,'tb','txB']]){t.open(document.getElementById(id));t.onData(s=>witness[key].push(s))}
 const fa=new ActualFocus(),fb=new ActualFocus();fa.xterm=a;fa.element=document.getElementById('ta');fb.xterm=b;fb.element=document.getElementById('tb');
 const marksA=new PinnedMarks(a,{terms:['WARN','中文'],caseSensitive:true,wholeWord:false}),marksB=new PinnedMarks(b,{terms:['ERROR'],caseSensitive:true,wholeWord:false});
 a.write('WARN 中文 initial\\r\\n');b.write('ERROR initial\\r\\n');
 window.markCounts=()=>[marksA.marks.length,marksB.marks.length];window.markRX=()=>{a.write('WARN live\\r\\n');b.write('ERROR live\\r\\n')};
 const native=new NativeFocus();window.nativeEvents=0;native._activeTab={emitFocused(){window.nativeEvents++;fa.focus();fb.focus()}}
 window.delayedFocus=()=>{fa.focus();fb.focus()};window.nativeFocus=()=>native.notify();window.localDelayedFocus=()=>fa.focus();window.app=app;
})
`
const inFile=join(dir,'entry.mjs'),out=join(dir,'bundle.js');writeFileSync(inFile,entry)
await build({entryPoints:[inFile],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
const server=createServer(async(req,res)=>{
 try{
  const path=req.url
  if(path==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(readFileSync(out));return}
  if(path==='/xterm.css'){res.setHeader('Content-Type','text/css');res.end(readFileSync(resolve(root,'node_modules/@xterm/xterm/css/xterm.css')));return}
  if(!path.startsWith('/api/')){res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/xterm.css"><wd-fixture></wd-fixture><script src="/bundle.js"></script>');return}
  if(path==='/api/rotate'){controller.append(Buffer.from('新片段🙂\n'),false,after);await controller.flush()}
  if(path==='/api/preview'){previews++;await helper.refresh()}
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({...state(),result:helper.result,error:helper.error}))
 }catch(e){res.statusCode=500;res.end(String(e))}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']})
 for(const width of [800,1280]){
    const page=await browser.newPage({viewport:{width,height:700}})
    const errors=[];page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:'+server.address().port)
    const button=page.getByRole('button',{name:'Preview latest text log'})
    await button.waitFor()
    await page.waitForFunction(()=>window.markCounts?.()[0]>=2&&window.markCounts?.()[1]>=1)
    const n=previews
    await page.waitForTimeout(100);assert.equal(previews,n)
    await button.click()
    const area=page.getByRole('textbox',{name:'Read-only text log preview'})
    await area.waitFor()
    assert.equal(await area.getAttribute('readonly'),'')
    const expected=width===800?'初始 <script>literal</script>🙂\n':'新片段🙂\n'
    await page.waitForFunction(value=>document.querySelector('textarea[aria-label="Read-only text log preview"]')?.value===value,expected)
    assert.equal(await area.inputValue(),expected)
    assert.equal(previews,n+1)
    await area.click();await page.evaluate(()=>{window.delayedFocus();window.nativeFocus();window.markRX()});await page.waitForFunction(()=>window.markCounts()[0]>=3&&window.markCounts()[1]>=2);await page.waitForTimeout(50)
    assert.equal(await area.evaluate(e=>document.activeElement===e),true)
    const priorGlobal=await page.evaluate(()=>window.witness.global.length)
    await page.context().grantPermissions(['clipboard-read','clipboard-write'])
    await page.keyboard.press('Control+a');await page.keyboard.press('Control+c')
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),expected)
    for(const key of ['Home','End','Backspace','ArrowLeft','Escape'])await page.keyboard.press(key)
    assert.deepEqual(await page.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
    assert.equal(await page.evaluate(()=>window.witness.global.length),priorGlobal)
    assert.equal(await area.inputValue(),expected)
    assert.ok(await area.evaluate(e=>e.getBoundingClientRect().right<=window.innerWidth))
    // Explicit refresh is the only read after rotation.
    await page.evaluate(()=>window.fixture.rotate())
    await page.waitForTimeout(50)
    assert.equal(await area.count(),1)
    assert.equal(await area.inputValue(),width===800?'':expected)
    await page.evaluate(()=>window.delayedFocus());await page.waitForTimeout(50)
    assert.equal(await area.evaluate(e=>document.activeElement===e),true)
    const refresh=page.getByRole('button',{name:'Refresh preview'})
    await refresh.click()
    await area.waitFor()
    const updated=width===800?'新片段🙂\n':'新片段🙂\n新片段🙂\n'
    await page.waitForFunction(value=>document.querySelector('textarea[aria-label="Read-only text log preview"]')?.value===value,updated)
    assert.equal(await area.inputValue(),updated)
    assert.equal(previews,n+2)
    await page.evaluate(()=>window.delayedFocus());await page.waitForTimeout(50)
    assert.equal(await refresh.evaluate(e=>document.activeElement===e),true)
    await page.getByRole('button',{name:'Hide text preview'}).click()
    assert.equal(await area.count(),0)
    const group=page.getByLabel('Show command group');await group.click();await group.selectOption('Group B');
    const eventsBefore=await page.evaluate(()=>window.nativeEvents);
    await page.evaluate(()=>{window.delayedFocus();window.nativeFocus();window.markRX()});await page.waitForTimeout(350)
    assert.equal(await group.evaluate(e=>document.activeElement===e),true)
    assert.equal(await group.inputValue(),'Group B')
    assert.equal(await page.evaluate(()=>window.groupSelected),'Group B')
    assert.equal(await page.evaluate(()=>window.nativeEvents),eventsBefore)
    const address=page.getByLabel('Existing address editor');await address.click();await page.evaluate(()=>{window.delayedFocus();window.nativeFocus()});await page.waitForTimeout(50)
    assert.equal(await address.evaluate(e=>document.activeElement===e),true)
    const local=page.getByLabel('Existing local text editor');await local.click();await page.evaluate(()=>window.localDelayedFocus());await page.waitForTimeout(50)
    assert.equal(await local.evaluate(e=>document.activeElement===e),true)
    await page.locator('#tb .xterm-screen').click();await page.keyboard.type('X')
    assert.deepEqual(await page.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],['X']])
    assert.ok(await page.evaluate(()=>window.witness.trusted.length>8&&window.witness.trusted.every(Boolean)))
    assert.deepEqual(errors,[])
    await page.close()
 }
 console.log(JSON.stringify({pass:true,widths:[800,1280],explicitReads:previews,terminalUnintendedTX:0,combinedMarks:true,nativeCallback:true,quickBarGroupSelector:true}))
}finally{
 await browser?.close();await new Promise(r=>server.close(r));helper.close();await controller.stop();rmSync(dir,{recursive:true,force:true})
}
