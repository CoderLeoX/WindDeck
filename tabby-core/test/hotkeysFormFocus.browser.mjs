// Real Chromium DOM/keyboard + production HotkeysService and terminal
// protocol handler subscription. The terminal sendInput adapter only records
// bytes; no native serial port or SSH connection is involved.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const rjs=readFileSync(new URL('../../node_modules/rxjs/dist/bundles/rxjs.umd.min.js',import.meta.url),'utf8')
let serviceCode=service
if(process.env.EXPECT_OLD_SELECT_LEAK)serviceCode=serviceCode.replace('input:focus, select:focus','input:focus')
const code=ts.transpileModule(`
const process={platform:'win32'}, {Subject,filter}=rxjs;
class EventEmitter extends Subject {emit(v){this.next(v)}}
const deprecate=f=>f, Inject=()=>()=>{}, HotkeyProvider=class{}, Platform={Web:'web',Windows:'windows'};
const WHEEL_EVENT_INTERVAL_MS=250, HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick'];
${util}
${serviceCode}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End']}}};
const hotkeys=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows});
class SerialFixture{init(){${serial}}}
class SSHFixture{init(){${ssh}}}
const tx={serial:[],ssh:[]},mk=(Cls,k)=>Object.assign(new Cls(),{hasFocus:false,hotkeys,subscribeUntilDestroyed(o,f){o.subscribe(f)},sendNavigationHotkey(s){tx[k].push(Array.from(new TextEncoder().encode(s)))}})
const panes={serial:mk(SerialFixture,'serial'),ssh:mk(SSHFixture,'ssh')};Object.values(panes).forEach(p=>p.init());
window.tx=tx;window.setPane=p=>Object.entries(panes).forEach(([k,v])=>v.hasFocus=k===p);
window.changes=[];document.querySelector('#preset').addEventListener('change',e=>{window.changes.push({value:e.target.value,trusted:e.isTrusted});e.target.value=''});
setTimeout(()=>window.ready=true,0);
`,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const b=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
try{
 const p=await b.newPage();const errors=[];p.on('pageerror',e=>errors.push(e.message))
 await p.setContent('<select id="preset"><option value="" disabled selected>Preset</option><option value="first">First</option><option value="last">Last</option></select><input id="custom"><textarea id="draft"></textarea><textarea id="terminal" class="xterm-helper-textarea"></textarea>')
 await p.addScriptTag({content:rjs});await p.addScriptTag({content:code});await p.waitForFunction(()=>window.ready)
 const results={}
 for(const protocol of ['serial','ssh']){
  await p.evaluate(k=>{window.setPane(k);window.tx.serial=[];window.tx.ssh=[];window.changes=[]},protocol)
  await p.locator('#preset').focus();await p.keyboard.press('Home');await p.keyboard.press('End')
  const form=await p.evaluate(()=>({changes:window.changes,tx:window.tx}))
  const expected=protocol==='serial'?[[27,91,72],[27,91,70]]:[[27,79,72],[27,79,70]]
  assert.deepEqual(form.changes,[{value:'first',trusted:true},{value:'last',trusted:true}])
  assert.deepEqual(form.tx[protocol],process.env.EXPECT_OLD_SELECT_LEAK?expected:[])
  assert.deepEqual(form.tx[protocol==='serial'?'ssh':'serial'],[])
  await p.evaluate(()=>{window.tx.serial=[];window.tx.ssh=[]})
  await p.locator('#custom').focus();await p.keyboard.press('Home');await p.keyboard.press('End')
  assert.deepEqual(await p.evaluate(k=>window.tx[k],protocol),[])
  await p.locator('#draft').focus();await p.keyboard.press('Home');await p.keyboard.press('End')
  assert.deepEqual(await p.evaluate(k=>window.tx[k],protocol),[])
  await p.locator('#terminal').focus();await p.keyboard.press('Home');await p.keyboard.press('End')
  const terminal=await p.evaluate(()=>window.tx)
  assert.deepEqual(terminal[protocol],expected)
  assert.deepEqual(terminal[protocol==='serial'?'ssh':'serial'],[])
  results[protocol]={form,terminal}
 }
 assert.deepEqual(errors,[])
 console.log(JSON.stringify({pass:true,oldLeak:!!process.env.EXPECT_OLD_SELECT_LEAK,results,errors}))
}finally{await b.close()}
