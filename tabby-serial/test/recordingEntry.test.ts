import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import ts from 'typescript'
import { CurrentLogOpener } from '../../tabby-terminal/src/recording/currentLogOpener'
import { DailySessionLog, type DailyLogStatus } from '../../tabby-terminal/src/recording/dailySessionLog'
import { ManualRecordingStart, recordingStatusLabel } from '../../tabby-terminal/src/recording/manualRecordingStart'
import { normalizeSerialRecordingSettings, SerialRecordingController, SerialRecordingClosePreparation, type SerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording'
import { canSaveProfileRecordingSettings, saveProfileRecordingSettings } from '../../tabby-terminal/src/recording/profileRecordingSettings'
import { receiveSSHShellData } from '../../tabby-ssh/src/session/shellReceive'

const temp=async(fn:(dir:string)=>Promise<void>)=>{
    const dir=await mkdtemp(join(tmpdir(),'winddeck-recording-entry-'))
    try{await fn(dir)}finally{await rm(dir,{recursive:true,force:true})}
}
const gate=<T>()=>{let resolve!:(t:T)=>void;const promise=new Promise<T>(r=>{resolve=r});return {promise,resolve}}
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex')
const payload=Buffer.from([0,255,65,0x0A,0xE4,0xB8,0xAD])
const source=(file:string)=>readFileSync(new URL(file,import.meta.url),'utf8')
function actualClass(file:string,modules:Record<string,any>,name:string){
    const {outputText}=ts.transpileModule(source(file),{
        compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,experimentalDecorators:true,esModuleInterop:true},
    })
    const m={exports:{} as Record<string,any>}
    new Function('require','module','exports',outputText)((k:string)=>modules[k]??{},m,m.exports)
    return m.exports[name]
}
class Signal<T>{
    value?:T
    emit(v:T){this.value=v}
    subscribe(){return {unsubscribe(){}}}
}
const common={
    '@angular/core':{Component:()=> (c:any)=>c,Input:()=>()=>{},Output:()=>()=>{},ViewChild:()=>()=>{},HostListener:()=>()=>{},EventEmitter:Signal},
    'tabby-core':{Platform:{Web:'web',Windows:'windows'},PlatformService:class{},ConfigService:class{}},
    'tabby-terminal':{BaseTerminalTabComponent:{template:'',styles:[],animations:[]},CurrentLogOpener,ManualRecordingStart,recordingStatusLabel,
        normalizeSerialRecordingSettings,SerialRecordingController,SerialRecordingClosePreparation,canSaveProfileRecordingSettings,saveProfileRecordingSettings},
}

test('ordinary explicit start creates the exact readable/RAW output before RX, then captures unchanged bytes',()=>temp(async root=>{
    const dir=join(root,'中国 日志')
    const observed:DailyLogStatus[]=[]
    const c=new SerialRecordingController(status=>observed.push(status))
    assert.equal(c.start({directory:dir,timestampText:true},'Board','COM-FAKE'),true)
    await c.flush()
    assert.equal(recordingStatusLabel(c.status),'Recording · waiting for RX')
    assert.equal(c.actualDirectory,dir)
    assert.equal((await readFile(c.status.rawPath!)).length,0)
    assert.equal((await readFile(c.status.textPath!)).length,0)
    assert.equal(c.status.writtenRawBytes,0)
    assert.equal((await readdir(dir)).some(x=>x.startsWith('capture-health-')),false)
    assert.equal(c.append(payload),true)
    await c.flush()
    assert.equal(recordingStatusLabel(c.status),'Recording RX')
    assert.equal(hash(await readFile(c.status.rawPath!)),hash(payload))
    assert.ok((await readFile(c.status.textPath!,'utf8')).includes('中'))
    const final=await c.stop()
    assert.equal(recordingStatusLabel(final),'Stopped · flushed')
    assert.equal(final.rawPendingBytes,0)
    assert.ok(observed.some(s=>s.rawPath&&s.writtenRawBytes===payload.length))
}))

test('absolute but unwritable directory fails before any RX, reports real filesystem reason and allows retry after stop',()=>temp(async root=>{
    const invalid=join(root,'file-not-directory')
    await writeFile(invalid,'existing')
    const c=new SerialRecordingController()
    assert.equal(c.start({directory:invalid},'Board','COM-FAKE'),true)
    const failed=await c.flush()
    assert.equal(failed.state,'failed')
    assert.match(failed.error!,/EEXIST|ENOTDIR/)
    assert.equal(failed.writtenRawBytes,0)
    assert.equal(failed.rawPath,null)
    assert.equal(await readFile(invalid,'utf8'),'existing')
    await c.stop()
    assert.equal(c.canStart,true)
    assert.equal(c.start({directory:join(root,'valid')},'Board','COM-FAKE'),true)
    await c.stop()
    assert.equal(recordingStatusLabel(c.status),'Stopped · no RX recorded')
}))

test('manual native picker cancel/no writer, stale session and changed settings never start a different connection',()=>temp(async dir=>{
    const c=new SerialRecordingController(), other=new SerialRecordingController()
    let session={},settings=normalizeSerialRecordingSettings(),rec=c
    let pending=gate<string|null>(), calls=0
    const action=new ManualRecordingStart({pickDirectory(){calls++;return pending.promise}},
        ()=>({recording:rec,session,profile:'Board',endpoint:'COM-FAKE',settings}),s=>{settings=s})
    const cancelled=action.start()
    assert.equal(await action.start(),false);assert.equal(calls,1)
    pending.resolve(null);assert.equal(await cancelled,false)
    assert.match(action.error!,/no directory selected/)
    assert.equal(c.status.state,'idle')
    pending=gate();const stale=action.start();session={};rec=other
    pending.resolve(dir);assert.equal(await stale,false)
    assert.match(action.error!,/session or settings changed/)
    assert.equal(other.status.state,'idle');assert.equal(c.status.state,'idle')
    pending=gate();const changed=action.start();settings={...settings,timestampText:true}
    pending.resolve(dir);assert.equal(await changed,false)
    assert.equal(other.status.state,'idle')
    pending=gate();const destroyed=action.start();action.destroy()
    pending.resolve(dir);assert.equal(await destroyed,false)
    assert.deepEqual(await readdir(dir),[])
}))

test('saved auto-start is explicit and changes only ordinary recording fields, no credentials or sidecar setting',()=>temp(async dir=>{
    let saves=0
    const profile:any={id:'saved-ssh',type:'ssh',options:{recording:{captureHealth:false}}}
    const options=profile.options
    for(const key of ['password','user','privateKeys','auth'])Object.defineProperty(options,key,{get(){assert.fail('credential read')}})
    const config={store:{profiles:[profile]},save:async()=>{saves++}}
    assert.equal(canSaveProfileRecordingSettings(config,profile),true)
    assert.match((await saveProfileRecordingSettings(config,profile,{autoStart:true,directory:''}))!,/absolute/)
    assert.equal(saves,0)
    assert.equal(await saveProfileRecordingSettings(config,profile,{autoStart:true,directory:dir,timestampText:true}),null)
    assert.equal(profile.options,options)
    assert.equal(profile.options.recording.captureHealth,false)
    assert.equal(profile.options.recording.autoStart,true)
    assert.equal(saves,1)
    const c=new SerialRecordingController()
    await c.prepareConnection(profile.options.recording,'Saved SSH','example.invalid:22')
    await c.flush()
    assert.ok(c.currentLogPath)
    receiveSSHShellData(payload,()=>{},c)
    const status=await c.stop()
    assert.equal(hash(await readFile(status.rawPath!)),hash(payload))
    await c.prepareConnection(profile.options.recording,'Saved SSH','example.invalid:22')
    assert.equal(c.needsClose,false,'manual stop remains sticky on same pane')
    assert.equal(canSaveProfileRecordingSettings(config,{id:'temporary',type:'ssh'}),false)
    assert.match((await saveProfileRecordingSettings(config,{id:'temporary',type:'ssh'},{autoStart:true,directory:dir}))!,/not a unique saved profile/)
    config.store.profiles.push({...profile})
    assert.equal(canSaveProfileRecordingSettings(config,profile),false)
}))

test('actual serial panel Start invokes native directory once, shows output path and supports Open directory',()=>temp(async root=>{
    const dir=join(root,'串口 真实写盘')
    const Panel=actualClass('../src/components/serialRecordingPanel.component.ts',{
        ...common,'../serialRecording':{SerialRecordingController},'../currentLogOpener':{CurrentLogOpener},
    },'SerialRecordingPanelComponent')
    const c=new SerialRecordingController(),opened:string[]=[];let picks=0
    const pane=new Panel({pickDirectory:async()=>{picks++;return dir},openPath:async(path:string)=>{opened.push(path);return ''},showItemInFolder(){}})
    pane.recording=c;pane.sessionIdentity={};pane.connected=true;pane.profileName='Board';pane.port='COM-FAKE'
    pane.settings=normalizeSerialRecordingSettings({timestampText:true})
    try{
        await pane.start();await c.flush()
        assert.equal(picks,1);assert.equal(pane.statusLabel,'Recording · waiting for RX')
        assert.equal(pane.settings.directory,dir);assert.equal(pane.settingsChange.value.directory,dir)
        // The real serial RX routing ultimately calls the same writer; no TX.
        c.append(payload,false)
        await pane.stop()
        assert.equal(pane.statusLabel,'Stopped · flushed')
        assert.equal(hash(await readFile(c.status.rawPath!)),hash(payload))
        await pane.openDirectory();await pane.openCurrentLog()
        assert.deepEqual(opened,[dir,c.status.textPath])
    }finally{pane.ngOnDestroy();await c.dispose()}
}))

test('actual SSH tab Start on blank directory uses picker, opens the panel, captures actual shell RX and exposes final file',()=>temp(async root=>{
    const dir=join(root,'SSH 真实写盘')
    let picks=0
    const opened:string[]=[],notices:string[]=[]
    class Base{
        hostApp={platform:'windows'}
        zone={run:(fn:()=>void)=>fn()}
        config={store:{profiles:[]},save:async()=>{}}
        platform={pickDirectory:async()=>{picks++;return dir},openPath:async(path:string)=>{opened.push(path);return ''},showItemInFolder(){},showMessageBox:async()=>({response:1})}
        notifications={error:(text:string)=>notices.push(text),notice:(text:string)=>notices.push(text)}
        sessionChanged$=new Signal()
    }
    const Tab=actualClass('../../tabby-ssh/src/components/sshTab.component.ts',{
        ...common,'tabby-terminal':{...common['tabby-terminal'],ConnectableTerminalTabComponent:Base},
        './sshTab.component.pug':'','./sshTab.component.scss':'',
    },'SSHTabComponent')
    const tab=new Tab({}, {}, {}, {}, {})
    tab.profile={id:'temporary',name:'SSH demo',type:'ssh',options:{recording:{}}}
    tab.recordingSettings=normalizeSerialRecordingSettings({timestampText:true})
    tab.session={open:true,recordingEndpoint:'example.invalid:22'}
    try{
        tab.showRecordingPanel()
        assert.equal(tab.recordingPanelOpen,true)
        await tab.startRecording();await tab.recording.flush()
        assert.equal(picks,1);assert.equal(tab.recordingSettings.directory,dir)
        assert.equal(tab.recordingStatusLabel,'Recording · waiting for RX')
        const displayed:Buffer[]=[]
        receiveSSHShellData(payload,b=>displayed.push(b),tab.recording)
        await tab.stopRecording()
        const state=tab.recording.status
        assert.equal(hash(await readFile(state.rawPath)),hash(payload))
        assert.equal(hash(Buffer.concat(displayed)),hash(payload))
        assert.match(await readFile(state.textPath,'utf8'),/中/)
        await tab.openLogDirectory();await tab.openCurrentLog()
        assert.deepEqual(opened,[dir,state.textPath])
        assert.deepEqual(notices,[])
        assert.equal(tab.canSaveRecordingSettings,false)
    }finally{await tab.recording.dispose()}
}))

test('open log directory never opens configured path without actual output, and hides private OS error',()=>temp(async dir=>{
    const c=new SerialRecordingController(),opened:string[]=[]
    const opener=new CurrentLogOpener({openPath:async path=>{opened.push(path);return 'synthetic-secret'},showItemInFolder(){}},()=>c)
    await c.prepareConnection({directory:dir},'Board','COM-FAKE')
    await opener.openDirectory();assert.deepEqual(opened,[])
    c.start({directory:dir},'Board','COM-FAKE');await c.flush()
    await opener.openDirectory()
    assert.deepEqual(opened,[dir]);assert.match(opener.error!,/Could not open the log directory/)
    assert.doesNotMatch(opener.error!,/synthetic-secret/)
    await c.stop()
}))

test('explicit online saved settings refuse invalid auto path, keep source credential options, and roll back failed save',()=>temp(async dir=>{
    const old={directory:'/old',captureHealth:true,autoStart:false}
    const profile:any={id:'saved-serial',type:'serial',options:{recording:old,port:'COM-FAKE'}}
    let fail=false,saves=0
    const config={store:{profiles:[profile]},save:async()=>{saves++;if(fail)throw Error('synthetic config error')}}
    assert.match((await saveProfileRecordingSettings(config,profile,{autoStart:true,directory:''}))!,/absolute/)
    assert.equal(profile.options.recording,old)
    fail=true
    assert.match((await saveProfileRecordingSettings(config,profile,{directory:dir,autoStart:true}))!,/Could not save/)
    assert.equal(profile.options.recording,old)
    fail=false
    assert.equal(await saveProfileRecordingSettings(config,profile,{directory:dir,autoStart:true,timestampText:true}),null)
    assert.equal(profile.options.recording.captureHealth,true)
    assert.equal(profile.options.port,'COM-FAKE')
    assert.equal(profile.options.recording.autoStart,true)
    assert.equal(saves,2)
}))

test('real terminal command providers expose Session logging without starting transport or a writer',async()=>{
    class StubTab{
        recordingAvailable=true
        opened=0
        showRecordingPanel(){this.opened++}
        reconnect(){assert.fail('reconnect')}
    }
    const CommandLocation={TabBodyMenu:'body',TabHeaderMenu:'header'}
    const dependencies={
        '@angular/core':{Injectable:()=> (c:any)=>c},
        'tabby-core':{CommandProvider:class{},CommandLocation,Platform:{Windows:'windows'}},
    }
    const SerialProvider=actualClass('../src/commands.ts',{
        ...dependencies,'./components/serialTab.component':{SerialTabComponent:StubTab},
    },'SerialCommandProvider')
    const SSHProvider=actualClass('../../tabby-ssh/src/commands.ts',{
        ...dependencies,'./components/sshTab.component':{SSHTabComponent:StubTab},
    },'SSHCommandProvider')
    for(const provider of [new SerialProvider({instant:(x:string)=>x}),new SSHProvider({platform:'windows'},{getWinSCPPath:()=>null},{instant:(x:string)=>x})]){
        const tab=new StubTab()
        const commands=await provider.provide({tab})
        const logging=commands.find((command:any)=>command.id.endsWith(':show-logging'))
        assert.ok(logging)
        assert.deepEqual(logging.locations,['header','body'])
        await logging.run()
        assert.equal(tab.opened,1)
        tab.recordingAvailable=false
        assert.ok(!(await provider.provide({tab})).some((command:any)=>command.id.endsWith(':show-logging')))
    }
})
