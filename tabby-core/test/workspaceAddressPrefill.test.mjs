import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const exports = {}
new Function('exports',ts.transpileModule(read('../src/components/workspaceAddress.ts'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText)(exports)
const ast=ts.createSourceFile('appRoot.component.ts',read('../src/components/appRoot.component.ts'),ts.ScriptTarget.Latest,true)
const cls=ast.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='AppRootComponent')
const method=cls.members.find(x=>x.name?.getText(ast)==='beginWorkspaceAddressEdit').getText(ast)
const makeActual=new Function('parseWorkspaceSSHAddress','document','setTimeout',ts.transpileModule('class Actual{'+method+'}return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2020}}).outputText)

function fixture(profile){
 const document={activeElement:null,body:{},documentElement:{}},pending=[],calls=[]
 const root=new (makeActual(exports.parseWorkspaceSSHAddress,document,fn=>pending.push(fn)))()
 const launcher={};document.activeElement=launcher
 const editor={isConnected:true,getClientRects:()=>[{}],focus:()=>{calls.push('focus');document.activeElement=editor},select:()=>calls.push('select')}
 Object.assign(root,{canEditWorkspaceAddress:true,workspaceAddressLaunching:false,app:{activeTab:{}},currentConnectionTab:{profile},workspaceAddressInput:{nativeElement:editor},workspaceAddressButton:{nativeElement:launcher}})
 return {root,document,editor,calls,step:()=>pending.shift()?.(),run:()=>pending.splice(0).forEach(fn=>fn())}
}

test('current exact SSH endpoint only: canonical host/port, selected for editing, no credential/default reads',()=>{
 const profile={type:'ssh',options:{host:'HOST.Example',port:2222}}
 Object.defineProperty(profile.options,'password',{get(){throw Error('credential read')}})
 Object.defineProperty(profile.options,'proxyCommand',{get(){throw Error('proxy read')}})
 Object.defineProperty(profile,'name',{get(){throw Error('name read')}})
 const f=fixture(profile);f.root.beginWorkspaceAddressEdit();assert.equal(f.root.workspaceAddressDraft,'ssh://host.example:2222');assert.equal(f.root.workspaceAddressEditing,true);assert.deepEqual(f.calls,[]);f.run();assert.deepEqual(f.calls,['focus','select']);assert.equal(profile.options.host,'HOST.Example');assert.equal(profile.options.port,2222)
})

test('prefill raw IPv6 profile uses canonical brackets and selects full address',()=>{
 const f=fixture({type:'ssh',options:{host:'2001:0DB8::0001',port:2222}});f.root.beginWorkspaceAddressEdit();assert.equal(f.root.workspaceAddressDraft,'ssh://[2001:db8::1]:2222');f.run();assert.deepEqual(f.calls,['focus','select'])
})

test('unavailable, non-SSH and invalid/ambiguous endpoints stay empty; no guessed port or credential URI',()=>{
 for(const profile of [undefined,{type:'serial',options:{host:'host',port:22}},{type:'local',options:{host:'host',port:22}},{type:'ssh',options:{host:'host'}},...['user:secret@host','host:22','[::1]','ssh://host','host\nother','127.1','host/path','host?x=1',''].map(host=>({type:'ssh',options:{host,port:22}})),...['22',null,0,65536,2.2,NaN].map(port=>({type:'ssh',options:{host:'host',port}}))]){
  const f=fixture(profile);f.root.beginWorkspaceAddressEdit();assert.equal(f.root.workspaceAddressDraft,'');f.run();assert.deepEqual(f.calls,['focus'])
 }
})

test('deferred focus and selection reject stale tab/leaf, changed draft, disabled/closed editor, separate focus',()=>{
 for(const stale of [f=>{f.root.app.activeTab={}},f=>{f.root.currentConnectionTab={}},f=>{f.root.workspaceAddressDraft='typed'},f=>{f.root.canEditWorkspaceAddress=false},f=>{f.root.workspaceAddressEditing=false},f=>{f.editor.isConnected=false},f=>{f.editor.getClientRects=()=>[]},f=>{f.document.activeElement={}}]){
  const f=fixture({type:'ssh',options:{host:'host',port:22}});f.root.beginWorkspaceAddressEdit();stale(f);f.run();assert.deepEqual(f.calls,[])
 }
})

test('reopening the same endpoint retires an earlier deferred selection',()=>{const f=fixture({type:'ssh',options:{host:'host',port:22}});f.root.beginWorkspaceAddressEdit();f.root.workspaceAddressEditing=false;f.root.beginWorkspaceAddressEdit();f.step();assert.deepEqual(f.calls,[]);f.run();assert.deepEqual(f.calls,['focus','select'])})

test('disabled or launching editor cannot seed/focus; no launch/save path in actual entry method',()=>{
 for(const field of ['canEditWorkspaceAddress','workspaceAddressLaunching']){const f=fixture({type:'ssh',options:{host:'host',port:22}});f.root[field]=field==='workspaceAddressLaunching';f.root.beginWorkspaceAddressEdit();assert.equal(f.root.workspaceAddressDraft,undefined);f.run();assert.deepEqual(f.calls,[])}
 assert.doesNotMatch(method,/launchProfile|\.save\(|showMessageBox|writeProfile|sendInput/)
})
