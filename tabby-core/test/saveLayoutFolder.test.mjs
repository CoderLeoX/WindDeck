import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import deepClone from 'clone-deep'
import slugify from 'slugify'
import deepEqual from 'deep-equal'
import {v4 as uuidv4} from 'uuid'
const read=p=>readFileSync(new URL('../src/'+p,import.meta.url),'utf8')
function actual(file,klass,names,env={}){
 const ast=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true)
 const node=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text===klass)
 const methods=node.members.filter(m=>names.includes(m.name?.getText(ast))).map(m=>m.getText(ast))
 assert.equal(methods.length,names.length)
 const code=ts.transpileModule('class Actual{'+methods.join('\n')+'};return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
 return new Function(...Object.keys(env),code)(...Object.values(env))
}
const detachedCode=ts.transpileModule(read('layoutRecoverySnapshot.ts').replace(/^export /gm,'')+'\nreturn detachLayoutRecoveryToken',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const detachLayoutRecoveryToken=new Function(detachedCode)()
const configAst=ts.createSourceFile('config',read('services/config.service.ts'),ts.ScriptTarget.Latest,true)
const proxyClass=configAst.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text==='ConfigProxy')
const proxyHelpers=configAst.statements.filter(n=>ts.isFunctionDeclaration(n)&&['isStructuralMember','isNonStructuralObjectMember'].includes(n.name?.text))
const configCode=ts.transpileModule(proxyHelpers.map(n=>n.getText(configAst)).join('\n')+'\n'+proxyClass.getText(configAst).replace(/^export /,'')+'\nreturn ConfigProxy',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
const ConfigProxy=new Function('deepClone','deepEqual',configCode)(deepClone,deepEqual)
class SplitContainer{
 constructor(children,ratios,orientation='h'){this.children=children;this.ratios=ratios;this.orientation=orientation}
 getAllTabs(){return this.children.flatMap(c=>c instanceof SplitContainer?c.getAllTabs():[c])}
}
const SaveLayoutModalComponent=class{}
const Core=actual('commands.ts','CoreCommandProvider',['layoutSaveGuard','saveSplitLayout'],{SplitContainer,SaveLayoutModalComponent})
const Layout=actual('profiles.ts','SplitLayoutProfilesService',['createProfile','getNewTabParameters'],{detachLayoutRecoveryToken,slugify,uuidv4})
const Profiles=actual('services/profiles.service.ts','ProfilesService',['getSyncProfileGroups','resolveProfileGroup'],{deepClone})
const Recovery=actual('components/splitTab.component.ts','SplitContainer',['serialize','snapshotLayout'],{SplitContainer})
const Split=actual('components/splitTab.component.ts','SplitTabComponent',['getLayoutRecoveryToken'],{detachLayoutRecoveryToken})
const Leaf=actual('../../tabby-terminal/src/api/connectableTerminalTab.component.ts','ConnectableTerminalTabComponent',['getRecoveryToken'])
const f=()=>{
 const root={id:'live-root',parent:null};const leaves=['A','B','C'].map(id=>({id,parent:root,profile:{id:'saved-'+id,type:'ssh',options:{host:id}}}))
 const nested=new SplitContainer(leaves.slice(1),[.4,.6],'v');root.root=new SplitContainer([leaves[0],nested],[.3,.7]);root.getAllTabs=()=>root.root.getAllTabs()
 const tokenFor=async leaf=>({type:'app:ssh-tab',profile:leaf.profile,savedState:false})
 // Real complete-tree snapshot and serializer use recursive instance methods.
 SplitContainer.prototype.serialize=Recovery.prototype.serialize
 SplitContainer.prototype.snapshotLayout=Recovery.prototype.snapshotLayout
 root.tabRecovery={getFullRecoveryToken:tokenFor}
 root.getLayoutRecoveryToken=Split.prototype.getLayoutRecoveryToken.bind(root)
 const groups=[{id:'parent',name:'Work'},{id:'dest',name:'Lab',parentGroupId:'parent'},{id:'other',name:'QA'}]
 const config={store:{groups,profiles:[]},errors:[],saves:0,async save(){this.saves++}}
 let recovered
 const profileService=Object.assign(new Profiles(),{config})
 const layouts=Object.assign(new Layout(),{id:'split-layout',config,notifications:{error:t=>config.errors.push(t)},translate:{instant:x=>x},splitTabRecoveryProvider:{recover:t=>{recovered=t;return Promise.resolve(t)}}})
 let modal,resolve
 const app={tabs:[root],activeTab:{id:'unrelated'},selectTab(){assert.fail('save selected tab')}}
 const core=Object.assign(new Core(),{app,profilesService:profileService,splitLayoutProfilesService:layouts,ngbModal:{open(component,options){assert.equal(component,SaveLayoutModalComponent);assert.equal(options.keyboard,false);assert.equal(typeof options.beforeDismiss,'function');return modal={componentInstance:{canDismiss:()=>true},result:new Promise(r=>resolve=r)}}}})
 return {core,root,nested,leaves,app,config,groups,layouts,open:()=>core.saveSplitLayout(root,core.layoutSaveGuard(root)),answer:r=>resolve(r),get modal(){return modal},get recovered(){return recovered}}
}
test('save exact named split layout to selected existing nested folder; snapshot independent of later edits and relaunch',async()=>{
 const x=f(),promise=x.open();assert.deepEqual(x.modal.componentInstance.folders,[{id:'parent',name:'Work'},{id:'dest',name:'Work / Lab'},{id:'other',name:'QA'}])
 x.answer({name:'  Lab layout  ',group:'dest'});await promise
 assert.equal(x.config.saves,1);const saved=x.config.store.profiles[0]
 assert.equal(saved.name,'Lab layout');assert.equal(saved.group,'dest');assert.equal(saved.type,'split-layout');assert.match(saved.id,/^split-layout:custom:/)
 const snapshot=deepClone(saved)
 x.root.root.ratios[0]=.5;x.leaves[0].profile.options.host='Changed'
 assert.deepEqual(saved,snapshot)
 await x.layouts.getNewTabParameters(saved);x.recovered.ratios[0]=.1;x.recovered.children[0].profile.options.host='restored edit'
 assert.deepEqual(saved,snapshot);assert.equal(x.app.activeTab.id,'unrelated')
 assert.equal(saved.options.recoveryToken.children[0].savedState,false)
})
test('legacy ungrouped save remains ungrouped; blank/cancel/unknown/oversized selection cannot write',async()=>{
 const x=f();let p=x.open();x.answer({name:'Existing workflow',group:''});await p
 assert.equal('group' in x.config.store.profiles[0],false)
 for(const answer of [null,{name:' ',group:''},{name:'x'.repeat(129),group:''},{name:'Unknown',group:'not-existing'},{name:'Invalid'}]){
  p=x.open();x.answer(answer);await p
 }
 assert.equal(x.config.saves,1)
})
test('stale root or changed structure/ratios during modal cancels exact save',async()=>{
 for(const mutate of [x=>{x.app.tabs=[]},x=>{x.app.tabs=[{...x.root}]},x=>{x.root.root.ratios[0]=.2},x=>{x.nested.orientation='h'},x=>{x.nested.children.reverse()},x=>{x.leaves[0].parent={}},x=>{x.leaves[0].profile={...x.leaves[0].profile}}]){
  const x=f(),p=x.open();mutate(x);x.answer({name:'Stale',group:'dest'});await p;assert.equal(x.config.saves,0)
 }
 const x=f(),guard=x.core.layoutSaveGuard(x.root);x.app.tabs=[];await x.core.saveSplitLayout(x.root,guard);assert.equal(x.modal,undefined)
})
test('stale destination same-ID replacement, parent rename/reparent or removal never writes a profile',async()=>{
 for(const mutate of [x=>{x.groups[1]={...x.groups[1]}},x=>{x.groups[0].name='Moved'},x=>{x.groups[1].parentGroupId='other'},x=>{x.groups.splice(1,1)},x=>{x.groups[0]={...x.groups[0]}},x=>{x.groups.push({...x.groups[1]})}]){
  const x=f(),p=x.open();mutate(x);x.answer({name:'Stale destination',group:'dest'});await p;assert.equal(x.config.saves,0)
 }
})
test('duplicate, cyclic or absent group parent omitted; no silently repaired destination',async()=>{
 const x=f();x.groups.push({id:'dest',name:'Duplicate'},{id:'cycle',name:'Cycle',parentGroupId:'cycle'},{id:'orphan',name:'Orphan',parentGroupId:'missing'})
 const p=x.open();assert.deepEqual(x.modal.componentInstance.folders.map(g=>g.id),['parent','other'])
 x.answer({name:'Duplicate',group:'dest'});await p;assert.equal(x.config.saves,0)
})
test('guard is checked again after asynchronous token capture, before any config mutation',async()=>{
 for(const mutate of [x=>{x.app.tabs=[]},x=>{x.groups[1]={...x.groups[1]}},x=>{x.root.root.ratios[0]=.2}]){
  const x=f(),orig=x.root.getLayoutRecoveryToken;let release,started
  const gate=new Promise(r=>release=r);const entered=new Promise(r=>started=r)
  x.root.getLayoutRecoveryToken=async o=>{started();await gate;return orig(o)}
  const p=x.open();x.answer({name:'Async',group:'dest'});await entered;mutate(x);release();await p;assert.equal(x.config.saves,0)
 }
})

test('unrecoverable leaf is explicitly rejected; never persist a partial layout',async()=>{
 const x=f(),orig=x.root.getLayoutRecoveryToken;x.root.getLayoutRecoveryToken=async o=>{const token=await orig(o);token.children[1].children[1]=null;return token}
 const p=x.open();x.answer({name:'Incomplete',group:'dest'});await p
 assert.equal(x.config.saves,0);assert.deepEqual(x.config.store.profiles,[]);assert.deepEqual(x.config.errors,['This layout contains panes that cannot be restored. No profile was saved.'])
})


test('actual ConfigProxy and nested live/relaunched terminal profiles never alias saved layout',async()=>{
 const x=f(),live=new ConfigProxy({id:'serial-live',type:'serial',options:{port:'COM_TEST_A',input:{mode:'text'}}},{id:'',type:'serial',options:{port:'COM_TEST_DEFAULT',baudrate:115200,input:{mode:'text',echo:false}}})
 x.leaves[0].profile=live
 x.root.tabRecovery={getFullRecoveryToken:async leaf=>Leaf.prototype.getRecoveryToken.call(leaf,{includeState:false})}
 const p=x.open();x.answer({name:'Proxy saved',group:'dest'});await p;assert.equal(x.config.saves,1)
 const token=x.config.store.profiles[0].options.recoveryToken,stored=token.children[0].profile
 assert.notEqual(stored,live);assert.equal(Object.getPrototypeOf(stored),Object.prototype);assert.deepEqual(stored,JSON.parse(JSON.stringify(live)))
 live.options.port='COM_TEST_B';live.options.input.mode='binary'
 assert.equal(stored.options.port,'COM_TEST_A');assert.equal(stored.options.input.mode,'text')
 await x.layouts.getNewTabParameters(x.config.store.profiles[0])
 assert.notEqual(x.recovered.children[0].profile,stored)
 const recoveredProxy=new ConfigProxy(x.recovered.children[0].profile,{id:'',type:'serial',options:{port:'COM_TEST_DEFAULT',baudrate:115200,input:{mode:'text',echo:false}}})
 recoveredProxy.options.port='COM_TEST_C';recoveredProxy.options.input.mode='hex'
 assert.equal(stored.options.port,'COM_TEST_A');assert.equal(stored.options.input.mode,'text')
 assert.equal(JSON.parse(JSON.stringify(token)).children[0].profile.options.port,'COM_TEST_A')
})

test('transient topology reorder during async token capture cannot duplicate or omit leaves',async()=>{
 const x=f(),[a,b,c]=x.leaves
 x.root.root.children=[a,b,c];x.root.root.ratios=[1/3,1/3,1/3]
 let release,started;const gate=new Promise(r=>release=r);const entered=new Promise(r=>started=r)
 const seen=[]
 x.root.tabRecovery={getFullRecoveryToken:async leaf=>{
   seen.push(leaf.id)
   if(seen.length===1){started();await gate}
   else if(seen.length===2){x.root.root.children.splice(0,3,a,b,c);x.root.root.ratios=[1/3,1/3,1/3]}
   return {type:'app:ssh-tab',profile:leaf.profile,savedState:false}
 }}
 const p=x.open();x.answer({name:'Transient order',group:'dest'});await entered
 x.root.root.children.splice(0,3,b,a,c);x.root.root.ratios=[.2,.3,.5];release();await p
 assert.deepEqual(seen,['A','B','C']);assert.equal(x.config.saves,1)
 assert.deepEqual(x.root.root.children,[a,b,c])
 assert.deepEqual(x.config.store.profiles[0].options.recoveryToken.children.map(t=>t.profile.id),['saved-A','saved-B','saved-C'])
 assert.deepEqual(x.config.store.profiles[0].options.recoveryToken.ratios,[1/3,1/3,1/3])
})

test('unsafe cyclic/nonfinite token and legacy inline SSH password reject without persisting or disclosing',async()=>{
 for(const value of [Infinity,()=>{},Symbol('unsupported'),BigInt(1)]){
  const x=f();x.leaves[0].profile.options.extra=value
  const p=x.open();x.answer({name:'Invalid',group:'dest'});await p
  assert.equal(x.config.saves,0);assert.deepEqual(x.config.errors,['This layout could not be safely serialized. No profile was saved.'])
 }
 const cyclic=f();cyclic.leaves[0].profile.options.self=cyclic.leaves[0].profile.options
 let p=cyclic.open();cyclic.answer({name:'Cyclic',group:'dest'});await p;assert.equal(cyclic.config.saves,0)
 const x=f();x.leaves[0].profile.options.password='synthetic-legacy-password'
 p=x.open();x.answer({name:'Sensitive',group:'dest'});await p
 assert.equal(x.config.saves,0);assert.deepEqual(x.config.errors,['This layout contains an inline SSH password. Use the credential store before saving a new layout.']);assert.deepEqual(x.config.store.profiles,[])
})
