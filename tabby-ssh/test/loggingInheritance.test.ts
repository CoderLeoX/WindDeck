import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { normalizeSerialRecordingSettings } from '../../tabby-terminal/src/recording/serialRecording'

function load (relative: string, modules: Record<string, any>) {
    const { outputText } = ts.transpileModule(readFileSync(new URL(relative, import.meta.url), 'utf8'), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true, esModuleInterop: true },
    })
    const m = { exports: {} as Record<string, any> }
    new Function('require', 'module', 'exports', outputText)((name: string) => modules[name] ?? {}, m, m.exports)
    return m.exports
}

test('SSH and existing serial settings edit only overridden leaves; inherited profile/group defaults remain live', () => {
    const { ConfigProxy } = load('../../tabby-core/src/services/config.service.ts', {
        '@angular/core': { Injectable: () => (v: unknown) => v, Inject: () => () => {}, Optional: () => () => {} },
        'deep-equal': (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b),
        'clone-deep': (v: unknown) => structuredClone(v),
    })
    const { SSHProfileSettingsComponent } = load('../src/components/sshProfileSettings.component.ts', {
        '@angular/core': { Component: () => (v: unknown) => v, ViewChild: () => () => {} },
        'tabby-core': { Platform: {} }, 'tabby-terminal': { normalizeSerialRecordingSettings },
    })
    const { SerialProfileSettingsComponent } = load('../../tabby-serial/src/components/serialProfileSettings.component.ts', {
        '@angular/core': { Component: () => (v: unknown) => v },
        'tabby-core': { Platform: {} }, '../serialRecording': { normalizeSerialRecordingSettings },
    })
    for (const component of [SSHProfileSettingsComponent, SerialProfileSettingsComponent]) {
        const real = { options: {} as Record<string, any> }
        const defaults = { options: { recording: normalizeSerialRecordingSettings({ autoStart: true, directory: '/default' }) } }
        const editor = Object.create(component.prototype)
        editor.profile = new ConfigProxy(real, defaults)
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).autoStart, true)
        if (component === SSHProfileSettingsComponent) editor.updateRecording('autoStart', false)
        else editor.updateRecording({ ...normalizeSerialRecordingSettings(editor.profile.options.recording), autoStart: false })
        assert.deepEqual(real.options.recording, { autoStart: false })
        editor.profile.__setDefaults({ options: { recording: normalizeSerialRecordingSettings({ autoStart: true, directory: '/new-default' }) } })
        assert.equal(editor.profile.options.recording.directory, '/new-default')
        assert.equal(editor.profile.options.recording.autoStart, false)
    }
})

test('actual provider schema/ConfigProxy restores saved timestamp format and preserves inherited override/reset', async()=>{
    const { ConfigProxy } = load('../../tabby-core/src/services/config.service.ts', {
        '@angular/core': { Injectable:()=> (v:unknown)=>v, Inject:()=>()=>{}, Optional:()=>()=>{} },
        'deep-equal': (a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b),
        'clone-deep': (v:unknown)=>structuredClone(v),
    })
    const { saveProfileRecordingSettings }=await import('../../tabby-terminal/src/recording/profileRecordingSettings')
    const { defaultTimestampFormat }=await import('../../tabby-terminal/src/recording/dailySessionLog')
    const core={Platform:{},QuickConnectProfileProvider:class{}}
    const deps={
        '@angular/core':{Injectable:()=> (v:unknown)=>v, Component:()=> (v:unknown)=>v, ViewChild:()=>()=>{}},
        'tabby-core':core,'tabby-terminal':{normalizeSerialRecordingSettings,defaultTimestampFormat},
        '../serialRecording':{normalizeSerialRecordingSettings},'./serialRecording':{normalizeSerialRecordingSettings},
        './api':{SSHAlgorithmType:{HMAC:'hmac'},BAUD_RATES:[]},'./algorithms':{defaultAlgorithms:{hmac:[]}},
        '@biesbjerg/ngx-translate-extract-marker':{marker:(v:string)=>v},
    }
    const {SSHProfilesService}=load('../src/profiles.ts',deps)
    const {SerialProfilesService}=load('../../tabby-serial/src/profiles.ts',deps)
    const {SSHProfileSettingsComponent}=load('../src/components/sshProfileSettings.component.ts',deps)
    const {SerialProfileSettingsComponent}=load('../../tabby-serial/src/components/serialProfileSettings.component.ts',deps)
    const format='[%H:%M:%S.%e] %v', global='[%Y-%m-%d] %v', changedGlobal='[%S] %v'
    for(const [type,Provider,Editor] of [['ssh',SSHProfilesService,SSHProfileSettingsComponent],['serial',SerialProfilesService,SerialProfileSettingsComponent]] as const){
        const provider=new Provider()
        const defaults=provider.configDefaults
        const raw:any={type,id:'saved',options:{recording:{},port:22}}
        const original=new ConfigProxy(raw,defaults)
        assert.equal(normalizeSerialRecordingSettings(original.options.recording).timestampFormat??defaultTimestampFormat,defaultTimestampFormat)
        assert.equal(normalizeSerialRecordingSettings(original.options.recording).maxTextFileSizeMiB,0)
        assert.deepEqual(raw.options.recording,{},'untouched legacy profile must not be modified')
        // Online Save writes to raw store while the next process reconstructs
        // the provider/ConfigProxy from serialized values.
        const store={profiles:[raw]}
        let serialized=''
        const config={store,save:async()=>{serialized=JSON.stringify(store)}}
        assert.equal(await saveProfileRecordingSettings(config,raw,{timestampText:true,timestampFormat:format,maxTextFileSizeMiB:7}),null)
        const reloaded=JSON.parse(serialized).profiles[0]
        assert.equal(reloaded.options.recording.maxTextFileSizeMiB,7)
        assert.equal(reloaded.options.recording.timestampFormat,format)
        const restarted=new ConfigProxy(reloaded,new Provider().configDefaults)
        assert.equal(normalizeSerialRecordingSettings(restarted.options.recording).maxTextFileSizeMiB,7)
        assert.equal(normalizeSerialRecordingSettings(restarted.options.recording).timestampFormat,format)
        // Global/group default merges create the same structural proxy shape;
        // only explicit profile differences are stored.
        const inheritedDefaults=structuredClone(defaults)
        inheritedDefaults.options.recording.timestampFormat=global
        inheritedDefaults.options.recording.maxTextFileSizeMiB=3
        const fresh:any={type,id:'another',options:{recording:{}}}
        const editor=Object.create(Editor.prototype)
        editor.profile=new ConfigProxy(fresh,inheritedDefaults)
        const set=(value:string)=>{
            if(type==='ssh')editor.updateRecording('timestampFormat',value)
            else editor.updateRecording({...normalizeSerialRecordingSettings(editor.profile.options.recording),timestampFormat:value})
        }
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).timestampFormat,global)
        assert.deepEqual(fresh.options.recording,{})
        set(format)
        assert.deepEqual(fresh.options.recording,{timestampFormat:format})
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).timestampFormat,format)
        set(global)
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).maxTextFileSizeMiB,3)
        const setText=(value:number)=>{
            if(type==='ssh')editor.updateRecording('maxTextFileSizeMiB',value)
            else editor.updateRecording({...normalizeSerialRecordingSettings(editor.profile.options.recording),maxTextFileSizeMiB:value})
        }
        setText(0)
        assert.deepEqual(fresh.options.recording,{maxTextFileSizeMiB:0},'explicit 0 disables an inherited positive cap')
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).maxTextFileSizeMiB,0)
        setText(3)
        assert.deepEqual(fresh.options.recording,{},'reset to inherited value removes the override')
        const newDefaults=structuredClone(inheritedDefaults)
        newDefaults.options.recording.timestampFormat=changedGlobal
        newDefaults.options.recording.maxTextFileSizeMiB=9
        editor.profile.__setDefaults(newDefaults)
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).timestampFormat,changedGlobal)
        assert.equal(normalizeSerialRecordingSettings(editor.profile.options.recording).maxTextFileSizeMiB,9)
    }
})

test('actual SSH/Serial capture health opt-in survives persisted settings/proxy rebuild and explicit false overrides inherited true', async()=>{
    const { ConfigProxy } = load('../../tabby-core/src/services/config.service.ts', {
        '@angular/core': { Injectable:()=> (v:unknown)=>v, Inject:()=>()=>{}, Optional:()=>()=>{} },
        'deep-equal': (a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b),
        'clone-deep': (v:unknown)=>structuredClone(v),
    })
    const { saveProfileRecordingSettings }=await import('../../tabby-terminal/src/recording/profileRecordingSettings')
    const { SerialRecordingController }=await import('../../tabby-terminal/src/recording/serialRecording')
    const { DailySessionLog }=await import('../../tabby-terminal/src/recording/dailySessionLog')
    const {mkdtemp,readFile,readdir,rm}=await import('node:fs/promises')
    const {tmpdir}=await import('node:os')
    const {join}=await import('node:path')
    const core={Platform:{},QuickConnectProfileProvider:class{}}
    const deps={
        '@angular/core':{Injectable:()=> (v:unknown)=>v, Component:()=> (v:unknown)=>v, ViewChild:()=>()=>{}},
        'tabby-core':core,'tabby-terminal':{normalizeSerialRecordingSettings},
        '../serialRecording':{normalizeSerialRecordingSettings},'./serialRecording':{normalizeSerialRecordingSettings},
        './api':{SSHAlgorithmType:{HMAC:'hmac'},BAUD_RATES:[]},'./algorithms':{defaultAlgorithms:{hmac:[]}},
        '@biesbjerg/ngx-translate-extract-marker':{marker:(v:string)=>v},
    }
    const {SSHProfilesService}=load('../src/profiles.ts',deps)
    const {SerialProfilesService}=load('../../tabby-serial/src/profiles.ts',deps)
    const dir=await mkdtemp(join(tmpdir(),'wd-health-schema-'))
    try{
        for(const [type,Provider] of [['serial',SerialProfilesService],['ssh',SSHProfilesService]] as const){
            const defaults=new Provider().configDefaults
            const legacy={options:{recording:{}}}
            const legacyProxy=new ConfigProxy(legacy,defaults)
            assert.notEqual(normalizeSerialRecordingSettings(legacyProxy.options.recording).captureHealth,true)
            assert.deepEqual(legacy.options.recording,{},'unmodified default remains off and is not persisted')
            const raw:any={type,id:'saved',options:{recording:{captureHealth:true}}}
            let saved=''
            const config={store:{profiles:[raw]},save:async()=>{saved=JSON.stringify(config.store)}}
            const outputDir=join(dir,type)
            // Deliberate explicit opt-in stored in existing config must survive
            // a regular logging settings save, even though that UI does not
            // edit the independent health option.
            assert.equal(await saveProfileRecordingSettings(config,raw,{autoStart:true,directory:outputDir}),null)
            const restored=JSON.parse(saved).profiles[0]
            assert.equal(restored.options.recording.captureHealth,true)
            const proxy=new ConfigProxy(restored,new Provider().configDefaults)
            const effective=normalizeSerialRecordingSettings(proxy.options.recording)
            assert.equal(effective.captureHealth,true,'persisted explicit opt-in disappears from effective profile if provider schema omits this field')
            const c=new SerialRecordingController(undefined,(opts,notify)=>new DailySessionLog(opts,notify,{healthIntervalMs:20}))
            try{
                await c.prepareConnection(effective,'fixture','COM-FAKE')
                assert.ok(c.append(Buffer.from('health payload\n')))
                await c.stop()
                let heartbeat=''
                for(let i=0;i<100;i++){
                    const name=(await readdir(outputDir)).find(n=>n.startsWith('capture-health-'))
                    if(name){
                        heartbeat=await readFile(join(outputDir,name),'utf8')
                        if(heartbeat.includes('"state":"closed"'))break
                    }
                    await new Promise(r=>setTimeout(r,10))
                }
                assert.match(heartbeat,/"state":"closed"/)
                assert.doesNotMatch(heartbeat,/health payload/)
            }finally{await c.dispose()}
            // Structural provider defaults declare the field, enabling group
            // inheritance and the explicit false/override reset semantics.
            const enabledDefaults=structuredClone(defaults)
            enabledDefaults.options.recording.captureHealth=true
            const inherited:any={options:{recording:{}}}
            const editor=new ConfigProxy(inherited,enabledDefaults)
            assert.equal(normalizeSerialRecordingSettings(editor.options.recording).captureHealth,true)
            assert.deepEqual(inherited.options.recording,{})
            editor.options.recording.captureHealth=false
            assert.deepEqual(inherited.options.recording,{captureHealth:false})
            assert.equal(normalizeSerialRecordingSettings(editor.options.recording).captureHealth,false)
            editor.options.recording.captureHealth=true
            assert.deepEqual(inherited.options.recording,{})
            editor.__setDefaults(defaults)
            assert.equal(normalizeSerialRecordingSettings(editor.options.recording).captureHealth,false)
        }
    }finally{await rm(dir,{recursive:true,force:true})}
})
