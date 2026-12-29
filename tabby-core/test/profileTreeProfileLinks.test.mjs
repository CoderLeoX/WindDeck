import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import { savedProfileKey, getOpenSessions, indexOpenProfiles, nextOpenProfilePane, selectOpenSession } from '../src/components/profileTreeOpenSessions.ts'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const componentSource = read('../src/components/profileTree.component.ts')
const names = ['profileSessionIndex','profileSessionSummary','focusOpenProfileSession','openSessions','activateOpenSession']
function actualMembers () {
    const ast = ts.createSourceFile('profileTree.component.ts',componentSource,ts.ScriptTarget.Latest,true)
    const members = []
    for(const statement of ast.statements) {
        if (!ts.isClassDeclaration(statement) || statement.name?.getText(ast)!=='ProfileTreeComponent') continue
        for(const member of statement.members) if(names.includes(member.name?.getText(ast)))members.push(member.getText(ast))
    }
    assert.equal(members.length,names.length)
    return ts.transpileModule('class Actual { '+members.join('\n')+' }; return Actual',{
        compilerOptions:{target:ts.ScriptTarget.ES2020},
    }).outputText
}

const p=(id,type='ssh',extra={})=>({id,type,name:'Same name',...extra})
const leaf=(profile,title='Same title')=>({profile,title})
class SplitTabComponent {
    constructor(...tabs){this.tabs=tabs;this.focused=tabs[0]}
    getAllTabs(){return this.tabs}
    getFocusedTab(){return this.focused}
    focus(tab){this.focused=tab}
}
const adapter={
    leaves:root=>root instanceof SplitTabComponent?root.getAllTabs():[root],
    focusedLeaf:root=>root instanceof SplitTabComponent?root.getFocusedTab():root,
    isSession:tab=>!!tab.profile,
    title:tab=>tab.title,
}

test('saved row keys are id/type exact, non-builtin only, never title/name/options',()=>{
    const options={get password(){assert.fail('secret inspected')}}
    assert.equal(savedProfileKey(p('A','ssh',{options})),JSON.stringify(['ssh','A']))
    assert.notEqual(savedProfileKey(p('A')),savedProfileKey(p('A','serial')))
    assert.equal(savedProfileKey(p('','ssh')),undefined)
    assert.equal(savedProfileKey(p('A','ssh',{isBuiltin:true})),undefined)
    assert.equal(savedProfileKey(p('A','ssh',{isTemplate:true})),undefined)
    assert.equal(savedProfileKey({type:'ssh',name:'Missing id'}),undefined)
})

test('index groups by saved profile identity rather than titles; active is exact focused leaf',()=>{
    const a=leaf(p('A')),b=leaf(p('A'),'Renamed'),c=leaf(p('B')),d=leaf(p('A','serial')),e=leaf(p(undefined))
    const split=new SplitTabComponent(a,b,d)
    split.focus(b)
    const entries=getOpenSessions([split,c,e],split,adapter)
    const index=indexOpenProfiles(entries,tab=>savedProfileKey(tab.profile))
    assert.equal(index.size,3)
    assert.deepEqual(index.get(savedProfileKey(p('A'))).entries.map(x=>x.tab),[a,b])
    assert.equal(index.get(savedProfileKey(p('A'))).active,true)
    assert.equal(index.get(savedProfileKey(p('B'))).active,false)
    assert.deepEqual(index.get(savedProfileKey(p('A','serial'))).entries.map(x=>x.tab),[d])
})

test('actual component entry cycles live duplicate split panes, rejects stale replacement, and never launches',()=>{
    const Actual = new Function('getOpenSessions','indexOpenProfiles','nextOpenProfilePane','savedProfileKey','selectOpenSession','SplitTabComponent',
        actualMembers())(getOpenSessions,indexOpenProfiles,nextOpenProfilePane,savedProfileKey,selectOpenSession,SplitTabComponent)
    const a=leaf(p('A')),b=leaf(p('A')),c=leaf(p('B')),d=leaf(p('A','serial')),split=new SplitTabComponent(a,d)
    const tree=new Actual()
    const selected=[]
    tree.app={tabs:[split,b,c],activeTab:c,selectTab(root){selected.push(root);this.activeTab=root}}
    tree.isWindowsProfileTree=true
    tree.openSessionAdapter=adapter
    tree.profileTreeDestroyed=false
    tree.profilesService={launchProfile:()=>assert.fail('existing pane action launched')}
    let summary=tree.profileSessionSummary(p('A'),tree.profileSessionIndex)
    assert.equal(summary.active,false)
    tree.focusOpenProfileSession(p('A'),summary)
    assert.equal(tree.app.activeTab,split);assert.equal(split.focused,a)
    summary=tree.profileSessionSummary(p('A'),tree.profileSessionIndex)
    assert.equal(summary.active,true)
    tree.focusOpenProfileSession(p('A'),summary)
    assert.equal(tree.app.activeTab,b)
    tree.focusOpenProfileSession(p('A'),summary)
    assert.equal(tree.app.activeTab,split)
    // Move the exact rendered leaf to a new root, preserving identity.
    split.tabs=[d]
    const moved=new SplitTabComponent(a)
    tree.app.tabs=[moved,b,c]
    tree.app.activeTab=c
    tree.focusOpenProfileSession(p('A'),summary)
    assert.equal(tree.app.activeTab,moved)
    // The open pane may be disconnected and still be a real existing tab.
    a.open=false
    assert.equal(tree.profileSessionSummary(p('A'),tree.profileSessionIndex).active,true)
    // A stale badge must not target a newly opened replacement or connect.
    const replacement=leaf(p('A'))
    tree.app.tabs=[replacement,c]
    tree.app.activeTab=c
    const before=selected.length
    tree.focusOpenProfileSession(p('A'),summary)
    assert.equal(selected.length,before)
    tree.focusOpenProfileSession(p('B'),summary)
    assert.equal(selected.length,before)
    tree.isWindowsProfileTree=false
    assert.equal(tree.profileSessionIndex.size,0)
    tree.focusOpenProfileSession(p('A'),summary)
    tree.isWindowsProfileTree=true
    tree.profileTreeDestroyed=true
    assert.equal(tree.profileSessionIndex.size,0)
    tree.focusOpenProfileSession(p('A'),summary)
    assert.equal(selected.length,before)
})

test('actual Pug compiles and uses native sibling button without changing launch/keyboard bindings',()=>{
    const template = pug.render(read('../src/components/profileTree.component.pug'))
    const parsed=parseTemplate(template,'profile-tree.html')
    assert.deepEqual(parsed.errors??[],[])
    const find=(nodes,predicate)=>{
        for(const node of nodes){
            if(predicate(node))return node
            const child=find(node.children??[],predicate)
            if(child)return child
        }
    }
    // Angular wraps *ngIf in a TmplAstTemplate, so descend recursively.
    const actual=find(parsed.nodes,n=>n.name==='button'&&n.attributes?.some(x=>x.name==='class'&&x.value.includes('profile-open-switch')))
    assert.ok(actual)
    assert.ok(actual.inputs.some(a=>a.name==='aria-current'))
    assert.ok(actual.inputs.some(a=>a.name==='aria-label'))
    assert.equal(actual.outputs.find(x=>x.name==='click').handler.source,'focusOpenProfileSession(profile, summary)')
    assert.ok(actual.attributes.some(x=>x.name==='type'&&x.value==='button'))
    const row=find(parsed.nodes,n=>n.name==='div'&&n.attributes?.some(x=>x.name==='class'&&x.value==='profile-row'))
    const anchor=row.children.find(x=>x.name==='a')
    assert.ok(anchor)
    assert.equal(anchor.outputs.find(x=>x.name==='dblclick').handler.source,'launchProfile(profile)')
    assert.ok(anchor.outputs.some(x=>x.name==='keydown.enter'))
    assert.ok(!find(anchor.children,n=>n.name==='button'))
})
