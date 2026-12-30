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
import { recordingCommands } from '../../tabby-terminal/src/recording/recordingCommands'
import { ManualRecordingStart, recordingStatusLabel } from '../../tabby-terminal/src/recording/manualRecordingStart'
import { normalizeSerialRecordingSettings, SerialRecordingController, SerialRecordingClosePreparation, type SerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording'
import { canSaveProfileRecordingSettings, saveProfileRecordingSettings } from '../../tabby-terminal/src/recording/profileRecordingSettings'
import { SerialRxHexCapture } from '../src/serialPayload'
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
function wirePanel (pane:any,platform:any) {
    pane.opener=new CurrentLogOpener(platform,()=>pane.recording)
    pane.starter=new ManualRecordingStart(platform,()=>pane.connected&&!pane.closingTab&&pane.sessionIdentity?{
        recording:pane.recording,session:pane.sessionIdentity,profile:pane.profileName,endpoint:pane.port,settings:pane.settings,
    }:null,s=>pane.updateSettings(s))
    return pane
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
    const pane=wirePanel(new Panel(),{pickDirectory:async()=>{picks++;return dir},openPath:async(path:string)=>{opened.push(path);return ''},showItemInFolder(){}})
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
        recordingClosingTab=false
        recording=new SerialRecordingController()
        canStartRecording=false
        openingCurrentLog=false
        session=null
        profile={id:'test',name:'test'}
        showRecordingPanel(){this.opened++}
        reconnect(){assert.fail('reconnect')}
    }
    const CommandLocation={TabBodyMenu:'body',TabHeaderMenu:'header'}
    const dependencies={
        '@angular/core':{Injectable:()=> (c:any)=>c},
        'tabby-core':{CommandProvider:class{},CommandLocation,Platform:{Windows:'windows'}},
        'tabby-terminal':{recordingCommands},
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

test('real MiB sidecar rotation through actual serial panel: Unicode, timestamp expansion, file hashes, midnight, saved profile restart',()=>temp(async root=>{
    const dir=join(root,'串口 日志 MiB')
    const Panel=actualClass('../src/components/serialRecordingPanel.component.ts',{
        ...common,'../serialRecording':{SerialRecordingController},'../currentLogOpener':{CurrentLogOpener},
    },'SerialRecordingPanelComponent')
    const before=new Date(2026,11,29,23,59,58,123), after=new Date(2026,11,30,0,0,1,456)
    const profile:any={id:'saved',name:'Board',type:'serial',isBuiltin:false,isTemplate:false,options:{recording:{}}}
    const configPath=join(root,'profile.json')
    const config={store:{profiles:[profile]},save:async()=>writeFile(configPath,JSON.stringify(config.store))}
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{now:()=>before}))
    const opened:string[]=[]
    const pane=wirePanel(new Panel(),{pickDirectory:async()=>dir,openPath:async(path:string)=>{opened.push(path);return ''},showItemInFolder(){}})
    pane.recording=c;pane.sessionIdentity={};pane.profileIdentity=profile;pane.configStore=config;pane.connected=true;pane.profileName='Board';pane.port='COM-FAKE'
    const stamp='前'.repeat(64)+' [%Y-%m-%d %H:%M:%S.%e] '
    pane.settings=normalizeSerialRecordingSettings({autoStart:true,directory:dir,timestampText:true,timestampFormat:stamp+'%v',maxFileSizeMiB:1,maxTextFileSizeMiB:1})
    await pane.saveSettings()
    assert.equal(pane.settingsSaveFailed,false)
    const saved=JSON.parse(await readFile(configPath,'utf8')) as typeof config.store
    assert.equal(saved.profiles[0].options.recording.maxTextFileSizeMiB,1)
    try{
        await pane.start();await c.flush()
        const line='中🙂\n', a=Buffer.from(line.repeat(160000)), b=Buffer.from(line.repeat(30000))
        for(const [data,date] of [[a,before],[b,after]] as const){
            for(let i=0;i<data.length;i+=32768){
                assert.ok(c.append(data.subarray(i,i+32768),false,date))
                await c.flush()
            }
        }
        await pane.stop()
        assert.equal(c.status.state,'closed');assert.equal(c.status.writtenRawBytes,a.length+b.length)
        assert.equal(c.status.pendingBytes,0)
        const files=await readdir(dir)
        const raw=files.filter(n=>n.endsWith('.raw')).sort()
        const rawParts=await Promise.all(raw.map(n=>readFile(join(dir,n))))
        assert.deepEqual(rawParts.map(b=>b.length),[1048576,231424,240000])
        const rawTotal=Buffer.concat(rawParts)
        assert.equal(hash(rawTotal),hash(Buffer.concat([a,b])))
        const textParts:Buffer[]=[]
        for(const n of raw){
            const stem=n.slice(0,-4)
            const names=[stem+'.log',...files.filter(x=>x.startsWith(stem+'-text-')).sort()]
            for(const name of names){
                const bytes=await readFile(join(dir,name))
                assert.ok(bytes.length>0&&bytes.length<=1024*1024)
                assert.ok(!bytes.toString('utf8').includes('\ufffd'))
                textParts.push(bytes)
            }
        }
        const text=Buffer.concat(textParts)
        const exact=Buffer.from(('前'.repeat(64)+' [2026-12-29 23:59:58.123] '+line).repeat(160000)+('前'.repeat(64)+' [2026-12-30 00:00:01.456] '+line).repeat(30000))
        assert.equal(hash(text),hash(exact))
        await pane.openCurrentLog()
        assert.deepEqual(opened,[c.status.textPath]);assert.match(opened[0],/-text-\d+\.log$/)
        console.info('TEXT_MIB_QA',JSON.stringify({rawParts:rawParts.map(b=>b.length),rawSha:hash(rawTotal),textFiles:textParts.length,textBytes:text.length,textSha:hash(text),maxText:Math.max(...textParts.map(b=>b.length)),current:opened[0].split(/[\\\\/]/).pop()}))
        // The actual saved JSON is loaded into a fresh controller; a stopped pane
        // cannot auto-start twice, but the restarted controller does.
        const previous=c.status.rawPath
        await c.prepareConnection(saved.profiles[0].options.recording,'Board','COM-FAKE')
        assert.equal(c.needsClose,false)
        const {execFileSync}=await import('node:child_process')
        const controller=new URL('../../tabby-terminal/src/recording/serialRecording.ts',import.meta.url).href
        const loader=new URL('../../scripts/test-register.mjs',import.meta.url).href
        const child=JSON.parse(execFileSync(process.execPath,['--import',loader,'--input-type=module','-e',
            `import {SerialRecordingController} from ${JSON.stringify(controller)};
             import {readFile} from 'node:fs/promises';
             const saved=JSON.parse(await readFile(process.argv[1],'utf8'));
             const c=new SerialRecordingController();
             await c.prepareConnection(saved.profiles[0].options.recording,'Board','COM-FAKE');
             await c.flush();
             if(!c.needsClose)throw Error('automatic recording not restored')
             if(!c.append(Buffer.from('重启🙂\\n'),false,new Date(2026,11,30,0,0,1,456)))throw Error('RX not admitted')
             console.log(JSON.stringify(await c.stop()))`,configPath],{encoding:'utf8'}))
        assert.equal(child.state,'closed');assert.notEqual(child.rawPath,previous)
        assert.match(await readFile(child.textPath,'utf8'),/重启🙂/)
    }finally{pane.ngOnDestroy();await c.dispose()}
}))

test('panel reports bounded simulated ENOSPC while preserving all confirmed RAW bytes and prior text slices',()=>temp(async root=>{
    const dir=join(root,'quota')
    const fs=await import('node:fs/promises')
    const Panel=actualClass('../src/components/serialRecordingPanel.component.ts',{
        ...common,'../serialRecording':{SerialRecordingController},'../currentLogOpener':{CurrentLogOpener},
    },'SerialRecordingPanelComponent')
    const at=new Date(2026,11,29,23,59,58,123)
    // Use actual files and a deterministic quota just beyond the first 1 MiB
    // text slice instead of filling the user's disk.
    const textQuota=1024*1024+1024
    let textWritten=0
    const storage={
        mkdir:async(path:string)=>{await fs.mkdir(path,{recursive:true})},
        openExclusive:async(path:string)=>{
            const file=await fs.open(path,'ax')
            return {write:async(data:Buffer,offset:number,length:number,position:null)=>{
                if(!path.endsWith('.log'))return file.write(data,offset,length,position)
                const available=textQuota-textWritten
                if(!available)throw Error('ENOSPC: test quota exhausted')
                const written=await file.write(data,offset,Math.min(length,available),position);textWritten+=written.bytesWritten;return written
            },sync:()=>file.sync(),close:()=>file.close()}
        },
    }
    const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{now:()=>at,storage}))
    const pane=wirePanel(new Panel(),{pickDirectory:async()=>dir,openPath:async()=>'',showItemInFolder(){}})
    pane.recording=c;pane.sessionIdentity={};pane.connected=true;pane.profileName='Board';pane.port='COM-FAKE'
    pane.settings=normalizeSerialRecordingSettings({directory:dir,timestampText:true,timestampFormat:'前'.repeat(64)+' %v',maxTextFileSizeMiB:1})
    try{
        await pane.start();await c.flush()
        const chunk=Buffer.from('中🙂\n'.repeat(4096))
        const chunks:Buffer[]=[]
        while(c.status.state==='recording'){
            assert.ok(c.append(chunk,false,at));chunks.push(chunk);await c.flush()
        }
        await pane.stop()
        assert.equal(c.status.state,'failed');assert.match(c.status.error!,/ENOSPC/)
        assert.equal(c.status.pendingBytes,0);assert.equal(c.status.rawPendingBytes,0)
        assert.equal(c.status.uncertainRawBytes,0)
        assert.equal(hash(await readFile(c.status.rawPath!)),hash(Buffer.concat(chunks)))
        const parts=await Promise.all((await readdir(dir)).filter(x=>x.endsWith('.log')).map(n=>readFile(join(dir,n))))
        assert.equal(parts.reduce((n,b)=>n+b.length,0),textQuota)
        const sizes=parts.map(b=>b.length).sort((a,b)=>b-a)
        assert.equal(sizes.length,2)
        assert.ok(sizes[0]<=1048576&&sizes[0]>=1048573)
        assert.ok(!parts.find(b=>b.length===sizes[0])!.toString('utf8').includes('\ufffd'))
        console.info('TEXT_QUOTA_QA',JSON.stringify({textWritten,rawWritten:c.status.writtenRawBytes,parts:parts.map(b=>b.length),label:pane.statusLabel,error:c.status.error}))
    }finally{pane.ngOnDestroy();await c.dispose()}
}))

test('real inaccessible log path produces explicit failed status before RX',()=>temp(async root=>{
    const {chmod}=await import('node:fs/promises')
    const dir=join(root,'denied')
    const posixPermission=process.platform!=='win32'&&process.getuid?.()!==0
    if(posixPermission){await mkdir(dir);await chmod(dir,0o500)}
    else await writeFile(dir,'not a directory')
    const c=new SerialRecordingController()
    try{
        assert.ok(c.start({directory:dir,timestampText:true,maxTextFileSizeMiB:1},'Board','COM-FAKE'))
        const state=await c.flush()
        assert.equal(state.state,'failed');assert.match(state.error!,posixPermission?/EACCES|EPERM/:/EEXIST|ENOTDIR|EINVAL/)
        assert.equal(state.writtenRawBytes,0);assert.equal(state.rawPath,null)
        if(posixPermission)assert.equal((await readdir(dir)).length,0)
        else assert.equal(await readFile(dir,'utf8'),'not a directory')
        console.info('LOG_PERMISSION_QA',JSON.stringify({state:state.state,error:state.error}))
    }finally{await c.dispose();if(posixPermission)await chmod(dir,0o700)}
}))

test('real serial and SSH Log context commands bind only the selected leaf, reject stale actions, and preserve exact bytes',()=>temp(async root=>{
    const dirs={serial:join(root,'serial'),ssh:join(root,'ssh')}
    const requests:string[]=[], opens:string[]=[], reveals:string[]=[]
    let choice=gate<string|null>()
    class Base {
        hostApp={platform:'windows'}
        zone={run:(fn:()=>void)=>fn()}
        config={store:{profiles:[]},save:async()=>assert.fail('menu persisted profile')}
        platform={pickDirectory:()=>{requests.push('pick');return choice.promise},openPath:async(path:string)=>{opens.push(path);return ''},showItemInFolder:(path:string)=>reveals.push(path)}
        notifications={error:()=>undefined,notice:()=>undefined}
        sessionChanged$=new Signal()
        write(){assert.fail('terminal TX')}
        sendInput(){assert.fail('terminal TX')}
    }
    const panelClass=actualClass('../src/components/serialRecordingPanel.component.ts',{...common,'../serialRecording':{SerialRecordingController},'../currentLogOpener':{CurrentLogOpener}},'SerialRecordingPanelComponent')
    const serialClass=actualClass('../src/components/serialTab.component.ts',{
        ...common,'tabby-terminal':{...common['tabby-terminal'],ConnectableTerminalTabComponent:Base},'../serialRecording':{normalizeSerialRecordingSettings,SerialRecordingController,SerialRecordingClosePreparation},'../serialPayload':{SerialRxHexCapture},'./serialRecordingPanel.component':{SerialRecordingPanelComponent:panelClass},
    },'SerialTabComponent')
    const sshClass=actualClass('../../tabby-ssh/src/components/sshTab.component.ts',{
        ...common,'tabby-terminal':{...common['tabby-terminal'],ConnectableTerminalTabComponent:Base},
    },'SSHTabComponent')
    const a=new serialClass({},{}),b=new sshClass({}, {}, {}, {}, {})
    a.profile={id:'serial-A',name:'Board A',type:'serial',options:{port:'COM-FAKE'}}
    b.profile={id:'ssh-B',name:'Host B',type:'ssh',options:{}}
    a.session={open:true};b.session={open:true,recordingEndpoint:'localhost:22'}
    a.recordingSettings=normalizeSerialRecordingSettings({timestampText:true})
    b.recordingSettings=normalizeSerialRecordingSettings({timestampText:true,directory:dirs.ssh})
    const locations={TabBodyMenu:'body',TabHeaderMenu:'header'}
    const deps={'@angular/core':{Injectable:()=> (v:any)=>v},'tabby-core':{CommandProvider:class{},CommandLocation:locations,Platform:{Windows:'windows'}},'tabby-terminal':{recordingCommands}}
    const SP=actualClass('../src/commands.ts',{...deps,'./components/serialTab.component':{SerialTabComponent:serialClass}},'SerialCommandProvider')
    const HP=actualClass('../../tabby-ssh/src/commands.ts',{...deps,'./components/sshTab.component':{SSHTabComponent:sshClass}},'SSHCommandProvider')
    const providers=[new SP({instant:(x:string)=>x}),new HP({platform:'windows'},{getWinSCPPath:()=>null},{instant:(x:string)=>x})]
    const command=async(tab:any,name:string)=>{
        const cmds=(await Promise.all(providers.map(p=>p.provide({tab})))).flat()
        const prefix=tab===a?'serial':'ssh'
        const action=cmds.find((x:any)=>x.id===prefix+':'+name+'-logging')
        assert.ok(action)
        assert.equal(action.parent,prefix+':logging')
        assert.deepEqual(action.locations,['header','body'])
        assert.equal(cmds.filter((x:any)=>x.id===prefix+':logging').length,1)
        return action
    }
    try {
        assert.ok(!(await command(a,'pause')).run)
        assert.ok(!(await command(a,'open')).run)
        const staleA=await command(a,'start');a.session={open:true}
        await staleA.run();assert.equal(requests.length,0);assert.equal(a.recording.needsClose,false)
        // The same ManualRecordingStart owns direct menu and panel requests.
        const panel=new panelClass()
        panel.recording=a.recording;panel.starter=a.logStarter;panel.opener=a.logOpener
        panel.connected=true;panel.sessionIdentity=a.session;panel.profileName=a.profile.name;panel.port=a.profile.options.port
        const menuStart=await command(a,'start');const pending=menuStart.run()
        await panel.start();assert.equal(requests.length,1)
        panel.ngOnDestroy() // closing an unrelated panel cannot cancel the direct menu
        choice.resolve(dirs.serial);await pending;await a.recording.flush()
        assert.equal(a.recording.needsClose,true);assert.equal(b.recording.needsClose,false)
        assert.equal(a.recordingPanelOpen,false);assert.equal(a.recordingSettings.directory,dirs.serial)
        const staleStopA=await command(a,'stop')
        a.recording.append(Buffer.from('A-first\n'))
        await (await command(b,'start')).run();await b.recording.flush()
        b.recording.append(Buffer.from('B-only\n'))
        await (await command(a,'pause')).run()
        assert.equal(a.recording.isPaused,true);assert.equal(b.recording.isPaused,false)
        a.recording.append(Buffer.from('A-excluded\n'))
        await (await command(a,'resume')).run();a.recording.append(Buffer.from('A-last\n'))
        const aPath=a.recording.status.rawPath
        await (await command(a,'stop')).run();await (await command(b,'stop')).run()
        assert.deepEqual(await readFile(aPath),Buffer.from('A-first\nA-last\n'))
        assert.deepEqual(await readFile(b.recording.status.rawPath),Buffer.from('B-only\n'))
        assert.equal(a.recording.pausedExcludedBytes,11)
        await (await command(a,'open')).run();await (await command(b,'directory')).run();await (await command(a,'reveal')).run()
        assert.deepEqual(opens,[a.recording.status.textPath,dirs.ssh]);assert.deepEqual(reveals,[aPath])
        await (await command(a,'start')).run();await a.recording.flush()
        await staleStopA.run();assert.equal(a.recording.needsClose,true,'old generation stop must not close new writer')
        await a.recording.stop()
        // Stale profile or closed connection never initiates another chooser.
        const staleProfile=await command(b,'start');b.profile={...b.profile,name:'Renamed'}
        await staleProfile.run();assert.equal(b.recording.needsClose,false)
        b.session=null;assert.ok(!(await command(b,'start')).run)
        a.tabClosing=true;assert.ok(!(await command(a,'start')).run)
        assert.equal(requests.length,1)
    } finally {
        await a.recording.dispose();await b.recording.dispose()
    }
}))

test('serial panel collapse invalidates its own pending native picker, direct cancel or close makes no accidental log',()=>temp(async root=>{
    const c=new SerialRecordingController()
    let session:object|null={}, profileId="A", settings=normalizeSerialRecordingSettings(), choice=gate<string|null>(), picks=0
    const platform={pickDirectory:()=>{picks++;return choice.promise},openPath:async()=>'',showItemInFolder:()=>{}}
    const starter=new ManualRecordingStart(platform,()=>session?{recording:c,session,profile:'Board',profileId,endpoint:'COM-FAKE',settings}:null,s=>{settings=s})
    const opener=new CurrentLogOpener(platform,()=>c)
    const Panel=actualClass('../src/components/serialRecordingPanel.component.ts',{...common,'../serialRecording':{SerialRecordingController},'../currentLogOpener':{CurrentLogOpener}},'SerialRecordingPanelComponent')
    const panel=new Panel();panel.recording=c;panel.starter=starter;panel.opener=opener
    const first=panel.start();panel.ngOnDestroy();choice.resolve(root);await first
    assert.equal(c.needsClose,false);assert.deepEqual(await readdir(root),[])
    choice=gate();const direct=starter.start();choice.resolve(null);assert.equal(await direct,false)
    choice=gate();const close=starter.start();session=null;choice.resolve(root);assert.equal(await close,false)
    session={};choice=gate();const replaced=starter.start();profileId="B";choice.resolve(root);assert.equal(await replaced,false)
    choice=gate();const cancelledClose=starter.start();starter.cancelPending();choice.resolve(root);assert.equal(await cancelledClose,false)
    assert.equal(picks,5);assert.deepEqual(await readdir(root),[])
    await c.dispose()
}))

test('collapsing an old serial panel cannot cancel a newer direct-menu opener of the same retained writer generation',()=>temp(async root=>{
    const c=new SerialRecordingController(),calls:string[]=[]
    c.start({directory:root},'Board','COM-FAKE')
    c.append(Buffer.from('data'));await c.flush()
    const realFlush=c.flush.bind(c),stable=await realFlush(),flush=gate<DailyLogStatus>()
    const p=new CurrentLogOpener({openPath:async path=>{calls.push(path);return ''},showItemInFolder:path=>calls.push(path)},()=>c)
    const Panel=actualClass('../src/components/serialRecordingPanel.component.ts',{...common,'../serialRecording':{SerialRecordingController},'../currentLogOpener':{CurrentLogOpener}},'SerialRecordingPanelComponent')
    const pane=new Panel();pane.recording=c;pane.opener=p
    pane.starter=new ManualRecordingStart({pickDirectory:async()=>null},()=>null,()=>{})
    c.flush=()=>flush.promise
    const generation=c.recordingGeneration
    try{
        const oldPanel=pane.openCurrentLog(),oldToken=p.pendingToken
        p.cancelPending() // close preparation invalidates that previous request
        assert.equal(pane.openingCurrentLog,true,'same panel stays busy until its earlier request settles')
        await pane.openCurrentLog()
        assert.equal(p.pendingToken,undefined,'same panel cannot overwrite its in-flight token')
        const newerMenu=p.open(),newToken=p.pendingToken
        assert.ok(oldToken&&newToken);assert.notEqual(oldToken,newToken);assert.equal(c.recordingGeneration,generation)
        pane.ngOnDestroy();assert.equal(p.pendingToken,newToken,'old component must not cancel new native lookup')
        flush.resolve(stable);await Promise.all([oldPanel,newerMenu])
        assert.deepEqual(calls,[c.currentLogPath])
    }finally{flush.resolve(stable);c.flush=realFlush;await c.dispose()}
}))
