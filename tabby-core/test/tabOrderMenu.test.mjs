import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const read=p=>readFileSync(new URL('../src/'+p,import.meta.url),'utf8')
const ast=p=>ts.createSourceFile(p,read(p),ts.ScriptTarget.Latest,true)
function actual(p,klass,names,env={}){
 const a=ast(p),cls=a.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.text===klass)
 const members=cls.members.filter(m=>names.includes(m.name?.getText(a))).map(m=>m.getText(a))
 assert.equal(members.length,names.length)
 const js=ts.transpileModule('class Actual{'+members.join('\n')+'};return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText
 return new Function(...Object.keys(env),js)(...Object.values(env))
}
const locations={TabHeaderMenu:'header',TabBodyMenu:'body',StartPage:'start',LeftToolbar:'left'}
class SplitContainer {}
class SplitTabComponent{
 constructor(id,pinned=false){this.id=id;this.displayTitle='Same';this.pinned=pinned;this.leaves=[{id:id+'1',parent:this},{id:id+'2',parent:this}];this.focused=this.leaves[1];this.root=Object.assign(new SplitContainer(),{children:this.leaves,ratios:[.5,.5],orientation:'h'})}
 getAllTabs(){return this.leaves}
 getFocusedTab(){return this.focused}
}
const root=(id,pinned=false)=>({id,pinned,displayTitle:'Same'})
const makeApp=()=>Object.assign(new (actual('services/app.service.ts','AppService',['getPinnedTabCount','getTabReorderBounds','clampTabIndexToBounds','moveTabToIndex']))(),{
 tabs:[root('P1',true),root('P2',true),new SplitTabComponent('A'),new SplitTabComponent('B'),root('C')],
 changes:0,selectTab(){assert.fail('ordering selected a tab')},duplicateTab(){assert.fail('duplicated tab')},closeTab(){assert.fail('closed tab')},
})
const Core=actual('commands.ts','CoreCommandProvider',['provide','tabOrderCommands','layoutSaveGuard'],{CommandLocation:locations,Platform:{Windows:'windows',Web:'web'},TAB_COLORS:[],SplitTabComponent,SplitContainer,require:()=>''})
const Service=actual('services/commands.service.ts','CommandService',['getCommands','buildContextMenu'],{CommandLocation:locations,Command:{fromToolbarButton(){assert.fail('unexpected toolbar')}},ToolbarButton:class{}})
const Header=actual('components/tabHeader.component.ts','TabHeaderComponent',['buildContextMenu'],{SplitTabComponent,CommandLocation:locations})
const Recovery=actual('services/tabRecovery.service.ts','TabRecoveryService',['saveTabs','recoverTabs'])
const fixture=()=>{
 const app=makeApp();app.tabsChanged={next:()=>app.changes++};app.activeTab=app.tabs[2]
 const core=Object.assign(new Core(),{app,hostApp:{platform:'windows'},translate:{instant:x=>x},profilesService:{getRecentProfiles:()=>[]}})
 const service=Object.assign(new Service(),{config:{enabledServices:x=>x??[],store:{commandBlacklist:[]}},app,toolbarButtonProviders:[],contextMenuProviders:null,commandProviders:[core],lastCommand:Promise.resolve()})
 const open=async tab=>{const header=Object.assign(new Header(),{tab,commands:service})
  return (await header.buildContextMenu()).find(x=>x.label==='Move tab within pin section')
 }
 const ids=()=>app.tabs.map(t=>t.id)
 const choose=(menu,label)=>menu.submenu.find(x=>x.label===label).click()
 const enabled=(menu,label)=>menu?.submenu.find(x=>x.label===label).enabled
 return {app,core,service,open,ids,choose,enabled}
}
test('exact inactive split root reorder changes position once, not active or focused leaf, no reconnect or duplicate',async()=>{
 const f=fixture(),a=f.app.activeTab,b=f.app.tabs[3],leaf=a.focused,bLeaf=b.focused
 const menu=await f.open(b)
 assert.deepEqual(menu.submenu.map(x=>x.label),['Move earlier','Move later','Move to first in section','Move to last in section'])
 assert.ok(menu.submenu.every(x=>x.enabled))
 await f.choose(menu,'Move earlier')
 assert.deepEqual(f.ids(),['P1','P2','B','A','C']);assert.equal(f.app.changes,1)
 assert.equal(f.app.activeTab,a);assert.equal(a.focused,leaf);assert.equal(b.focused,bLeaf)
 await f.choose(menu,'Move earlier');assert.equal(f.app.changes,1,'stale menu cannot reorder a second time')
 const current=await f.open(b);assert.equal(f.enabled(current,'Move earlier'),false);assert.equal(f.enabled(current,'Move to first in section'),false)
 await f.choose(current,'Move to last in section')
 assert.deepEqual(f.ids(),['P1','P2','A','C','B']);assert.equal(f.app.changes,2)
 const edge=await f.open(b);assert.equal(f.enabled(edge,'Move later'),false);assert.equal(f.enabled(edge,'Move to last in section'),false)
 await f.choose(edge,'Move later');assert.equal(f.app.changes,2)
})
test('pinned tabs only reorder inside pinned prefix, leaf or detached row cannot expose root ordering',async()=>{
 const f=fixture(),p=f.app.tabs[1],active=f.app.activeTab
 const m=await f.open(p);assert.equal(f.enabled(m,'Move later'),false);await f.choose(m,'Move to first in section')
 assert.deepEqual(f.ids(),['P2','P1','A','B','C']);assert.equal(f.app.changes,1);assert.equal(f.app.activeTab,active)
 assert.equal(await f.open(active.focused),undefined);assert.equal(await f.open(root('detached')),undefined)
 assert.equal((await f.core.provide({tab:active.focused})).some(x=>x.id.startsWith('core:tab-order')),false)
 // No misleading all-disabled menu when only a single root occupies a pin section.
 f.app.tabs=[p,active];assert.equal(await f.open(p),undefined)
})
test('stale clicked root, order, pin membership or title invalidates menu even with indistinguishable names',async()=>{
 for(const mutate of [
  f=>{f.app.tabs=[...f.app.tabs.slice(0,3),root('replacement'),f.app.tabs[4]]},
  f=>{[f.app.tabs[3],f.app.tabs[4]]=[f.app.tabs[4],f.app.tabs[3]]},
  f=>{f.app.tabs[3].displayTitle='Changed'},
  f=>{f.app.tabs[1].pinned=false},
  f=>{f.app.tabs[3].parent=f.app.tabs[2]},
  f=>{f.app.tabs.push(root('New'))},
 ]){
  const f=fixture(),menu=await f.open(f.app.tabs[3]);mutate(f)
  const baseline=f.app.tabs.slice();await f.choose(menu,'Move earlier')
  assert.deepEqual(f.app.tabs,baseline);assert.equal(f.app.changes,0)
 }
})
test('queued command rechecks actual identity at execution and does not move when order changes while pending',async()=>{
 const f=fixture(),m=await f.open(f.app.tabs[3])
 let release;f.service.lastCommand=new Promise(r=>release=r)
 const action=f.choose(m,'Move earlier')
 ;[f.app.tabs[3],f.app.tabs[4]]=[f.app.tabs[4],f.app.tabs[3]]
 const before=f.app.tabs.slice();release();await action
 assert.deepEqual(f.app.tabs,before);assert.equal(f.app.changes,0)
})
test('ordering triggers existing recovery serialization once and preserves stored pinned/root order on restart',async()=>{
 const f=fixture(),rootB=f.app.tabs[3],a=f.app.activeTab
 await f.choose(await f.open(rootB),'Move to first in section')
 const localStorage={};globalThis.window={localStorage}
 let saved=0
 const rec=Object.assign(new Recovery(),{enabled:true,config:{store:{recoverTabs:true}},getFullRecoveryToken:async tab=>{saved++;return {id:tab.id,pinned:tab.pinned}},recoverTab:async token=>token})
 await rec.saveTabs(f.app.tabs)
 assert.deepEqual(JSON.parse(localStorage.tabsRecovery).map(x=>[x.id,x.pinned]),[['P1',true],['P2',true],['B',false],['A',false],['C',false]])
 assert.deepEqual((await rec.recoverTabs()).map(x=>x.id),f.ids());assert.equal(saved,5);assert.equal(f.app.changes,1);assert.equal(f.app.activeTab,a)
 const appAST=ast('services/app.service.ts'),ctor=appAST.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='AppService').members.find(ts.isConstructorDeclaration)
 assert.match(ctor.getText(appAST),/tabsChanged\$\.subscribe\([\s\S]*recoveryStateChangedHint\.next/)
 assert.match(ctor.getText(appAST),/tabRecovery\.saveTabs\(this\.tabs\)/)
})
test('existing blacklist filters menu commands and body/pane context never offers root action',async()=>{
 const f=fixture(),b=f.app.tabs[3];f.service.config.store.commandBlacklist=['core:tab-order-earlier','core:tab-order-first']
 const m=await f.open(b);assert.deepEqual(m.submenu.map(x=>x.label),['Move later','Move to last in section'])
 const body=await f.service.buildContextMenu([{tab:b}],'body');assert.equal(body.some(x=>x.label==='Move tab within pin section'),false)
})
