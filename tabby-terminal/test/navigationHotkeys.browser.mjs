// Real Chromium + xterm 6 input encoding. Use production HotkeysService,
// hotkeys.util, xterm's actual custom-key callback and SSH/serial subscriptions.
// A byte-recording adapter substitutes only sendInput; no device/network access.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { chromium } from 'playwright-core'
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8')
const syntax=p=>ts.createSourceFile(p, read(p), ts.ScriptTarget.Latest, true)
const cls=(a,name)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===name)
const s=syntax('tabby-core/src/services/hotkeys.service.ts')
const service=cls(s,'HotkeysService').getText(s).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const util=read('tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')
const handler=(p,name)=>{const a=syntax(p), c=cls(a,name), m=c.members.find(m=>m.name?.getText(a)==='ngOnInit');return m.body.statements.find(x=>x.getText(a).includes('this.hotkeys.hotkey$')).getText(a)}
const serial=handler('tabby-serial/src/components/serialTab.component.ts','SerialTabComponent')
const ssh=handler('tabby-ssh/src/components/sshTab.component.ts','SSHTabComponent')
const local=handler('tabby-local/src/components/terminalTab.component.ts','TerminalTabComponent')
const methods=(path,name,names)=>{const a=syntax(path),c=cls(a,name);return names.map(n=>c.members.find(m=>m.name?.getText(a)===n).getText(a)).join('\n')}
const baseMethods=methods('tabby-terminal/src/api/baseTerminalTab.component.ts','BaseTerminalTabComponent',['sendInput','sendNavigationHotkey','forEachFocusedTerminalPane'])
const baseSyntax=syntax('tabby-terminal/src/api/baseTerminalTab.component.ts')
const baseClass=cls(baseSyntax,'BaseTerminalTabComponent')
const baseCtor=baseClass.members.find(m=>ts.isConstructorDeclaration(m))
const baseHotkey=baseCtor.body.statements.find(x=>x.getText(baseSyntax).includes('this.hotkeys.hotkey$')).getText(baseSyntax)
const serialMarkup=read('tabby-serial/src/components/serialTab.component.pug')
assert.match(serialMarkup,/textarea\.form-control\.form-control-sm\([\s\S]*?\[\(ngModel\)\]='textPayload'/)
assert.match(serialMarkup,/textarea\.form-control\.form-control-sm\([\s\S]*?\[\(ngModel\)\]='hexPayload'/)
const inputMethods=methods('tabby-terminal/src/frontends/frontend.ts','Frontend',['input$','emitNavigationHotkey'])
const broadcastMethods=methods('tabby-terminal/src/services/multifocus.service.ts','MultifocusService',['start','cancel'])
const routeLegacy=body=>process.env.EXPECT_OLD_NAV_DUPLICATE?body.replaceAll('sendNavigationHotkey','sendInput'):body

const x=syntax('tabby-terminal/src/frontends/xtermFrontend.ts')
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
if(process.env.EXPECT_OLD_NAV_DUPLICATE)keyboard=keyboard.replace("protocolNavigationHotkey || (partialHotkey !== null && partialHotkey !== 'home' && partialHotkey !== 'end')","this.hotkeysService.matchActiveHotkey(true) !== null")
const req=createRequire(new URL('../package.json',import.meta.url))
const xterm=readFileSync(process.env.WINDDECK_XTERM_MODULE??req.resolve('@xterm/xterm'),'utf8')
const rjs=readFileSync(new URL('../../node_modules/rxjs/dist/bundles/rxjs.umd.min.js',import.meta.url),'utf8')
const code=ts.transpileModule(`
const process={platform:'win32'}, {Subject,filter}=rxjs;
class EventEmitter extends Subject {emit(v){this.next(v)}}
const deprecate=f=>f, Inject=()=>()=>{}, HotkeyProvider=class{}, Platform={Web:'web',Windows:'windows',Linux:'linux',macOS:'macOS'};
const WHEEL_EVENT_INTERVAL_MS=250, HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'];
${util}
${service}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End']}}};
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows});
class Buffer extends Uint8Array{static from(s){return new Buffer(typeof s==='string'?new TextEncoder().encode(s):s)}}
class FrontendInput{input=new Subject();logBrowseMode=false;${inputMethods}}
class Pane{frontendIsReady=true;logBrowseMode=false;config={store:{terminal:{scrollOnInput:false}}};${baseMethods} initBase(){${baseHotkey}}}
const BaseTerminalTabComponent=Pane;
class SerialFixture extends Pane{init(){${routeLegacy(serial)}}}
class SSHFixture extends Pane{init(){${routeLegacy(ssh)}}}
class LocalFixture extends Pane{init(){const isConPTY=true;${routeLegacy(local)}}}
class SplitTabComponent{_allFocusMode=false;layout(){}}
class MultifocusFixture{inputSubscription=null;currentTab=null;warningElement=document.createElement('div');${broadcastMethods}}
const multifocus=new MultifocusFixture()
const tx=[],scroll=[];let source='hotkey';
const mk=(Cls,k)=>{const self=Object.assign(new Cls(),{hasFocus:false,hotkeys,subscribeUntilDestroyed(o,f){o.subscribe(f)},session:{feedFromTerminal(data){tx.push({protocol:k,source,bytes:Array.from(data)})}}});self.hostApp={platform:Platform.Windows};self.initBase();self.init?.();return self}
const panes={serial:mk(SerialFixture,'serial'),ssh:mk(SSHFixture,'ssh'),local:mk(LocalFixture,'local'),telnet:mk(Pane,'telnet'),'third-party':mk(Pane,'third-party')};
const other=mk(Pane,'sibling'),remote=mk(Pane,'other-tab'),locked=mk(Pane,'locked');
const term=new Terminal({cols:80,rows:10});term.open(document.querySelector('#terminal'));
let protocol='serial';
const frontend=Object.assign(new FrontendInput(),{xterm:term,getSelection:()=>term.getSelection(),hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,isAlternateScreenActive:()=>term.buffer.active.type==='alternate',scrollToTop:()=>scroll.push('top'),scrollToBottom:()=>scroll.push('bottom'),scrollLines:()=>{},scrollPages:()=>{}})
for(const p of Object.values(panes))p.frontend=frontend
frontend.input$.subscribe(data=>panes[protocol].sendInput(data))
term.onData(s=>{source='native';frontend.input.next(Buffer.from(s));source='hotkey'});
(function(){const keyboardEventHandler=${keyboard};this.xterm.attachCustomKeyEventHandler(${action})}).call(frontend)
window.tx=tx;window.scroll=scroll;window.changes=[];document.querySelector('#preset').addEventListener('change',e=>{window.changes.push({value:e.target.value,trusted:e.isTrusted});e.target.value=''});
window.setup=async(p,binding,mode,browse)=>{if(multifocus.inputSubscription)multifocus.cancel();protocol=p;frontend.profileType=p;hotkeys.clearCurrentKeystrokes();config.store.hotkeys=binding;Object.entries(panes).forEach(([k,v])=>{v.hasFocus=k===p;v.logBrowseMode=k===p&&browse;v.parent=null});frontend.logBrowseMode=browse;tx.splice(0);scroll.splice(0);window.changes=[];await new Promise(r=>term.write(mode?'\\x1b[?1h':'\\x1b[?1l',r));term.focus();return term.modes.applicationCursorKeysMode}
window.broadcast=mode=>{other.logBrowseMode=false;remote.logBrowseMode=false;locked.logBrowseMode=true;const current=panes[protocol];if(mode==='split')current.parent=new SplitTabComponent();multifocus.start(current,mode==='split'?[current,other,locked]:[current,other,remote,locked]);return !!multifocus.inputSubscription}
window.stopBroadcast=()=>multifocus.cancel()
setTimeout(()=>window.ready=true,0);
`,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{
 const p=await b.newPage();const errors=[];p.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 await p.setContent('<app-root></app-root><select id="preset"><option value="" disabled selected>Preset</option><option value="first">First</option><option value="last">Last</option></select><input id="custom"><textarea id="draftText" class="form-control form-control-sm" placeholder="Text payload">alpha beta gamma</textarea><textarea id="draftHex" class="form-control form-control-sm" placeholder="00 FF 41">00 FF 41</textarea><div id="terminal" style="width:800px;height:240px;position:relative"></div>')
 await p.addScriptTag({content:rjs});await p.addScriptTag({content:xterm});await p.addScriptTag({content:code});await p.waitForFunction(()=>window.ready)
 await p.evaluate(()=>{window.editEvents=[];for(const n of ['keydown','keyup','beforeinput','input','copy'])document.addEventListener(n,e=>{const w={type:n,key:e.key,target:e.target.id,trusted:e.isTrusted,defaultPrevented:e.defaultPrevented,inputType:e.inputType};setTimeout(()=>{w.defaultPrevented=e.defaultPrevented;window.editEvents.push(w)},0)})})
 const homeEnd=async(keys=['Home','End'])=>{await p.keyboard.press(keys[0],{delay:50});await p.keyboard.press(keys[1],{delay:50})}
 const current=()=>p.evaluate(()=>window.tx.map(x=>({source:x.source,hex:x.bytes.map(b=>b.toString(16).padStart(2,'0')).join('')})))
 const defaultBinding={home:['Home'],end:['End']}, results=[], textareaResults=[]
 for(const protocol of ['serial','ssh','local','telnet','third-party']){
  const ownsNavigation=['serial','ssh','local'].includes(protocol)
  const expected=protocol!=='ssh'?['1b5b48','1b5b46']:['1b4f48','1b4f46']
  for(const appMode of [false,true]){
   const native=appMode?['1b4f48','1b4f46']:['1b5b48','1b5b46']
   const setup=async(bind=defaultBinding,browse=false)=>assert.equal(await p.evaluate(args=>window.setup(...args),[protocol,bind,appMode,browse]),appMode)
   await setup();await homeEnd()
   const normal=await current()
   const single=expected.map(hex=>({source:'hotkey',hex}))
   const dual=expected.flatMap((hex,i)=>[{source:'hotkey',hex},{source:'native',hex:native[i]}])
   assert.deepEqual(normal,ownsNavigation?(process.env.EXPECT_OLD_NAV_DUPLICATE?dual:single):native.map(hex=>({source:'native',hex})))
   await setup();await p.locator('#preset').focus();await homeEnd()
   const form=await p.evaluate(()=>({tx:window.tx,changes:window.changes}))
   assert.deepEqual(form,{tx:[],changes:[{value:'first',trusted:true},{value:'last',trusted:true}]})
   await setup();await p.locator('#custom').focus();await homeEnd();assert.deepEqual(await current(),[])
   for(const selector of ['#draftText','#draftHex']){
    await p.evaluate(()=>window.editEvents=[])
    await setup();await p.locator(selector).click();await homeEnd()
    const ordinary=await current()
    const draft=await p.locator(selector).evaluate(el=>({value:el.value,selectionStart:el.selectionStart,selectionEnd:el.selectionEnd,focused:document.activeElement===el}))
    assert.equal(draft.focused,true)
    assert.equal(draft.selectionStart,draft.selectionEnd)
    assert.ok(draft.value.length>0)
    assert.deepEqual(ordinary,process.env.EXPECT_OLD_TEXTAREA_LEAK&&ownsNavigation?single:[])
    // Ordinary textarea selection/word editing must never invoke the active pane's
    // direct Ctrl+C or Ctrl+Backspace terminal command handlers.
    await setup({...defaultBinding,'ctrl-c':['Ctrl-C'],'delete-previous-word':['Ctrl-Backspace']})
    await p.locator(selector).fill('alpha beta gamma')
    await p.locator(selector).click();await p.locator(selector).evaluate(el=>el.setSelectionRange(el.value.length, el.value.length));await p.keyboard.press('End',{delay:50})
    await p.keyboard.press('Control+Shift+Home',{delay:50})
    await p.keyboard.press('Control+c',{delay:50})
    // Trigger native word deletion while the draft remains focused.
    await p.locator(selector).evaluate(el=>el.setSelectionRange(el.value.length, el.value.length));await p.keyboard.press('End',{delay:50});await p.keyboard.press('Control+Backspace',{delay:50})
    const editing=await current()
    assert.deepEqual(editing,process.env.EXPECT_OLD_TEXTAREA_LEAK?[...(ownsNavigation?[single[1]]:[]),{source:'hotkey',hex:'03'},...(ownsNavigation?[single[1]]:[]),{source:'hotkey',hex:'17'}]:[])
    // This headless shell does not execute text editing commands even on a page with
    // only a textarea. Prove that RC13 never consumes native form keydowns or copy;
    // real Windows acceptance separately checks actual caret/word editing and clipboard.
    const local=await p.locator(selector).evaluate(el=>!el.readOnly&&!el.disabled&&document.activeElement===el)
    assert.ok(local)
    const nativeEvents=await p.evaluate(()=>window.editEvents.filter(e=>e.target.startsWith('draft')))
    const keydowns=nativeEvents.filter(e=>e.type==='keydown')
    assert.ok(keydowns.some(e=>e.key==='Home')&&keydowns.some(e=>e.key==='End')&&keydowns.some(e=>e.key==='Backspace'))
    assert.ok(keydowns.every(e=>e.trusted&&!e.defaultPrevented))
    assert.ok(nativeEvents.some(e=>e.type==='copy'&&e.trusted&&!e.defaultPrevented))
    textareaResults.push({protocol,appMode,selector,ordinary,editing,draftCopy:true,draftEnabled:true,unpreventedKeydowns:keydowns.length})
   }
   await setup({home:[],end:[]});await homeEnd()
   const unbound=await current();assert.deepEqual(unbound,native.map(hex=>({source:'native',hex})))
   await setup({home:['F6'],end:['F7']});await homeEnd()
   const reboundFallback=await current();assert.deepEqual(reboundFallback,unbound)
   await setup({home:['F6'],end:['F7']});await homeEnd(['F6','F7'])
   const rebound=await current()
   const keyNative=['1b5b31377e','1b5b31387e']
   assert.deepEqual(rebound,ownsNavigation?(process.env.EXPECT_OLD_NAV_DUPLICATE?expected.flatMap((hex,i)=>[{source:'hotkey',hex},{source:'native',hex:keyNative[i]}]):single):keyNative.map(hex=>({source:'native',hex})))
   await setup(defaultBinding,true);await homeEnd()
   const browse=await p.evaluate(()=>({tx:window.tx,scroll:window.scroll}))
   assert.deepEqual(browse,{tx:[],scroll:['top','bottom']})
   const broadcastResults=[]
   if(ownsNavigation){
    for(const mode of ['split','all-tabs']){
     await setup();assert.ok(await p.evaluate(m=>window.broadcast(m),mode));await homeEnd()
     const got=await p.evaluate(()=>window.tx.map(x=>({protocol:x.protocol,source:x.source,hex:x.bytes.map(b=>b.toString(16).padStart(2,'0')).join('')})))
     const others=mode==='split'?['sibling']:['sibling','other-tab']
     const primary=got.filter(x=>x.protocol===protocol).map(({source,hex})=>({source,hex}))
     assert.deepEqual(primary,process.env.EXPECT_OLD_NAV_DUPLICATE?dual:single)
     for(const target of others)assert.deepEqual(got.filter(x=>x.protocol===target).map(x=>x.hex),process.env.EXPECT_OLD_NAV_DUPLICATE?native:expected)
     assert.deepEqual(got.filter(x=>x.protocol==='locked'),[])
     await p.evaluate(()=>{window.stopBroadcast();window.tx.splice(0)})
     await homeEnd()
     const after=await p.evaluate(()=>window.tx)
     assert.ok(after.every(x=>x.protocol===protocol))
     await setup(defaultBinding,true);assert.equal(await p.evaluate(m=>window.broadcast(m),mode),false);await homeEnd();assert.deepEqual(await current(),[])
     broadcastResults.push({mode,targets:others,bytes:got,afterCancelOtherTX:0,lockedTX:0,browseTX:0})
    }
   }
   results.push({protocol,appMode,normal,unbound,reboundFallback,rebound,formTX:form.tx.length,browse,broadcastResults})
  }
 }
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,oldDuplicate:!!process.env.EXPECT_OLD_NAV_DUPLICATE,results,textareaResults,windowsNativeEditingRequired:true,errors}))
}finally{await b.close()}
