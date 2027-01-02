import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { test } from 'node:test'

const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const base = source('../src/api/baseTerminalTab.component.ts')
const helper = source('../src/helpers.ts')
const normalizePasteLineEndings = new Function(stripTypeScriptTypes(helper.slice(helper.indexOf('export function normalizePasteLineEndings')).replace('export function','function'), {mode:'transform'}) + '\nreturn normalizePasteLineEndings')()
const method = (start: string, end: string) => {
    const offset = base.indexOf(start)
    assert.ok(offset >= 0)
    const last = base.indexOf(end,offset)
    assert.ok(last > offset)
    return base.slice(offset,last)
}
class SplitTabComponent {}
class Parent {
    destroy () {}
    ngOnDestroy () {}
}
// Exercise the actual paste/send and session/pane lifecycle implementations.
// Angular, terminal rendering and transport are isolated test adapters.
const body = 'class PasteHarness extends Parent { pasteSessionGeneration = 0; ' +
    method('    async paste (','    /**\n     * Applies the user settings') +
    method('    sendInput (','    /**\n     * Feeds input into the terminal frontend') +
    method('    setSession (','    showToolbar ()') +
    method('    ngOnDestroy ()','    protected detachTermContainerHandlers ()') +
    method('    protected async handleRightMouseUp (','    protected attachTermContainerHandlers ()') + '}'
const Terminal = new Function('Parent','normalizePasteLineEndings','OSC_FOCUS_IN','OSC_FOCUS_OUT','SplitTabComponent',
    stripTypeScriptTypes(body,{mode:'transform'})+'\nreturn PasteHarness')(
        Parent,normalizePasteLineEndings,Buffer.from('\x1b[I'),Buffer.from('\x1b[O'),SplitTabComponent)
function deferred () {
    let resolve, reject
    const promise = new Promise((a,b)=>{resolve=a;reject=b})
    return {promise,resolve,reject}
}
function session () {
    const writes = []
    return { open:true, writes, feedFromTerminal: data=>writes.push(data.toString('utf8')),
        async destroy () { this.open=false } }
}
function fixture(data='alpha\nbeta',terminalSettings={},options={}) {
    const dialog=deferred(), prompts=[], notices=[]
    const sideEffects={scrolls:0,focus:0,copied:0,cleared:0}
    const terminal=new Terminal()
    terminal.sessionChanged={next(){}}
    terminal.attachSessionHandlers=()=>{}
    terminal.detachSessionHandlers=()=>{}
    terminal.detachTermContainerHandlers=()=>{}
    terminal.stopSpinner=()=>{}
    terminal.output=terminal.binaryOutput=terminal.frontendReady={complete(){}}
    terminal.content={nativeElement:{remove(){}}}
    terminal.decorators=[]
    terminal.translate={instant:s=>s}
    terminal.notifications={error:m=>notices.push(m)}
    terminal.config={enabledServices:()=>[],store:{terminal:{
        bracketedPaste:false,warnOnMultilinePaste:true,trimWhitespaceOnPaste:true,
        replaceNewlinesWithSpacesOnPaste:false,scrollOnInput:false,...terminalSettings,
    }}}
    terminal.platform={
        readClipboard:()=>data,
        showMessageBox: async prompt=>{prompts.push(prompt);return dialog.promise},
    }
    terminal.frontend={supportsBracketedPaste:()=>true,scrollToBottom(){sideEffects.scrolls++},detach(){},destroy(){},
        focus(){sideEffects.focus++},getSelection:()=>options.selection??'',copySelection(){sideEffects.copied++},clearSelection(){sideEffects.cleared++}}
    terminal.alternateScreenActive=options.alternateScreenActive??false
    const first=session()
    terminal.setSession(first)
    return {terminal,first,dialog,prompts,notices,sideEffects}
}

test('multi-line warning defaults to Cancel and explicit Paste preserves payload', async () => {
    const f=fixture()
    const pending=f.terminal.paste()
    assert.equal(f.prompts.length,1)
    assert.deepEqual(f.prompts[0].buttons,['Paste','Cancel'])
    assert.equal(f.prompts[0].defaultId,1)
    assert.equal(f.prompts[0].cancelId,1)
    assert.deepEqual(f.first.writes,[])
    f.dialog.resolve({response:0})
    await pending
    assert.deepEqual(f.first.writes,['alpha\rbeta'])
})
test('Cancel, closed window and unexpected dialog results do not transmit',async()=>{
    for(const result of [{response:1},{response:-1},{response:2},{response:'0'},{response:NaN},{},null,undefined]){
        const f=fixture()
        const pending=f.terminal.paste()
        f.dialog.resolve(result)
        await pending
        assert.deepEqual(f.first.writes,[])
    }
})
test('native confirmation rejection never transmits or escapes as an unhandled rejection',async()=>{
    const f=fixture()
    const pending=f.terminal.paste()
    f.dialog.reject(Error('fixture dialog failed'))
    await assert.doesNotReject(pending)
    assert.deepEqual(f.first.writes,[])
    assert.deepEqual(f.notices,['Unable to confirm clipboard paste'])
})
test('actual session replacement while confirming never delivers clipboard to a new connection',async()=>{
    const f=fixture()
    const pending=f.terminal.paste()
    const replacement=session()
    f.terminal.setSession(replacement)
    f.dialog.resolve({response:0})
    await pending
    assert.deepEqual(f.first.writes,[])
    assert.deepEqual(replacement.writes,[])
})
test('frontend replacement while confirming invalidates the obsolete target even if the session object remains live',async()=>{
    const f=fixture()
    const pending=f.terminal.paste()
    f.terminal.frontend={...f.terminal.frontend}
    f.dialog.resolve({response:0})
    await pending
    assert.deepEqual(f.first.writes,[])
})
test('the approved text is the original clipboard snapshot, not a later clipboard value',async()=>{
    const f=fixture()
    const pending=f.terminal.paste()
    f.terminal.platform.readClipboard=()=> 'different\ncontent'
    f.dialog.resolve({response:0})
    await pending
    assert.deepEqual(f.first.writes,['alpha\rbeta'])
})
test('detach and reattach of the same session object invalidates the older confirmation generation',async()=>{
    const f=fixture()
    const pending=f.terminal.paste()
    f.terminal.setSession(null)
    f.terminal.setSession(f.first)
    f.dialog.resolve({response:0})
    await pending
    assert.deepEqual(f.first.writes,[])
})
test('disconnected original session cannot receive a confirmed multi-line paste',async()=>{
    const f=fixture()
    const pending=f.terminal.paste()
    f.first.open=false
    f.dialog.resolve({response:0})
    await pending
    assert.deepEqual(f.first.writes,[])
})
test('actual pane destroy and Angular view destruction invalidate pending confirmation',async()=>{
    for(const close of ['destroy','ngOnDestroy']){
        const f=fixture()
        const pending=f.terminal.paste()
        await f.terminal[close]()
        f.dialog.resolve({response:0})
        await pending
        assert.deepEqual(f.first.writes,[])
    }
})
test('a multi-line paste cannot open a confirmation for a disconnected or missing frontend',async()=>{
    for(const invalid of ['session','frontend']){
        const f=fixture()
        if(invalid==='session')f.first.open=false
        else f.terminal.frontend=undefined
        f.dialog.resolve({response:0})
        await f.terminal.paste()
        assert.deepEqual(f.prompts,[])
        assert.deepEqual(f.first.writes,[])
    }
})
test('long preview explicitly says it is truncated, and only an explicit approval sends all content',async()=>{
    const clipboard='first\n'+'x'.repeat(1600)
    const f=fixture(clipboard)
    const pending=f.terminal.paste()
    assert.match(f.prompts[0].detail,/Preview truncated. The entire clipboard will be pasted./)
    assert.ok(f.prompts[0].detail.endsWith('x'.repeat(994)))
    f.dialog.resolve({response:0});await pending
    assert.deepEqual(f.first.writes,[clipboard.replace('\n','\r')])
})
test('single-line, flatten, warning-disabled and alternate-screen paste preserve existing semantics',async()=>{
    const cases=[
        ['  ls  \n',{bracketedPaste:true},{},'\x1b[200~ls\x1b[201~'],
        ['a\nb',{replaceNewlinesWithSpacesOnPaste:true},{},'a b'],
        ['a\nb',{warnOnMultilinePaste:false},{},'a\rb'],
        ['a\nb',{bracketedPaste:true},{alternateScreenActive:true},'\x1b[200~a\rb\x1b[201~'],
        ['  hello  ',{trimWhitespaceOnPaste:false},{},'  hello  '],
    ]
    for(const [data,settings,options,expected] of cases){
        const f=fixture(data,settings,options)
        await f.terminal.paste()
        assert.deepEqual(f.prompts,[])
        assert.deepEqual(f.first.writes,[expected])
    }
})
test('approved multiline retains bracketed-paste support and an empty clipboard emits no framing',async()=>{
    const f=fixture('a\nb',{bracketedPaste:true})
    const pending=f.terminal.paste()
    f.dialog.resolve({response:0});await pending
    assert.deepEqual(f.first.writes,['\x1b[200~a\rb\x1b[201~'])
    const empty=fixture('',{bracketedPaste:true})
    await empty.terminal.paste()
    assert.deepEqual(empty.first.writes,[])
})


test('Windows clipboard right-click preserves selection copy or ordinary paste without changing routing or scroll',async()=>{
    const selected=fixture('not sent',{rightClick:'clipboard',scrollOnInput:true},{selection:'selected'})
    selected.terminal.rightMouseDownTime=Date.now()
    const event={preventDefault(){},stopPropagation(){}}
    await selected.terminal.handleRightMouseUp(event)
    assert.deepEqual(selected.first.writes,[])
    assert.deepEqual(selected.sideEffects,{scrolls:0,focus:1,copied:1,cleared:1})
    const plain=fixture('command',{rightClick:'clipboard',scrollOnInput:true})
    plain.terminal.rightMouseDownTime=Date.now()
    await plain.terminal.handleRightMouseUp(event)
    assert.deepEqual(plain.first.writes,['command'])
    assert.deepEqual(plain.sideEffects,{scrolls:1,focus:1,copied:0,cleared:0})
})

test('scroll-on-input only follows actual approved transmission, not cancelled paste or OSC focus sequences',async()=>{
    const cancel=fixture('a\nb',{scrollOnInput:true})
    const pending=cancel.terminal.paste()
    cancel.dialog.resolve({response:1});await pending
    assert.equal(cancel.sideEffects.scrolls,0)
    cancel.terminal.sendInput(Buffer.from('\x1b[I'))
    cancel.terminal.sendInput(Buffer.from('\x1b[O'))
    assert.equal(cancel.sideEffects.scrolls,0)
    const approve=fixture('a\nb',{scrollOnInput:true})
    const accepted=approve.terminal.paste()
    approve.dialog.resolve({response:0});await accepted
    assert.equal(approve.sideEffects.scrolls,1)
})


test('non-whitespace control clipboard always requires visible default-Cancel approval', async () => {
    for (const byte of ['\x00','\x03','\x1b','\x7f','\x9b','\x0b']) {
        const data = 'literal\\text' + byte + 'safe'
        const f = fixture(data, {warnOnMultilinePaste:false}, {alternateScreenActive:true})
        const pending=f.terminal.paste()
        assert.equal(f.prompts[0].message,'Paste text containing control characters?')
        assert.ok(f.prompts[0].detail.includes('\\x'+byte.charCodeAt(0).toString(16).padStart(2,'0')))
        assert.ok(f.prompts[0].detail.includes('literal\\\\text'))
        assert.equal(f.prompts[0].defaultId,1)
        assert.equal(f.prompts[0].cancelId,1)
        assert.deepEqual(f.first.writes,[])
        f.dialog.resolve({response:1})
        await pending
        assert.deepEqual(f.first.writes,[])
    }
    const approved=fixture('safe\x03',{warnOnMultilinePaste:false})
    const pending=approved.terminal.paste()
    // An auto-repeat/concurrent paste cannot enqueue a second confirmation.
    await approved.terminal.paste()
    assert.equal(approved.prompts.length,1)
    approved.dialog.resolve({response:0})
    await pending
    assert.deepEqual(approved.first.writes,['safe\x03'])
})
test('embedded end marker refuses wrapped payload and stale control approval cancels', async () => {
    for(const marker of ['\x1b[201~','\x9b201~']){
        const bad=fixture('safe'+marker+'remain',{bracketedPaste:true})
        await bad.terminal.paste()
        assert.equal(bad.prompts.length,0)
        assert.match(bad.notices[0],/end marker/)
        assert.deepEqual(bad.first.writes,[])
    }
    const modes=fixture('safe\x1b',{bracketedPaste:true})
    const pending=modes.terminal.paste()
    modes.terminal.frontend.supportsBracketedPaste=()=>false
    modes.dialog.resolve({response:0})
    await pending
    assert.deepEqual(modes.first.writes,[])
    const stale=fixture('safe\x03')
    const waiting=stale.terminal.paste()
    stale.terminal.setSession(session())
    stale.dialog.resolve({response:0})
    await waiting
    assert.deepEqual(stale.first.writes,[])
    assert.deepEqual(stale.terminal.session.writes,[])
})
