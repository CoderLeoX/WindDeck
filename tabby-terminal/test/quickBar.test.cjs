const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')

function loadTS (path, dependencies = {}) {
    const src = readFileSync(resolve(__dirname, path), 'utf8')
    const compile = ts.transpileModule(src, {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true, esModuleInterop: true },
        reportDiagnostics: true,
    })
    assert.deepEqual(compile.diagnostics?.filter(x => x.category === ts.DiagnosticCategory.Error) ?? [], [])
    const module = { exports: {} }
    new Function('module', 'exports', 'require', compile.outputText)(module, module.exports, key => {
        assert.ok(Object.hasOwn(dependencies, key), 'Unexpected dependency: ' + key)
        return dependencies[key]
    })
    return module.exports
}
const api = loadTS('../src/quickCommands.ts')
const { normalizeQuickCommands, captureQuickCommandTarget, quickCommandTargetLabel, formatSerialQuickCommandEndpoint, formatSSHQuickCommandEndpoint } = api
class Event {
    listeners = new Set()
    subscribe (fn) { this.listeners.add(fn); return { unsubscribe: () => this.listeners.delete(fn) } }
    emit () { for (const fn of this.listeners) fn() }
}
class Tab {
    constructor (name) {
        this.profile = { type: 'ssh', name }
        this.displayTitle = name
        this.session = { open: true }
        this.canSendQuickCommand = true
        this.quickCommandEndpoint = formatSSHQuickCommandEndpoint(name.toLowerCase() + '.invalid', 22)
        this.sent = []
        this.blurred$ = new Event()
        this.sessionChanged$ = new Event()
        this.destroyed$ = new Event()
    }
    sendInput (value) { this.sent.push(value) }
}
class Split {
    constructor (tab) { this.focused = tab; this.tabs = [tab]; tab.topmostParent = this }
    getFocusedTab () { return this.focused }
    getAllTabs () { return this.tabs }
}
const decorator = () => () => {}
const { TerminalToolbarComponent } = loadTS('../src/components/terminalToolbar.component.ts', {
    '@angular/core': { Component: decorator, HostListener: decorator, Input: decorator },
    'tabby-core': { SplitTabComponent: Split },
    '../api/baseTerminalTab.component': { BaseTerminalTabComponent: Tab },
    '../quickCommands': api,
})
const groups = [
    { title: 'Read-only', commands: [{ title: 'First', text: 'echo TEST' }, { title: 'Second', text: 'echo NEXT', appendCR: true }] },
    { title: 'Storage', commands: [{ title: 'Literal', text: 'echo ${TEST}' }] },
]
const q = normalizeQuickCommands(groups)
function setup (selected = 0) {
    const a = new Tab('A'), b = new Tab('B')
    const app = { activeTab: a, tabs: [a,b], activeTabChange$: new Event() }
    const config = { changed$: new Event(), store: { terminal: { quickCommands: groups } } }
    const ui = { choices: null, confirmation: null, selectCalls: 0, confirmCalls: 0, notices: [], errors: [] }
    const selector = { active: false, show: async (name, choices) => { ui.selectCalls++; ui.choices = { name, choices }; return choices[selected]?.result } }
    const platform = { showMessageBox: async options => { ui.confirmCalls++; ui.confirmation = options; return { response: 1 } } }
    const toolbar = new TerminalToolbarComponent(app, config, selector, platform, { instant: x => x }, { notice: x => ui.notices.push(x), error: x => ui.errors.push(x) })
    toolbar.tab = a
    return { a, b, app, config, ui, selector, platform, toolbar }
}
function actualGetter (path, name, Base = class {}) {
    const filename = resolve(__dirname, path)
    const ast = ts.createSourceFile(filename, readFileSync(filename,'utf8'), ts.ScriptTarget.Latest, true)
    let accessor
    function visit (node) {
        if (ts.isGetAccessorDeclaration(node) && node.name.getText(ast) === name) accessor = node
        ts.forEachChild(node, visit)
    }
    visit(ast)
    assert.ok(accessor, 'missing actual getter: '+name)
    const source = 'class Actual extends Base { '+accessor.getText(ast)+' }; return Actual'
    const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
    return new Function('Base','formatSerialQuickCommandEndpoint',code)(Base,formatSerialQuickCommandEndpoint)
}
test('empty/malformed settings fail closed; grouping and order preserved', () => {
    for(const x of [null,undefined,true,'bad',{},Array(33).fill(groups[0])]) assert.deepEqual(normalizeQuickCommands(x),[])
    assert.deepEqual(q.map(x=>[x.group,x.title,x.appendCR]),[['Read-only','First',false],['Read-only','Second',true],['Storage','Literal',false]])
    for(const text of ['a\nb','a\rb','\x1b[5n','\x85','x\u202ey',' '.repeat(3),'x'.repeat(1025)])
        assert.deepEqual(normalizeQuickCommands([{title:'G',commands:[{title:'bad',text}]}]),[])
    assert.deepEqual(normalizeQuickCommands([{title:'G',commands:[{title:'bad',text:'test',appendCR:'true'}]}]),[])
    assert.equal(quickCommandTargetLabel('ssh','host\u202e','a\x1bb\n'),'ssh: host  — a b ')
})
test('strict confirmation, no side effect from capture, one shot and no retry', () => {
    const a=new Tab('A'),b=new Tab('B')
    const gate=captureQuickCommandTarget(a,()=>a)
    assert.deepEqual(a.sent,[])
    assert.equal(gate.send(q[0],'true'),false)
    assert.equal(gate.send(q[0],false),false)
    assert.equal(gate.send({text:'bad\r\n',appendCR:true},true),false)
    assert.equal(gate.send(q[0],true),true)
    assert.equal(gate.send(q[0],true),false)
    assert.deepEqual(a.sent,['echo TEST']);assert.deepEqual(b.sent,[])
})
test('active pane, same session open and transport required',()=>{
    const a=new Tab('A'), b=new Tab('B');let active=b
    assert.equal(captureQuickCommandTarget(a,()=>active),null)
    for(const change of [()=>{active=b},()=>{a.session={open:true}},()=>{a.session.open=false},()=>{a.canSendQuickCommand=false}]){
        active=a;a.session={open:true};a.canSendQuickCommand=true
        const gate=captureQuickCommandTarget(a,()=>active)
        change();assert.equal(gate.send(q[0],true),false)
    }
    assert.deepEqual(a.sent,[]);assert.deepEqual(b.sent,[])
})
test('actual toolbar group selector, default cancel and target label; no Enter unless explicitly configured',async()=>{
    const x=setup()
    await x.toolbar.openQuickBar()
    assert.equal(x.ui.choices.name,'QuickBar: Tab 1 — ssh: A — A — SSH configured destination at shell creation: a.invalid:22')
    assert.deepEqual(x.ui.choices.choices.map(x=>x.group),['Read-only','Read-only','Storage'])
    assert.deepEqual(x.ui.confirmation.buttons,['Cancel','Send'])
    assert.equal(x.ui.confirmation.defaultId,0); assert.equal(x.ui.confirmation.cancelId,0)
    assert.match(x.ui.confirmation.detail,/echo TEST/)
    assert.deepEqual(x.a.sent,['echo TEST']);assert.deepEqual(x.b.sent,[])
    const y=setup(1);await y.toolbar.openQuickBar();assert.deepEqual(y.a.sent,['echo NEXT\r'])
    assert.equal(y.ui.confirmation.message,'Send command and Enter?')
    const z=setup(2);await z.toolbar.openQuickBar();assert.deepEqual(z.a.sent,['echo ${TEST}'])
})
test('cancel, dismissal, empty group config and selected foreign object never send',async()=>{
    const x=setup();x.selector.show=async()=>{throw Error('cancel')};await x.toolbar.openQuickBar();assert.equal(x.ui.confirmCalls,0);assert.deepEqual(x.a.sent,[])
    const y=setup();y.platform.showMessageBox=async()=>({response:0});await y.toolbar.openQuickBar();assert.deepEqual(y.a.sent,[])
    const z=setup();z.config.store.terminal.quickCommands=[];await z.toolbar.openQuickBar();assert.equal(z.ui.selectCalls,0)
    const w=setup();w.selector.show=async()=>({...q[0]});await w.toolbar.openQuickBar();assert.equal(w.ui.confirmCalls,0)
})
test('async selection and confirmation target changes, current split pane, disconnect and mode transition',async()=>{
    const x=setup();x.selector.show=async(_n,choices)=>{x.app.activeTab=x.b;return choices[0].result};await x.toolbar.openQuickBar();assert.equal(x.ui.confirmCalls,0)
    for(const change of [y=>{y.app.activeTab=y.b},y=>{y.a.session={open:true}},y=>{y.a.session.open=false},y=>{y.a.canSendQuickCommand=false}]){
        const y=setup();y.platform.showMessageBox=async()=>{change(y);return {response:1}};await y.toolbar.openQuickBar();assert.deepEqual(y.a.sent,[]);assert.deepEqual(y.b.sent,[])
    }
    const z=setup();const split=new Split(z.a);split.tabs.push(z.b);z.b.topmostParent=split;z.app.activeTab=split;z.app.tabs=[split]
    z.platform.showMessageBox=async(opts)=>{assert.match(opts.detail,/Tab 1, pane 1/);split.focused=z.b;return {response:1}}
    await z.toolbar.openQuickBar();assert.deepEqual(z.a.sent,[]);assert.deepEqual(z.b.sent,[])
})
test('away/back, pane blur, session restart and destroyed events permanently invalidate and unsubscribe',async()=>{
    for(const event of [x=>{x.app.activeTab=x.b;x.app.activeTabChange$.emit();x.app.activeTab=x.a;x.app.activeTabChange$.emit()},x=>x.a.blurred$.emit(),x=>x.a.sessionChanged$.emit(),x=>x.a.destroyed$.emit()]){
        const x=setup();x.platform.showMessageBox=async()=>{event(x);return {response:1}};await x.toolbar.openQuickBar()
        assert.deepEqual(x.a.sent,[]);assert.deepEqual(x.b.sent,[]);assert.equal(x.ui.notices.length,1)
        for(const e of [x.app.activeTabChange$,x.a.blurred$,x.a.sessionChanged$,x.a.destroyed$])assert.equal(e.listeners.size,0)
    }
})
test('reentrant clicks and synchronous input failure do not duplicate or leak text',async()=>{
    const x=setup();let finish
    x.selector.show=(_n,opts)=>new Promise(resolve=>{finish=()=>resolve(opts[0].result)})
    const first=x.toolbar.openQuickBar();await x.toolbar.openQuickBar();finish();await first;assert.deepEqual(x.a.sent,['echo TEST'])
    const y=setup();y.a.sendInput=text=>{y.a.sent.push(text);throw Error('partial write secret')};await y.toolbar.openQuickBar()
    assert.deepEqual(y.a.sent,['echo TEST']);assert.deepEqual(y.ui.errors,['QuickBar could not complete the terminal input.'])
})
test('actual toolbar Pug and Angular parser gate',async()=>{
    const pug=require('pug'),{parseTemplate}=await import(require.resolve('@angular/compiler'))
    const html=pug.render(readFileSync(resolve(__dirname,'../src/components/terminalToolbar.component.pug'),'utf8'))
    assert.deepEqual(parseTemplate(html,'toolbar.html').errors??[],[])
    assert.match(html,/\(click\)="openQuickBar\(\)"/);assert.match(html,/\[disabled\]="!quickBarAvailable"/)
})
test('automatic ZMODEM is not registered; real middleware passes unsolicited markers through without TX', async () => {
    // Inspect the actual Angular module, not a hand-written provider list.
    const index = readFileSync(resolve(__dirname, '../src/index.ts'), 'utf8')
    const ast = ts.createSourceFile('index.ts', index, ts.ScriptTarget.Latest, true)
    const sources = ast.statements.filter(ts.isImportDeclaration).map(x => x.moduleSpecifier.text)
    assert.ok(!sources.includes('./features/zmodem'))
    let providers
    function visit (node) {
        if (ts.isPropertyAssignment(node) && node.name.getText(ast) === 'providers' && ts.isArrayLiteralExpression(node.initializer)) {
            providers = node.initializer.elements.filter(ts.isObjectLiteralExpression).filter(x => x.properties.some(p => ts.isPropertyAssignment(p) && p.name.getText(ast) === 'provide' && p.initializer.getText(ast) === 'TerminalDecorator'))
        }
        ts.forEachChild(node, visit)
    }
    visit(ast)
    assert.deepEqual(providers.map(x => x.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(ast) === 'useClass').initializer.getText(ast)), ['DebugDecorator'])

    const rxjs = require('rxjs')
    class SubscriptionContainer {
        subscriptions = []
        subscribe (observable, fn) { this.subscriptions.push(observable.subscribe(fn)) }
        cancelAll () { this.subscriptions.splice(0).forEach(x => x.unsubscribe()) }
    }
    const middleware = loadTS('../src/api/middleware.ts', { rxjs, 'tabby-core': { SubscriptionContainer } })
    const osc = loadTS('../src/middleware/oscProcessing.ts', { rxjs, os: require('os'), '../api/middleware': middleware })
    const { BaseSession } = loadTS('../src/session.ts', { rxjs, './api/middleware': middleware, './middleware/oscProcessing': osc, './middleware/loginScriptProcessing': { LoginScriptProcessor: class { constructor () { throw new Error('Unexpected login scripts') } } } })
    class Session extends BaseSession {
        sent = []
        write (data) { this.sent.push(Buffer.from(data)) }
        receive (data) { this.emitOutput(data) }
        async gracefullyKillProcess () {}
    }
    // ZMODEM initial header-shaped bytes, split/repeated, followed by a C
    // (the old detector's downgrade path), then ordinary output.
    const marker = Buffer.from('2a2a184230303030303030303030303030300d0a11', 'hex')
    const chunks = [marker.subarray(0, 3), marker.subarray(3), Buffer.from('C'), marker, Buffer.from('shell prompt\r\n')]
    for (const route of ['SSH', 'serial']) {
        const session = new Session({ info () {}, warn () {} })
        const output = []
        session.binaryOutput$.subscribe(data => output.push(Buffer.from(data)))
        session.open = true
        // Initial data, foreground live data, and repeat detection must have
        // no hidden consumer and must leave local terminal input available.
        session.receive(chunks[0]); session.releaseInitialDataBuffer()
        for (const bytes of chunks.slice(1)) session.receive(bytes)
        assert.deepEqual(Buffer.concat(output), Buffer.concat(chunks), route)
        assert.deepEqual(session.sent, [], route)
        assert.equal(session.middleware.blocksQuickCommands, false, route)
        const input = Buffer.from('local user input\r')
        session.feedFromTerminal(input)
        assert.deepEqual(session.sent, [input], route)
        await session.destroy()
    }
})
test('actual base gate and serial native/transfer/baud/recovery/close guards',()=>{
    const A=actualGetter('../src/api/baseTerminalTab.component.ts','canSendQuickCommand')
    const x=new A();x.profile={type:'ssh'};x.session={open:true,middleware:{blocksQuickCommands:false}};x.quickCommandEndpoint='SSH configured destination at shell creation: test.invalid:22'
    assert.equal(x.canSendQuickCommand,true)
    x.profile.type='telnet';assert.equal(x.canSendQuickCommand,false);x.profile.type='serial'
    x.alternateScreenActive=true;assert.equal(x.canSendQuickCommand,false);x.alternateScreenActive=false
    x.session.middleware.blocksQuickCommands=true;assert.equal(x.canSendQuickCommand,false);x.session.middleware.blocksQuickCommands=false
    x.session.open=false;assert.equal(x.canSendQuickCommand,false);x.session=null;assert.equal(x.canSendQuickCommand,false)
    const S=actualGetter('../../tabby-serial/src/api.ts','ordinaryInputAvailable')
    const s=new S();s.xmodem={blocksOrdinaryInput:false};s.open=true;s.serial={isOpen:true}
    s.profile={options:{inputMode:null,inputNewlines:null,outputMode:null,scripts:[]}};s.streamProcessor={blocksQuickCommands:false};s.xmodemUnsafeTerminalMode=false
    assert.equal(s.ordinaryInputAvailable,true)
    for(const k of ['closingRequested','baudOperation']) {s[k]=true;assert.equal(s.ordinaryInputAvailable,false);s[k]=false}
    s.serial.isOpen=false;assert.equal(s.ordinaryInputAvailable,false);s.serial.isOpen=true
    s.xmodem.blocksOrdinaryInput=true;assert.equal(s.ordinaryInputAvailable,false);s.xmodem.blocksOrdinaryInput=false
    class Base{get canSendQuickCommand(){return true}}
    const T=actualGetter('../../tabby-serial/src/components/serialTab.component.ts','canSendQuickCommand',Base);const t=new T();t.session=s
    assert.equal(t.canSendQuickCommand,true)
    for(const k of ['tabClosing','changingBaud','xmodemBusy','recovering','recoveryOperation']) {t[k]=true;assert.equal(t.canSendQuickCommand,false);t[k]=false}
})

test('endpoint formatting exposes only valid open port or configured SSH destination; changed or unknown endpoint blocks send', async () => {
    assert.equal(formatSerialQuickCommandEndpoint('COM47'), 'Serial open port: COM47')
    assert.equal(formatSerialQuickCommandEndpoint('/dev/ttyUSB0'), 'Serial open port: /dev/ttyUSB0')
    assert.equal(formatSerialQuickCommandEndpoint('COM6\nspoof'), null)
    assert.equal(formatSSHQuickCommandEndpoint('example.invalid', undefined), 'SSH configured destination at shell creation: example.invalid:22')
    assert.equal(formatSSHQuickCommandEndpoint('2001:db8::1', 2222), 'SSH configured destination at shell creation: [2001:db8::1]:2222')
    for (const host of ['user:token@example.invalid', 'ssh://host', 'host\nother', 'host name']) assert.equal(formatSSHQuickCommandEndpoint(host,22),null)
    assert.equal(formatSSHQuickCommandEndpoint('host',65536),null)
    const x = setup()
    x.platform.showMessageBox = async (options) => { assert.match(options.detail,/configured destination at shell creation: a\.invalid:22/); x.a.quickCommandEndpoint='SSH configured destination at shell creation: b.invalid:22'; return {response:1} }
    await x.toolbar.openQuickBar()
    assert.deepEqual(x.a.sent,[])
    const orphan = new Tab('X'); orphan.quickCommandEndpoint=null
    assert.equal(captureQuickCommandTarget(orphan,()=>orphan),null)
})
test('serial current profile replacement and initial scripts/readline gate cannot be bypassed', () => {
    const ActualSession = actualGetter('../../tabby-serial/src/api.ts','ordinaryInputAvailable')
    const s = new ActualSession()
    s.xmodem={blocksOrdinaryInput:false}; s.open=true; s.serial={isOpen:true}
    s.profile={options:{inputMode:null,inputNewlines:null,outputMode:null,scripts:[]}}; s.streamProcessor={blocksQuickCommands:false}; s.xmodemUnsafeTerminalMode=false
    assert.equal(s.ordinaryInputAvailable,true)
    for (const [key, value] of [['inputMode','readline'],['inputMode','readline-hex'],['inputMode','local-echo'],['inputNewlines','crlf'],['outputMode','hex'],['scripts',[{}]],['scripts','bad']]) {
        const original=s.profile.options[key]; s.profile.options[key]=value
        assert.equal(s.ordinaryInputAvailable,false,key)
        s.profile.options[key]=original
    }
    s.streamProcessor.blocksQuickCommands=true
    assert.equal(s.ordinaryInputAvailable,false)
    s.streamProcessor.blocksQuickCommands=false
    s.xmodemUnsafeTerminalMode=true
    assert.equal(s.ordinaryInputAvailable,false)
})
test('actual SSH shell and tab QuickBar guard excludes login scripts and interactive authentication', () => {
    const Shell=actualGetter('../../tabby-ssh/src/session/shell.ts','quickCommandInputAvailable')
    const s=new Shell(); s.open=true; s.quickCommandScriptsInitiallyEmpty=true; s.profile={options:{scripts:[]}}
    assert.equal(s.quickCommandInputAvailable,true)
    s.quickCommandScriptsInitiallyEmpty=false; assert.equal(s.quickCommandInputAvailable,false)
    s.quickCommandScriptsInitiallyEmpty=true; s.profile.options.scripts=[{}]; assert.equal(s.quickCommandInputAvailable,false)
    s.profile.options.scripts=[]
    class Base { get canSendQuickCommand () { return true } }
    const T=actualGetter('../../tabby-ssh/src/components/sshTab.component.ts','canSendQuickCommand',Base)
    const t=new T(); t.session=s
    assert.equal(t.canSendQuickCommand,true)
    t.activeKIPrompt={}; assert.equal(t.canSendQuickCommand,false)
})
test('actual serial stream demonstrates ordinary HEX conversion and readline buffering, QuickBar raw-only gate prevents both', () => {
    class Middleware {
        constructor () {
            this.sent=[]
            this.outputToSession={next:data=>this.sent.push(Buffer.from(data))}
            this.outputToTerminal={next:()=>{}}
            this.outputToTerminal$={pipe:()=>({subscribe:()=>{}})}
        }
        close () {}
    }
    const { TerminalStreamProcessor }=loadTS('../src/middleware/streamProcessing.ts',{
        hexer:()=>'', 'buffer-replace':x=>x, 'ansi-colors':{},
        binstring:(value)=>Buffer.from(value,'hex'),
        rxjs:{interval:()=>{},debounce:()=>()=>{}},
        stream:require('node:stream'),readline:require('node:readline'),
        '../api/middleware':{SessionMiddleware:Middleware},
    })
    const opts=mode=>({inputMode:mode,inputNewlines:null,outputMode:null,outputNewlines:null})
    const command={group:'G',title:'test',text:'03 04',appendCR:true}
    const mk=processor=>{
        const tab = new Tab('Serial')
        tab.quickCommandEndpoint=formatSerialQuickCommandEndpoint('COMTEST')
        Object.defineProperty(tab,'canSendQuickCommand',{get:()=>!processor.blocksQuickCommands})
        tab.sendInput=text=>processor.feedFromTerminal(Buffer.from(text))
        return tab
    }
    const direct=new TerminalStreamProcessor(opts('readline-hex')); direct.start()
    try {
        direct.feedFromTerminal(Buffer.from('03 04\r'))
        assert.deepEqual(Buffer.concat(direct.sent),Buffer.from([3,4]),'legacy manual HEX mode conversion still works')
        const before=direct.sent.length, tab=mk(direct)
        assert.equal(captureQuickCommandTarget(tab,()=>tab),null,'QuickBar cannot enter HEX input')
        assert.equal(direct.sent.length,before)
    } finally { direct.close() }
    const hex=new TerminalStreamProcessor(opts('readline-hex')); hex.start()
    try {
        const tab=mk(hex)
        assert.equal(captureQuickCommandTarget(tab,()=>tab),null)
        assert.deepEqual(hex.sent,[],'QuickBar sends zero bytes of 03 04 in HEX mode')
    } finally { hex.close() }
    const mutable=opts(null), raw=new TerminalStreamProcessor(mutable); raw.start()
    try {
        const tab=mk(raw); let gate=captureQuickCommandTarget(tab,()=>tab)
        assert.equal(gate.send(command,true),true)
        assert.deepEqual(Buffer.concat(raw.sent),Buffer.from('03 04\r'),'raw mode preserves ASCII and optional CR')
        const count=raw.sent.length; gate=captureQuickCommandTarget(tab,()=>tab)
        mutable.inputMode='readline'
        raw.feedFromTerminal(Buffer.from('existing '))
        assert.equal(gate.send(command,true),false)
        mutable.inputMode=null
        assert.equal(captureQuickCommandTarget(tab,()=>tab),null,'initial raw session tainted by prior readline buffer remains blocked')
        assert.equal(raw.sent.length,count,'no buffered-prefix merge or generated binary')
        mutable.inputMode='readline'
        raw.feedFromTerminal(Buffer.from('manual\r'))
        assert.equal(Buffer.concat(raw.sent.slice(count)).toString(),'existing manual\n','normal keyboard behavior is unchanged')
    } finally { raw.close() }
})
test('actual native serial target is the opened stream path, never edited saved profile port', () => {
    const T=actualGetter('../../tabby-serial/src/components/serialTab.component.ts','quickCommandEndpoint')
    const t=new T()
    t.profile={options:{port:'COM99'}}
    t.session={serial:{isOpen:true,path:'COM47'}}
    assert.equal(t.quickCommandEndpoint,'Serial open port: COM47')
    t.profile.options.port='COM88'
    assert.equal(t.quickCommandEndpoint,'Serial open port: COM47')
    t.session.serial.path='COM85';assert.equal(t.quickCommandEndpoint,'Serial open port: COM85')
    t.session.serial.isOpen=false;assert.equal(t.quickCommandEndpoint,null)
})
test('SSH shell captures authenticated connection configured destination without reading credentials',()=>{
    class BaseSession {
        middleware={push(){}}
        setLoginScriptsOptions(){}
    }
    const {SSHShellSession}=loadTS('../../tabby-ssh/src/session/shell.ts',{
        rxjs:{Subject:class{}},'strip-ansi':x=>x,'@angular/core':{},'tabby-core':{LogService:class{}},
        'tabby-terminal':{BaseSession,UTF8SplitterMiddleware:class{},InputProcessor:class{},formatSSHQuickCommandEndpoint},
        './shellChannel':{},'./shellReceive':{},russh:{}
    })
    const safeOptions={host:'synthetic.invalid',port:2222,scripts:[],input:{}}
    for(const key of ['password','privateKeys','user','auth']) Object.defineProperty(safeOptions,key,{get(){throw Error('auth material read')}})
    const ssh={profile:{options:safeOptions},serviceMessage$:{subscribe(){}}}
    const session=new SSHShellSession({get:()=>({create:()=>({})})},ssh,{options:safeOptions})
    assert.equal(session.quickCommandEndpoint,'SSH configured destination at shell creation: synthetic.invalid:2222')
    safeOptions.host='changed.invalid';safeOptions.port=22
    assert.equal(session.quickCommandEndpoint,'SSH configured destination at shell creation: synthetic.invalid:2222')
    session.open=true;assert.equal(session.quickCommandInputAvailable,true)
})
test('production middleware stack propagates dynamic blockers without changing input behavior',()=>{
    class Subject {
        next(){};complete(){}
    }
    class SubscriptionContainer{subscribe(){};cancelAll(){}}
    const {SessionMiddleware,SessionMiddlewareStack}=loadTS('../src/api/middleware.ts',{rxjs:{Subject},'tabby-core':{SubscriptionContainer}})
    const stack=new SessionMiddlewareStack()
    assert.equal(stack.blocksQuickCommands,false)
    class Dynamic extends SessionMiddleware {blocked=false;get blocksQuickCommands(){return this.blocked}}
    const m=new Dynamic();stack.push(m);assert.equal(stack.blocksQuickCommands,false)
    m.blocked=true;assert.equal(stack.blocksQuickCommands,true)
    m.blocked=false;assert.equal(stack.blocksQuickCommands,false)
    m.blocked=true;stack.remove(m);assert.equal(stack.blocksQuickCommands,false)
})

test('strict editor snapshot keeps empty groups, detaches drafts and rejects unsafe or future entries', () => {
    const parse = api.parseEditableQuickCommandGroups
    const original = [{title:'Empty',commands:[]},{title:'Storage',commands:[{title:'Read',text:'cat /proc/meminfo'}]}]
    const draft = parse(original)
    assert.deepEqual(draft,[{title:'Empty',commands:[]},{title:'Storage',commands:[{title:'Read',text:'cat /proc/meminfo',appendCR:false}]}])
    draft[1].commands[0].text='new'
    assert.equal(original[1].commands[0].text,'cat /proc/meminfo')
    for(const value of [null,{},[{title:'',commands:[]}],[{title:'G',commands:[{title:'C',text:'a\nb'}]}],[{title:'G',commands:[{title:'C',text:'a',appendCR:'true'}]}],[{title:'G',commands:[],future:'x'}],Array(33).fill(original[0])]) {
        assert.equal(parse(value),null)
    }
    assert.equal(parse([{title:'G',commands:[{title:'C',text:'a',encoding:'hex'}]}]),null)
})

test('persistent grouped panel calls actual toolbar only at explicit active target', async () => {
    class Provider {}
    const { TerminalWorkspaceQuickBar } = loadTS('../src/services/workspaceQuickBar.service.ts', {
        '@angular/core': { Injectable: decorator },
        'tabby-core': { WorkspaceQuickBarProvider: Provider, SplitTabComponent: Split },
        '../api/baseTerminalTab.component': { BaseTerminalTabComponent: Tab },
        '../quickCommands': api, '@ng-bootstrap/ng-bootstrap':{}, '../components/quickBarCommandEditorModal.component':{},
    })
    const x = setup()
    x.toolbar.ngOnInit()
    const panel = new TerminalWorkspaceQuickBar(x.app,x.config)
    assert.deepEqual(panel.groups.map(g=>[g.title,g.commands.map(c=>c.title)]),[['Read-only',['First','Second']],['Storage',['Literal']]])
    assert.match(panel.target,/Tab 1.*a.invalid/)
    assert.equal(panel.available,true)
    await panel.activate(panel.groups[0].commands[1])
    assert.equal(x.ui.selectCalls,0)
    assert.equal(x.ui.confirmCalls,1)
    assert.deepEqual(x.a.sent,['echo NEXT\r'])
    assert.deepEqual(x.b.sent,[])
    x.app.activeTab=x.b
    assert.equal(panel.available,false)
    assert.equal(panel.target,null)
    await panel.activate(q[0])
    assert.equal(x.ui.confirmCalls,1)
    x.toolbar.ngOnDestroy()
    assert.equal(x.a.workspaceQuickBarCommand,undefined)
})

test('direct saved button retains confirmation and fail-closed configuration/endpoint/focus changes', async () => {
    const x=setup()
    x.platform.showMessageBox=async()=>({response:0})
    await x.toolbar.openQuickBar(q[0]);assert.deepEqual(x.a.sent,[])
    await x.toolbar.openQuickBar({...q[0],text:'different'})
    assert.deepEqual(x.a.sent,[])
    for(const change of [
        y=>{y.config.store.terminal.quickCommands=[]},
        y=>{y.app.activeTab=y.b},
        y=>{y.a.session={open:true}},
        y=>{y.a.canSendQuickCommand=false},
        y=>{y.a.blurred$.emit()},
        y=>{y.a.quickCommandEndpoint='SSH configured destination at shell creation: other.invalid:22'},
    ]){
        const y=setup()
        y.platform.showMessageBox=async()=>{change(y);return {response:1}}
        await y.toolbar.openQuickBar(q[0])
        assert.deepEqual(y.a.sent,[]);assert.deepEqual(y.b.sent,[])
    }
    const z=setup()
    z.a.profile.type='serial';z.a.quickCommandEndpoint='Serial open port: COM47'
    await z.toolbar.openQuickBar(q[1])
    assert.match(z.ui.confirmation.detail,/COM47/)
    assert.deepEqual(z.a.sent,['echo NEXT\r'])
})

test('real editor component: add/group/edit/remove, explicit save takes detached valid snapshot', () => {
    const { QuickBarEditorModalComponent } = loadTS('../src/components/quickBarEditorModal.component.ts', {
        '@angular/core': { Component: decorator },
        '../quickCommands': api,
    })
    const saved=[]
    const editor=new QuickBarEditorModalComponent({close:x=>saved.push(x)})
    editor.addGroup()
    assert.equal(editor.valid,false)
    editor.save();assert.deepEqual(saved,[])
    editor.groups[0].title='Read only'
    editor.addCommand(editor.groups[0])
    const action=editor.groups[0].commands[0]
    action.title='Check';action.text='echo CHECK';action.appendCR=true
    assert.equal(editor.valid,true)
    editor.save()
    assert.deepEqual(saved,[[{title:'Read only',commands:[{title:'Check',text:'echo CHECK',appendCR:true}]}]])
    action.text='changed'
    assert.equal(saved[0][0].commands[0].text,'echo CHECK')
    editor.removeCommand(editor.groups[0],0)
    editor.removeGroup(0)
    assert.equal(editor.groups.length,0)
})

test('actual QuickBar panel and editor Pug compile with Angular bindings', async () => {
    const pug=require('pug'),{parseTemplate}=await import(require.resolve('@angular/compiler'))
    const rootPath=resolve(__dirname,'../../tabby-core/src/components/appRoot.component.pug')
    const rootHtml=pug.render(readFileSync(rootPath,'utf8'),{require:p=>readFileSync(resolve(rootPath,'..',p),'utf8')})
    assert.deepEqual(parseTemplate(rootHtml,'root.html').errors??[],[])
    assert.match(rootHtml,/workspace-quickbar-panel/)
    assert.match(rootHtml,/activateQuickBarItem\(item\)/)
    assert.match(rootHtml,/terminal:manage-quickbar/)
    const editorHtml=pug.render(readFileSync(resolve(__dirname,'../src/components/quickBarEditorModal.component.pug'),'utf8'))
    assert.deepEqual(parseTemplate(editorHtml,'editor.html').errors??[],[])
    assert.match(editorHtml,/command.appendCR/)
    assert.match(editorHtml,/command.text/)
    assert.match(editorHtml,/\(click\)="save\(\)"/)
})

test('actual management command persists only confirmed validated detached data, including empty groups', async () => {
    const { TerminalCommandProvider } = loadTS('../src/commands.ts', {
        '@angular/core': { Injectable: decorator, Inject: decorator, Optional: decorator },
        'slugify': x=>x,
        'uuid': {v4:()=>''},
        'tabby-core': { CommandProvider:class{}, CommandLocation:{}, SplitTabComponent:Split },
        './api/connectableTerminalTab.component': { ConnectableTerminalTabComponent:Tab },
        './api/baseTerminalTab.component': { BaseTerminalTabComponent:Tab },
        './api/contextMenuProvider': { TerminalContextMenuItemProvider:class{} },
        './components/quickBarEditorModal.component': { QuickBarEditorModalComponent:class{} },
        './quickCommands':api,
    })
    const config={store:{terminal:{quickCommands:[{title:'G',commands:[{title:'C',text:'echo ORIGINAL'}]}]}},saves:0,async save(){this.saves++}}
    const notices=[];const notifications={notice:x=>notices.push(x),error:x=>notices.push(x)}
    let decision
    const modal={open(){const ref={componentInstance:{}};ref.result=Promise.resolve().then(()=>decision(ref.componentInstance));return ref}}
    const commands=new TerminalCommandProvider(config,modal,notifications,{instant:x=>x},null,null,null)
    const manage=(await commands.provide({})).find(c=>c.id==='terminal:manage-quickbar')
    assert.ok(manage)
    decision=instance=>{instance.groups[0].commands[0].text='changed';return null}
    await manage.run();assert.equal(config.saves,0);assert.equal(config.store.terminal.quickCommands[0].commands[0].text,'echo ORIGINAL')
    decision=instance=>{instance.groups[0].commands[0].text='echo SAVED';instance.groups.push({title:'Empty',commands:[]});return instance.groups}
    await manage.run();assert.equal(config.saves,1);assert.equal(config.store.terminal.quickCommands[0].commands[0].text,'echo SAVED')
    assert.deepEqual(config.store.terminal.quickCommands[1],{title:'Empty',commands:[]})
    decision=instance=>{config.store.terminal.quickCommands=[{title:'Concurrent',commands:[]}];return instance.groups}
    await manage.run();assert.equal(config.saves,1);assert.equal(config.store.terminal.quickCommands[0].title,'Concurrent')
    assert.ok(notices.some(x=>x.includes('changed while editing')))
    config.store.terminal.quickCommands=[{title:'G',commands:[],future:true}]
    await manage.run();assert.equal(config.saves,1);assert.ok(notices.some(x=>x.includes('unsupported')))
    // Exercise imported groups through the actual management command, not just editor state.
    const { QuickBarEditorModalComponent }=loadTS('../src/components/quickBarEditorModal.component.ts',{
        '@angular/core':{Component:decorator},'@ng-bootstrap/ng-bootstrap':{},'../quickCommands':api,
    })
    config.store.terminal.quickCommands=[{title:'Initial',commands:[]}]
    const imported=api.serializeQuickBarGroupTransfer({title:'Portable',commands:[{title:'Ctrl+C',text:'\\x03',appendCR:false,escaped:true}]})
    decision=instance=>{
        let result=null
        const editor=new QuickBarEditorModalComponent({close:x=>{result=x}})
        editor.groups=instance.groups;editor.importText=imported;editor.importGroup()
        assert.equal(editor.groups.length,2)
        return result
    }
    await manage.run();assert.equal(config.saves,1);assert.equal(config.store.terminal.quickCommands.length,1)
    decision=instance=>{
        let result=null
        const editor=new QuickBarEditorModalComponent({close:x=>{result=x}})
        editor.groups=instance.groups;editor.importText=imported;editor.importGroup();editor.save()
        return result
    }
    await manage.run();assert.equal(config.saves,2)
    const restart=api.parseEditableQuickCommandGroups(JSON.parse(JSON.stringify(config.store.terminal.quickCommands)))
    assert.equal(restart[1].title,'Portable')
    assert.equal(api.quickCommandPayload(api.normalizeQuickCommands(restart)[0]),String.fromCharCode(3))

})

test('QuickBar captured command refuses stale lock/unlock generation',()=>{
    const tab=new Tab('A');tab.inputSafetyGeneration=2
    const target=captureQuickCommandTarget(tab,()=>tab);assert.ok(target)
    tab.inputSafetyGeneration++;tab.canSendQuickCommand=false
    tab.inputSafetyGeneration++;tab.canSendQuickCommand=true
    assert.equal(target.send(q[0],true),false);assert.deepEqual(tab.sent,[])
})

test('opt-in escape decoding preserves legacy literals, restricts ASCII escapes, and previews controls without raw bytes', () => {
    const text = String.raw`abc\r\n\t\e\x03\x00\x7f\\z`
    const literal = normalizeQuickCommands([{title:'G',commands:[{title:'C',text}]}])[0]
    assert.equal(api.quickCommandPayload(literal),text)
    const escaped = normalizeQuickCommands([{title:'G',commands:[{title:'C',text,escaped:true,appendCR:true}]}])[0]
    assert.deepEqual(Buffer.from(api.quickCommandPayload(escaped)),Buffer.from([97,98,99,13,10,9,27,3,0,127,92,122,13]))
    assert.match(api.quickCommandPreview(escaped),/Escaped input/)
    assert.equal(/[\x00-\x1f\x7f]/.test(api.quickCommandPreview(escaped)),false)
    assert.equal(api.matchingQuickCommand([literal],escaped),undefined)
    for(const invalid of [String.raw`\x80`,String.raw`\xff`,String.raw`\x1`,String.raw`\q`,'a'+String.fromCharCode(92)]) {
        const cfg=[{title:'G',commands:[{title:'C',text:invalid,escaped:true}]}]
        assert.deepEqual(normalizeQuickCommands(cfg),[])
        assert.equal(api.parseEditableQuickCommandGroups(cfg),null)
    }
})

test('actual toolbar and panel confirm explicit control bytes, stale mode cannot reinterpret, and default Cancel sends nothing',async()=>{
    const x=setup()
    x.config.store.terminal.quickCommands=[{title:'G',commands:[{title:'Stop',text:String.raw`\x03`,escaped:true}]}]
    const cmd=x.toolbar.quickCommands[0]
    x.platform.showMessageBox=async opts=>{
        assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0)
        assert.match(opts.message,/escape sequence/)
        assert.match(opts.detail,/a.invalid:22/)
        assert.match(opts.detail,/\\u0003/)
        assert.equal(opts.detail.includes(String.fromCharCode(3)),false)
        return {response:0}
    }
    await x.toolbar.openQuickBar(cmd);assert.deepEqual(x.a.sent,[])
    x.platform.showMessageBox=async()=>{x.config.store.terminal.quickCommands[0].commands[0].escaped=false;return {response:1}}
    await x.toolbar.openQuickBar(cmd);assert.deepEqual(x.a.sent,[])
    x.config.store.terminal.quickCommands[0].commands[0].escaped=true
    x.platform.showMessageBox=async()=>({response:1})
    await x.toolbar.openQuickBar(cmd);assert.deepEqual(x.a.sent,[String.fromCharCode(3)]);assert.deepEqual(x.b.sent,[])
})

test('editor reorders detached command and group objects using bounded up/down controls',()=>{
    const { QuickBarEditorModalComponent }=loadTS('../src/components/quickBarEditorModal.component.ts',{
        '@angular/core':{Component:decorator}, '../quickCommands':api
    })
    const saved=[]
    const editor=new QuickBarEditorModalComponent({close:x=>saved.push(x)})
    editor.groups=api.parseEditableQuickCommandGroups(groups)
    editor.moveGroup(0,-1);editor.moveGroup(-1,1);editor.moveGroup(0,1)
    assert.equal(editor.groups[0].title,'Storage')
    editor.moveCommand(editor.groups[1],0,1);editor.moveCommand(editor.groups[1],1,1)
    assert.equal(editor.groups[1].commands[0].title,'Second')
    editor.save();assert.equal(saved[0][1].commands[0].title,'Second')
    assert.equal(groups[0].commands[0].title,'First')
})

test('WindTerm-documented ASCII aliases remain opt-in and decode exactly; no high-bit meta/unicode escapes',()=>{
    const make=(text,escaped=true)=>({group:'G',title:'C',text,appendCR:false,escaped})
    for (const [text,expected] of [[String.raw`\003`,3],[String.raw`\x03`,3],[String.raw`\u0003`,3],[String.raw`\cc`,3],[String.raw`\c-C`,3],[String.raw`\c@`,0],[String.raw`\c?`,127],[String.raw`\0`,0],[String.raw`\a`,7],[String.raw`\b`,8],[String.raw`\v`,11],[String.raw`\f`,12],[String.raw`\177`,127],[String.raw`\u007f`,127]]) {
       assert.deepEqual(Buffer.from(api.quickCommandPayload(make(text))),Buffer.from([expected]),text)
       const {escaped,...literal}=make(text)
       assert.equal(api.quickCommandPayload(literal),text)
       assert.equal(/[\x00-\x1f\x7f]/.test(api.quickCommandPreview(make(text))),false)
    }
    // Three-digit octal outranks standalone NUL. Fixed-width escapes consume
    // exactly their declared width; escaped backslash cannot open a second escape.
    for (const [text,expected] of [[String.raw`\000A`,[0,65]],[String.raw`\0A`,[0,65]],[String.raw`\0034`,[3,52]],[String.raw`\x03ff`,[3,102,102]],[String.raw`\u00034`,[3,52]],[String.raw`\\003`,[92,48,48,51]],[String.raw`\c-[`,[27]],[String.raw`\c-?`,[127]]]) {
        assert.deepEqual(Buffer.from(api.quickCommandPayload(make(text))),Buffer.from(expected),text)
    }
    for (const text of [String.raw`\08`,String.raw`\01`,String.raw`\200`,String.raw`\u0080`,String.raw`\u004`,String.raw`\c-0`,String.raw`\c-`,String.raw`\m-a`]) assert.equal(api.quickCommandPayload(make(text)),null,text)
})

test('group single/all filter is presentation only, stale hidden click rejects and removed group resets filter', async()=>{
    class Provider {}
    const {TerminalWorkspaceQuickBar}=loadTS('../src/services/workspaceQuickBar.service.ts',{
        '@angular/core':{Injectable:decorator},'tabby-core':{WorkspaceQuickBarProvider:Provider,SplitTabComponent:Split},
        '../api/baseTerminalTab.component':{BaseTerminalTabComponent:Tab},'../quickCommands':api, '@ng-bootstrap/ng-bootstrap':{}, '../components/quickBarCommandEditorModal.component':{}
    })
    const x=setup(); x.toolbar.ngOnInit()
    const panel=new TerminalWorkspaceQuickBar(x.app,x.config)
    const stale=panel.groups[0].commands[0]
    panel.selectGroup('Storage')
    assert.equal(panel.selectedGroup,'Storage')
    assert.deepEqual(panel.visibleGroups.map(g=>g.title),['Storage'])
    assert.ok(panel.available);assert.equal(x.ui.confirmCalls,0);assert.deepEqual(x.a.sent,[])
    await panel.activate(stale);assert.equal(x.ui.confirmCalls,0)
    await panel.activate(panel.visibleGroups[0].commands[0])
    assert.deepEqual(x.a.sent,['echo ${TEST}']);assert.deepEqual(x.b.sent,[])
    x.config.store.terminal.quickCommands=[groups[0]];x.config.changed$.emit()
    assert.equal(panel.selectedGroup,null);assert.deepEqual(panel.visibleGroups.map(g=>g.title),['Read-only'])
    x.config.store.terminal.quickCommands=groups;x.config.changed$.emit()
    assert.equal(panel.selectedGroup,null);assert.equal(panel.visibleGroups.length,2)
    panel.selectGroup('missing');assert.equal(panel.selectedGroup,null)
})

test('escaped preview and UTF8 transport agree; reject isolated surrogates without reinterpreting legacy literals',async()=>{
    for(const text of ['a\ud800','\udc00a','\ud800\ud800','x\udc00\ud800','\ud800x\udc00']){
        const item={group:'G',title:'C',text,appendCR:false,escaped:true}
        const cfg=[{title:'G',commands:[{title:'C',text,escaped:true}]}]
        assert.equal(api.quickCommandPayload(item),null)
        assert.deepEqual(normalizeQuickCommands(cfg),[])
        assert.equal(api.parseEditableQuickCommandGroups(cfg),null)
        const tab=new Tab('A'),target=captureQuickCommandTarget(tab,()=>tab)
        assert.equal(target.send(item,true),false);assert.deepEqual(tab.sent,[])
        const {escaped,...literal}=item
        assert.equal(api.quickCommandPayload(literal),text,'legacy literal behavior stays unchanged')
    }
    const text='命令😀'+String.raw`\c-c\0\r`+'é'
    const item={group:'G',title:'C',text,appendCR:true,escaped:true}
    const preview=api.quickCommandPreview(item)
    const decoded=JSON.parse(preview.slice(preview.indexOf('"')))
    const expected=Buffer.concat([Buffer.from('命令😀'),Buffer.from([3,0,13]),Buffer.from('é'),Buffer.from([13])])
    assert.deepEqual(Buffer.from(decoded,'utf8'),expected)
    assert.deepEqual(Buffer.from(api.quickCommandPayload(item),'utf8'),expected)
    const x=setup();x.config.store.terminal.quickCommands=[{title:'G',commands:[{title:'C',text,escaped:true,appendCR:true}]}]
    x.platform.showMessageBox=async opts=>{assert.ok(opts.detail.includes(preview));assert.equal(opts.detail.includes('\x03'),false);return {response:1}}
    await x.toolbar.openQuickBar(x.toolbar.quickCommands[0])
    assert.deepEqual(Buffer.from(x.a.sent[0],'utf8'),expected);assert.deepEqual(x.b.sent,[])
})

test('portable group schema is bounded, deterministic and data-only; invalid content fails closed', () => {
    const group={title:'生产调试 😀',commands:[
        {title:'Control',text:'\\x03',appendCR:false,escaped:true},
        {title:'Literal',text:'\\x03',appendCR:true},
    ]}
    const text=api.serializeQuickBarGroupTransfer(group)
    assert.deepEqual(api.parseQuickBarGroupTransfer(text),group)
    const shape=JSON.parse(text)
    const invalid=[
        '{',JSON.stringify({...shape,version:2}),JSON.stringify({...shape,profile:'secret'}),
        JSON.stringify({...shape,group:{...group,constructor:{}}}),
        '{"kind":"winddeck.quickbar.group","version":1,"group":{"title":"G","commands":[],"__proto__":{"polluted":true}}}',
        JSON.stringify({...shape,group:{...group,commands:Array(65).fill(group.commands[0])}}),
        JSON.stringify({...shape,group:{...group,commands:[{...group.commands[0],text:'x\u001b'}]}}),
        JSON.stringify({...shape,group:{...group,commands:[{...group.commands[0],text:'x\ud800'}]}}),
        JSON.stringify({...shape,group:{...group,commands:[{...group.commands[0],text:'\\x80'}]}}),
        JSON.stringify({...shape,group:{...group,commands:[{...group.commands[0],escaped:'true'}]}}),
        JSON.stringify({...shape,group:{...group,commands:[{title:'C',text:'x'}]}}),
        text+' '.repeat(api.QUICKBAR_GROUP_TRANSFER_LIMIT),
    ]
    for(const data of invalid) assert.equal(api.parseQuickBarGroupTransfer(data),null)
    assert.equal({}.polluted,undefined)
    const maximal={title:'\\'.repeat(80),commands:Array.from({length:64},()=>({title:'\\'.repeat(80),text:'\\'.repeat(1024),appendCR:true}))}
    assert.deepEqual(api.parseQuickBarGroupTransfer(api.serializeQuickBarGroupTransfer(maximal)),maximal)
    assert.equal(api.serializeQuickBarGroupTransfer({...group,commands:[{title:'bad',text:'x\ud800',appendCR:false}]}),null)
})

test('actual editor portable group transfer appends only; conflicting and invalid data do not modify draft', () => {
    const { QuickBarEditorModalComponent }=loadTS('../src/components/quickBarEditorModal.component.ts',{
        '@angular/core':{Component:decorator},'@ng-bootstrap/ng-bootstrap':{},'../quickCommands':api,
    })
    const saved=[];const editor=new QuickBarEditorModalComponent({close:x=>saved.push(x)})
    editor.groups=api.parseEditableQuickCommandGroups(groups)
    editor.exportGroup(editor.groups[0])
    assert.deepEqual(api.parseQuickBarGroupTransfer(editor.exportText),editor.groups[0])
    const imported=JSON.parse(editor.exportText);imported.group.title=' read-ONLY '
    editor.importText=JSON.stringify(imported);editor.importGroup()
    assert.match(editor.transferError,/already exists/);assert.equal(editor.groups.length,2)
    imported.group.title='Imported'
    editor.importText='invalid';editor.importGroup()
    assert.match(editor.transferError,/Invalid/);assert.equal(editor.groups.length,2)
    editor.importText=JSON.stringify(imported);editor.importGroup()
    assert.equal(editor.transferError,'');assert.equal(editor.groups.length,3);assert.deepEqual(saved,[])
    editor.save();assert.equal(saved.length,1);assert.equal(saved[0][2].title,'Imported')
    const reopened=api.parseEditableQuickCommandGroups(JSON.parse(JSON.stringify(saved[0])))
    assert.deepEqual(reopened,saved[0])
    editor.groups=Array.from({length:32},(_,i)=>({title:'Group '+i,commands:[]}))
    editor.importText=JSON.stringify(imported);editor.importGroup()
    assert.equal(editor.groups.length,32)
})

test('QuickBar picker is opt-in and registered in existing hotkey settings, using existing command provider', async () => {
    const { TerminalConfigProvider }=loadTS('../src/config.ts',{
        'tabby-core':{ConfigProvider:class{},Platform:{macOS:'macOS',Windows:'Windows',Linux:'Linux',Web:'Web'}},
        './colorSchemes':{DefaultColorSchemes:{defaultColorScheme:{},defaultLightColorScheme:{}}},
    })
    const { TerminalHotkeyProvider }=loadTS('../src/hotkeys.ts',{
        '@angular/core':{Injectable:decorator},'tabby-core':{HotkeyProvider:class{}},
    })
    assert.deepEqual(new TerminalConfigProvider().defaults.hotkeys['quickbar-picker'],[])
    const descriptions=await new TerminalHotkeyProvider({instant:x=>x}).provide()
    assert.deepEqual(descriptions.filter(x=>x.id==='quickbar-picker'),[{id:'quickbar-picker',name:'QuickBar: choose a saved command'}])
    const { TerminalCommandProvider }=loadTS('../src/commands.ts',{
        '@angular/core':{Injectable:decorator,Inject:decorator,Optional:decorator},
        'slugify':x=>x,'uuid':{v4:()=>''},'tabby-core':{CommandProvider:class{},CommandLocation:{},SplitTabComponent:Split},
        './api/connectableTerminalTab.component':{ConnectableTerminalTabComponent:class{}},
        './api/baseTerminalTab.component':{BaseTerminalTabComponent:Tab},
        './api/contextMenuProvider':{TerminalContextMenuItemProvider:class{}},
        './components/quickBarEditorModal.component':{QuickBarEditorModalComponent:class{}},'./quickCommands':api,
    })
    const x=setup()
    x.config.store.commandBlacklist=[]
    x.a.session.supportsWorkingDirectory=()=>false
    x.toolbar.ngOnInit()
    const provider=new TerminalCommandProvider(x.config,null,{},{instant:x=>x},null,null,null)
    const get=async tab=>(await provider.provide({tab})).find(c=>c.hotkey==='quickbar-picker')
    assert.equal(await get(undefined),undefined)
    assert.equal((await get(x.a)).id,'terminal:quickbar')
    x.platform.showMessageBox=async()=>({response:0});await (await get(x.a)).run()
    assert.deepEqual(x.a.sent,[]);assert.deepEqual(x.b.sent,[])
    x.config.store.commandBlacklist=['terminal:quickbar'];assert.equal(await get(x.a),undefined)
    x.config.store.commandBlacklist=[];x.a.canSendQuickCommand=false;assert.equal(await get(x.a),undefined)
    x.a.canSendQuickCommand=true;x.app.activeTab=x.b
    await (await get(x.a)).run();assert.deepEqual(x.a.sent,[]);assert.deepEqual(x.b.sent,[])
})

test('QuickBar command blacklist disables direct, pending selection and pending-confirmation paths', async () => {
    const blocked=setup();blocked.config.store.commandBlacklist=['terminal:quickbar']
    assert.equal(blocked.toolbar.quickBarAvailable,false)
    await blocked.toolbar.openQuickBar();assert.equal(blocked.ui.selectCalls,0)
    const pending=setup();pending.selector.show=async(_n,options)=>{pending.config.store.commandBlacklist=['terminal:quickbar'];return options[0].result}
    await pending.toolbar.openQuickBar();assert.equal(pending.ui.confirmCalls,0);assert.deepEqual(pending.a.sent,[])
    const confirmed=setup();confirmed.platform.showMessageBox=async()=>{confirmed.config.store.commandBlacklist=['terminal:quickbar'];return {response:1}}
    await confirmed.toolbar.openQuickBar();assert.deepEqual(confirmed.a.sent,[]);assert.deepEqual(confirmed.b.sent,[])
})

test('QuickBar opts into scoped release-only selector; generic selector options and key lifecycle unchanged',async()=>{
    const x=setup()
    x.selector.show=async(_name,choices,scope)=>{assert.deepEqual(scope,{terminalSafeKeyboard:true});return choices[0].result}
    x.platform.showMessageBox=async()=>({response:0})
    await x.toolbar.openQuickBar();assert.deepEqual(x.a.sent,[])
    const {SelectorService}=loadTS('../../tabby-core/src/services/selector.service.ts',{
        '@angular/core':{Injectable:decorator},'@ng-bootstrap/ng-bootstrap':{},
        '../components/selectorModal.component':{SelectorModalComponent:class{}},
        './hotkeys.service':{HotkeysService:class{}},
    })
    const opens=[];let finish,clear=0,resolutions=0
    const modal={open(...args){const ref={componentInstance:{},result:new Promise(resolve=>finish=resolve)};opens.push({args,ref});return ref}}
    const service=new SelectorService(modal,{get:()=>{resolutions++;return{clearCurrentKeystrokes:()=>clear++}}})
    let p=service.show('Generic',[]);assert.equal(opens[0].args.length,1);assert.equal(opens[0].ref.componentInstance.terminalSafeKeyboard,false);assert.equal(clear,0)
    finish('ordinary');assert.equal(await p,'ordinary');await Promise.resolve();assert.equal(service.active,false);assert.equal(clear,0);assert.equal(resolutions,0)
    p=service.show('QuickBar',[],{terminalSafeKeyboard:true});assert.deepEqual(opens[1].args[1],{keyboard:false,backdrop:'static'});assert.equal(opens[1].ref.componentInstance.terminalSafeKeyboard,true);assert.equal(clear,1)
    finish('local');assert.equal(await p,'local');await Promise.resolve();assert.equal(service.active,false);assert.equal(clear,2);assert.equal(resolutions,1)
})

test('direct Modify matches exact unique raw command and saves only approved draft', async () => {
    class Provider {}
    const Modal = class {}, Notifications = class {}, Editor = class {}
    const { TerminalWorkspaceQuickBar } = loadTS('../src/services/workspaceQuickBar.service.ts', {
        '@angular/core': { Injectable: decorator },
        '@ng-bootstrap/ng-bootstrap': { NgbModal: Modal },
        'tabby-core': { WorkspaceQuickBarProvider: Provider, SplitTabComponent: Split, NotificationsService: Notifications },
        '../api/baseTerminalTab.component': { BaseTerminalTabComponent: Tab },
        '../components/quickBarCommandEditorModal.component': { QuickBarCommandEditorModalComponent: Editor },
        '../quickCommands': api,
    })
    const original = JSON.parse(JSON.stringify(groups))
    const x = setup(); x.app.activeTab = null
    x.config.store.terminal.quickCommands = original
    let saves=0, resolve, reject, opens=0, modal
    const notifications=[]
    x.config.save=async()=>{saves++;x.config.changed$.emit()}
    const injector={get(token){
        if(token===Notifications)return {notice:m=>notifications.push(m)}
        assert.equal(token,Modal)
        return {open(type,opts){assert.equal(type,Editor);assert.equal(opts.keyboard,false);assert.equal(opts.backdrop,'static');opens++;modal={componentInstance:{canDismiss:()=>true},result:new Promise((r,j)=>{resolve=r;reject=j})};return modal}}
    }}
    const panel=new TerminalWorkspaceQuickBar(x.app,x.config,injector)
    const initial=panel.groups[0].commands[0]
    assert.equal(panel.available,false)
    let p=panel.modify(initial)
    assert.equal(modal.componentInstance.command.text,'echo TEST')
    modal.componentInstance.command.text='changed'
    assert.equal(original[0].commands[0].text,'echo TEST')
    await panel.modify(initial) // no duplicate editor
    assert.equal(opens,1)
    reject(new Error('cancel'));await p
    assert.equal(saves,0);assert.deepEqual(x.config.store.terminal.quickCommands,original)
    p=panel.modify(initial);resolve({title:'New',text:'echo NEW',appendCR:true});await p
    assert.equal(saves,1);assert.deepEqual(x.config.store.terminal.quickCommands[0].commands[0],{title:'New',text:'echo NEW',appendCR:true})
    assert.deepEqual(x.config.store.terminal.quickCommands[0].commands[1],original[0].commands[1])
    assert.deepEqual(x.config.store.terminal.quickCommands[1],original[1])
    await panel.modify(initial);assert.equal(opens,2) // stale captured old item
    const current=panel.groups[0].commands[0]
    p=panel.modify(current);x.config.store.terminal.quickCommands[1].commands[0].text='concurrent';resolve({title:'Other',text:'echo OTHER',appendCR:false});await p
    assert.equal(saves,1);assert.equal(x.config.store.terminal.quickCommands[0].commands[0].title,'New')
    assert.equal(x.config.store.terminal.quickCommands[1].commands[0].text,'concurrent')
    p=panel.modify(current);resolve({title:'Second',text:'not same',appendCR:false});await p
    assert.equal(saves,1)
    p=panel.modify(current);resolve({title:'New',text:'\ud800',appendCR:false});await p
    assert.equal(saves,1)
    x.config.store.terminal.quickCommands[0].commands.push({title:'new',text:'duplicate'})
    x.config.changed$.emit();await panel.modify(panel.groups[0].commands[0]);assert.equal(opens,5)
    x.config.store.terminal.quickCommands[0].commands.pop()
    x.config.store.terminal.quickCommands.push({title:'read-only',commands:[{title:'other',text:'x'}]})
    x.config.changed$.emit();await panel.modify(panel.groups[0].commands[0]);assert.equal(opens,5)
    assert.ok(notifications.length>=5)
    // Direct removal uses the same exact snapshot and no other write path.
    x.config.store.terminal.quickCommands.pop();x.config.changed$.emit()
    const beforeRemove=JSON.parse(JSON.stringify(x.config.store.terminal.quickCommands))
    p=panel.modify(current);reject(new Error('cancel removal'));await p
    p=panel.modify(current);x.config.store.commandBlacklist=['terminal:manage-quickbar'];resolve('remove');await p
    assert.equal(saves,1);delete x.config.store.commandBlacklist
    p=panel.modify(current);x.config.store.terminal.quickCommands[1].commands[0].text='newer';resolve('remove');await p
    assert.equal(saves,1);assert.equal(x.config.store.terminal.quickCommands[0].commands[0].title,'New')
    x.config.store.terminal.quickCommands[1].commands[0].text=beforeRemove[1].commands[0].text
    p=panel.modify(current);resolve('remove');await p
    beforeRemove[0].commands.splice(0,1)
    assert.equal(saves,2);assert.deepEqual(x.config.store.terminal.quickCommands,beforeRemove)
    await panel.modify(current);assert.equal(saves,2)
    assert.deepEqual(x.a.sent,[]);assert.deepEqual(x.b.sent,[])
})


test('multiline literal authoring uses explicit line endings and old escaped storage without interpreting input', () => {
    const source='echo \\n\r\n中文🙂\rfinal\\\n'
    const lines=['echo \\n','中文🙂','final\\','']
    for(const [mode,separator] of [['lf','\n'],['crlf','\r\n'],['cr','\r']]){
        const draft=api.encodeQuickBarMultiline(source,mode),expected=lines.join(separator)
        assert.ok(draft)
        assert.equal(draft.lines,4)
        assert.equal(draft.byteLength,Buffer.byteLength(expected))
        assert.equal(JSON.parse(draft.preview),expected)
        assert.equal(draft.hex,Buffer.from(expected).toString('hex').toUpperCase().match(/../g).join(' '))
        assert.equal(api.quickCommandPayload({text:draft.text,appendCR:false,escaped:true}),expected)
        // Existing data-only config and version1 transfer retain exact wire
        // representation, no new command mode or implicit final Enter.
        const group={title:'G',commands:[{title:'M',text:draft.text,appendCR:false,escaped:true}]}
        assert.deepEqual(api.parseQuickBarGroupTransfer(api.serializeQuickBarGroupTransfer(group)),group)
    }
    for(const bad of ['', 'one', ' \n ', 'a\n\t', 'a\n\x00', 'a\n\x1b', 'a\n\x7f', 'a\n\x85', 'a\n\u202e', 'a\n\ud800',
        '中文'.repeat(300)+'\nB', '\\'.repeat(600)+'\nB', 'x\n'.repeat(20)+'y', 'a'.repeat(1024)+'\nb']) {
        assert.equal(api.encodeQuickBarMultiline(bad,'lf'),null,JSON.stringify(bad).slice(0,40))
    }
    for(const bad of ['', 'auto', undefined, null])assert.equal(api.encodeQuickBarMultiline('a\nb',bad),null)
    assert.ok(api.encodeQuickBarMultiline('a\n'.repeat(19)+'b','lf'))
    assert.equal(api.encodeQuickBarMultiline('a'.repeat(1022)+'\nb','lf'),null) // encoded size >1024
    assert.ok(api.encodeQuickBarMultiline('a'.repeat(1021)+'\nb','lf')) // exact encoded size
})

test('OneKey composes exactly the ordered literal rows and their explicit Enter, preserving originals',()=>{
    const group={title:'Lab',commands:[{title:'One-key sequence',text:'echo \\n',appendCR:true},{title:'Check',text:'中文🙂',appendCR:true}]}
    const snapshot=JSON.stringify(group),draft=api.composeQuickBarSequence(group)
    assert.equal(JSON.stringify(group),snapshot)
    assert.equal(draft.title,'One-key sequence 2')
    assert.equal(draft.appendCR,false);assert.equal(draft.escaped,true)
    const expected=group.commands.map(c=>api.quickCommandPayload(c)).join('')
    assert.equal(api.quickCommandPayload(draft),expected)
    assert.equal(expected,'echo \\n\r中文🙂\r')
    assert.equal(JSON.parse(api.quickCommandPreview({...draft,group:group.title}).split(': ').slice(1).join(': ')),expected)
    const portable=api.serializeQuickBarGroupTransfer({...group,commands:[...group.commands,draft]})
    assert.deepEqual(api.parseQuickBarGroupTransfer(portable).commands,[...group.commands,draft])
    for(const bad of [
        {title:'',commands:group.commands},
        {title:'Lab',commands:[group.commands[0]]},
        {title:'Lab',commands:Array(20).fill(group.commands[0])},
        {title:'Lab',commands:[group.commands[0],{...group.commands[1],appendCR:false}]},
        {title:'Lab',commands:[group.commands[0],{...group.commands[1],escaped:true}]},
        {title:'Lab',commands:[group.commands[0],{...group.commands[1],text:'a\r\nb'}]},
        {title:'Lab',commands:[group.commands[0],{...group.commands[1],text:'\ud800'}]},
        {title:'Lab',commands:[{...group.commands[0],text:'中文'.repeat(300)},{...group.commands[1],text:'ok'}]},
        {title:'Lab',commands:[{...group.commands[0],text:'\\'.repeat(600)},group.commands[1]]},
        {title:'Lab',commands:[group.commands[0],{...group.commands[1],extra:true}]},
    ]) assert.equal(api.composeQuickBarSequence(bad),null)
    assert.ok(api.composeQuickBarSequence({title:'Lab',commands:Array.from({length:19},(_,i)=>({title:String(i),text:'x',appendCR:true}))}))
})

test('OneKey authoring only appends one independent validated draft; stale or invalid groups cannot create or save',()=>{
    const {QuickBarEditorModalComponent}=loadTS('../src/components/quickBarEditorModal.component.ts',{'@angular/core':{Component:decorator},'../quickCommands':api})
    const saves=[],original={title:'Lab',commands:[{title:'A',text:'first',appendCR:true},{title:'B',text:'second',appendCR:true}]}
    const editor=new QuickBarEditorModalComponent({close:x=>saves.push(x)})
    editor.groups=api.parseEditableQuickCommandGroups([original])
    const group=editor.groups[0];assert.equal(editor.canCreateSequence(group),true);editor.createSequence({...group})
    assert.equal(group.commands.length,2)
    editor.createSequence(group);assert.equal(group.commands.length,3);assert.equal(editor.canCreateSequence(group),false)
    editor.createSequence(group);assert.equal(group.commands.length,3);assert.deepEqual(saves,[]);assert.deepEqual(group.commands.slice(0,2),original.commands)
    const draft=group.commands[2]
    group.commands[0].text='changed afterward';assert.equal(api.quickCommandPayload(draft),'first\rsecond\r')
    editor.save();assert.equal(saves.length,1);assert.equal(api.quickCommandPayload(saves[0][0].commands[2]),'first\rsecond\r')
    group.commands[2].text='no';assert.equal(api.quickCommandPayload(saves[0][0].commands[2]),'first\rsecond\r')
})

test('OneKey manual activation uses existing exact single target confirmation, zero TX on cancel/reconnect/stale config',async()=>{
    const group={title:'Lab',commands:[{title:'A',text:'echo \\x03',appendCR:true},{title:'B',text:'中文🙂',appendCR:true}]}
    const command=api.composeQuickBarSequence(group); const expected='echo \\x03\r中文🙂\r'
    for(const kind of ['cancel','approve','reconnect','away','replace','disable']){
        const x=setup()
        x.config.store.terminal.quickCommands=[{...group,commands:[...group.commands,command]}]
        const stored=x.toolbar.quickCommands[2]
        x.platform.showMessageBox=async opts=>{
            assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0);assert.ok(opts.detail.includes(JSON.stringify(expected)));assert.match(opts.detail,/no waiting for prompts/)
            assert.deepEqual(x.a.sent,[]);assert.deepEqual(x.b.sent,[])
            if(kind==='reconnect'){x.a.session={open:true};x.a.sessionChanged$.emit()}
            if(kind==='away'){x.app.activeTab=x.b;x.app.activeTabChange$.emit();x.app.activeTab=x.a;x.app.activeTabChange$.emit()}
            if(kind==='replace')x.config.store.terminal.quickCommands=[group]
            if(kind==='disable')x.config.store.commandBlacklist=['terminal:quickbar']
            return {response:kind==='cancel'?0:1}
        }
        await x.toolbar.openQuickBar(stored)
        assert.deepEqual(x.a.sent,kind==='approve'?[expected]:[]);assert.deepEqual(x.b.sent,[])
    }
})
