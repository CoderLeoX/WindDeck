// Cross-feature gate: production RX reader, search panel, log preview and writer
// share one real xterm input surface. The browser-to-Node adapter carries
// deterministic synthetic RX into the actual recorder. It never opens a port,
// connects to an external host, or relies on a live user's profile.
// This supplements individual component gates; it is not packaged/physical COM proof.
import assert from 'node:assert/strict'
import {readFileSync,mkdtempSync,rmSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {DailySessionLog,logFilenamePresets} from '../src/recording/dailySessionLog.ts'
import {SerialRecordingController} from '../src/recording/serialRecording.ts'
import {LogTailPreview} from '../src/recording/logTailPreview.ts'
import {fileURLToPath} from 'node:url'
import ts from 'typescript'
import pug from 'pug'
import {build} from 'esbuild'
import {chromium} from 'playwright-core'
import {createServer} from 'node:http'
import {createRequire} from 'node:module'
import * as sass from 'sass'
const base=new URL('../src/components/',import.meta.url)
const read=p=>readFileSync(new URL(p,base),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
const cls=(a,n)=>a.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===n)
const plain=s=>ts.transpileModule(s,{compilerOptions:{target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const a=ast('searchPanel.component.ts')
const panelClass=cls(a,'SearchPanelComponent').getText(a).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const hs=ast('../../../tabby-core/src/services/hotkeys.service.ts')
const hotkeys=cls(hs,'HotkeysService').getText(hs).replace(/^@Injectable[^\n]+\n/,'').replace('export class','class')
const serialAST=ast('../../../tabby-serial/src/components/serialTab.component.ts')
const hook=cls(serialAST,'SerialTabComponent').members.find(x=>x.name?.getText(serialAST)==='ngOnInit').body.statements.find(x=>x.getText(serialAST).includes('this.hotkeys.hotkey$')).getText(serialAST)
const baseAST=ast('../api/baseTerminalTab.component.ts')
const baseClass=cls(baseAST,'BaseTerminalTabComponent')
const baseHook=baseClass.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(baseAST).includes("case 'ctrl-c'")).getText(baseAST)
const nav=baseClass.members.find(x=>x.name?.getText(baseAST)==='sendNavigationHotkey').getText(baseAST)
const xtermAST=ast('../frontends/xtermFrontend.ts')
const template=pug.render(read('searchPanel.component.pug'))
const panelStyles=sass.compileString(read('searchPanel.component.scss')).css
const require=createRequire(import.meta.url)
const css=['bootstrap/dist/css/bootstrap.min.css','@xterm/xterm/css/xterm.css'].map(m=>readFileSync(require.resolve(m),'utf8')).join('\n')
const termMethods=cls(xtermAST,'XTermFrontend').members.filter(x=>ts.isMethodDeclaration(x)&&['focus','getSearchOptions','wrapSearchResult','findNext','findPrevious','hasPinnedMarks','getPinnedMarkSnapshot','setPinnedMarks','cancelSearch'].includes(x.name.getText(xtermAST))).map(x=>x.getText(xtermAST)).join('\n')
const componentAST=ast('rxRecordView.component.ts')
const componentClass=cls(componentAST,'RxRecordViewComponent').getText(componentAST).replace(/^@Component\([\s\S]*?\n\}\)\s*/,'').replace('export class','class')
const keyGuards=componentAST.statements.filter(n=>ts.isFunctionDeclaration(n)||ts.isVariableStatement(n)).map(n=>n.getText(componentAST)).join('\n')

const rxTemplate=pug.render(read('rxRecordView.component.pug'))
const rxStyles=sass.compileString(read('rxRecordView.component.scss')).css
const dir=mkdtempSync(join(tmpdir(),'wd-union-'))
const before=new Date(2026,11,30,23,59,59),after=new Date(2026,11,31,0,0,1)
const controller=new SerialRecordingController(undefined,(o,n)=>new DailySessionLog(o,n,{now:()=>before,sessionId:'union'}))
assert.ok(controller.start({directory:dir,timestampText:true,timestampFormat:'%v',filenamePattern:logFilenamePresets.find(x=>x.label==='Endpoint + date/time').pattern},'fixture','COM-FAKE'))
controller.append(Buffer.from('EARLY中文🙂\n'+'A'.repeat(65536)+'\nTAIL\n'),false,before);await controller.flush()
const helper=new LogTailPreview(controller)
const state=()=>({path:controller.currentLogPath})
const logSrc=read('logTailPreview.component.ts'),logHtml=pug.render(read('logTailPreview.component.pug'),{doctype:'html'})
const code=ts.transpileModule(logSrc.replace("templateUrl: './logTailPreview.component.pug',",'template:'+JSON.stringify(logHtml)+',standalone:true,imports:[CommonModule],'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016,experimentalDecorators:true}}).outputText
const entry=`
import 'zone.js';import '@angular/localize/init';import '@angular/compiler'
import {Component,Directive,Pipe,Input,Output,EventEmitter,NgZone,inject,HostListener,Inject,ViewChild,ElementRef} from '@angular/core'
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms'
import {bootstrapApplication} from '@angular/platform-browser';import {NgbTooltipModule} from '@ng-bootstrap/ng-bootstrap'
import {Subject,Subscription,filter,debounceTime} from 'rxjs'
import * as ng from '@angular/core';import {RxRecordCapture,findRxRecords} from '../recording/rxRecordTimeline.ts'
import {Terminal} from '@xterm/xterm';import {SearchAddon} from '@xterm/addon-search';import {WebglAddon} from '@xterm/addon-webgl'
import {PinnedMarks} from '../frontends/pinnedMarks.ts';import {PINNED_MARK_PALETTE,wholeWordMarkPattern} from '../frontends/literalMarkPattern.ts'
const process={platform:'win32'},deprecate=f=>f,HotkeyProvider=class{},Platform={Windows:'windows',Web:'web'}
const WHEEL_EVENT_INTERVAL_MS=250,HANDLED_EVENT_NAMES=['keydown','keyup','wheel','mouseup','auxclick']
const require=()=>''
${plain(read('../../../tabby-core/src/services/hotkeys.util.ts').replace(/export /g,'')+hotkeys)}
class NotificationsService{};class TranslateService{};class ConfigService{}
const config={ready$:{toPromise:()=>Promise.resolve()},enabledServices:s=>s,store:{hotkeys:{home:['Home'],end:['End'],'ctrl-c':['Ctrl-C']},terminal:{searchOptions:{}}},save(){}}
const peerTX=[],terminalTX=[];const hk=new HotkeysService({run:f=>f()},config,[{provide:()=>[]}],{platform:'windows'})
${plain('class SerialAdapter{'+nav+' init(){'+hook+';'+baseHook+'}}')}
class MarkFrontend {
 constructor(id,host){this.id=id;this.element=host;this.xterm=new Terminal({cols:40,rows:8,scrollback:2500,allowProposedApi:true});this.xterm.open(host);this.search=new SearchAddon();this.xterm.loadAddon(this.search);this.searchResults=new Subject();this.searchResults$=this.searchResults;this.pinnedMarkResults=new Subject();this.pinnedMarkResults$=this.pinnedMarkResults;this.searchState={resultCount:0};this.search.onDidChangeResults(s=>{this.searchState=s;this.searchResults.next(s)});this.xterm.onData(s=>terminalTX.push({id,bytes:[...new TextEncoder().encode(s)]}))}
 getSelection(){return this.xterm.getSelection()}
 clearSelection(){this.xterm.clearSelection()}
 write(s){return new Promise(r=>this.xterm.write(s,r))}
 marks(){return (this.pinnedMarks?.marks??[]).map(m=>({id:m.marker.id,row:m.marker.line,x:m.x,width:m.width,color:m.color,disposed:m.decoration.isDisposed||m.marker.isDisposed}))}
 close(){this.setPinnedMarks(null);this.xterm.dispose();this.searchResults.complete();this.pinnedMarkResults.complete()}
 ${plain('class Proto{'+termMethods+'}').replace(/^class Proto\s*\{/, '').trim().replace(/\}\s*$/, '')}
}
const peer=Object.assign(new SerialAdapter(),{hotkeys:hk,hasFocus:true,subscribeUntilDestroyed(o,f){o.subscribe(f)},logBrowseMode:false,frontendIsReady:false,frontend:{getSelection:()=>''},forEachFocusedTerminalPane(f){f(this)},sendInput(s){peerTX.push(...new TextEncoder().encode(s))}});peer.init()
class Translate{transform(v){return v}};Pipe({name:'translate',standalone:true})(Translate)
class Fast{};Input()(Fast.prototype,'fastHtmlBind');Directive({selector:'[fastHtmlBind]',standalone:true})(Fast)
${plain(panelClass)}
SearchPanelComponent.ctorParameters=()=>[{type:NotificationsService},{type:TranslateService},{type:ConfigService},{type:NgZone}]
Component({selector:'search-panel',standalone:true,imports:[CommonModule,FormsModule,Translate,Fast,NgbTooltipModule],template:${JSON.stringify(template)},styles:[${JSON.stringify(panelStyles)}]})(SearchPanelComponent)
${plain(keyGuards+"\n"+componentClass)}
RxRecordViewComponent.ctorParameters=()=>[{type:NgZone},{type:ElementRef}]
Component({selector:'rx-record-view',standalone:true,imports:[CommonModule],template:${JSON.stringify(rxTemplate)},styles:[${JSON.stringify(rxStyles)}]})(RxRecordViewComponent)
const request=async(action)=>{const r=await fetch('/api/'+action);if(!r.ok)throw Error(await r.text());return r.json()};
class ProxyPreview {
 constructor(recording){this.recording=recording;this.opening=false;this.error=null}
 get available(){return this.recording.path?.endsWith('.log')===true}
 get result(){return this.snapshot?.path===this.recording.path?this.snapshot:undefined}
 close(){this.snapshot=null;this.closed=true}
 async read(action,paging=false){this.opening=true;const old=this.result;try{const d=await request(action);if(!this.closed){this.recording.path=d.path;if(paging&&old&&d.result?.anchor?.path===old.anchor.path&&d.result.anchor.size===old.anchor.size)d.result.anchor=old.anchor;this.snapshot=d.result;this.error=d.error;return d.scanProgress}}finally{this.opening=false}}
 async refresh(){if(this.opening)return;this.snapshot=undefined;await this.read('preview')}
 async page(direction){const s=this.result;if(!s||this.opening)return;const n=direction==='older'?s.page+1:direction==='newer'?s.page-1:0;if(n<0||n>s.lastPage||n===s.page)return;await this.read('page/'+direction,true)}
 canJump(value,anchor){const s=this.result,n=Number(value)-1;return !!s&&s.anchor===anchor&&!this.opening&&/^[1-9][0-9]{0,15}$/.test(value)&&Number.isSafeInteger(n)&&n>=0&&n<=s.lastPage&&n!==s.page}
 async jump(value,anchor){if(this.canJump(value,anchor))await this.read('jump/'+value,true)}
 canScan(direction,query,anchor){const s=this.result;return !!s&&s.anchor===anchor&&!this.opening&&findHelper.validLogTailQuery(query)&&(direction==='older'?s.page<s.lastPage:direction==='newer'&&s.page>0)}
 async scan(direction,query,matchCase,anchor){if(this.canScan(direction,query,anchor))return this.read('scan/'+direction+'/'+Number(matchCase)+'/'+encodeURIComponent(query),true)}

}
const findHelper={};new Function('exports',${JSON.stringify(ts.transpileModule(read('../recording/logTailFind.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2016}}).outputText)})(findHelper);
const exp={};new Function('require','exports','CommonModule',${JSON.stringify(code)})(k=>k==='@angular/core'?ng:k.endsWith('logTailFind')?findHelper:{LogTailPreview:ProxyPreview},exp,CommonModule);
const {LogTailPreviewComponent}=exp;

class Fixture{constructor(){this.rx={hasFocus:true,session:{receivedOutput$:new Subject()},sessionChanged$:new Subject()};this.recording={path:null};request('state').then(s=>Object.assign(this.recording,s));window.fixture=this;this.rxOpen=true;this.logOpen=true;this.visible=false;this.active='A';this.zone=inject(NgZone);window.peerTX=peerTX;window.terminalTX=terminalTX;window.closeCalls=0;window.injectRX=async(data)=>{this.rx.session.receivedOutput$.next({data:new TextEncoder().encode(data),receivedAt:Date.now(),omittedPrefixBytes:0});await this.a.write(data);await request("ingest/"+encodeURIComponent(data))};window.reconnectRx=()=>{this.zone.run(()=>{const old=this.rx.session;this.rx.session=null;this.rx.sessionChanged$.next(null);this.rx.session={receivedOutput$:new Subject()};this.rx.sessionChanged$.next(this.rx.session);old.receivedOutput$.next({data:new TextEncoder().encode('OLD GENERATION\\n'),receivedAt:Date.now(),omittedPrefixBytes:0})})};window.reopen=()=>this.zone.run(()=>this.visible=true)}
 ngAfterViewInit(){this.a=new MarkFrontend('A',document.querySelector('#a'));this.b=new MarkFrontend('B',document.querySelector('#b'));window.a=this.a;window.b=this.b;window.switchPane=id=>this.zone.run(()=>{this.active=id;this.frontend=id==='A'?this.a:this.b});window.queuedFocus=()=>this.frontend.focus();window.replaceA=()=>this.zone.run(()=>{this.a.close();document.querySelector('#a').replaceChildren();this.a=new MarkFrontend('A2',document.querySelector('#a'));window.a=this.a;this.frontend=this.a;this.active='A'});setTimeout(()=>this.zone.run(()=>{this.frontend=this.a;this.rx.frontend=this.a;this.visible=true;window.ready=true}))}
 close(){window.closeCalls++;this.frontend.cancelSearch();this.visible=false}
}
Component({selector:'fixture',standalone:true,imports:[CommonModule,SearchPanelComponent,RxRecordViewComponent,LogTailPreviewComponent],template:${JSON.stringify('<search-panel *ngIf="visible && frontend" [frontend]="frontend" (close)="close()"></search-panel><rx-record-view *ngIf="rxOpen" [tab]="rx" (close)="rxOpen=false"></rx-record-view><log-tail-preview *ngIf="logOpen" [recording]="recording"></log-tail-preview><div id="a" [hidden]="active!==\'A\'" style="width:800px;height:220px"></div><div id="b" [hidden]="active!==\'B\'" style="width:800px;height:220px"></div>')}})(Fixture)
bootstrapApplication(Fixture,{providers:[{provide:NotificationsService,useValue:{notice(){}}},{provide:TranslateService,useValue:{instant:x=>x}},{provide:ConfigService,useValue:config}]}).then(app=>window.app=app).catch(console.error)
window.WebglAddon=WebglAddon
`
const bundle=await build({stdin:{contents:entry,resolveDir:fileURLToPath(base),sourcefile:'mark-focus-fixture.js'},bundle:true,platform:'browser',format:'iife',write:false})
const html='<html><head><style>'+css+'</style></head><body><fixture></fixture><script src="/fixture.js"></script></body></html>'
const server=createServer(async(req,res)=>{if(req.url.startsWith("/api/")){try{let scanProgress;if(req.url.startsWith("/api/ingest/")){controller.append(Buffer.from(decodeURIComponent(req.url.slice("/api/ingest/".length))),false,before);await controller.flush()}if(req.url==="/api/rotate"){controller.append(Buffer.from("AFTER MIDNIGHT\n"),false,after);await controller.flush()}if(req.url==="/api/preview")await helper.refresh();if(req.url.startsWith("/api/scan/")){const [direction,caseFlag,encoded]=req.url.slice("/api/scan/".length).split("/");scanProgress=await helper.scan(direction,decodeURIComponent(encoded),caseFlag==="1",helper.result?.anchor)}res.setHeader("Content-Type","application/json");res.end(JSON.stringify({...state(),result:helper.result,error:helper.error,scanProgress}));return}catch(e){res.statusCode=500;res.end(String(e));return}}if(req.url==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents)}else{res.setHeader('Content-Type','text/html');res.end(html)}})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_EXECUTABLE,headless:true,args:['--no-sandbox','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader']})
 const page=await browser.newPage(),errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE',e.message)});page.on('console',m=>{if(m.type()==="error"){errors.push(m.text());console.error(m.text())}})
 await page.goto('http://127.0.0.1:'+server.address().port);await page.waitForFunction(()=>window.ready,{},{timeout:5000})
 const noTX=async()=>assert.deepEqual(await page.evaluate(()=>({peer:window.peerTX,term:window.terminalTX})),{peer:[],term:[]})
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])

 await page.evaluate(()=>{return window.injectRX('WARN A中文\r\n')})
 const rx=page.locator('rx-record-view'),search=page.locator('search-panel'),log=page.locator('log-tail-preview')
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only timestamped RX records"]').value.includes('WARN A中文'))
 await rx.getByRole('button',{name:'Cycle RX timestamp format'}).click()
 const format=await rx.getByRole('button',{name:'Cycle RX timestamp format'}).textContent()
 await rx.getByRole('button',{name:'Copy records',exact:true}).click()
 assert.ok((await page.evaluate(()=>navigator.clipboard.readText())).includes('WARN A中文'))
 await search.locator('.search-input').fill('WARN');await page.waitForTimeout(350)
 assert.equal(await page.evaluate(()=>a.searchState.resultCount),1)
 await log.getByRole('button',{name:'Preview latest text log'}).click()
 const area=log.getByRole('textbox',{name:'Read-only text log preview'})
 await area.waitFor();await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only text log preview"]').value.includes('TAIL'))
 await log.getByRole('button',{name:'Find in snapshot'}).click()
 await log.getByRole('textbox',{name:'Find literal in log snapshot'}).fill('EARLY中文')
 await log.getByRole('button',{name:'Scan earlier'}).click()
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only text log preview"]').value.includes('EARLY中文'))
 await rx.getByRole('button',{name:'Copy records',exact:true}).focus()
 await page.keyboard.down('Enter');await log.getByRole('textbox',{name:'Find literal in log snapshot'}).focus();await page.keyboard.down('Enter');await page.keyboard.up('Enter')
 await noTX()
 await page.evaluate(()=>window.reconnectRx());await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only timestamped RX records"]').value==='')
 await page.evaluate(()=>window.injectRX('NEW GENERATION\r\n'));await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only timestamped RX records"]').value.includes('NEW GENERATION'))
 assert.equal(await rx.getByRole('button',{name:'Cycle RX timestamp format'}).textContent(),format)
 await page.evaluate(async()=>{const r=await fetch('/api/rotate');Object.assign(window.fixture.recording,await r.json())})
 await page.waitForTimeout(250);await log.getByRole('button',{name:'Refresh preview'}).click()
 await page.waitForFunction(()=>document.querySelector('textarea[aria-label="Read-only text log preview"]').value==='AFTER MIDNIGHT\n')
 await noTX();assert.deepEqual(errors,[])
 await log.getByRole('button',{name:'Find in snapshot'}).click()
 const logFind=log.getByRole('textbox',{name:'Find literal in log snapshot'})
 await logFind.focus();await page.keyboard.down('x')
 await search.locator('.search-input').focus();await page.keyboard.down('x')
 await page.evaluate(()=>a.xterm.focus());await page.keyboard.down('x');await page.keyboard.up('x');await noTX()
 await page.keyboard.press('q')
 assert.deepEqual(await page.evaluate(()=>window.terminalTX),[{id:'A',bytes:[113]}])
 assert.deepEqual(await page.evaluate(()=>window.peerTX),[])
 const done=await controller.stop();assert.equal(done.state,'closed')
 const expected=Buffer.from('EARLY中文🙂\n'+'A'.repeat(65536)+'\nTAIL\n'+'WARN A中文\r\n'+'NEW GENERATION\r\n'+'AFTER MIDNIGHT\n')
 assert.equal(done.writtenRawBytes,expected.length)
 const names=readdirSync(dir).sort()
 assert.deepEqual(names,[
    'COM-FAKE_2026-12-30_23-59-59-union-0001.log',
    'COM-FAKE_2026-12-30_23-59-59-union-0001.raw',
    'COM-FAKE_2026-12-31_00-00-01-union-0002.log',
    'COM-FAKE_2026-12-31_00-00-01-union-0002.raw',
 ])
 const concat=ext=>Buffer.concat(names.filter(n=>n.endsWith(ext)).map(n=>readFileSync(join(dir,n))))
 assert.deepEqual(concat('.raw'),expected);assert.deepEqual(concat('.log'),expected)
 const sha=createHash('sha256').update(expected).digest('hex')

 console.log(JSON.stringify({pass:true,samePane:true,rxModeCopy:true,search:true,logCrossPage:true,reconnect:true,midnight:true,heldAcrossToolsZeroTX:true,freshTerminalTX:[113],writerExactByteCount:true,rawTextSHA256:sha,writerBytes:expected.length,errors:0}))
}finally{await browser?.close();await new Promise(r=>server.close(r));await controller.stop();rmSync(dir,{recursive:true,force:true})}
