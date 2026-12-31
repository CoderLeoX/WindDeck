// Actual RC25 disposable Windows only, deny-by-default native COM293 peer.
// No physical port, user computer, protocol data or application internals.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile,writeFile,readdir,copyFile,mkdir} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {installXmodemPeer} from './xmodem-1k-gui.mjs'
import {scanThroughput,CAP_BYTES,dayFiles,dayBytes,assertFrozenDay} from './serial-soak-scan.mjs'
import {poll,delay,samePath} from './smoke-lib.mjs'
const js=JSON.stringify,key='__wdSerialLongSoakPeer',port='COM293',profile='WD-RC6-SERIAL-ASK',duration=1800000,interval=125
const toolbar='serial-tab terminal-toolbar button',panel='serial-recording-panel'
const buttons=(s,t)=>`[...document.querySelectorAll(${js(s)})].filter(e=>e.getClientRects().length&&e.textContent.trim()===${js(t)})`
const localDate=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')
const offset=d=>{const n=-d.getTimezoneOffset();return (n<0?'-':'+')+String(Math.floor(Math.abs(n)/60)).padStart(2,'0')+':'+String(Math.abs(n)%60).padStart(2,'0')}
export async function verifySerialSoakGui(cdp,{configFile,evidenceDir,appPid,exe,run,nonce}){
 assert.equal(process.platform,'win32');assert.equal(process.env.GITHUB_ACTIONS,'true');assert.equal(new URL(cdp.ws.url).hostname,'127.0.0.1')
 assert.match(dirname(configFile),/[\\/]data-winddeck$/i);assert.ok(samePath(dirname(configFile),await cdp.eval("require('@electron/remote').app.getPath('userData')")))
 assert.match(nonce,/^SMOKE_[a-f0-9]{16}$/)
 const initial=await readFile(configFile,'utf8');assert.ok(initial.includes(profile)&&!initial.includes(port),'Require prior deny-only profile, no prior synthetic port')
 const recordingDir=join(dirname(configFile),'WD-SERIAL-LONG-SOAK-logs');await mkdir(recordingDir,{recursive:false})
 const evidence={pass:false,syntheticNativeBoundary:true,physicalCOM:false,port,requestedWallMs:duration,nominalIntervalMs:interval,frameBytes:512,zeroTX:false,simulatedClock:false,checkpoints:[],clickAttempts:[],phases:[]}
 const wait=(label,fn,ms=20000)=>poll(fn,ms,100).catch(e=>{throw Error(label+': '+e.message)})
 const rpc=expr=>cdp.eval(`(()=>{const f=window[${js(key)}];if(!f)throw Error('Missing denied native boundary');return ${expr}})()`)
 const peer=()=>rpc('f.snapshot()')
 async function cleanPeer(active=true){const s=await peer();assert.equal(s.active,active);assert.deepEqual(s.unexpectedTx,[]);assert.deepEqual(s.faults,[]);assert.deepEqual(s.transfers,[]);assert.deepEqual(s.manualPhases,[]);assert.equal(s.manualActive,false);assert.ok(s.opens.every(x=>x.path===port&&x.baudRate===115200));return s}
 async function click(query,label){
  const trace={label,attempts:[],dispatched:false};evidence.clickAttempts.push(trace)
  const locate=(mode,point)=>cdp.eval(`(()=>{const a=(${query});if(!Array.isArray(a)||a.length!==1)return {state:'not-unique',count:a?.length};const e=a[0];if(!e.isConnected||e.disabled||!e.getClientRects().length)return {state:'not-visible'};if(${js(mode)}==='start'){e.scrollIntoView({block:'center'});window.__wdSerialSoakCandidate=e}else if(window.__wdSerialSoakCandidate!==e)return {state:'changed-node'};const r=e.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2,h=document.elementFromPoint(x,y);if(!h||!e.contains(h))return {state:'not-hit',x,y};if(${js(mode)}==='arm'){const q=${js(point)};if(Math.abs(x-q.x)>=1||Math.abs(y-q.y)>=1||!e.contains(document.elementFromPoint(q.x,q.y)))return {state:'moved',x,y};window.__wdSerialSoakClick=null;e.addEventListener('click',ev=>window.__wdSerialSoakClick={trusted:ev.isTrusted,within:e.contains(ev.target),button:ev.button},{capture:true,once:true})}return {state:'hit',x,y}})()`)
  const stable=(a,b)=>a?.state==='hit'&&b?.state==='hit'&&Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1
  const end=Date.now()+20000;let pt=null
  for(let n=1;n<=80&&Date.now()<end;n++){const a=await locate('start'),attempt={n,a};trace.attempts.push(attempt);if(a.state!=='hit'){await delay(120);continue}await cdp.call('Input.dispatchMouseEvent',{x:a.x,y:a.y,type:'mouseMoved',button:'none',buttons:0});await delay(120);const b=attempt.b=await locate('sample');if(!stable(a,b))continue;await delay(80);const c=attempt.c=await locate('sample');if(!stable(b,c))continue;const d=attempt.arm=await locate('arm',{x:c.x,y:c.y});if(!stable(c,d))continue;pt={x:c.x,y:c.y};break}
  assert.ok(pt,'No stable actual target '+label);trace.point=pt;trace.dispatched=true
  await cdp.call('Input.dispatchMouseEvent',{...pt,type:'mousePressed',button:'left',buttons:1,clickCount:1});await cdp.call('Input.dispatchMouseEvent',{...pt,type:'mouseReleased',button:'left',buttons:0,clickCount:1})
  trace.proof=await wait('trusted click '+label,()=>cdp.eval('window.__wdSerialSoakClick'));assert.deepEqual(trace.proof,{trusted:true,within:true,button:0})
 }
 const button=(sel,label)=>click(buttons(sel,label),label)
 async function setField(label,value){
  const sel=panel+' input[aria-label="'+label+'"]'
  await wait('actual reachable log setting '+label,()=>cdp.eval(`(()=>{const e=document.querySelector(${js(sel)});if(!e||e.disabled||!e.getClientRects().length)return false;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);if(!h||!e.contains(h))return false;e.focus();return document.activeElement===e})()`))
  await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,modifiers:2})
  try{await cdp.call('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2});await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'a',code:'KeyA',windowsVirtualKeyCode:65,modifiers:2})}finally{await cdp.call('Input.dispatchKeyEvent',{type:'keyUp',key:'Control',code:'ControlLeft',windowsVirtualKeyCode:17,modifiers:0})}
  await cdp.call('Input.insertText',{text:value});await wait('actual value '+label,()=>cdp.eval(`document.querySelector(${js(sel)})?.value===${js(value)}`))
 }
 const isRecording=()=>cdp.eval("[...document.querySelectorAll('serial-recording-panel [role=status]')].some(e=>e.textContent.trim().startsWith('Recording'))")
 const sessions={},freeze={};let frozenOldFiles=null,firstNewDay=null,resourceFailures=0,lastResourceSample=-Infinity
 const startGeneration=id=>{sessions[id]={count:0,hash:createHash('sha256'),closed:false,paused:false,first:null,last:null,maxGap:0}}
 const snapshot=()=>({sessions:Object.fromEntries(Object.entries(sessions).map(([id,x])=>[id,{rx:x.count,closed:x.closed,paused:x.paused,txBytes:0,events:[],sentSHA256:x.hash.copy().digest('hex'),firstSent:x.first,lastSent:x.last,maxSendGapSeconds:x.maxGap}]))})
 // Independent generator implementation: hash each actual accepted injected
 // native RX frame; scanner reconstructs separate exact sequence/body.
 async function send(id){
  const s=sessions[id],h=Buffer.from(['WD_SOAK',id,String(s.count+1).padStart(6,'0'),nonce,''].join('_'),'ascii'),b=Buffer.alloc(512,46)
  h.copy(b);Buffer.from('中文🙂é').copy(b,h.length);b[510]=13;b[511]=10;const cut=h.length+1
  assert.ok(await rpc('(f.active.inject('+js([...b.subarray(0,cut)])+'),true)'));await delay(2);assert.ok(await rpc('(f.active.inject('+js([...b.subarray(cut)])+'),true)'))
  const t=Date.now()/1000;s.count++;s.hash.update(b);s.first??=t;if(s.last)s.maxGap=Math.max(s.maxGap,t-s.last);s.last=t
 }
 const scan=async(options={})=>scanThroughput(recordingDir,snapshot(),async()=>snapshot(),nonce,options)
 const strict=ids=>wait('strict drain '+ids.join(','),async()=>{try{return await scan({finalIds:ids,freeze})}catch{return false}})
 async function shot(name){await cdp.call('Page.enable');const r=await cdp.call('Page.captureScreenshot',{format:'png',fromSurface:true});await writeFile(join(evidenceDir,name),Buffer.from(r.data,'base64'))}
 async function saveLogs(label){const d=join(evidenceDir,label);await mkdir(d,{recursive:true});for(const n of (await readdir(recordingDir)).filter(x=>/^WD-SOAK-A-COM293-/.test(x)&&/\.(raw|log)$/.test(x)))await copyFile(join(recordingDir,n),join(d,n))}
 async function sample(label,ms,options={}){
  await cleanPeer();const activeId=Object.keys(sessions).at(-1),expectedTraffic='RX '+sessions[activeId].count*512+' B · TX queued 0 B'
  const traffic=await wait('actual exact serial RX and zero TX '+activeId,async()=>{const t=await cdp.eval("document.querySelector('serial-tab .serial-traffic-status')?.textContent");return t?.includes(expectedTraffic)?t:false})
  const r=await scan(options)
  const logBytes=dayBytes(r.fileProof);let native={status:'not-scheduled',total:{logBytes}}
  // Resource samples are observational only. Cap latency and failures; never
  // invalidate exact RX/file/Stop proofs because runner WMI is slow.
  if(resourceFailures>=3)native.status='skipped-after-bounded-failures'
  else if(ms-lastResourceSample>=300000||label==='stop-drain'){
   lastResourceSample=ms
   try{
    const ps=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$p=@(Get-Process -Name WindDeck -ErrorAction SilentlyContinue|Where-Object {$_.Path -and $_.Path.Equals($env:WD_EXE,[StringComparison]::OrdinalIgnoreCase)}|ForEach-Object{[pscustomobject]@{pid=$_.Id;workingSet=$_.WorkingSet64;privateBytes=$_.PrivateMemorySize64;handles=$_.Handles;cpuSeconds=$_.CPU}});$d=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($env:WD_LOG_ROOT));[pscustomobject]@{processes=$p;freeBytes=$d.AvailableFreeSpace;totalBytes=$d.TotalSize}|ConvertTo-Json -Depth 4 -Compress"],{env:{...process.env,WD_EXE:exe,WD_LOG_ROOT:recordingDir},windowsHide:true,timeout:5000})
    native=JSON.parse(ps.stdout.trim());if(!(Array.isArray(native.processes)&&native.processes.some(p=>p.pid===appPid)&&native.processes.every(p=>p.workingSet>0&&p.privateBytes>0&&p.handles>0&&Number.isFinite(p.cpuSeconds))))throw Error('invalid optional resource witness')
    native.total={workingSet:native.processes.reduce((n,p)=>n+p.workingSet,0),privateBytes:native.processes.reduce((n,p)=>n+p.privateBytes,0),handles:native.processes.reduce((n,p)=>n+p.handles,0),cpuSeconds:native.processes.reduce((n,p)=>n+p.cpuSeconds,0),logBytes:Object.values(r.fileProof).reduce((n,p)=>n+p.bytes,0)}
    native.status='sampled'
   }catch(err){resourceFailures++;native={status:'unavailable',reason:err?.killed?'timeout':'unavailable-or-invalid',total:{logBytes}}}
  }
  const c=r.calendar.A
  if(frozenOldFiles)assertFrozenDay(r.fileProof,evidence.startedLocalDate,frozenOldFiles)
  if(c?.dates.length>=2&&!frozenOldFiles){
   assert.deepEqual(c.dates,[process.env.WD_SERIAL_EXPECT_START_DATE,process.env.WD_SERIAL_EXPECT_END_DATE]);frozenOldFiles=dayFiles(r.fileProof,c.dates[0]);assert.ok(Object.values(frozenOldFiles).some(f=>f.kind==='raw')&&Object.values(frozenOldFiles).some(f=>f.kind==='log'),'Missing completed old-day file proof')
   const nextFiles=dayFiles(r.fileProof,c.dates[1]);firstNewDay={observedAt:new Date().toISOString(),bytes:dayBytes(nextFiles),fileNames:Object.keys(nextFiles),boundary:c.dateBoundaries[0]};assert.ok(firstNewDay.bytes>0&&firstNewDay.fileNames.length>0)
  }
  const cp={label,elapsedMs:Math.round(ms),utc:new Date().toISOString(),localDate:localDate(new Date()),routes:r,files:r.fileProof,calendar:r.calendar,native,traffic,peer:snapshot()}
  evidence.checkpoints.push(cp);console.log('SERIAL_SOAK_CHECKPOINT '+JSON.stringify(cp));await writeFile(join(evidenceDir,'serial-soak.json'),JSON.stringify(evidence,null,2));return r
 }
 try{
  assert.ok(await cdp.eval('('+installXmodemPeer.toString()+')('+[key,port,[1]].map(js).join(',')+')'))
  await button('.workspace-toolbar button.workspace-action','Serial')
  await button('selector-modal a.list-group-item:has(profile-icon i.fa-microchip):not(:has(profile-icon i.fa-history)) .title',profile)
  await wait('actual synthetic enum',async()=> (await peer()).listCalls>0)
  await wait('baud chooser',()=>cdp.eval("[...document.querySelectorAll('selector-modal input')].some(e=>e.getClientRects().length&&e.placeholder==='Baud rate')"))
  await button('selector-modal a.list-group-item .title','115200')
  await wait('actual exact COM293 open',async()=> (await peer()).opens.length===1&&(await peer()).active);await cleanPeer()
  await button(toolbar,'Logs (idle)')
  const pattern='WD-SOAK-A-{port}-{date}-{session}',stamp='[%Y-%m-%d %H:%M:%S.%e %z] %v'
  for(const [label,value] of [['Log directory',recordingDir],['Log file name pattern',pattern],['Maximum raw log size in MiB','1']])await setField(label,value)
  const checkbox="[...document.querySelectorAll('serial-recording-panel .form-line')].filter(e=>e.querySelector('.title')?.textContent.includes('Timestamped text alongside raw')).map(e=>e.querySelector('input[type=checkbox]')).filter(Boolean)"
  if(!await cdp.eval(`(${checkbox})[0]?.checked`))await click(checkbox,'Timestamped text alongside raw')
  await wait('timestamp selected and exact text controls rendered',()=>cdp.eval(`(${checkbox})[0]?.checked===true&&!!document.querySelector('serial-recording-panel input[aria-label="Maximum text log size in MiB"]')&&!!document.querySelector('serial-recording-panel input[aria-label="Log timestamp format"]')`));await setField('Maximum text log size in MiB','1');await setField('Log timestamp format',stamp)
  const fields=[['Log directory',recordingDir],['Log file name pattern',pattern],['Maximum raw log size in MiB','1'],['Maximum text log size in MiB','1'],['Log timestamp format',stamp]]
  const readback=await cdp.eval(`(${js(fields.map(x=>x[0]))}).map(label=>[label,document.querySelector('serial-recording-panel input[aria-label="'+label+'"]')?.value])`);assert.deepEqual(readback,fields,'actual final log config readback after conditional render');assert.ok(await cdp.eval(`(${checkbox})[0]?.checked===true`))
  evidence.formConfig={filenamePattern:pattern,timestampFormat:stamp,rawCapBytes:CAP_BYTES,textCapBytes:CAP_BYTES,actualControls:true}
  evidence.startedAt=new Date().toISOString();evidence.startedLocalDate=localDate(new Date());evidence.startedOffset=offset(new Date())
  const renderer=await cdp.eval("(()=>{const d=new Date();return {utc:d.toISOString(),year:d.getFullYear(),month:d.getMonth()+1,day:d.getDate(),offsetMinutes:d.getTimezoneOffset()}})()")
  assert.equal([renderer.year,String(renderer.month).padStart(2,'0'),String(renderer.day).padStart(2,'0')].join('-'),evidence.startedLocalDate);assert.equal(renderer.offsetMinutes,new Date().getTimezoneOffset());assert.ok(Math.abs(Date.parse(renderer.utc)-Date.now())<5000)
  const planned=process.env.WD_SERIAL_EXPECT_MIDNIGHT==='true';assert.ok(planned,'Actual local midnight must be planned');assert.equal(evidence.startedLocalDate,process.env.WD_SERIAL_EXPECT_START_DATE);assert.equal(evidence.startedOffset,process.env.WD_SERIAL_EXPECT_OFFSET);assert.equal(evidence.startedOffset,'+00:00');const midnight=Date.parse(process.env.WD_SERIAL_EXPECT_END_DATE+'T00:00:00Z');assert.ok(Number.isFinite(midnight))
  evidence.rendererClock=renderer;evidence.plannedRealMidnight=planned
  await button(panel+' button','Start recording');await wait('actual recording',isRecording);const actualRecordingStartedAt=new Date();const minutesUntilMidnight=(midnight-actualRecordingStartedAt.getTime())/60000;assert.equal(localDate(actualRecordingStartedAt),evidence.startedLocalDate);assert.ok(minutesUntilMidnight>=5&&minutesUntilMidnight<=22,'Actual recording started outside 5–22 minute UTC midnight window');evidence.actualRecordingStart={utc:actualRecordingStartedAt.toISOString(),minutesUntilMidnight};await button(toolbar,'Logs (recording)')
  startGeneration('A1');let generation='A1',reconnected=false;const start=performance.now()
  for(let i=0;i<5;i++)await send(generation)
  await sample('start',performance.now()-start);await shot('serial-soak-start.png')
  let next=60000,nextSend=performance.now()
  while(performance.now()-start<duration){
   const elapsed=performance.now()-start
   if(!reconnected&&elapsed>=duration/2){
    sessions.A1.paused=true;const b=await strict(['A1']);freeze.A1={count:b.A1.count,sha:b.A1.rawSHA256,textSHA:b.A1.textSHA}
    await button(toolbar,'Disconnect');await wait('same synthetic port closed',async()=> !(await peer()).active);await cleanPeer(false);sessions.A1.closed=true
    await button(toolbar,'Connect');await wait('same COM293 second native open',async()=> (await peer()).opens.length===2&&(await peer()).active);await cleanPeer()
    await button(toolbar,'Logs (recording)');await wait('same-port writer remains active',isRecording);await button(toolbar,'Logs (recording)')
    startGeneration('A2');generation='A2';for(let i=0;i<5;i++)await send(generation)
    const a=await sample('same-port-reconnect',performance.now()-start,{freeze});assert.equal(a.A1.sessionKey,a.A2.sessionKey,'writer identity changed')
    evidence.phases.push({kind:'actual-same-port-writer-reuse',before:'A1',after:'A2',sessionKey:a.A2.sessionKey,sharedFiles:a.A2.files.filter(n=>a.A1.files.includes(n)),nativeOpens:(await peer()).opens});reconnected=true;nextSend=performance.now()
   }
   if(elapsed>=next){await sample('periodic',performance.now()-start,{freeze});next+=60000;nextSend=performance.now()}
   await send(generation);nextSend+=interval;await delay(Math.max(0,nextSend-performance.now()))
  }
  evidence.actualWallMs=Math.round(performance.now()-start);assert.ok(evidence.actualWallMs>=duration&&reconnected)
  sessions.A2.paused=true;const final=await strict(['A2']);freeze.A2={count:final.A2.count,sha:final.A2.rawSHA256,textSHA:final.A2.textSHA}
  const raws=Object.values(final.fileProof).filter(f=>f.kind==='raw'),texts=Object.values(final.fileProof).filter(f=>f.kind==='log')
  const rawBytes=raws.reduce((n,f)=>n+f.bytes,0),textBytes=texts.reduce((n,f)=>n+f.bytes,0),rate=rawBytes/(evidence.actualWallMs/1000)
  assert.equal(rawBytes,(sessions.A1.count+sessions.A2.count)*512);assert.ok(raws.filter(f=>f.bytes===CAP_BYTES).length>=2&&texts.filter(f=>f.part>1).length>=2,'Missing repeated independent RAW/Text size splits');assert.ok(rate>=2048,'Actual serial rate below 2KiB/s')
  const cal=final.calendar.A;assert.ok(Math.abs(cal.firstStamp-sessions.A1.first*1000)<10000&&Math.abs(cal.lastStamp-sessions.A2.last*1000)<10000,'timestamp peer window mismatch')
  evidence.finishedLocalDate=localDate(new Date());const crossed=evidence.startedLocalDate!==evidence.finishedLocalDate
  assert.deepEqual(cal.dates,crossed?[evidence.startedLocalDate,evidence.finishedLocalDate]:[evidence.startedLocalDate]);assert.deepEqual(cal.offsets,[evidence.startedOffset]);assert.equal(offset(new Date()),evidence.startedOffset)
  assert.ok(crossed,'Natural UTC midnight did not occur');assert.equal(evidence.finishedLocalDate,process.env.WD_SERIAL_EXPECT_END_DATE)
  assert.equal(cal.dateBoundaries.length,1);assert.ok(cal.prefixCounts[evidence.startedLocalDate]>0&&cal.prefixCounts[evidence.finishedLocalDate]>0);assert.ok(frozenOldFiles&&firstNewDay&&Object.keys(frozenOldFiles).length>=2,'No old-day freeze witness');assertFrozenDay(final.fileProof,evidence.startedLocalDate,frozenOldFiles)
  const oldStamp=cal.dayStamps[evidence.startedLocalDate],newStamp=cal.dayStamps[evidence.finishedLocalDate];assert.ok(oldStamp.last<midnight&&oldStamp.last>=midnight-30000,'Missing old-day RX near true midnight');assert.ok(newStamp.first>=midnight&&newStamp.first<=midnight+30000,'Missing new-day RX near true midnight');assert.ok(cal.dateBoundaries[0].streamOffset>0&&cal.dateBoundaries[0].streamOffset<rawBytes)
  const finalNewFiles=dayFiles(final.fileProof,evidence.finishedLocalDate),finalNewBytes=dayBytes(finalNewFiles);assert.ok(finalNewBytes>firstNewDay.bytes,'New-day files did not continue appending');assert.ok(Object.values(finalNewFiles).some(f=>f.kind==='raw')&&Object.values(finalNewFiles).some(f=>f.kind==='log'))
  evidence.calendar={pass:true,actualOSClock:true,naturalMidnight:crossed,dateWitness:cal,frozenOldFiles,dayTransition:{expectedMidnightUtc:new Date(midnight).toISOString(),oldLastStamp:oldStamp.last,newFirstStamp:newStamp.first,oldBytes:dayBytes(frozenOldFiles),oldFileCount:Object.keys(frozenOldFiles).length,firstNewDay,finalNewBytes,finalNewFileNames:Object.keys(finalNewFiles)}}
  evidence.throughput={pass:true,rawBytes,textBytes,bytesPerSecond:rate,rawFiles:raws.length,textFiles:texts.length,fullRawFiles:raws.filter(f=>f.bytes===CAP_BYTES).length,independentTextParts:texts.filter(f=>f.part>1).length,perGeneration:Object.fromEntries(Object.entries(sessions).map(([id,x])=>[id,{frames:x.count,rawBytes:x.count*512,maxInGenerationGapSeconds:x.maxGap,firstSent:x.first,lastSent:x.last}]))}
  await button(toolbar,'Logs (recording)');await button(panel+' button','Stop recording and flush');await wait('actual flushed Stop',()=>cdp.eval("[...document.querySelectorAll('serial-recording-panel [role=status]')].some(e=>e.textContent.trim()==='Stopped · flushed')"))
  const stopped=await sample('stop-drain',performance.now()-start,{freeze}),files=stopped.fileProof
  const released=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop';$n=0;Get-ChildItem -LiteralPath $env:WD_LOG_ROOT -File|Where-Object {$_.Name -match '^WD-SOAK-A-COM293-.*\\.(raw|log)$'}|ForEach-Object {$f=[IO.File]::Open($_.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);$f.Dispose();$n++};Write-Output $n"],{env:{...process.env,WD_LOG_ROOT:recordingDir},windowsHide:true,timeout:15000})
  assert.equal(Number(released.stdout.trim()),Object.keys(files).length,'Exclusive release did not cover every actual capture');evidence.allFileHandlesReleased=true
  await button(toolbar,'Logs (closed)');const prior=sessions.A2.count;await send('A2');assert.equal(sessions.A2.count,prior+1)
  const marker='WD_SOAK_A2_'+String(prior+1).padStart(6,'0')+'_'
  await wait('actual post-Stop native RX visible xterm',()=>cdp.eval(`document.querySelector('serial-tab .xterm-rows')?.textContent.includes(${js(marker)})`));evidence.postStopVisible=true;await delay(1000)
  const post=await sample('post-stop-real-frame',performance.now()-start,{freeze});assert.deepEqual(post.fileProof,files,'Stopped files changed after actual native RX');evidence.postStopFreeze=true
  await button(toolbar,'Disconnect');await wait('synthetic port closed',async()=> !(await peer()).active);sessions.A2.closed=true;const end=await cleanPeer(false);assert.equal(end.opens.length,2)
  await button('tab-header.active .buttons button','×');await wait('actual serial tab closed',()=>cdp.eval("!document.querySelector('serial-tab')"))
  const after=await scan({freeze});assert.deepEqual(after.fileProof,files,'Capture changed after teardown');await rpc('(f.dispose(),true)')
  evidence.allPeerClosed=true;evidence.zeroTX=true;evidence.routes=after;evidence.actualFiles=after.fileProof;evidence.frozenCounts=freeze
  assert.ok(evidence.checkpoints.length>=30);evidence.resourceSampling={sampled:evidence.checkpoints.filter(x=>x.native.status==='sampled').length,unavailable:evidence.checkpoints.filter(x=>x.native.status==='unavailable').length,notScheduled:evidence.checkpoints.filter(x=>x.native.status==='not-scheduled').length,skipped:evidence.checkpoints.filter(x=>x.native.status==='skipped-after-bounded-failures').length,maximumFailureAttempts:3,timeoutMs:5000,intervalMs:300000,primaryRequired:false};assert.equal(evidence.resourceSampling.sampled+evidence.resourceSampling.unavailable+evidence.resourceSampling.notScheduled+evidence.resourceSampling.skipped,evidence.checkpoints.length);evidence.pass=true;await saveLogs('serial-synthetic-logs');await shot('serial-soak-stop.png');return evidence
 }catch(err){evidence.failure=String(err?.message??err).slice(0,500);try{evidence.peer=await peer();evidence.generator=snapshot()}catch{};await saveLogs('serial-synthetic-failure').catch(()=>undefined);await shot('serial-soak-failure.png').catch(()=>undefined);throw err}
 finally{await writeFile(join(evidenceDir,'serial-soak.json'),JSON.stringify(evidence,null,2))}
}
