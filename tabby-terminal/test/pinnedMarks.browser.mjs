// Real xterm buffer, markers and decorations with production PinnedMarks source.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {chromium} from 'playwright-core'
const require=createRequire(import.meta.url)
const text=readFileSync(new URL('../src/frontends/pinnedMarks.ts',import.meta.url),'utf8')
const code=ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016}}).outputText
const frontendText=readFileSync(new URL('../src/frontends/xtermFrontend.ts',import.meta.url),'utf8')
const ast=ts.createSourceFile('xtermFrontend.ts',frontendText,ts.ScriptTarget.Latest,true)
const xClass=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
const methods=xClass.members.filter(x=>ts.isMethodDeclaration(x)&&['hasPinnedMarks','getPinnedMarkSnapshot','setPinnedMarks'].includes(x.name.getText(ast))).map(x=>x.getText(ast)).join('\n')
assert.equal(methods.includes('new PinnedMarks'),true)
const frontendCode=ts.transpileModule('class PinFrontend { pinnedMarkResults={next(){}}; constructor(public xterm:any) {} '+methods+' }',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const helperJS=ts.transpileModule(readFileSync(new URL('../src/frontends/literalMarkPattern.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016}}).outputText
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.setContent('<input id="focus"><div id="a" style="width:300px;height:160px"></div><div id="b" style="width:300px;height:160px"></div>')
 for(const m of ['@xterm/xterm','@xterm/addon-search'])await page.addScriptTag({content:readFileSync(require.resolve(m),'utf8')})
 await page.addScriptTag({content:`const markPattern={};{const exports=markPattern;${helperJS}}const require=()=>markPattern;const exports={};${code};${frontendCode}; const make=id=>{const term=new Terminal({cols:10,rows:5,scrollback:40,allowProposedApi:true});term.open(document.querySelector(id));const tx=[];term.onData(x=>tx.push(x));return {term,tx,write:s=>new Promise(r=>term.write(s,r)),marks:()=>{const m=term._testManager;return (m?.marks??[]).map(x=>({row:x.marker.line,x:x.x,width:x.width,color:x.color,disposed:x.marker.isDisposed}))},start:terms=>{term._testManager?.dispose();term._testManager=new exports.PinnedMarks(term,{terms,caseSensitive:true,wholeWord:false})},stop:()=>term._testManager?.dispose()}};window.a=make('#a');window.b=make('#b');`})
 await page.evaluate(async()=>{await a.write('12345678中文\r\nWARN ERROR\r\ne\u0301X\r\n');a.term.select(0,0,3);document.querySelector('#focus').focus();a.start(['中文','WARN','ERROR','e\u0301']);await b.write('WARN unrelated\r\n');b.start(['ERROR'])})
 await page.waitForFunction(()=>a.marks().length===5)
 const start=await page.evaluate(()=>({marks:a.marks(),other:b.marks(),selection:a.term.getSelection(),focused:document.activeElement.id,viewport:a.term.buffer.active.viewportY}))
 assert.deepEqual(start.marks.map(({row,x,width})=>[row,x,width]),[[0,8,2],[1,0,2],[2,0,4],[2,5,5],[3,0,1]])
 assert.equal(start.marks[0].color,start.marks[1].color);assert.notEqual(start.marks[2].color,start.marks[3].color)
 assert.equal(start.selection,'123');assert.equal(start.focused,'focus');assert.deepEqual(start.other,[])
 // Real search addon may select text; closing it must not clear persistent marks.
 await page.evaluate(()=>{const s=new SearchAddon.SearchAddon();a.term.loadAddon(s);s.findNext('WARN',{decorations:{matchOverviewRuler:'#888888',activeMatchColorOverviewRuler:'#ffff00'}});s.clearDecorations()})
 assert.equal(await page.evaluate(()=>a.marks().length),5)
 // Refresh while RX is continually active, not only after the stream goes quiet.
 const live=await page.evaluate(async()=>{const counts=[];for(let i=0;i<12;i++){await a.write('WARN '+i+'\r\n');await new Promise(r=>setTimeout(r,55));counts.push(a.marks().length)}return counts})
 assert.ok(live.slice(0,-2).some(n=>n>5),JSON.stringify(live))
 await page.evaluate(async()=>{await a.write(Array.from({length:60},(_,i)=>'ordinary '+i).join('\r\n')+'\r\nERROR new\r\n')});await page.waitForFunction(()=>a.marks().length===1)
 assert.equal(await page.evaluate(()=>a.marks()[0].disposed),false)
 // Resize clears uncertain mapping synchronously, then rebuilds fresh.
 const cleared=await page.evaluate(()=>{a.term.resize(14,5);return a.marks().length});assert.equal(cleared,0)
 await page.waitForFunction(()=>a.marks().length===1)
 await page.evaluate(()=>a.write('\x1b[?1049hWARN alternate'));await page.waitForFunction(()=>a.marks().length===0);await page.evaluate(()=>a.write('\x1b[?1049l'));await page.waitForFunction(()=>a.marks().length===1)
 const terminalState=await page.evaluate(()=>({tx:[...a.tx,...b.tx],focused:document.activeElement.id}));assert.deepEqual(terminalState.tx,[]);assert.equal(terminalState.focused,'focus')
 await page.evaluate(()=>{a.stop();b.stop()});assert.equal(await page.evaluate(()=>a.marks().length+b.marks().length),0)
 await page.evaluate(()=>a.write('WARN after dispose\r\n'));await page.waitForTimeout(400);assert.equal(await page.evaluate(()=>a.marks().length),0)
 // A wide glyph which cannot fit on the final cell wraps after null padding.
 await page.evaluate(async()=>{b.term.reset();b.term.resize(10,5);await b.write('123456789中文\r\n');b.start(['9中文'])});await page.waitForFunction(()=>b.marks().length===2)
 assert.deepEqual(await page.evaluate(()=>b.marks().map(m=>[m.row,m.x,m.width])),[[0,8,1],[1,0,4]])
 // Updating same row removes the stale mark after the coalescing window.
 await page.evaluate(()=>b.write('\x1b[2;1H\x1b[2Kchanged'));await page.waitForFunction(()=>b.marks().length===0);await page.evaluate(()=>b.stop())
 // Dense history is bounded to 512 decorations and a bounded per-refresh cell scan.
 const dense=await page.evaluate(async()=>{const t=new Terminal({cols:80,rows:30,scrollback:3000,allowProposedApi:true});const host=document.createElement('div');document.body.append(host);t.open(host);await new Promise(r=>t.write(Array.from({length:2500},()=> 'WARN warn ordinary').join('\r\n'),r));const mgr=new exports.PinnedMarks(t,{terms:['WARN','warn'],caseSensitive:true,wholeWord:true});const time=performance.now();mgr.refresh();const report={ms:performance.now()-time,count:mgr.marks.length,visible:mgr.marks.some(m=>m.marker.line>=t.buffer.active.viewportY),snapshot:mgr.getSnapshot()};try{mgr.update({patterns:[{text:'WARN',color:'url(bad)',enabled:true}],caseSensitive:true,wholeWord:true});throw Error('invalid palette accepted')}catch(e){if(e.message!=='Invalid pinned mark patterns')throw e}if(JSON.stringify(mgr.getSnapshot())!==JSON.stringify(report.snapshot))throw Error('invalid update changed snapshot');mgr.dispose();t.dispose();host.remove();return report});assert.equal(dense.count,512);assert.equal(dense.visible,true);assert.equal(dense.snapshot.limited,true);assert.equal(dense.snapshot.patterns.reduce((n,p)=>n+p.matches,0),512);assert.ok(dense.ms<1000,JSON.stringify(dense));console.log('dense bounded mark scan',JSON.stringify(dense))
 const cycles=await page.evaluate(async()=>{
  const t=new Terminal({cols:40,rows:8,scrollback:100,allowProposedApi:true}),host=document.createElement('div');document.body.append(host);t.open(host);await new Promise(r=>t.write('WARN existing\r\nERROR existing\r\n',r));const search=new SearchAddon.SearchAddon();t.loadAddon(search);search.findNext('WARN',{decorations:{matchOverviewRuler:'#888888',activeMatchColorOverviewRuler:'#ffff00'}});const selected=t.getSelection(),viewport=t.buffer.active.viewportY;const tx=[];t.onData(s=>tx.push(s));const f=new PinFrontend(t), opts={terms:['WARN','ERROR'],caseSensitive:true,wholeWord:false};const n=t.markers.length;let peak=n;
  for(let i=0;i<50;i++){f.setPinnedMarks(opts);if(i%5===0)await new Promise(r=>setTimeout(r,280));peak=Math.max(peak,t.markers.length);f.setPinnedMarks(null);if(t.markers.length!==n)throw Error('marker leak '+t.markers.length+' != '+n)}
  f.setPinnedMarks(opts);await new Promise(r=>setTimeout(r,280));const pinned=t.markers.length;const result={baseline:n,peak,pinned,selection:t.getSelection()===selected,viewport:t.buffer.active.viewportY===viewport,tx,focus:document.activeElement.id};f.setPinnedMarks(null);t.dispose();host.remove();await new Promise(r=>setTimeout(r,300));return result
 });assert.ok(cycles.peak<=cycles.baseline+2);assert.equal(cycles.pinned,cycles.baseline+2);assert.equal(cycles.selection,true);assert.equal(cycles.viewport,true);assert.deepEqual(cycles.tx,[]);assert.equal(cycles.focus,'focus');console.log('50 rapid pin/unpin cycles actual frontend methods',JSON.stringify(cycles))
 assert.deepEqual(errors,[])
 console.log('PASS persistent mark real xterm: Unicode/wrap, distinct colors, ongoing RX '+JSON.stringify(live)+', normal find independent, trim/resize/alt, pane isolation, cleanup, no TX')
}finally{await browser.close()}
