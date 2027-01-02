import { createNativeLogMenu, verifyNativeLogCycle, verifyNativeLogCancel } from './native-log-menu.mjs'
import assert from 'node:assert/strict'
import {contextualLogRequired,chooseEndpointPreset,assertLogExamples,endpointPattern,profileStamp} from './context-log-native.mjs'
import {readFile,readdir,writeFile,stat,realpath} from 'node:fs/promises'
import {join,basename} from 'node:path'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {poll,delay} from './smoke-lib.mjs'
import {createNativeRawReveal} from './native-raw-reveal.mjs'
const js=JSON.stringify
const visible='e=>!!e&&e.getClientRects().length&&getComputedStyle(e).visibility!=="hidden"'
export async function verifyLoggingGui(cdp,{status,control,app,exe,run,evidenceDir,recordingDir,badDir,configFile,password,restart}) {
 const ev={pass:false,checks:{},syntheticLoopbackOnly:true,physicalCOM:false,simulatedCalendarBoundary:false}
 const q=s=>`document.querySelector(${js(s)})`
 const text=(s,t)=>`[...document.querySelectorAll(${js(s)})].find(e=>(${visible})(e)&&e.textContent.trim()===${js(t)})`
 const wait=(label,fn,timeout=20000)=>poll(fn,timeout,100).catch(e=>{throw Error(label+': '+e.message)})
 async function click(expr,count=1){
 const get=()=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);return h&&(e===h||e.contains(h))?{x,y,label:e.textContent.trim()}:null})()`)
 const p=await wait('stable UI target '+expr.slice(0,150),async()=>{const a=await get();if(!a)return null;await delay(300);const b=await get();return b&&Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1&&a.label===b.label?b:null});
 const {x,y}=p;await cdp.call('Input.dispatchMouseEvent',{x,y,type:'mouseMoved',button:'none'});await delay(200);const at=await get();assert.ok(at&&Math.abs(at.x-x)<1&&Math.abs(at.y-y)<1&&at.label===p.label,'UI target moved before click');
 await cdp.eval(`(()=>{window.__wdActualClicks=[];document.addEventListener('click',e=>{window.__wdActualClicks.push(e.target.closest('button,a,input')?.textContent.trim()??e.target.tagName)}, {capture:true,once:true});return true})()`);for(let i=1;i<=count;i++){await cdp.call('Input.dispatchMouseEvent',{x,y,type:'mousePressed',button:'left',buttons:1,clickCount:i});await cdp.call('Input.dispatchMouseEvent',{x,y,type:'mouseReleased',button:'left',buttons:0,clickCount:i})};console.log('ACTUAL_CLICK',p.label,JSON.stringify(await cdp.eval('window.__wdActualClicks')))
 }
 async function key(k,code,num,modifiers=0){await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code,windowsVirtualKeyCode:num,modifiers});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code,windowsVirtualKeyCode:num,modifiers})}
 async function fill(expr,value){await wait('focus field',()=>cdp.eval(`(()=>{const e=${expr};if(!(${visible})(e)||e.disabled||e.readOnly)return false;e.focus();e.select();return document.activeElement===e})()`));await cdp.call('Input.insertText',{text:value})}
 const row=name=>text('profile-tree a.tree-item[data-tree-depth]',name)
 async function ready(s){await wait('actual SSH ready '+s,async()=>{const prompt=await cdp.eval(`(()=>{const e=document.querySelector('ngb-modal-window input[type=password]');return !!e&&e.getClientRects().length>0})()`);if(prompt){await click(q('ngb-modal-window input[type=password]'));await cdp.call('Input.insertText',{text:password});await key('Enter','Enter',13)}const x=(await status())?.sessions?.[s];return x?.events?.includes('ready-sent')&&!x.closed},30000)}
 async function launch(name,s){await click(row(name),2);await ready(s)}
 const pane=()=>`[...document.querySelectorAll('ssh-tab')].find(e=>(${visible})(e)&&e.querySelector('.xterm-rows'))`
 const panelSel='.ssh-recording-panel'
 const panel=()=>q(panelSel)
 const menuButton=()=>`[...(${pane()})?.querySelectorAll('button')??[]].find(e=>(${visible})(e)&&e.textContent.trim().startsWith('Logs ('))`
 const panelText=t=>text(panelSel+' button',t)
 const panelStatus=()=>cdp.eval(`(()=>{const e=${panel()};return e?.querySelector('.d-flex.flex-wrap.gap-2 [role=status]')?.textContent.trim()??null})()`)
 const panelAlert=()=>cdp.eval(`(()=>{const e=${panel()};return e?.querySelector('[role=alert]')?.textContent.trim()??null})()`)
 async function openLogPanel(){if(!await panelStatus()){await click(menuButton());await wait('log panel status visible',panelStatus)}}
 async function action(t){await openLogPanel();await click(panelText(t))}
 async function stateIs(prefix){await openLogPanel();return wait('recording state '+prefix,async()=>{let s=await panelStatus();return s?.startsWith(prefix)?s:false})}
 async function shot(n){await cdp.call('Page.enable');const x=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});const b=Buffer.from(x.data,'base64');assert.ok(b.length>1000);await writeFile(join(evidenceDir,n),b)}
 async function actualRaw(){const nn=(await readdir(recordingDir)).filter(x=>x.endsWith('.raw')).sort();return Promise.all(nn.map(async n=>({name:n,b:await readFile(join(recordingDir,n))})))}
 function seq(b,session){return [...b.toString('utf8').matchAll(new RegExp('WD_RX_'+session+'_(\\d+)\\r?\\n','g'))].map(x=>Number(x[1]))}
 function exactSeq(s){assert.ok(s.length>=3,'insufficient actual logged markers');for(let i=1;i<s.length;i++)assert.equal(s[i],s[i-1]+1,'missing/duplicate received marker')}
 async function nativePicker(Action){const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./logging-native-folder.ps1',import.meta.url)),'-OwnerPid',String(app.pid),'-Exe',exe,'-Action',Action,'-Directory',recordingDir],{windowsHide:true,timeout:25000});const r=JSON.parse(stdout.trim());assert.ok(r.pass&&r.nativeDialog&&r.action===Action);return r}
 const rawReveal=createNativeRawReveal({run,getOwnerPid:()=>app.pid,exe,recordingDir,evidenceDir,scope:'ssh'})
 ev.rawRevealNative=[]
 async function verifyRawReveal(label,rawName,session,statePrefix,waiting=false){
   await stateIs(statePrefix)
   const expected=join(recordingDir,rawName)
   const displayed=await wait('exact RAW path displayed',async()=>{
     const p=await cdp.eval(`(()=>{const root=${panel()};const e=[...root?.querySelectorAll('.small')??[]].find(n=>n.textContent.trim().startsWith('Raw: '));return e?.textContent.trim().slice(5)??null})()`)
     if(!p)return false
     try{return (await realpath(p)).toLowerCase()===(await realpath(expected)).toLowerCase()?p:false}catch{return false}
   })
   const tx=(await status())?.sessions?.[session]?.tx
   const actualClick=async()=>{
     await cdp.eval(`(()=>{window.__wdActualRawRevealClick=null;document.addEventListener('click',e=>{window.__wdActualRawRevealClick={trusted:e.isTrusted,label:e.target.closest('button')?.textContent.trim()}},{capture:true,once:true});return true})()`)
     await click(panelText(label))
     const witness=await cdp.eval('window.__wdActualRawRevealClick')
     assert.deepEqual(witness,{trusted:true,label},'Native RAW reveal requires a trusted actual exact-button click')
   }
   if(waiting){
     assert.ok(!(await panelAlert()),'Unexpected alert before empty RAW action')
     const result=await rawReveal.verifyWaiting(expected,label,actualClick,()=>wait('empty RAW waiting for RX feedback',async()=>{
       const message=await panelAlert();return /Wait for RX.*Open log directory/.test(message??'')?message:false
     }))
     assert.equal(await panelStatus(),statePrefix,'Empty RAW action changed recording state')
     assert.equal((await status())?.sessions?.[session]?.tx,tx,'Empty RAW locator sent unexpected terminal bytes')
     ev.rawRevealWaiting={...result,session,displayed,state:statePrefix,txUnchanged:true,trustedClick:true}
     return
   }
   const result=await rawReveal.verify(expected,label,actualClick)
   // Explorer opened and closed the synthetic window. Refocus only this test app.
   await cdp.eval("(()=>{const w=require('@electron/remote').getCurrentWindow();w.show();w.focus();return true})()")
   await wait('RAW reveal no error after native action',async()=>!(await panelAlert()))
   assert.equal((await status())?.sessions?.[session]?.tx,tx,'RAW locator sent unexpected terminal bytes')
   ev.rawRevealNative.push({...result,session,displayed,state:statePrefix,txUnchanged:true,trustedClick:true})
 }
 async function closePane(){await click(text('.workspace-menubar button.workspace-menu-button','Tools'));await click(text('.workspace-menubar .dropdown-menu.show button','Commands'));await wait('palette',()=>cdp.eval("!!document.querySelector('selector-modal input.form-control')"));await fill(q('selector-modal input.form-control'),'Close focused pane');await click(text('selector-modal a.list-group-item .title','Close focused pane'));await wait('shell pane closed',()=>cdp.eval(`!(${pane()})`))}
 async function pauseRX(s){await writeFile(control,'HOLD_RX');let previous=-1;await wait('peer RX held',async()=>{const now=(await status())?.sessions?.[s]?.rx??0;if(now===previous)return true;previous=now;await delay(300);return false})}
 const rx=async s=>(await status())?.sessions?.[s]?.rx??0
 async function markerFile(s,min=5){return wait('actual raw markers '+s,async()=>{const fs=await actualRaw();return fs.some(x=>seq(x.b,s).length>=min)?fs:false})}
 async function clock(day){await cdp.eval(`(()=>{if(!window.__wdLogNativeDate){window.__wdLogNativeDate=Date;const N=Date;window.Date=class extends N{constructor(...a){super(...(a.length?a:[window.__wdLogTestEpoch]))}}}const N=window.__wdLogNativeDate;window.__wdLogTestEpoch=new N(2030,0,${day},${day===1?23:0},${day===1?59:0},${day===1?50:10}).getTime();return true})()`)}
 async function restoreClock(){await cdp.eval("(()=>{if(window.__wdLogNativeDate){window.Date=window.__wdLogNativeDate;delete window.__wdLogNativeDate;delete window.__wdLogTestEpoch}return true})()").catch(()=>{})}
 function sha(b){return createHash('sha256').update(b).digest('hex')}
 async function healthNames(){return (await readdir(recordingDir)).filter(n=>/^capture-health-[0-9a-f]+\.jsonl$/.test(n)).sort()}
 async function healthCase(name,s,enabled,{save=false}={}){
   const before=await healthNames(),oldHashes=Object.fromEntries(await Promise.all(before.map(async n=>[n,sha(await readFile(join(recordingDir,n)))])))
   await writeFile(control,'HOLD_RX');await wait('saved health fixture '+name,()=>cdp.eval(`!!(${row(name)})`));await launch(name,s)
   await stateIs('Recording · waiting for RX')
   let newName=null
   if(enabled){
     newName=await wait('actual opt-in health heartbeat file '+s,async()=>{
       const fresh=(await healthNames()).filter(n=>!before.includes(n))
       return fresh.length===1?fresh[0]:false
     })
     await wait('initial health checkpoint '+s,async()=>{
       try{return (await readFile(join(recordingDir,newName),'utf8')).split('\n').filter(Boolean).some(x=>JSON.parse(x).state==='heartbeat')}catch{return false}
     },20000)
   }else assert.deepEqual(await healthNames(),before,'explicit opt-out must not create health log')
   await writeFile(control,'RX_RUN');await markerFile(s,10);await pauseRX(s)
   const expectedCount=await rx(s)
   await wait('all synthetic health RX admitted '+s,async()=>(await actualRaw()).flatMap(x=>seq(x.b,s)).length===expectedCount)
   await action('Stop recording and flush');await stateIs('Stopped · flushed')
   const raw=(await actualRaw()).filter(x=>seq(x.b,s).length)
   assert.equal(raw.length,1,'small health run must produce one actual RAW')
   const expected=Buffer.from(Array.from({length:expectedCount},(_,i)=>'WD_RX_'+s+'_'+String(i+1).padStart(5,'0')+'\r\n').join(''))
   assert.ok(raw[0].b.equals(expected),'health RX changed, dropped, or duplicated')
   const detail={session:s,enabled,markers:expectedCount,rawBytes:expected.length,rawSHA256:sha(expected),sidecars:0}
   if(enabled){
     const final=await wait('health close checkpoint '+s,async()=>{
       try{const body=await readFile(join(recordingDir,newName),'utf8');const rows=body.trim().split('\n').map(x=>JSON.parse(x));return rows.at(-1)?.state==='closed'?{body,rows}:false}catch{return false}
     },20000)
     assert.equal(final.rows.at(-1).offset,expected.length)
     for(let i=0;i<final.rows.length;i++){
       const row=final.rows[i];assert.deepEqual(Object.keys(row).sort(),['generation','offset','sequence','state','version'])
       assert.equal(row.version,1);assert.equal(row.sequence,i+1)
       assert.match(row.generation,/^[0-9a-f]{32}$/);assert.equal(row.generation,final.rows[0].generation)
       assert.ok(Number.isSafeInteger(row.offset)&&row.offset>=0&&row.offset<=expected.length)
       if(i)assert.ok(row.offset>=final.rows[i-1].offset)
       assert.ok(i===final.rows.length-1?row.state==='closed':row.state==='heartbeat')
     }
     assert.doesNotMatch(final.body,/WD_RX_|WD_BURST_|password|user/i)
     const fresh=(await healthNames()).filter(n=>!before.includes(n))
     assert.deepEqual(fresh,[newName]);detail.sidecars=1;detail.sidecarSHA256=sha(Buffer.from(final.body));detail.checkpoints=final.rows.length;detail.closedOffset=final.rows.at(-1).offset
   }else assert.deepEqual(await healthNames(),before,'disabled profile created an unexpected sidecar')
   for(const [n,hash] of Object.entries(oldHashes))assert.equal(sha(await readFile(join(recordingDir,n))),hash,'closed health log was changed')
   if(save){await action('Save logging settings to profile');await wait('health profile ordinary save confirmed',()=>cdp.eval(`(${panel()})?.textContent.includes('Logging settings saved for future sessions of this profile.')`))}
   await shot('rc12-health-'+s+'-'+(enabled?'enabled':'disabled')+'.png')
   await closePane()
   return detail
 }
 // Use trusted Chromium keyboard input on the hit-tested native select.
 // Home/End chooses first/last enabled item without a programmatic value/change.
 async function choosePreset(scope,aria,edge,field,value){
   const sel=q(scope+' select[aria-label="'+aria+'"]'),input=q(scope+' input[aria-label="'+field+'"]')
   await wait('reachable preset '+aria,()=>cdp.eval(`(()=>{const e=${sel};if(!e||e.disabled||!e.getClientRects().length||e.value!=='')return false;e.scrollIntoView({block:'center',inline:'nearest'});const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(e===h||e.contains(h)))return false;e.focus();return document.activeElement===e})()`))
   await cdp.eval(`(()=>{const e=${sel};window.__wdPresetTrusted=false;e.addEventListener('change',event=>window.__wdPresetTrusted=event.isTrusted,{once:true});return true})()`)
   await key(edge,edge,edge==='Home'?36:35)
   await wait('trusted preset updates only requested field',()=>cdp.eval(`window.__wdPresetTrusted===true&&(${sel})?.value===''&&(${input})?.value===${js(value)}`))
 }
 async function assertNoPresetTX(s,phase){
   await delay(200)
   const sent=(await status())?.sessions?.[s]?.tx
   assert.equal(sent,'',`unexpected SSH TX during ${phase}: ${sent}`)
 }
 const presetPattern='%n_%Y-%m-%d',presetStamp='[%Y-%m-%d %H:%M:%S.%e] %v'
 async function presetValues(scope){
   return cdp.eval(`(()=>{const r=document.querySelector(${js(scope)});if(!r)return null;const a=t=>r.querySelector('input[aria-label="'+t+'"]')?.value;const checkbox=t=>[...r.querySelectorAll('.form-line')].find(e=>e.querySelector('.title')?.textContent.trim().startsWith(t))?.querySelector('input[type=checkbox]')?.checked;const size=t=>[...r.querySelectorAll('.form-line')].find(e=>e.querySelector('.title')?.textContent.trim().startsWith(t))?.querySelector('input[type=number]')?.value;return {name:a('Log file name pattern'),stamp:a('Log timestamp format'),directory:a('SSH log directory'),raw:a('Maximum raw log size in MiB')??size('Maximum raw log size'),text:a('Maximum text log size in MiB'),timestamp:checkbox('Timestamped text alongside raw'),auto:checkbox('Auto-start recording')}})()`)
 }
 async function presetDisabled(scope,disabled){
   return cdp.eval(`(()=>{const r=document.querySelector(${js(scope)}),a=r?.querySelector('select[aria-label="Log file name preset"]'),b=r?.querySelector('select[aria-label="Log timestamp preset"]');return !!a&&!!b&&a.getClientRects().length>0&&b.getClientRects().length>0&&a.disabled===${disabled}&&b.disabled===${disabled}})()`)
 }
 async function presetDiskCase(s){
   await stateIs('Recording · waiting for RX')
   await wait('recording locks both preset selectors',()=>presetDisabled(panelSel,true))
   await writeFile(control,'RX_RUN');await markerFile(s,8);await pauseRX(s)
   const count=await rx(s)
   await wait('all preset RX admitted',async()=>(await actualRaw()).flatMap(x=>seq(x.b,s)).length===count)
   await action('Stop recording and flush');await stateIs('Stopped · flushed')
   const raw=(await actualRaw()).filter(x=>seq(x.b,s).length)
   assert.equal(raw.length,1)
   assert.match(raw[0].name,/^WD-PRESET-TEST_2030-01-01-[a-f0-9]+-0001\.raw$/)
   const expected=Buffer.from(Array.from({length:count},(_,i)=>'WD_RX_'+s+'_'+String(i+1).padStart(5,'0')+'\r\n').join(''))
   assert.ok(raw[0].b.equals(expected),'preset changed exact raw bytes')
   const textPath=raw[0].name.replace(/\.raw$/,'.log')
   const body=await readFile(join(recordingDir,textPath))
   const expectedText=Buffer.from(expected.toString('utf8').split(/(?<=\n)/).filter(Boolean).map(line=>'[2030-01-01 23:59:50.000] '+line).join(''))
   assert.ok(body.equals(expectedText),'actual preset readable lines differ')
   await wait('both presets editable after Stop',()=>presetDisabled(panelSel,false))
   return {session:s,markers:count,raw:raw[0].name,rawBytes:raw[0].b.length,rawSHA256:sha(raw[0].b),text:textPath,textBytes:body.length,textSHA256:sha(body)}
 }
 try{
   await cdp.eval("(()=>{const w=require('@electron/remote').getCurrentWindow();if(w.isMaximized())w.unmaximize();w.setSize(1280,800);return true})()")
   await delay(1500);await wait('saved profiles ready',()=>cdp.eval(`!!(${row('WD-LOG-A')})&&!!(${row('WD-LOG-BAD')})`))
   await writeFile(control,'HOLD_RX');await launch('WD-LOG-A','A1');await stateIs('Not recording');assert.equal(await rx('A1'),0)
   const firstDirectory=q(panelSel+' input[aria-label="SSH log directory"]');assert.equal(await cdp.eval(`(${firstDirectory})?.value`),'')
   await action('Start recording');await nativePicker('Cancel');await stateIs('Not recording');await wait('cancel message',()=>cdp.eval(`(${panel()})?.textContent.includes('no directory selected')`));assert.equal((await actualRaw()).length,0);ev.checks.nativePickerCancelNoFile=true;await shot('rc9-logging-picker-cancel.png')
   await clock(1);await action('Start recording');await nativePicker('Select');await stateIs('Recording · waiting for RX')
   const empty=await wait('zero-RX actual RAW and text file',async()=>{const f=await actualRaw();return f.length===1&&f[0].b.length===0&&await stat(join(recordingDir,f[0].name.replace(/\.raw$/,'.log'))).then(x=>x.isFile()).catch(()=>false)?f[0]:false})
   assert.equal(await rx('A1'),0);assert.ok(empty.name.includes('2030-01-01'));const selectedPath=await cdp.eval(`(${firstDirectory})?.value`);assert.equal((await realpath(selectedPath)).toLowerCase(),(await realpath(recordingDir)).toLowerCase())
   const rawPath=join(selectedPath,empty.name),textPath=rawPath.replace(/\.raw$/,'.log')
   await wait('actual paths shown in panel',()=>cdp.eval(`(()=>{const e=${panel()};return e?.textContent.includes(${js(rawPath)})&&e?.textContent.includes(${js(textPath)})})()`))
   ev.checks.nativePickerSelectUnicodeZeroRXFile=true;await shot('rc9-logging-zero-rx-paths.png')
   await verifyRawReveal('Reveal current RAW file',empty.name,'A1','Recording · waiting for RX',true);ev.checks.actualEmptyRawWaitForRX=true
   await writeFile(control,'RX_RUN');const first=await markerFile('A1',10);await stateIs('Recording RX');await pauseRX('A1');const before=await actualRaw();const beforeSeq=seq(before[0].b,'A1');exactSeq(beforeSeq);assert.equal(beforeSeq[0],1);await verifyRawReveal('Reveal current RAW file',before[0].name,'A1','Recording RX');ev.checks.actualNativeRawRevealFirstRX=true
   await clock(2);await writeFile(control,'RX_RUN');await wait('simulated midnight second raw file with actual RX',async()=>{const f=await actualRaw();return f.length===2&&f.some(x=>x.name.includes('2030-01-02')&&seq(x.b,'A1').length>=5)});await pauseRX('A1');const second=await actualRaw();const allA1=second.flatMap(x=>seq(x.b,'A1'));exactSeq(allA1);assert.equal(second[0].name.includes('2030-01-01'),true);assert.equal(second[1].name.includes('2030-01-02'),true);ev.checks.crossMidnightSimulatedActualRX=true;ev.simulatedCalendarBoundary=true;ev.checks.rawAndTextReceived=true
   for(const f of second){const txt=await readFile(join(recordingDir,f.name.replace(/\.raw$/,'.log')),'utf8');assert.ok(txt.includes('WD_RX_A1_'),'missing actual readable text RX')}
   await wait('all held A1 RX admitted',async()=>(await actualRaw()).flatMap(x=>seq(x.b,'A1')).length===await rx('A1'))
   await verifyRawReveal('Reveal current RAW file',second[1].name,'A1','Recording RX');ev.checks.actualNativeRawRevealDateRotation=true
   await shot('rc9-logging-recording-rx.png');await action('Open current text log');await delay(300);await cdp.eval("(()=>{const w=require('@electron/remote').getCurrentWindow();w.show();w.focus();return true})()");await action('Open log directory');await delay(300);await cdp.eval("(()=>{const w=require('@electron/remote').getCurrentWindow();w.show();w.focus();return true})()");assert.ok(!(await panelAlert()),'Open current log/directory returned alert');ev.checks.actualOpenActionsNoError=true
   await click(text('ssh-tab button','Reconnect'));await ready('A2');await writeFile(control,'RX_RUN');await markerFile('A2',6);await pauseRX('A2');await action('Stop recording and flush');await stateIs('Stopped · flushed')
   const stopped=await actualRaw();const lastRaw=stopped.find(x=>seq(x.b,'A2').length);assert.ok(lastRaw)
   await verifyRawReveal('Reveal last available RAW file',lastRaw.name,'A2','Stopped · flushed');ev.checks.actualNativeRawRevealLastAfterReconnect=true
   const a1=stopped.flatMap(x=>seq(x.b,'A1')),a2=stopped.flatMap(x=>seq(x.b,'A2'));exactSeq(a1);exactSeq(a2);ev.rawMarkers={A1:a1.length,A2:a2.length,files:stopped.map(x=>({name:x.name,bytes:x.b.length,sha256:sha(x.b)}))};const sizes=JSON.stringify(stopped.map(x=>[x.name,x.b.length]));const old=await rx('A2');await writeFile(control,'RX_RUN');await wait('peer continues receiving after stop',async()=>await rx('A2')>=old+5);assert.equal(JSON.stringify((await actualRaw()).map(x=>[x.name,x.b.length])),sizes);await pauseRX('A2');ev.checks.reconnectStopDrainsRX=true;await shot('rc9-logging-stopped.png')
   // New RC10 GUI controls: set the actual fields after the prior test stopped,
   // then exercise size rotation and calendar rollback within one writer.
   await openLogPanel();
   const filenameInput=q(panelSel+' input[aria-label="Log file name pattern"]')
   const timestampInput=q(panelSel+' input[aria-label="Log timestamp format"]')
   const sizeInput=q(panelSel+' input[aria-label="Maximum raw log size in MiB"]')
   const textSizeInput=q(panelSel+' input[aria-label="Maximum text log size in MiB"]')
   const pattern='WDCUSTOM_%n_%Y-%m-%d_%H-%M-%S'
   const stamp='[%Y-%m-%d %H:%M:%S.%e] %v'
   await fill(filenameInput,pattern);await fill(timestampInput,stamp)
   await wait('focus numerical size input',()=>cdp.eval(`(()=>{const e=${sizeInput};if(!e||e.disabled||!e.getClientRects().length)return false;e.focus();return document.activeElement===e})()`))
   await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:'1'})
   await wait('focus text size input',()=>cdp.eval(`(()=>{const e=${textSizeInput};if(!e||e.disabled||!e.getClientRects().length)return false;e.focus();return document.activeElement===e})()`))
   await key('a','KeyA',65,2);await cdp.call('Input.insertText',{text:'1'})
   assert.equal(await cdp.eval(`(${textSizeInput})?.value`),'1')
   assert.equal(await cdp.eval(`(${filenameInput})?.value`),pattern)
   assert.equal(await cdp.eval(`(${timestampInput})?.value`),stamp)
   assert.equal(await cdp.eval(`(${sizeInput})?.value`),'1')
   await clock(1);await action('Start recording');await stateIs('Recording · waiting for RX')
   const custom=async()=>(await actualRaw()).filter(x=>x.name.startsWith('WDCUSTOM_')).sort((a,b)=>Number(a.name.match(/-(\d+)\.raw$/)?.[1])-Number(b.name.match(/-(\d+)\.raw$/)?.[1]))
   const expectedBursts=[]
   async function burst(label,n,previousSize){
     await writeFile(control,'BURST:'+label+':'+n)
     const peer=await wait('peer burst completed '+label,async()=>((await status())?.sessions?.A2?.burst??[]).find(x=>x.label===label),60000)
     assert.equal(peer.bytes,n*4096)
     const expected=Buffer.concat(Array.from({length:n},(_,i)=>{const prefix='WD_BURST_A2_'+label+'_'+String(i).padStart(5,'0')+':';const length=4096-Buffer.byteLength(prefix)-2;return Buffer.concat([Buffer.from(prefix),Buffer.from('中'.repeat(Math.floor(length/3))),Buffer.from('x'.repeat(length%3)+'\r\n')])}))
     assert.equal(sha(expected),peer.sha256);expectedBursts.push(expected)
     await wait('raw exact bytes reached '+label,async()=>{const files=await custom();return files.reduce((a,x)=>a+x.b.length,0)===previousSize+peer.bytes},60000)
     await writeFile(control,'HOLD_RX')
   }
   await burst('day1',640,0)
   const raw1=await custom();assert.equal(raw1.length,3);assert.deepEqual(raw1.map(x=>x.b.length),[1048576,1048576,524288])
   assert.ok(raw1.every(x=>x.name.includes('2030-01-01_23-59-50')))
   await verifyRawReveal('Reveal current RAW file',raw1[2].name,'A2','Recording RX');ev.checks.actualNativeRawRevealSizeRotation=true
   await clock(2);await burst('day2',384,2621440)
   const raw2=await custom();assert.equal(raw2.length,5);assert.deepEqual(raw2.slice(3).map(x=>x.b.length),[1048576,524288])
   assert.ok(raw2.slice(3).every(x=>x.name.includes('2030-01-02_00-00-10')))
   await clock(1);await burst('rollback',10,4194304)
   await action('Stop recording and flush');await stateIs('Stopped · flushed')
   const raw3=await custom();assert.equal(raw3.length,6);assert.equal(raw3[5].b.length,40960)
   assert.ok(raw3[5].name.includes('2030-01-01_23-59-50'))
   assert.deepEqual(raw3.slice(0,5).map(x=>sha(x.b)),raw2.map(x=>sha(x.b)))
   assert.equal(sha(Buffer.concat(raw3.map(x=>x.b))),sha(Buffer.concat(expectedBursts)))
   assert.ok(raw3.every(x=>x.b.length<=1048576))
   const texts=await Promise.all(raw3.map(x=>readFile(join(recordingDir,x.name.replace(/\.raw$/,'.log')),'utf8')))
   assert.match(texts[0],/\[2030-01-01 23:59:50\.000\] WD_BURST_A2_day1_00000:/)
   assert.match(texts[3],/\[2030-01-02 00:00:10\.000\] WD_BURST_A2_day2_00000:/)
   assert.match(texts[5],/\[2030-01-01 23:59:50\.000\] WD_BURST_A2_rollback_00000:/)

   const textFiles=await readdir(recordingDir)
   const textParts=[]
   for(const [i,raw] of raw3.entries()){
     const stem=raw.name.slice(0,-4)
     const names=textFiles.filter(n=>n===stem+'.log'||new RegExp('^'+stem.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'-text-\\d+\\.log$').test(n)).sort((a,b)=>a===stem+'.log'?-1:b===stem+'.log'?1:a.localeCompare(b))
     assert.ok(names.length>=1)
     const actual=await Promise.all(names.map(async name=>({name,b:await readFile(join(recordingDir,name))})))
     assert.ok(actual.every(x=>x.b.length<=1048576),'actual readable text cap exceeded')
     assert.ok(actual.every(x=>!x.b.toString('utf8').includes('\ufffd')),'text segment severed a Unicode scalar')
     const header=i===3||i===4?'[2030-01-02 00:00:10.000] ':'[2030-01-01 23:59:50.000] '
     const expectedText=Buffer.from(raw.b.toString('utf8').split(/(?<=\n)/).filter(Boolean).map(line=>header+line).join(''))
     assert.ok(Buffer.concat(actual.map(x=>x.b)).equals(expectedText),'text segments differ from exact timestamped Unicode RX')
     if(raw.b.length===1048576)assert.ok(actual.length>=2,'full RAW file with timestamp expansion must also split text independently')
     textParts.push(...actual.map(x=>({name:x.name,bytes:x.b.length,sha256:sha(x.b)})))
   }
   ev.checks.actualIndependentTextSizeUnicode=true
   ev.textFormat={textParts,maxBytes:Math.max(...textParts.map(x=>x.bytes)),count:textParts.length}
   ev.checks.actualCustomFormatSizeDateRollback=true
   ev.customFormat={files:raw3.map(x=>({name:x.name,bytes:x.b.length,sha256:sha(x.b)})),totalBytes:4235264,combinedSHA256:sha(Buffer.concat(raw3.map(x=>x.b))),rawSizeThreshold:1048576,clock:'simulated renderer date; not a physical midnight'}
   await shot('rc10-custom-format-size-date.png')
   await restoreClock();await openLogPanel();const auto=`[...document.querySelectorAll(${js(panelSel+' .form-line')})].find(e=>e.querySelector('.title')?.textContent.trim()==='Auto-start recording')?.querySelector('input[type=checkbox]')`;assert.equal(await cdp.eval(`(${auto})?.checked`),false,'manual picker must not silently enable auto recording');await click(auto);await action('Save logging settings to profile');await wait('save success message',()=>cdp.eval(`(${panel()})?.textContent.includes('Logging settings saved for future sessions of this profile.')`));ev.checks.explicitAutoSave=true;await closePane()
   const originalApp=app.pid;if(restart){const next=await restart();cdp=next.cdp;app=next.app;assert.notEqual(app.pid,originalApp);await wait('saved profile restored after real restart',()=>cdp.eval(`!!(${row('WD-LOG-A')})`));await launch('WD-LOG-A','A3');await stateIs('Recording · waiting for RX');await openLogPanel();assert.equal(await cdp.eval(`(${filenameInput})?.value`),pattern);assert.equal(await cdp.eval(`(${timestampInput})?.value`),stamp);assert.equal(await cdp.eval(`(${sizeInput})?.value`),'1');assert.equal(await cdp.eval(`(${textSizeInput})?.value`),'1');ev.checks.customSettingsRestartActual=true;await writeFile(control,'RX_RUN');await markerFile('A3',6);await pauseRX('A3');await action('Stop recording and flush');await stateIs('Stopped · flushed');ev.checks.persistenceRestartActual=true;await shot('rc9-logging-autostart-after-restart.png');await closePane()}
   // Original A1/A2/A3 exercises all logging options without captureHealth.
   // Its absence must not silently create a health sidecar.
   assert.deepEqual(await healthNames(),[])
   ev.checks.defaultHealthOffNoSidecar=true
   const on=await healthCase('WD-HEALTH-ON','A4',true,{save:true})
   assert.ok(restart,'real health persistence requires an actual package restart')
   const healthPid=app.pid
   const healthNext=await restart();cdp=healthNext.cdp;app=healthNext.app;assert.notEqual(app.pid,healthPid)
   const onReload=await healthCase('WD-HEALTH-ON','A5',true)
   ev.checks.healthExplicitTrueSaveRestart=true
   const off=await healthCase('WD-HEALTH-OFF','A6',false)
   ev.checks.healthExplicitFalseOverridesGroup=true
   const reset=await healthCase('WD-HEALTH-RESET','A7',true)
   ev.checks.healthAbsentOverrideInheritsGroup=true
   ev.health={configFileOptIn:true,actualGuiStartStop:true,actualRestart:true,physicalCOM:false,
      resetSemantics:'profile has no override; inherited true. Actual reset mutation covered by source ConfigProxy regression.',
      cases:[on,onReload,off,reset]}
   // RC13: real existing Profile Settings surface, then live SSH panel. Keep
   // A1-A7 and B1 exact assertions intact; only this disposable profile changes.
   const profileScope='ngb-modal-window'
   await click(text('.workspace-toolbar button.workspace-action','Sessions'))
   await wait('Profiles manager visible',()=>cdp.eval(`!!(${text('h3','Profiles')})`))
   await click(text('.collapse-item span.no-wrap','WD-PRESET-TEST'))
   await wait('actual saved SSH profile editor',()=>cdp.eval("!!document.querySelector('ngb-modal-window')"))
   await click(text('ngb-modal-window a.nav-link','Logging'))
   await wait('both profile presets visible and editable',()=>presetDisabled(profileScope,false))
   const original=await presetValues(profileScope)
   assert.equal(original.name,'PERSIST_%n_%Y-%m-%d');assert.equal(original.stamp,'[%S] %v')
   assert.equal(original.raw,'7');assert.equal(original.text,'3');assert.equal(original.timestamp,true);assert.equal(original.auto,false)
   if(contextualLogRequired){
      const ep='127.0.0.1:'+String((await status()).ports.A)
      await chooseEndpointPreset(cdp,profileScope)
      await fill(q(profileScope+' input[aria-label="Log timestamp format"]'),profileStamp)
      ev.contextLogSavedSshForm={...await assertLogExamples(cdp,profileScope,'WD-PRESET-TEST',ep),trustedPreset:true}
      await fill(q(profileScope+' input[aria-label="Log timestamp format"]'),original.stamp)
   }
   await choosePreset(profileScope,'Log file name preset','Home','Log file name pattern',presetPattern)
   assert.deepEqual(await presetValues(profileScope),{...original,name:presetPattern})
   await choosePreset(profileScope,'Log timestamp preset','Home','Log timestamp format',presetStamp)
   const savedPreset={...original,name:presetPattern,stamp:presetStamp}
   assert.deepEqual(await presetValues(profileScope),savedPreset)
   if(contextualLogRequired)await assertLogExamples(cdp,profileScope,'WD-PRESET-TEST','127.0.0.1:'+String((await status()).ports.A),presetPattern,presetStamp)
   else assert.ok(await cdp.eval(`document.querySelector('ngb-modal-window').textContent.includes('Example: Session_')&&document.querySelector('ngb-modal-window').textContent.includes('Sample RX')`))
   await shot('rc13-preset-ssh-profile.png')
   await click(text('ngb-modal-window .modal-footer button','Save'))
   await wait('profile settings modal dismissed',()=>cdp.eval("!document.querySelector('ngb-modal-window')"))
   ev.checks.actualSshProfilePresetSelection=true
   await writeFile(control,'HOLD_RX');await launch('WD-PRESET-TEST','A8');await stateIs('Not recording')
   assert.deepEqual(await presetValues(panelSel),savedPreset)
   await assertNoPresetTX('A8','opening preset panel')
   const nameField=q(panelSel+' input[aria-label="Log file name pattern"]'),stampField=q(panelSel+' input[aria-label="Log timestamp format"]')
   await fill(nameField,'CUSTOM_%n_%Y-%m-%d');assert.equal((await presetValues(panelSel)).name,'CUSTOM_%n_%Y-%m-%d');await assertNoPresetTX('A8','manual filename')
   await choosePreset(panelSel,'Log file name preset','Home','Log file name pattern',presetPattern)
   assert.deepEqual(await presetValues(panelSel),savedPreset);await assertNoPresetTX('A8','filename Home')
   await fill(stampField,'[%S] %v');assert.equal((await presetValues(panelSel)).stamp,'[%S] %v');await assertNoPresetTX('A8','manual timestamp')
   await choosePreset(panelSel,'Log timestamp preset','End','Log timestamp format','[%Y-%m-%d %H:%M:%S.%e %z] %v')
   assert.deepEqual(await presetValues(panelSel),{...savedPreset,stamp:'[%Y-%m-%d %H:%M:%S.%e %z] %v'});await assertNoPresetTX('A8','timestamp End')
   await choosePreset(panelSel,'Log timestamp preset','Home','Log timestamp format',presetStamp)
   assert.deepEqual(await presetValues(panelSel),savedPreset);await assertNoPresetTX('A8','timestamp Home')
   await shot('rc13-preset-ssh-online.png')
   ev.checks.actualSshOnlineExplicitPresetSelection=true
   await clock(1);await action('Start recording')
   const a8=await presetDiskCase('A8');await assertNoPresetTX('A8','stopped recording')
   await click(auto);await action('Save logging settings to profile')
   await wait('preset settings explicitly saved',()=>cdp.eval(`(${panel()})?.textContent.includes('Logging settings saved for future sessions of this profile.')`))
   await closePane();await restoreClock()
   const presetPid=app.pid,presetNext=await restart();cdp=presetNext.cdp;app=presetNext.app;assert.notEqual(app.pid,presetPid)
   await clock(1);await launch('WD-PRESET-TEST','A9');await stateIs('Recording · waiting for RX')
   assert.deepEqual(await presetValues(panelSel),{...savedPreset,auto:true})
   await shot('rc13-preset-ssh-restart-recording.png')
   const a9=await presetDiskCase('A9');await assertNoPresetTX('A9','restart and stopped recording')
   assert.notEqual(a8.raw,a9.raw);assert.equal(sha(await readFile(join(recordingDir,a8.raw))),a8.rawSHA256)
   assert.equal(sha(await readFile(join(recordingDir,a8.text))),a8.textSHA256)
   ev.checks.actualPresetRecordingLockedAndExactBytes=true
   ev.checks.actualPresetSaveRestartAndNoOverwrite=true
   await assertNoPresetTX('A8','closed profile after Save and restart')
   ev.checks.actualPresetNoUnintendedSshTX=true
   ev.presets={profileAndOnline:true,realGuiKeyboard:true,initial:savedPreset,afterRestart:{...savedPreset,auto:true},cases:[a8,a9]}
   if(contextualLogRequired){
      const port=String((await status()).ports.A), ep='127.0.0.1:'+port
      await chooseEndpointPreset(cdp,panelSel)
      await fill(stampField,profileStamp)
      const examples=await assertLogExamples(cdp,panelSel,'WD-PRESET-TEST',ep)
      await assertNoPresetTX('A9','context example and preset')
      const oldFiles=await actualRaw(),oldSet=new Set(oldFiles.map(x=>x.name))
      const oldCount=await rx('A9')
      await clock(1);await action('Start recording');await stateIs('Recording · waiting for RX')
      await writeFile(control,'RX_RUN')
      await wait('first contextual endpoint file actual RX',async()=>(await actualRaw()).some(x=>!oldSet.has(x.name)&&seq(x.b,'A9').length>=5))
      await pauseRX('A9');const midCount=await rx('A9')
      await wait('first contextual RX flushed from peer',async()=>(await actualRaw()).filter(x=>!oldSet.has(x.name)).flatMap(x=>seq(x.b,'A9')).length===midCount-oldCount)
      await clock(2);await writeFile(control,'RX_RUN')
      await wait('contextual endpoint midnight rollover',async()=>(await actualRaw()).some(x=>!oldSet.has(x.name)&&x.name.includes('2030-01-02')&&seq(x.b,'A9').length>=5))
      await pauseRX('A9');const endCount=await rx('A9')
      await action('Stop recording and flush');await stateIs('Stopped · flushed')
      const children=(await actualRaw()).filter(x=>!oldSet.has(x.name))
      assert.equal(children.length,2)
      const prefix='127.0.0.1_'+port, firstPrefix=prefix+'_2030-01-01_23-59-50-',secondPrefix=prefix+'_2030-01-02_00-00-10-'
      const id=children[0].name.slice(firstPrefix.length,-'-0001.raw'.length)
      assert.match(id,/^[a-f0-9]+$/)
      assert.deepEqual(children.map(x=>x.name),[firstPrefix+id+'-0001.raw',secondPrefix+id+'-0002.raw'])
      const expected=(start,end)=>Buffer.from(Array.from({length:end-start},(_,i)=>'WD_RX_A9_'+String(start+i+1).padStart(5,'0')+'\r\n').join(''))
      const parts=[expected(oldCount,midCount),expected(midCount,endCount)]
      for(let i=0;i<2;i++){
          assert.deepEqual(children[i].b,parts[i])
          const txt=await readFile(join(recordingDir,children[i].name.replace(/\.raw$/,'.log')))
          assert.deepEqual(txt,Buffer.from(parts[i].toString().split(/(?<=\n)/).filter(Boolean).map(l=>'[WD-PRESET-TEST] '+l).join('')))
      }
      for(const old of oldFiles)assert.equal(sha(await readFile(join(recordingDir,old.name))),sha(old.b),'previous generation changed')
      await assertNoPresetTX('A9','contextual endpoint midnight and Stop')
      ev.contextLogLiveSsh={pass:true,examples,raw:children.map(x=>({name:x.name,bytes:x.b.length,sha256:sha(x.b)})),midnight:true,zeroTX:true,previousFilesUnchanged:true}
      await restoreClock()
   }
   // Exact ordinary terminal Home/End should still emit one protocol escape
   // each with the xterm textarea focused; no command is executed by this peer.
   await openLogPanel();await click(menuButton())
   await wait('SSH log panel closed',()=>cdp.eval(`!(${panel()})`))
   // Focus and sample the live xterm before each independent navigation
   // action; do not resend a key if its actual peer bytes differ. Record the
   // precise observed bytes even on failure for diagnosis.
   const focusTerminal=()=>cdp.eval(`(()=>{const e=document.querySelector('ssh-tab .xterm-helper-textarea');if(!e)return false;e.focus();return document.activeElement===e})()`)
   const keyFocus=()=>cdp.eval(`document.activeElement?.matches('ssh-tab .xterm-helper-textarea')===true`)
   await cdp.eval(`(()=>{window.__wdNavKeyTrace=[];for(const type of ['keydown','keyup'])document.addEventListener(type,e=>{if(e.key==='Home'||e.key==='End')window.__wdNavKeyTrace.push({type,key:e.key,code:e.code,trusted:e.isTrusted,repeat:e.repeat,target:e.target?.className,active:document.activeElement?.className,time:e.timeStamp})},true);return true})()`)
   const navEvidence=[]
   ev.presets.normalNavigation=navEvidence
   const actualNavBytes=async()=>Buffer.from((await status())?.sessions?.A9?.tx??'','base64')
   async function normalNavigation(k,v,expected){
      await wait('actual xterm textarea focus '+k,focusTerminal)
      await delay(300)
      assert.ok(await keyFocus(),'terminal focus changed before '+k)
      const before=(await actualNavBytes()).toString('hex')
      try{
         await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:k,code:k,windowsVirtualKeyCode:v})
         await delay(80) // a real key hold, rather than same-timestamp CDP down/up
         await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:k,code:k,windowsVirtualKeyCode:v})
         await wait('exact normal SSH '+k+' TX',async()=>(await actualNavBytes()).equals(expected))
         await delay(300)
         assert.ok((await actualNavBytes()).equals(expected),'duplicate normal SSH '+k+' TX')
      }finally{
         navEvidence.push({key:k,before,expected:expected.toString('hex'),actual:(await actualNavBytes()).toString('hex'),focus:await keyFocus(),events:await cdp.eval('window.__wdNavKeyTrace')})
      }
   }
   const homeBytes=Buffer.from([27,79,72])
   const homeEndBytes=Buffer.from([27,79,72,27,79,70])
   await normalNavigation('Home',36,homeBytes)
   await normalNavigation('End',35,homeEndBytes)
   ev.checks.actualNormalSshNavigationTXPreserved=true
   ev.presets.formTXBytes=0;ev.presets.ordinaryTerminalTXHex=homeEndBytes.toString('hex')
   await closePane();await restoreClock()
   // RC16: an independent A10 recording proves manual pause and resumed generation.
   await writeFile(control,'HOLD_RX');await launch('WD-PRESET-TEST','A10')
   await stateIs('Recording · waiting for RX')
   await action('Stop recording and flush');await stateIs('Stopped · no RX recorded')
   const pauseName='WDPAUSE_%n_%a_%C-%B-%d_%I-%M-%S_%p'
   const pauseStamp='[%a %A %b %B %C %I:%M:%S.%e %p] %v'
   await fill(nameField,pauseName);await fill(stampField,pauseStamp)
   assert.equal((await presetValues(panelSel)).name,pauseName);assert.equal((await presetValues(panelSel)).stamp,pauseStamp)
   assert.ok(await cdp.eval('!('+panel()+')?.textContent.includes("Invalid:")'))
   await clock(1);await action('Start recording');await stateIs('Recording · waiting for RX')
   const pauseFiles=async()=>(await actualRaw()).filter(x=>x.name.startsWith('WDPAUSE_')).sort((a,b)=>a.name.localeCompare(b.name))
   const pf=await wait('new-format empty RAW',async()=>{const fs=await pauseFiles();return fs.length===1&&fs[0].b.length===0?fs[0]:false})
   assert.match(pf.name,/^WDPAUSE_.+_Tue_30-January-01_11-59-50_PM-[a-f0-9]+-0001\.raw$/)
   const loopBatch=async(n)=>{const start=await rx('A10');await writeFile(control,'RX_RUN');await wait('peer new batch',async()=>await rx('A10')>=start+n);await pauseRX('A10');return {start,end:await rx('A10')}}
   const markers=(a,b)=>Buffer.from(Array.from({length:b-a},(_,i)=>'WD_RX_A10_'+String(a+i+1).padStart(5,'0')+'\r\n').join(''))
   const trustedPause=async(label)=>{await cdp.eval('(()=>{window.__wdPauseTrusted=null;document.addEventListener("click",e=>{window.__wdPauseTrusted={trusted:e.isTrusted,label:e.target.closest("button")?.textContent.trim()}},{capture:true,once:true});return true})()');await action(label);assert.deepEqual(await cdp.eval('window.__wdPauseTrusted'),{trusted:true,label})}
   const firstP=await loopBatch(8),oldPayload=markers(firstP.start,firstP.end)
   assert.equal(firstP.start,0)
   await wait('all pre-pause markers on disk',async()=>{const f=await pauseFiles();return f.length===1&&f[0].b.equals(oldPayload)})
   await trustedPause('Pause recording');await stateIs('Paused · RX not recorded')
   // A full-height Logs panel can leave xterm with only its cursor row.
   // Close it with a real toolbar click, then admit peer RX while paused.
   const pausedToolbarClick=async()=>{await cdp.eval('(()=>{window.__wdLogToolbarTrusted=false;document.addEventListener("click",e=>{window.__wdLogToolbarTrusted=e.isTrusted},{capture:true,once:true});return true})()');await click(menuButton());assert.equal(await cdp.eval('window.__wdLogToolbarTrusted'),true)}
   await pausedToolbarClick();await wait('paused SSH log panel closed',()=>cdp.eval('!('+panel()+')'))
   const hidden1=await loopBatch(6),hiddenBytes1=markers(hidden1.start,hidden1.end)
   await wait('paused peer RX still displayed',()=>cdp.eval('('+pane()+')?.querySelector(".xterm-rows")?.textContent.includes('+js('WD_RX_A10_'+String(hidden1.end).padStart(5,'0'))+')'))
   await pausedToolbarClick();await stateIs('Paused · RX not recorded')
   await wait('first paused RX loss explicitly counted',()=>cdp.eval('('+panel()+')?.textContent.includes('+js('Paused RX excluded: '+hiddenBytes1.length+' bytes')+')'))
   assert.ok((await pauseFiles())[0].b.equals(oldPayload));assert.equal((await pauseFiles()).length,1)
   await trustedPause('Resume recording');await stateIs('Recording RX')
   const sameDay=await loopBatch(5),sameDayBytes=markers(sameDay.start,sameDay.end)
   const firstDay=Buffer.concat([oldPayload,sameDayBytes])
   await wait('same writer resumed on existing raw',async()=>{const fs=await pauseFiles();return fs.length===1&&fs[0].name===pf.name&&fs[0].b.equals(firstDay)})
   await trustedPause('Pause recording');await stateIs('Paused · RX not recorded')
   await clock(2);const hidden2=await loopBatch(5),hiddenBytes2=markers(hidden2.start,hidden2.end),skipped=hiddenBytes1.length+hiddenBytes2.length
   await wait('cumulative explicit pause skip visible',()=>cdp.eval('('+panel()+')?.textContent.includes('+js('Paused RX excluded: '+skipped+' bytes')+')'))
   assert.equal((await pauseFiles()).length,1);assert.ok((await pauseFiles())[0].b.equals(firstDay))
   await trustedPause('Resume recording')
   const otherDay=await loopBatch(6),day2Payload=markers(otherDay.start,otherDay.end)
   const pfs=await wait('real receive after midnight slices same generation',async()=>{const fs=await pauseFiles();return fs.length===2?fs:false})
   const firstFile=pfs.find(x=>x.name===pf.name),secondFile=pfs.find(x=>x.name!==pf.name)
   assert.ok(firstFile&&secondFile)
   assert.match(secondFile.name,/^WDPAUSE_.+_Wed_30-January-02_12-00-10_AM-[a-f0-9]+-0002\.raw$/)
   assert.equal(pf.name.match(/-([a-f0-9]+)-0001\.raw$/)[1],secondFile.name.match(/-([a-f0-9]+)-0002\.raw$/)[1])
   await wait('resumed second-day RX exact',async()=>(await readFile(join(recordingDir,secondFile.name))).equals(day2Payload))
   assert.ok((await readFile(join(recordingDir,firstFile.name))).equals(firstDay))
   await action('Stop recording and flush');await stateIs('Stopped · flushed')
   const oldFiles=[firstFile.name,secondFile.name]
   const exactText=(b,header)=>Buffer.from(b.toString('utf8').split(/(?<=\n)/).filter(Boolean).map(line=>header+line).join(''))
   const expectedTexts=[exactText(firstDay,'[Tue Tuesday Jan January 30 11:59:50.000 PM] '),exactText(day2Payload,'[Wed Wednesday Jan January 30 12:00:10.000 AM] ')]
   for(let i=0;i<oldFiles.length;i++)assert.ok((await readFile(join(recordingDir,oldFiles[i].replace(/\.raw$/,'.log')))).equals(expectedTexts[i]))
   const paths=oldFiles.flatMap(n=>[n,n.replace(/\.raw$/,'.log')]).map(n=>join(recordingDir,n))
   const hashes=await Promise.all(paths.map(async p=>sha(await readFile(p))))
   await loopBatch(5);assert.deepEqual(await Promise.all(paths.map(async p=>sha(await readFile(p)))),hashes)
   await assertNoPresetTX('A10','pause, resume and Stop')
   const releaseScript='$ErrorActionPreference="Stop"; $paths=ConvertFrom-Json $env:WD_PAUSE_VERIFY_PATHS; foreach($path in $paths){$f=[IO.File]::Open($path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);$f.Dispose()}; Write-Output "PAUSE_FILE_RELEASE_OK"'
   const released=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',releaseScript],{env:{...process.env,WD_PAUSE_VERIFY_PATHS:JSON.stringify(paths)},windowsHide:true,timeout:15000})
   assert.match(released.stdout,/PAUSE_FILE_RELEASE_OK/)
   ev.checks.actualPauseResumeSameGeneration=true
   ev.pauseResume={pass:true,explicitSkippedBytes:skipped,trustedClicks:4,zeroTX:true,continuedTerminalRX:true,rawFiles:oldFiles,rawBytes:[firstDay.length,day2Payload.length],pathHashes:hashes,fileRelease:true,stopFrozen:true,calendarBoundary:'simulated renderer day rollover'}
   await shot('rc16-ssh-pause-resume-stopped.png')
   // Direct Log submenu: same exact candidate and known A10 peer. Retain all
   // preceding RC17 native picker/pause/size/reveal tests unchanged.
   const nativeMenu=createNativeLogMenu(cdp,{run,appPid:app.pid,exe})
   const nativeTarget=()=>q('tab-header.active .name')
   const menuFiles=async()=>Promise.all((await actualRaw()).map(async f=>({name:f.name,bytes:f.b,text:await readFile(join(recordingDir,f.name.replace(/\.raw$/,'.log'))).catch(()=>null)})))
   const closeNativePanel=async()=>{if(await panelStatus()){await click(menuButton());await wait('native Log test panel closed',()=>cdp.eval('!('+panel()+')'))}}
   const nativeDirectory=q(panelSel+' input[aria-label="SSH log directory"]')
   await openLogPanel()
   assert.ok(await cdp.eval('(()=>{const e='+nativeDirectory+';if(!e||e.disabled)return false;e.focus();e.select();return document.activeElement===e})()'))
   await key('Backspace','Backspace',8)
   await wait('clear directory for direct native picker cancellation',()=>cdp.eval('('+nativeDirectory+')?.value===""'))
   await closeNativePanel()
   ev.nativeLogCancel=await verifyNativeLogCancel({menu:nativeMenu,target:nativeTarget,header:true,files:menuFiles,nativePickerCancel:()=>nativePicker('Cancel'),assertNotRecording:async()=>{await stateIs('Stopped · flushed');await closeNativePanel()},assertNoTX:()=>assertNoPresetTX('A10','native Log picker cancel')})
   await openLogPanel();await fill(nativeDirectory,recordingDir);await closeNativePanel()
   const menuReceive=async()=>{await click('('+pane()+')?.querySelector(".xterm-screen")')
      await wait('native Log actual terminal viewport ready',()=>cdp.eval('('+pane()+')?.querySelector(".xterm-rows")?.childElementCount>=3'))
      await delay(300)
      const batch=await loopBatch(4)
      await wait('native Log actual displayed peer marker',()=>cdp.eval('('+pane()+')?.querySelector(".xterm-rows")?.textContent.includes('+js('WD_RX_A10_'+String(batch.end).padStart(5,'0'))+')'))
      return markers(batch.start,batch.end)
   }
   ev.nativeLogMenu=await verifyNativeLogCycle({menu:nativeMenu,target:nativeTarget,header:true,files:menuFiles,receive:menuReceive,assertNoTX:()=>assertNoPresetTX('A10','native Log menu cycle'),
      observePaused:async()=>{await stateIs('Paused · RX not recorded');const n=await cdp.eval('Number(('+panel()+')?.textContent.match(/Paused RX excluded: (\\d+) bytes/)?.[1])');await closeNativePanel();return n},
      observeStopped:async()=>{await stateIs('Stopped · flushed');await closeNativePanel()},
      verifyReveal:(name,clickNative)=>rawReveal.verify(join(recordingDir,name),'Native Log > Reveal RAW file',clickNative)})
   ev.checks.actualNativeLogMenu=true
   await shot('rc18-ssh-native-log-menu.png');await closePane();await restoreClock()
   await launch('WD-LOG-BAD','B1');await action('Start recording');await stateIs('Recording failed');const err=await wait('non-directory error visible',panelAlert);assert.match(err,/EEXIST|ENOTDIR|mkdir|directory/i);ev.checks.badDirectoryFailureVisible=true;ev.badDirectoryMessage=err;await shot('rc9-logging-bad-directory-failure.png')
   ev.pass=true;await writeFile(join(evidenceDir,'logging-v2-gui.json'),JSON.stringify(ev,null,2));return ev
 }catch(e){ev.failed=String(e?.message??e);try{await shot('rc9-logging-test-failure.png')}catch{};await writeFile(join(evidenceDir,'logging-v2-gui.json'),JSON.stringify(ev,null,2));throw e}finally{await restoreClock()}
}
