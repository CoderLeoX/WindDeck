// Isolated fixture: local CDP only, no user profile, no physical port or network target.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
const port=Number(process.argv[2]), out=process.argv[3]
assert.ok(Number.isInteger(port)&&port>0&&port<65536 && out)
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const http='http://127.0.0.1:'+port
const list=await fetch(http+'/json/list',{signal:AbortSignal.timeout(3000)}).then(r=>r.json())
const t=list.find(x=>x.type==='page'&&x.url.startsWith('file:')&&x.url.replace(/\\/g,'/').includes('/resources/app.asar/'))
assert.ok(t,'actual packaged page missing')
const address=new URL(t.webSocketDebuggerUrl)
assert.equal(address.hostname,'127.0.0.1');assert.equal(Number(address.port),port)
const ws=new WebSocket(address)
await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('CDP connect timeout')),4000);ws.addEventListener('open',()=>{clearTimeout(timer);resolve()},{once:true});ws.addEventListener('error',reject,{once:true})})
let id=0;const outstanding=new Map(),errors=[],evidence={}
ws.addEventListener('message',ev=>{
    const m=JSON.parse(ev.data)
    if(m.id){const waiter=outstanding.get(m.id);if(waiter){outstanding.delete(m.id);clearTimeout(waiter.timer);m.error?waiter.reject(Error(JSON.stringify(m.error))):waiter.resolve(m.result)}}
    if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails?.text??'exception')
})
function send(method,params={}){return new Promise((resolve,reject)=>{const seq=++id;const timer=setTimeout(()=>{outstanding.delete(seq);reject(Error('timeout '+method))},10000);outstanding.set(seq,{resolve,reject,timer});ws.send(JSON.stringify({id:seq,method,params}))})}
async function evaluate(expression){const r=await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error('Unexpected renderer exception: '+r.exceptionDetails.text);return r.result.value}
async function wait(label,test){let last;for(let i=0;i<40;i++){last=await test();if(last)return last;await sleep(250)}throw Error('Timed out: '+label+'; last='+JSON.stringify(last))}
const visible='e=>{if(!e)return false;const s=getComputedStyle(e),r=e.getBoundingClientRect();return s.visibility!=="hidden"&&s.display!=="none"&&r.width>0&&r.height>0}'
const selectorText=(selector,txt)=>'Array.from(document.querySelectorAll('+JSON.stringify(selector)+')).find(e=>e.textContent.trim()==='+JSON.stringify(txt)+')'
async function click(selector,txt){const expr=txt?selectorText(selector,txt):'document.querySelector('+JSON.stringify(selector)+')';const point=await evaluate('(()=>{const e='+expr+';const v='+visible+';if(!v(e)||e.disabled)return null;const r=e.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2}})()');assert.ok(point,'visible enabled click target missing: '+selector+' '+txt);await send('Input.dispatchMouseEvent',{...point,type:'mousePressed',button:'left',clickCount:1});await send('Input.dispatchMouseEvent',{...point,type:'mouseReleased',button:'left',clickCount:1})}
async function screenshot(name){const shot=await send('Page.captureScreenshot',{format:'png',fromSurface:true});const bytes=Buffer.from(shot.data,'base64');assert.ok(bytes.length>1000&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'no packaged renderer PNG');await writeFile(join(out,name),bytes)}
async function snapshot(){return evaluate('(()=>{const v='+visible+';const text=s=>Array.from(document.querySelectorAll(s)).filter(v).map(e=>e.textContent.trim());const q=s=>v(document.querySelector(s));return{width:innerWidth,height:innerHeight,dpr:devicePixelRatio,menu:text(".workspace-menubar button.workspace-menu-button"),toolbar:text(".workspace-toolbar button.workspace-action"),sidebar:q("profile-tree .profile-heading"),search:q("profile-tree input"),tabs:q(".window .tab-bar"),main:q(".window .content.main"),shortcuts:text(".workspace-quick-actions button"),status:q("footer.workspace-session-status"),modal:q(".modal.show"),safeMode:!!window.safeModeReason}})()')}
async function menuEntries(){return evaluate('(()=>{const v='+visible+';return Array.from(document.querySelectorAll(".workspace-menubar .dropdown-menu button")).filter(v).map(e=>e.textContent.trim())})()')}
async function chooserEntries(){return evaluate('(()=>{const v='+visible+';return Array.from(document.querySelectorAll("selector-modal .list-group-item,.modal.show .list-group-item")).filter(v).map(e=>e.innerText.trim())})()')}
async function escape(){await send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await send('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})}
try{
    await send('Runtime.enable');await send('Page.enable')
    // Set a native window bound when available; retain observed actual CSS
    // viewport if the hosted runner restricts desktop dimensions.
    await evaluate(`(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setSize(1280,800);return true})()`)
    await sleep(500);evidence.beforeInitial=await snapshot();console.log('WORKBENCH_BEFORE_INITIAL '+JSON.stringify(evidence.beforeInitial))
    evidence.initial=await wait('normal workbench',async()=>{const d=await snapshot();return d.menu.length===3&&d.sidebar&&d.tabs&&d.main&&d.status&&d.width>=840?d:null})
    assert.deepEqual(evidence.initial.menu,['Session','View','Tools'])
    for(const x of ['Connect','SSH','Serial','Sessions','Sidebar','Split','Settings'])assert.ok(evidence.initial.toolbar.includes(x),'missing toolbar '+x)
    assert.ok(evidence.initial.search&&evidence.initial.status&&!evidence.initial.safeMode)
    assert.ok(evidence.initial.shortcuts.some(s=>/Commands/i.test(s))&&evidence.initial.shortcuts.some(s=>/QuickBar/i.test(s)),'missing shortcuts')
    await screenshot('workbench-initial.png')
    await click('.workspace-menubar button.workspace-menu-button','Session')
    evidence.sessionMenu=await wait('Session dropdown',async()=>{const a=await menuEntries();return a.includes('Quick connect')?a:null})
    for(const x of ['SSH','Serial','Manage profiles'])assert.ok(evidence.sessionMenu.includes(x),'missing Session menu '+x)
    await screenshot('workbench-session-menu.png')
    await escape();await wait('menu closes',async()=>!(await menuEntries()).length)
    for(const [name,yes,no] of [['SSH','WD-SMOKE-SSH','WD-SMOKE-SERIAL'],['Serial','WD-SMOKE-SERIAL','WD-SMOKE-SSH']]){
        await click('.workspace-toolbar button.workspace-action',name)
        const entries=await wait(name+' chooser',async()=>{const a=await chooserEntries();return a.some(v=>v.includes(yes))?a:null})
        assert.ok(!entries.some(v=>v.includes(no)),name+' chooser leaked the opposite protocol')
        evidence[name+'Chooser']=entries
        await screenshot('workbench-'+name.toLowerCase()+'-chooser.png')
        await escape()
        await wait(name+' chooser closes',async()=>!(await snapshot()).modal)
    }
    await click('.workspace-toolbar button.workspace-action','Sidebar')
    await wait('sidebar hides',async()=>!(await snapshot()).sidebar)
    await click('.workspace-toolbar button.workspace-action','Sidebar')
    await wait('sidebar restores',async()=>(await snapshot()).sidebar)
    // Responsive layout is measured through native Electron window resize;
    // it is not a physical device/DPI test.
    await evaluate(`(()=>{require('@electron/remote').getCurrentWindow().setContentSize(800,650);return true})()`);await sleep(500)
    evidence.narrow=await wait('narrow viewport sidebar hides without obscuring workbench',async()=>{const d=await snapshot();return d.width===800&&!d.sidebar&&d.toolbar.includes('Connect')&&d.main&&d.tabs?d:null})
    await screenshot('workbench-narrow-800.png')
    await evaluate(`(()=>{require('@electron/remote').getCurrentWindow().setSize(1280,800);return true})()`);await sleep(500)
    evidence.restored=await wait('original viewport sidebar restores',async()=>{const d=await snapshot();return d.width>=840&&d.sidebar?d:null})
    assert.deepEqual(errors,[],'renderer exceptions during workspace interaction')
    evidence.pass=true;console.log('WORKBENCH_GUI_PASS '+JSON.stringify(evidence))
}catch(e){evidence.failure=String(e.message);try{evidence.lastSnapshot=await snapshot();await screenshot('workbench-failure.png')}catch{}console.log('WORKBENCH_GUI_FAILURE '+JSON.stringify(evidence));process.exitCode=1}finally{await writeFile(join(out,'workbench-gui.json'),JSON.stringify({...evidence,errors},null,2));ws.close()}
