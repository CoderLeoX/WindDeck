// Real Angular JIT and Chromium trusted clicks over the production protocol
// CommandProviders and CommandsService menu mapping. The native OS menu UI
// is the sole presentation boundary; real writer/picker/opener run in Node.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import ts from 'typescript'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { SerialRecordingController, normalizeSerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording.ts'
import { ManualRecordingStart } from '../../tabby-terminal/src/recording/manualRecordingStart.ts'
import { CurrentLogOpener } from '../../tabby-terminal/src/recording/currentLogOpener.ts'

const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const directory=mkdtempSync(join(tmpdir(),'winddeck-log-context-'))
const executablePath=process.env.CHROMIUM_EXECUTABLE
assert.ok(executablePath)
const leaves=new Map()
for(const route of ['serial','ssh']){
    const e={recorder:new SerialRecordingController(),settings:normalizeSerialRecordingSettings({timestampText:true}),session:{},generation:undefined,generationId:0,sessionId:1,picks:0,choice:null,opens:[],reveals:[],settingsOpened:0,tx:0}
    e.directory=join(directory,route)
    if(route==='ssh')e.settings.directory=e.directory
    e.starter=new ManualRecordingStart({pickDirectory:async()=>{e.picks++;return e.choice}},()=>e.session?{
        recording:e.recorder,session:e.session,profile:route,endpoint:'test-endpoint',settings:e.settings,
    }:null,s=>{e.settings=s})
    e.opener=new CurrentLogOpener({openPath:async path=>{e.opens.push(path);return ''},showItemInFolder:path=>e.reveals.push(path)},()=>e.recorder)
    leaves.set(route,e)
}
function state(e){
    const r=e.recorder
    if(r.recordingGeneration!==e.generation){e.generation=r.recordingGeneration;e.generationId++}
    return {status:r.status,canStart:r.canStart,needsClose:r.needsClose,isPaused:r.isPaused,canTogglePause:r.canTogglePause,pausedExcludedBytes:r.pausedExcludedBytes,currentLogPath:r.currentLogPath,currentRawLogPath:r.currentRawLogPath,actualDirectory:r.actualDirectory,generationId:e.generationId,sessionId:e.sessionId,picks:e.picks,opens:e.opens,reveals:e.reveals,settingsOpened:e.settingsOpened,tx:e.tx}
}
const transpile=s=>ts.transpileModule(s,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,experimentalDecorators:true}}).outputText
const ast=ts.createSourceFile('commands.service.ts',read('tabby-core/src/services/commands.service.ts'),ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='CommandService')
const method=cls.members.find(x=>x.name?.getText(ast)==='buildContextMenu')
const menuClass=ts.transpileModule('class MenuBuilder { '+method.getText(ast)+' }',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const entry=`
import 'zone.js';import '@angular/compiler';import {Component} from '@angular/core';import {CommonModule} from '@angular/common';import {bootstrapApplication} from '@angular/platform-browser';
const load=(code,modules={})=>{const m={exports:{}};new Function('require','exports','module',code)(k=>{if(!modules[k])throw Error(k);return modules[k]},m.exports,m);return m.exports}
const request=async(route,action)=>{const r=await fetch('/api/'+route+'/'+action);if(!r.ok)throw Error(await r.text());return await r.json()}
const {recordingCommands}=load(${JSON.stringify(transpile(read('tabby-terminal/src/recording/recordingCommands.ts')))})
class ProxyTab {
 constructor(route){this.route=route;this.recording={};this.recordingGeneration=null;this.sessionId=0;this.session=null;this.profile={name:route,id:route};this.recordingAvailable=true;this.recordingClosingTab=false;this.openingCurrentLog=false}
 async go(action){const d=await request(this.route,action);if(this.sessionId!==d.sessionId){this.sessionId=d.sessionId;this.session={}};if(this.generation!==d.generationId){this.generation=d.generationId;this.recording.recordingGeneration={}};Object.assign(this.recording,d);this.recording.pause=()=>this.go('pause');this.recording.resume=()=>this.go('resume');this.canStartRecording=d.canStart;this.data=d;return d}
 async startRecording(){await this.go('start')}
 async stopRecording(){await this.go('stop')}
 async openCurrentLog(){await this.go('open')}
 async revealRawLog(){await this.go('reveal')}
 async openLogDirectory(){await this.go('directory')}
 showRecordingPanel(){return this.go('settings')}
}
class SerialTabComponent extends ProxyTab {constructor(){super('serial')}}
class SSHTabComponent extends ProxyTab {constructor(){super('ssh')}}
const CommandLocation={TabHeaderMenu:'header',TabBodyMenu:'body'}
const shared={'@angular/core':{Injectable:()=>x=>x},'tabby-core':{CommandProvider:class{},CommandLocation,Platform:{Windows:'windows'}},'tabby-terminal':{recordingCommands}}
const {SerialCommandProvider}=load(${JSON.stringify(transpile(read('tabby-serial/src/commands.ts')))},{...shared,'./components/serialTab.component':{SerialTabComponent}})
const {SSHCommandProvider}=load(${JSON.stringify(transpile(read('tabby-ssh/src/commands.ts')))},{...shared,'./components/sshTab.component':{SSHTabComponent}})
const providers=[new SerialCommandProvider({instant:x=>x}),new SSHCommandProvider({platform:'windows'},{getWinSCPPath:()=>null},{instant:x=>x})]
${menuClass}
const service=new MenuBuilder();service.getCommands=async context=>(await Promise.all(providers.map(p=>p.provide(context)))).flat().sort((a,b)=>(a.weight??0)-(b.weight??0))
window.witness=[];document.addEventListener('click',e=>window.witness.push({trusted:e.isTrusted,label:e.target.closest('button')?.textContent.trim()}),true)
class Fixture {
 constructor(){this.a=new SerialTabComponent;this.b=new SSHTabComponent;this.items=[];this.ready=false;this.split={};window.fixture=this;Promise.all([this.a.go('state'),this.b.go('state')]).then(()=>{this.ready=true})}
 async open(tab,header){const list=await service.buildContextMenu(header?[{tab:this.split},{tab}]:[{tab}],header?'header':'body');this.items=list.find(x=>x.label==='Log')?.submenu??[];window.app?.tick()}
 async act(item){await item.click();this.items=[];window.app?.tick()}
 async replaceA(){await this.a.go('replace');window.app?.tick()}
}
Component({selector:'wd-fixture',standalone:true,imports:[CommonModule],template:'<button (click)="open(a,true)">Serial split header Log</button><button (click)="open(b,false)">SSH body Log</button><button (click)="replaceA()">Replace A connection</button><section *ngIf="ready"><button *ngFor="let item of items" [disabled]="!item.enabled" (click)="act(item)">{{item.label}}</button></section>'})(Fixture)
bootstrapApplication(Fixture).then(app=>window.app=app)
`
const inFile=join(directory,'entry.mjs'),out=join(directory,'bundle.js');writeFileSync(inFile,entry)
await build({entryPoints:[inFile],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
const server=createServer(async(req,res)=>{
    try{
        const [,api,route,action]=new URL(req.url,'http://localhost').pathname.split('/')
        if(api!=='api'){res.setHeader('Content-Type',req.url==='/bundle.js'?'text/javascript':'text/html');res.end(req.url==='/bundle.js'?readFileSync(out):'<!doctype html><wd-fixture></wd-fixture><script src="/bundle.js"></script>');return}
        const e=leaves.get(route),r=e.recorder
        if(action==='start'){await e.starter.start();await r.flush()}
        else if(action==='pause'){assert.ok(r.pause());await r.flush()}
        else if(action==='resume')assert.ok(r.resume())
        else if(action==='stop')await r.stop()
        else if(action==='open')await e.opener.open()
        else if(action==='reveal')await e.opener.revealRaw()
        else if(action==='directory')await e.opener.openDirectory()
        else if(action==='settings')e.settingsOpened++
        else if(action==='replace'){e.session={};e.sessionId++}
        else assert.equal(action,'state')
        res.setHeader('Content-Type','application/json');res.end(JSON.stringify(state(e)))
    }catch(e){res.statusCode=500;res.end(String(e))}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
    browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']})
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message)})
    page.on('console',m=>{if(m.type()==='error')console.error(m.text())});await page.goto('http://127.0.0.1:'+server.address().port)
    await page.waitForFunction(()=>window.fixture?.ready)
    const btn=name=>page.getByRole('button',{name,exact:true})
    const open=async route=>{await btn(route==='serial'?'Serial split header Log':'SSH body Log').click();await btn('Session logging…').waitFor()}
    const act=async name=>{await btn(name).click();await btn('Session logging…').waitFor({state:'detached'})}
    const a=leaves.get('serial'),b=leaves.get('ssh')
    await open('serial');assert.equal(await btn('Pause recording').isDisabled(),true);assert.equal(await btn('Open log').isDisabled(),true)
    await act('Start recording…');assert.equal(a.picks,1);assert.equal(a.recorder.needsClose,false)
    // A stale native menu cannot start after reconnecting the same pane.
    await open('serial');await btn('Replace A connection').click()
    await page.waitForFunction(()=>window.fixture.a.sessionId===2)
    await act('Start recording…');assert.equal(a.picks,1)
    a.choice=a.directory
    await open('serial');await act('Start recording…');assert.equal(a.picks,2)
    assert.equal(a.recorder.needsClose,true);assert.equal(b.recorder.needsClose,false)
    a.recorder.append(Buffer.from('A1\n'))
    await open('ssh');await act('Start recording…')
    b.recorder.append(Buffer.from('B1\n'));assert.equal(b.picks,0)
    // Update state from real writer before native menu is regenerated.
    await page.evaluate(async()=>{await window.fixture.a.go('state');await window.fixture.b.go('state')})
    await open('serial');await act('Pause recording')
    assert.equal(a.recorder.isPaused,true);assert.equal(b.recorder.isPaused,false)
    a.recorder.append(Buffer.from('excluded\n'));b.recorder.append(Buffer.from('B2\n'))
    await open('serial');await act('Resume recording');a.recorder.append(Buffer.from('A2\n'))
    await open('serial');await act('Stop recording and flush')
    await open('ssh');await act('Stop recording and flush')
    assert.deepEqual(await readFile(a.recorder.currentRawLogPath),Buffer.from('A1\nA2\n'))
    assert.deepEqual(await readFile(b.recorder.currentRawLogPath),Buffer.from('B1\nB2\n'))
    await open('serial');await act('Reveal RAW file')
    await open('ssh');await act('Open log')
    await open('serial');await act('Open log directory')
    await open('ssh');await act('Session logging…')
    assert.deepEqual(a.reveals,[a.recorder.currentRawLogPath])
    assert.deepEqual(a.opens,[a.directory]);assert.deepEqual(b.opens,[b.recorder.currentLogPath])
    assert.equal(b.settingsOpened,1);assert.equal(a.tx+b.tx,0);assert.equal(a.recorder.pausedExcludedBytes,9)
    assert.equal((await readdir(a.directory)).length,2);assert.equal((await readdir(b.directory)).length,2)
    const witness=await page.evaluate(()=>window.witness);assert.ok(witness.length>=23);assert.ok(witness.every(x=>x.trusted));assert.deepEqual(errors,[])
    console.log(JSON.stringify({pass:true,realCommandProviders:true,realCommandServiceMenuMapping:true,trustedClicks:witness.length,splitHeaderAndBody:true,zeroTX:true,pickerCount:a.picks,staleRejected:true,pausedBytes:a.recorder.pausedExcludedBytes,rawBytes:[6,6],errors}))
}finally{
    if(browser)await browser.close()
    for(const e of leaves.values())await e.recorder.dispose()
    await new Promise(r=>server.close(r));rmSync(directory,{recursive:true,force:true})
}
