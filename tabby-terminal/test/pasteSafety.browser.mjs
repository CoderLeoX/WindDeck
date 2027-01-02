// Actual Chromium xterm + production clipboard, keyboard and hotkey routing.
// Native OS dialog/transport are deliberately held test adapters, no real peer.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import ts from 'typescript'
import { chromium } from 'playwright-core'
const read=p=>readFileSync(new URL('../../'+p, import.meta.url), 'utf8')
const syntax=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(s,n)=>s.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const methods=(s,c,n)=>n.map(name=>cls(s,c).members.find(x=>x.name?.getText(s)===name).getText(s)).join('\n')
const base=syntax('tabby-terminal/src/api/baseTerminalTab.component.ts')
const attach=cls(base,'BaseTerminalTabComponent').members.find(x=>x.name?.getText(base)==='attachTermContainerHandlers')
const registration=attach.body.statements.find(x=>x.getText(base).includes("this.content.nativeElement, 'paste'")).getText(base)
const paste=methods(base,'BaseTerminalTabComponent',['pasteSessionGeneration','pasteConfirmationPending','paste','handleClipboardPasteEvent','sendInput'])
const helpers=read('tabby-terminal/src/helpers.ts')
const normalize=helpers.slice(helpers.indexOf('export function normalizePasteLineEndings')).replace('export function','function')
const s=syntax('tabby-core/src/services/hotkeys.service.ts')
const service=cls(s,'HotkeysService').getText(s).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const util=read('tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')
const x=syntax('tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard, action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const req=createRequire(new URL('../package.json',import.meta.url))
const xterm=readFileSync(process.env.WINDDECK_XTERM_MODULE??req.resolve('@xterm/xterm'),'utf8')
const rjs=readFileSync(new URL('../../node_modules/rxjs/dist/bundles/rxjs.umd.min.js',import.meta.url),'utf8')
const code=ts.transpileModule(`
const process={platform:'win32'},{Subject,filter}=rxjs;
class EventEmitter extends Subject {emit(v){this.next(v)}}
const deprecate=f=>f,Inject=()=>()=>{},HotkeyProvider=class{},Platform={Web:'web',Windows:'windows',Linux:'linux',macOS:'macOS'};
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'];
${util}
${service}
${normalize}
const baseOptions={bracketedPaste:true,warnOnMultilinePaste:true,trimWhitespaceOnPaste:true,replaceNewlinesWithSpacesOnPaste:false,scrollOnInput:false};
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{},terminal:{...baseOptions}}};
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows});
class Buffer extends Uint8Array{static from(s){return new Buffer(typeof s==='string'?new TextEncoder().encode(s):s)} equals(b){return this.length===b.length&&this.every((v,i)=>v===b[i])}}
const OSC_FOCUS_IN=Buffer.from('\\x1b[I'),OSC_FOCUS_OUT=Buffer.from('\\x1b[O');
const term=new Terminal({cols:80,rows:10}),host=document.querySelector('#terminal');
const tx=[],calls=[],events=[],notices=[];let resolveDialog,clipboard='';
class Pane {
  ${paste}
  init(){${registration}}
}
const pane=Object.assign(new Pane(),{config,logBrowseMode:false,alternateScreenActive:false,content:{nativeElement:host},
  termContainerSubscriptions:{addEventListener:(el,n,cb,opts)=>el.addEventListener(n,cb,opts)},
  translate:{instant:s=>s},notifications:{error:m=>notices.push(m)},
  platform:{readClipboard:()=>clipboard,showMessageBox:async p=>{calls.push(p);return new Promise(r=>resolveDialog=r)}},
  frontend:{supportsBracketedPaste:()=>term.modes.bracketedPasteMode},
  session:{open:true,feedFromTerminal:b=>tx.push(Array.from(b))}
});
pane.init();
term.open(host);
const frontend={xterm:term,hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,profileType:'ssh',isAlternateScreenActive:()=>term.buffer.active.type==='alternate',logBrowseMode:false};
(function(){const keyboardEventHandler=${keyboard};this.xterm.attachCustomKeyEventHandler(${action})}).call(frontend);
term.onData(s=>pane.sendInput(s));
hotkeys.hotkey$.subscribe(h=>{if(h==='paste')void pane.paste()});
document.addEventListener('paste', e=>events.push({target:e.target.className,trusted:e.isTrusted}),true);
window.state=()=>({tx,calls,events,notices});window.confirm=r=>resolveDialog({response:r});
window.setClipboard=s=>clipboard=s;
window.configure=async(options={},mode=false,alt=false,binding={})=>{
 config.store.terminal={...baseOptions,...options};config.store.hotkeys=binding;hotkeys.clearCurrentKeystrokes();
 await new Promise(r=>term.write(mode?'\\x1b[?2004h':'\\x1b[?2004l',r));
 await new Promise(r=>term.write(alt?'\\x1b[?1049h':'\\x1b[?1049l',r));
 pane.alternateScreenActive=alt;pane.logBrowseMode=false;frontend.logBrowseMode=false;pane.session.open=true;
 tx.splice(0);calls.splice(0);events.splice(0);notices.splice(0);term.focus()
}
window.reconnect=()=>{pane.session={open:true,feedFromTerminal:b=>tx.push(Array.from(b))};pane.pasteSessionGeneration++}
window.ready=true;
`,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<input id="local"><div id="terminal" style="width:800px;height:240px"></div>')})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message))
 await page.goto('http://127.0.0.1:'+server.address().port)
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 await page.addScriptTag({content:rjs});await page.addScriptTag({content:xterm});await page.addScriptTag({content:code});await page.waitForFunction(()=>window.ready)
 const state=()=>page.evaluate(()=>window.state())
 const reset=async(...args)=>await page.evaluate(args=>window.configure(...args),args)
 const set=async s=>await page.evaluate(async s=>{window.setClipboard(s);await navigator.clipboard.writeText(s)},s)
 const native=async()=>{await page.keyboard.press('Control+Shift+v');await page.waitForTimeout(80)}
 const hotkey=async()=>{await page.keyboard.press('Control+Shift+v');await page.waitForTimeout(80)}
 const approve=async r=>{await page.evaluate(r=>window.confirm(r),r);await page.waitForTimeout(30)}
 const bytes=s=>Array.from(Buffer.from(s))
 await reset({},false,false);await set('literal\x03safe');await native()
 assert.deepEqual((await state()).tx,[]);assert.equal((await state()).calls.length,1)
 assert.equal((await state()).calls[0].detail,'literal\\x03safe')
 assert.ok((await state()).events.some(e=>e.trusted&&e.target.includes('xterm-helper-textarea')))
 await approve(1);assert.deepEqual((await state()).tx,[])
 await reset({warnOnMultilinePaste:false},false,true);await set('literal\x1b[31msafe');await native()
 assert.equal((await state()).calls[0].defaultId,1);assert.deepEqual((await state()).tx,[])
 await approve(0);assert.deepEqual((await state()).tx,[bytes('literal\x1b[31msafe')])
 await reset({},true,false);await set('literal\x1b[201~tail');await native()
 assert.deepEqual((await state()).tx,[]);assert.equal((await state()).calls.length,0);assert.match((await state()).notices[0],/end marker/)
 await reset({},true,false);await set('first\nsecond');await native()
 assert.equal((await state()).calls.length,1);assert.deepEqual((await state()).tx,[])
 await approve(0);assert.deepEqual((await state()).tx,[bytes('\x1b[200~first\rsecond\x1b[201~')])
 await reset({},false,false);await set('ordinary');await native();assert.deepEqual((await state()).tx,[bytes('ordinary')])
 // Unmapped Ctrl+V retains terminal's literal-next control key, not a forced paste.
 await reset({},false,false);await page.keyboard.press('Control+v');assert.deepEqual((await state()).tx,[[0x16]])
 await reset({},false,false,{paste:['Ctrl-Shift-V']});await set('literal\x03safe');await hotkey()
 assert.equal((await state()).calls.length,1);assert.deepEqual((await state()).tx,[])
 await page.evaluate(()=>window.reconnect());await approve(0);assert.deepEqual((await state()).tx,[])
 await reset({},false,false);await set('literal\x03safe');await native();await page.evaluate(()=>window.reconnect());await approve(0);assert.deepEqual((await state()).tx,[])
 await reset({},false,false,{paste:['Ctrl-Shift-V']});await set('ordinary');await hotkey();assert.deepEqual((await state()).tx,[bytes('ordinary')]);assert.equal((await state()).calls.length,0)
 await reset({},false,false);await set('local paste');await page.locator('#local').focus();await page.keyboard.press('Control+v');await page.waitForTimeout(80)
 assert.equal(await page.locator('#local').inputValue(),'local paste');assert.deepEqual((await state()).tx,[])
 assert.deepEqual(errors,[])
 console.log('CLIPBOARD_SAFETY_BROWSER_PASS trusted xterm native clipboard + mapped shortcut, controls cancel/approve, bracket marker refusal, multiline framing, stale target, local input unchanged, no duplicate TX')
}finally{await browser?.close();await new Promise(r=>server.close(r))}
