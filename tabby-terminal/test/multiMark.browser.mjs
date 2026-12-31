// Real Chromium, actual xterm SearchAddon and production search-panel controller.
// The Pug template is compiled and its event bindings are connected via a small
// adapter; the complete packaged Angular UI is evaluated separately.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {chromium} from 'playwright-core'
const require=createRequire(import.meta.url)
const source=p=>readFileSync(new URL('../src/'+p,import.meta.url),'utf8')
const markup=require('pug').render(source('components/searchPanel.component.pug'))
const {parseTemplate}=await import('@angular/compiler')
assert.equal(parseTemplate(markup,'searchPanel').errors,null)
const controller=ts.transpileModule(source('components/searchPanel.component.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const helperJS=ts.transpileModule(readFileSync(new URL('../src/frontends/literalMarkPattern.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016}}).outputText
const script=`const markPattern={};{const exports=markPattern;${helperJS}}const exports={}; {const require=name=>name==='../frontends/literalMarkPattern'?markPattern:name==='rxjs'?rxjs:name==='@angular/core'?{Component:()=>x=>x,Input:()=>()=>{},Output:()=>()=>{},HostListener:()=>()=>{},ViewChild:()=>()=>{},EventEmitter:class{}}:{};${controller}}
const tx=[], term=new Terminal({cols:100,rows:20,scrollback:10000,allowProposedApi:true}), search=new SearchAddon.SearchAddon(), results=new rxjs.Subject();term.open(document.querySelector('#term'));term.loadAddon(search);term.onData(s=>tx.push(s));let state={resultCount:0};search.onDidChangeResults(s=>{state=s;results.next(s)});
const options=o=>({...o,decorations:{matchOverviewRuler:'#888888',activeMatchColorOverviewRuler:'#ffff00',matchBackground:'#888888',activeMatchBackground:'#ffff00'}});
const frontend={searchResults$:results,findNext:(q,o)=>search.findNext(q,options(o))?state:{resultCount:0},findPrevious:(q,o)=>search.findPrevious(q,options(o))?state:{resultCount:0},cancelSearch:()=>search.clearDecorations()};
const panel=new exports.SearchPanelComponent({notice:()=>{}},{instant:x=>x},{store:{terminal:{searchOptions:{}}},save:()=>{}},{run:f=>f(),runOutsideAngular:f=>f()});panel.frontend=frontend;panel.ngOnChanges({frontend:{firstChange:true}});
const input=document.querySelector('.search-input'),mark=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Mark');input.oninput=()=>{panel.query=input.value;panel.onQueryChange()};mark.onclick=()=>{panel.toggleMultiMark();input.focus()};input.onkeyup=e=>{if(e.key==='ArrowUp')panel.findPrevious();if(e.key==='ArrowDown')panel.findNext()};input.onkeydown=e=>panel.onKeyDown(e);input.onblur=()=>panel.onBlur();window.test={term,panel,tx,write:s=>new Promise(r=>term.write(s,r)),selection:()=>term.getSelection()};`;
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try {
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.setContent(markup+'<div id="term" style="height:350px;width:900px"></div>');
 for(const m of ['rxjs/dist/bundles/rxjs.umd.min.js','@xterm/xterm','@xterm/addon-search']) await page.addScriptTag({content:readFileSync(m.startsWith('rxjs')?new URL('../../node_modules/'+m,import.meta.url):require.resolve(m),'utf8')})
 await page.addScriptTag({content:script})
 await page.evaluate(()=>window.test.write('WARN first\r\nERROR second\r\n中文 third\r\nfoo|bar fourth\r\n'))
 await page.getByText('Mark',{exact:true}).click();assert.equal(await page.locator('.search-input').evaluate(e=>document.activeElement===e),true)
 await page.locator('.search-input').fill(String.raw`WARN|ERROR|中文|foo\|bar`)
 await page.waitForFunction(()=>window.test.panel.state.resultCount===4)
 const selected=new Set();for(let i=0;i<4;i++){await page.keyboard.press('ArrowDown');selected.add(await page.evaluate(()=>window.test.selection()))}
 assert.deepEqual([...selected].sort(),['ERROR','WARN','foo|bar','中文'].sort())
 await page.evaluate(()=>window.test.write('ERROR appended\r\n'))
 await page.waitForFunction(()=>window.test.panel.state.resultCount===5)
 await page.locator('.search-input').fill('[');await page.waitForTimeout(450);assert.equal(await page.evaluate(()=>window.test.panel.state.resultCount),0)
 await page.locator('.search-input').fill('WARN|ERROR');await page.waitForFunction(()=>window.test.panel.state.resultCount===3)
 await page.evaluate(()=>window.test.write('GATE nextz\r\nprefixGATE GATE\r\n中文GATE GATE中文\r\n(GATE)|GATE\r\n'));await page.evaluate(()=>{window.test.panel.options.wholeWord=true});await page.locator('.search-input').fill('GATE|GATE next');await page.waitForFunction(()=>window.test.panel.state.resultCount===4);for(let i=0;i<4;i++){await page.keyboard.press('ArrowDown');assert.equal(await page.evaluate(()=>window.test.selection()),'GATE')}
 await page.locator('.search-input').fill('');await page.waitForTimeout(300);await page.evaluate(()=>window.test.write('WARN after clear\r\n'));await page.waitForTimeout(300);assert.equal(await page.evaluate(()=>window.test.panel.state.resultCount),0)
 const scan=await page.evaluate(async()=>{
  const t=window.test;await t.write(Array.from({length:10000},(_,i)=>'ordinary log row '+i).join('\r\n')+'\r\nWD_MARK_PERF_A\r\nWD_MARK_PERF_B\r\n');t.panel.query='WD_MARK_PERF_A|WD_MARK_PERF_B';const start=performance.now();t.panel.findNext();return {ms:performance.now()-start,count:t.panel.state.resultCount}
 });assert.equal(scan.count,2);assert.ok(scan.ms<2000,JSON.stringify(scan));console.log('10,000-row literal multi-mark scan:',JSON.stringify(scan))
 assert.deepEqual(await page.evaluate(()=>window.test.tx),[])
 assert.deepEqual(errors,[])
 console.log('PASS real Chromium/Xterm: literal multi-mark, Unicode, navigation, live RX refresh, clear, focus and zero TX')
}finally{await browser.close()}
