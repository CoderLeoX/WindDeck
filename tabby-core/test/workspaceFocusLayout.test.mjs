import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import * as sass from 'sass'

const read = file => readFileSync(new URL(file,import.meta.url),'utf8')
const source = read('../src/components/appRoot.component.ts')
const ast=ts.createSourceFile('appRoot.component.ts',source,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='AppRootComponent')
const names=['toggleWorkspaceFocusLayout','toggleProfileTree','toggleQuickBarPanel','toggleSessionStatusBar','canNavigateWorkspaceTabs','canNavigateWorkspacePanes','setWorkspaceTabLocation']
const members=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(members.length,names.length)
const Actual=new Function(ts.transpileModule('class Actual{'+members.join('\n')+'} return Actual',{
    compilerOptions:{target:ts.ScriptTarget.ES2020},
}).outputText)()
function fixture(){
    const root=new Actual()
    const store={showProfileTree:true,showSessionStatusBar:false,terminal:{showQuickBarPanel:true},appearance:{tabsLocation:'top'}}
    let saves=0
    root.config={store,save:async()=>saves++}
    root.showWorkbench=true
    root.showWindowsProfileControls=true
    root.workspaceFocusLayout=false
    return {root,store,saves:()=>saves}
}
test('focus temporary entry/exit leaves existing persisted preferences untouched',()=>{
    const f=fixture(),original=structuredClone(f.store)
    f.root.toggleWorkspaceFocusLayout();assert.equal(f.root.workspaceFocusLayout,true)
    assert.deepEqual(f.store,original);assert.equal(f.saves(),0)
    f.root.toggleWorkspaceFocusLayout();assert.equal(f.root.workspaceFocusLayout,false)
    assert.deepEqual(f.store,original);assert.equal(f.saves(),0)
})
test('individual controls change exactly one existing preference and save once; focus blocks all three',async()=>{
    const f=fixture()
    await f.root.toggleProfileTree()
    assert.deepEqual(f.store,{showProfileTree:false,showSessionStatusBar:false,terminal:{showQuickBarPanel:true},appearance:{tabsLocation:'top'}})
    await f.root.toggleSessionStatusBar();await f.root.toggleQuickBarPanel()
    assert.deepEqual(f.store,{showProfileTree:false,showSessionStatusBar:true,terminal:{showQuickBarPanel:false},appearance:{tabsLocation:'top'}})
    assert.equal(f.saves(),3)
    f.root.toggleWorkspaceFocusLayout()
    await f.root.toggleProfileTree();await f.root.toggleSessionStatusBar();await f.root.toggleQuickBarPanel()
    assert.equal(f.saves(),3)
    f.root.toggleWorkspaceFocusLayout()
    assert.deepEqual(f.store,{showProfileTree:false,showSessionStatusBar:true,terminal:{showQuickBarPanel:false},appearance:{tabsLocation:'top'}})
})
test('non-workbench context cannot activate focus and width guard retained for sidebar',async()=>{
    const f=fixture()
    f.root.showWorkbench=false;f.root.showWindowsProfileControls=false
    f.root.toggleWorkspaceFocusLayout()
    await f.root.toggleProfileTree();await f.root.toggleSessionStatusBar()
    await f.root.setWorkspaceTabLocation('bottom')
    assert.equal(f.store.appearance.tabsLocation,'top')
    assert.equal(f.root.workspaceFocusLayout,false);assert.equal(f.saves(),0)
    f.root.showWorkbench=true
    await f.root.setWorkspaceTabLocation('left')
    await f.root.setWorkspaceTabLocation('left')
    assert.equal(f.store.appearance.tabsLocation,'left')
    assert.equal(f.saves(),1)
    f.root.workspaceFocusLayout=true
    await f.root.setWorkspaceTabLocation('top')
    assert.equal(f.store.appearance.tabsLocation,'left')
    assert.equal(f.saves(),1)
    f.root.app={activeTab:null,tabs:[]}
    assert.equal(f.root.canNavigateWorkspaceTabs,false)
    assert.equal(!!f.root.canNavigateWorkspacePanes,false)
    f.root.app.activeTab={getAllTabs:()=>[{},{}]};f.root.app.tabs=[f.root.app.activeTab,{}];f.root.canSplitWorkspace=true
    assert.equal(f.root.canNavigateWorkspaceTabs,true)
    assert.equal(f.root.canNavigateWorkspacePanes,true)
})
test('real root Pug presentation binds class, not structural destruction, only to sidebar/status/shortcut bars',()=>{
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const parsed=parseTemplate(pug.render(readFileSync(url,'utf8'),{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')}),'root')
    assert.deepEqual(parsed.errors??[],[])
    const found=[]
    function visit(nodes){for(const x of nodes){if(x.name&&x.inputs?.some(i=>i.name==='workspace-focus-hidden'))found.push(x);if(x.children)visit(x.children)}}
    visit(parsed.nodes)
    assert.equal(found.length,4)
    assert.ok(found.some(x=>x.name==='profile-tree'))
    assert.ok(found.some(x=>x.name==='footer'))
    const visibility=found.map(x=>x.name+':'+(x.attributes.find(i=>i.name==='class')?.value??''))
    assert.ok(visibility.some(x=>x.includes('workspace-quick-actions')))
    assert.ok(visibility.some(x=>x.includes('workspace-quickbar-panel')))
    const css=sass.compileString(read('../src/components/appRoot.component.scss')).css
    assert.match(css,/\.workspace-focus-hidden\s*\{\s*display: none !important/)
    assert.match(source,/workspaceFocusLayout = false/)
})
test('real template has visible persistent exit and layout menu with existing actions',()=>{
    const rootPug=read('../src/components/appRoot.component.pug')
    assert.match(rootPug,/workspace-focus-toggle/)
    assert.match(rootPug,/Exit focus layout/)
    assert.match(rootPug,/'toggleWorkspaceFocusLayout\(\)'/)
    assert.match(rootPug,/\.workspace-layout-menu/)
    assert.match(rootPug,/'toggleSessionStatusBar\(\)'/)
    // No global keyboard hook that could swallow typed serial/SSH data.
    assert.doesNotMatch(source,/HostListener\([^\n]*key(?:down|up)[^\n]*\)\s*toggleWorkspaceFocusLayout/)
})


test('Windows default Alt+Enter routes to focus layout, F11 stays fullscreen, and existing guarded hotkey service is reused',()=>{
    const windows=read('../src/configDefaults.windows.yaml')
    assert.match(windows,/toggle-fullscreen:\r?\n    - 'F11'\r?\n  workspace-focus-layout:\r?\n    - 'Alt-Enter'/)
    assert.equal((windows.match(/'Alt-Enter'/g)||[]).length,1)
    assert.match(read('../src/hotkeys.ts'),/id: 'workspace-focus-layout'/)
    const ctor=cls.members.find(ts.isConstructorDeclaration)
    const statement=ctor.body.statements.find(x=>x.getText(ast).startsWith('this.hotkeys.hotkey$.subscribe'))
    assert.ok(statement)
    const callback=statement.expression.arguments[0]
    const root=fixture().root
    root.app={tabs:[{id:'a'},{id:'b'}],selectTab:t=>root.selected=t.id}
    const run=new Function('root','return (function(){return '+ts.transpileModule('const cb='+callback.getText(ast),{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText.replace(/^const cb = /,'').replace(/;\s*$/,'')+'}).call(root)')(root)
    run('workspace-focus-layout');assert.equal(root.workspaceFocusLayout,true)
    run('workspace-focus-layout');assert.equal(root.workspaceFocusLayout,false)
    run('tab-2');assert.equal(root.selected,'b')
    root.showWorkbench=false;run('workspace-focus-layout');assert.equal(root.workspaceFocusLayout,false)
    const service=read('../src/services/hotkeys.service.ts')
    assert.match(service,/input:focus, select:focus, textarea:focus:not\(\.xterm-helper-textarea\)/)
})
