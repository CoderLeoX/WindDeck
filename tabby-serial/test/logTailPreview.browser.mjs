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
let previews=0,pages=0,jumps=0,scans=0
const state=()=>({path:controller.currentLogPath})
const src=read('tabby-terminal/src/components/logTailPreview.component.ts')
const html=pug.render(read('tabby-terminal/src/components/logTailPreview.component.pug'),{doctype:'html'})
const code=ts.transpileModule(src.replace("templateUrl: './logTailPreview.component.pug',", 'template: '+JSON.stringify(html)+', standalone:true, imports:[CommonModule],'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const ast=ts.createSourceFile('xtermFrontend.ts',read('tabby-terminal/src/frontends/xtermFrontend.ts'),ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const focusMethod=cls.members.find(x=>x.name?.getText(ast)==='focus').getText(ast)
    .replace(process.env.EXPECT_OLD_PREVIEW_FOCUS ? ', .log-tail-preview' : 'NO_OLD_FOCUS_OVERRIDE', '')
const focus=ts.transpileModule('class ActualFocus {'+focusMethod+'}',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const entry=`
import 'zone.js';import '@angular/compiler';import * as ng from '@angular/core';import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser';import {Terminal} from '@xterm/xterm';
const request=async(action)=>{const r=await fetch('/api/'+action);if(!r.ok)throw Error(await r.text());return r.json()};
class ProxyPreview {
 constructor(recording){this.recording=recording;this.opening=false;this.error=null}
 get available(){return this.recording.path?.endsWith('.log')===true}
 get result(){return this.snapshot?.path===this.recording.path?this.snapshot:undefined}
 close(){this.snapshot=null;this.closed=true}
 async read(action,paging=false){this.opening=true;const old=this.result;try{const d=await request(action);if(!this.closed){this.recording.path=d.path;if(paging&&old&&d.result?.anchor?.path===old.anchor.path&&d.result.anchor.size===old.anchor.size)d.result.anchor=old.anchor;this.snapshot=d.result;this.error=d.error;return d.scanProgress}}finally{this.opening=false;window.app?.tick()}}
 async refresh(){if(this.opening)return;this.snapshot=undefined;await this.read('preview')}
 async page(direction){const s=this.result;if(!s||this.opening)return;const n=direction==='older'?s.page+1:direction==='newer'?s.page-1:0;if(n<0||n>s.lastPage||n===s.page)return;await this.read('page/'+direction,true)}
 canJump(value,anchor){const s=this.result,n=Number(value)-1;return !!s&&s.anchor===anchor&&!this.opening&&/^[1-9][0-9]{0,15}$/.test(value)&&Number.isSafeInteger(n)&&n>=0&&n<=s.lastPage&&n!==s.page}
 async jump(value,anchor){if(this.canJump(value,anchor))await this.read('jump/'+value,true)}
 canScan(direction,query,anchor){const s=this.result;return !!s&&s.anchor===anchor&&!this.opening&&findHelper.validLogTailQuery(query)&&(direction==='older'?s.page<s.lastPage:direction==='newer'&&s.page>0)}
 async scan(direction,query,matchCase,anchor){if(this.canScan(direction,query,anchor))return this.read('scan/'+direction+'/'+Number(matchCase)+'/'+encodeURIComponent(query),true)}

}
const findHelper={};new Function('exports',${JSON.stringify(ts.transpileModule(read('tabby-terminal/src/recording/logTailFind.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016}}).outputText)})(findHelper);
const exp={};new Function('require','exports','CommonModule',${JSON.stringify(code)})(k=>k==='@angular/core'?ng:k.endsWith('logTailFind')?findHelper:{LogTailPreview:ProxyPreview},exp,CommonModule);
const {LogTailPreviewComponent}=exp;
${focus}
const witness=window.witness={global:[],txA:[],txB:[],trusted:[]};
document.addEventListener('keydown',e=>witness.global.push(e.key));
document.addEventListener('keyup',e=>witness.global.push(e.key));
document.addEventListener('keydown',e=>witness.trusted.push(e.isTrusted),true);
class Fixture {
 constructor(){this.showPreview=true;this.recording={path:null};window.fixture=this;request('state').then(s=>Object.assign(this.recording,s))}
 async rotate(){Object.assign(this.recording,await request('rotate'));window.app?.tick()}
}
ng.Component({selector:'wd-fixture',standalone:true,imports:[CommonModule,LogTailPreviewComponent],template:'<div class="workspace-address-form"><input aria-label="Existing address editor"></div><div style="display:flex"><section style="min-width:0;width:50%"><div id="ta"></div><textarea aria-label="Existing local text editor"></textarea><log-tail-preview *ngIf="showPreview" [recording]="recording"></log-tail-preview></section><section style="min-width:0;width:50%"><div id="tb"></div></section></div>'})(Fixture)
bootstrapApplication(Fixture).then(app=>{
 const a=new Terminal({cols:32,rows:4}),b=new Terminal({cols:32,rows:4});
 for(const [t,id,key] of [[a,'ta','txA'],[b,'tb','txB']]){t.open(document.getElementById(id));t.onData(s=>witness[key].push(s))}
 const fa=new ActualFocus(),fb=new ActualFocus();fa.xterm=a;fa.element=document.getElementById('ta');fb.xterm=b;fb.element=document.getElementById('tb');
 window.delayedFocus=()=>{fa.focus();fb.focus()};window.localDelayedFocus=()=>fa.focus();window.app=app;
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
  if(path==='/api/bulk'){controller.append(Buffer.from('EARLY中文🙂\r\n'+'A'.repeat(65536)+'\r\n中文🙂 NEEDLE\r\n'),false,after);await controller.flush()}
  if(path==='/api/preview'){previews++;await helper.refresh()}
  if(path==='/api/append'){controller.append(Buffer.from('AFTER-ANCHOR\n'),false,after);await controller.flush()}
  if(path.startsWith('/api/page/')){pages++;await helper.page(path.split('/').at(-1))}
  let scanProgress
  if(path.startsWith('/api/scan/')){scans++;const [direction,caseFlag,encoded]=path.slice('/api/scan/'.length).split('/');scanProgress=await helper.scan(direction,decodeURIComponent(encoded),caseFlag==='1',helper.result?.anchor)}
  if(path.startsWith('/api/jump/')){jumps++;await helper.jump(path.split('/').at(-1),helper.result?.anchor)}
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({...state(),result:helper.result,error:helper.error,scanProgress}))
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
    await area.click();await page.evaluate(()=>window.delayedFocus());await page.waitForTimeout(50)
    assert.equal(await area.evaluate(e=>document.activeElement===e),true)
    const priorGlobal=await page.evaluate(()=>window.witness.global.length)
    await page.context().grantPermissions(['clipboard-read','clipboard-write'])
    await page.keyboard.press('Control+a');await page.keyboard.press('Control+c')
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),process.platform==='win32'?expected.replace(/\n/g,'\r\n'):expected)
    for(const key of ['Home','End','Backspace','ArrowLeft','Escape'])await page.keyboard.press(key)
    assert.deepEqual(await page.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
    assert.equal(await page.evaluate(()=>window.witness.global.length),priorGlobal)
    assert.equal(await area.inputValue(),expected)
    assert.ok(await area.evaluate(e=>e.getBoundingClientRect().right<=window.innerWidth))
    if(width===800){
        const find=page.getByRole('button',{name:'Find in snapshot'})
        await find.click()
        const query=page.getByRole('textbox',{name:'Find literal in log snapshot'})
        await query.fill('SCRIPT')
        const next=page.getByRole('button',{name:'Next match'}),prev=page.getByRole('button',{name:'Previous match'})
        await next.click()
        const selected=()=>area.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd))
        assert.equal(await selected(),'script')
        await prev.click();assert.equal(await selected(),'script')
        await page.keyboard.press('Control+c')
        assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'script')
        const checkbox=page.getByLabel('Match case')
        await checkbox.focus();await page.keyboard.down('Space');await page.keyboard.down('Space');await page.keyboard.up('Space')
        assert.equal(await checkbox.isChecked(),true);assert.equal(await next.isDisabled(),true)
        await checkbox.focus();await page.keyboard.down('Space');await page.keyboard.press('Escape');await page.keyboard.up('Space')
        assert.equal(await checkbox.isChecked(),true)
        await query.fill('中文');assert.equal(await next.isDisabled(),true)
        await query.fill('初始🙂');assert.equal(await next.isDisabled(),true)
        await query.fill('初始');await query.press('Enter');assert.equal(await selected(),'初始')
        await query.fill('🙂');await next.click();assert.equal(await selected(),'🙂')
        await query.fill('.*');assert.equal(await next.isDisabled(),true)
        await query.fill('a'.repeat(160));assert.ok((await query.inputValue()).length<=128)
        // Real input key born in query remains owned while hiding the panel
        // and moving focus into the other real terminal.
        await query.fill('');await query.focus();await page.keyboard.down('a')
        await page.getByRole('button',{name:'Hide text preview'}).click()
        await page.locator('#tb .xterm-screen').click();await page.keyboard.down('a');await page.keyboard.up('a')
        assert.deepEqual(await page.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
        await page.getByRole('button',{name:'Preview latest text log'}).click()
        await area.waitFor();await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only text log preview"]')?.value.length>0)
        assert.equal(await query.count(),0);assert.equal(previews,n+2)
        await page.getByRole('button',{name:'Find in snapshot'}).click()
        await query.fill('script')
        await area.click()
    }
    // Explicit refresh is the only read after rotation.
    await page.evaluate(()=>window.fixture.rotate())
    await page.waitForTimeout(50)
    assert.equal(await area.count(),1)
    assert.equal(await area.inputValue(),width===800?'':expected)
    if(width===800)assert.equal(await page.getByRole('textbox',{name:'Find literal in log snapshot'}).count(),0)
    await page.evaluate(()=>window.delayedFocus());await page.waitForTimeout(50)
    assert.equal(await area.evaluate(e=>document.activeElement===e),true)
    const refresh=page.getByRole('button',{name:'Refresh preview'})
    await refresh.click()
    await area.waitFor()
    const updated=width===800?'新片段🙂\n':'新片段🙂\n新片段🙂\n'
    await page.waitForFunction(value=>document.querySelector('textarea[aria-label="Read-only text log preview"]')?.value===value,updated)
    assert.equal(await area.inputValue(),updated)
    assert.equal(previews,n+(width===800?3:2))
    await page.evaluate(()=>window.delayedFocus());await page.waitForTimeout(50)
    assert.equal(await refresh.evaluate(e=>document.activeElement===e),true)
    await page.getByRole('button',{name:'Hide text preview'}).click()
    assert.equal(await area.count(),0)
    const address=page.getByLabel('Existing address editor');await address.click();await page.evaluate(()=>window.delayedFocus());await page.waitForTimeout(50)
    assert.equal(await address.evaluate(e=>document.activeElement===e),true)
    const local=page.getByLabel('Existing local text editor');await local.click();await page.evaluate(()=>window.localDelayedFocus());await page.waitForTimeout(50)
    assert.equal(await local.evaluate(e=>document.activeElement===e),true)
    await page.locator('#tb .xterm-screen').click();await page.keyboard.type('X')
    assert.deepEqual(await page.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],['X']])
    assert.ok(await page.evaluate(()=>window.witness.trusted.length>8&&window.witness.trusted.every(Boolean)))
    assert.deepEqual(errors,[])
    await page.close()
 }
 const large=await browser.newPage({viewport:{width:1024,height:700}})
 const errors=[];large.on('pageerror',e=>errors.push(e.message))
 await large.goto('http://127.0.0.1:'+server.address().port)
 await large.evaluate(()=>fetch('/api/bulk').then(r=>r.json()))
 await large.getByRole('button',{name:'Preview latest text log'}).click()
 const area=large.getByRole('textbox',{name:'Read-only text log preview'})
 await large.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only text log preview"]')?.value.includes('NEEDLE'))
 const largeSnapshotBytes=Buffer.byteLength(await area.inputValue());assert.ok(largeSnapshotBytes<=65536)
 await large.getByRole('button',{name:'Find in snapshot'}).click()
 const query=large.getByRole('textbox',{name:'Find literal in log snapshot'})
 const samples=[]
 for(let i=0;i<20;i++){const t=performance.now();await query.fill(i%2?'A':'NEEDLE');samples.push(performance.now()-t)}
 assert.match(await large.locator('.log-find-controls [role=status]').innerText(),/4096\+ matches/)
 await query.fill('中文🙂');await large.getByRole('button',{name:'Next match'}).click()
 assert.equal(await area.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'中文🙂')
 // Actual page controls, literal retained only within original anchor.
 await large.context().grantPermissions(['clipboard-read','clipboard-write'])
 const range=large.locator('[aria-label="Text log page range"]'),older=large.getByRole('button',{name:'Older page'}),newer=large.getByRole('button',{name:'Newer page'}),tail=large.getByRole('button',{name:'Tail page'})
 const originalTail=await area.inputValue(),originalRange=await range.innerText()
 assert.match(originalRange,/Page 1 \/ 2/);assert.equal(await newer.getAttribute('aria-disabled'),'true');assert.equal(await tail.getAttribute('aria-disabled'),'true')
 await query.fill('EARLY中文🙂');assert.equal(await large.getByRole('button',{name:'Next match'}).isDisabled(),true)
 // Held page activation is release-only; moving focus to xterm prevents
 // pending navigation or leaked Enter when it repeats after movement.
 await older.focus();await large.keyboard.down('Enter');await large.evaluate(()=>window.delayedFocus());assert.equal(await older.evaluate(e=>document.activeElement===e),true)
 await large.locator('#tb .xterm-screen').click();await large.keyboard.down('Enter');await large.keyboard.up('Enter');assert.equal(pages,0)
 assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 await older.focus();await large.keyboard.press('Enter')
 await large.waitForFunction(()=>document.querySelector('[aria-label="Text log page range"]')?.textContent.includes('Page 2 / 2'))
 assert.equal(pages,1);assert.equal(await query.inputValue(),'EARLY中文🙂');assert.match(await large.locator('.log-find-controls [role=status]').innerText(),/^1 matches/)
 await large.getByRole('button',{name:'Next match'}).click();assert.equal(await area.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'EARLY中文🙂')
 await large.keyboard.press('Control+c');assert.equal(await large.evaluate(()=>navigator.clipboard.readText()),'EARLY中文🙂')
 const olderText=await area.inputValue();assert.ok(olderText.includes('EARLY中文🙂'));assert.ok(Buffer.byteLength(olderText)<=65536)
 await large.evaluate(()=>fetch('/api/append').then(r=>r.json()))
 await newer.click();await large.waitForFunction(value=>document.querySelector('[aria-label="Text log page range"]')?.textContent.trim()===value,originalRange)
 assert.equal(pages,2);assert.equal(await area.inputValue(),originalTail);assert.equal(await query.inputValue(),'EARLY中文🙂')
 await older.click();await large.waitForFunction(()=>document.querySelector('[aria-label="Text log page range"]')?.textContent.includes('Page 2 / 2'))
 assert.equal(pages,3);assert.equal(await area.inputValue(),olderText);assert.equal(await query.inputValue(),'EARLY中文🙂')
 // The disabled older boundary performs no hidden IO even from keyboard.
 await older.focus();await large.keyboard.press('Enter');assert.equal(pages,3)
 await tail.click();await large.waitForFunction(value=>document.querySelector('[aria-label="Text log page range"]')?.textContent.trim()===value,originalRange)
 assert.equal(pages,4);assert.equal(await area.inputValue(),originalTail);assert.equal(await query.inputValue(),'EARLY中文🙂')
 // Jump uses a distinct actual page-read counter, never increases the four
 // existing adjacent-page requests or refreshes the writer.
 const jumpInput=large.getByLabel('Go to log page number'),jumpButton=large.getByRole('button',{name:'Go to page',exact:true})
 assert.equal(await jumpInput.inputValue(),'1')
 for(const invalid of ['', '0', '3', '1', '2.5', '02', ' 2', '２']){
    await jumpInput.fill(invalid);assert.equal(await jumpButton.getAttribute('aria-disabled'),'true')
    await jumpButton.focus();await large.keyboard.press('Enter');assert.equal(jumps,0)
 }
 await jumpInput.fill('2');assert.equal(await jumpButton.getAttribute('aria-disabled'),'false')
 await jumpInput.focus();await large.keyboard.press('Enter');assert.equal(jumps,0)
 // A locally held key must not leak after crossing into the other xterm.
 await large.keyboard.down('2');await large.locator('#tb .xterm-screen').click()
 await large.keyboard.down('2');await large.keyboard.up('2');assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 await jumpInput.fill('2');await jumpButton.focus();await large.keyboard.down('Enter');await large.locator('#tb .xterm-screen').click()
 await large.keyboard.down('Enter');await large.keyboard.up('Enter');assert.equal(jumps,0);assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 await jumpButton.click();await large.waitForFunction(()=>document.querySelector('[aria-label="Text log page range"]')?.textContent.includes('Page 2 / 2'))
 assert.equal(jumps,1);assert.equal(await area.inputValue(),olderText);assert.equal(await query.inputValue(),'EARLY中文🙂')
 await jumpInput.fill('1');await jumpButton.click();await large.waitForFunction(value=>document.querySelector('[aria-label="Text log page range"]')?.textContent.trim()===value,originalRange)
 assert.equal(jumps,2);assert.equal(await area.inputValue(),originalTail);assert.equal(await query.inputValue(),'EARLY中文🙂');assert.equal(pages,4)
 // Explicit adjacent-page search in the real helper is bounded and
 // retains this exact anchor. Buttons use existing physical key custody.
 const scanOlder=large.getByRole('button',{name:'Scan earlier'}),scanNewer=large.getByRole('button',{name:'Scan later'}),scanStatus=large.locator('[aria-label="Log page scan status"]')
 assert.equal(await scanNewer.isDisabled(),true)
 await scanOlder.focus();await large.keyboard.down('Enter');await large.locator('#tb .xterm-screen').click()
 await large.keyboard.down('Enter');await large.keyboard.up('Enter');assert.equal(scans,0)
 assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 await scanOlder.click();await large.waitForFunction(()=>document.querySelector('[aria-label="Text log page range"]')?.textContent.includes('Page 2 / 2'))
 await large.waitForFunction(()=>document.querySelector('[aria-label="Log page scan status"]')?.textContent.includes('Match found after 1 page'))
 assert.equal(scans,1);assert.equal(await area.inputValue(),olderText);assert.equal(await query.inputValue(),'EARLY中文🙂')
 await large.getByRole('button',{name:'Next match'}).click()
 assert.equal(await area.evaluate(e=>e.value.slice(e.selectionStart,e.selectionEnd)),'EARLY中文🙂')
 await query.fill('ABSENT original slice');await scanNewer.click()
 await large.waitForFunction(()=>document.querySelector('[aria-label="Log page scan status"]')?.textContent.includes('reached this slice edge'))
 assert.equal(scans,2);assert.equal(await range.innerText(),originalRange);assert.equal(await area.inputValue(),originalTail)
 assert.equal(await large.getByRole('button',{name:'Next match'}).isDisabled(),true)
 assert.equal(await scanNewer.isDisabled(),true);assert.equal(await query.inputValue(),'ABSENT original slice')
 assert.equal(pages,4);assert.equal(jumps,2)
 assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 const boundedPageScanEvidence={exactAnchor:true,retainedQuery:true,foundExactUTF8:true,noMatchEdge:true,heldScanNoTX:true,reads:scans}
 // Explicit refresh includes appended bytes and clears the old query/anchor.
 await large.getByRole('button',{name:'Refresh preview'}).click()
 await large.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only text log preview"]')?.value.includes('AFTER-ANCHOR'))
 assert.equal(await query.count(),0);assert.notEqual(await range.innerText(),originalRange)
 await large.getByRole('button',{name:'Find in snapshot'}).click()
 assert.equal(await query.inputValue(),'');assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 await query.fill('');await query.focus();await large.keyboard.down('b');await large.keyboard.down('c')
 await large.evaluate(()=>{window.fixture.showPreview=false;window.app.tick()})
 await large.locator('#tb .xterm-screen').click()
 await large.keyboard.down('b');await large.keyboard.up('b');await large.keyboard.down('c');await large.keyboard.up('c')
 assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],[]])
 await large.keyboard.press('b');await large.keyboard.press('c')
 assert.deepEqual(await large.evaluate(()=>[window.witness.txA,window.witness.txB]),[[],['b','c']])
 assert.deepEqual(errors,[])
 samples.sort((a,b)=>a-b)
 console.log(JSON.stringify({pass:true,widths:[800,1280],explicitReads:previews,explicitPageReads:pages,explicitJumpReads:jumps,boundedPageScanEvidence,anchoredDirectJump:true,heldJumpNoTX:true,anchoredPageFind:true,pageClipboard:true,heldPageActivationNoTX:true,terminalUnintendedTX:0,find:true,capped:4096,largeSnapshotBytes,queryEditP95ms:samples[18]}))
 await large.close()
}finally{
 await browser?.close();await new Promise(r=>server.close(r));helper.close();await controller.stop();rmSync(dir,{recursive:true,force:true})
}
