import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import FuzzySearch from 'fuzzy-search'
import { profileTreeEndpoint } from '../src/components/profileTreeSearch.ts'

const source = path => readFileSync(new URL(path, import.meta.url), 'utf8')
function workspaceActions (window) {
    const code = ts.transpileModule(source('../src/components/workspaceProfileActions.ts'), {
        compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true},
    }).outputText
    const module={exports:{}}
    new Function('exports','require','window',code)(module.exports,name=>{
        assert.equal(name,'clone-deep');return structuredClone
    },window)
    return module.exports
}

function actualMembers (names, dependencies={}) {
    const path='../src/components/profileTree.component.ts'
    const ast=ts.createSourceFile(path,source(path),ts.ScriptTarget.Latest,true)
    const members=[]
    function visit(node) {
        if ((ts.isGetAccessorDeclaration(node)||ts.isMethodDeclaration(node)) && names.includes(node.name.getText(ast))) members.push(node.getText(ast))
        ts.forEachChild(node,visit)
    }
    visit(ast)
    assert.equal(members.length,names.length)
    const code=ts.transpileModule('class Actual { '+members.join('\n')+' }; return Actual',{
        compilerOptions:{target:ts.ScriptTarget.ES2020},
    }).outputText
    return new Function(...Object.keys(dependencies),code)(...Object.values(dependencies))
}

test('only safe SSH host/port or COM fields are indexed; credential getters never read',()=>{
    const options={host:'192.0.2.35',port:2222,get password(){assert.fail('password read')},get privateKeys(){assert.fail('privateKeys read')},get auth(){assert.fail('auth read')}}
    assert.equal(profileTreeEndpoint('ssh',options),'192.0.2.35:2222')
    assert.equal(profileTreeEndpoint('ssh',{host:'2001:db8::1',port:22}),'[2001:db8::1]:22')
    assert.equal(profileTreeEndpoint('ssh',{host:'[fe80::1%eth0]',port:22}),'[fe80::1%eth0]:22')
    for(const value of ['user:secret@host','user:secret','ssh://host','C:\\id_rsa','/home/test/.ssh/key','host\nother','host name']){
        assert.equal(profileTreeEndpoint('ssh',{host:value,port:22}),'')
    }
    assert.equal(profileTreeEndpoint('ssh',{host:'host.invalid',port:70000}),'host.invalid')
    assert.equal(profileTreeEndpoint('serial',{port:'com47'}),'COM47')
    assert.equal(profileTreeEndpoint('serial',{port:String.raw`\\.\com6`}),'COM6')
    for(const value of ['/dev/serial/by-id/private','C:\\key','COM1\n','COM0','COM1:115200']){
        assert.equal(profileTreeEndpoint('serial',{port:value}),'')
    }
    assert.equal(profileTreeEndpoint('local',options),'')
})

test('actual direct Create uses existing modal with blank draft, no enumeration or connection, and saves only confirmation',async()=>{
    const providers=[{id:'ssh',getSuggestedName:()=> 'Suggested SSH'},{id:'serial',getSuggestedName:()=> 'COM47'}]
    const groups=new Map([['G',{id:'G'}]])
    let selected, modalType, modalResult, saved=0
    const inserted=[], warnings=[]
    class EditProfileModalComponent {}
    const Actual=actualMembers(['canCreateProfile','createProfile','showProfileEditor','createProfileGroup'],{
        ...workspaceActions({nodeRequire:()=>({EditProfileModalComponent})}),
    })
    const tree=new Actual()
    tree.canManageProfiles=true
    tree.config={enabledServices:x=>x,save:async()=>{saved++}}
    tree.profilesService={
        getProviders:()=>providers,
        resolveProfileGroup:id=>groups.get(id),
        newProfile:async profile=>{inserted.push(structuredClone(profile))},
        getConfigProxyForProfile:profile=>profile,
        getProfiles:()=>assert.fail('must not import or enumerate existing profiles for create'),
        launchProfile:()=>assert.fail('create must not connect'),
    }
    tree.translate={instant:x=>x}
    tree.platform={showMessageBox:async options=>{warnings.push(options.message)}}
    tree.ngbModal={open(type){
        modalType=type
        selected={}
        return {componentInstance:selected,result:Promise.resolve().then(()=>modalResult(selected.partialProfile))}
    }}
    modalResult=draft=>{assert.deepEqual(draft,{type:'ssh',name:'',group:'G',options:{},icon:'fas fa-desktop'});return null}
    await tree.createProfile('ssh','G')
    assert.equal(modalType,EditProfileModalComponent)
    assert.equal(selected.profileProvider,providers[0])
    assert.equal(inserted.length,0);assert.equal(saved,0)

    modalResult=draft=>({...draft,type:'other',id:'stale-import-id',isBuiltin:true,isTemplate:true,options:{host:'host.invalid',port:22}})
    await tree.createProfile('ssh','G')
    assert.deepEqual(inserted[0],{type:'ssh',name:'Suggested SSH',group:'G',options:{host:'host.invalid',port:22},icon:'fas fa-desktop',isBuiltin:false,isTemplate:false})
    assert.equal(saved,1)
    modalResult=draft=>({...draft,name:'Console',options:{port:'COM47',baudrate:115200}})
    await tree.createProfile('serial')
    assert.equal(inserted[1].type,'serial');assert.equal(inserted[1].name,'Console')
    assert.deepEqual(inserted[1].options,{port:'COM47',baudrate:115200})
    assert.equal(saved,2)
    await tree.createProfile('ssh','missing')
    await tree.createProfile('local')
    tree.config.enabledServices=()=>[]
    await tree.createProfile('serial')
    assert.equal(saved,2)
    tree.config.enabledServices=x=>x
    modalResult=draft=>{groups.delete('G');return draft}
    await tree.createProfile('ssh','G')
    assert.equal(saved,2)
    assert.equal(warnings.length,1)
    // New folders also reuse the existing editor and validate their parent.
    const folderDrafts=[]
    tree.editProfileGroup=async group=>{folderDrafts.push(group)}
    groups.set('G',{id:'G'})
    await tree.createProfileGroup('G')
    await tree.createProfileGroup('deleted')
    await tree.createProfileGroup()
    assert.deepEqual(folderDrafts,[{id:'new',name:'',icon:'far fa-folder',parentGroupId:'G'},{id:'new',name:'',icon:'far fa-folder',parentGroupId:undefined}])
})

test('actual group context actions only target valid user-owned groups',async()=>{
    const Actual=actualMembers(['groupContextMenu'])
    const tree=new Actual(),calls=[]
    tree.profilesService={resolveProfileGroup:id=>id==='G'?{id}:null}
    tree.canManageProfiles=true
    tree.canCreateProfile=()=>true
    tree.translate={instant:x=>x}
    tree.getGroupProfiles=()=>[]
    tree.createProfile=async(type,id)=>{calls.push([type,id])}
    tree.createProfileGroup=async id=>{calls.push(['folder',id])}
    let menu
    tree.platform={popupContextMenu:items=>{menu=items}}
    await tree.groupContextMenu({id:'built-in',editable:false},{preventDefault(){}})
    assert.ok(!menu.some(x=>x.label?.startsWith('New ')))
    await tree.groupContextMenu({id:'stale',editable:true},{preventDefault(){}})
    assert.ok(!menu.some(x=>x.label?.startsWith('New ')))
    await tree.groupContextMenu({id:'G',editable:true},{preventDefault(){}})
    for(const name of ['New SSH session','New serial session','New session folder']) await menu.find(x=>x.label===name).click()
    assert.deepEqual(calls,[['ssh','G'],['serial','G'],['folder','G']])
})

const deferred=()=>{let resolve;const promise=new Promise(yes=>{resolve=yes});return {promise,resolve}}
test('actual search finds endpoint and group, stale results cannot launch, explicit focused Enter only',async()=>{
    const input={value:''}
    const document={activeElement:input}
    const Actual=actualMembers(['resetSearchResults','onFilterChange','openUniqueSearchResult','clearSessionSearch'],{
        FuzzySearch,profileTreeEndpoint,document,console,
    })
    const tree=new Actual()
    tree.filterGeneration=0
    tree.filter=''
    tree.filteredProfiles=[]
    tree.profileGroups=[]
    tree.config={store:{terminal:{showBuiltinProfiles:true},profileBlacklist:['hidden']}}
    tree.translate={instant:x=>x}
    const profiles=[
        {id:'a',type:'ssh',name:'Build box',group:'G',options:{host:'192.0.2.35',port:2222,password:'DO-NOT-INDEX',privateKeys:['secret-path']}},
        {id:'b',type:'serial',name:'Board',group:'H',options:{port:'COM47'}},
        {id:'c',type:'local',name:'Shell',group:'H',options:{host:'192.0.2.35'}},
        {id:'hidden',type:'ssh',name:'Hidden',options:{host:'192.0.2.35'}},
        {id:'template',type:'ssh',name:'Template',isTemplate:true,options:{host:'192.0.2.35'}},
    ]
    tree.profilesService={
        getProfiles:async()=>profiles,
        getConfigProxyForProfile:p=>p,
        resolveProfileGroupPath:id=>id==='G'?['Lab','Server room']:id==='H'?['Hardware']:[],
        buildGroupTree:groups=>groups,
    }
    let calls=[]
    const event=overrides=>({currentTarget:input,preventDefault(){},stopPropagation(){},...overrides})
    const query=async text=>{tree.filter=input.value=text;await tree.onFilterChange()}
    tree.launchProfile=async profile=>{calls.push(profile.id)}
    await query('192.0.2.35')
    assert.deepEqual(tree.filteredProfiles.map(p=>p.id),['a'])
    await tree.openUniqueSearchResult(event({isComposing:true}))
    await tree.openUniqueSearchResult(event({repeat:true}))
    document.activeElement={}
    await tree.openUniqueSearchResult(event())
    document.activeElement=input
    input.value='other'
    await tree.openUniqueSearchResult(event())
    assert.deepEqual(calls,[])
    input.value=tree.filter
    await tree.openUniqueSearchResult(event())
    assert.deepEqual(calls,['a'])
    await query('COM47')
    assert.deepEqual(tree.filteredProfiles.map(p=>p.id),['b'])
    await query('Server room')
    assert.deepEqual(tree.filteredProfiles.map(p=>p.id),['a'])
    await query('Hardware')
    assert.deepEqual(tree.filteredProfiles.map(p=>p.id),['b','c'])
    await tree.openUniqueSearchResult(event())
    await query('DO-NOT-INDEX');assert.equal(tree.filteredProfiles.length,0)
    await query('secret-path');assert.equal(tree.filteredProfiles.length,0)
    await query('');await tree.openUniqueSearchResult(event())
    assert.deepEqual(calls,['a'])

    const first=deferred(),second=deferred()
    let n=0
    tree.profilesService.getProfiles=()=>++n===1?first.promise:second.promise
    tree.filter=input.value='Build';const old=tree.onFilterChange()
    tree.filter=input.value='COM47';const latest=tree.onFilterChange()
    assert.equal(tree.rootGroups[0].profiles.length,0)
    await tree.openUniqueSearchResult(event());assert.deepEqual(calls,['a'])
    second.resolve(profiles);await latest
    first.resolve(profiles);await old
    assert.deepEqual(tree.filteredProfiles.map(p=>p.id),['b'])
    const launch=deferred()
    tree.launchProfile=async profile=>{calls.push(profile.id);await launch.promise}
    const opening=tree.openUniqueSearchResult(event())
    await tree.openUniqueSearchResult(event())
    assert.deepEqual(calls,['a','b'])
    launch.resolve();await opening
    // A configuration reload (profile deleted or edited elsewhere) invalidates
    // the completed result synchronously, before any provider I/O.
    tree.resetSearchResults()
    await tree.openUniqueSearchResult(event())
    assert.deepEqual(calls,['a','b'])
    tree.clearSessionSearch(event())
    assert.equal(tree.filter,'');assert.equal(tree.filteredProfiles.length,0)
})

test('real tree Pug compiles New menu and scoped search keyboard controls',()=>{
    const html=pug.render(source('../src/components/profileTree.component.pug'))
    assert.deepEqual(parseTemplate(html,'profileTree').errors??[],[])
    assert.match(html,/createProfile\(&quot;ssh&quot;\)/)
    assert.match(html,/createProfile\(&quot;serial&quot;\)/)
    assert.match(html,/createProfileGroup\(\)/)
    assert.match(html,/openProfileManager\(\)/)
    assert.match(html,/\(keydown.enter\)="openUniqueSearchResult\(\$event\)"/)
    assert.match(html,/\(keydown.escape\)="clearSessionSearch\(\$event\)"/)
})

test('actual tree refresh invalidates a prior search before asynchronous config enumeration', async()=>{
    const pending=deferred()
    const Actual=actualMembers(['loadTreeItems','resetSearchResults'],{console:{error(){}}})
    const tree=new Actual()
    tree.treeGeneration=0;tree.filterGeneration=0;tree.filter='old'
    tree.filteredQuery='old';tree.filteredProfiles=[{id:'old'}]
    tree.rootGroups=[{profiles:tree.filteredProfiles}]
    tree.translate={instant:x=>x}
    tree.profilesService={getProfileGroups:()=>pending.promise}
    const refreshing=tree.loadTreeItems()
    assert.equal(tree.filterGeneration,1)
    assert.equal(tree.filteredQuery,'')
    assert.deepEqual(tree.filteredProfiles,[])
    assert.deepEqual(tree.rootGroups[0].profiles,[])
    tree.profileTreeDestroyed=true
    pending.resolve([])
    await refreshing
})
