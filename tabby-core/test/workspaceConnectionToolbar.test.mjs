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
const names=['workspaceConnectionToolbarVisible','readWorkspaceConnectionToolbar','canToggleWorkspaceConnectionToolbar','toggleWorkspaceConnectionToolbar']
const methods=cls.members.filter(x=>names.includes(x.name?.getText(ast))).map(x=>x.getText(ast))
assert.equal(methods.length,names.length)
const exported=ts.transpileModule('class Actual{'+methods.join('\n')+'} return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText
function fixture(storage={}){
    const window={localStorage:storage},document={activeElement:null}
    const Root=new Function('window','document',exported)(window,document)
    const root=new Root()
    Object.assign(root,{showWorkbench:true,workspaceFocusLayout:false,workspaceAddressEditing:false,workspaceAddressLaunching:false,workspaceConnection:{phase:'Connected'}})
    return {root,storage,Root,document}
}

test('toolbar default remains visible, independent device-local preference survives restart and unavailable storage',()=>{
    const {root,storage,Root}=fixture()
    assert.equal(root.workspaceConnectionToolbarVisible,true)
    root.toggleWorkspaceConnectionToolbar();assert.equal(root.workspaceConnectionToolbarVisible,false)
    assert.equal(storage.workspaceConnectionToolbarVisible,'false');assert.equal(new Root().workspaceConnectionToolbarVisible,false)
    root.toggleWorkspaceConnectionToolbar();assert.equal(storage.workspaceConnectionToolbarVisible,'true')
    const denied=fixture(new Proxy({}, {get(){throw Error('denied')},set(){throw Error('denied')}}))
    denied.root.toggleWorkspaceConnectionToolbar();assert.equal(denied.root.workspaceConnectionToolbarVisible,false)
    assert.equal(fixture({workspaceConnectionToolbarVisible:'invalid'}).root.workspaceConnectionToolbarVisible,true)
})

test('focus/address editor, active connection lifecycle and non-workbench guard prevent toggling',()=>{
    const {root,storage}=fixture()
    for (const k of ['showWorkbench','workspaceFocusLayout','workspaceAddressEditing','workspaceAddressLaunching']){
        root[k]=!root[k];assert.equal(root.canToggleWorkspaceConnectionToolbar,false);root.toggleWorkspaceConnectionToolbar()
        assert.equal(root.workspaceConnectionToolbarVisible,true);assert.equal(storage.workspaceConnectionToolbarVisible,undefined);root[k]=!root[k]
    }
    for(const phase of ['Initializing','Connecting','Disconnecting','Closing','Recovering','Authenticating','Transfer or I/O busy']){
        root.workspaceConnection={phase};assert.equal(root.canToggleWorkspaceConnectionToolbar,false);root.toggleWorkspaceConnectionToolbar()
        assert.equal(root.workspaceConnectionToolbarVisible,true)
    }
    for(const phase of ['Connected','Disconnected','CH340 recovery suggested']){
        root.workspaceConnection={phase};assert.equal(root.canToggleWorkspaceConnectionToolbar,true)
    }
    root.workspaceConnection=null;assert.equal(root.canToggleWorkspaceConnectionToolbar,true)
})

test('focused toolbar action is transferred only to its stable local Layout button, failed focus aborts hide',()=>{
    const {root,document}=fixture()
    const layout={focus(){document.activeElement=layout}}
    const appRoot={querySelector:()=>layout}
    const toolbarAction={closest:s=>s==='.workspace-toolbar'?{}:appRoot}
    document.activeElement=toolbarAction;root.toggleWorkspaceConnectionToolbar()
    assert.equal(document.activeElement,layout);assert.equal(root.workspaceConnectionToolbarVisible,false)
    root.toggleWorkspaceConnectionToolbar()
    layout.focus=()=>{}
    document.activeElement=toolbarAction;root.toggleWorkspaceConnectionToolbar()
    assert.equal(document.activeElement,toolbarAction);assert.equal(root.workspaceConnectionToolbarVisible,true)
})

test('actual Pug presents one stable toolbar and Layout status, real compiled CSS hides without structural destruction',()=>{
    const template=read('appRoot.component.pug')
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const parsed=parseTemplate(pug.render(template,{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')}),'root')
    assert.deepEqual(parsed.errors??[],[])
    assert.equal((template.match(/^\.workspace-toolbar\(/gm)||[]).length,1)
    assert.match(template,/\.workspace-toolbar\(\s*\*ngIf='showWorkbench'/)
    assert.match(template,/workspace-connection-toolbar-hidden.*workspaceConnectionToolbarVisible === false/)
    assert.match(template,/\[attr\.inert\]='workspaceConnectionToolbarVisible === false/)
    assert.match(template,/toggleWorkspaceConnectionToolbar\(\)/)
    assert.match(sass.compileString(read('appRoot.component.scss')).css,/\.workspace-toolbar\.workspace-connection-toolbar-hidden\s*\{\s*display: none !important/)
    const methods=source.slice(source.indexOf('    private readWorkspaceConnectionToolbar'),source.indexOf('    private readWorkspaceSidebarDock'))
    assert.doesNotMatch(methods,/config\.save|\.selectTab\(|\.write\(|launchProfile|hotkeys\./)
})
