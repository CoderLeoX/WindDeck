import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import * as sass from 'sass'
import { windowsProfileTreeWidth } from '../src/components/profileTreeLayout.ts'

const read=file=>readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8')
function extract(file, className, names, globals) {
    const ast=ts.createSourceFile(file,read(file),ts.ScriptTarget.Latest,true)
    const declaration=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)===className)
    const members=declaration.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast).replace(/^@Host[^\n]+\n/gm,''))
    const js=ts.transpileModule('class Actual { '+members.join('\n')+' } return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
    return new Function(...Object.keys(globals),js)(...Object.values(globals))
}

function rootFixture(storage={}) {
    const window={localStorage:storage}
    const Root=extract('appRoot.component.ts','AppRootComponent',[
        'workspaceSidebarOnRight','readWorkspaceSidebarDock','canDockWorkspaceSidebar','toggleWorkspaceSidebarDock',
    ],{window})
    const root=new Root()
    Object.assign(root,{showWorkbench:true,showProfileSidebar:true,workspaceFocusLayout:false})
    return {root,storage,Root}
}

test('Dock is a device-local preference: default left, explicit right/left, restored without config or session operations',()=>{
    const f=rootFixture()
    assert.equal(f.root.workspaceSidebarOnRight,false)
    f.root.toggleWorkspaceSidebarDock()
    assert.equal(f.root.workspaceSidebarOnRight,true)
    assert.equal(f.storage.profileTreeDockSide,'right')
    assert.equal(new f.Root().workspaceSidebarOnRight,true)
    f.root.toggleWorkspaceSidebarDock()
    assert.equal(f.storage.profileTreeDockSide,'left')
    assert.equal(new f.Root().workspaceSidebarOnRight,false)
    assert.equal(rootFixture({profileTreeDockSide:'invalid'}).root.workspaceSidebarOnRight,false)
    const unavailable=rootFixture(new Proxy({}, {get(){throw Error('unavailable')},set(){throw Error('unavailable')}}))
    assert.equal(unavailable.root.workspaceSidebarOnRight,false)
    unavailable.root.toggleWorkspaceSidebarDock()
    assert.equal(unavailable.root.workspaceSidebarOnRight,true)
})

test('Dock cannot alter preferences while hidden, narrow/fullscreen or in focus',()=>{
    const f=rootFixture({profileTreeDockSide:'right'})
    for(const guard of ['showWorkbench','showProfileSidebar','workspaceFocusLayout']) {
        const prior=f.root[guard];f.root[guard]=!prior
        assert.equal(f.root.canDockWorkspaceSidebar,false)
        f.root.toggleWorkspaceSidebarDock()
        assert.equal(f.root.workspaceSidebarOnRight,true)
        assert.equal(f.storage.profileTreeDockSide,'right')
        f.root[guard]=prior
    }
    assert.equal(f.root.canDockWorkspaceSidebar,true)
})

test('Actual sidebar drag grows inward from either edge, clamps to existing width limits and cancels stale direction',()=>{
    const window={innerWidth:1280,localStorage:{profileTreeWidth:300}}
    const Tree=extract('profileTree.component.ts','ProfileTreeComponent',[
        'startResize','onMouseMove','stopResize','panelWidth',
    ],{window,windowsProfileTreeWidth})
    const t=new Tree()
    Object.assign(t,{panelInternalWidth:300, panelMinWidth:200,panelMaxWidth:600,isWindowsProfileTree:true,dockRight:false})
    const event=clientX=>({clientX,preventDefault(){}})
    t.startResize(event(300));t.onMouseMove(event(360));t.stopResize()
    assert.equal(t.panelWidth,360)
    t.dockRight=true;t.startResize(event(920));t.onMouseMove(event(860));t.stopResize()
    assert.equal(t.panelWidth,420)
    assert.equal(window.localStorage.profileTreeWidth,420)
    t.startResize(event(860));t.onMouseMove(event(2000));t.stopResize()
    assert.equal(t.panelWidth,200)
    t.startResize(event(1080));t.onMouseMove(event(-1000));t.stopResize()
    assert.equal(t.panelWidth,600)
    window.innerWidth=840;assert.equal(t.panelWidth,200)
    assert.equal(window.localStorage.profileTreeWidth,600,'transient viewport must not overwrite stored width')
    window.innerWidth=1280;assert.equal(t.panelWidth,600)
    t.startResize(event(680));t.dockRight=false;t.onMouseMove(event(500))
    assert.equal(t.panelIsResizing,false)
    assert.equal(t.panelWidth,600)
})

test('Actual Angular template changes only dock input and visual order; opposite border and grabber are mirrored',()=>{
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const text=read('appRoot.component.pug')
    const parsed=parseTemplate(pug.render(text,{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')}),'root')
    assert.deepEqual(parsed.errors??[],[])
    assert.equal((text.match(/^    profile-tree\(/gm)||[]).length,1,'one mounted tree')
    assert.match(text,/\[dockRight\]='showWorkbench && workspaceSidebarOnRight'/)
    assert.match(text,/\[disabled\]='!canDockWorkspaceSidebar', \(click\)='toggleWorkspaceSidebarDock\(\)'/)
    assert.match(read('profileTree.component.ts'),/@Input\(\) @HostBinding\('class\.workspace-dock-right'\) dockRight = false/)
    const appCSS=sass.compileString(read('appRoot.component.scss')).css
    const treeCSS=sass.compileString(read('profileTree.component.scss')).css
    assert.match(appCSS,/:host > \.window > profile-tree\.workspace-dock-right\s*\{\s*order: 1;/)
    assert.match(treeCSS,/:host\(\.workspace-dock-right\)\s*\{\s*border-right: 0;\s*border-left:/)
    assert.match(treeCSS,/:host\(\.workspace-dock-right\) \.grabber\s*\{\s*right: auto;\s*left: -4px;/)
})
