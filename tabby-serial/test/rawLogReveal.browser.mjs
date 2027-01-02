// Actual Pug / Angular JIT / Chromium trusted clicks for both protocol panels.
// The exact writer/controller and filesystem run in the fixture process;
// only the OS reveal/open boundary is a spy (no GUI or physical device).
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { lstat, readFile, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createServer } from 'node:http'
import pug from 'pug'
import ts from 'typescript'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { DailySessionLog } from '../../tabby-terminal/src/recording/dailySessionLog.ts'
import { SerialRecordingController } from '../../tabby-terminal/src/recording/serialRecording.ts'

const root=fileURLToPath(new URL('../../',import.meta.url))
const read=p=>readFileSync(resolve(root,p),'utf8')
const executablePath=process.env.CHROMIUM_EXECUTABLE
assert.ok(executablePath,'Set CHROMIUM_EXECUTABLE')
const directory=mkdtempSync(join(tmpdir(),'raw-locator-'))
const controllers=new Map()
for(const route of ['serial','ssh']){
    const recorder=new SerialRecordingController(undefined,(options,notify)=>new DailySessionLog(
        {...options,maxSegmentBytes:8,maxTextSegmentBytes:12},notify,{now:()=>new Date(2026,11,27,0,0,1)}))
    controllers.set(route,{recorder,directory:join(directory,route,'日志 录像'),generation:null,generationId:0})
}
const state=entry=>{
    const c=entry.recorder
    if(c.recordingGeneration!==entry.generation){entry.generation=c.recordingGeneration;entry.generationId++}
    return {status:c.status,currentRawLogPath:c.currentRawLogPath,currentLogPath:c.currentLogPath,actualDirectory:c.actualDirectory,
        needsClose:c.needsClose,canStart:c.canStart,protocolExcludedBytes:c.protocolExcludedBytes,generationId:entry.generationId,
        isPaused:c.isPaused,canTogglePause:c.canTogglePause,pausedExcludedBytes:c.pausedExcludedBytes}
}
const serialPug=read('tabby-serial/src/components/serialRecordingPanel.component.pug')
const sshPug=read('tabby-ssh/src/components/sshTab.component.pug').split('\n.ssh-recording-panel')[1].split('\nsftp-panel.')[0]
const templates={serial:pug.render(serialPug),ssh:pug.render('.ssh-recording-panel'+sshPug)}
const methodSource=(file,name,methods)=>{
    const ast=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true)
    const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text===name)
    return methods.map(m=>{const x=cls.members.find(x=>x.name?.getText(ast)===m);assert.ok(x,m);return x.getText(ast)}).join('\n')
}
const methodNames=['rawLogLabel','revealRawLog','currentLogLabel','openingCurrentLog','openLogError','openCurrentLog']
const adapter=(route,file,name)=>ts.transpileModule('class '+route+'Actual {\n'+methodSource(file,name,[...methodNames,...(route==='Serial'?['openDirectory','openHere']:['openLogDirectory','showRecordingPanel'])])+'\n}',
    {compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const transpile=file=>ts.transpileModule(read(file),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText
const entry=`
import 'zone.js';import '@angular/compiler';import {Component,Input,Output,EventEmitter,ApplicationRef,CUSTOM_ELEMENTS_SCHEMA} from '@angular/core';
import {CommonModule} from '@angular/common';import {FormsModule} from '@angular/forms';import {bootstrapApplication} from '@angular/platform-browser';
const route=new URL(location.href).searchParams.get('route'), directory=${JSON.stringify(directory)};
const endpoint=kind=>'/api/'+route+'/'+kind;
async function request(kind){const res=await fetch(endpoint(kind)); if(!res.ok)throw Error('fixture operation failed'); return res.json()}
const platform={openPath:async path=>{window.calls.open.push(path);return ''},showItemInFolder:path=>window.calls.reveal.push(path)};
const nativeFs={lstat:async path=>{const result=await request('lstat?path='+encodeURIComponent(path));return {isFile:()=>result.regular,size:result.size}}};
const load=(code,modules={})=>{const m={exports:{}};new Function('require','exports','module',code)(name=>{if(!modules[name])throw Error(name);return modules[name]},m.exports,m);return m.exports};
const deadline=load(${JSON.stringify(transpile('tabby-terminal/src/recording/serialDeadline.ts'))});
const {CurrentLogOpener}=load(${JSON.stringify(transpile('tabby-terminal/src/recording/currentLogOpener.ts'))},{'node:fs/promises':nativeFs,'./serialDeadline':deadline});
${adapter('Serial','tabby-serial/src/components/serialRecordingPanel.component.ts','SerialRecordingPanelComponent')}
${adapter('SSH','tabby-ssh/src/components/sshTab.component.ts','SSHTabComponent')}
class RecordingProxy {
    constructor(){this.recordingGeneration={};this.data={status:{state:'idle',writtenRawBytes:0,rawPendingBytes:0,pendingBytes:0},canStart:true}}
    sync(data){if(data.generationId!==this.data.generationId)this.recordingGeneration={};this.data=data;Object.assign(this,data);return this.status}
    async refresh(){return this.sync(await request('state'))}
    async flush(){return this.sync(await request('flush'))}
    async pause(){this.sync(await request('pause'));window.appRef?.tick()}
    async resume(){this.sync(await request('resume'));window.appRef?.tick()}
}
class Settings {settings;disabled;settingsChange=new EventEmitter}
Input()(Settings.prototype,'profileName');Input()(Settings.prototype,'endpoint');Input()(Settings.prototype,'settings');Input()(Settings.prototype,'disabled');Output()(Settings.prototype,'settingsChange');
Component({selector:'serial-log-settings',standalone:true,template:'<label>Fixture settings (unchanged)<input [disabled]="disabled" value="RAW plus text"></label>'})(Settings)
window.clickWitness=[];window.pauseWitness=[];
document.addEventListener('click',event=>{
    if(event.target.closest('button')?.textContent.trim().startsWith('Reveal '))window.clickWitness.push(event.isTrusted)
    if(/^(Pause|Resume) recording$/.test(event.target.closest('button')?.textContent.trim()||''))window.pauseWitness.push(event.isTrusted)
},true);
const Actual=route==='serial'?SerialActual:SSHActual
class Fixture extends Actual {
    constructor(){
        super();this.recording=new RecordingProxy();this.calls=window.calls={open:[],reveal:[]};window.fixture=this;
        this.opener=this.logOpener=new CurrentLogOpener(platform,()=>this.recording);
        this.recordingAvailable=true;this.recordingPanelOpen=true;this.settings=this.recordingSettings={directory:'fixture',filenamePattern:'%n_%Y-%m-%d',timestampText:true};
        this.canSaveSettings=true;this.canSaveRecordingSettings=true;this.canEditRecordingSettings=true;this.connected=true;this.session={open:true};this.settingsMessage=null;this.recordingSettingsMessage=null;this.closingTab=false;this.startingRecording=false;this.savingSettings=false;this.recordingClosingTab=false;this.savingRecordingSettings=false;this.choosingRecordingDirectory=false;
        this.filenamePresets=[];this.timestampPresets=[];this.logFilenameExample='Example.raw';this.logTimestampExample='[time] data';this.timestampFormatValue='%v';
        this.recording.status={state:'idle',writtenRawBytes:0,rawPendingBytes:0,pendingBytes:0};
        this.refresh();
    }
    get statusLabel(){if(this.recording.isPaused)return 'Paused · RX not recorded';const s=this.recording.status;return s.state==='recording'?(s.writtenRawBytes?'Recording RX':'Recording · waiting for RX'):s.state==='closed'?(s.writtenRawBytes?'Stopped · flushed':'Stopped · no RX recorded'):'Not recording'}
    get recordingStatusLabel(){return this.statusLabel}
    async refresh(){await this.recording.refresh();window.appRef?.tick()}
    async start(){this.recording.sync(await request('start'));window.appRef?.tick()}
    async stop(){this.recording.sync(await request('stop'));window.appRef?.tick()}
    async startRecording(){return this.start()}
    async stopRecording(){return this.stop()}
    async append(day,text){await request('append?day='+day+'&text='+encodeURIComponent(text));await this.refresh()}
    async removeRaw(){await request('remove')}
    async revealRawLog(){await super.revealRawLog();window.appRef?.tick()}
    async openCurrentLog(){await super.openCurrentLog();window.appRef?.tick()}
    async openDirectory(){await super.openDirectory();window.appRef?.tick()}async openLogDirectory(){await super.openLogDirectory();window.appRef?.tick()}updateSettings(){}saveSettings(){}saveRecordingSettings(){}updateRecordingSetting(){}chooseRecordingDirectory(){}
}
Component({selector:'test-fixture',standalone:true,imports:[CommonModule,FormsModule,Settings],schemas:[CUSTOM_ELEMENTS_SCHEMA],
 template:route==='serial'?${JSON.stringify(templates.serial)}:${JSON.stringify(templates.ssh)},
 styles:[':host{display:block;max-width:100%;min-width:0;max-height:100%;overflow:auto;padding:6px} .log-path{overflow-wrap:anywhere}']})(Fixture)
bootstrapApplication(Fixture).then(app=>{window.appRef=app;app.tick()}).catch(e=>{throw e})
`
const inFile=join(directory,'entry.mjs'),out=join(directory,'bundle.js');writeFileSync(inFile,entry)
await build({entryPoints:[inFile],outfile:out,bundle:true,format:'iife',nodePaths:[resolve(root,'node_modules')],logLevel:'silent'})
const html=`<!doctype html><html><head><meta charset="utf-8"><style>html,body{height:100%;margin:0;background:#202020;color:#eee;font:14px Arial}body{padding:4px;box-sizing:border-box;overflow:hidden}*{box-sizing:border-box}button,input,select{max-width:100%;margin:3px;padding:3px}button{white-space:normal} .d-flex{display:flex} .flex-wrap{flex-wrap:wrap} .gap-2{gap:4px} .form-line{margin:8px 0} .text-warning{color:#f6ba63} .text-danger{color:#ff8888}</style></head><body><test-fixture></test-fixture><script src="/bundle.js"></script></body></html>`
const server=createServer(async(req,res)=>{
    try{
        const url=new URL(req.url,'http://localhost'), [,api,route,action]=url.pathname.split('/')
        if(api!=='api'){res.setHeader('Content-Type',url.pathname==='/bundle.js'?'text/javascript':'text/html');res.end(url.pathname==='/bundle.js'?readFileSync(out):html);return}
        const e=controllers.get(route);assert.ok(e)
        const c=e.recorder
        if(action==='start'){assert.equal(c.start({directory:e.directory,timestampText:true},'fixture '+route,'endpoint'),true);await c.flush()}
        else if(action==='stop')await c.stop()
        else if(action==='flush')await c.flush()
        else if(action==='pause'){assert.equal(c.pause(),true);await c.flush()}
        else if(action==='resume')assert.equal(c.resume(),true)
        else if(action==='append'){assert.equal(c.append(Buffer.from(url.searchParams.get('text')),false,new Date(2026,11,Number(url.searchParams.get('day')),0,0,1)),true)}
        else if(action==='remove'){await rm(c.currentRawLogPath)}
        else if(action==='lstat'){
            const path=url.searchParams.get('path');assert.equal(path,c.currentRawLogPath)
            await lstat(path).then(s=>res.end(JSON.stringify({regular:s.isFile(),size:s.size})),()=>res.end(JSON.stringify({regular:false})))
            return
        }else assert.equal(action,'state')
        res.setHeader('Content-Type','application/json');res.end(JSON.stringify(state(e)))
    }catch(error){res.statusCode=500;res.end(String(error))}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
let browser
try{
    browser=await chromium.launch({executablePath,headless:true,args:['--no-sandbox']})
    const results=[]
    for(const route of ['serial','ssh']){
        const page=await browser.newPage({viewport:{width:360,height:380}}),errors=[]
        page.on('pageerror',e=>{errors.push(e.message);console.error('pageerror',e.message)})
        await page.goto('http://127.0.0.1:'+server.address().port+'/?route='+route)
        await page.waitForFunction(()=>window.fixture?.recording?.data?.generationId)
        const reveal=page.getByRole('button',{name:/Reveal (current|last available) RAW file/})
        const waitCalls=async n=>page.waitForFunction(n=>window.calls.reveal.length===n,n)
        assert.equal(await reveal.isDisabled(),true)
        await page.getByRole('button',{name:'Start recording',exact:true}).click()
        await page.waitForFunction(()=>window.fixture.recording.currentRawLogPath)
        assert.equal(await reveal.textContent(),'Reveal current RAW file')
        await reveal.click()
        await page.getByRole('alert').filter({hasText:/Wait for RX.*Open log directory/}).waitFor()
        const recorder=controllers.get(route).recorder
        assert.equal((await readFile(recorder.currentRawLogPath)).length,0)
        assert.equal(await page.evaluate(()=>window.calls.reveal.length),0)
        assert.equal(await page.evaluate(()=>window.calls.open.length),0)
        await page.getByRole('button',{name:'Open log directory',exact:true}).click()
        await page.waitForFunction(()=>window.calls.open.length===1)
        assert.equal(await page.evaluate(()=>window.calls.open[0]),recorder.actualDirectory)
        const generation=recorder.recordingGeneration
        const initialRaw=recorder.currentRawLogPath
        await page.getByRole('button',{name:'Pause recording',exact:true}).click()
        await page.getByRole('button',{name:'Resume recording',exact:true}).waitFor()
        await page.evaluate(()=>window.fixture.append(27,'HIDDEN'))
        await page.getByText('Paused RX excluded: 6 bytes (not recoverable in this log).').waitFor()
        assert.equal((await readFile(initialRaw)).length,0)
        await page.getByRole('button',{name:'Resume recording',exact:true}).click()
        await page.getByRole('button',{name:'Pause recording',exact:true}).waitFor()
        assert.equal(recorder.recordingGeneration,generation)
        await page.evaluate(()=>window.fixture.append(27,'12345678901234567'))
        await reveal.click();await waitCalls(1)
        const old=recorder.currentRawLogPath
        assert.deepEqual(await readFile(old),Buffer.from('7'))
        await page.getByRole('button',{name:'Pause recording',exact:true}).click()
        await page.getByRole('button',{name:'Resume recording',exact:true}).waitFor()
        await page.evaluate(()=>window.fixture.append(28,'SKIP'))
        assert.equal(recorder.currentRawLogPath,old)
        assert.deepEqual(await readFile(old),Buffer.from('7'))
        await page.getByRole('button',{name:'Resume recording',exact:true}).click()
        await page.getByRole('button',{name:'Pause recording',exact:true}).waitFor()
        await page.evaluate(()=>window.fixture.append(28,'next'))
        // Same visible control dispatches a single trusted click, not direct method.
        await reveal.click();await waitCalls(2)
        const next=recorder.currentRawLogPath
        assert.notEqual(next,old);assert.match(next,/2026-12-28.*\.raw$/)
        assert.deepEqual(await readFile(next),Buffer.from('next'))
        assert.equal(await page.evaluate(()=>window.calls.reveal[1]),next)
        await page.getByRole('button',{name:'Open current text log',exact:true}).click()
        await page.waitForFunction(()=>window.calls.open.length===2)
        assert.equal(await page.evaluate(()=>window.calls.open[1]),recorder.currentLogPath)
        await page.getByRole('button',{name:'Stop recording and flush',exact:true}).click()
        await page.waitForFunction(()=>window.fixture.recording.status.state==='closed')
        assert.equal(await reveal.textContent(),'Reveal last available RAW file')
        await reveal.click();await waitCalls(3)
        assert.equal(await page.evaluate(()=>window.calls.reveal[2]),next)
        await page.evaluate(()=>window.fixture.removeRaw())
        await reveal.click()
        await page.getByRole('alert').filter({hasText:'Could not reveal the RAW file'}).waitFor()
        assert.equal(await page.evaluate(()=>window.calls.reveal.length),3)
        assert.equal(await page.evaluate(()=>window.calls.open.length),2)
        await page.getByRole('button',{name:'Start recording',exact:true}).click()
        await page.waitForFunction(()=>window.fixture.recording.status.state==='recording')
        await page.getByRole('button',{name:'Stop recording and flush',exact:true}).click()
        await page.waitForFunction(()=>window.fixture.recording.status.state==='closed')
        const emptyLast=recorder.currentRawLogPath
        assert.notEqual(emptyLast,next)
        assert.equal((await readFile(emptyLast)).length,0)
        await reveal.click();await waitCalls(4)
        assert.equal(await page.evaluate(()=>window.calls.reveal[3]),emptyLast)
        assert.deepEqual(errors,[])
        assert.deepEqual(await page.evaluate(()=>window.pauseWitness),Array(4).fill(true))
        assert.deepEqual(await page.evaluate(()=>window.clickWitness),Array(6).fill(true))
        results.push({route,width:360,height:380,rawRevealCalls:4,textOpenCalls:1,directoryOpenCalls:1,trustedClicks:6,pauseResumeTrusted:4,pausedBytesExcluded:10,missingRejected:true,activeEmptyWait:true,closedEmptyReveal:true,sizeRollover:true,midnightRollover:true,errors})
        await page.close()
    }
    console.log(JSON.stringify({pass:true,results}))
}finally{
    await browser?.close();await new Promise(r=>server.close(r))
    for(const e of controllers.values())await e.recorder.dispose()
    rmSync(directory,{recursive:true,force:true})
}
