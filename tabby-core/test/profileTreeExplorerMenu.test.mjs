import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import pug from 'pug'
import { parseTemplate } from '@angular/compiler'
import { getOpenSessions, savedProfileKey } from '../src/components/profileTreeOpenSessions.ts'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const source = read('../src/components/profileTree.component.ts')
const ast = ts.createSourceFile('profileTree.component.ts', source, ts.ScriptTarget.Latest, true)
const names = ['currentOpenSession','openSessionContextMenu','closeOpenSession']
const cls=ast.statements.find(n=>ts.isClassDeclaration(n)&&n.name?.getText(ast)==='ProfileTreeComponent')
const methods=cls.members.filter(n=>names.includes(n.name?.getText(ast))).map(n=>n.getText(ast))
assert.equal(methods.length,names.length)
const Actual=new Function('savedProfileKey',ts.transpileModule('class Actual{'+methods.join('\n')+'}; return Actual',{
    compilerOptions:{target:ts.ScriptTarget.ES2020},
}).outputText)(savedProfileKey)
function fixture() {
    const tree=new Actual()
    const split={}, another={}
    const tab={effectivelyPinned:false,profile:{id:'a',type:'ssh'}}, sibling={effectivelyPinned:false,profile:{id:'b',type:'serial'}}, third={effectivelyPinned:false}
    const a={tab,root:split,title:'Board',ordinal:1,duplicateCount:3},
        b={tab:sibling,root:split,title:'Board',ordinal:2,duplicateCount:3},
        c={tab:third,root:another,title:'Board',ordinal:3,duplicateCount:3}
    tree.openSessions=[a,b,c]
    tree.isWindowsProfileTree=true
    tree.profileTreeDestroyed=false
    tree.closingOpenSession=false
    tree.translate={instant:(s,o)=>o?s.replace('{title}',o.title):s}
    const calls=[],pending=[]
    tree.platform={popupContextMenu:(menu,event)=>calls.push(['menu',menu,event]),showMessageBox:config=>{
        calls.push(['dialog',config])
        return new Promise(resolve=>pending.push(resolve))
    }}
    tree.activateOpenSession=entry=>calls.push(['focus',entry])
    tree.canRevealSavedProfile=profile=>!tree.filter && !!savedProfileKey(profile)
    tree.revealSavedProfile=(...args)=>calls.push(['locate',...args])
    tree.config={store:{commandBlacklist:[]}}
    tree.app={closeTab:async(...args)=>{calls.push(['close',...args])},renameTab:(...args)=>calls.push(['rename',...args])}
    const event={preventDefault(){calls.push(['prevent'])},stopPropagation(){calls.push(['stop'])}}
    const menu=entry=>{
        tree.openSessionContextMenu(entry,event)
        return calls.findLast(x=>x[0]==='menu')?.[1]
    }
    const decide=response=>pending.shift()({response})
    const sideEffects=()=>calls.filter(x=>['close','focus'].includes(x[0]))
    return {tree,a,b,c,split,another,calls,pending,event,menu,decide,sideEffects}
}
test('native context focus exact same-name pane; stale moved or removed identity is inert',()=>{
    const f=fixture(),menu=f.menu(f.b)
    assert.deepEqual(menu.map(x=>x.label),['Focus session','Rename session...','Close session...','Locate saved session'])
    menu[0].click()
    assert.deepEqual(f.sideEffects(),[['focus',f.b]])
    f.tree.openSessions=[f.a,{...f.b,root:f.another},f.c]
    menu[0].click()
    menu[2].click()
    assert.equal(f.sideEffects().length,1)
    assert.equal(f.pending.length,0)
    f.tree.openSessions=[]
    f.tree.openSessionContextMenu(f.a,f.event)
    assert.equal(f.calls.filter(x=>x[0]==='menu').length,1)
})
test('rename targets only the exact live row; late move/removal or policy change invalidates pending dialog',()=>{
    for(const change of [
        f=>{f.tree.openSessions=[f.a,{...f.b,root:f.another},f.c]},
        f=>{f.tree.openSessions=[f.a,f.c,{...f.b,tab:{}}]},
        f=>{f.tree.config.store.commandBlacklist=['core:rename-pane']},
    ]){
        const f=fixture(),menu=f.menu(f.b)
        assert.equal(menu[1].enabled,true)
        menu[1].click()
        const [,tab,current]=f.calls.find(x=>x[0]==='rename')
        assert.equal(tab,f.b.tab);assert.equal(current(),true)
        change(f)
        assert.equal(current(),false)
        menu[1].click()
        assert.equal(f.calls.filter(x=>x[0]==='rename').length,1)
    }
    const f=fixture();f.tree.config.store.commandBlacklist=['core:rename-pane']
    const menu=f.menu(f.b);assert.equal(menu[1].enabled,false)
    menu[1].click();assert.equal(f.calls.filter(x=>x[0]==='rename').length,0)
})
test('locate is exact saved profile-only, no focus, launch or rename; stale row and changed filter/profile invalidate it',()=>{
    const f=fixture(),menu=f.menu(f.b)
    assert.equal(menu[3].enabled,true)
    menu[3].click()
    const [,profile,current]=f.calls.find(x=>x[0]==='locate')
    assert.equal(profile,f.b.tab.profile);assert.equal(current(),true)
    f.tree.filter='filter';assert.equal(current(),false);menu[3].click()
    f.tree.filter='';f.b.tab.profile={id:'changed',type:'serial'}
    assert.equal(current(),false);menu[3].click()
    assert.equal(f.calls.filter(x=>x[0]==='locate').length,1)
    assert.deepEqual(f.sideEffects(),[])
    assert.equal(f.menu(f.c)[3].enabled,false)
})
test('native cancel is default, neither split root nor same-name siblings affected',async()=>{
    const f=fixture(),p=f.tree.closeOpenSession(f.b)
    const dialog=f.calls.find(x=>x[0]==='dialog')[1]
    assert.equal(dialog.defaultId,1);assert.equal(dialog.cancelId,1)
    assert.match(dialog.message,/Board \(2\/3\)/)
    assert.deepEqual(dialog.buttons,['Close','Cancel'])
    f.decide(1);await p
    assert.deepEqual(f.sideEffects(),[])
})
test('explicit close delegates only exact leaf with checks enabled and pinned override unset; waits for close completion',async()=>{
    const f=fixture();let release
    f.tree.app.closeTab=async(...args)=>{f.calls.push(['close',...args]);await new Promise(r=>release=r)}
    const p=f.tree.closeOpenSession(f.b);f.decide(0);await Promise.resolve()
    assert.deepEqual(f.sideEffects(),[['close',f.b.tab,true]])
    assert.equal(f.tree.closingOpenSession,true)
    await f.tree.closeOpenSession(f.c)
    assert.equal(f.pending.length,0)
    release();await p
    assert.equal(f.tree.closingOpenSession,false)
})
test('newly pinned, moved or vanished pane during confirmation cannot close',async()=>{
    for(const change of [
        f=>{f.b.tab.effectivelyPinned=true},
        f=>{f.tree.openSessions=[f.a,{...f.b,root:f.another},f.c]},
        f=>{f.tree.openSessions=[f.a,f.c,{...f.b,tab:{}}]},
    ]){
        const f=fixture(),p=f.tree.closeOpenSession(f.b)
        change(f);f.decide(0);await p
        assert.deepEqual(f.sideEffects(),[])
    }
})
test('already pinned close disabled and action inert; repeated requests do not open multiple dialogs',async()=>{
    const f=fixture();f.b.tab.effectivelyPinned=true
    const menu=f.menu(f.b);assert.equal(menu[2].enabled,false)
    menu[2].click();assert.equal(f.pending.length,0)
    const p=f.tree.closeOpenSession(f.a)
    await f.tree.closeOpenSession(f.c)
    assert.equal(f.pending.length,1)
    f.decide(1);await p
    assert.deepEqual(f.sideEffects(),[])
})
test('destroyed/non-Windows tree invalidates menu callbacks and outstanding confirmations even with stale rows',async()=>{
    for(const stale of [{profileTreeDestroyed:true},{isWindowsProfileTree:false}]){
        const f=fixture()
        const getter=cls.members.find(n=>ts.isGetAccessorDeclaration(n)&&n.name.getText(ast)==='openSessions')
        const actualGetter=new Function('getOpenSessions',ts.transpileModule('class ReadLive{'+getter.getText(ast)+'}; return ReadLive',{
            compilerOptions:{target:ts.ScriptTarget.ES2020},
        }).outputText)(getOpenSessions)
        Object.defineProperty(f.tree,'openSessions',Object.getOwnPropertyDescriptor(actualGetter.prototype,'openSessions'))
        Object.assign(f.tree.app,{tabs:[f.split,f.another],activeTab:f.split})
        f.tree.openSessionAdapter={leaves:r=>r===f.split?[f.a.tab,f.b.tab]:[f.c.tab],focusedLeaf:()=>f.b.tab,isSession:()=>true,title:()=>'Board'}
        const current=f.tree.openSessions.find(x=>x.tab===f.b.tab)
        const menu=f.menu(current),p=f.tree.closeOpenSession(current)
        Object.assign(f.tree,stale)
        menu[0].click();menu[2].click()
        f.decide(0);await p
        assert.deepEqual(f.sideEffects(),[])
        assert.equal(f.calls.filter(x=>x[0]==='dialog').length,1)
        Object.assign(f.tree,{profileTreeDestroyed:false,isWindowsProfileTree:true})
        const fresh=f.tree.closeOpenSession(current);f.decide(0);await fresh
        assert.deepEqual(f.sideEffects(),[['close',f.b.tab,true]])
    }
})
test('actual Pug binds native contextmenu only to opened session row and keeps normal activation',()=>{
    const parsed=parseTemplate(pug.render(read('../src/components/profileTree.component.pug')),'tree')
    assert.deepEqual(parsed.errors??[],[])
    const found=[]
    function visit(nodes){for(const n of nodes){if(n.name==='button'&&n.outputs?.some(x=>x.handler?.source?.includes('openSessionContextMenu(')))found.push(n);if(n.children)visit(n.children)}}
    visit(parsed.nodes)
    assert.equal(found.length,1);assert.equal(found[0].name,'button')
    assert.ok(found[0].attributes.some(x=>x.name==='aria-haspopup'&&x.value==='menu'))
    assert.ok(found[0].attributes.some(x=>x.name==='class'&&x.value.includes('open-session-row')))
    assert.ok(found[0].outputs.some(x=>x.name==='click'&&x.handler.source.includes('activateOpenSession')))
})
