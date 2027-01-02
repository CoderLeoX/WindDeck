import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import * as sass from 'sass'
const read = file => readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8')
const source=read('appRoot.component.ts')
const ast=ts.createSourceFile('appRoot.component.ts',source,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='AppRootComponent')
const names=['workspaceSidebarPinned','workspaceSidebarRevealed','readWorkspaceSidebarPin','workspaceSidebarAutoHideActive','workspaceSidebarDrawerHidden','blurWorkspaceSidebarFocus','toggleWorkspaceSidebarPin','toggleWorkspaceSidebarReveal','closeWorkspaceSidebarOnContentPointer','workspaceSidebarEscape','canDockWorkspaceSidebar']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(methods.length,names.length)
const exported=ts.transpileModule('class Actual{'+methods.join('\n')+'} return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
function fixture(storage={}){
    const window={localStorage:storage},document={activeElement:null}
    const Root=new Function('window','document',exported)(window,document)
    const root=new Root()
    Object.assign(root,{showWorkbench:true,showProfileSidebar:true,workspaceFocusLayout:false})
    return {root,storage,Root,document}
}

test('pin preference defaults to pinned, persists only device-local pin and survives storage errors',()=>{
    const {root,storage,Root}=fixture()
    assert.equal(root.workspaceSidebarPinned,true)
    root.toggleWorkspaceSidebarPin();assert.equal(root.workspaceSidebarPinned,false)
    assert.equal(storage.profileTreePinned,'false')
    assert.equal(new Root().workspaceSidebarPinned,false)
    root.toggleWorkspaceSidebarReveal();assert.equal(root.workspaceSidebarDrawerHidden,false)
    root.toggleWorkspaceSidebarPin();assert.equal(root.workspaceSidebarPinned,true)
    assert.equal(root.workspaceSidebarRevealed,false);assert.equal(storage.profileTreePinned,'true')
    const denied=fixture(new Proxy({}, {get(){throw Error('storage unavailable')},set(){throw Error('storage unavailable')}}))
    assert.equal(denied.root.workspaceSidebarPinned,true)
    denied.root.toggleWorkspaceSidebarPin();assert.equal(denied.root.workspaceSidebarPinned,false)
    assert.equal(fixture({profileTreePinned:'invalid'}).root.workspaceSidebarPinned,true)
})

test('auto-hide unavailable while focus layout, unsupported workbench or hidden session tree',()=>{
    const {root,storage}=fixture({profileTreePinned:'false'})
    for(const guard of ['showWorkbench','showProfileSidebar','workspaceFocusLayout']){
        const prior=root[guard];root[guard]=!prior
        assert.equal(root.workspaceSidebarAutoHideActive,false)
        root.toggleWorkspaceSidebarPin();root.toggleWorkspaceSidebarReveal()
        assert.equal(root.workspaceSidebarPinned,false);assert.equal(root.workspaceSidebarRevealed,false)
        assert.equal(storage.profileTreePinned,'false')
        root[guard]=prior
    }
    assert.equal(root.workspaceSidebarAutoHideActive,true)
})

test('outside pointer hides only revealed drawer without consuming terminal pointer',()=>{
    const {root,document}=fixture({profileTreePinned:'false'})
    root.toggleWorkspaceSidebarReveal();assert.equal(root.workspaceSidebarDrawerHidden,false)
    let blurred=0;document.activeElement={closest:()=>({}),blur:()=>blurred++}
    const event={button:0,isPrimary:true,preventDefault(){assert.fail('must preserve click')},stopPropagation(){assert.fail('must preserve click')}}
    root.closeWorkspaceSidebarOnContentPointer({...event,button:2});assert.equal(root.workspaceSidebarRevealed,true)
    root.closeWorkspaceSidebarOnContentPointer({...event,isPrimary:false});assert.equal(root.workspaceSidebarRevealed,true)
    root.closeWorkspaceSidebarOnContentPointer(event);assert.equal(root.workspaceSidebarDrawerHidden,true)
    assert.equal(blurred,1)
})

test('held Escape returns only to its local rail, suppresses repeats and keyup, stale rail fails closed',()=>{
    const {root,document}=fixture({profileTreePinned:'false'})
    root.toggleWorkspaceSidebarReveal()
    let stops=0,prevents=0
    const rail={focus(){document.activeElement=rail}}
    const source={closest:()=>({querySelector:()=>rail})}
    const event={key:'Escape',type:'keydown',repeat:false,currentTarget:source,stopPropagation(){stops++},preventDefault(){prevents++}}
    root.workspaceSidebarEscape(event)
    assert.equal(root.workspaceSidebarDrawerHidden,true);assert.equal(document.activeElement,rail)
    root.workspaceSidebarEscape({...event,repeat:true})
    root.workspaceSidebarEscape({...event,type:'keyup'})
    assert.equal(stops,3);assert.equal(prevents,3)
    root.toggleWorkspaceSidebarReveal()
    root.workspaceSidebarEscape({...event,currentTarget:{closest:()=>null}})
    assert.equal(root.workspaceSidebarRevealed,true)
    root.toggleWorkspaceSidebarPin();root.workspaceSidebarEscape(event)
    assert.equal(stops,4,'pinned panel must retain original Escape behavior')
})

test('actual template keeps exactly one profile tree, inert hidden branch and fixed rail overlay',()=>{
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const template=read('appRoot.component.pug')
    const parsed=parseTemplate(pug.render(template,{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')}),'root')
    assert.deepEqual(parsed.errors??[],[])
    assert.equal((template.match(/^    profile-tree\(/gm)||[]).length,1)
    assert.match(template,/\*ngIf='ready && showProfileSidebar'/)
    assert.match(template,/\[attr\.inert\]='workspaceFocusLayout \|\| workspaceSidebarDrawerHidden/)
    assert.match(template,/closeWorkspaceSidebarOnContentPointer\(\$event\)/)
    assert.match(template,/toggleWorkspaceSidebarPin\(\$event\)/)
    const css=sass.compileString(read('appRoot.component.scss')).css
    assert.match(css,/profile-tree\.workspace-sidebar-overlay\s*\{\s*position: absolute/)
    assert.match(css,/profile-tree\.workspace-sidebar-auto-hidden\s*\{\s*display: none !important/)
})
