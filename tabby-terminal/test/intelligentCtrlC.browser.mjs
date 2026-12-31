// Actual Chromium xterm + production hotkey, input, selection and multifocus
// routes. Synthetic active peer byte sinks only; no SSH/serial device opened.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import ts from 'typescript'
import {chromium} from 'playwright-core'
const root=process.env.CTRL_SOURCE_ROOT??fileURLToPath(new URL('../../',import.meta.url))
const req=createRequire(new URL('../package.json',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8'),syntax=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const methods=(p,n,names)=>{const a=syntax(p),c=cls(a,n);return names.map(k=>c.members.find(m=>m.name?.getText(a)===k).getText(a)).join('\n')}
const s=syntax('tabby-core/src/services/hotkeys.service.ts')
const service=cls(s,'HotkeysService').getText(s).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const util=read('tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')
const x=syntax('tabby-terminal/src/frontends/xtermFrontend.ts')
const xc=cls(x,'XTermFrontend'),ctor=xc.members.find(ts.isConstructorDeclaration)
let keyboard,action
function visit(n){if(ts.isVariableDeclaration(n)&&n.name.getText(x)==='keyboardEventHandler')keyboard=n.initializer.getText(x);if(ts.isCallExpression(n)&&n.expression.getText(x)==='this.xterm.attachCustomKeyEventHandler')action=n.arguments[0].getText(x);ts.forEachChild(n,visit)}
visit(x);assert.ok(keyboard&&action)
const statements=ctor.body.statements.map(n=>n.getText(x))
const keyDownPatch=statements.filter(s=>s.startsWith('const oldKeyDown =')||s.startsWith('this.xtermCore._keyDown =')).join('\n')
const keyUpPatch=statements.filter(s=>s.startsWith('const oldKeyUp =')||s.startsWith('this.xtermCore._keyUp =')).join('\n')
const onData=statements.find(s=>s.startsWith('this.xterm.onData('))
assert.ok(keyDownPatch&&keyUpPatch&&onData)
const base=syntax('tabby-terminal/src/api/baseTerminalTab.component.ts'),bc=cls(base,'BaseTerminalTabComponent')
const baseHook=bc.members.find(ts.isConstructorDeclaration).body.statements.find(n=>n.getText(base).includes("case 'ctrl-c'")).getText(base)
const methodsPane=methods('tabby-terminal/src/api/baseTerminalTab.component.ts','BaseTerminalTabComponent',['sendInput','sendNavigationHotkey','forEachFocusedTerminalPane'])
const methodsFrontend=methods('tabby-terminal/src/frontends/xtermFrontend.ts','XTermFrontend',['getSelection','copySelection','clearSelection'])
const inputGetter=methods('tabby-terminal/src/frontends/frontend.ts','Frontend',['input$','emitNavigationHotkey'])
const multifocusMethods=methods('tabby-terminal/src/services/multifocus.service.ts','MultifocusService',['start','cancel','focusAllPanes','focusAllTabs'])
const splitMethods=methods('tabby-core/src/components/splitTab.component.ts','SplitContainer',['getAllTabs'])
const configAst=syntax('tabby-terminal/src/config.ts'),configClass=cls(configAst,'TerminalConfigProvider')
const platformDefaults=configClass.members.find(n=>n.name?.getText(configAst)==='platformDefaults')?.initializer?.getText(configAst)
assert.ok(platformDefaults)
const code=ts.transpileModule(`
const process={platform:'win32'}, {Subject,filter}=rxjs;class EventEmitter extends Subject{emit(v){this.next(v)}};const deprecate=f=>f,Inject=()=>()=>{},HotkeyProvider=class{},Platform={Web:'web',Windows:'windows',Linux:'linux',macOS:'macOS'};
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'];
${util}
${service}
const realPlatformDefaults=${platformDefaults}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{},terminal:{scrollOnInput:false,copyAsHTML:false}}};
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows});
class Buffer extends Uint8Array{static from(s,encoding){return new Buffer(typeof s==='string'?encoding==='binary'?Array.from(s,c=>c.charCodeAt(0)&255):new TextEncoder().encode(s):s)}}
class SplitContainer{constructor(children){this.children=children} ${splitMethods}}
class SplitTabComponent{constructor(root,active){this.root=root;this.active=active;this._allFocusMode=false}getAllTabs(){return this.root.getAllTabs()}getFocusedTab(){return this.active}layout(){}}
const tx=[],copies=[],events=[],trusted=[];let source='hotkey'
class Frontend{input=new Subject();logBrowseMode=false;${inputGetter}\n${methodsFrontend}}
class BaseTerminalTabComponent{frontendIsReady=true;${methodsPane}\ninit(){${baseHook}}}
const term=new Terminal({cols:80,rows:10,windowsPty:{backend:'conpty',buildNumber:22631}});term.open(document.querySelector('#term'));
const frontend=Object.assign(new Frontend(),{xterm:term,xtermCore:term['_core'],hostApp:{platform:Platform.Windows},hotkeysService:hotkeys,configService:config,platformService:{setClipboard:x=>copies.push(x.text)},isAlternateScreenActive:()=>term.buffer.active.type==='alternate'});
const mk=(id,active=false)=>{const p=Object.assign(new BaseTerminalTabComponent(),{frontend:active?frontend:undefined,hasFocus:active,hotkeys,config,logBrowseMode:false,subscribeUntilDestroyed:(o,f)=>o.subscribe(f),notifications:{notice:()=>{}},translate:{instant:x=>x},hostApp:{platform:Platform.Windows},session:{feedFromTerminal(data){tx.push({peer:id,source,hex:Array.from(data,b=>b.toString(16).padStart(2,'0')).join('')})}}});p.init();return p};
const pane=mk('A',true),sibling=mk('B'),locked=mk('L'),remote=mk('C'),omitted=mk('D');
const split=new SplitTabComponent(new SplitContainer([pane,new SplitContainer([sibling,locked])]),pane);pane.parent=sibling.parent=locked.parent=split;
const app={activeTab:split,tabs:[split,remote]};class Multifocus{inputSubscription=null;currentTab=null;warningElement=document.createElement('div');${multifocusMethods}};const multi=Object.assign(new Multifocus(),{app});
hotkeys.hotkey$.subscribe(id=>events.push(id));frontend.input$.subscribe(data=>pane.sendInput(data));
(function(){${keyDownPatch};const keyboardEventHandler=${keyboard};this.xterm.attachCustomKeyEventHandler(${action});${keyUpPatch};${onData.replace('this.input.next(Buffer.from(data, \'utf-8\'))',"source='xterm-native';this.input.next(Buffer.from(data, 'utf-8'));source='hotkey'")}}).call(frontend);
document.addEventListener('keydown',e=>{if(['c','F6','F7'].includes(e.key))trusted.push({key:e.key,trusted:e.isTrusted,repeat:e.repeat,ctrl:e.ctrlKey,focus:e.target.className})},true)
window.setup=async (bound,selected,protocol,browse=false,mode='focused',rebound=null)=>{
 multi.cancel();hotkeys.clearCurrentKeystrokes();config.store.hotkeys=JSON.parse(JSON.stringify(realPlatformDefaults[Platform.Windows].hotkeys));if(!bound)delete config.store.hotkeys['ctrl-c'];if(rebound)config.store.hotkeys['ctrl-c']=rebound;
 frontend.profileType=protocol;frontend.logBrowseMode=browse;pane.logBrowseMode=browse;pane.hasFocus=true;locked.logBrowseMode=true;if(mode==='split')multi.focusAllPanes();if(mode==='root')multi.focusAllTabs();term.clearSelection();await new Promise(r=>term.write('\\x1b[2J\\x1b[HSELECTED',r));if(selected)term.select(0,0,8);tx.length=0;copies.length=0;events.length=0;trusted.length=0;term.focus();
};
window.namedConflict=first=>{hotkeys.clearCurrentKeystrokes();config.store.hotkeys=first==='ctrl-c'?{'ctrl-c':['F6'],'other-test':['F6']}:{'other-test':['F6'],'ctrl-c':['F6']}};window.noFocused=()=>{pane.hasFocus=false};
window.snap=()=>({tx:[...tx],copies:[...copies],events:[...events],trusted:[...trusted],selection:term.getSelection(),binding:config.store.hotkeys['ctrl-c']??[]});window.ready=true;
`,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{
 const p=await b.newPage({userAgent:'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'});const errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.setContent('<app-root><input id="other"><div id="term" style="width:800px;height:240px"></div></app-root>')
 await p.evaluate(()=>Object.defineProperty(navigator,'platform',{value:'Win32',configurable:true}));
 await p.addScriptTag({content:readFileSync(resolve(root,'node_modules/rxjs/dist/bundles/rxjs.umd.min.js'),'utf8')});await p.addScriptTag({content:readFileSync(req.resolve('@xterm/xterm'),'utf8')});await p.addScriptTag({content:code});await p.waitForFunction(()=>window.ready)
 const out=[]
 const setup=(...a)=>p.evaluate(args=>window.setup(...args),a)
 const snap=()=>p.evaluate(()=>window.snap())
 const settled=async()=>{await p.waitForTimeout(80);return snap()}
 const exact=(got,expected)=>assert.deepEqual(got.tx.map(x=>[x.peer,x.hex]),expected)
 for(const protocol of ['ssh','serial','local']){
  for(const [bound,selected,browse] of [[true,false,false],[true,true,false],[false,false,false],[true,false,true]]){
   await setup(bound,selected,protocol,browse);const before=await snap();if(selected)assert.equal(before.selection,'SELECTED')
   await p.keyboard.press('Control+c');const after=await settled()
   assert.ok(after.trusted.some(x=>x.trusted&&x.ctrl&&String(x.focus).includes('xterm-helper-textarea')))
   exact(after,selected||browse?[]:[['A','03']]);assert.deepEqual(after.copies,selected?['SELECTED']:[]);if(selected)assert.equal(after.selection,'')
   if(bound&&!selected&&!browse)assert.equal(after.tx[0].source,'hotkey')
   if(!bound)assert.equal(after.tx[0].source,'xterm-native')
   out.push({protocol,bound,selected,browse,after})
  }
 }
 // True nested split and cross-root focus selection: current and intended
 // peers receive one interrupt each; locked and omitted peers never do.
 for(const [mode,targets] of [['split',['A','B']],['root',['A','B','C']]]){
  for(const selected of [false,true]){
   await setup(true,selected,'ssh',false,mode);await p.keyboard.press('Control+c');const after=await settled()
   exact(after,selected?[]:targets.map(peer=>[peer,'03']));assert.deepEqual(after.copies,selected?['SELECTED']:[]);if(selected)assert.equal(after.selection,'');out.push({mode,selected,after})
  }
  for(const selected of [false,true]){
   await setup(true,selected,'serial',false,mode)
   await p.keyboard.down('Control');await p.keyboard.down('c');await p.keyboard.down('c');await p.keyboard.up('c');await p.keyboard.up('Control');const repeat=await settled()
   exact(repeat,selected?[]:targets.map(peer=>[peer,'03']));assert.deepEqual(repeat.copies,selected?['SELECTED']:[]);assert.equal(repeat.trusted.filter(k=>k.key==='c'&&k.trusted&&k.repeat).length,1)
   await p.keyboard.press('Control+c');const fresh=await settled();exact(fresh,[...(selected?[]:targets.map(peer=>[peer,'03'])),...targets.map(peer=>[peer,'03'])]);out.push({mode,selected,repeat,fresh})
  }
 }
 // Rebind intelligent Ctrl+C to F6: matched key opens the same copy/abort
 // semantics, original Ctrl+C remains unbound xterm raw. Incomplete first
 // key of a multi-stroke binding retains its existing native byte behavior.
 for(const selected of [false,true]){
  await setup(true,selected,'ssh',false,'focused',['F6']);await p.keyboard.down('F6');await p.keyboard.down('F6');await p.keyboard.up('F6');const after=await settled()
  exact(after,selected?[]:[['A','03']]);assert.deepEqual(after.copies,selected?['SELECTED']:[]);assert.ok(after.trusted.some(k=>k.key==='F6'&&k.trusted));out.push({rebound:'F6',selected,after})
 }
 await setup(true,false,'ssh',false,'focused',['F6']);await p.keyboard.press('Control+c');const original=await settled();exact(original,[['A','03']]);assert.equal(original.tx[0].source,'xterm-native')
 await setup(true,false,'ssh',false,'focused',[['F6','F7']]);await p.keyboard.press('F6');const partial=await settled();exact(partial,[['A','1b5b31377e']]);assert.deepEqual(partial.events,[])
 await p.keyboard.down('F7');await p.keyboard.down('F7');await p.keyboard.up('F7');const complete=await settled();exact(complete,[['A','1b5b31377e'],['A','03']]);assert.ok(complete.events.includes('ctrl-c'));out.push({multiStroke:true,partial,complete})
 // Held copy survives a focus excursion after its original selection was cleared.
 await setup(true,true,'ssh',false,'root');await p.keyboard.down('Control');await p.keyboard.down('c');await p.locator('#other').focus();await p.locator('.xterm-helper-textarea').focus();await p.keyboard.down('c');await p.keyboard.up('c');await p.keyboard.up('Control');const blur=await settled();exact(blur,[]);assert.deepEqual(blur.copies,['SELECTED']);await p.keyboard.press('Control+c');const freshBlur=await settled();exact(freshBlur,[['A','03'],['B','03'],['C','03']]);out.push({heldFocusChange:true,blur,freshBlur})
 // Unbound raw auto-repeat behavior is unchanged.
 await setup(false,false,'ssh',false);await p.keyboard.down('Control');await p.keyboard.down('c');await p.keyboard.down('c');await p.keyboard.up('c');await p.keyboard.up('Control');const rawRepeat=await settled();exact(rawRepeat,[['A','03'],['A','03']]);assert.ok(rawRepeat.tx.every(x=>x.source==='xterm-native'));out.push({rawRepeat:true,after:rawRepeat})
 // Existing duplicate binding resolution retains the named winner.
 for(const first of ['other-test','ctrl-c']){
  await setup(true,false,'ssh',false);await p.evaluate(first=>window.namedConflict(first),first);await p.keyboard.press('F6');const after=await settled()
  assert.deepEqual(after.events,[first]);exact(after,[['A',first==='ctrl-c'?'03':'1b5b31377e']]);out.push({duplicateNamedWinner:first,after})
 }
 // A physically held active key sends only on keydown, not keyup, and an
 // ineligible/missing focused pane never delegates a raw interrupt.
 await setup(true,false,'ssh',false);await p.keyboard.down('Control');await p.keyboard.down('c');const down=await settled();exact(down,[['A','03']])
 await p.keyboard.up('c');await p.keyboard.up('Control');const up=await settled();exact(up,[['A','03']]);out.push({releaseNoDuplicate:true,down,up})
 await setup(true,false,'ssh',false);await p.evaluate(()=>window.noFocused());await p.keyboard.press('Control+c');const none=await settled();exact(none,[]);assert.deepEqual(none.copies,[]);out.push({noFocused:true,after:none})
 await setup(true,false,'ssh',false);await p.locator('#other').focus();await p.keyboard.press('Control+c');const form=await settled();exact(form,[]);out.push({form:true,after:form})
 assert.deepEqual(errors,[]);console.log(JSON.stringify({pass:true,results:out},null,2))
}finally{await b.close()}
