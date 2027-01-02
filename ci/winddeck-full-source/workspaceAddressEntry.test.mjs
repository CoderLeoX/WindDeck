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
const makeActual = new Function('parseWorkspaceSSHAddress','document', ts.transpileModule('class Actual{'+methods.join('\n')+'} return Actual', { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText)
const serviceAst=ts.createSourceFile('app.service.ts',read('../src/services/app.service.ts'),ts.ScriptTarget.Latest,true)
const serviceClass=serviceAst.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='AppService')
const windowFocusHook=serviceClass.members.find(ts.isConstructorDeclaration).body.statements.find(x=>x.getText(serviceAst).startsWith('hostWindow.windowFocused$.subscribe')).getText(serviceAst)
const installWindowFocus=new Function('hostWindow','document',windowFocusHook)

function fixture(){
    const document={activeElement:null,body:{},documentElement:{}}
    const Actual=makeActual(parseWorkspaceSSHAddress,document)
    const root = new Actual()
    const calls=[], warnings=[], focus=[], dialogs=[], responses=[]
    const terminal={matches:x=>x==='textarea.xterm-helper-textarea',closest:()=>null}
    const other={matches:()=>false,closest:()=>null}
    let visible=true
    const form={contains:e=>e===editor,getClientRects:()=>visible?[{}]:[]}
    const editor={isConnected:true,getClientRects:()=>visible?[{}]:[],closest:()=>form,matches:()=>false,focus:()=>{focus.push('input');document.activeElement=editor}}
    const activeTab={emitFocused:()=>{focus.push('terminal');document.activeElement=terminal}}
    root.app={activeTab,_activeTab:activeTab};root.currentConnectionTab={}
    let windowFocused
    installWindowFocus.call(root.app,{windowFocused$:{subscribe:f=>windowFocused=f}},document)
    root.workspaceAddressInput={nativeElement:editor}
    const setVisible=v=>visible=v
    root.showWorkbench=true;root.workspaceFocusLayout=false;root.workspaceAddressEditing=false
    root.hasProtocol=type=>type==='ssh'
    root.config={store:{commandBlacklist:[],ssh:{verifyHostKeys:true}},save:()=>{throw Error('must not save')}}
    root.translate={instant:(s,v)=>v?.address?s.replace('{address}',v.address):s}
    root.platform={showMessageBox:async options=>{dialogs.push(options);const response=responses.shift();return typeof response==='function'?response():{response:response??1}}}
    root.profiles={launchProfile:async p=>{calls.push(p)}}
    root.logger={warn:m=>warnings.push(m)}
    root.workspaceAddressButton={nativeElement:{focus:()=>focus.push('button')}}
    return {root,calls,warnings,focus,dialogs,responses,document,terminal,other,editor,form,setVisible,windowFocused:()=>windowFocused()}
}
function event(fields={}){
    let prevented=0,stopped=0
    return { ...fields, preventDefault(){prevented++},stopPropagation(){stopped++}, get prevented(){return prevented},get stopped(){return stopped}}
}
const delay=()=>new Promise(r=>setTimeout(r,1))

test('strict address parser honors DNS/IPv4 SSH host and default port with normalized explicit port',()=>{
    assert.deepEqual(parseWorkspaceSSHAddress(' host.example '),{type:'ssh',name:'ssh://host.example:22',options:{host:'host.example',port:22}})
    assert.deepEqual(parseWorkspaceSSHAddress('SSH://192.168.0.1:2222'),{type:'ssh',name:'ssh://192.168.0.1:2222',options:{host:'192.168.0.1',port:2222}})
    assert.equal(parseWorkspaceSSHAddress('localhost:65535')?.options.port,65535)
    assert.equal(parseWorkspaceSSHAddress('localhost:1')?.options.port,1)
})

test('bracketed IPv6 is canonical and port is unambiguous; credentials and scopes are not parsed',()=>{
    assert.deepEqual(parseWorkspaceSSHAddress('ssh://[2001:0DB8:0:0:0:0:0:0001]:2222'), {type:'ssh',name:'ssh://[2001:db8::1]:2222',options:{host:'2001:db8::1',port:2222}})
    assert.deepEqual(parseWorkspaceSSHAddress('[::1]'), {type:'ssh',name:'ssh://[::1]:22',options:{host:'::1',port:22}})
    assert.deepEqual(parseWorkspaceSSHAddress('[::ffff:192.0.2.1]:65535'), {type:'ssh',name:'ssh://[::ffff:c000:201]:65535',options:{host:'::ffff:c000:201',port:65535}})
    assert.equal(parseWorkspaceSSHAddress('ssh://2001:db8::1:2222'),null)
})

test('reject unsafe or ambiguous inputs before provider, history, credentials, or network',()=>{
    for(const input of ['', ' ', 'ssh://', 'http://host','telnet://host','serial://COM6','ssh://user:password@host',
        'user@host','host/path','host?cmd=x','host#fragment','host\\evil','host%2Ftest','host\nother','ho st',
        'host:0','host:65536','host:','host:-2','host:abc','host:1e4','::1','[::1','[xxx]:22','[::1]abc','ssh://[::1%25eth0]','ssh://[::1]:0','ssh://[::1]:65536','ssh://[::1]:','ssh://[::1]/','ssh://[::1]@host','ssh://[::1]#fragment','ssh://[::1]\n','ssh://[1::2::3]','ssh://[12345::1]','ssh://[fe80::1%eth0]',
        '192.168.0.256','127.1','0127.0.0.1','127.0.0.1.','0x7f000001','0x7f.1','2130706433',
        '\nssh://host','ssh://host\r','\tssh://host','ssh://host\x7f','ssh://host\x85','a..b','-host','host-','a'.repeat(64)+'.local','a'.repeat(301)]){
        assert.equal(parseWorkspaceSSHAddress(input),null,input)
    }
})

test('draft typing, plain navigation, Esc and cancel have no launch/save and do not leak unsafe values',async()=>{
    const {root,calls,focus,warnings,dialogs}=fixture()
    root.beginWorkspaceAddressEdit();await delay();assert.equal(root.workspaceAddressEditing,true);assert.deepEqual(focus,['input'])
    root.workspaceAddressDraft='ssh://secret:password@host'
    const arrow=event({key:'ArrowLeft'});root.workspaceAddressKeydown(arrow);assert.equal(arrow.stopped,1);assert.equal(arrow.prevented,0)
    const esc=event({key:'Escape'});root.workspaceAddressKeydown(esc);await delay()
    assert.equal(esc.prevented,1);assert.equal(esc.stopped,1);assert.equal(root.workspaceAddressEditing,false);assert.equal(root.workspaceAddressDraft,'')
    assert.deepEqual(focus,['input','button']);assert.deepEqual(calls,[]);assert.deepEqual(warnings,[]);assert.deepEqual(dialogs,[])
    root.beginWorkspaceAddressEdit();root.workspaceAddressDraft='user:password@host';await root.submitWorkspaceAddress(event());assert.equal(root.workspaceAddressError,true);assert.equal(root.workspaceAddressDraft,'')
    assert.deepEqual(calls,[]);assert.deepEqual(warnings,[]);assert.deepEqual(dialogs,[])
})

test('confirmation discloses ordinary SSH defaults/credentials/history and only approved default-cancel submit launches once',async()=>{
    const {root,calls,dialogs,responses}=fixture();root.beginWorkspaceAddressEdit();root.workspaceAddressDraft='ssh://127.0.0.1:2222'
    let approve
    responses.push(()=>new Promise(r=>approve=r))
    const e=event();const pending=root.submitWorkspaceAddress(e)
    await root.submitWorkspaceAddress(event())
    assert.equal(e.prevented,1);assert.equal(e.stopped,1)
    assert.deepEqual(calls,[]);assert.equal(dialogs.length,1)
    const d=dialogs[0]
    assert.match(d.message,/ssh:\/\/127\.0\.0\.1:2222/)
    for(const term of ['SSH defaults','saved credentials','proxy','jump host','login scripts','port forwarding','reuse','Recent sessions','tab recovery','Host key verification'])assert.ok(d.detail.includes(term),term)
    assert.deepEqual(d.buttons,['Connect','Cancel']);assert.equal(d.defaultId,1);assert.equal(d.cancelId,1)
    approve({response:0});await pending
    assert.deepEqual(calls,[{type:'ssh',name:'ssh://127.0.0.1:2222',options:{host:'127.0.0.1',port:2222}}]);assert.equal(root.workspaceAddressEditing,false);assert.equal(root.workspaceAddressDraft,'')
    for(const block of [()=>root.showWorkbench=false,()=>root.workspaceFocusLayout=true,()=>root.hasProtocol=()=>false,()=>root.config.store.commandBlacklist=['core:profile-selector']]){
        const was=root.showWorkbench;block();root.workspaceAddressEditing=true;root.workspaceAddressDraft='host:2222';await root.submitWorkspaceAddress(event());assert.equal(calls.length,1)
        root.showWorkbench=was;root.workspaceFocusLayout=false;root.hasProtocol=()=>true;root.config.store.commandBlacklist=[]
    }
    assert.equal(dialogs.length,1)
})

test('Cancel is no connection or save; disabled or changed host-key verification blocks before launch without changing config',async()=>{
    const {root,calls,dialogs,responses}=fixture();root.beginWorkspaceAddressEdit();root.workspaceAddressDraft='host.example'
    await root.submitWorkspaceAddress(event())
    assert.deepEqual(calls,[]);assert.equal(root.workspaceAddressEditing,true);assert.equal(root.workspaceAddressDraft,'ssh://host.example:22')
    assert.equal(dialogs[0].defaultId,1)
    root.config.store.ssh.verifyHostKeys=false
    await root.submitWorkspaceAddress(event())
    assert.deepEqual(calls,[]);assert.match(dialogs[1].message,/requires SSH host key verification/)
    assert.deepEqual(root.config.store.ssh,{verifyHostKeys:false})
    root.config.store.ssh.verifyHostKeys=true
    responses.push(()=>{root.config.store.ssh.verifyHostKeys=false;return {response:0}})
    await root.submitWorkspaceAddress(event());assert.deepEqual(calls,[])
    assert.deepEqual(root.config.store.ssh,{verifyHostKeys:false})
    // A stale confirmation cannot launch after the editor's address changes.
    root.config.store.ssh.verifyHostKeys=true
    responses.push(()=>{root.workspaceAddressDraft='other.example';return {response:0}})
    await root.submitWorkspaceAddress(event());assert.deepEqual(calls,[])
    assert.equal(root.workspaceAddressDraft,'other.example')
})

test('native Cancel, disabled host-key warning and dialog failure restore the same editor after terminal refocus',async()=>{
    for(const kind of ['cancel','host-key-off','failure']){
        const f=fixture(),{root,calls,focus,dialogs,responses,document,editor,terminal,warnings}=f
        root.beginWorkspaceAddressEdit();await delay();focus.splice(0)
        root.workspaceAddressDraft='host.example'
        if(kind==='host-key-off')root.config.store.ssh.verifyHostKeys=false
        responses.push(()=>{document.activeElement=terminal;if(kind==='failure')throw Error('native dialog failed');return {response:1}})
        await root.submitWorkspaceAddress(event())
        assert.deepEqual(calls,[]);assert.equal(root.workspaceAddressEditing,true);assert.equal(document.activeElement,editor)
        assert.deepEqual(focus,['input']);assert.equal(dialogs.length,1)
        assert.equal(warnings.length,kind==='failure'?1:0)
        f.windowFocused();assert.deepEqual(focus,['input'],'late window-reacquire must not override focused address editor')
        root.workspaceAddressKeydown(event({key:'Escape'}));await delay();assert.equal(root.workspaceAddressEditing,false)
    }
})

test('restoration rejects stale draft, hidden/recreated editor, switched tab or pane and separately focused control; success stays with terminal',async()=>{
    for(const mutate of [
        f=>{f.root.workspaceAddressDraft='another.example'},
        f=>{f.root.workspaceAddressEditing=false},
        f=>{f.root.workspaceFocusLayout=true},
        f=>{f.root.app.activeTab={}},
        f=>{f.root.currentConnectionTab={}},
        f=>{f.setVisible(false)},
        f=>{f.editor.isConnected=false},
        f=>{f.root.workspaceAddressInput={nativeElement:{}}},
        f=>{f.document.activeElement=f.other},
    ]){
        const f=fixture();f.root.beginWorkspaceAddressEdit();await delay();f.focus.splice(0);f.root.workspaceAddressDraft='host.example'
        f.responses.push(()=>{f.document.activeElement=f.terminal;mutate(f);return {response:1}})
        await f.root.submitWorkspaceAddress(event());assert.deepEqual(f.focus,[]);assert.deepEqual(f.calls,[])
    }
    const f=fixture();f.root.beginWorkspaceAddressEdit();await delay();f.focus.splice(0);f.root.workspaceAddressDraft='host.example'
    f.responses.push(()=>{f.document.activeElement=f.terminal;return {response:0}})
    await f.root.submitWorkspaceAddress(event());assert.equal(f.calls.length,1);assert.deepEqual(f.focus,[]);assert.equal(f.document.activeElement,f.terminal)
})

test('window-focus hook preserves only a visible focused address form; terminal/tab/profile/other modal focus keeps original dispatch',()=>{
    const f=fixture();f.document.activeElement=f.editor;f.windowFocused()
    assert.deepEqual(f.focus,[])
    f.setVisible(false);f.windowFocused();assert.deepEqual(f.focus,['terminal'])
    f.setVisible(true);f.document.activeElement=f.terminal;f.windowFocused()
    f.document.activeElement=f.other;f.windowFocused()
    f.document.activeElement=f.document.body;f.document.body.closest=()=>null;f.windowFocused()
    assert.deepEqual(f.focus,['terminal','terminal','terminal','terminal'])
})

test('actual deferred xterm focus callback cannot steal visible address input/button focus, and ordinary terminal/overlay/modal behavior remains',()=>{
    const tree=ts.createSourceFile('xtermFrontend.ts',read('../../tabby-terminal/src/frontends/xtermFrontend.ts'),ts.ScriptTarget.Latest,true)
    const cls=tree.statements.find(x=>ts.isClassDeclaration(x)&&x.name?.text==='XTermFrontend')
    const method=cls.members.find(x=>x.name?.getText(tree)==='focus').getText(tree)
    const callbacks=[], focusCalls=[], pickerNodes=[]
    let navigatorNode=null
    const document={activeElement:null,
        querySelectorAll:selector=>{assert.equal(selector,'selector-modal .terminal-picker-cancel, quickbar-command-editor, windterm-session-import-modal');return pickerNodes},
        querySelector:selector=>{assert.equal(selector,'workspace-session-navigator-modal');return navigatorNode}}
    class HTMLElement {
        constructor({address=null,modal=null,formControl=false,importLauncher=null}={}){Object.assign(this,{address,modal,formControl,importLauncher})}
        closest(s){return s==='.workspace-address-form'?this.address:s==='ngb-modal-window'?this.modal:s==='.windterm-import-launcher'?this.importLauncher:null}
        matches(s){return s==='input, textarea, select'&&this.formControl}
    }
    const Actual=new Function('document','HTMLElement','setTimeout','getComputedStyle',ts.transpileModule('class Actual{'+method+'} return Actual',{compilerOptions:{target:ts.ScriptTarget.ES2016}}).outputText)(document,HTMLElement,fn=>callbacks.push(fn),node=>({visibility:node.visibility}))
    const f=new Actual(),terminal=new HTMLElement(),overlay=new HTMLElement({formControl:true}),other=new HTMLElement({formControl:true})
    f.element={parentElement:{contains:e=>e===overlay}}
    f.xterm={textarea:terminal,focus:()=>focusCalls.push('terminal')}
    const visible={getClientRects:()=>[{}]},hidden={getClientRects:()=>[]}
    const run=active=>{document.activeElement=null;f.focus();document.activeElement=active;callbacks.shift()()}
    // Queue the actual source callback first, then restore the address focus.
    for(const formControl of [true,false])run(new HTMLElement({address:visible,formControl}))
    run(new HTMLElement({modal:{},formControl:true}));run(overlay)
    assert.deepEqual(focusCalls,[])
    run(terminal);run(other);run(new HTMLElement({address:hidden,formControl:true}));run(null)
    assert.deepEqual(focusCalls,['terminal','terminal','terminal','terminal'])
    // Current production guard must not steal focus while the actual Picker
    // control is visible, even when activeElement is the body/terminal.
    pickerNodes.push({visibility:'visible',getClientRects:()=>[{}]})
    run(null);run(terminal)
    assert.deepEqual(focusCalls,['terminal','terminal','terminal','terminal'])
    pickerNodes[0].visibility='hidden';run(terminal)
    pickerNodes[0].visibility='visible';pickerNodes[0].getClientRects=()=>[];run(null)
    assert.deepEqual(focusCalls,['terminal','terminal','terminal','terminal','terminal','terminal'])
    // The combined selector also includes the new direct QuickBar editor.
    pickerNodes.push({visibility:'visible',getClientRects:()=>[{}]})
    run(terminal);run(null);assert.equal(focusCalls.length,6)
    pickerNodes[1].visibility='hidden';run(terminal);assert.equal(focusCalls.length,7)
    // Separate visible Navigator owns terminal focus even when activeElement
    // is the xterm/body; hidden or unmounted Navigator keeps ordinary focus.
    navigatorNode={visibility:'visible',getClientRects:()=>[{}]}
    run(terminal);run(null);assert.equal(focusCalls.length,7)
    navigatorNode.visibility='hidden';run(null);assert.equal(focusCalls.length,8)
    navigatorNode={visibility:'visible',getClientRects:()=>[]};run(terminal);assert.equal(focusCalls.length,9)
    navigatorNode=null;run(null);assert.equal(focusCalls.length,10)
    // A visible migration modal owns body and terminal focus just like Picker;
    // hidden/unmounted migration and the import launcher's visible control differ.
    pickerNodes.push({visibility:'visible',getClientRects:()=>[{}]})
    run(null);run(terminal);assert.equal(focusCalls.length,10)
    pickerNodes[2].visibility='hidden';run(terminal);assert.equal(focusCalls.length,11)
    pickerNodes[2].visibility='visible';pickerNodes[2].getClientRects=()=>[];run(null);assert.equal(focusCalls.length,12)
    run(new HTMLElement({importLauncher:visible}));assert.equal(focusCalls.length,12)
    run(new HTMLElement({importLauncher:hidden}));assert.equal(focusCalls.length,13)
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
    assert.match(raw,/bracketed IPv6/)
    assert.match(source,/using current SSH settings/)
    assert.match(source,/verifyHostKeys !== true/)
    assert.doesNotMatch(source,/HostListener\([^\n]*key(?:up|down)[^\n]*\).*workspaceAddress/)
    const css=sass.compileString(read('../src/components/appRoot.component.scss')).css
    assert.match(css,/\.workspace-address-form/)
})
