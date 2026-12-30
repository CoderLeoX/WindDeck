import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import { describeWorkspaceConnection } from '../src/api/workspaceConnection.ts'
import { describeWorkspaceSession } from '../src/components/workspaceSessionStatus.ts'

const source = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const ready = {ready:true,open:false,blocked:null,action:null,initializing:false,recoverySuggested:false}
const deferred = () => {
    let resolve, reject
    const promise = new Promise((yes,no)=>{resolve=yes;reject=no})
    return {promise,resolve,reject}
}
function load (path, modules) {
    const { outputText, diagnostics } = ts.transpileModule(source(path), {
        compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,experimentalDecorators:true},
        reportDiagnostics:true,
    })
    assert.deepEqual(diagnostics?.filter(x=>x.category===ts.DiagnosticCategory.Error)??[],[])
    const module={exports:{}}
    new Function('module','exports','require',outputText)(module,module.exports,key=>modules[key]??{})
    return module.exports
}
function actualMembers (path, names, parent, dependencies={}) {
    const ast=ts.createSourceFile(path,source(path),ts.ScriptTarget.Latest,true)
    const members=[]
    function visit(node) {
        if ((ts.isGetAccessorDeclaration(node)||ts.isMethodDeclaration(node)) && names.includes(node.name.getText(ast))) members.push(node.getText(ast))
        ts.forEachChild(node,visit)
    }
    visit(ast)
    assert.equal(members.length,names.length)
    const code=ts.transpileModule('class Actual extends Parent { '+members.join('\n')+' }; return Actual',{
        compilerOptions:{target:ts.ScriptTarget.ES2020},
    }).outputText
    return new Function('Parent',...Object.keys(dependencies),code)(parent,...Object.values(dependencies))
}
test('real status differentiates stable open/disconnected and all blocked/transition phases',()=>{
    assert.deepEqual(describeWorkspaceConnection(ready),{phase:'Disconnected',canReconnect:true,canDisconnect:false})
    assert.deepEqual(describeWorkspaceConnection({...ready,open:true}),{phase:'Connected',canReconnect:true,canDisconnect:true})
    assert.deepEqual(describeWorkspaceConnection({...ready,open:true,reconnectBlockedReason:'Disconnect first'}),{phase:'Connected',canReconnect:false,canDisconnect:true,reconnectBlockedReason:'Disconnect first'})
    assert.deepEqual(describeWorkspaceConnection({...ready,recoverySuggested:true}),{phase:'CH340 recovery suggested',canReconnect:true,canDisconnect:false})
    for(const state of [
        {ready:false},{initializing:true},{action:'disconnect'},{action:'reconnect'},
        ...['Closing','Recovering','Authenticating','Transfer or I/O busy'].map(blocked=>({blocked})),
    ]){
        const result=describeWorkspaceConnection({...ready,...state})
        assert.equal(result.canReconnect,false)
        assert.equal(result.canDisconnect,false)
    }
})
const { ConnectableTerminalTabComponent }=load('../../tabby-terminal/src/api/connectableTerminalTab.component.ts',{
    '@angular/core':{Component:()=>x=>x},
    '@biesbjerg/ngx-translate-extract-marker':{marker:x=>x},
    './baseTerminalTab.component':{BaseTerminalTabComponent:class{
        constructor(){this.frontend={};this.session=null}
    }},
    'tabby-core':{describeWorkspaceConnection},
})
class Tab extends ConnectableTerminalTabComponent {
    calls=[]
    block=null
    reason=undefined
    gate=null
    get workspaceConnectionBlocked(){return this.block}
    get workspaceReconnectBlockedReason(){return this.reason}
    async reconnect(){this.calls.push('reconnect');await this.gate?.promise}
    async disconnect(){this.calls.push('disconnect');await this.gate?.promise}
}
test('actual shared shortcut serializes same-pane clicks and fails closed for every busy state',async()=>{
    const tab=new Tab()
    tab.gate=deferred()
    const first=tab.runWorkspaceConnectionAction('reconnect')
    assert.equal(tab.workspaceConnection.phase,'Connecting')
    await tab.runWorkspaceConnectionAction('reconnect')
    await tab.runWorkspaceConnectionAction('disconnect')
    await tab.runWorkspaceConnectionAction('invalid')
    assert.deepEqual(tab.calls,['reconnect'])
    tab.gate.resolve();await first
    tab.session={open:true}
    tab.gate=deferred()
    const second=tab.runWorkspaceConnectionAction('disconnect')
    assert.equal(tab.workspaceConnection.phase,'Disconnecting')
    await tab.runWorkspaceConnectionAction('reconnect')
    assert.deepEqual(tab.calls,['reconnect','disconnect'])
    tab.gate.resolve();await second
    for(const state of ['Closing','Recovering','Authenticating','Transfer or I/O busy']){
        tab.block=state
        await tab.runWorkspaceConnectionAction('disconnect')
        await tab.runWorkspaceConnectionAction('reconnect')
    }
    assert.deepEqual(tab.calls,['reconnect','disconnect'])
    tab.block=null
    tab.reason='Disconnect first'
    tab.gate=null
    await tab.runWorkspaceConnectionAction('reconnect')
    assert.deepEqual(tab.calls,['reconnect','disconnect'])
    await tab.runWorkspaceConnectionAction('disconnect')
    assert.deepEqual(tab.calls,['reconnect','disconnect','disconnect'])
})
test('actual initialization tracking preserves rejection, overlaps and finally clears guard',async()=>{
    const tab=new Tab(),a=deferred(),b=deferred()
    const first=tab.trackWorkspaceConnectionInitialization(()=>a.promise)
    const second=tab.trackWorkspaceConnectionInitialization(()=>b.promise)
    assert.equal(tab.workspaceConnection.phase,'Connecting')
    await tab.runWorkspaceConnectionAction('reconnect')
    assert.deepEqual(tab.calls,[])
    a.resolve();await first
    assert.equal(tab.workspaceConnection.phase,'Connecting')
    b.reject(Error('failed'));await assert.rejects(second,/failed/)
    assert.equal(tab.workspaceConnection.phase,'Disconnected')
})
test('actual serial and SSH getters block native lease, recovery, auth and transfer',()=>{
    const Serial=actualMembers('../../tabby-serial/src/components/serialTab.component.ts',
        ['workspaceConnectionBlocked','workspaceConnectionLive','workspaceConnectionRecoverySuggested'],class{})
    const serial=new Serial()
    serial.retryBaud=null
    serial.session={open:true,serial:{isOpen:true},middleware:{blocksQuickCommands:false}}
    assert.equal(serial.workspaceConnectionLive,true)
    assert.equal(serial.workspaceConnectionBlocked,null)
    serial.session.serial.isOpen=false
    assert.equal(serial.workspaceConnectionLive,false)
    serial.retryBaud=9600
    assert.equal(serial.workspaceConnectionRecoverySuggested,true)
    for(const [property,value,phase] of [
        ['recordingClosingTab',true,'Closing'],['pendingClose',{},'Closing'],
        ['recovering',true,'Recovering'],['recoveryOperation',{},'Recovering'],
        ['changingBaud',true,'Transfer or I/O busy'],['xmodemBusy',true,'Transfer or I/O busy'],
    ]){
        serial[property]=value
        assert.equal(serial.workspaceConnectionBlocked,phase)
        serial[property]=false
    }
    serial.session.isTransferActive=true
    assert.equal(serial.workspaceConnectionBlocked,'Transfer or I/O busy')
    serial.session.isTransferActive=false;serial.session.middleware.blocksQuickCommands=true
    assert.equal(serial.workspaceConnectionBlocked,'Transfer or I/O busy')
    const SSH=actualMembers('../../tabby-ssh/src/components/sshTab.component.ts',['workspaceConnectionBlocked','workspaceReconnectBlockedReason'],class{isSessionExplicitlyTerminated(){return this.explicitlyTerminated}})
    const ssh=new SSH()
    assert.equal(ssh.workspaceConnectionBlocked,null)
    ssh.activeKIPrompt={}
    assert.equal(ssh.workspaceConnectionBlocked,'Authenticating')
    ssh.recordingClosingTab=true
    assert.equal(ssh.workspaceConnectionBlocked,'Closing')
    ssh.recordingClosingTab=false;ssh.activeKIPrompt=null;ssh.session={middleware:{blocksQuickCommands:true}}
    assert.equal(ssh.workspaceConnectionBlocked,'Transfer or I/O busy')
    ssh.session={open:true,middleware:{blocksQuickCommands:false}}
    for(const behavior of ['close','reconnect','auto','keep']){
        ssh.profile={behaviorOnSessionEnd:behavior}
        const expected=behavior==='close'||behavior==='reconnect'
        assert.equal(!!ssh.workspaceReconnectBlockedReason,expected)
    }
    ssh.profile.behaviorOnSessionEnd='auto';ssh.explicitlyTerminated=true
    assert.ok(ssh.workspaceReconnectBlockedReason)
    ssh.session.open=false
    assert.equal(ssh.workspaceReconnectBlockedReason,undefined)
})
test('actual workspace captures focused split leaf synchronously; no redirect or unsupported target',async()=>{
    class Split {getFocusedTab(){return this.focused}}
    const Root=actualMembers('../src/components/appRoot.component.ts',
        ['currentConnectionTab','workspaceConnection','runCurrentConnectionAction'],class{},
        {SplitTabComponent:Split,describeWorkspaceSession})
    const root=new Root(),calls=[],gate=deferred()
    const a={profile:{type:'ssh'},workspaceConnection:{phase:'Connected'},runWorkspaceConnectionAction:async action=>{calls.push(['A',action]);await gate.promise}}
    const b={profile:{type:'serial'},workspaceConnection:{phase:'Connected'},runWorkspaceConnectionAction:async action=>{calls.push(['B',action])}}
    const split=new Split()
    split.focused=a
    root.app={activeTab:split}
    root.config={store:{commandBlacklist:[]}}
    root.logger={warn(){}}
    const run=root.runCurrentConnectionAction('reconnect')
    assert.deepEqual(calls,[['A','reconnect']])
    split.focused=b
    gate.resolve();await run
    assert.deepEqual(calls,[['A','reconnect']])
    await root.runCurrentConnectionAction('disconnect')
    assert.deepEqual(calls,[['A','reconnect'],['B','disconnect']])
    root.config.store.commandBlacklist=['terminal:reconnect']
    await root.runCurrentConnectionAction('reconnect')
    split.focused={profile:{type:'local'},runWorkspaceConnectionAction:()=>assert.fail('local target')}
    await root.runCurrentConnectionAction('disconnect')
    await root.runCurrentConnectionAction('invalid')
    assert.equal(calls.length,2)
})
test('real workbench template compiles status and current connection shortcut with guard',()=>{
    const url=new URL('../src/components/appRoot.component.pug',import.meta.url)
    const html=pug.render(readFileSync(url,'utf8'),{require:p=>readFileSync(new URL(p,url),'utf8')})
    assert.deepEqual(parseTemplate(html,'appRoot').errors??[],[])
    assert.match(html,/runCurrentConnectionAction\(&quot;reconnect&quot;\)/)
    assert.match(html,/runCurrentConnectionAction\(&quot;disconnect&quot;\)/)
    assert.match(html,/!connection.canReconnect/)
    assert.match(html,/!connection.canDisconnect/)
    assert.match(html,/connection.phase\|translate/)
})

test('legacy open-shell reconnect reproduces session-end callbacks; new shortcut does not change the profile',async()=>{
    const Base=actualMembers('../../tabby-terminal/src/api/baseTerminalTab.component.ts',
        ['onSessionClosed','shouldTabBeDestroyedOnSessionClose','onSessionDestroyed'],class{
            constructor(){this.frontend={resetTerminalModes(){}};this.profile={};this.closeCalls=0;this.initCalls=0}
            setSession(s){this.session=s}
            destroy(){this.closeCalls++}
            isSessionExplicitlyTerminated(){return false}
        })
    const {ConnectableTerminalTabComponent:Legacy}=load('../../tabby-terminal/src/api/connectableTerminalTab.component.ts',{
        '@angular/core':{Component:()=>x=>x},
        '@biesbjerg/ngx-translate-extract-marker':{marker:x=>x},
        './baseTerminalTab.component':{BaseTerminalTabComponent:Base},
        'tabby-core':{describeWorkspaceConnection,ProfilesService:class{}},
    })
    class LegacyTab extends Legacy {
        async initializeSession(){this.initCalls++}
        offerReconnection(){}
    }
    const destroySource=source('../../tabby-terminal/src/session.ts')
    assert.match(destroySource,/this\.closed\.next\(\)[\s\S]*?this\.destroyed\.next\(\)[\s\S]*?await this\.gracefullyKillProcess\(\)/)
    // A transport fixture triggers the same synchronous hooks as the actual
    // BaseSession.destroy(); the actual inherited reconnect and close handlers run.
    for(const behavior of ['close','reconnect']){
        const tab=new LegacyTab({get:()=>({refreshConfigProxyForProfile:x=>x})})
        tab.profile={behaviorOnSessionEnd:behavior}
        tab.session={open:true,destroy:()=>{tab.onSessionClosed();tab.onSessionDestroyed()}}
        await tab.reconnect()
        assert.equal(tab.profile.behaviorOnSessionEnd,behavior)
        if(behavior==='close') assert.equal(tab.closeCalls,1)
        else assert.equal(tab.initCalls,2)
    }
})

test('SSH and serial pane-local toolbar connections use guarded same-pane action, never raw reconnect/disconnect',()=>{
    for(const name of ['ssh','serial']){
        const file=new URL(`../../tabby-${name}/src/components/${name}Tab.component.pug`,import.meta.url)
        const html=pug.render(readFileSync(file,'utf8'),{doctype:'html'})
        assert.deepEqual(parseTemplate(html,name+'-tab').errors??[],[])
        const toolbar=html.match(/<terminal-toolbar[\s\S]*?<\/terminal-toolbar>/)?.[0]
        assert.ok(toolbar)
        assert.doesNotMatch(toolbar,/\(click\)=["'](?:reconnect|disconnect)\(\)/)
        if(name==='serial'){
            assert.match(toolbar,/disconnectFromPane\(\)/)
            assert.match(toolbar,/!canDisconnectFromPane/)
        }else{
            assert.match(toolbar,/runWorkspaceConnectionAction\(&quot;disconnect&quot;\)/)
            assert.match(toolbar,/!workspaceConnection.canDisconnect/)
        }
        assert.match(toolbar,/runWorkspaceConnectionAction\(&quot;reconnect&quot;\)/)
        assert.match(toolbar,/!workspaceConnection.canReconnect/)
        assert.match(toolbar,/workspaceConnection.reconnectBlockedReason/)
        for(const label of ['Connect','Disconnect','Reconnect']) assert.match(toolbar,new RegExp('>'+label+'<'))
    }
})

test('explicit serial local XMODEM disconnect retains one close while global controls and baud remain blocked',async()=>{
    // Test actual base action lock and actual serial emergency decision together.
    const Serial=actualMembers('../../tabby-serial/src/components/serialTab.component.ts',
        ['workspaceConnectionBlocked','workspaceConnectionLive','workspaceConnectionRecoverySuggested','workspacePaneEmergencyDisconnectAllowed'],Tab)
    const serial=new Serial()
    serial.session={open:true,serial:{isOpen:true},isTransferActive:true,middleware:{blocksQuickCommands:false}}
    serial.gate=deferred()
    assert.equal(serial.workspaceConnection.phase,'Transfer or I/O busy')
    assert.equal(serial.canDisconnectFromPane,true)
    assert.equal(serial.workspaceConnection.canDisconnect,false)
    assert.equal(serial.workspaceConnection.canReconnect,false)
    await serial.runWorkspaceConnectionAction('disconnect')
    await serial.runWorkspaceConnectionAction('reconnect')
    assert.deepEqual(serial.calls,[])
    const close=serial.disconnectFromPane()
    assert.equal(serial.canDisconnectFromPane,false)
    await serial.disconnectFromPane()
    await serial.runWorkspaceConnectionAction('disconnect')
    assert.deepEqual(serial.calls,['disconnect'])
    serial.gate.resolve();await close
    for(const key of ['changingBaud','pendingClose','recordingClosingTab','recovering']){
        serial[key]=true
        assert.equal(serial.canDisconnectFromPane,false,key)
        await serial.disconnectFromPane()
        serial[key]=false
    }
    serial.session.isTransferActive=false;serial.session.middleware.blocksQuickCommands=true
    assert.equal(serial.canDisconnectFromPane,false,'unrelated I/O busy is not an abortable XMODEM')
    await serial.disconnectFromPane();assert.deepEqual(serial.calls,['disconnect'])
    const ssh=new Tab();ssh.session={open:true};ssh.block='Transfer or I/O busy'
    assert.equal(ssh.canDisconnectFromPane,false,'SSH has no serial emergency exception')
    await ssh.disconnectFromPane();assert.deepEqual(ssh.calls,[])
})
