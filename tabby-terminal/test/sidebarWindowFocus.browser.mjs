// The Electron host-window focus event is simulated at its real observable
// boundary. All subsequent focus, clipboard, keyboard and xterm I/O are real.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
const root=new URL('../../',import.meta.url)
const read=p=>readFileSync(new URL(p,root),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const plain=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
const x=ast('tabby-terminal/src/frontends/xtermFrontend.ts')
const focus=cls(x,'XTermFrontend').members.find(m=>m.name?.getText(x)==='focus').getText(x)
const app=ast('tabby-core/src/services/app.service.ts')
const onWindowFocus=cls(app,'AppService').members.find(ts.isConstructorDeclaration).body.statements.find(s=>s.getText(app).includes('hostWindow.windowFocused$.subscribe')).getText(app)
const base=ast('tabby-terminal/src/api/baseTerminalTab.component.ts')
const onFocused=cls(base,'BaseTerminalTabComponent').members.find(m=>m.name?.getText(base)==='ngOnInit').body.statements.find(s=>s.getText(base).includes('this.focused$.subscribe')).getText(base)
const tree=read('tabby-core/src/components/profileTree.component.pug');assert.match(tree,/input\.form-control\.form-control-sm\.mb-1\([\s\S]*?type='text'[\s\S]*?\[placeholder\]='"Search sessions"\|translate'/)
const html=`<html><head><style>profile-tree,ssh-tab{display:block} .xterm{position:relative;user-select:none}.xterm-screen{position:relative}.xterm-helper-textarea{position:absolute;opacity:0;left:0;top:0;width:1px;height:1px}.xterm-rows{position:absolute}</style></head><body>
<profile-tree><input type="text" placeholder="Search sessions"></profile-tree><div class="workspace-address-form"><input id="address"></div><div class="quickbar-group-filter"><input id="quick"></div><ngb-modal-window><input id="modal"></ngb-modal-window>
<ssh-tab id="pane-A"><div id="term-A" style="height:180px;width:600px"></div></ssh-tab><ssh-tab id="pane-B"><div id="term-B" style="height:180px;width:600px"></div></ssh-tab><script src="/bundle.js"></script></body></html>`
const entry=`import {Terminal} from '@xterm/xterm';import {Subject} from 'rxjs';
${plain('class XTermFrontend{'+focus+'} class Pane{init(){'+onFocused+'}} class Application{init(hostWindow){'+onWindowFocus+'}}')}
window.events=[];window.tx=[];window.panes={};const app=new Application();const hostWindow={windowFocused$:new Subject()};app.init(hostWindow);
for(const id of ['A','B']){const term=new Terminal({cols:50,rows:8});const root=document.querySelector('#term-'+id);term.open(root);const f=new XTermFrontend();f.element=root;f.xterm=term;const p=new Pane();p.focused$=new Subject();p.configure=()=>{};p.frontend=f;p.init();panes[id]={term,f,p};term.onData(s=>tx.push({pane:id,bytes:[...new TextEncoder().encode(s)]}));root.addEventListener('click',()=>window.switchPane(id));}
window.switchPane=id=>{app._activeTab={emitFocused(){panes[id].p.focused$.next()}};app._activeTab.emitFocused()};window.triggerWindowFocus=()=>hostWindow.windowFocused$.next();switchPane('A');
for(const type of ['focusin','focusout','keydown','keyup','beforeinput','input','copy'])document.addEventListener(type,e=>events.push({type,target:e.target.tagName,cls:e.target.className,key:e.key,trusted:e.isTrusted,value:e.target.value}),true);window.ready=true;`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(root),sourcefile:'sidebar-window-focus-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else res.end(html)})
await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']});const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready);await page.waitForFunction(()=>document.activeElement===panes.A.term.textarea)
 const input=page.locator('profile-tree input'),noTX=async()=>assert.deepEqual(await page.evaluate(()=>tx),[]),focused=loc=>loc.evaluate(e=>e===document.activeElement),settled=()=>page.waitForTimeout(100),hostFocus=async()=>{await page.evaluate(()=>triggerWindowFocus());await settled()},expectTerminal=id=>page.waitForFunction(id=>document.activeElement===panes[id].term.textarea,id)
 await input.click();await page.keyboard.insertText('RC24_FORM');await page.keyboard.press('Control+a');await page.keyboard.press('Control+c');await settled();assert.equal(await input.inputValue(),'RC24_FORM');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'RC24_FORM');assert.equal(await focused(input),true);await noTX()
 await hostFocus();assert.equal(await focused(input),true,'host focus stole local editing');assert.deepEqual(await input.evaluate(e=>[e.selectionStart,e.selectionEnd]),[0,9]);await page.keyboard.press('Backspace');assert.equal(await input.inputValue(),'');await noTX();assert.equal(await page.evaluate(()=>events.some(e=>e.type==='copy'&&e.target==='INPUT'&&e.trusted)),true);assert.equal(await page.evaluate(()=>events.some(e=>e.type==='keydown'&&e.key==='Backspace'&&e.target==='INPUT'&&e.trusted)),true)
 // If a focus callback is queued before the local editor acquires focus, the
 // delayed frontend must re-check owner at execution (programmatic ordering).
 await page.evaluate(()=>{panes.A.term.focus();triggerWindowFocus();document.querySelector('profile-tree input').focus()});await settled();assert.equal(await focused(input),true);await page.keyboard.insertText('queued');assert.equal(await input.inputValue(),'queued');await noTX()
 // Existing externally-owned local controls and local modal remain native.
 for(const id of ['address','quick','modal']){const loc=page.locator('#'+id);await loc.click();await hostFocus();assert.equal(await focused(loc),true);await page.keyboard.insertText(id);assert.equal(await loc.inputValue(),id);await noTX()}
 // An actual terminal click intentionally changes focus and ordinary input.
 await input.click();await page.locator('#pane-B .xterm-screen').click();await expectTerminal('B');await page.keyboard.press('z');assert.deepEqual(await page.evaluate(()=>tx),[{pane:'B',bytes:[122]}]);await page.evaluate(()=>tx.splice(0));await input.click();await page.locator('#pane-A .xterm-screen').click();await expectTerminal('A');await page.keyboard.press('q');assert.deepEqual(await page.evaluate(()=>tx),[{pane:'A',bytes:[113]}]);await page.evaluate(()=>tx.splice(0));
 // No stale hidden/detached editor may hold the terminal focus lease.
 await input.click();await page.evaluate(()=>document.querySelector('profile-tree').style.display='none');await hostFocus();await expectTerminal('A');await page.evaluate(()=>{document.querySelector('profile-tree').style.display='block';document.querySelector('profile-tree input').focus();triggerWindowFocus();document.querySelector('profile-tree').remove()});await settled();await expectTerminal('A');await noTX();assert.deepEqual(errors,[])
 console.log(JSON.stringify({actualXterm:true,exactAppWindowFocusCallback:true,simulatedHostWindowFocus:true,trustedLocalCopy:true,exactClipboard:'RC24_FORM',localSelectionPreserved:true,trustedLocalBackspace:true,localNoTX:true,queuedOwnerRevalidated:true,existingAddressQuickbarModalPreserved:true,explicitPaneB:[122],explicitPaneA:[113],hiddenAndDetachedEditorReleased:true,errors}))
}finally{await browser?.close();await new Promise(r=>server.close(r))}
