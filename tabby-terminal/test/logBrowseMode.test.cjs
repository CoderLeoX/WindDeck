const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const { test } = require('node:test')
const ts = require('typescript')
const { Subject, filter } = require('rxjs')

// Compile the actual production methods. UI widgets and wire transports are
// adapters; the input gating, confirmation generation and scroll logic are not.
function methods(path, names, className) {
    const file = resolve(__dirname, path)
    const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    const cls = ast.statements.find(node => ts.isClassDeclaration(node) && node.name?.text === className)
    assert.ok(cls, className)
    return names.map(name => {
        const member = cls.members.find(node => node.name?.getText(ast) === name)
        assert.ok(member, className + '.' + name)
        return member.getText(ast)
    }).join('\n')
}
function classFrom(code, deps = {}) {
    const compiled = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2020 }, reportDiagnostics:true })
    assert.deepEqual(compiled.diagnostics?.filter(d=>d.category===ts.DiagnosticCategory.Error)??[], [])
    return new Function(...Object.keys(deps), compiled.outputText)(...Object.values(deps))
}
const F = classFrom('class TestFrontend { input = new Subject(); ' + methods('../src/frontends/frontend.ts', ['logBrowseMode','input$','setLogBrowseMode'], 'Frontend') + '} return TestFrontend', { Subject, filter })
const X = classFrom('class TestXterm extends F { pinnedToBottom=true; ' + methods('../src/frontends/xtermFrontend.ts', ['isAtBottom','updatePinnedState','write','scrollToBottom','setLogBrowseMode'], 'XTermFrontend') + '} return TestXterm', { F })
class SplitTabComponent {}
const T = classFrom('class TestTab { ' + methods('../src/api/baseTerminalTab.component.ts', ['pasteSessionGeneration','logBrowseMode','inputSafetyGeneration','canToggleLogBrowseMode','toggleLogBrowseMode','canSendQuickCommand','sendInput','paste','setSession','forEachFocusedTerminalPane'], 'BaseTerminalTabComponent') + '} return TestTab', {
    SplitTabComponent, OSC_FOCUS_IN: Buffer.from('\x1b[I'),OSC_FOCUS_OUT:Buffer.from('\x1b[O'),normalizePasteLineEndings:s=>s.replace(/\n/g,'\r'),
})
const S = classFrom('class TestSerial extends T { ' + methods('../../tabby-serial/src/components/serialTab.component.ts', ['canToggleLogBrowseMode','startXmodem','sendSerialPayload'], 'SerialTabComponent') + '} return TestSerial', { T })
function fixture(Tab = T) {
    const tab = new Tab(), sent = [], calls = { copied:0, broadcastCancelled:0, scrolls:0, dialogs:0, rx:[] }
    const session = { open:true,middleware:{blocksQuickCommands:false},feedFromTerminal:b=>sent.push(b.toString()) }
    const front = new X(), viewport = {viewportY:8,baseY:8}
    front.xterm = {buffer:{active:viewport},scrollToLine:y=>{viewport.viewportY=y}}
    front.xtermCore = {_scrollToBottom:()=>{viewport.viewportY=viewport.baseY;calls.scrolls++}}
    front.flowControl = {write:async data=>{calls.rx.push(data);viewport.baseY++;viewport.viewportY=viewport.baseY}}
    front.focus=()=>{}
    tab.frontend=front;tab.profile={type:'serial'};tab.session=session;tab.quickCommandEndpoint='COM fixture'
    tab.multifocus={cancel:()=>calls.broadcastCancelled++}
    tab.config={store:{terminal:{scrollOnInput:true,warnOnMultilinePaste:true}}}
    tab.platform={readClipboard:()=> 'one\ntwo',showMessageBox:async()=>{calls.dialogs++;return {response:0}}}
    tab.notifications={error:()=>{}};tab.translate={instant:s=>s};tab.sessionChanged={next(){}}
    tab.detachSessionHandlers=tab.attachSessionHandlers=()=>{}
    front.input$.subscribe(data=>tab.sendInput(data))
    return {tab,front,viewport,session,sent,calls}
}

test('terminal input and broadcast stream gated locally; concurrent receive remains live and viewport held', async()=>{
    const a=fixture(),b=fixture(); const forwarded=[]
    a.front.input$.subscribe(data=>{forwarded.push(data.toString());b.tab.sendInput(data)})
    a.front.input.next(Buffer.from('normal'))
    assert.deepEqual(a.sent,['normal']);assert.deepEqual(b.sent,['normal']);assert.deepEqual(forwarded,['normal'])
    a.tab.toggleLogBrowseMode()
    assert.equal(a.calls.broadcastCancelled,1);assert.equal(a.tab.canSendQuickCommand,false)
    for(const data of ['key','\x03','\u0000','paste','\x1b[I']) a.front.input.next(Buffer.from(data))
    a.tab.sendInput('direct')
    await a.tab.paste()
    assert.deepEqual(a.sent,['normal']);assert.deepEqual(b.sent,['normal']);assert.equal(a.calls.dialogs,0)
    assert.deepEqual(forwarded,['normal'])
    const before=a.viewport.viewportY
    await a.front.write('SD log line 1');await a.front.write('SD log line 2')
    assert.deepEqual(a.calls.rx,['SD log line 1','SD log line 2'])
    assert.equal(a.viewport.viewportY,before);assert.equal(a.viewport.baseY,before+2)
    a.front.scrollToBottom();a.front.updatePinnedState();assert.equal(a.front.pinnedToBottom,false)
    await a.front.write('SD log line 3');assert.equal(a.viewport.viewportY,before+2)
    a.tab.toggleLogBrowseMode();assert.equal(a.viewport.viewportY,a.viewport.baseY)
    assert.deepEqual(a.sent,['normal']);a.front.input.next(Buffer.from('new'))
    assert.deepEqual(a.sent,['normal','new']);assert.deepEqual(b.sent,['normal','new'])
})

test('lock survives session replacement and does not block another pane independently', async()=>{
    const a=fixture(),b=fixture();a.tab.toggleLogBrowseMode()
    b.front.input.next(Buffer.from('other'))
    assert.deepEqual(b.sent,['other']);assert.deepEqual(a.sent,[])
    const newSent=[];a.tab.setSession(null);a.tab.setSession({...a.session,feedFromTerminal:b=>newSent.push(b.toString())})
    a.front.input.next(Buffer.from('not a reconnect trigger or command'));a.tab.sendInput('broadcast')
    assert.deepEqual(newSent,[]);assert.equal(a.tab.logBrowseMode,true)
    const split = new SplitTabComponent();split._allFocusMode=true;split.getAllTabs=()=>[a.tab,b.tab];a.tab.parent=split
    a.tab.forEachFocusedTerminalPane(t=>t.sendInput('locked focused hotkey'));assert.deepEqual(b.sent,['other'])
    a.tab.toggleLogBrowseMode();a.tab.sendInput('explicit')
    assert.deepEqual(newSent,['explicit'])
})

test('serial lock refuses activation during XMODEM or alternate screen; locked payload/transfer never starts',async()=>{
    const f=fixture(S),tab=f.tab
    tab.xmodemBusy=true;tab.toggleLogBrowseMode();assert.equal(tab.logBrowseMode,false)
    tab.xmodemBusy=false;tab.session.isTransferActive=true;tab.toggleLogBrowseMode();assert.equal(tab.logBrowseMode,false)
    tab.session.isTransferActive=false;tab.alternateScreenActive=true;tab.toggleLogBrowseMode();assert.equal(tab.logBrowseMode,false)
    tab.alternateScreenActive=false;tab.toggleLogBrowseMode();assert.equal(tab.logBrowseMode,true)
    tab.xmodemFile={size:3,arrayBuffer(){assert.fail('must not read transfer file')}}
    tab.session.queuePayload=()=>{assert.fail('must not enqueue payload')}
    await tab.startXmodem();tab.sendSerialPayload();assert.match(tab.payloadError,/Resume terminal input/)
    tab.toggleLogBrowseMode();assert.equal(tab.logBrowseMode,false)
})

test('existing native clipboard approval invalidated across browse on/off cycle',async()=>{
    const f=fixture();let approve
    f.tab.platform.showMessageBox=()=>new Promise(r=>{approve=r})
    const pending=f.tab.paste();f.tab.toggleLogBrowseMode();f.tab.toggleLogBrowseMode()
    approve({response:0});await pending;assert.deepEqual(f.sent,[])
})

test('actual xterm custom-key handler gives only plain browse navigation precedence over hotkeys',()=>{
    const file=resolve(__dirname,'../src/frontends/xtermFrontend.ts')
    const ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
    let action
    function visit(node) {
        if(ts.isCallExpression(node)&&node.expression.getText(ast)==='this.xterm.attachCustomKeyEventHandler')action=node.arguments[0].getText(ast)
        ts.forEachChild(node,visit)
    }
    visit(ast);assert.ok(action)
    const events=[],calls=[]
    const instance={logBrowseMode:true,hostApp:{platform:'Windows'},scrollLines:n=>calls.push(['line',n]),scrollPages:n=>calls.push(['page',n]),scrollToTop:()=>calls.push(['top']),scrollToBottom:()=>calls.push(['bottom'])}
    const create=classFrom('return function(){return '+action+'}',{Platform:{Windows:'Windows',Web:'Web',Linux:'Linux'},keyboardEventHandler:(name,event)=>{events.push([name,event.key]);return event.key!=='c'}})
    const callback=create.call(instance)
    const key=(key,mods={})=>({type:'keydown',key,getModifierState:()=>false,preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true},...mods})
    for(const k of ['ArrowUp','PageDown','Home','End','a']) {
        const e=key(k);assert.equal(callback(e),false);assert.equal(e.prevented,true)
    }
    assert.deepEqual(calls,[['line',-1],['page',1],['top'],['bottom']])
    assert.deepEqual(events,[['keydown','a']])
    assert.equal(callback(key('c',{ctrlKey:true})),false);assert.deepEqual(events.at(-1),['keydown','c'])
    instance.logBrowseMode=false;assert.equal(callback(key('a')),true)
})

test('actual broadcast service refuses a browsing pane and keeps other panes independent',()=>{
    const f=fixture(),other=fixture();const app={activeTab:f.tab,tabs:[f.tab,other.tab]}
    const M=classFrom('class M {inputSubscription=null;currentTab=null; '+methods('../src/services/multifocus.service.ts',['start','focusAllTabs'],'MultifocusService')+'} return M',{BaseTerminalTabComponent:T,SplitTabComponent:class{},document:{querySelector: () => ({ classList: { add () {}, remove () {} } })}})
    const m=new M();m.app=app;m.warningElement={style:{}}
    f.tab.toggleLogBrowseMode();m.focusAllTabs();assert.equal(m.inputSubscription,null)
    app.activeTab=other.tab;m.focusAllTabs();assert.ok(m.inputSubscription)
    other.front.input.next(Buffer.from('unlocked only'));assert.deepEqual(other.sent,['unlocked only']);assert.deepEqual(f.sent,[])
    m.inputSubscription.unsubscribe()
})

test('actual serial and SSH RX entry points persist incoming bytes before display, including while locked',async()=>{
    const f=fixture(),entries=[];f.tab.toggleLogBrowseMode()
    const Receive=classFrom('class R {'+methods('../../tabby-serial/src/api.ts',['handleReceivedBytes'],'SerialSession')+'}return R',{
        dispatchSerialReceiveChunk:(data,hex,receive,emit)=>{if(hex)receive(Buffer.from(data));emit(data)},
    })
    const receiver=new Receive();receiver.xmodem={splitReceive:ordinary=>({protocol:Buffer.alloc(0),ordinary})}
    receiver.recording={append:(data,protocol)=>entries.push(['serial-log',data.toString(),protocol])}
    receiver.emitOutput=data=>entries.push(['serial-display',data.toString()])
    receiver.handleReceivedBytes(Buffer.from('SERIAL'),new Date(0))
    const sshFile=resolve(__dirname,'../../tabby-ssh/src/session/shellReceive.ts')
    const sshSource=readFileSync(sshFile,'utf8').replace(/^import type.*\n/,'').replace('export function','function')
    const receiveSSH=classFrom(sshSource+'\nreturn receiveSSHShellData')
    receiveSSH(Buffer.from('SSH'),data=>entries.push(['ssh-display',data.toString()]),{append:(data,protocol)=>entries.push(['ssh-log',data.toString(),protocol])},new Date(0))
    assert.deepEqual(entries,[['serial-log','SERIAL',false],['serial-display','SERIAL'],['ssh-log','SSH',false],['ssh-display','SSH']])
    assert.deepEqual(f.sent,[])
})

test('actual terminal and serial control templates compile as Angular and expose explicit Resume',async()=>{
    const pug=require('pug'),{parseTemplate}=await import(require.resolve('@angular/compiler'))
    for(const path of ['../src/components/baseTerminalTab.component.pug','../../tabby-serial/src/components/serialTab.component.pug']){
        const html=pug.render(readFileSync(resolve(__dirname,path),'utf8'),{doctype:'html'})
        assert.deepEqual(parseTemplate(html,path).errors??[],[])
        assert.match(html,/logBrowseMode/)
        if(path.includes('baseTerminalTab')) assert.match(html,/Manual input locked/)
    }
    const commands=readFileSync(resolve(__dirname,'../src/commands.ts'),'utf8')
    assert.match(commands,/Browse logs with manual input locked/)
    const docs=readFileSync(resolve(__dirname,'../../docs/read-only-log-browse.md'),'utf8')
    assert.match(docs,/not a physical zero-TX switch/)
    assert.match(docs,/automatic login scripts, automatic reconnect and connection maintenance can continue/)
    assert.match(docs,/Previously queued bytes are not recalled/)
})

test('Windows default Home/End hotkeys cannot swallow local browse navigation; normal and modified keys retain routing',()=>{
    const platform={Windows:'Windows',Linux:'Linux',macOS:'macOS',Web:'Web'}
    const Config=classFrom('class Config { '+methods('../src/config.ts',['platformDefaults'],'TerminalConfigProvider')+' } return Config',{Platform:platform})
    const bindings=new Config().platformDefaults.Windows.hotkeys
    assert.deepEqual(bindings.home,['Home']);assert.deepEqual(bindings.end,['End'])
    const file=resolve(__dirname,'../src/frontends/xtermFrontend.ts')
    const ast=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true)
    let action,keyboardHandler
    function visit(node) {
        if(ts.isCallExpression(node)&&node.expression.getText(ast)==='this.xterm.attachCustomKeyEventHandler')action=node.arguments[0].getText(ast)
        if(ts.isVariableDeclaration(node)&&node.name.getText(ast)==='keyboardEventHandler')keyboardHandler=node.initializer.getText(ast)
        ts.forEachChild(node,visit)
    }
    visit(ast);assert.ok(action);assert.ok(keyboardHandler)
    const calls=[],hotkeys=[],remote=[];let current
    const instance={profileType:'serial',logBrowseMode:true,hostApp:{platform:'Windows'},isAlternateScreenActive:()=>false,
        scrollLines:n=>calls.push(['line',n]),scrollPages:n=>calls.push(['page',n]),scrollToTop:()=>calls.push(['top']),scrollToBottom:()=>calls.push(['bottom']),
        hotkeysService:{pushKeyEvent:(name,e)=>{
            current=e;hotkeys.push([name,e.key])
            if(current.ctrlKey||current.altKey||current.shiftKey||current.metaKey||current.type!=='keydown')return null
            const hit=['home','end'].find(name=>bindings[name].includes(current.key))
            if(hit)remote.push(hit==='home'?'\x1b[H':'\x1b[F') // Serial's actual default handler.
            return hit??null
        },matchActiveHotkey:()=>null}}
    const create=classFrom('return function(){const keyboardEventHandler='+keyboardHandler+';return '+action+'}',{Platform:platform})
    const cb=create.call(instance)
    const event=(key,type='keydown',mods={})=>({key,type,getModifierState:()=>false,stopPropagation(){this.stopped=true},preventDefault(){this.prevented=true},...mods})
    for(const key of ['ArrowUp','ArrowDown','PageUp','PageDown','Home','End']) {
        for(const type of ['keydown','keypress','keyup']) {
            const e=event(key,type);assert.equal(cb(e),false);assert.equal(e.prevented,true);assert.equal(e.stopped,true)
        }
    }
    assert.deepEqual(calls,[['line',-1],['line',1],['page',-1],['page',1],['top'],['bottom']])
    assert.deepEqual(hotkeys,[]);assert.deepEqual(remote,[])
    // A modified key still reaches the existing handler, never plain local navigation.
    for(const mods of [{ctrlKey:true},{altKey:true},{shiftKey:true},{metaKey:true}]) assert.equal(cb(event('End','keydown',mods)),false)
    assert.equal(calls.length,6);assert.equal(hotkeys.length,4)
    // Once normal mode resumes, the actual default Home/End matcher claims the event.
    instance.logBrowseMode=false
    for(const key of ['Home','End']) assert.equal(cb(event(key)),false)
    assert.deepEqual(remote,['\x1b[H','\x1b[F']);assert.equal(calls.length,6)
})
