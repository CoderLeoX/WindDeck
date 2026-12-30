// Real xterm6 + production key handling and HotkeysService. The adapter
// records terminal bytes only; no network transport or device is opened.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { chromium } from 'playwright-core'
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8')
const syntax=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const s=syntax('tabby-core/src/services/hotkeys.service.ts')
const service=s.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='HotkeysService').getText(s).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const util=read('tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')
const x=syntax('tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){
 if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x)
 if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x)
 ts.forEachChild(n,visit)
}
visit(x)
assert.ok(keyboard&&action)
const require=createRequire(new URL('../package.json',import.meta.url))
const xterm=readFileSync(require.resolve('@xterm/xterm'),'utf8')
const rjs=readFileSync(new URL('../../node_modules/rxjs/dist/bundles/rxjs.umd.min.js',import.meta.url),'utf8')
const code=ts.transpileModule(`
const process={platform:'win32'}, {Subject,filter}=rxjs;
class EventEmitter extends Subject {emit(v){this.next(v)}}
const deprecate=f=>f,Inject=()=>()=>{},HotkeyProvider=class{},Platform={Web:'web',Windows:'windows',Linux:'linux',macOS:'macOS'};
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'];
${util}
${service}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{}}};
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows});
class Buffer extends Uint8Array{static from(s){return new Buffer(typeof s==='string'?new TextEncoder().encode(s):s)}}
const tx=[],events=[],term=new Terminal({cols:80,rows:10});
term.open(document.querySelector('#term'));term.onData(s=>tx.push(...Buffer.from(s)));
const frontend={xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,input:{next:b=>tx.push(...b)},
 isAlternateScreenActive:()=>term.buffer.active.type==='alternate',logBrowseMode:false};
(function(){const keyboardEventHandler=${keyboard};this.xterm.attachCustomKeyEventHandler(${action})}).call(frontend)
hotkeys.hotkey$.subscribe(id=>events.push(id))
window.snapshot=()=>({tx:tx.map(b=>b.toString(16).padStart(2,'0')).join(''),events:[...events]})
window.setup=async(protocol,binding,alternate,browse=false)=>{
 hotkeys.clearCurrentKeystrokes();config.store.hotkeys=binding;frontend.profileType=protocol;frontend.logBrowseMode=browse;
 await new Promise(r=>term.write(alternate?'\\x1b[?1049h':'\\x1b[?1049l',r));
 tx.splice(0);events.splice(0);term.focus();
}
setTimeout(()=>window.ready=true,0)
`,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText

const browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error(e.stack)})
 await page.setContent('<input id="form"><div id="term" style="width:800px;height:240px"></div>')
 await page.addScriptTag({content:rjs});await page.addScriptTag({content:xterm});await page.addScriptTag({content:code});await page.waitForFunction(()=>window.ready)
 const cdp=await page.context().newCDPSession(page)
 const setup=(protocol,binding,alternate,browse=false)=>page.evaluate(args=>window.setup(...args),[protocol,binding,alternate,browse])
 const normal={'workspace-focus-layout':['Alt-Enter'],'toggle-fullscreen':['F11']}
 const snap=async()=>{await page.waitForTimeout(80);return page.evaluate(()=>window.snapshot())}
 const raw=async(key,code,num,modifiers=0)=>{await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code,windowsVirtualKeyCode:num,modifiers});await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:num,modifiers})}
 const results=[]
 for(const protocol of ['ssh','serial','local','telnet','third-party']){
  for(const altBuffer of [false,true]){
   for(const [label,run,id] of [['AltEnter',()=>page.keyboard.press('Alt+Enter'),'workspace-focus-layout'],['F11',()=>page.keyboard.press('F11'),'toggle-fullscreen'],['CDP-AltEnter',()=>raw('Enter','Enter',13,1),'workspace-focus-layout'],['CDP-F11',()=>raw('F11','F11',122),'toggle-fullscreen']]){
    await setup(protocol,normal,altBuffer);await run();const got=await snap()
    assert.deepEqual(got.events,[id]);results.push({protocol,altBuffer,label,...got})
    if(!process.env.EXPECT_OLD_LAYOUT_LEAK)assert.equal(got.tx,'',JSON.stringify({protocol,altBuffer,label,...got}))
   }
   // Do not reset the HotkeysService history between repeated toggles.
   await setup(protocol,normal,altBuffer);await page.keyboard.press('Alt+Enter');await page.keyboard.press('Alt+Enter');await page.keyboard.press('F11');await page.keyboard.press('F11')
   const repeated=await snap()
   assert.deepEqual(repeated.events,['workspace-focus-layout','workspace-focus-layout','toggle-fullscreen','toggle-fullscreen'])
   if(!process.env.EXPECT_OLD_LAYOUT_LEAK)assert.equal(repeated.tx,'','layout toggles with prior recognition history stay local')
   await setup(protocol,normal,altBuffer);await page.keyboard.down('Alt');await page.keyboard.down('Enter');await page.keyboard.down('Enter');await page.keyboard.up('Enter');await page.keyboard.up('Alt')
   const held=await snap();assert.ok(held.events.length>=1&&held.events.every(x=>x==='workspace-focus-layout'))
   if(!process.env.EXPECT_OLD_LAYOUT_LEAK)assert.equal(held.tx,'','held keydown repeat must stay local')
   await setup(protocol,normal,altBuffer);await page.keyboard.press('Enter');assert.deepEqual(await snap(),{tx:'0d',events:[]})
   await setup(protocol,{},altBuffer);await page.keyboard.press('Alt+Enter');await page.keyboard.press('F11');const unbound=await snap()
   assert.deepEqual(unbound.events,[]);assert.equal(unbound.tx,'1b0d1b5b32337e','unbound keys must retain exact native terminal input')
   await setup(protocol,{'workspace-focus-layout':['F6'],'toggle-fullscreen':['F7']},altBuffer)
   await page.keyboard.press('F6');await page.keyboard.press('F7');const rebound=await snap()
   assert.deepEqual(rebound.events,['workspace-focus-layout','toggle-fullscreen'])
   if(!process.env.EXPECT_OLD_LAYOUT_LEAK)assert.equal(rebound.tx,'','matched complete rebound layout actions stay local')
   await setup(protocol,normal,altBuffer);await page.locator('#form').focus();await page.keyboard.press('Alt+Enter');await page.keyboard.press('F11')
   assert.deepEqual(await snap(),{tx:'',events:[]})
   await setup(protocol,normal,altBuffer,true);await page.keyboard.press('Alt+Enter');await page.keyboard.press('F11')
   assert.deepEqual(await snap(),{tx:'',events:['workspace-focus-layout','toggle-fullscreen']})
   await setup(protocol,{'other-hotkey':['F8']},altBuffer);await page.keyboard.press('F8')
   const other=await snap();assert.deepEqual(other.events,['other-hotkey']);assert.equal(other.tx,'1b5b31397e','unmodified other hotkeys preserve prior behavior')
  }
 }
 if(process.env.EXPECT_OLD_LAYOUT_LEAK)assert.ok(results.some(x=>x.tx.length>0),'old source did not reproduce TX leak')
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,baselineOld:!!process.env.EXPECT_OLD_LAYOUT_LEAK,results,errors}))
}finally{await browser.close()}
