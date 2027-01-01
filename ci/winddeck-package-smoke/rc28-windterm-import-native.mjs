import assert from 'node:assert/strict'
import {readFile,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
const js=JSON.stringify
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const modal='windterm-session-import-modal'
const sshName='WD-RC28-MIGRATION-SSH'
const serialName='WD-RC28-MIGRATION-SERIAL'
const marker='WD-RC28-SYNTHETIC-NOT-A-CREDENTIAL'

// Read only the disposable CI config through the installed app's own YAML
// dependency. Return exact safe projected fields, never existing credentials.
function configProjection(cdp,configFile){
 return cdp.eval('(()=>{const fs=require("node:fs"),req=require("node:module").createRequire(require("node:path").join(require("@electron/remote").app.getAppPath(),"package.json")),yaml=req("js-yaml"),cfg=yaml.load(fs.readFileSync('+js(configFile)+',"utf8"));const a=(cfg.profiles??[]).find(p=>p.id==="ssh:custom:wd-rc8-A"),wanted=[ '+js(sshName)+','+js(serialName)+' ],groups=cfg.groups??[],profiles=(cfg.profiles??[]).filter(p=>wanted.includes(p.name));const path=id=>{const names=[],seen=new Set();while(id){if(seen.has(id)||names.length>8)return null;seen.add(id);const matches=groups.filter(g=>g.id===id);if(matches.length!==1)return null;names.unshift(matches[0].name);id=matches[0].parentGroupId}return names};return {existing:a&&{id:a.id,name:a.name,host:a.options?.host,port:a.options?.port,user:a.options?.user},profiles:profiles.map(p=>({id:p.id,type:p.type,name:p.name,path:path(p.group),host:p.options?.host,port:p.options?.port,user:p.options?.user,baudrate:p.options?.baudrate,databits:p.options?.databits,stopbits:p.options?.stopbits,parity:p.options?.parity,scriptsEmpty:Array.isArray(p.options?.scripts)&&p.options.scripts.length===0,credentialFree:p.type!=="ssh"||(p.options?.password===null&&Array.isArray(p.options?.privateKeys)&&p.options.privateKeys.length===0&&p.options?.proxyCommand===null),recordingOff:p.options?.recording?.autoStart===false,hasSourceMarker:JSON.stringify(p).includes('+js(marker)+')})),totalProfiles:(cfg.profiles??[]).length,totalGroups:groups.length}})()')
}
const sourceFile=(existing)=>[
 {'session.protocol':'SSH','session.target':'migration_fixture@127.0.0.1','session.port':existing.port,'session.label':sshName,'session.group':'移植/测试','session.autoLogin':marker,'process.arguments':marker},
 {'session.protocol':'Serial','session.target':'COM192','session.label':serialName,'session.group':'移植','serial.baudRate':115200,'session.logFilePath':marker},
 {'session.protocol':'SSH','session.target':existing.user+'@'+existing.host,'session.port':existing.port,'session.label':existing.name,'session.group':'移植'},
 {'session.protocol':'SSH','session.target':'other.invalid','session.label':sshName,'session.group':'移植/测试'},
 {'session.protocol':'TELNET','session.target':'unsupported.invalid'},
 {'session.protocol':'SSH','session.target':'user:'+marker+'@invalid','session.label':'invalid'},
]

export async function verifyRC28WindTermImport(cdp,ctx){
 const {wait,click,key,keyLetter,command,status,connections,tx,ready,focusS,focusTextarea,launch,q,text,shot,configFile,evidenceDir,progress}=ctx
 const out={checks:{},keyboard:[]};progress?.(out)
 const old=await connections();assert.ok(Object.values((await status()).sessions).every(s=>s.closed))
 await cdp.eval('document.querySelector("profile-tree .profile-tree").scrollTop=0')
 const group=text('profile-tree a.tree-item[data-tree-depth]','WD-RC8-GROUP-A')
 await cdp.eval('('+group+').scrollIntoView({block:"nearest"})')
 if(await cdp.eval('('+group+').getAttribute("aria-expanded")==="false"'))await click(group)
 await click(launch('A'),2)
 const peer=await wait('RC28 import fresh synthetic SSH',async()=>{const x=(await connections()).filter(p=>!old.includes(p));return x.length===1&&x[0].startsWith('A')?x[0]:null})
 await ready(peer);await focusS(peer)
 const all=await connections(),snapshot=async()=>Object.fromEntries(Object.entries((await status()).sessions).map(([id,v])=>[id,Buffer.from(v.tx??'','base64').toString('hex')]))
 const prior=await snapshot()
 const noTX=async()=>{await pause(200);assert.deepEqual(await connections(),all);assert.deepEqual(await snapshot(),prior)}
 const session=text('nav.workspace-menubar .workspace-menu > button','Session'),manage=text('nav.workspace-menubar .workspace-menu .dropdown-menu.show button','Manage profiles')
 await click(session);await click(manage)
 const opener=q('.windterm-import-launcher')
 await wait('actual settings Profiles import entry',()=>cdp.eval('!!('+opener+')&&!('+opener+').disabled'))
 const baseline=await configProjection(cdp,configFile),beforeConfig=await readFile(configFile)
 assert.ok(baseline.existing?.port&&baseline.existing.user&&baseline.profiles.length===0)
 const goodPath=join(evidenceDir,'rc28-synthetic-user.sessions'),badPath=join(evidenceDir,'rc28-invalid-user.sessions')
 await writeFile(goodPath,JSON.stringify(sourceFile(baseline.existing)),'utf8');await writeFile(badPath,Buffer.from([0xff,0xfe,0xfd]))
 const isOpen=()=>cdp.eval('!!document.querySelector('+js(modal)+')')
 const open=async()=>{await click(opener);await wait('actual WindTerm import modal',isOpen)}
 const closed=()=>wait('WindTerm import modal closed',async()=>!(await isOpen()))
 const confirm=q(modal+' .modal-footer button.btn-primary'),cancel=text(modal+' button','Cancel'),choose=text(modal+' button','Choose session file')
 const modalText=()=>cdp.eval('document.querySelector('+js(modal)+')?.innerText??""')
 // Select only the synthetic local fixture file through the actual HTML file
 // input. No user filesystem discovery and no OS dialog automation needed.
 async function selectFile(path){
  const doc=await cdp.call('DOM.getDocument',{depth:1,pierce:true})
  const selected=await cdp.call('DOM.querySelector',{nodeId:doc.root.nodeId,selector:modal+' input[type=file]'})
  assert.ok(selected.nodeId)
  await cdp.call('DOM.setFileInputFiles',{nodeId:selected.nodeId,files:[path]})
  await wait('native file reading complete',async()=>!(await modalText()).includes('Reading sessions'))
 }
 const preview=async()=>{
  const message=await wait('actual import preview',async()=>{const value=await modalText();return value.includes('2 ready to import')&&value.includes('4 skipped (2 conflicts)')?value:null})
  assert.match(message,/WindTerm import/);assert.match(message,/migration_fixture@127\.0\.0\.1:/);assert.match(message,/COM192/);assert.match(message,/移植/);assert.ok(!message.includes(marker))
  return {ready:2,skipped:4,conflicts:2,source:6}
 }
 const physical=(type,repeat=false)=>cdp.call('Input.dispatchKeyEvent',{type,key:'x',code:'KeyX',windowsVirtualKeyCode:88,autoRepeat:repeat})
 const identical=async()=>assert.ok((await readFile(configFile)).equals(beforeConfig),'preview/cancel unexpectedly persisted config')
 try{
  await open();await selectFile(goodPath);out.preview=await preview();await identical();await noTX()
  await cdp.eval('window.__wdRC28Keys=[];window.__wdRC28KeyListener=e=>window.__wdRC28Keys.push({key:e.key,type:e.type,repeat:e.repeat,trusted:e.isTrusted});for(const type of ["keydown","keyup"])document.addEventListener(type,window.__wdRC28KeyListener,true)')
  await cdp.eval('('+choose+').focus()');await physical('rawKeyDown');await key('Escape','Escape',27);assert.equal(await isOpen(),true)
  await click(cancel);assert.equal(await isOpen(),true);await physical('rawKeyDown',true);await physical('keyUp')
  await click(cancel);await closed();await identical();await noTX()
  out.keyboard=await cdp.eval('window.__wdRC28Keys');assert.ok(out.keyboard.length>=5&&out.keyboard.every(e=>e.trusted)&&out.keyboard.some(e=>e.repeat&&e.key==='x'))
  out.checks.heldCancelZero=true
  await open();await selectFile(badPath);await wait('invalid UTF8 visible error',()=>cdp.eval('!!document.querySelector('+js(modal+' [role=alert]')+')'))
  assert.equal(await cdp.eval('('+confirm+').disabled'),true);await click(cancel);await closed();await identical();await noTX();out.checks.invalidRefused=true
  await open();await selectFile(goodPath);await preview();await identical();await click(confirm);await closed()
  const saved=await wait('exact two imported profiles persisted',async()=>{const value=await configProjection(cdp,configFile);return value.profiles.length===2?value:null},20000)
  const a=saved.profiles.find(p=>p.name===sshName),b=saved.profiles.find(p=>p.name===serialName)
  assert.equal(saved.totalProfiles,baseline.totalProfiles+2);assert.equal(saved.totalGroups,baseline.totalGroups+3);assert.deepEqual(saved.existing,baseline.existing)
  assert.deepEqual(a.path,['WindTerm import','移植','测试']);assert.deepEqual(b.path,['WindTerm import','移植']);assert.equal(a.type,'ssh');assert.equal(a.host,'127.0.0.1');assert.equal(a.port,baseline.existing.port);assert.equal(a.user,'migration_fixture')
  assert.equal(b.type,'serial');assert.equal(b.port,'COM192');assert.equal(b.baudrate,115200);assert.equal(b.databits,8);assert.equal(b.stopbits,1);assert.equal(b.parity,'none')
  assert.ok(saved.profiles.every(p=>p.scriptsEmpty&&p.credentialFree&&p.recordingOff&&!p.hasSourceMarker))
  await noTX();out.saved=saved;out.checks.explicitExactSave=true
  const afterSave=await readFile(configFile)
  await open();await selectFile(goodPath);await wait('repeat import has no new sessions',async()=>{const value=await modalText();return value.includes('0 ready to import')&&value.includes('6 skipped (4 conflicts)')})
  assert.equal(await cdp.eval('('+confirm+').disabled'),true);await click(cancel);await closed();assert.ok((await readFile(configFile)).equals(afterSave));await noTX();out.checks.repeatZero=true
  await shot('rc28-native-windterm-import.png')
  await command('Close tab');await wait('actual Profiles settings tab closed',()=>cdp.eval('!document.querySelector("settings-tab")'));await focusS(peer)
  await focusTextarea(peer);const before=await tx(peer);await keyLetter('v');await wait('one deliberate terminal byte',async()=>(await tx(peer)).length===before.length+1)
  await pause(250);assert.deepEqual(await snapshot(),{...prior,[peer]:prior[peer]+'76'});assert.deepEqual(await connections(),all)
  out.checks.noUnintendedTX=true;out.checks.noDuplicateConnections=true;out.deliberate={peer,hex:'76'}
  await command('Close focused pane');await wait('RC28 synthetic peer closed',async()=>(await status()).sessions[peer]?.closed===true)
  await wait('RC28 recovery empty',()=>cdp.eval('JSON.parse(localStorage.tabsRecovery??"[]").length===0'));out.checks.closed=true
  return out
 }finally{
  await cdp.eval('if(window.__wdRC28KeyListener){for(const type of ["keydown","keyup"])document.removeEventListener(type,window.__wdRC28KeyListener,true)};delete window.__wdRC28Keys;delete window.__wdRC28KeyListener').catch(()=>{})
  await Promise.all([rm(goodPath,{force:true}),rm(badPath,{force:true})])
 }
}

export async function verifyRC28WindTermImportAfterRestart(cdp,{configFile,evidence,poll}){
 const restored=await poll(async()=>{const value=await configProjection(cdp,configFile);return value.profiles.length===2?value:null},20000)
 assert.deepEqual(restored,evidence.saved)
 const empty=await cdp.eval('JSON.parse(localStorage.tabsRecovery??"[]").length===0')
 assert.equal(empty,true)
 return {actualNewProcess:true,profilesPersistedExact:true,noRecoveredSessions:true}
}
