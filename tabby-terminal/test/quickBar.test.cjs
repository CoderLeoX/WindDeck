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
        '../quickCommands': api,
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
})

test('QuickBar captured command refuses stale lock/unlock generation',()=>{
    const tab=new Tab('A');tab.inputSafetyGeneration=2
    const target=captureQuickCommandTarget(tab,()=>tab);assert.ok(target)
    tab.inputSafetyGeneration++;tab.canSendQuickCommand=false
    tab.inputSafetyGeneration++;tab.canSendQuickCommand=true
    assert.equal(target.send(q[0],true),false);assert.deepEqual(tab.sent,[])
})
