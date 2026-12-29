// Optional real Chromium/CDP event harness for the source handler. Requires
// CHROMIUM_EXECUTABLE and a disposable host; not an Electron package test.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import ts from 'typescript'

const executable = process.env.CHROMIUM_EXECUTABLE
assert.ok(executable, 'Set CHROMIUM_EXECUTABLE to an installed Chromium binary')
const text = await readFile(new URL('../src/components/profileTree.component.ts', import.meta.url), 'utf8')
const ast = ts.createSourceFile('profileTree.component.ts', text, ts.ScriptTarget.Latest, true)
let member
function visit(node) {
    if (ts.isMethodDeclaration(node) && node.name.getText(ast) === 'navigateTree') member = node.getText(ast)
    ts.forEachChild(node, visit)
}
visit(ast)
assert.ok(member)
const js = ts.transpileModule('class Actual { '+member+' }', { compilerOptions: { target: ts.ScriptTarget.ES2020 } }).outputText
const html = `<html><body><input id="search"><button id="open-session">open session</button><div class="profile-tree-container"></div><textarea id="terminal"></textarea>
<script>${js}
const tree=new Actual();tree.isWindowsProfileTree=true
const groups={root:{collapsed:false},nested:{collapsed:false}}
const items=[['root',0],['ssh',1],['nested',1],['serial',2],['last',0]]
const container=document.querySelector('.profile-tree-container')
let opens=0, outsideKeys=0, trustedKeys=0
function render(){
    for(const [name, depth] of items){
        let row=document.getElementById(name)
        const shown=(name!=='ssh'&&name!=='nested'&&name!=='serial'||!groups.root.collapsed)&&(name!=='serial'||!groups.nested.collapsed)
        if(!shown){row?.remove();continue}
        if(!row){row=document.createElement('a');row.id=name;row.className='tree-item';row.href='#';row.dataset.treeDepth=depth;row.textContent=name
            for(const type of ['keydown','keyup'])row.addEventListener(type,e=>{if(e.isTrusted)trustedKeys++;tree.navigateTree(e,groups[name])})
            row.addEventListener('keydown',e=>{if(e.key==='Enter'&&!groups[name])opens++})
            const next=items.slice(items.findIndex(x=>x[0]===name)+1).map(x=>document.getElementById(x[0])).find(Boolean)
            container.insertBefore(row,next??null)
        }
    }
}
tree.toggleGroupCollapse=g=>{g.collapsed=!g.collapsed;render()}
document.addEventListener('keydown',()=>outsideKeys++)
render()
window.snapshot=()=>({focus:document.activeElement.id,opens,outsideKeys,trustedKeys,root:groups.root.collapsed,nested:groups.nested.collapsed,rows:[...container.children].map(x=>x.id)})
</script></body></html>`
const profileDir = await mkdtemp(join(tmpdir(),'winddeck-keyboard-cdp-'))
const server=createServer((_,response)=>{response.setHeader('Content-Type','text/html');response.end(html)})
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
let browser, socket
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function poll(fn){for(let i=0;i<100;i++){try{const value=await fn();if(value)return value}catch{}await delay(100)}throw Error('CDP timeout')}
try {
    browser=spawn(executable,['--headless','--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--no-first-run','--remote-debugging-port=0','--remote-debugging-address=127.0.0.1','--user-data-dir='+profileDir,'about:blank'],{stdio:'ignore'})
    const port=await poll(async()=>Number((await readFile(join(profileDir,'DevToolsActivePort'),'utf8')).split('\n')[0]))
    const page=await poll(async()=> (await fetch('http://127.0.0.1:'+port+'/json/list').then(x=>x.json())).find(x=>x.type==='page'))
    assert.equal(new URL(page.webSocketDebuggerUrl).hostname,'127.0.0.1')
    socket=new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((yes,no)=>{socket.addEventListener('open',yes,{once:true});socket.addEventListener('error',no,{once:true})})
    let id=0
    const requests=new Map
    socket.addEventListener('message',e=>{const m=JSON.parse(e.data);const p=requests.get(m.id);if(p){requests.delete(m.id);m.error?p.reject(m.error):p.resolve(m.result)}})
    const cdp=(method,params={})=>new Promise((resolve,reject)=>{requests.set(++id,{resolve,reject});socket.send(JSON.stringify({id,method,params}))})
    const evaluate=async expression=>{const result=await cdp('Runtime.evaluate',{expression,returnByValue:true});assert.ok(!result.exceptionDetails,JSON.stringify(result.exceptionDetails));return result.result.value}
    await cdp('Page.navigate',{url:'http://127.0.0.1:'+server.address().port+'/'})
    await poll(()=>evaluate('typeof snapshot==="function"'))
    const focus=name=>evaluate('document.getElementById('+JSON.stringify(name)+').focus();true')
    const keyCodes={ArrowUp:38,ArrowDown:40,ArrowLeft:37,ArrowRight:39,Home:36,End:35,Enter:13}
    const press=async(key,modifiers=0)=>{
        await cdp('Input.dispatchKeyEvent',{type:'rawKeyDown',key,code:key,windowsVirtualKeyCode:keyCodes[key],modifiers})
        await cdp('Input.dispatchKeyEvent',{type:'keyUp',key,code:key,windowsVirtualKeyCode:keyCodes[key],modifiers})
        return evaluate('snapshot()')
    }
    await focus('root')
    assert.equal((await press('ArrowDown')).focus,'ssh')
    assert.equal((await press('ArrowDown')).focus,'nested')
    assert.equal((await press('ArrowRight')).focus,'serial')
    assert.equal((await press('ArrowLeft')).focus,'nested')
    assert.equal((await press('ArrowLeft')).nested,true)
    assert.equal((await press('ArrowDown')).focus,'last')
    assert.equal((await press('Home')).focus,'root')
    assert.equal((await press('ArrowLeft')).root,true)
    assert.equal((await press('ArrowRight')).root,false)
    assert.equal((await press('ArrowRight')).focus,'ssh')
    assert.equal((await press('End')).focus,'last')
    assert.equal((await press('ArrowUp',2)).focus,'last')
    const before=await evaluate('snapshot()')
    assert.equal(before.opens,0)
    assert.ok(before.trustedKeys>=24,'expected actual browser trusted key events')
    await focus('search')
    await press('ArrowDown')
    await focus('terminal')
    await press('ArrowUp')
    await focus('open-session')
    await press('ArrowDown')
    const after=await evaluate('snapshot()')
    assert.equal(after.outsideKeys,before.outsideKeys+3,'unrelated keyboard events propagate')
    assert.equal(after.opens,0)
    await focus('ssh')
    await press('Enter')
    assert.equal((await evaluate('snapshot()')).opens,1,'existing Enter unaffected')
    console.log('TRUSTED_CHROMIUM_KEYBOARD_PASS',JSON.stringify(await evaluate('snapshot()')))
} finally {
    socket?.close()
    if(browser&&!browser.killed)browser.kill()
    await new Promise(resolve=>server.close(resolve))
    await rm(profileDir,{recursive:true,force:true,maxRetries:5,retryDelay:100})
}
