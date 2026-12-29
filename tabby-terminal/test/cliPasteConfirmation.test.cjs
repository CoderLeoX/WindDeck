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
class CLIHandler {}
const escaped = []
const stubs = {
    'shell-quote': { quote: values => { escaped.push(values); return 'QUOTED:' + values[0] } },
    '@angular/core': { Injectable: () => x => x },
    'tabby-core': { CLIHandler },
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
        {showMessageBox: async opts=>{prompts.push(opts);return dialog}}, {instant:s=>s})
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
