// Real Chromium, production modal/HotkeysService/command and real NgbModal.
// App/tab/SSH/serial transports are synthetic adapters; no external connection.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import pug from 'pug'
import * as sass from 'sass'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { createServer } from 'node:http'
const base=new URL('../src/components/',import.meta.url)
const read=file=>readFileSync(new URL(file,base),'utf8')
const syntax=file=>ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true)
const cls=(ast,name)=>ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===name)
const plain=text=>ts.transpileModule(text,{compilerOptions:{target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const ast=syntax('openSessionFinderModal.component.ts')
const modalMethods=ast.statements.filter(ts.isFunctionDeclaration).map(x=>x.getText(ast).replace(/^export /,'')).join('\n')
const modalClass=cls(ast,'OpenSessionFinderModalComponent').getText(ast).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const cmdAST=syntax('../commands.ts')
const command='class Command { '+cls(cmdAST,'CoreCommandProvider').members.find(x=>x.name?.getText(cmdAST)==='findOpenSessions').getText(cmdAST)+' }'
const appAST=syntax('appRoot.component.ts')
const menuAction=cls(appAST,'AppRootComponent').members.find(x=>x.name?.getText(appAST)==='runWorkspaceAction').getText(appAST)
const treeAST=syntax('profileTree.component.ts')
const treeActions=cls(treeAST,'ProfileTreeComponent').members.filter(x=>['canFindOpenSessions','findOpenSessions'].includes(x.name?.getText(treeAST))).map(x=>x.getText(treeAST)).join('\n')
const s=syntax('../services/hotkeys.service.ts')
const hotkeys=cls(s,'HotkeysService').getText(s).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const util=read('../services/hotkeys.util.ts').replace(/export /g,'')
const proto=(file,cl)=>{const a=syntax(file);return cls(a,cl).members.find(x=>x.name?.getText(a)==='ngOnInit').body.statements.find(x=>x.getText(a).includes('this.hotkeys.hotkey$')).getText(a)}
const ssh=proto('../../../tabby-ssh/src/components/sshTab.component.ts','SSHTabComponent')
const serial=proto('../../../tabby-serial/src/components/serialTab.component.ts','SerialTabComponent')
const modalTemplate=pug.render(read('openSessionFinderModal.component.pug'))
const modalCSS=sass.compileString(read('openSessionFinderModal.component.scss')).css
const appPug=read('appRoot.component.pug').split('\n')
const start=appPug.findIndex(x=>x.includes("nav.workspace-menubar"))
const end=appPug.findIndex((x,i)=>i>start+1&&x.startsWith('    .workspace-menu('))
assert.ok(start>=0&&end>start)
const menuTemplate=pug.render(appPug.slice(start,end).join('\n'))
const tabStart=appPug.findIndex(x=>x.includes('button.btn.btn-secondary.btn-tab-bar.workspace-tab-finder'))
const tabIndent=appPug[tabStart].match(/^\s*/)[0].length
const tabEnd=appPug.findIndex((x,i)=>i>tabStart&&x.startsWith(' '.repeat(tabIndent)+'button.btn')&&!x.includes('workspace-tab-finder'))
assert.ok(tabStart>=0&&tabEnd>tabStart)
const tabFinderButton=pug.render(appPug.slice(tabStart,tabEnd).map(x=>x.slice(tabIndent)).join('\n'))

const treePug=read('profileTree.component.pug').split('\n')
const findIndex=treePug.findIndex(x=>x.includes('button.btn.btn-sm.btn-link.open-session-finder'))
const indent=treePug[findIndex].match(/^\s*/)[0].length
let next=findIndex+1
while(next<treePug.length&&treePug[next].match(/^\s*/)[0].length>indent)next++
// Pug's closing ')' has the same indent, then icon is more indented.
while(next<treePug.length&&(treePug[next].trim()===')'||treePug[next].match(/^\s*/)[0].length>indent)) next++
const treeButton=pug.render(treePug.slice(findIndex,next).map(x=>x.slice(indent)).join('\n'))
const entry=`
import 'zone.js'
import '@angular/localize/init'
import '@angular/compiler'
import { Component, Pipe, Input, ViewChild, HostListener, Inject, ElementRef, NgZone, EventEmitter, inject } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { bootstrapApplication } from '@angular/platform-browser'
import { NgbModule, NgbModal, NgbActiveModal, NgbDropdownModule } from '@ng-bootstrap/ng-bootstrap'
import { Subject, filter, firstValueFrom } from 'rxjs'
import { getOpenSessions,filterOpenSessionEntries,selectOpenSession } from './profileTreeOpenSessions.ts'
import { profileTreeEndpoint } from './profileTreeSearch.ts'
const process={platform:'win32'}, deprecate=f=>f, HotkeyProvider=class{}, Platform={Web:'web',Windows:'windows'}
const WHEEL_EVENT_INTERVAL_MS=250, HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
${plain(util+hotkeys)}
class AppService {}
class TranslateService {}
class SplitTabComponent{
    constructor(...tabs){this.tabs=tabs;this.focused=tabs[0];this.id='split'}
    getAllTabs(){return this.tabs}
    getFocusedTab(){return this.focused}
    focus(tab){this.focused=tab;focusTerminal()}
}
const translate={instant:x=>x}
const t=(id,title,name,type,options)=>({id,displayTitle:title,profile:{name,type,options}})
const a=t('a','Same','BuilderA','ssh',{host:'build-a.invalid',port:2222,get password(){throw Error('credential read')}})
const b=t('b','Same','BuilderB','ssh',{host:'build-b.invalid',port:22})
const c=t('c','Board','Board','serial',{port:'com47'})
const d=t('d','Extra','Malformed','ssh',{host:'user:secret@server',port:22})
const split=new SplitTabComponent(a,c)
const app={tabs:[split,b,d,{id:'settings',displayTitle:'Settings'}],activeTab:b,selected:[],selectTab(root){this.activeTab=root;this.selected.push(root.id);focusTerminal()}}
const focused=()=>app.activeTab instanceof SplitTabComponent?app.activeTab.focused:app.activeTab
function focusTerminal(){document.getElementById('term')?.focus()}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End']},commandBlacklist:[]}}
const hotkeyService=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:Platform.Windows})
class SSHFixture{init(){${ssh}}}
class SerialFixture{init(){${serial}}}
const tx={a:[],b:[],c:[],d:[]}
for(const [leaf,Clazz] of [[a,SSHFixture],[b,SSHFixture],[c,SerialFixture],[d,SSHFixture]]){
    const peer=new Clazz()
    Object.defineProperty(peer,'hasFocus',{get:()=>focused()===leaf})
    Object.assign(peer,{hotkeys:hotkeyService,subscribeUntilDestroyed(o,f){o.subscribe(f)},sendNavigationHotkey(s){tx[leaf.id].push(...new TextEncoder().encode(s))}})
    peer.init()
}
class Translate {transform(v){return v}}
Pipe({name:'translate',standalone:true})(Translate)
${plain(modalMethods+'\n'+modalClass)}
OpenSessionFinderModalComponent.ctorParameters=()=>[{type:AppService},{type:TranslateService},{type:NgbActiveModal}]
Component({selector:'open-session-finder-modal',standalone:true,imports:[CommonModule,FormsModule,Translate],template:${JSON.stringify(modalTemplate)},styles:[${JSON.stringify(modalCSS)}]})(OpenSessionFinderModalComponent)
${plain(command)}
${plain('class Entry { '+menuAction+'\n'+treeActions+' }')}
class Fixture extends Entry{
    constructor(){
        super();this.app=app;this.config=config;this.showWorkbench=true;this.isWindowsProfileTree=true
        this.profileTreeDestroyed=false;this.focus=false;this.sidebar=true;this.connections=0
        this.cmd=Object.assign(new Command(),{hostApp:{platform:Platform.Windows},app,translate,hotkeys:hotkeyService,ngbModal:inject(NgbModal)})
        this.commands={getActiveContexts:()=>[{}],getCommandsWithContexts:async()=>[{id:'core:find-open-sessions',run:()=>this.cmd.findOpenSessions()}],run:async(id)=>{if(id==='core:find-open-sessions')await this.cmd.findOpenSessions()}}
        window.snapshot=()=>({active:focused().id,selected:[...app.selected],tx,connections:this.connections,focus:this.focus,sidebar:this.sidebar,
            open:this.cmd.findingOpenSessions,hotkeys:hotkeyService.isEnabled(),focusElement:document.activeElement?.id??'',query:document.querySelector('open-session-finder-modal input')?.value??null})
        const zone=inject(NgZone)
        window.toggleFocus=()=>zone.run(()=>{this.focus=true;this.sidebar=false})
        window.removeC=()=>zone.run(()=>{const replace=t('new','Board','Board','serial',{port:'com47'});split.tabs=[a,replace]})
        window.restoreC=()=>zone.run(()=>{split.tabs=[a,c]})
        window.resetTX=()=>Object.values(tx).forEach(x=>x.splice(0))
        const originalTabs=[...app.tabs]
        window.setFinderGuard=mode=>zone.run(()=>{
            app.tabs=mode==='empty'?[]:[...originalTabs]
            config.store.commandBlacklist=mode==='blacklisted'?['core:find-open-sessions']:[]
        })
    }
    hasProtocol(){return true}
    canCreateWorkspaceProtocol(){return true}
    openProtocol(){this.connections++}
    openProfileManager(){this.connections++}
    newWorkspaceSession(){this.connections++}
}
Component({selector:'test-finder',standalone:true,imports:[CommonModule,FormsModule,Translate,NgbModule,NgbDropdownModule],
    template:
    ${JSON.stringify(menuTemplate)}+${JSON.stringify(tabFinderButton)}+'<aside *ngIf="sidebar">'+${JSON.stringify(treeButton)}+'</aside><textarea id="term" class="xterm-helper-textarea" aria-label="Terminal"></textarea>'})(Fixture)
bootstrapApplication(Fixture,{providers:[{provide:AppService,useValue:app},{provide:TranslateService,useValue:translate}]}).then(()=>{window.ready=true}).catch(e=>{window.fixtureError=String(e.stack??e);console.error(e)})
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'open-session-finder-fixture.js'},bundle:true,
    platform:'browser',format:'iife',write:false,define:{'process.env.NODE_ENV':'"development"'}})
const bootstrap=readFileSync(new URL('../../node_modules/bootstrap/dist/css/bootstrap.min.css',import.meta.url),'utf8')
const html=`<!doctype html><html><head><style>${bootstrap}
body{background:#17212c;color:#dce4ec}.workspace-menubar{display:flex;background:#465261}aside{height:40px}#term{width:100%;height:100px} .modal-content{color:#1e2530}</style></head><body><test-finder></test-finder><script src="/fixture.js"></script></body></html>`
const server=createServer((req,res)=>{if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser
try{
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox']})
    const page=await browser.newPage({viewport:{width:800,height:600}})
    const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE:',e.message)});page.on('console',m=>{if(m.type()==='error')console.error('CONSOLE:',m.text())})
    await page.goto('http://127.0.0.1:'+server.address().port)
    await page.waitForFunction(()=>window.ready||window.fixtureError)
    assert.equal(await page.evaluate(()=>window.fixtureError),undefined)
    const snap=()=>page.evaluate(()=>window.snapshot())
    const rows=page.locator('.open-finder-row'), input=page.locator('open-session-finder-modal input')
    const menu=async()=>{await page.getByRole('button',{name:'Session',exact:true}).click();await page.locator('nav').getByRole('button',{name:'Find open sessions',exact:true}).click();await input.waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search open sessions')}
    const closed=async()=>{await input.waitFor({state:'detached'});await page.waitForFunction(()=>!window.snapshot().open&&window.snapshot().hotkeys)}
    const tabFinder=page.locator('.workspace-tab-finder')
    assert.equal(await tabFinder.isEnabled(),true)
    await page.evaluate(()=>window.setFinderGuard('empty'));assert.equal(await tabFinder.isDisabled(),true)
    await page.evaluate(()=>window.setFinderGuard('blacklisted'));assert.equal(await tabFinder.isDisabled(),true)
    await page.evaluate(()=>window.setFinderGuard(''));assert.equal(await tabFinder.isEnabled(),true)
    await tabFinder.focus();await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90})
    assert.deepEqual((await snap()).tx,{a:[],b:[],c:[],d:[]})
    await page.keyboard.press('Enter');await input.waitFor();await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='Search open sessions')
    await page.keyboard.press('ArrowDown');assert.equal(await rows.first().evaluate(el=>el===document.activeElement),true)
    await page.keyboard.press('ArrowDown');assert.equal(await rows.nth(1).evaluate(el=>el===document.activeElement),true)
    await page.keyboard.press('ArrowUp');assert.equal(await rows.first().evaluate(el=>el===document.activeElement),true)
    await page.keyboard.press('ArrowUp');assert.equal(await input.evaluate(el=>el===document.activeElement),true)
    await page.keyboard.press('ArrowUp');assert.equal(await rows.last().evaluate(el=>el===document.activeElement),true)
    await page.keyboard.press('ArrowDown');assert.equal(await input.evaluate(el=>el===document.activeElement),true)
    await input.fill('Same');await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown')
    assert.equal(await rows.nth(1).evaluate(el=>el===document.activeElement),true)
    await page.keyboard.down('Enter');assert.equal((await snap()).open,true)
    await page.keyboard.up('Enter');await closed();assert.equal((await snap()).active,'b')
    assert.deepEqual((await snap()).tx,{a:[],b:[],c:[],d:[]})
    await menu()
    assert.equal(await rows.count(),4);assert.equal((await snap()).hotkeys,false)
    assert.equal(await page.locator('open-session-finder-modal').innerText().then(x=>x.includes('secret')),false)
    await input.fill('Same');await page.keyboard.press('Enter');assert.equal(await rows.count(),2);assert.equal((await snap()).active,'b')
    await page.keyboard.press('Home');await page.keyboard.press('End')
    await rows.first().focus();await page.keyboard.press('Home');await page.keyboard.press('End')
    assert.deepEqual((await snap()).tx,{a:[],b:[],c:[],d:[]})
    await rows.first().click();await closed()
    assert.equal((await snap()).active,'a');assert.equal((await snap()).focusElement,'term')
    await menu();await input.fill('COM47')
    await page.keyboard.down('Enter')
    await page.evaluate(()=>window.removeC());await page.keyboard.up('Enter')
    assert.equal(await rows.count(),1);assert.equal((await snap()).active,'a');assert.equal((await snap()).open,true)
    await page.evaluate(()=>window.restoreC());await page.keyboard.press('Escape');assert.equal((await snap()).query,'')
    await page.keyboard.press('Escape');await closed();assert.equal((await snap()).active,'a')
    await page.locator('.open-session-finder').click();await input.waitFor()
    await input.fill('build-b.invalid');await page.keyboard.down('Enter');assert.equal((await snap()).active,'a')
    await page.keyboard.up('Enter');await closed();assert.equal((await snap()).active,'b')
    await page.evaluate(()=>window.toggleFocus());await page.setViewportSize({width:420,height:320})
    assert.equal(await page.locator('.open-session-finder').count(),0)
    await tabFinder.click();await input.waitFor();await input.fill('COM47')
    const geom=await page.locator('open-session-finder-modal').boundingBox();assert.ok(geom.width<=420)
    await page.waitForTimeout(350)
    await rows.first().focus()
    assert.equal(await rows.first().evaluate(el=>el===document.activeElement),true)
    await page.evaluate(()=>{window.rowEvents=[];for(const name of ['keydown','keyup'])document.addEventListener(name,e=>window.rowEvents.push({type:e.type,key:e.key,trusted:e.isTrusted,exactFocus:document.activeElement===e.target,row:e.target?.classList?.contains('open-finder-row')}),true)})
    await page.keyboard.down('Enter');assert.equal((await snap()).active,'b')
    await page.keyboard.up('Enter');assert.deepEqual(await page.evaluate(()=>window.rowEvents),[{type:'keydown',key:'Enter',trusted:true,exactFocus:true,row:true},{type:'keyup',key:'Enter',trusted:true,exactFocus:true,row:true}]);await closed();assert.equal((await snap()).active,'c');assert.equal((await snap()).focus,true)
    assert.equal((await snap()).connections,0)
    assert.deepEqual((await snap()).tx,{a:[],b:[],c:[],d:[]})
    await page.locator('#term').focus()
    await page.keyboard.press('Home',{delay:90});await page.keyboard.press('End',{delay:90})
    assert.deepEqual((await snap()).tx,{a:[],b:[],c:[27,91,72,27,91,70],d:[]})
    assert.deepEqual(errors,[])
    console.log(JSON.stringify({pass:true,realNgBootstrapModal:true,realAngular:true,viewport:'420x320',result:await snap(),errors}))
}finally{await browser?.close();await new Promise(resolve=>server.close(resolve))}
