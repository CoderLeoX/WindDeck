import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import * as sass from 'sass'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const parserSource = read('../src/components/workspaceAddress.ts')
const exports = {}
new Function('exports', ts.transpileModule(parserSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText)(exports)
const parseWorkspaceSSHAddress = exports.parseWorkspaceSSHAddress
const source = read('../src/components/appRoot.component.ts')
const ast = ts.createSourceFile('appRoot.component.ts', source, ts.ScriptTarget.Latest, true)
const cls = ast.statements.find(x => ts.isClassDeclaration(x) && x.name?.text === 'AppRootComponent')
const names = ['canEditWorkspaceAddress','beginWorkspaceAddressEdit','cancelWorkspaceAddressEdit','workspaceAddressKeydown','submitWorkspaceAddress']
const methods = cls.members.filter(x => names.includes(x.name?.getText(ast))).map(x => x.getText(ast))
assert.equal(methods.length, names.length)
const Actual = new Function('parseWorkspaceSSHAddress', ts.transpileModule('class Actual{'+methods.join('\n')+'} return Actual', { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText)(parseWorkspaceSSHAddress)

function fixture(){
    const root = new Actual()
    const calls=[], warnings=[], focus=[]
    root.showWorkbench=true;root.workspaceFocusLayout=false;root.workspaceAddressEditing=false
    root.hasProtocol=type=>type==='ssh'
    root.config={store:{commandBlacklist:[]},save:()=>{throw Error('must not save')}}
    root.profiles={launchProfile:async p=>{calls.push(p)}}
    root.logger={warn:m=>warnings.push(m)}
    root.workspaceAddressInput={nativeElement:{focus:()=>focus.push('input')}}
    root.workspaceAddressButton={nativeElement:{focus:()=>focus.push('button')}}
    return {root,calls,warnings,focus}
}
function event(fields={}){
    let prevented=0,stopped=0
    return { ...fields, preventDefault(){prevented++},stopPropagation(){stopped++}, get prevented(){return prevented},get stopped(){return stopped}}
}
const delay=()=>new Promise(r=>setTimeout(r,1))

test('strict address parser honors WindTerm SSH host and default port, preserves normalized explicit port and IPv6',()=>{
    assert.deepEqual(parseWorkspaceSSHAddress(' host.example '),{type:'ssh',name:'ssh://host.example:22',options:{host:'host.example',port:22}})
    assert.deepEqual(parseWorkspaceSSHAddress('SSH://192.168.0.1:2222'),{type:'ssh',name:'ssh://192.168.0.1:2222',options:{host:'192.168.0.1',port:2222}})
    assert.deepEqual(parseWorkspaceSSHAddress('ssh://[2001:db8::1]'),{type:'ssh',name:'ssh://[2001:db8::1]:22',options:{host:'2001:db8::1',port:22}})
    assert.equal(parseWorkspaceSSHAddress('[::1]:65535')?.options.port,65535)
    assert.equal(parseWorkspaceSSHAddress('localhost:1')?.options.port,1)
})

test('reject unsafe or ambiguous inputs before provider, history, credentials, or network',()=>{
    for(const input of ['', ' ', 'ssh://', 'http://host','telnet://host','serial://COM6','ssh://user:password@host',
        'user@host','host/path','host?cmd=x','host#fragment','host\\evil','host%2Ftest','host\nother','ho st',
        'host:0','host:65536','host:','host:-2','host:abc','host:1e4','::1','[::1','[xxx]:22','[::1]abc',
        '192.168.0.256','127.1','0127.0.0.1','a..b','-host','host-','a'.repeat(64)+'.local','a'.repeat(301)]){
        assert.equal(parseWorkspaceSSHAddress(input),null,input)
    }
})

test('draft typing, plain navigation, Esc and cancel have no launch/save and do not leak unsafe values',async()=>{
    const {root,calls,focus,warnings}=fixture()
    root.beginWorkspaceAddressEdit();await delay();assert.equal(root.workspaceAddressEditing,true);assert.deepEqual(focus,['input'])
    root.workspaceAddressDraft='ssh://secret:password@host'
    const arrow=event({key:'ArrowLeft'});root.workspaceAddressKeydown(arrow);assert.equal(arrow.stopped,1);assert.equal(arrow.prevented,0)
    const esc=event({key:'Escape'});root.workspaceAddressKeydown(esc);await delay()
    assert.equal(esc.prevented,1);assert.equal(esc.stopped,1);assert.equal(root.workspaceAddressEditing,false);assert.equal(root.workspaceAddressDraft,'')
    assert.deepEqual(focus,['input','button']);assert.deepEqual(calls,[]);assert.deepEqual(warnings,[])
    root.beginWorkspaceAddressEdit();root.workspaceAddressDraft='user:password@host';await root.submitWorkspaceAddress(event());assert.equal(root.workspaceAddressError,true);assert.equal(root.workspaceAddressDraft,'')
    assert.deepEqual(calls,[]);assert.deepEqual(warnings,[])
})

test('explicit valid submit launches exact ephemeral profile once, repeats and disabled/focus/blacklist are guarded',async()=>{
    const {root,calls}=fixture();root.beginWorkspaceAddressEdit();root.workspaceAddressDraft='ssh://127.0.0.1:2222'
    const e=event();await Promise.all([root.submitWorkspaceAddress(e),root.submitWorkspaceAddress(event())])
    assert.equal(e.prevented,1);assert.equal(e.stopped,1)
    assert.deepEqual(calls,[{type:'ssh',name:'ssh://127.0.0.1:2222',options:{host:'127.0.0.1',port:2222}}]);assert.equal(root.workspaceAddressEditing,false);assert.equal(root.workspaceAddressDraft,'')
    for(const block of [()=>root.showWorkbench=false,()=>root.workspaceFocusLayout=true,()=>root.hasProtocol=()=>false,()=>root.config.store.commandBlacklist=['core:profile-selector']]){
        const was=root.showWorkbench;block();root.workspaceAddressEditing=true;root.workspaceAddressDraft='host:2222';await root.submitWorkspaceAddress(event());assert.equal(calls.length,1)
        root.showWorkbench=was;root.workspaceFocusLayout=false;root.hasProtocol=()=>true;root.config.store.commandBlacklist=[]
    }
})

test('modified, repeated or IME Enter does not submit; only ordinary Enter or explicit Go can submit',()=>{
    const {root,calls}=fixture()
    for(const prop of ['isComposing','repeat','altKey','ctrlKey','metaKey','shiftKey']){
        const e=event({key:'Enter',[prop]:true});root.workspaceAddressKeydown(e);assert.equal(e.prevented,1);assert.equal(e.stopped,1)
    }
    const normal=event({key:'Enter'});root.workspaceAddressKeydown(normal);assert.equal(normal.stopped,1);assert.equal(normal.prevented,0)
    assert.deepEqual(calls,[])
})

test('real Pug, Angular template and CSS compile; input is local, preserves existing exact-ID breadcrumb and typed profile selector',()=>{
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const raw=readFileSync(url,'utf8')
    const parsed=parseTemplate(pug.render(raw,{pretty:true,require:p=>readFileSync(new URL(p,url),'utf8')}),'root')
    assert.deepEqual(parsed.errors??[],[])
    assert.match(raw,/workspaceSessionAddress as address/)
    assert.match(raw,/locateWorkspaceSession\(\)/)
    assert.match(raw,/\(submit\)='submitWorkspaceAddress\(\$event\)'/)
    assert.match(raw,/autocomplete='off'/)
    assert.doesNotMatch(source,/HostListener\([^\n]*key(?:up|down)[^\n]*\).*workspaceAddress/)
    const css=sass.compileString(read('../src/components/appRoot.component.scss')).css
    assert.match(css,/\.workspace-address-form/)
})
