import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import * as sass from 'sass'
import { parseFloatingSidebarPoint, clampFloatingSidebarPoint } from '../src/components/workspaceFloatingSidebar.ts'
import { windowsProfileTreeWidth } from '../src/components/profileTreeLayout.ts'

const read = file => readFileSync(new URL('../src/components/'+file,import.meta.url),'utf8')
const source=read('appRoot.component.ts')
const ast=ts.createSourceFile('appRoot.component.ts',source,ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.getText(ast)==='AppRootComponent')
const names=['workspaceSidebarFloating','workspaceSidebarFloatingOpen','workspaceSidebarFloatingPosition','workspaceSidebarFloatingPreview','workspaceSidebarFloatDrag','readWorkspaceFloatingMode','readWorkspaceFloatingPosition','workspaceSidebarFloatingActive','workspaceSidebarFloatingHidden','workspaceSidebarFloatingWidth','workspaceSidebarFloatingPoint','focusLayoutBeforeFloatingHide','toggleWorkspaceSidebarFloating','toggleWorkspaceSidebarFloatingOpen','getWorkspaceFloatFrame','startWorkspaceSidebarFloatDrag','resolveWorkspaceFloatPoint','moveWorkspaceSidebarFloatDrag','finishWorkspaceSidebarFloatDrag','clearWorkspaceSidebarFloatDrag','cancelWorkspaceSidebarFloatDrag','canDockWorkspaceSidebar']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast).replace(/^@Host[^\n]+\n/gm,''))
assert.equal(methods.length,names.length)
const exported=ts.transpileModule('class Actual{'+methods.join('\n')+'} return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText

function fixture(storage={}){
    const window={localStorage:storage},document={activeElement:null}
    const Root=new Function('window','document','windowsProfileTreeWidth','parseFloatingSidebarPoint','clampFloatingSidebarPoint',exported)(window,document,windowsProfileTreeWidth,parseFloatingSidebarPoint,clampFloatingSidebarPoint)
    const root=new Root()
    Object.assign(root,{showWorkbench:true,showProfileSidebar:true,workspaceFocusLayout:false,workspaceSidebarPinned:false,viewportWidth:1024})
    return {root,storage,Root,document}
}

test('stored coordinate validation and current-frame clamp retain reachable header',()=>{
    assert.deepEqual(parseFloatingSidebarPoint('bad'),{x:24,y:24})
    assert.deepEqual(parseFloatingSidebarPoint('{"x":-8,"y":999999}'),{x:0,y:100000})
    assert.deepEqual(parseFloatingSidebarPoint('{"x":"1","y":2}'),{x:24,y:24})
    assert.deepEqual(clampFloatingSidebarPoint({x:9999,y:9999},{width:1024,height:650,panelWidth:384,panelHeight:448}),{x:632,y:194})
    assert.deepEqual(clampFloatingSidebarPoint({x:-10,y:-20},{width:1024,height:650,panelWidth:384,panelHeight:448}),{x:8,y:8})
})

test('floating mode persists independently from dock pin and temporary close',()=>{
    const {root,storage,Root}=fixture()
    assert.equal(root.workspaceSidebarFloating,false)
    root.toggleWorkspaceSidebarFloating();assert.equal(storage.profileTreeFloating,'true')
    assert.equal(root.workspaceSidebarFloatingActive,true)
    root.toggleWorkspaceSidebarFloatingOpen();assert.equal(root.workspaceSidebarFloatingHidden,true)
    assert.equal(new Root().workspaceSidebarFloatingOpen,true)
    root.toggleWorkspaceSidebarFloatingOpen();assert.equal(root.workspaceSidebarFloatingHidden,false)
    root.toggleWorkspaceSidebarFloating();assert.equal(root.workspaceSidebarFloating,false)
    assert.equal(root.workspaceSidebarPinned,false);assert.equal(storage.profileTreeFloating,'false')
    assert.equal(root.workspaceSidebarFloatingWidth,300)
    storage.profileTreeWidth='600';assert.equal(root.workspaceSidebarFloatingWidth,384)
    root.workspaceFocusLayout=true;root.toggleWorkspaceSidebarFloating();assert.equal(root.workspaceSidebarFloating,false)
})

test('actual pointer methods preview only, commit once, cancel stale geometry or wrong pointer',()=>{
    const {root,storage}=fixture({profileTreeFloating:'true'})
    let frameWidth=1024,cap=0
    const body={getBoundingClientRect:()=>({width:300,height:420})}
    const chrome={getBoundingClientRect:()=>({left:24,top:24,width:300,height:28}),closest:()=>container}
    const container={contains:x=>x===chrome,querySelector:()=>body,getBoundingClientRect:()=>({left:0,top:0,width:frameWidth,height:650})}
    const handle={isConnected:true,closest:()=>chrome,setPointerCapture:()=>cap++}
    const event=(x,y,id=1)=>({currentTarget:handle,clientX:x,clientY:y,pointerId:id,button:0,isPrimary:true,preventDefault(){},stopPropagation(){}})
    root.startWorkspaceSidebarFloatDrag(event(30,30))
    root.moveWorkspaceSidebarFloatDrag(event(1000,600))
    assert.deepEqual(root.workspaceSidebarFloatingPoint,{x:716,y:194})
    assert.equal(storage.profileTreeFloatingPosition,undefined)
    root.finishWorkspaceSidebarFloatDrag(event(1000,600,2));assert.equal(storage.profileTreeFloatingPosition,undefined)
    root.cancelWorkspaceSidebarFloatDrag(event(1000,600))
    assert.deepEqual(root.workspaceSidebarFloatingPoint,{x:24,y:24})
    root.startWorkspaceSidebarFloatDrag(event(30,30));root.moveWorkspaceSidebarFloatDrag(event(1000,600));frameWidth=1000
    root.finishWorkspaceSidebarFloatDrag(event(1000,600));assert.equal(storage.profileTreeFloatingPosition,undefined)
    frameWidth=1024;root.startWorkspaceSidebarFloatDrag(event(30,30));root.finishWorkspaceSidebarFloatDrag(event(1000,600))
    assert.deepEqual(JSON.parse(storage.profileTreeFloatingPosition),{x:716,y:194})
    assert.equal(cap,3)
})

test('actual template floats a single mounted profile tree and uses captured pointer rather than HTML drag',()=>{
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const template=read('appRoot.component.pug')
    const parsed=parseTemplate(pug.render(template,{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')}),'root')
    assert.deepEqual(parsed.errors??[],[])
    assert.equal((template.match(/^    profile-tree\(/gm)||[]).length,1)
    assert.match(template,/\*ngIf='ready && showProfileSidebar'/)
    assert.match(template,/\[attr\.inert\]='workspaceFocusLayout \|\| workspaceSidebarDrawerHidden \|\| workspaceSidebarFloatingHidden/)
    assert.match(template,/startWorkspaceSidebarFloatDrag\(\$event\)/)
    assert.match(template,/lostpointercapture.*cancelWorkspaceSidebarFloatDrag/)
    const css=sass.compileString(read('appRoot.component.scss')).css
    assert.match(css,/--workspace-float-actual-x: clamp/)
    assert.match(css,/profile-tree\.workspace-sidebar-floating-hidden\s*\{\s*display: none !important/)
    const range=source.slice(source.indexOf('    startWorkspaceSidebarFloatDrag'),source.indexOf('    async toggleSessionStatusBar'))
    assert.doesNotMatch(range,/emitTabDrag|combineTabsInto|explodeTab|dataTransfer|\.write\(/)
})
