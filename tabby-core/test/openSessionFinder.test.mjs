import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import { firstValueFrom, Subject } from 'rxjs'
import { filterOpenSessionEntries, getOpenSessions, selectOpenSession } from '../src/components/profileTreeOpenSessions.ts'
import { profileTreeEndpoint } from '../src/components/profileTreeSearch.ts'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const syntax = file => ts.createSourceFile(file, read(file), ts.ScriptTarget.Latest, true)
const type = (ast, name) => ast.statements.find(x => ts.isClassDeclaration(x) && x.name?.text === name)
const transpile = (text, env) => new Function(...Object.keys(env), ts.transpileModule(text, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, experimentalDecorators: true },
}).outputText)(...Object.values(env))
class SplitTabComponent {
    constructor (...tabs) { this.tabs = tabs; this.focused = tabs[0] }
    getAllTabs () { return this.tabs }
    getFocusedTab () { return this.focused }
    focus (tab) { this.focused = tab }
}
const modalAST = syntax('../src/components/openSessionFinderModal.component.ts')
const functions = modalAST.statements.filter(ts.isFunctionDeclaration).map(x => x.getText(modalAST).replace(/^export /, '')).join('\n')
const component = type(modalAST, 'OpenSessionFinderModalComponent').getText(modalAST)
    .replace(/^@Component\([\s\S]*?\n\}\)\s*/, '').replace('export class', 'class')
const { Modal, openSessionFinderAdapter } = transpile(functions + '\n' + component +
    '\nreturn { Modal: OpenSessionFinderModalComponent, openSessionFinderAdapter }', {
    SplitTabComponent, filterOpenSessionEntries, getOpenSessions, profileTreeEndpoint,
    ViewChild: () => () => {}, HostListener: () => () => {},
})
const commandAST = syntax('../src/commands.ts')
const findMethod = type(commandAST, 'CoreCommandProvider').members.find(x => x.name?.getText(commandAST) === 'findOpenSessions')
const Command = transpile('class Command { ' + findMethod.getText(commandAST) + ' }; return Command', {
    SplitTabComponent, openSessionFinderAdapter, selectOpenSession, firstValueFrom, OpenSessionFinderModalComponent: Modal,
    Platform: { Windows: 'win' },
})
const t = (title, name, type, options = {}) => ({ displayTitle:title, profile:{ name,type,options } })
const translate = { instant: x => x }
const fixture = () => {
    const a = t('Same','BuilderA','ssh',{host:'build-a.invalid',port:2222,get password(){assert.fail('credential read')}})
    const b = t('Same','BuilderB','ssh',{host:'build-b.invalid',port:22,get privateKeys(){assert.fail('key read')}})
    const c = t('Board','Board','serial',{port:'com47',get key(){assert.fail('key read')}})
    const invalid = t('Bad','Malformed','ssh',{host:'user:secret@server',port:22})
    const root = new SplitTabComponent(a,c), roots = [root,b,invalid,{displayTitle:'Settings'}]
    const app = { tabs:roots, activeTab:b, selectTab(tab){this.activeTab=tab} }
    const calls = []
    const target = { value:'',focus(){} }
    globalThis.document = { activeElement:target }
    const modal = new Modal(app, translate, { close:tab=>calls.push(tab), dismiss:()=>calls.push('dismiss') })
    const evt = (extra={}) => ({ currentTarget:target, preventDefault(){}, stopPropagation(){}, ...extra })
    const query = q => { modal.query=target.value=q }
    return { a,b,c,invalid,root,app,calls,target,modal,evt,query }
}
test('production live finder matches labels, exact safe endpoint and duplicate ordinals but never credentials or non-terminal tabs',()=>{
    const f=fixture()
    assert.equal(f.modal.entries.length,4)
    assert.deepEqual(f.modal.entries.filter(e=>e.title==='Same').map(e=>[e.ordinal,e.duplicateCount,e.active]),[[1,2,false],[2,2,true]])
    f.query('com47 serial');assert.deepEqual(f.modal.matches.map(e=>e.tab),[f.c])
    f.query('BUILD-A.INVALID:2222');assert.equal(f.modal.matches[0].tab,f.a)
    f.query('same 2/2');assert.equal(f.modal.matches[0].tab,f.b)
    f.query('secret');assert.equal(f.modal.matches.length,0)
    assert.equal(f.modal.entries.find(e=>e.tab===f.invalid).endpoint,'')
})
test('only a nonempty unique matching live identity is chosen on Enter release, not blank/ambiguous/IME or mismatched focus',()=>{
    const f=fixture()
    for(const q of ['','Same','missing']){
        f.query(q);f.modal.onSearchEnterDown(f.evt());f.modal.onSearchEnterUp(f.evt())
    }
    assert.deepEqual(f.calls,[])
    f.query('COM47');f.modal.onSearchEnterDown(f.evt({isComposing:true}));f.modal.onSearchEnterUp(f.evt({isComposing:true}))
    f.modal.onSearchEnterDown(f.evt({ctrlKey:true}));f.modal.onSearchEnterUp(f.evt({ctrlKey:true}))
    assert.deepEqual(f.calls,[])
    f.modal.onSearchEnterDown(f.evt())
    f.modal.onSearchEnterDown(f.evt({repeat:true}))
    assert.deepEqual(f.calls,[])
    f.modal.onSearchEnterUp(f.evt());assert.deepEqual(f.calls,[f.c])
    f.modal.onSearchEnterDown(f.evt());f.modal.onSearchEnterUp(f.evt());assert.deepEqual(f.calls,[f.c])
})
test('arrow keys focus only rendered rows in the modal and never select a session',()=>{
    const f=fixture()
    const rows=[{focus(){document.activeElement=this}},{focus(){document.activeElement=this}}]
    const modal={querySelectorAll:()=>rows}
    for(const target of [f.target,...rows]){
        target.closest=()=>modal
    }
    f.target.focus=()=>{document.activeElement=f.target}
    f.modal.searchInput={nativeElement:f.target}
    const arrow=(key,extra={})=>f.modal.navigateResults(f.evt({key,currentTarget:document.activeElement,...extra}))
    arrow('ArrowDown',{ctrlKey:true});assert.equal(document.activeElement,f.target)
    arrow('ArrowDown');assert.equal(document.activeElement,rows[0])
    arrow('ArrowDown');assert.equal(document.activeElement,rows[1])
    arrow('ArrowDown');assert.equal(document.activeElement,f.target)
    arrow('ArrowUp');assert.equal(document.activeElement,rows[1])
    arrow('ArrowUp');assert.equal(document.activeElement,rows[0])
    arrow('ArrowUp');assert.equal(document.activeElement,f.target)
    arrow('ArrowDown',{isComposing:true});assert.equal(document.activeElement,f.target)
    modal.querySelectorAll=()=>[]
    arrow('ArrowDown');assert.equal(document.activeElement,f.target)
    assert.deepEqual(f.calls,[])
})
test('old clicks and a pending Enter cannot select a replacement leaf with the same title or endpoint',()=>{
    const f=fixture()
    f.query('COM47')
    const old=f.modal.matches[0]
    f.modal.onSearchEnterDown(f.evt())
    const replacement=t('Board','Board','serial',{port:'com47'})
    f.root.tabs=[f.a,replacement]
    f.modal.onSearchEnterUp(f.evt())
    f.modal.choose(old)
    assert.deepEqual(f.calls,[])
    f.modal.choose(f.modal.matches[0]);assert.deepEqual(f.calls,[replacement])
})
test('Escape clears on release, again dismisses; explicit click resolves exact same-title leaf',()=>{
    const f=fixture()
    f.query('same')
    f.modal.onEscapeDown(f.evt());assert.equal(f.modal.query,'same')
    f.modal.onEscapeUp(f.evt());assert.equal(f.modal.query,'');assert.deepEqual(f.calls,[])
    f.modal.onEscapeDown(f.evt());f.modal.onEscapeUp(f.evt());assert.deepEqual(f.calls,['dismiss'])
    const f2=fixture()
    f2.query('Same');f2.modal.choose(f2.modal.matches[0]);assert.deepEqual(f2.calls,[f2.a])
})
test('modal command holds hotkey suppression through actual hidden boundary, re-resolves moved leaf, balances cancel and errors',async()=>{
    const f=fixture(), calls=[]
    let level=0, result, hide
    const cmd=Object.assign(new Command(),{
        app:f.app, translate,hostApp:{platform:'win'},
        hotkeys:{clearCurrentKeystrokes:()=>calls.push('clear'),disable:()=>{level++;calls.push('disable')},enable:()=>{level--;calls.push('enable')}},
        ngbModal:{open(type,opts){assert.equal(type,Modal);assert.equal(opts.keyboard,false);hide=new Subject();return{hidden:hide,result:new Promise(r=>{result=r})}}},
    })
    const closing=cmd.findOpenSessions()
    await cmd.findOpenSessions()
    assert.equal(level,1)
    result(f.c);await Promise.resolve()
    assert.equal(f.app.activeTab,f.b)
    const moved=new SplitTabComponent(f.c)
    f.root.tabs=[f.a];f.app.tabs=[f.root,f.b,moved];hide.next()
    await closing
    assert.equal(f.app.activeTab,moved);assert.equal(moved.focused,f.c);assert.equal(level,0)
    assert.deepEqual(calls,['clear','disable','clear','enable'])
    const stale=cmd.findOpenSessions();f.app.tabs=[f.root,f.b];result(f.c);hide.next();await stale
    assert.equal(f.app.activeTab,moved) // no replacement focus
    cmd.ngbModal.open=()=>{throw new Error('modal error')}
    await assert.rejects(cmd.findOpenSessions(),/modal error/)
    assert.equal(level,0);assert.equal(cmd.findingOpenSessions,false)
    cmd.ngbModal.open=()=>{hide=new Subject();return{hidden:hide,result:Promise.reject(new Error('cancel'))}}
    const cancelled=cmd.findOpenSessions();hide.next();await cancelled
    assert.equal(level,0)
})
test('real Pug/Angular templates expose the standalone action even when the sidebar is hidden and keep saved search unchanged',()=>{
    const files=['openSessionFinderModal.component.pug','profileTree.component.pug','appRoot.component.pug']
    for(const file of files){
        const url=new URL('../src/components/'+file,import.meta.url)
        const html=pug.render(readFileSync(url,'utf8'),{require:path=>readFileSync(new URL(path,url),'utf8')})
        const parsed=parseTemplate(html,file)
        assert.deepEqual(parsed.errors??[],[],parsed.errors?.map(x=>x.msg).join('\n'))
    }
    assert.match(read('../src/components/appRoot.component.pug'),/workspace-tab-finder/ )
    assert.match(read('../src/components/appRoot.component.pug'),/runWorkspaceAction\("core:find-open-sessions"\)/)
    assert.match(read('../src/components/profileTree.component.pug'),/openUniqueSearchResult\(\$event\)/)
    assert.match(read('../src/components/profileTree.component.pug'),/findOpenSessions\(\)/)
    assert.doesNotMatch(read('../src/components/openSessionFinderModal.component.ts'),/launchProfile|sendInput|newTab|connect\(/)
    assert.match(read('../src/index.ts'),/OpenSessionFinderModalComponent,/)
})
