import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require = createRequire(import.meta.url)
const source = p => readFileSync(new URL('../src/' + p, import.meta.url), 'utf8')
function loadClass(text, name, imports = {}) {
    const js = ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, experimentalDecorators: true } }).outputText
    const exports = {}
    new Function('exports', 'require', 'setImmediate', js)(exports, name => {
        if (name in imports) { return imports[name] }
        if (name.endsWith('.svg')) { return '' }
        throw Error('Unexpected import: ' + name)
    }, setImmediate)
    return exports[name]
}
function methodClass(text, name) {
    const ast = ts.createSourceFile('source.ts', text, ts.ScriptTarget.Latest, true)
    const methods = ast.statements.filter(ts.isClassDeclaration).flatMap(x => x.members).filter(m => ts.isMethodDeclaration(m) && m.name.getText(ast) === name)
    assert.equal(methods.length, 1, 'real method must exist')
    return loadClass('export class Methods {' + methods[0].getText(ast) + '}', 'Methods')
}
function suite(panelText, baseText, xtermText) {
    const angular = { Component: () => x => x, Input: () => () => {}, Output: () => () => {}, HostListener: () => () => {}, ViewChild: () => () => {}, EventEmitter: class {} }
    const wholeWordMarkPattern=loadClass(source('frontends/literalMarkPattern.ts'),'wholeWordMarkPattern')
    const PINNED_MARK_PALETTE=loadClass(source('frontends/literalMarkPattern.ts'),'PINNED_MARK_PALETTE')
    const SearchPanel = loadClass(panelText, 'SearchPanelComponent', {'@angular/core': angular, rxjs: require('rxjs'), 'tabby-core': {}, '../frontends/frontend': {}, '../frontends/literalMarkPattern': {wholeWordMarkPattern,PINNED_MARK_PALETTE}})
    const Show = methodClass(baseText, 'showSearch')
    const Cancel = methodClass(xtermText, 'cancelSearch')
    const calls = []
    const config = {store:{terminal:{searchOptions:{regex:false,wholeWord:false,caseSensitive:false}}},save:()=>{calls.push(['save'])}}
    const notices = []
    const panel = new SearchPanel({notice:n=>notices.push(n)}, {instant:x=>x}, config, {runOutsideAngular:f=>f(),run:f=>f()})
    // Synthetic scrollback adapter; no transport, no write/keyboard injection.
    // The source component and method bodies are real; native xterm is covered by packaged GUI QA.
    const history = '\x1b[31mWARN\x1b[0m line zero\nwarn line one\nWARN line two\n中文 history'
    const bytes = Buffer.from(history)
    let focus=0,decorations=0
    const frontend = {getSelection:()=> 'WARN', search:{clearDecorations:()=>{decorations++}}, focus:()=>{focus++},
        findPrevious:(q,opts)=>{calls.push(['find',q,{...opts}]);const text=history.replace(/\x1b\[[0-9;]*m/g,'');const matches=text.match(new RegExp(opts.regex?q:q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'), 'g'+(opts.caseSensitive?'':'i')))||[];return {resultCount:matches.length}},
        findNext(q,opts){return this.findPrevious(q,opts)},
        cancelSearch:Cancel.prototype.cancelSearch,
        sendInput(){assert.fail('search invoked transport')},write(){assert.fail('search modified terminal output')}}
    panel.frontend=frontend
    let inputFocus=0, select=0
    const input={value:'',focus:()=>{inputFocus++},select:()=>{select++}}
    const base={frontend,hasFocus:true,showSearchPanel:false,searchPanel:panel,cancelSearchCloseFocus(){},element:{nativeElement:{querySelector:()=>input}}}
    const settle = async()=>{await new Promise(r=>setTimeout(r,300))}
    return {panel,base,input,calls,notices,bytes,history,frontend,open:()=>Show.prototype.showSearch.call(base),settle,focus:()=>focus,decorations:()=>decorations,inputFocus:()=>inputFocus,select:()=>select}
}
test('selected history word changes Angular model, immediately searches active pane, and stays local',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    s.open()
    await s.settle()
    assert.equal(s.input.value,'WARN')
    assert.equal(s.panel.query,'WARN')
    assert.equal(s.panel.state.resultCount,3)
    assert.equal(s.inputFocus(),1);assert.equal(s.select(),1)
    assert.equal(s.calls.filter(x=>x[0]==='find').length,1)
    s.panel.options.caseSensitive=true
    s.panel.saveSearchOptions()
    await s.settle()
    assert.equal(s.panel.state.resultCount,2)
    assert.equal(s.calls.filter(x=>x[0]==='save').length,1)
    // Clearing a live search must clear decorations without focusing terminal.
    s.panel.query=''
    s.panel.onQueryChange()
    await s.settle()
    assert.equal(s.panel.state.resultCount,0)
    assert.equal(s.decorations(),1)
    assert.equal(s.focus(),0)
    // Explicit Close keeps existing terminal focus behavior.
    s.frontend.cancelSearch()
    assert.equal(s.decorations(),2);assert.equal(s.focus(),1)
    assert.deepEqual(Buffer.from(s.history),s.bytes)
    s.panel.ngOnDestroy()
})
test('pending selection/search does not act after pane/frontend change or destroy',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    s.open()
    s.base.frontend={...s.frontend}
    await s.settle()
    assert.equal(s.inputFocus(),0)
    assert.equal(s.panel.query,'')
    assert.equal(s.calls.length,0)
    s.base.frontend=s.frontend
    s.open()
    s.base.hasFocus=false
    await s.settle()
    assert.equal(s.inputFocus(),0)
    assert.equal(s.calls.length,0)
    s.panel.setQueryFromSelection('中文')
    s.panel.ngOnDestroy()
    await s.settle()
    assert.equal(s.calls.length,0)
})

test('multi-mark escapes literal terms, navigates, and preserves normal regex settings',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    s.panel.toggleMultiMark()
    s.panel.query='WARN|中文|WARN|w.ar'
    s.panel.onQueryChange()
    await s.settle()
    assert.equal(s.panel.state.resultCount,4)
    const call=s.calls.filter(x=>x[0]==='find').at(-1)
    assert.equal(call[2].regex,true)
    assert.equal(s.panel.options.regex,false)
    s.panel.query=String.raw`a\|b|c\\d|[x]`
    s.panel.findNext()
    const re=new RegExp(s.calls.filter(x=>x[0]==='find').at(-1)[1],'g')
    assert.deepEqual('a|b c\\d [x] axb'.match(re),['a|b','c\\d','[x]'])
    s.panel.toggleMultiMark()
    s.panel.query='WARN|warn';s.panel.findPrevious()
    assert.equal(s.calls.filter(x=>x[0]==='find').at(-1)[2].regex,false)
    assert.equal(s.focus(),0)
    s.panel.ngOnDestroy()
})
test('multi-mark rejects oversized input before searching and clears decoration safely',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    s.panel.toggleMultiMark()
    for(const query of ['a'.repeat(129),Array.from({length:17},(_,i)=>'q'+i).join('|'),'a'.repeat(1025)]) {
        s.panel.query=query;s.panel.onQueryChange();s.panel.findNext()
        assert.equal(s.panel.invalidMark,true)
    }
    await s.settle()
    assert.equal(s.calls.filter(x=>x[0]==='find').length,0)
    assert.equal(s.focus(),0)
    assert.equal(s.decorations(),5) // toggle and empty draft, then 3 invalid drafts
    s.panel.query='WARN';s.panel.onQueryChange();await s.settle()
    assert.equal(s.panel.invalidMark,false);assert.equal(s.panel.state.resultCount,3)
    s.panel.ngOnDestroy()
})
test('live result updates are pane-local, ignored while editing, and unsubscribed on destroy',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    const a=new (require('rxjs').Subject)(),b=new (require('rxjs').Subject)()
    s.frontend.searchResults$=a;s.panel.ngOnChanges({frontend:{firstChange:true}})
    s.panel.query='WARN';s.panel.onQueryChange()
    a.next({resultCount:100});assert.equal(s.panel.state.resultCount,0)
    await s.settle();assert.equal(s.panel.state.resultCount,3)
    a.next({resultCount:4});assert.equal(s.panel.state.resultCount,4)
    s.panel.frontend={...s.frontend,searchResults$:b};s.panel.ngOnChanges({frontend:{firstChange:false}})
    a.next({resultCount:100});assert.equal(s.panel.state.resultCount,0)
    s.panel.query='中文';s.panel.onQueryChange();await s.settle()
    b.next({resultCount:2});assert.equal(s.panel.state.resultCount,2)
    s.panel.ngOnDestroy();b.next({resultCount:3});assert.equal(s.panel.state.resultCount,2)
})
test('pin snapshots literal marks without changing search, and can clear a pane-local pin after reopening',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    let stored=null
    s.frontend.setPinnedMarks=o=>{stored=o};s.frontend.hasPinnedMarks=()=>!!stored
    s.panel.toggleMultiMark();s.panel.query=String.raw`a\|b|WARN`;s.panel.onQueryChange();await s.settle()
    const before=s.panel.state;s.panel.togglePinnedMarks()
    assert.deepEqual(stored,{terms:['a|b','WARN'],caseSensitive:false,wholeWord:false})
    assert.equal(s.panel.state,before);assert.equal(s.panel.pinned,true);assert.equal(s.focus(),0)
    s.panel.ngOnDestroy();assert.ok(stored)
    const other=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    other.panel.frontend=s.frontend;other.panel.ngOnChanges({frontend:{firstChange:true}})
    assert.equal(other.panel.pinned,true);other.panel.togglePinnedMarks();assert.equal(stored,null);assert.equal(other.panel.pinned,false)
    other.panel.ngOnDestroy()
})

test('multi literal whole word backtracks to shorter valid term without changing raw regex mode',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    s.panel.toggleMultiMark();s.panel.options.wholeWord=true;s.panel.query='foo|foo bar';s.panel.findNext()
    const q=s.calls.filter(x=>x[0]==='find').at(-1)[1]
    assert.deepEqual('foo barz prefixfoo foo|foo 中文foo foo中文'.match(new RegExp(q,'g')),['foo','foo','foo'])
    s.panel.toggleMultiMark();s.panel.options.regex=true;s.panel.query='foo|foo bar';s.panel.findNext()
    assert.equal(s.calls.filter(x=>x[0]==='find').at(-1)[1],'foo|foo bar')
    s.panel.ngOnDestroy()
})
test('per-pattern management preserves pane options/colors, validates add limits and unsubscribes old pane',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    const updates=new (require('rxjs').Subject)();let snapshot={patterns:[{text:'WARN',color:'#a33131',enabled:true,matches:3},{text:'ERR',color:'#255c9e',enabled:true,matches:1}],caseSensitive:true,wholeWord:true,scannedRows:5,limited:false}
    s.frontend.pinnedMarkResults$=updates;s.frontend.hasPinnedMarks=()=>!!snapshot;s.frontend.getPinnedMarkSnapshot=()=>snapshot
    s.frontend.setPinnedMarks=options=>{snapshot=options&&{...options,patterns:options.patterns.map(p=>({...p,matches:0})),scannedRows:0,limited:false};updates.next(snapshot)}
    s.panel.ngOnChanges({frontend:{firstChange:true}});assert.equal(s.panel.showPinnedPatterns,false);s.panel.togglePinnedManager();assert.equal(s.panel.showPinnedPatterns,true)
    s.panel.togglePinnedPattern('WARN');assert.equal(snapshot.patterns[0].enabled,false);assert.equal(snapshot.patterns[1].color,'#255c9e')
    s.panel.recolorPinnedPattern('ERR','#006f77');assert.equal(snapshot.patterns[1].color,'#006f77');s.panel.recolorPinnedPattern('ERR','url(bad)');assert.equal(snapshot.patterns[1].color,'#006f77')
    s.panel.multiMark=true;s.panel.query='WARN|TAIL';assert.equal(s.panel.canAddPinnedTerms,true);s.panel.addPinnedTerms();assert.deepEqual(snapshot.patterns.map(p=>p.text),['WARN','ERR','TAIL'])
    assert.equal(snapshot.patterns[0].enabled,false);assert.equal(snapshot.caseSensitive,true);assert.equal(snapshot.wholeWord,true)
    s.panel.query=Array.from({length:15},(_,i)=>'n'+i).join('|');assert.equal(s.panel.canAddPinnedTerms,false);s.panel.addPinnedTerms();assert.equal(snapshot.patterns.length,3)
    s.panel.removePinnedPattern('ERR');assert.deepEqual(snapshot.patterns.map(p=>p.text),['WARN','TAIL'])
    const otherUpdates=new (require('rxjs').Subject)();s.panel.frontend={...s.frontend,pinnedMarkResults$:otherUpdates,hasPinnedMarks:()=>false,getPinnedMarkSnapshot:()=>null};s.panel.ngOnChanges({frontend:{firstChange:false}})
    assert.equal(s.panel.showPinnedPatterns,false);assert.equal(s.panel.pinnedState,null);updates.next(snapshot);assert.equal(s.panel.pinnedState,null)
    s.panel.ngOnDestroy();otherUpdates.next(snapshot);assert.equal(s.panel.pinnedState,null)
})

test('pane-local Find mark uses exact enabled literal and existing search without saving or changing pins',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    const pattern={text:String.raw`a|b\中`,color:'#a33131',enabled:true,matches:1}
    const disabled={text:'disabled',color:'#255c9e',enabled:false,matches:0}
    const snapshot={patterns:[pattern,disabled],caseSensitive:true,wholeWord:false,scannedRows:10,limited:false}
    s.frontend.getPinnedMarkSnapshot=()=>({...snapshot,patterns:snapshot.patterns.map(p=>({...p}))})
    s.frontend.setPinnedMarks=()=>assert.fail('Find rewrote pins')
    s.panel.pinnedState=snapshot;s.panel.showPinnedPatterns=true;s.panel.queryInput={nativeElement:s.input}
    s.panel.query='original';s.panel.options.regex=true;s.panel.options.caseSensitive=false;s.panel.options.wholeWord=true
    for(const stale of [{...pattern},disabled])s.panel.findPinnedPattern(stale)
    assert.equal(s.panel.query,'original');assert.equal(s.calls.length,0)
    s.frontend.getPinnedMarkSnapshot=()=>({...snapshot,patterns:[]});s.panel.findPinnedPattern(pattern)
    assert.equal(s.panel.query,'original')
    s.frontend.getPinnedMarkSnapshot=()=>({...snapshot,patterns:snapshot.patterns.map(p=>({...p}))})
    s.panel.findPinnedPattern(pattern);await s.settle()
    assert.equal(s.panel.multiMark,true);assert.equal(s.panel.query,String.raw`a\|b\\中`)
    const call=s.calls.filter(c=>c[0]==='find').at(-1);assert.equal(call[2].regex,true);assert.equal(call[2].caseSensitive,true)
    const regexp=new RegExp(call[1],'g');assert.deepEqual(String.raw`a|b\中 ab中 axb中`.match(regexp),[pattern.text])
    assert.deepEqual(snapshot.patterns,[pattern,disabled]);assert.equal(s.calls.filter(c=>c[0]==='save').length,0);assert.equal(s.focus(),0);assert.equal(s.inputFocus(),1)
    s.panel.toggleMultiMark();assert.equal(s.panel.query,'original');assert.equal(s.panel.options.caseSensitive,false);assert.equal(s.panel.options.wholeWord,true)
    s.panel.findPinnedPattern(pattern);s.panel.findPinnedPattern(pattern)
    s.panel.options.caseSensitive=false;s.panel.saveSearchOptions()
    assert.equal(s.panel.options.caseSensitive,false);assert.equal(s.panel.options.wholeWord,true)
    assert.equal(s.panel.config.store.terminal.searchOptions.caseSensitive,false);assert.equal(s.panel.config.store.terminal.searchOptions.wholeWord,true)
    assert.equal(s.calls.filter(x=>x[0]==='save').length,1)
    s.panel.findPinnedPattern(pattern);assert.equal(s.panel.options.caseSensitive,true);assert.equal(s.panel.options.wholeWord,false)
    s.panel.showPinnedPatterns=false;s.panel.ngOnChanges({frontend:{firstChange:false}})
    assert.equal(s.panel.multiMark,false);assert.equal(s.panel.options.caseSensitive,false);assert.equal(s.panel.options.wholeWord,true)
    s.panel.ngOnDestroy()
})

test('all search modes report the tracked highlight cap and unknown selection index truthfully',()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    for(const [multiMark,regex] of [[false,false],[false,true],[true,true]]){
        s.panel.multiMark=multiMark;s.panel.options.regex=regex
        s.panel.state={resultCount:999,resultIndex:5}
        assert.equal(s.panel.searchCounter,'6 / 999')
        assert.doesNotMatch(s.panel.searchCounterTitle,/At least/)
        s.panel.state={resultCount:1000,resultIndex:999}
        assert.equal(s.panel.searchCounter,'1000 / 1000+')
        assert.match(s.panel.searchCounterTitle,/At least 1000.*tracked and highlighted/)
        s.panel.state={resultCount:1000,resultIndex:-1}
        assert.equal(s.panel.searchCounter,'– / 1000+')
        s.panel.state={resultCount:1}
        assert.equal(s.panel.searchCounter,'– / 1')
    }
    s.panel.ngOnDestroy()
})

test('malformed regex clears only prior search result, skips addon, then restores literal/mark without saving settings',async()=>{
    const s=suite(source('components/searchPanel.component.ts'),source('api/baseTerminalTab.component.ts'),source('frontends/xtermFrontend.ts'))
    let clearSelection=0;s.frontend.clearSelection=()=>clearSelection++
    s.panel.options.regex=true;s.panel.query='WARN';s.panel.findNext()
    assert.equal(s.panel.state.resultCount,3)
    const before=s.calls.filter(x=>x[0]==='find').length
    s.panel.query='[';s.panel.onQueryChange();s.panel.findNext();s.panel.findPrevious()
    await s.settle()
    assert.equal(s.panel.invalidRegex,true);assert.equal(s.panel.invalidMark,false)
    assert.equal(s.panel.searchCounter,'Invalid regex');assert.equal(s.panel.state.resultCount,0)
    assert.equal(clearSelection,1);assert.equal(s.calls.filter(x=>x[0]==='find').length,before)
    assert.equal(s.decorations(),1);assert.equal(s.focus(),0)
    s.panel.toggleMultiMark();await s.settle()
    assert.equal(s.panel.invalidRegex,false);assert.equal(s.panel.options.regex,true)
    assert.equal(s.calls.filter(x=>x[0]==='find').at(-1)[1],String.raw`\[`)
    s.panel.toggleMultiMark();await s.settle()
    assert.equal(s.panel.query,'[');assert.equal(s.panel.invalidRegex,true);assert.equal(s.panel.options.regex,true)
    assert.equal(s.calls.filter(x=>x[0]==='save').length,0)
    s.panel.ngOnDestroy()
})
