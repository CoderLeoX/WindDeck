const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const ts = require('typescript')
const yaml = require('js-yaml')
const base = path.resolve(__dirname,'../..')
const read = relative => fs.readFileSync(path.join(base,relative),'utf8')
const decorator = () => () => {}
function actual (file, deps={}, runtime=process) {
    const out = ts.transpileModule(read(file),{
        compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true,experimentalDecorators:true},
        reportDiagnostics:true,
    })
    assert.deepEqual(out.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error)??[],[])
    const module={exports:{}}
    new Function('module','exports','require','process',out.outputText)(module,module.exports,name=>{
        assert.ok(Object.hasOwn(deps,name),'Unexpected import: '+name)
        return deps[name]
    },runtime)
    return module.exports
}
const identity=actual('tabby-core/src/api/applicationIdentity.ts')
const identityModule='../../tabby-core/src/api/applicationIdentity'
const dataPath=actual('app/lib/desktopIdentity.ts',{path,fs,[identityModule]:identity})
const angular={Injectable:decorator}
function fixture () {
    const root=fs.mkdtempSync(path.join(os.tmpdir(),'winddeck-identity-fixture-'))
    const appData=path.join(root,'AppData'), bin=path.join(root,'bin')
    fs.mkdirSync(appData);fs.mkdirSync(bin)
    const exe=path.join(bin,'WindDeck.exe')
    const old=path.join(appData,'Tabby'), terminus=path.join(appData,'terminus'), oldPortable=path.join(bin,'data')
    for(const dir of [old,terminus,oldPortable]) {
        fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'config.yaml'),'legacy: sentinel\n')
    }
    const sentinel=()=>[old,terminus,oldPortable].map(dir=>fs.readFileSync(path.join(dir,'config.yaml'),'utf8'))
    return {root,appData,bin,exe,old,terminus,oldPortable,sentinel,dispose:()=>fs.rmSync(root,{recursive:true,force:true})}
}
test('package metadata, technical identity and Windows installer agree; no legacy uninstall',()=>{
    const cfg=yaml.load(read('electron-builder.yml')), pkg=JSON.parse(read('app/package.json'))
    assert.equal(cfg.appId,identity.desktopAppId)
    assert.equal(cfg.productName,identity.desktopAppName)
    assert.equal(pkg.productName,identity.desktopAppName)
    assert.equal(pkg.name,'winddeck')
    assert.equal(cfg.win.executableName,identity.desktopExecutableName)
    assert.equal(cfg.nsis.shortcutName,identity.desktopAppName)
    assert.equal(cfg.nsis.allowToChangeInstallationDirectory,false)
    assert.equal(cfg.nsis.deleteAppDataOnUninstall,false)
    assert.deepEqual(cfg.protocols[0].schemes,[identity.desktopUriScheme])
    assert.match(cfg.win.artifactName,/^winddeck-/);assert.match(cfg.nsis.artifactName,/^winddeck-/)
    assert.doesNotMatch(read('electron-builder.yml'),/org\.tabby|--replaces|terminus-terminal/)
    const installer=read('build/installer.nsh')
    assert.doesNotMatch(installer,/LOCALAPPDATA|Update\.exe|shell\\Tabby|Registration "tabby"/)
    assert.match(installer,/shell\\WindDeck/);assert.match(installer,/Registration "winddeck"/)
    assert.match(installer,/APP_EXECUTABLE_FILENAME/);assert.match(installer,/isUpdated/)
    assert.match(installer,/vc_redist\.exe/)
    assert.match(read('scripts/build-windows.mjs'),/publish: null/)
    assert.match(read('scripts/build-windows.mjs'),/publish: 'never'/)
    assert.doesNotMatch(read('scripts/build-windows.mjs'),/KEYGEN_TOKEN/)
})
test('packaged startup ignores both legacy env vars, old adjacent portable data and old installed profile',()=>{
    const f=fixture()
    try{
        const before=f.sentinel()
        const env={TABBY_CONFIG_DIRECTORY:f.old,WINDDECK_CONFIG_DIRECTORY:f.old,TABBY_PLUGINS:f.old,NODE_PATH:f.old,TABBY_DEV:'1',TABBY_FORCE_ANGULAR_PROD:'1',RUST_TARGET_TRIPLE:'old',PORTABLE_EXECUTABLE_FILE:'old Tabby.exe'}
        const paths={appData:f.appData,exe:f.exe,userData:f.old,sessionData:f.old};let name
        const app={isPackaged:true,getPath:k=>paths[k],setPath:(k,v)=>paths[k]=v,setName:x=>name=x}
        actual('app/lib/portable.ts',{electron:{app},[identityModule]:identity,'./desktopIdentity':dataPath},{env})
        const fresh=path.join(f.appData,identity.desktopAppId)
        assert.equal(name,identity.desktopAppName);assert.equal(paths.userData,fresh);assert.equal(paths.sessionData,fresh)
        assert.equal(env.WINDDECK_CONFIG_DIRECTORY,fresh);assert.equal(env.TABBY_CONFIG_DIRECTORY,fresh)
        for(const k of ['TABBY_PLUGINS','NODE_PATH','TABBY_DEV','TABBY_FORCE_ANGULAR_PROD','RUST_TARGET_TRIPLE','PORTABLE_EXECUTABLE_FILE']) assert.equal(env[k],undefined)
        assert.ok(fs.statSync(fresh).isDirectory())
        assert.deepEqual(f.sentinel(),before)
        const realMarker=path.join(f.bin,identity.desktopPortableDataName)
        fs.mkdirSync(realMarker)
        actual('app/lib/portable.ts',{electron:{app},[identityModule]:identity,'./desktopIdentity':dataPath},{env})
        assert.equal(paths.userData,realMarker);assert.equal(paths.sessionData,realMarker)
        assert.deepEqual(f.sentinel(),before)
    }finally{f.dispose()}
})
test('new portable marker may not symlink/junction a legacy profile directory',()=>{
    const f=fixture()
    try{
        const marker=path.join(f.bin,identity.desktopPortableDataName)
        fs.symlinkSync(f.old,marker,'junction')
        assert.equal(dataPath.independentDataPath(f.appData,f.exe),marker)
        assert.throws(()=>dataPath.ensureIndependentDataPath(marker),/real directory/)
        assert.equal(fs.readFileSync(path.join(f.old,'config.yaml'),'utf8'),'legacy: sentinel\n')
    }finally{f.dispose()}
})
test('actual config read/save/backup never migrate newer Terminus or respect old env',async()=>{
    const f=fixture()
    try{
        const before=f.sentinel(), fresh=path.join(f.appData,identity.desktopAppId);fs.mkdirSync(fresh)
        const c=actual('app/lib/config.ts',{fs,path,'js-yaml':yaml,atomically:{writeFile:fs.promises.writeFile}},{env:{WINDDECK_CONFIG_DIRECTORY:fresh,TABBY_CONFIG_DIRECTORY:f.old}})
        assert.deepEqual(c.loadConfig(),{});assert.equal(fs.existsSync(path.join(fresh,'config.yaml')),false)
        await c.saveConfig('profiles: []\n')
        assert.deepEqual(c.loadConfig(),{profiles:[]})
        assert.equal(fs.readFileSync(path.join(fresh,'config.yaml.backup'),'utf8'),'profiles: []\n')
        assert.deepEqual(f.sentinel(),before)
    }finally{f.dispose()}
})
test('early main error logger uses independent path before portable/env init',()=>{
    const f=fixture()
    try{
        const handlers=new Map(), printed=[]
        const runtime={env:{TABBY_CONFIG_DIRECTORY:f.old,WINDDECK_CONFIG_DIRECTORY:f.old},stderr:{write:(s)=>printed.push(s)},on:(k,f)=>handlers.set(k,f)}
        const e=actual('app/lib/errors.ts',{electron:{app:{getPath:k=>k==='appData'?f.appData:f.exe}},module:{},fs,path,'./desktopIdentity':dataPath},runtime)
        e.logMainError('fixture','synthetic')
        assert.ok(handlers.has('uncaughtException'));assert.ok(printed.length)
        assert.match(fs.readFileSync(path.join(f.appData,identity.desktopAppId,'main-process-errors.log'),'utf8'),/fixture: synthetic/)
        assert.equal(fs.existsSync(path.join(f.old,'main-process-errors.log')),false)
    }finally{f.dispose()}
})
test('single instance lock and protocol registration after new path; old scheme never routes',()=>{
    const src=read('app/lib/index.ts')
    assert.ok(src.indexOf("import './portable'")<src.indexOf("from './config'"))
    assert.ok(src.indexOf("import './portable'")<src.indexOf('requestSingleInstanceLock()'))
    assert.match(src,/setAppUserModelId\(desktopAppId\)/)
    assert.match(src,/setAsDefaultProtocolClient\(desktopUriScheme/)
    assert.doesNotMatch(src,/setAsDefaultProtocolClient\('tabby'\)|xdg-mime/)
    const url=actual('app/lib/urlHandler.ts',{[identityModule]:identity,'./cli':{createParserConfig:()=>({commands:[{command:'profile [profileName]',options:{profileName:{type:'string'}}}]})},'shell-quote':{parse:x=>[x]}})
    assert.equal(url.isTabbyURL('tabby://profile?profileName=old'),false)
    assert.equal(url.parseTabbyURL('tabby://profile?profileName=old'),null)
    assert.equal(url.isTabbyURL('WINDDECK://profile?profileName=fixture'),true)
    assert.deepEqual(url.parseTabbyURL('winddeck://profile?profileName=fixture'),{_:['profile'],profileName:'fixture'})
})
test('actual Keytar read/write/delete and key passphrase namespace never access old values',async()=>{
    const key='ssh@fixture.invalid:2222',privateKey='ssh-private-key:fixture-id'
    const db=new Map([[key+'|fixture','old-sentinel'],[privateKey+'|user','old-passphrase']]), calls=[]
    const keytar={
        getPassword:async(k,a)=>{calls.push(k);return db.get(k+'|'+a)??null},
        setPassword:async(k,a,v)=>{calls.push(k);db.set(k+'|'+a,v)},
        deletePassword:async(k,a)=>{calls.push(k);db.delete(k+'|'+a);return true},
    }
    const {PasswordStorageService}=actual('tabby-ssh/src/services/passwordStorage.service.ts',{keytar,'@angular/core':angular,'tabby-core':identity})
    const s=new PasswordStorageService({isEnabled:()=>false})
    const p={options:{host:'fixture.invalid',port:2222,user:'fixture'}}
    assert.equal(await s.loadPassword(p),null);assert.equal(await s.loadPrivateKeyPassword('fixture-id'),null)
    await s.savePassword(p,'new-value');await s.savePrivateKeyPassword('fixture-id','new-passphrase')
    assert.equal(await s.loadPassword(p),'new-value');assert.equal(await s.loadPrivateKeyPassword('fixture-id'),'new-passphrase')
    await s.deletePassword(p);await s.deletePrivateKeyPassword('fixture-id')
    assert.equal(db.get(key+'|fixture'),'old-sentinel');assert.equal(db.get(privateKey+'|user'),'old-passphrase')
    assert.ok(calls.every(k=>k.startsWith(identity.desktopCredentialPrefix)))
})
test('actual registry service does no startup migration, quotes own paths, refuses unrelated handler',async()=>{
    const old='Software\\Classes\\*\\shell\\Tabby'
    const oldLegacy='Software\\Classes\\*\\shell\\Paste path into Tabby'
    const map=new Map([[old,{v:'old-sentinel'}],[oldLegacy,{v:'legacy-sentinel'}]])
    const writes=[]
    const reg={HK:{CU:'CU'},REG:{SZ:'SZ'},getRegistryKey:(_h,k)=>map.get(k),getRegistryValue:(_h,k,n)=>map.get(k)?.[n],
        createRegistryKey:(_h,k)=>{writes.push(k);if(!map.has(k))map.set(k,{})},
        setRegistryValue:(_h,k,n,_t,v)=>{writes.push(k);map.get(k)[n]=v},
        deleteRegistryKey:(_h,k)=>{writes.push(k);for(const q of [...map.keys()])if(q===k||q.startsWith(k+'\\'))map.delete(q)},
    }
    const {ShellIntegrationService}=actual('tabby-electron/src/services/shellIntegration.service.ts',{'@angular/core':angular,'tabby-core':{...identity,Platform:{Windows:'win',macOS:'mac'}},'windows-native-registry':reg})
    const exe='C:\\Independent Dir\\WindDeck.exe'
    const s=new ShellIntegrationService({app:{getPath:()=>exe}},{platform:'win'})
    assert.equal(writes.length,0);assert.equal(await s.isInstalled(),false)
    await s.install();assert.equal(await s.isInstalled(),true)
    const own='Software\\Classes\\*\\shell\\WindDeck'
    assert.equal(map.get(own+'\\command')[''],'"'+exe+'" paste "%V"')
    assert.ok(writes.every(k=>k.includes('WindDeck')))
    map.get(own+'\\command')['']='"C:\\Other\\WindDeck.exe" paste "%V"'
    const before=writes.length
    await assert.rejects(s.install(),/another installation/);assert.equal(writes.length,before)
    await s.remove();assert.ok(map.has(own));assert.ok(map.has(old));assert.ok(map.has(oldLegacy))
    assert.equal(map.get(old).v,'old-sentinel');assert.equal(map.get(oldLegacy).v,'legacy-sentinel')
    assert.equal(await s.isInstalled(),false)
    const mac=new ShellIntegrationService({app:{getPath:()=>exe}},{platform:'mac'});await mac.install();await mac.remove()
})
test('OpenSSH profile opt-out strictly does not access filesystem; auto key locator removed and explicit agent only',async()=>{
    let access=0
    const fsMock=new Proxy({}, {get:()=>()=>{access++;throw Error('unexpected filesystem read')}})
    const deps={'fs/promises':fsMock,fs:fsMock,path,glob:{},'js-yaml':yaml,'@angular/core':angular,'tabby-ssh':{SSHProfileImporter:class{},AutoPrivateKeyLocator:class{},PortForwardType:{}},'ssh-config':{}}
    const {OpenSSHImporter}=actual('tabby-electron/src/sshImporters.ts',deps)
    const cfg={store:{ssh:{importOpenSSHProfiles:false}}}
    const importer=new OpenSSHImporter({app:{getPath:()=>'/synthetic-only'}}, cfg)
    for(const v of [undefined,false,null,0,'true','false',{},[]]) {cfg.store.ssh.importOpenSSHProfiles=v;assert.deepEqual(await importer.getProfiles(),[])}
    assert.equal(access,0)
    const index=read('tabby-electron/src/index.ts')
    assert.doesNotMatch(index,/provide: AutoPrivateKeyLocator/)
    assert.match(read('tabby-ssh/src/config.ts'),/importOpenSSHProfiles: false/)
    assert.match(read('tabby-ssh/src/session/ssh.ts'),/if \(this.profile.options.auth === 'agent'\)/)
    assert.doesNotMatch(read('tabby-ssh/src/session/ssh.ts'),/if \(!this.profile.options.auth \|\| this.profile.options.auth === 'agent'\)/)
})
test('external old plugins cannot auto-discover, no default global shortcut, own source link only',()=>{
    assert.match(read('app/src/plugins.ts'),/const paths = process.env.TABBY_DEV \? nodeModule.globalPaths : independentPluginPaths/)
    assert.match(read('app/src/plugins.ts'),/independentPluginPaths = \[builtinPluginsPath, path.join\(userPluginsPath, 'node_modules'\)\]/)
    assert.equal((read('tabby-electron/src/config.ts').match(/'toggle-window': \[\]/g)||[]).length,3)
    assert.doesNotMatch(read('tabby-electron/src/services/hostApp.service.ts'),/PORTABLE_EXECUTABLE_FILE/)
    assert.doesNotMatch(read('tabby-electron/src/services/shellIntegration.service.ts'),/PORTABLE_EXECUTABLE_FILE|Open Tabby|Paste path into Tabby/)
    assert.doesNotMatch(read('tabby-core/src/services/homeBase.service.ts'),/Eugeny|discord\.gg|translate\.tabby\.sh|issues\/new\?body/)
    assert.match(read('tabby-core/src/services/homeBase.service.ts'),/https:\/\/github\.com\/CoderLeoX\/WindDeck/)
    assert.doesNotMatch(read('tabby-settings/src/index.ts'),/ReleaseNotesComponent/)
})
test('actual Pug / Angular templates compile and show independent visible identity',async()=>{
    const pug=require('pug'),{parseTemplate}=await import(require.resolve('@angular/compiler'))
    const templates=['tabby-core/src/components/startPage.component.pug','tabby-core/src/components/titleBar.component.pug','tabby-core/src/components/welcomeTab.component.pug','tabby-settings/src/components/settingsTab.component.pug','tabby-ssh/src/components/sshSettingsTab.component.pug']
    for(const file of templates){
        const html=pug.render(read(file));assert.deepEqual(parseTemplate(html,file).errors??[],[],file)
        if(file!=='tabby-ssh/src/components/sshSettingsTab.component.pug')assert.match(html,/WindDeck/,file)
    }
    assert.match(pug.render(read('app/index.pug')),/WindDeck/)
})
test('independent config sync cannot use an old configured host/token',async()=>{
    const log={create:()=>({})}
    const config={ get ready$(){assert.fail('Subscribed to former config sync')}, get store(){assert.fail('Read former sync configuration')} }
    const {ConfigSyncService}=actual('tabby-settings/src/services/configSync.service.ts',{'js-yaml':yaml,'@angular/core':angular,'tabby-core':{Platform:{Web:'web'}}})
    const svc=new ConfigSyncService(log,{}, {platform:'win'},config)
    assert.equal(svc.isAvailable(),false)
    assert.equal(svc.isEnabled(),false)
    await assert.rejects(svc.getConfigs(),/No independent configuration sync service/)
})
