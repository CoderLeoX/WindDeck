import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { createServer, connect } from 'node:net'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import { savedProfileKey } from '../src/components/profileTreeOpenSessions.ts'
const read=file=>readFileSync(new URL(file,import.meta.url),'utf8')
const compile=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2020,module:ts.ModuleKind.ES2020}}).outputText
const management=await import('data:text/javascript;base64,'+Buffer.from(compile(read('../src/components/profileTreeManagement.ts')).replace("'./profileTreeSearch'",JSON.stringify(new URL('../src/components/profileTreeSearch.ts',import.meta.url).href))).toString('base64'))
const {sessionFolderChoices,duplicateEndpointDraft}=management
function extract(file,cls,names,deps={}){
    const ast=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true)
    const declaration=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.getText(ast)===cls)
    assert.ok(declaration)
    const members=declaration.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
    assert.equal(members.length,names.length)
    return new Function(...Object.keys(deps),compile('class Actual { '+members.join('\n')+' }; return Actual'))(...Object.values(deps))
}
const serviceMethods=['resolveEditableProfile','setProfileHidden','newProfile','resolveProfileGroup','getSyncProfileGroups','getProviderProfileGroupDefaults','getProviderDefaults','getProfileDefaults']
const treeMethods=['managedProfile','moveFolderChoices','duplicateSavedEndpoint','canMoveWithoutDefaults','moveSavedProfile','hideSavedProfile','profileContextMenu']
const ActualService=extract('../src/services/profiles.service.ts','ProfilesService',serviceMethods,{uuidv4:()=> 'new-uuid',slugify:s=>s.replace(/ /g,'-'),deepClone:structuredClone})
const ActualTree=extract('../src/components/profileTree.component.ts','ProfileTreeComponent',treeMethods,{savedProfileKey,sessionFolderChoices,duplicateEndpointDraft})
const p=(id,name,type='ssh',extra={})=>({id,name,type,group:'A',options:{host:'192.0.2.25',port:22},...extra})
const folders=[
    {id:'A',name:'Lab'},
    {id:'B',name:'Office'},
    {id:'C',name:'Servers',parentGroupId:'A'},
    {id:'D',name:'Servers',parentGroupId:'B'},
    {id:'E',name:'Sensitive',defaults:{ssh:{options:{user:'synthetic-user'}}}},
]
const fixture=()=>{
    const profile=p('id-1','Build'), sameName=p('id-2','Build','ssh',{group:'B'})
    const groups=structuredClone(folders)
    const config={store:{profiles:[profile,sameName],profileBlacklist:[],groups,profileDefaults:{ssh:{options:{port:22}}}},enabledServices:providers=>providers,save:async()=>{config.saves++},saves:0}
    const service=new ActualService();service.config=config
    const providers=[{id:'ssh'},{id:'serial'}]
    service.getProviders=()=>providers
    service.providerForProfile=p=>providers.find(x=>x.id===p.type)
    service.profileDefaults={options:{}}
    const calls={messages:[],drafts:[],menus:[],launches:0,edits:0,manager:0}
    const tree=new ActualTree()
    tree.canManageProfiles=true
    tree.profileTreeDestroyed=false
    tree.config=config
    tree.profilesService=service
    tree.translate={instant:(s,values={})=>s.replace(/\{(\w+)\}/g,(_,key)=>String(values[key]??''))}
    let response=1,editResult=draft=>null
    tree.platform={
        popupContextMenu:menu=>calls.menus.push(menu),
        showMessageBox:async options=>{calls.messages.push(options);return typeof response==='function'?response(options):{response}},
    }
    tree.showProfileEditor=async(draft,provider)=>{calls.drafts.push({draft,provider});return editResult(draft)}
    tree.launchProfile=()=>{calls.launches++}
    tree.editProfile=()=>{calls.edits++}
    tree.openProfileManager=()=>{calls.manager++}
    return {tree,profile,sameName,groups,config,service,calls,setResponse:x=>{response=x},setEditor:x=>{editResult=x}}
}
const target=(f,id)=>f.tree.moveFolderChoices().find(x=>x.id===id)

test('folder paths distinguish nested same names and disable ambiguous or invalid targets',()=>{
    const choices=sessionFolderChoices([...folders,
        {id:'D2',name:'Servers',parentGroupId:'B'},
        {id:'orphan',name:'Orphan',parentGroupId:'missing'},
        {id:'cycle1',name:'X',parentGroupId:'cycle2'},{id:'cycle2',name:'Y',parentGroupId:'cycle1'},
        {id:'duplicate',name:'First'},{id:'duplicate',name:'Second'},
        {id:'bad',name:'Child',parentGroupId:'duplicate'},
        {id:'',name:'No identity'},
    ])
    assert.equal(choices.find(x=>x.id==='C').path,'Lab / Servers')
    assert.equal(choices.find(x=>x.id==='D').path,'Office / Servers')
    assert.equal(choices.find(x=>x.id==='C').ambiguous,false)
    assert.equal(choices.find(x=>x.id==='D').ambiguous,true)
    assert.equal(choices.find(x=>x.id==='D2').ambiguous,true)
    for(const id of ['orphan','cycle1','cycle2','duplicate','bad',''])assert.ok(!choices.some(x=>x.id===id))
})

test('duplicate endpoint allowlist does not even read source authentication/scripts/paths',()=>{
    const sensitive=['password','user','privateKeys','auth','scripts','proxyCommand','forwardedPorts','recording','jumpHost']
    const options={host:'192.0.2.25',port:2222}
    for(const key of sensitive)Object.defineProperty(options,key,{enumerable:true,get(){assert.fail('read '+key)}})
    const source=p('original','Build','ssh',{options,icon:'A',color:'#123456'})
    Object.defineProperty(source,'terminalColorScheme',{enumerable:true,get(){assert.fail('read arbitrary profile setting')}})
    const draft=duplicateEndpointDraft(source,'Build copy')
    assert.deepEqual(draft,{type:'ssh',name:'Build copy',group:'A',options:{host:'192.0.2.25',port:2222},icon:'A',color:'#123456',isBuiltin:false,isTemplate:false})
    const serial=duplicateEndpointDraft(p('serial-id','Board','serial',{options:{port:'com47',baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false,recording:{directory:'synthetic'},scripts:['secret']}}),'Board copy')
    assert.deepEqual(serial.options,{port:'COM47',baudrate:115200,databits:8,stopbits:1,parity:'none',rtscts:false})
    assert.deepEqual(duplicateEndpointDraft(p('bad','Unsafe','ssh',{options:{host:'user:secret@host',port:99999}}),'copy').options,{})
    assert.equal(duplicateEndpointDraft(p('local','Local','local'),'copy'),undefined)
})

test('real saved-profile service exact identity, duplicate IDs, old config and blacklist are safe',()=>{
    const f=fixture()
    assert.equal(f.service.resolveEditableProfile('id-1','ssh'),f.profile)
    assert.equal(f.service.resolveEditableProfile('id-1','serial'),undefined)
    assert.equal(f.service.resolveEditableProfile(undefined,'ssh'),undefined)
    f.config.store.profiles.push(p('id-1','Other'))
    assert.equal(f.service.resolveEditableProfile('id-1','ssh'),undefined)
    f.config.store.profiles.pop()
    f.profile.isTemplate=true
    assert.equal(f.service.resolveEditableProfile('id-1','ssh'),undefined)
    delete f.profile.isTemplate
    delete f.config.store.profileBlacklist
    f.service.setProfileHidden('id-1',true);f.service.setProfileHidden('id-1',true)
    assert.deepEqual(f.config.store.profileBlacklist,['id-1'])
    f.service.setProfileHidden('id-1',false)
    assert.deepEqual(f.config.store.profileBlacklist,[])
})

test('actual context menu expands direct management only for live custom Windows SSH/serial profiles',async()=>{
    const f=fixture()
    await f.tree.profileContextMenu(f.profile,{preventDefault(){}})
    const menu=f.calls.menus.at(-1)
    assert.deepEqual(menu.filter(x=>x.label).map(x=>x.label),['Run','Edit profile','Duplicate endpoint (review settings)...','Move to folder','Hide profile...','Manage profiles'])
    const move=menu.find(x=>x.label==='Move to folder')
    assert.ok(move.submenu.some(x=>x.label==='Folder: Lab / Servers'))
    assert.ok(move.submenu.some(x=>x.label==='Folder: Office / Servers'))
    assert.ok(!move.submenu.some(x=>x.label==='Folder: Lab'))
    assert.ok(!menu.some(x=>/Delete/.test(x.label??'')))
    for(const profile of [p(undefined,'Old'),p('missing','Stale'),p('id-1','Builtin','ssh',{isBuiltin:true}),p('id-1','Template','ssh',{isTemplate:true})]){
        await f.tree.profileContextMenu(profile,{preventDefault(){}})
        assert.equal(f.calls.menus.at(-1).length,2)
    }
    f.tree.canManageProfiles=false
    await f.tree.profileContextMenu(f.profile,{preventDefault(){}})
    assert.equal(f.calls.menus.at(-1).length,2)
    assert.equal(f.calls.launches,0)
})

test('actual Duplicate invokes the existing editor, cancel is inert, Save makes new ID and no connection',async()=>{
    const f=fixture()
    Object.defineProperty(f.profile.options,'password',{get(){assert.fail('source auth read')}})
    await f.tree.duplicateSavedEndpoint(f.profile)
    assert.equal(f.config.saves,0);assert.equal(f.config.store.profiles.length,2)
    f.setEditor(draft=>({...draft,id:'source-or-imported-id'}))
    await f.tree.duplicateSavedEndpoint(f.profile)
    const result=f.config.store.profiles.at(-1)
    assert.equal(result.id,'ssh:custom:Build-copy:new-uuid')
    assert.equal(result.name,'Build copy')
    assert.deepEqual(result.options,{host:'192.0.2.25',port:22})
    assert.equal(f.profile.id,'id-1');assert.equal(f.config.saves,1);assert.equal(f.calls.launches,0)
    f.setEditor(draft=>({...draft,group:'E'}))
    await f.tree.duplicateSavedEndpoint(f.profile)
    assert.equal(f.config.saves,1,'must not save into changed inherited group')
    f.setEditor(draft=>{f.config.store.profiles=f.config.store.profiles.filter(x=>x.id!==f.profile.id);return draft})
    await f.tree.duplicateSavedEndpoint(f.profile)
    assert.equal(f.config.saves,1,'source deleted while edit open')
})

test('actual Move confirms default-cancel, only changes group field, never launch or touch options',async()=>{
    const f=fixture()
    const originalOptions=f.profile.options
    const originalDefaults=f.service.getProfileDefaults(f.profile)
    Object.defineProperty(f.profile,'options',{get(){return originalOptions},set(){assert.fail('rewrote options')}})
    await f.tree.moveSavedProfile(f.profile,target(f,'D'))
    assert.equal(f.profile.group,'A');assert.equal(f.config.saves,0)
    assert.equal(f.calls.messages.at(-1).defaultId,1);assert.equal(f.calls.messages.at(-1).cancelId,1)
    assert.equal(f.calls.messages.at(-1).detail,'Office / Servers')
    f.setResponse(0)
    await f.tree.moveSavedProfile(f.profile,target(f,'D'))
    assert.equal(f.profile.group,'D');assert.equal(f.sameName.group,'B');assert.equal(f.profile.options,originalOptions)
    assert.equal(f.config.saves,1);assert.equal(f.calls.launches,0)
    assert.deepEqual(f.service.getProfileDefaults(f.profile),originalDefaults)
    await f.tree.moveSavedProfile(f.profile,{id:'',path:'Ungrouped',ambiguous:false})
    assert.equal(f.profile.group,'');assert.equal(f.config.saves,2)
})

test('Move refuses changed folder defaults or target/source changes during confirmation',async()=>{
    const f=fixture();f.setResponse(0)
    await f.tree.moveSavedProfile(f.profile,target(f,'E'))
    assert.equal(f.profile.group,'A');assert.equal(f.config.saves,0)
    assert.match(f.calls.messages.at(-1).detail,/Edit profile/)
    const stale=target(f,'D')
    f.setResponse(()=>{f.groups.find(g=>g.id==='D').name='Renamed';return {response:0}})
    await f.tree.moveSavedProfile(f.profile,stale)
    assert.equal(f.config.saves,0)
    f.setResponse(()=>{f.profile.group='B';return {response:0}})
    await f.tree.moveSavedProfile(f.profile,target(f,'C'))
    assert.equal(f.profile.group,'B');assert.equal(f.config.saves,0)
    f.setResponse(()=>{f.groups.find(g=>g.id==='C').defaults={ssh:{options:{scripts:['synthetic']}}};return {response:0}})
    await f.tree.moveSavedProfile(f.profile,target(f,'C'))
    assert.equal(f.profile.group,'B');assert.equal(f.config.saves,0)
})

test('Hide confirms default-cancel and existing Show restores blacklist, without deleting profiles or panes',async()=>{
    const f=fixture()
    await f.tree.hideSavedProfile(f.profile)
    assert.equal(f.config.saves,0);assert.equal(f.calls.messages.at(-1).defaultId,1);assert.equal(f.calls.messages.at(-1).cancelId,1)
    assert.match(f.calls.messages.at(-1).detail,/Manage profiles/)
    f.setResponse(0)
    await f.tree.hideSavedProfile(f.profile)
    assert.deepEqual(f.config.store.profileBlacklist,['id-1'])
    assert.equal(f.config.store.profiles.length,2)
    assert.equal(f.calls.launches,0)
    const Settings=extract('../../tabby-settings/src/components/profilesSettingsTab.component.ts','ProfilesSettingsTabComponent',['unblacklistProfile'])
    const settings=new Settings()
    settings.config=f.config;settings.profilesService=f.service
    settings.unblacklistProfile(f.profile)
    assert.deepEqual(f.config.store.profileBlacklist,[])
    assert.equal(f.config.saves,2)
})

test('actual Pug right-click entry retains the native contextmenu binding',()=>{
    const parsed=parseTemplate(pug.render(read('../src/components/profileTree.component.pug')),'profile-tree.html')
    assert.deepEqual(parsed.errors??[],[])
    const find=nodes=>nodes.some(n=>n.name==='a'&&n.outputs.some(x=>x.name==='contextmenu'&&x.handler.source==='profileContextMenu(profile, $event)')||find(n.children??[]))
    assert.ok(find(parsed.nodes))
})

test('saved endpoint remains connectable over real loopback only after explicit Run; management performs zero connections',async()=>{
    let connections=0
    const server=createServer(socket=>{connections++;socket.end('synthetic-loopback-ok')})
    await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
    try {
        const f=fixture()
        const port=server.address().port
        f.profile.options={host:'127.0.0.1',port,user:'synthetic-not-copied',password:'synthetic-not-copied'}
        const oldOptions=f.profile.options
        // Save duplicates only endpoint; then move and hide/show the new saved ID.
        f.setEditor(draft=>({...draft}));await f.tree.duplicateSavedEndpoint(f.profile)
        const saved=f.config.store.profiles.at(-1)
        assert.deepEqual(saved.options,{host:'127.0.0.1',port})
        f.setResponse(0);await f.tree.moveSavedProfile(saved,target(f,'D'))
        assert.equal(saved.group,'D');assert.equal(f.profile.options,oldOptions)
        await f.tree.hideSavedProfile(saved);assert.ok(f.config.store.profileBlacklist.includes(saved.id))
        const Settings=extract('../../tabby-settings/src/components/profilesSettingsTab.component.ts','ProfilesSettingsTabComponent',['unblacklistProfile'])
        const settings=new Settings();settings.config=f.config;settings.profilesService=f.service;settings.unblacklistProfile(saved)
        assert.deepEqual(f.config.store.profileBlacklist,[]);assert.equal(f.config.saves,4)
        // No network transport was opened by Save, Move, Hide or Show.
        assert.equal(connections,0);assert.equal(f.calls.launches,0)
        // Exercise the unchanged tree Run -> ProfilesService.launchProfile ->
        // openNewTabForProfile -> newTabParametersForProfile chain. The provider
        // and pane adapter deliberately use a synthetic local TCP listener, not SSH.
        const Launch=extract('../src/services/profiles.service.ts','ProfilesService',[
            'launchProfile','openNewTabForProfile','newTabParametersForProfile',
        ],{window:{localStorage:{}}})
        for(const name of ['launchProfile','openNewTabForProfile','newTabParametersForProfile']) f.service[name]=Launch.prototype[name]
        f.config.store.terminal={showRecentProfiles:0}
        f.service.getConfigProxyForProfile=p=>p
        f.service.providerForProfile=()=>({getNewTabParameters:async profile=>({inputs:{profile}})})
        let received=''
        f.service.app={openNewTab:async params=>{
            const endpoint=params.inputs.profile.options
            assert.equal(params.inputs.title,saved.name)
            assert.deepEqual(endpoint,{host:'127.0.0.1',port})
            await new Promise((resolve,reject)=>{
                const socket=connect({host:endpoint.host,port:endpoint.port})
                socket.setTimeout(3000,()=>socket.destroy(Error('loopback timeout')))
                socket.on('data',chunk=>{received+=chunk.toString()})
                socket.once('error',reject);socket.once('end',resolve)
            })
            return {profile:params.inputs.profile}
        }}
        const Tree=extract('../src/components/profileTree.component.ts','ProfileTreeComponent',['launchProfile'])
        f.tree.launchProfile=Tree.prototype.launchProfile
        await f.tree.profileContextMenu(saved,{preventDefault(){}})
        await f.calls.menus.at(-1).find(x=>x.label==='Run').click()
        assert.equal(connections,1);assert.equal(received,'synthetic-loopback-ok')
        assert.equal(f.config.saves,4);assert.equal(f.profile.options,oldOptions)
    } finally {
        await new Promise(resolve=>server.close(resolve))
    }
})
