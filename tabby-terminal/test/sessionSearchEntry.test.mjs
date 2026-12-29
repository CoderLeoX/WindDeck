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
    const angular = { Component: () => x => x, Input: () => () => {}, Output: () => () => {}, EventEmitter: class {} }
    const SearchPanel = loadClass(panelText, 'SearchPanelComponent', {'@angular/core': angular, rxjs: require('rxjs'), 'tabby-core': {}, '../frontends/frontend': {}})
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
    const base={frontend,hasFocus:true,showSearchPanel:false,searchPanel:panel,element:{nativeElement:{querySelector:()=>input}}}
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
