const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')

class Event {
    listeners = new Set()
    subscribe(fn) {
        this.listeners.add(fn)
        return { unsubscribe: () => this.listeners.delete(fn) }
    }
    emit(value) { for (const fn of [...this.listeners]) fn(value) }
}
class Tab {
    constructor(name) {
        this.name = name
        this.session = { open: true, closed$: new Event() }
        this.sessionChanged$ = new Event()
        this.destroyed$ = new Event()
        this.writes = []
    }
    selectSession(session) {
        this.session = session
        this.sessionChanged$.emit(session)
    }
    sendInput(text) { this.writes.push({ text, session: this.session }) }
}
class SplitTab {
    constructor(focused) { this.focused=focused;this.children=[focused] }
    focusChanged$=new Event()
    tabRemoved$=new Event()
    destroyed$=new Event()
    getFocusedTab(){return this.focused}
    getAllTabs(){return this.children}
    focus(tab){this.focused=tab;this.focusChanged$.emit(tab)}
}
class CLIHandler {}
const escaped = []
const stubs = {
    'shell-quote': { quote: values => { escaped.push(values); return 'QUOTED:' + values[0] } },
    '@angular/core': { Injectable: () => x => x },
    'tabby-core': { CLIHandler, SplitTabComponent:SplitTab },
    './api/baseTerminalTab.component': { BaseTerminalTabComponent: Tab },
}
const source = readFileSync(resolve(__dirname,'../src/cli.ts'),'utf8')
const { outputText, diagnostics } = ts.transpileModule(source, {
    compilerOptions:{ module: ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,experimentalDecorators:true,esModuleInterop:true },
    reportDiagnostics:true,
})
assert.deepEqual(diagnostics?.filter(x=>x.category===ts.DiagnosticCategory.Error)??[],[])
const moduleStub={exports:{}}
new Function('require','module','exports',outputText)(name=>{
    assert.ok(Object.hasOwn(stubs,name),'Unexpected dependency '+name)
    return stubs[name]
},moduleStub,moduleStub.exports)
const { TerminalCLIHandler } = moduleStub.exports

function fixture(initial = true){
    let resolveDialog,rejectDialog
    const dialog=new Promise((r,j)=>{resolveDialog=r;rejectDialog=j})
    const a=new Tab('A'),b=new Tab('B'),prompts=[],front=[]
    const originalSession=a.session
    const app={activeTab:initial?a:null,activeTabChange$:new Event()}
    const h=new TerminalCLIHandler(app,{bringToFront:()=>front.push(true)},
        {showMessageBox: async opts=>{prompts.push(opts);return dialog}}, {instant:(s,values)=>s.replace(/\{([^}]+)\}/g,(_,name)=>String(values?.[name]))})
    return {
        h,a,b,app,prompts,front,resolveDialog,rejectDialog,
        select(tab){app.activeTab=tab;app.activeTabChange$.emit(tab)},
        assertReleased(){
            assert.equal(app.activeTabChange$.listeners.size,0)
            assert.equal(a.sessionChanged$.listeners.size,0)
            assert.equal(a.destroyed$.listeners.size,0)
            assert.equal(originalSession.closed$.listeners.size,0)
        },
    }
}
const command=(text='synthetic',escape=false)=>({argv:{_:['paste'],text,escape}})

test('CLI default is Cancel; explicit approved text and shell-quote behavior are unchanged',async()=>{
    for(const escape of [false,true]){
        const f=fixture(),session=f.a.session
        const pending=f.h.handle(command('a b',escape))
        assert.deepEqual(f.prompts[0].buttons,['Paste','Cancel'])
        assert.equal(f.prompts[0].defaultId,1)
        assert.equal(f.prompts[0].cancelId,1)
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[{text:escape?'QUOTED:a b':'a b',session}])
        assert.deepEqual(f.b.writes,[])
        assert.deepEqual(f.front,[true])
        f.assertReleased()
    }
    assert.deepEqual(escaped.at(-1),['a b'])
})
test('CLI explicit Cancel, OS dismiss/unexpected reply and native rejection send nothing',async()=>{
    for(const response of [{response:1},{response:-1},{response:2},{response:'0'},{},null,undefined]){
        const f=fixture(),pending=f.h.handle(command())
        f.resolveDialog(response)
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.front,[])
        f.assertReleased()
    }
    const f=fixture(),pending=f.h.handle(command())
    f.rejectDialog(Error('fixture dialog failed'))
    assert.equal(await pending,true)
    assert.deepEqual(f.a.writes,[])
    f.assertReleased()
})
test('CLI approval cannot redirect into a different active tab, even if it switches away and back',async()=>{
    for(const switchBack of [false,true]){
        const f=fixture(),pending=f.h.handle(command())
        f.select(f.b)
        if(switchBack)f.select(f.a)
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.b.writes,[])
        assert.deepEqual(f.front,[])
        f.assertReleased()
    }
})
test('CLI approval cannot send to a replacement session, including detach and reattach of same object',async()=>{
    for(const restore of [false,true]){
        const f=fixture(),original=f.a.session,pending=f.h.handle(command())
        f.a.selectSession(null)
        f.a.selectSession(restore?original:{open:true})
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.front,[])
        f.assertReleased()
    }
})
test('CLI final synchronous identity check and destroyed/session closed guards refuse obsolete target',async()=>{
    for(const change of ['tab','session','closed','destroyed','closed-reopened']){
        const f=fixture(),pending=f.h.handle(command())
        if(change==='tab')f.app.activeTab=f.b
        if(change==='session')f.a.session={open:true}
        if(change==='closed')f.a.session.open=false
        if(change==='destroyed')f.a.destroyed$.emit()
        if(change==='closed-reopened'){
            f.a.session.open=false;f.a.session.closed$.emit();f.a.session.open=true
        }
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.b.writes,[])
        assert.deepEqual(f.front,[])
        f.assertReleased()
    }
})
test('CLI can still explicitly approve the same already-selected session after it becomes open',async()=>{
    const f=fixture(),session=f.a.session
    session.open=false
    const pending=f.h.handle(command())
    session.open=true
    f.resolveDialog({response:0})
    assert.equal(await pending,true)
    assert.deepEqual(f.a.writes,[{text:'synthetic',session}])
    f.assertReleased()
})
test('CLI non-paste commands remain unhandled, and no terminal/session cannot redirect later',async()=>{
    const f=fixture(false)
    assert.equal(await f.h.handle({argv:{_:['unrelated']}}),false)
    // Pre-resolve to avoid a hanging old-implementation negative test.
    f.resolveDialog({response:0})
    assert.equal(await f.h.handle(command()),true)
    assert.deepEqual(f.prompts,[])
    f.select(f.a)
    f.a.selectSession(null)
    assert.equal(await f.h.handle(command()),true)
    assert.deepEqual(f.a.writes,[])
    f.assertReleased()
})

function splitFixture(){
    const f=fixture()
    const sibling=new Tab('sibling')
    const root=new SplitTab(f.a), other=new SplitTab(f.b)
    root.children.push(sibling)
    f.app.activeTab=root
    const assertReleased=()=>{
        f.assertReleased()
        assert.equal(root.focusChanged$.listeners.size,0)
        assert.equal(root.tabRemoved$.listeners.size,0)
        assert.equal(root.destroyed$.listeners.size,0)
    }
    return {...f,root,other,sibling,assertReleased}
}

test('actual workspace wraps individual terminals: CLI confirms the focused terminal inside the active SplitTab',async()=>{
    for(const response of [0,1]){
        const f=splitFixture(),session=f.a.session
        const pending=f.h.handle(command('synthetic pane'))
        assert.deepEqual(f.prompts[0]?.buttons,['Paste','Cancel'])
        assert.equal(f.prompts[0]?.defaultId,1)
        f.resolveDialog({response})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,response===0?[{text:'synthetic pane',session}]:[])
        assert.deepEqual(f.sibling.writes,[])
        assert.deepEqual(f.b.writes,[])
        f.assertReleased()
    }
})
test('switching focus within the same split invalidates a pending CLI paste, even if restored',async()=>{
    for(const restore of [false,true]){
        const f=splitFixture(),pending=f.h.handle(command())
        assert.equal(f.prompts.length,1)
        f.root.focus(f.sibling)
        if(restore)f.root.focus(f.a)
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.sibling.writes,[])
        assert.deepEqual(f.b.writes,[])
        f.assertReleased()
    }
})
test('switching the outer split tab invalidates a pending paste even if returning to the old outer tab',async()=>{
    for(const restore of [false,true]){
        const f=splitFixture(),pending=f.h.handle(command())
        assert.equal(f.prompts.length,1)
        f.select(f.other)
        if(restore)f.select(f.root)
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.b.writes,[])
        f.assertReleased()
    }
})
test('removal or destruction of the original split pane cannot be bypassed by restoring the same focus',async()=>{
    for(const action of ['paneRemove','rootDestroy','paneDestroy','sessionClosed']){
        const f=splitFixture(),pending=f.h.handle(command())
        assert.equal(f.prompts.length,1)
        if(action==='paneRemove')f.root.tabRemoved$.emit(f.a)
        if(action==='rootDestroy')f.root.destroyed$.emit()
        if(action==='paneDestroy')f.a.destroyed$.emit()
        if(action==='sessionClosed'){f.a.session.closed$.emit();f.a.session.open=true}
        f.root.focus(f.a)
        f.resolveDialog({response:0})
        assert.equal(await pending,true)
        assert.deepEqual(f.a.writes,[])
        assert.deepEqual(f.sibling.writes,[])
        f.assertReleased()
    }
})
test('final synchronous focused-pane identity and nonterminal focus fail closed',async()=>{
    const f=splitFixture(),pending=f.h.handle(command())
    assert.equal(f.prompts.length,1)
    f.root.focused=f.sibling // final identity must catch even a missed change notification
    f.resolveDialog({response:0})
    assert.equal(await pending,true)
    assert.deepEqual(f.a.writes,[])
    assert.deepEqual(f.sibling.writes,[])
    f.assertReleased()
    const detached=splitFixture(), detachedPending=detached.h.handle(command())
    detached.root.children=[detached.sibling] // replacing pane before asynchronous focus update
    detached.resolveDialog({response:0})
    assert.equal(await detachedPending,true)
    assert.deepEqual(detached.a.writes,[])
    detached.assertReleased()
    const noPane=splitFixture()
    noPane.root.focused=null
    noPane.resolveDialog({response:0})
    assert.equal(await noPane.h.handle(command()),true)
    noPane.root.focus(noPane.a)
    assert.deepEqual(noPane.prompts,[])
    assert.deepEqual(noPane.a.writes,[])
    noPane.assertReleased()
})

test('CLI refuses a read-only pane and a stale prompt after lock/unlock',async()=>{
    const a=fixture();a.a.logBrowseMode=true
    assert.equal(await a.h.handle(command()),true);assert.deepEqual(a.prompts,[]);assert.deepEqual(a.a.writes,[])
    const b=fixture();b.a.inputSafetyGeneration=5;const pending=b.h.handle(command())
    b.a.logBrowseMode=true;b.a.inputSafetyGeneration++;b.a.logBrowseMode=false;b.a.inputSafetyGeneration++
    b.resolveDialog({response:0});assert.equal(await pending,true);assert.deepEqual(b.a.writes,[]);assert.deepEqual(b.front,[]);b.assertReleased()
})


test('CLI control-byte preview is escaped and exact approved raw or quoted text only reaches original target',async()=>{
    const payload='literal\\text\x03\x1b[31m\r\n\t\x7f\x9b'
    const detail='literal\\\\text\\x03\\x1b[31m\\x0d\\x0a\\x09\\x7f\\x9b'
    for(const escape of [false,true]){
        for(const response of [0,1]){
            const f=fixture(),session=f.a.session,pending=f.h.handle(command(payload,escape))
            assert.equal(f.prompts[0].message,'Paste text containing control characters?')
            assert.equal(f.prompts[0].detail,(escape?'QUOTED:':'')+detail)
            assert.equal(f.prompts[0].defaultId,1)
            assert.equal(f.prompts[0].cancelId,1)
            assert.deepEqual(f.a.writes,[])
            f.resolveDialog({response:response})
            assert.equal(await pending,true)
            assert.deepEqual(f.a.writes,response===0?[{text:(escape?'QUOTED:':'')+payload,session}]:[])
            assert.deepEqual(f.b.writes,[])
            f.assertReleased()
        }
    }
    const stale=splitFixture(),pending=stale.h.handle(command(payload))
    stale.root.focus(stale.sibling);stale.root.focus(stale.a)
    stale.resolveDialog({response:0});await pending
    assert.deepEqual(stale.a.writes,[]);assert.deepEqual(stale.sibling.writes,[])
    stale.assertReleased()
})

test('CLI long preview states exact omitted UTF-8 bytes and never splits a surrogate pair',async()=>{
    for(const prefix of ['x'.repeat(999),'\x03'+'x'.repeat(998)]){
        const text=prefix+'🙂尾'
        const f=fixture(),session=f.a.session,pending=f.h.handle(command(text))
        assert.match(f.prompts[0].detail,/7 UTF-8 bytes omitted[.] The entire text will be pasted[.]/)
        assert.ok(f.prompts[0].detail.endsWith(prefix.replace('\x03','\\x03')))
        assert.ok(!f.prompts[0].detail.includes('�'))
        assert.deepEqual(f.a.writes,[])
        f.resolveDialog({response:0});await pending
        assert.deepEqual(f.a.writes,[{text,session}])
        f.assertReleased()
    }
    const ordinary=fixture(),pending=ordinary.h.handle(command('simple'))
    assert.equal(ordinary.prompts[0].message,'Paste "simple"?')
    assert.equal(ordinary.prompts[0].detail,undefined)
    ordinary.resolveDialog({response:1});await pending;ordinary.assertReleased()
    const missing=fixture()
    assert.equal(await missing.h.handle({argv:{_:['paste']}}),true)
    assert.deepEqual(missing.prompts,[]);assert.deepEqual(missing.a.writes,[])
})
